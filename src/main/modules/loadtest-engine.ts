import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import {
  LoadTestConfig,
  LoadTestProgressTick,
  LoadSample,
  LoadTestSummary,
  ApiRequest,
  LoadTestTarget,
} from '../../shared/types';
import { requestManager } from './request-manager';
import { storeManager } from './store-manager';
import { ensureRequestOAuth } from './request-oauth';
import { oauthManager } from './oauth';
import { canReuseOAuthToken } from '../../shared/oauth-token-state';
import { buildFolderVars, composeFinalRequest } from './variables';

/**
 * Nearest-rank percentile over an ascending-sorted series.
 *
 * The previous `floor(p/100 * (n - 1))` form is the index for linear
 * interpolation, and using it without interpolating under-reported the tail:
 * for n = 7 both P95 and P99 resolved to index 5 rather than the maximum.
 */
export function percentileOf(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sortedAsc.length);
  const index = Math.min(sortedAsc.length - 1, Math.max(0, rank - 1));
  return sortedAsc[index];
}

interface ActiveRun {
  id: string;
  config: LoadTestConfig;
  samples: LoadSample[];
  scheduled: number;
  sent: number;
  completed: number;
  inFlight: Set<string>;
  startedAt: number;
  phase: 'running' | 'draining' | 'cancelled' | 'finished';
  resolvedRequest?: ApiRequest;
  oauthRefreshPromise?: Promise<ApiRequest>;
  timer?: NodeJS.Timeout;
  progressTimer?: NodeJS.Timeout;
  deadline?: NodeJS.Timeout;
}

class LoadTestEngine extends EventEmitter {
  private activeRuns = new Map<string, ActiveRun>();
  private readonly MAX_CONCURRENT_REQUESTS = 32;

  async startLoadTest(config: LoadTestConfig): Promise<{ runId: string }> {
    const runId = randomUUID();
    const totalPlanned = Math.floor((config.rpm * config.durationSec) / 60);

    if (totalPlanned === 0) {
      throw new Error(
        `Test would send 0 requests: ${config.rpm} RPM over ${config.durationSec}s rounds down to none. Increase RPM or duration.`
      );
    }

    const run: ActiveRun = {
      id: runId,
      config,
      samples: [],
      scheduled: 0,
      sent: 0,
      completed: 0,
      inFlight: new Set(),
      startedAt: Date.now(),
      phase: 'running',
    };

    await this.prepareRunTarget(run);
    run.startedAt = Date.now();
    this.activeRuns.set(runId, run);
    this.scheduleRequests(run, totalPlanned);
    this.startProgressReporting(run);

    return { runId };
  }

  async cancelLoadTest(runId: string): Promise<{ ok: boolean }> {
    const run = this.activeRuns.get(runId);
    if (!run || run.phase === 'finished' || run.phase === 'cancelled') {
      return { ok: false };
    }

    run.phase = 'cancelled';
    if (run.deadline) clearTimeout(run.deadline);
    if (run.timer) clearInterval(run.timer);
    if (run.oauthRefreshPromise) oauthManager.cancelAll(run.id);
    for (const id of run.inFlight) requestManager.cancelRequest(id);
    this.finishIfIdle(run);
    return { ok: true };
  }

  private scheduleRequests(run: ActiveRun, totalPlanned: number): void {
    const concurrencyLimit = Math.min(
      this.MAX_CONCURRENT_REQUESTS,
      Math.ceil(run.config.rpm / 10)
    );
    const dispatchDue = (due: number): void => {
      while (
        run.phase === 'running' &&
        run.scheduled < due &&
        run.inFlight.size < concurrencyLimit
      ) {
        run.scheduled++;
        void this.dispatchRequest(run);
      }
    };

    let lastTick = run.startedAt;
    let tokens = 0;
    run.timer = setInterval(() => {
      const now = Date.now();
      tokens += ((now - lastTick) * run.config.rpm) / 60000;
      lastTick = now;
      const previous = run.scheduled;
      dispatchDue(Math.min(totalPlanned, previous + Math.floor(tokens)));
      tokens -= run.scheduled - previous;
    }, 100);
    run.deadline = setTimeout(() => {
      clearInterval(run.timer);
      dispatchDue(totalPlanned);
      run.phase = 'draining';
      this.finishIfIdle(run);
    }, run.config.durationSec * 1000);
  }

