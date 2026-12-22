import { confirmTarget } from './environment-protection';
import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import type {
  ApiRequest,
  LoadTestConfig,
  LoadTestReport,
  LoadSample,
  LoadTestProgressTick,
} from '../../shared/types';
import { canReuseOAuthToken } from '../../shared/oauth-token-state';
import { requestManager } from './request-manager';
import { ensureRequestOAuth } from './request-oauth';
import { oauthManager } from './oauth';
import { prepareTarget } from './loadtest-target';
import { summarize, SAMPLE_TTL_MS } from './loadtest-summary';
export { percentileOf } from './loadtest-summary';

interface Archive {
  report: LoadTestReport;
  samples: LoadSample[];
}
interface ActiveRun extends Archive {
  protectedTarget?: boolean;
  id: string;
  request: ApiRequest;
  timeoutMs?: number;
  phase: NonNullable<LoadTestProgressTick['phase']> | 'failed';
  startedAt: number;
  scheduled: number;
  sent: number;
  responses: number;
  inFlight: Set<string>;
  auth?: Promise<ApiRequest>;
  timer?: NodeJS.Timeout;
  deadline?: NodeJS.Timeout;
  progress?: NodeJS.Timeout;
}

export class LoadTestEngine extends EventEmitter {
  private active?: ActiveRun;
  private archive = new Map<string, Archive>();

  async startLoadTest(
    config: LoadTestConfig
  ): Promise<{ runId: string; report: LoadTestReport }> {
    if (this.active)
      throw new Error(
        'A load test is already active. Cancel it before starting another.'
      );
    const { request, report, protection } = prepareTarget(config);
    if (protection) {
      await confirmTarget(protection, request, request.url, config);
      if (this.active) throw new Error('A load test is already active.');
    }
    const run: ActiveRun = {
      protectedTarget: !!protection,
      id: randomUUID(),
      request,
      report,
      timeoutMs: config.requestTimeoutMs,
      phase: 'preparing',
      startedAt: Date.now(),
      scheduled: 0,
      sent: 0,
      responses: 0,
      inFlight: new Set(),
      samples: [],
    };
    this.active = run;
    run.progress = setInterval(() => this.tick(run), 200);
    // Give the caller its cancellable ID before starting interactive authorization.
    if (request.auth?.type === 'oauth2') {
      run.timer = setTimeout(() => void this.authorize(run), 0);
    } else this.schedule(run);
    return { runId: run.id, report };
  }

  private async authorize(run: ActiveRun): Promise<void> {
    try {
      await this.token(run);
      if (run.phase === 'preparing') this.schedule(run);
    } catch {
      if (run.phase === 'preparing') this.failAuthorization(run);
    }
  }

  private async token(run: ActiveRun): Promise<void> {
    const auth = run.request.auth;
    if (auth?.type !== 'oauth2' || canReuseOAuthToken(auth.config)) return;
    run.auth ??= ensureRequestOAuth(run.request, { requestId: run.id }).finally(
      () => {
        run.auth = undefined;
      }
    );
    run.request = await run.auth;
  }

  private failAuthorization(run: ActiveRun): void {
    run.phase = 'failed';
    this.stopTimers(run);
    run.samples.push({
      t0: Date.now(),
      durationMs: 0,
      failure: 'authorization',
    });
    this.finishIfIdle(run);
  }

  async cancelLoadTest(runId: string): Promise<{ ok: boolean }> {
    const run = this.active;
    if (!run || run.id !== runId || run.phase === 'cancelled')
      return { ok: false };
    run.phase = 'cancelled';
    this.stopTimers(run);
    if (run.auth) oauthManager.cancelAll(run.id);
    for (const id of run.inFlight) requestManager.cancelRequest(id);
    this.finishIfIdle(run);
    return { ok: true };
  }

  private stopTimers(run: ActiveRun): void {
    clearInterval(run.timer);
    clearTimeout(run.deadline);
  }