  private async dispatchRequest(run: ActiveRun): Promise<void> {
    // Reserve the slot before any asynchronous token preparation. Each sample
    // owns its own transport ID, including samples of the same saved request.
    const id = randomUUID();
    run.inFlight.add(id);
    const startTime = Date.now();
    try {
      const request = await this.getRequestForRun(run);
      if (run.phase === 'cancelled') return;
      if (!request) throw new Error('Failed to resolve target request');

      run.sent++;
      const response = await requestManager.sendRequest(
        { ...request, id },
        {
          environmentId: run.config.environmentId,
          timeoutMs: run.config.requestTimeoutMs,
        }
      );
      const endTime = Date.now();

      this.recordSample(run, {
        t0: startTime,
        durationMs: endTime - startTime,
        status: response.status,
        bytes: response.size,
        error: response.status === 0 ? response.statusText : null,
      });
    } catch (error) {
      const endTime = Date.now();
      this.recordSample(run, {
        t0: startTime,
        durationMs: endTime - startTime,
        error: error instanceof Error ? error.message : 'Request failed',
      });
    } finally {
      run.inFlight.delete(id);
      run.completed++;

      this.finishIfIdle(run);
    }
  }

  private async resolveTarget(
    target: LoadTestTarget
  ): Promise<ApiRequest | null> {
    if (target.kind === 'collection') {
      const state = storeManager.getState();
      const collection = this.findRequestInCollections(
        state.collections,
        target.requestId
      );
      if (!collection?.request) return null;

      console.log('[LoadTest] Resolved request from collection:', {
        hasAuth: !!collection.request.auth,
        authType: collection.request.auth?.type,
        hasAccessToken: !!(collection.request.auth?.config as any)?.accessToken,
        accessTokenLength:
          (collection.request.auth?.config as any)?.accessToken?.length || 0,
        tokenUrl: (collection.request.auth?.config as any)?.tokenUrl,
      });

      return {
        ...collection.request,
        collectionId: collection.parentId || collection.id,
      };
    } else {
      // Convert LoadTestTargetAdHoc to ApiRequest
      return {
        id: randomUUID(),
        name: 'Load Test Request',
        method: target.method,
        url: target.url,
        params: target.params
          ? Object.fromEntries(
              Object.entries(target.params).map(([k, v]) => [k, String(v)])
            )
          : {},
        headers: target.headers || {},
        body: target.body
          ? {
              type: target.body.type,
              content: target.body.content,
              format: target.body.format,
              contentType: target.body.contentType,
            }
          : undefined,
        auth: target.auth
          ? {
              type:
                target.auth.type === 'apikey' ? 'api-key' : target.auth.type,
              config: (target.auth.data as Record<string, string>) || {},
            }
          : undefined,
        collectionId: target.collectionId,
      };
    }
  }

  private async prepareRunTarget(run: ActiveRun): Promise<void> {
    const request = await this.resolveTarget(run.config.target);
    if (!request) {
      throw new Error('Failed to resolve target request');
    }
    // Resolve {{variables}} in the auth config against the chosen environment
    // (e.g. tokenUrl/clientId/clientSecret) before acquiring an OAuth token,
    // otherwise the credentials would be sent with unresolved placeholders.
    const resolvedAuthRequest = this.resolveAuthForEnv(
      request,
      run.config.environmentId
    );
    run.resolvedRequest = await ensureRequestOAuth(resolvedAuthRequest, {
      requestId: run.id,
    });
  }

  /**
   * Resolves {{variable}} placeholders inside a request's auth config using the
   * selected environment (falling back to the active one when undefined),
   * folder chain, and globals. Only the auth config is resolved here — the rest
   * of the request is resolved later by requestManager.sendRequest().
   */
  private resolveAuthForEnv(
    request: ApiRequest,
    environmentId?: string
  ): ApiRequest {
    if (!request.auth?.config) return request;

    const state = storeManager.getState();
    const effectiveEnvId =
      environmentId !== undefined ? environmentId : state.activeEnvironmentId;
    const activeEnv = effectiveEnvId
      ? state.environments.find((e) => e.id === effectiveEnvId)
      : undefined;

    // buildFolderVars only walks folder-type collections, so map a request-type
    // collectionId up to its parent folder first.
    let collectionIdForVars = request.collectionId;
    if (collectionIdForVars) {
      const collection = state.collections.find(
        (c) => c.id === collectionIdForVars
      );
      if (collection?.type === 'request' && collection.parentId) {
        collectionIdForVars = collection.parentId;
      }
    }

    const folderVars = buildFolderVars(collectionIdForVars, state.collections);
    const resolved = composeFinalRequest(
      request,
      activeEnv,
      state.globals,
      folderVars
    );

    return { ...request, auth: resolved.auth };
  }