  private schedule(run: ActiveRun): void {
    run.startedAt = Date.now();
    run.phase = 'running';
    const { rpm, durationSec } = run.report;
    const total = Math.floor((rpm * durationSec) / 60);
    const limit = Math.min(32, Math.ceil(rpm / 10));
    // Integral tokens earned since start, less those already consumed.
    const dispatchDue = (due: number): void => {
      while (
        run.phase === 'running' &&
        run.scheduled < due &&
        run.inFlight.size < limit
      ) {
        run.scheduled++;
        void this.dispatch(run);
      }
    };
    run.timer = setInterval(
      () =>
        dispatchDue(
          Math.min(
            total,
            Math.floor(((Date.now() - run.startedAt) * rpm) / 60000)
          )
        ),
      100
    );
    run.deadline = setTimeout(() => {
      clearInterval(run.timer);
      dispatchDue(total);
      run.phase = 'draining';
      this.tick(run);
      this.finishIfIdle(run);
    }, durationSec * 1000);
  }

  private async dispatch(run: ActiveRun): Promise<void> {
    const id = randomUUID();
    run.inFlight.add(id);
    let t0 = Date.now();
    let sent = false;
    try {
      if (run.request.auth?.type === 'oauth2') await this.token(run);
      if (run.phase === 'cancelled' || run.phase === 'failed') return;
      t0 = Date.now();
      run.sent++;
      sent = true;
      const response = await requestManager.sendRequest(
        { ...run.request, id },
        {
          prepared: true,
          timeoutMs: run.timeoutMs,
          ...(run.protectedTarget && { protectedTarget: true }),
        }
      );
      const durationMs = Date.now() - t0;
      if (response.clientFailure || !response.status) {
        run.samples.push({
          t0,
          durationMs,
          failure: response.clientFailure || 'network',
        });
      } else {
        run.responses++;
        run.samples.push({
          t0,
          durationMs,
          status: response.status,
          bytes: response.size,
        });
      }
    } catch {
      if (sent)
        run.samples.push({
          t0,
          durationMs: Date.now() - t0,
          failure: run.phase === 'cancelled' ? 'cancelled' : 'network',
        });
      else if (run.phase !== 'failed' && run.phase !== 'cancelled')
        this.failAuthorization(run);
    } finally {
      run.inFlight.delete(id);
      this.finishIfIdle(run);
    }
  }

  private tick(run: ActiveRun): void {
    if (run.phase === 'failed' || this.active !== run) return;
    const tick: LoadTestProgressTick = {
      runId: run.id,
      phase: run.phase,
      scheduled: run.scheduled,
      sent: run.sent,
      responses: run.responses,
      completed: run.samples.length,
      inFlight: run.inFlight.size,
      elapsedSec: (Date.now() - run.startedAt) / 1000,
    };
    this.emit('progress', tick);
  }

  private finishIfIdle(run: ActiveRun): void {
    if (
      this.active !== run ||
      run.phase === 'preparing' ||
      run.phase === 'running' ||
      run.inFlight.size
    )
      return;
    clearInterval(run.progress);
    this.active = undefined;
    const { id, report, samples } = run;
    this.archive.set(id, { report, samples });
    const summary = summarize(run);
    setTimeout(() => this.archive.delete(id), SAMPLE_TTL_MS).unref?.();
    this.emit('summary', summary);
  }

  getSamples(runId: string): LoadSample[] {
    return this.archive.get(runId)?.samples ?? [];
  }

  getRunConfig(
    runId: string
  ): (LoadTestConfig & { report?: LoadTestReport }) | null {
    const report = (
      this.active?.id === runId ? this.active : this.archive.get(runId)
    )?.report;
    if (!report) return null;
    const { method, url, rpm, durationSec } = report;
    return { rpm, durationSec, report, target: { kind: 'adhoc', method, url } };
  }
}
export const loadTestEngine = new LoadTestEngine();