  private async getRequestForRun(run: ActiveRun): Promise<ApiRequest | null> {
    if (!run.resolvedRequest) {
      await this.prepareRunTarget(run);
    }

    if (!run.resolvedRequest) return null;

    if (run.resolvedRequest.auth?.type !== 'oauth2') {
      return run.resolvedRequest;
    }

    if (canReuseOAuthToken(run.resolvedRequest.auth.config)) {
      return run.resolvedRequest;
    }

    if (!run.oauthRefreshPromise) {
      run.oauthRefreshPromise = ensureRequestOAuth(run.resolvedRequest, {
        requestId: run.id,
      }).finally(() => {
        run.oauthRefreshPromise = undefined;
      });
    }

    run.resolvedRequest = await run.oauthRefreshPromise;
    return run.resolvedRequest;
  }

  private findRequestInCollections(collections: any[], requestId: string): any {
    for (const collection of collections) {
      if (collection.request?.id === requestId) {
        return collection;
      }
      if (collection.children) {
        const found = this.findRequestInCollections(
          collection.children,
          requestId
        );
        if (found) return found;
      }
    }
    return null;
  }

  private recordSample(run: ActiveRun, sample: LoadSample): void {
    run.samples.push(sample);
    if (sample.error) {
      console.log(
        `Recorded error sample: ${sample.error}, Total samples: ${run.samples.length}`
      );
    }
  }

  private startProgressReporting(run: ActiveRun): void {
    run.progressTimer = setInterval(() => {
      if (run.phase !== 'running') return;

      const elapsedSec = (Date.now() - run.startedAt) / 1000;
      const progress: LoadTestProgressTick = {
        runId: run.id,
        scheduled: run.scheduled,
        sent: run.sent,
        completed: run.completed,
        inFlight: run.inFlight.size,
        elapsedSec,
      };

      this.emit('progress', progress);
    }, 200); // Emit progress every 200ms
  }

  private finishIfIdle(run: ActiveRun): void {
    if (
      run.phase === 'running' ||
      run.phase === 'finished' ||
      run.inFlight.size
    )
      return;
    run.phase = 'finished';
    if (run.progressTimer) clearInterval(run.progressTimer);
    this.generateSummary(run);
  }

  private generateSummary(run: ActiveRun): void {
    const actualFinishedAt = Date.now();
    const actualWallTimeMs = actualFinishedAt - run.startedAt;
    // Cap both wall time and finished time to the configured duration
    const wallTimeMs = Math.min(
      actualWallTimeMs,
      run.config.durationSec * 1000
    );
    const finishedAt = run.startedAt + wallTimeMs; // Use capped time for display
    const totalPlanned = Math.floor(
      (run.config.rpm * run.config.durationSec) / 60
    );

    console.log(
      `Load test summary - Samples: ${run.samples.length}, Planned: ${totalPlanned}, Sent: ${run.sent}, Completed: ${run.completed}`
    );

    // Calculate response code counts
    const codeCounts: Record<string, number> = {};
    let successCount = 0;
    let errorCount = 0;

    const durations: number[] = [];

    for (const sample of run.samples) {
      durations.push(sample.durationMs);

      if (sample.status !== undefined) {
        const statusStr = sample.status.toString();
        codeCounts[statusStr] = (codeCounts[statusStr] || 0) + 1;

        if (sample.status >= 200 && sample.status < 400) {
          successCount++;
        } else {
          errorCount++;
        }
      } else if (sample.error) {
        errorCount++;
        codeCounts['error'] = (codeCounts['error'] || 0) + 1;
      }
    }

    // Calculate latency percentiles
    durations.sort((a, b) => a - b);
    const percentile = (p: number) => percentileOf(durations, p);

    const summary: LoadTestSummary = {
      runId: run.id,
      totalPlanned,
      sent: run.sent,
      completed: run.samples.length, // Use actual sample count instead of run.completed
      success: successCount,
      error: errorCount,
      codeCounts,
      minMs: durations.length > 0 ? durations[0] : 0,
      maxMs: durations.length > 0 ? durations[durations.length - 1] : 0,
      avgMs:
        durations.length > 0
          ? durations.reduce((a, b) => a + b, 0) / durations.length
          : 0,
      p50: percentile(50),
      p95: percentile(95),
      p99: percentile(99),
      throughputRps:
        wallTimeMs > 0 ? (run.samples.length * 1000) / wallTimeMs : 0, // Use sample count for throughput too
      wallTimeMs,
      startedAt: run.startedAt,
      finishedAt,
    };

    this.emit('summary', summary);

    // Keep samples in memory for export but remove from active runs
    // Store samples temporarily for exports
    setTimeout(() => {
      this.activeRuns.delete(run.id);
    }, 300000); // Keep for 5 minutes for exports
  }

  getSamples(runId: string): LoadSample[] {
    const run = this.activeRuns.get(runId);
    return run ? run.samples : [];
  }

  getRunConfig(runId: string): LoadTestConfig | null {
    const run = this.activeRuns.get(runId);
    return run ? run.config : null;
  }
}

export const loadTestEngine = new LoadTestEngine();
