import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

vi.mock('electron', async () => import('../../../__mocks__/electron'));

// Mock the dependencies that loadtest-engine imports
vi.mock('../request-manager', () => ({
  requestManager: {
    sendRequest: vi.fn(),
    cancelRequest: vi.fn(),
  },
}));

vi.mock('../store-manager', () => ({
  storeManager: {
    getState: vi.fn().mockReturnValue({ collections: [] }),
  },
}));

vi.mock('../oauth', () => ({
  oauthManager: {
    cancelAll: vi.fn(),
    getTokenInfo: vi.fn().mockReturnValue({ isValid: true, expiresIn: 3600 }),
    refreshToken: vi.fn().mockResolvedValue({
      success: true,
      data: { accessToken: 'new', expiresIn: 3600 },
    }),
    startFlow: vi.fn().mockResolvedValue({
      success: true,
      data: { accessToken: 'new', expiresIn: 3600 },
    }),
  },
}));

import { storeManager } from '../store-manager';
import { oauthManager } from '../oauth';
import { LoadTestEngine } from '../loadtest-engine';
import { requestManager } from '../request-manager';
import {
  LoadTestConfig,
  LoadTestSummary,
  LoadTestProgressTick,
} from '../../../shared/types';

function createConfig(overrides: Partial<LoadTestConfig> = {}): LoadTestConfig {
  return {
    rpm: 60,
    durationSec: 2,
    target: {
      kind: 'adhoc',
      method: 'GET',
      url: 'https://api.example.com/test',
    },
    ...overrides,
  };
}

describe('loadtest-engine.ts', () => {
  let engine: LoadTestEngine;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    engine = new LoadTestEngine();

    // Default mock for sendRequest
    vi.mocked(requestManager.sendRequest).mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: {},
      body: '{}',
      time: 50,
      size: 2,
      timestamp: Date.now(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { rpm: 90.9 },
    { rpm: 10001 },
    { durationSec: 1.1 },
    { durationSec: 86401 },
    { requestTimeoutMs: 999 },
    { requestTimeoutMs: 300001 },
  ])('rejects invalid settings before starting %o', async (overrides) => {
    await expect(
      engine.startLoadTest(createConfig(overrides))
    ).rejects.toThrow();
    expect(requestManager.sendRequest).not.toHaveBeenCalled();
  });

  it('pins the edited target, environment and folder context and retains only sanitized export metadata', async () => {
    const env = {
      id: 'test',
      name: 'Test',
      variables: { region: 'east', secret: 'synthetic-private' },
      variableSecrets: { secret: true },
    };
    const state = {
      collections: [
        { id: 'folder', type: 'folder', variables: { tenant: 'blue' } },
      ],
      environments: [env],
      activeEnvironmentId: 'test',
    };
    vi.mocked(storeManager.getState).mockReturnValueOnce(
      state as unknown as ReturnType<typeof storeManager.getState>
    );
    const { runId, report } = await engine.startLoadTest(
      createConfig({
        target: {
          kind: 'collection',
          requestId: 'saved',
          snapshot: {
            kind: 'adhoc',
            collectionId: 'folder',
            method: 'POST',
            url: 'https://user:pass@fixture.test/{{tenant}}/{{region}}',
            auth: {
              type: 'apikey',
              data: { key: 'custom', location: 'query', value: 'private-key' },
            },
            params: [{ key: 'other', value: '{{secret}}', enabled: true }],
            body: {
              type: 'raw',
              content: '{{region}}',
              contentType: 'application/xml',
            },
          },
        },
      })
    );
    env.variables.region = 'west';
    state.collections[0].variables.tenant = 'red';
    await vi.advanceTimersByTimeAsync(2100);
    expect(requestManager.sendRequest).toHaveBeenCalledTimes(2);
    for (const [request, options] of vi.mocked(requestManager.sendRequest).mock
      .calls) {
      expect(request.url).toBe('https://user:pass@fixture.test/blue/east');
      expect(request.body).toEqual({
        type: 'raw',
        content: 'east',
        contentType: 'application/xml',
      });
      expect(request.allowInsecureTls).toBe(false);
      expect(options?.prepared).toBe(true);
    }
    expect(report.url).toBe(
      'https://fixture.test/blue/east?other=[redacted]&custom=[redacted]'
    );
    expect(JSON.stringify(engine.getRunConfig(runId))).not.toMatch(
      /private|user:pass/
    );
    expect(engine.getSamples(runId)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(300000);
    expect(engine.getRunConfig(runId)).toBeNull();
    expect(engine.getSamples(runId)).toEqual([]);
  });

  it('reserves the only slot through OAuth, and ignores late credentials after cancellation', async () => {
    const result = vi.fn();
    engine.on('summary', result);
    let finish!: () => void;
    vi.mocked(oauthManager.startFlow).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = (): void =>
            resolve({
              success: true,
              data: { accessToken: 'late', tokenType: 'Bearer' },
            });
        })
    );
    const { runId } = await engine.startLoadTest(
      createConfig({
        target: {
          kind: 'adhoc',
          method: 'GET',
          url: 'https://fixture.test',
          auth: { type: 'oauth2', data: { clientId: 'test' } },
        },
      })
    );
    await vi.advanceTimersByTimeAsync(100);
    await expect(engine.startLoadTest(createConfig())).rejects.toThrow(
      /already active/
    );
    await engine.cancelLoadTest(runId);
    expect(oauthManager.cancelAll).toHaveBeenCalledWith(runId);
    finish();
    await vi.advanceTimersByTimeAsync(3000);
    expect(requestManager.sendRequest).not.toHaveBeenCalled();
    expect(result).toHaveBeenCalledTimes(1);
    expect(result).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: 'cancelled',
        sent: 0,
        error: 0,
        unsent: 2,
      })
    );
  });

  it('keeps ticking through the drain and reports only actual HTTP statuses and durations', async () => {
    const progress = vi.fn(),
      summary = vi.fn();
    engine.on('progress', progress);
    engine.on('summary', summary);
    const base = {
      status: 408,
      statusText: 'Timeout',
      timestamp: Date.now(),
      size: 123,
      body: 'error',
      time: 1,
      headers: {},
    };
    vi.mocked(requestManager.sendRequest)
      .mockResolvedValueOnce({ ...base, clientFailure: 'timeout' })
      .mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(base), 1250))
      );
    const { runId } = await engine.startLoadTest(
      createConfig({ durationSec: 1, rpm: 120 })
    );
    await vi.advanceTimersByTimeAsync(2300);
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'draining', inFlight: 1, sent: 2 })
    );
    expect(summary).toHaveBeenCalledWith(
      expect.objectContaining({
        responses: 1,
        wallTimeMs: 2250,
        throughputRps: 1000 / 2250,
        p50: 1250,
        failures: { timeout: 1 },
        codeCounts: { 408: 1 },
      })
    );
    expect(engine.getSamples(runId)[0]).not.toHaveProperty('status');
    expect(engine.getSamples(runId)[0]).not.toHaveProperty('bytes');
  });

  it.each(['ftp://fixture.test', 'https://fixture.test/{{missing}}'])(
    'fails preflight for %s without contacting OAuth',
    async (url) => {
      await expect(
        engine.startLoadTest(
          createConfig({
            target: {
              kind: 'adhoc',
              method: 'GET',
              url,
              auth: { type: 'oauth2', data: {} },
            },
          })
        )
      ).rejects.toThrow();
      expect(oauthManager.startFlow).not.toHaveBeenCalled();
      expect(requestManager.sendRequest).not.toHaveBeenCalled();
    }
  );

  describe('startLoadTest — validation', () => {
    it('throws if totalPlanned rounds to 0 (rpm too low for durationSec)', async () => {
      // rpm=1 and durationSec=1 → totalPlanned = floor(1 * 1 / 60) = 0
      const config = createConfig({ rpm: 1, durationSec: 1 });

      await expect(engine.startLoadTest(config)).rejects.toThrow(
        'Test would send 0 requests'
      );
    });

    it('returns a runId on valid config', async () => {
      const config = createConfig({ rpm: 60, durationSec: 2 });
      const { runId } = await engine.startLoadTest(config);
      expect(runId).toBeDefined();
      expect(typeof runId).toBe('string');
    });
  });

  describe('startLoadTest — events', () => {
    it('emits progress events during run', async () => {
      const progressEvents: LoadTestProgressTick[] = [];
      engine.on('progress', (tick: LoadTestProgressTick) => {
        progressEvents.push(tick);
      });

      const config = createConfig({ rpm: 60, durationSec: 2 });
      await engine.startLoadTest(config);

      // Advance 400ms to trigger at least 2 progress reports (every 200ms)
      await vi.advanceTimersByTimeAsync(400);

      expect(progressEvents.length).toBeGreaterThanOrEqual(1);
      expect(progressEvents[0]).toHaveProperty('runId');
      expect(progressEvents[0]).toHaveProperty('scheduled');
      expect(progressEvents[0]).toHaveProperty('elapsedSec');
    });

    it('emits summary event when run completes', async () => {
      const summaryEvents: LoadTestSummary[] = [];
      engine.on('summary', (summary: LoadTestSummary) => {
        summaryEvents.push(summary);
      });

      const config = createConfig({ rpm: 60, durationSec: 1 });
      // totalPlanned = floor(60 * 1 / 60) = 1
      await engine.startLoadTest(config);

      // Advance past the duration + settling time
      await vi.advanceTimersByTimeAsync(2000);

      expect(summaryEvents.length).toBeGreaterThanOrEqual(1);
      expect(summaryEvents[0]).toHaveProperty('runId');
      expect(summaryEvents[0]).toHaveProperty('totalPlanned');
      expect(summaryEvents[0]).toHaveProperty('p50');
      expect(summaryEvents[0]).toHaveProperty('p95');
      expect(summaryEvents[0]).toHaveProperty('p99');
      expect(summaryEvents[0]).toHaveProperty('throughputRps');
    });
  });

  describe('cancelLoadTest', () => {
    it('cancelLoadTest stops further scheduling', async () => {
      const config = createConfig({ rpm: 600, durationSec: 10 });
      const { runId } = await engine.startLoadTest(config);

      // Advance a bit
      await vi.advanceTimersByTimeAsync(200);

      const result = await engine.cancelLoadTest(runId);
      expect(result.ok).toBe(true);
    });

    it('cancelLoadTest on unknown runId returns ok: false', async () => {
      const result = await engine.cancelLoadTest('nonexistent-run-id');
      expect(result.ok).toBe(false);
    });
  });

  describe('summary metrics', () => {
    it('summary.totalPlanned equals rpm * durationSec / 60', async () => {
      const summaryEvents: LoadTestSummary[] = [];
      engine.on('summary', (summary: LoadTestSummary) => {
        summaryEvents.push(summary);
      });

      const config = createConfig({ rpm: 120, durationSec: 1 });
      // totalPlanned = floor(120 * 1 / 60) = 2
      await engine.startLoadTest(config);

      // Let it complete
      await vi.advanceTimersByTimeAsync(3000);

      expect(summaryEvents.length).toBeGreaterThanOrEqual(1);
      expect(summaryEvents[0].totalPlanned).toBe(2);
    });

    it('summary contains latency percentiles and throughput', async () => {
      const summaryEvents: LoadTestSummary[] = [];
      engine.on('summary', (summary: LoadTestSummary) => {
        summaryEvents.push(summary);
      });

      const config = createConfig({ rpm: 60, durationSec: 1 });
      await engine.startLoadTest(config);

      await vi.advanceTimersByTimeAsync(3000);

      expect(summaryEvents.length).toBeGreaterThanOrEqual(1);
      const summary = summaryEvents[0];
      expect(typeof summary.p50).toBe('number');
      expect(typeof summary.p95).toBe('number');
      expect(typeof summary.p99).toBe('number');
      expect(typeof summary.throughputRps).toBe('number');
      expect(typeof summary.avgMs).toBe('number');
      expect(typeof summary.minMs).toBe('number');
      expect(typeof summary.maxMs).toBe('number');
    });
  });

  describe('getSamples / getRunConfig', () => {
    it('getSamples returns empty array for unknown run', () => {
      expect(engine.getSamples('unknown')).toEqual([]);
    });

    it('getRunConfig returns null for unknown run', () => {
      expect(engine.getRunConfig('unknown')).toBeNull();
    });

    it('getRunConfig returns the config for an active run', async () => {
      const config = createConfig({ rpm: 60, durationSec: 5 });
      const { runId } = await engine.startLoadTest(config);

      const storedConfig = engine.getRunConfig(runId);
      expect(storedConfig).toBeDefined();
      expect(storedConfig!.rpm).toBe(60);
      expect(storedConfig!.durationSec).toBe(5);
    });
  });

  it('emits one complete summary for a single scheduled request', async () => {
    const summaries: LoadTestSummary[] = [];
    engine.on('summary', (summary) => summaries.push(summary));
    await engine.startLoadTest(createConfig({ rpm: 60, durationSec: 1 }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ sent: 1, completed: 1, success: 1 });
  });

  it('does not send more traffic or emit another summary after cancellation', async () => {
    const summaries: LoadTestSummary[] = [];
    engine.on('summary', (summary) => summaries.push(summary));
    const { runId } = await engine.startLoadTest(
      createConfig({ rpm: 600, durationSec: 2 })
    );
    await vi.advanceTimersByTimeAsync(200);
    await engine.cancelLoadTest(runId);
    const sent = vi.mocked(requestManager.sendRequest).mock.calls.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(requestManager.sendRequest).toHaveBeenCalledTimes(sent);
    expect(summaries).toHaveLength(1);
  });

  it('cancels every in-flight sample by its own id and forwards the run timeout', async () => {
    const pending = new Map<string, (reason: Error) => void>();
    vi.mocked(requestManager.sendRequest).mockImplementation(
      (request) =>
        new Promise((_resolve, reject) => pending.set(request.id, reject))
    );
    vi.mocked(requestManager.cancelRequest).mockImplementation((id) => {
      pending.get(id)?.(new Error('Request cancelled'));
      return pending.delete(id);
    });
    const summary = vi.fn();
    engine.on('summary', summary);
    const { runId } = await engine.startLoadTest(
      createConfig({ rpm: 600, durationSec: 2, requestTimeoutMs: 1500 })
    );
    await vi.advanceTimersByTimeAsync(350);
    expect(pending.size).toBe(3);
    expect(requestManager.sendRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ timeoutMs: 1500 })
    );
    await engine.cancelLoadTest(runId);
    await vi.advanceTimersByTimeAsync(2500);
    expect(pending.size).toBe(0);
    expect(summary).toHaveBeenCalledTimes(1);
    expect(summary).toHaveBeenCalledWith(
      expect.objectContaining({ sent: 3, completed: 3 })
    );
  });

  describe('cancellation timing', () => {
    it('cancel mid-run stops further scheduling and emits summary', async () => {
      const summaryEvents: LoadTestSummary[] = [];
      engine.on('summary', (summary: LoadTestSummary) => {
        summaryEvents.push(summary);
      });

      const config = createConfig({ rpm: 600, durationSec: 10 });
      const { runId } = await engine.startLoadTest(config);

      // Advance a bit, then cancel
      await vi.advanceTimersByTimeAsync(500);
      const cancelResult = await engine.cancelLoadTest(runId);
      expect(cancelResult.ok).toBe(true);

      // Advance enough for summary to be emitted
      await vi.advanceTimersByTimeAsync(2000);
      expect(summaryEvents.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('error handling in requests', () => {
    it('counts failed requests as errors in summary', async () => {
      // Make all requests fail
      vi.mocked(requestManager.sendRequest).mockRejectedValue(
        new Error('Connection refused')
      );

      const summaryEvents: LoadTestSummary[] = [];
      engine.on('summary', (summary: LoadTestSummary) => {
        summaryEvents.push(summary);
      });

      const config = createConfig({ rpm: 60, durationSec: 1 });
      await engine.startLoadTest(config);

      // Advance enough for request dispatch, failure, and summary
      await vi.advanceTimersByTimeAsync(5000);

      expect(summaryEvents.length).toBeGreaterThanOrEqual(1);
      // Take the last summary (after all requests completed)
      const lastSummary = summaryEvents[summaryEvents.length - 1];
      expect(lastSummary.error).toBeGreaterThan(0);
    });

    it('handles mixed success and failure responses', async () => {
      let callCount = 0;
      vi.mocked(requestManager.sendRequest).mockImplementation(async () => {
        callCount++;
        if (callCount % 2 === 0) {
          return {
            status: 500,
            statusText: 'Internal Server Error',
            headers: {},
            body: 'error',
            time: 100,
            size: 5,
            timestamp: Date.now(),
          };
        }
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          body: '{}',
          time: 50,
          size: 2,
          timestamp: Date.now(),
        };
      });

      const summaryEvents: LoadTestSummary[] = [];
      engine.on('summary', (summary: LoadTestSummary) => {
        summaryEvents.push(summary);
      });

      const config = createConfig({ rpm: 120, durationSec: 1 });
      await engine.startLoadTest(config);

      await vi.advanceTimersByTimeAsync(3000);

      expect(summaryEvents.length).toBeGreaterThanOrEqual(1);
      const summary = summaryEvents[0];
      expect(summary.codeCounts).toBeDefined();
    });
  });

  describe('progress reporting', () => {
    it('progress contains correct fields', async () => {
      const progressEvents: LoadTestProgressTick[] = [];
      engine.on('progress', (tick: LoadTestProgressTick) => {
        progressEvents.push(tick);
      });

      const config = createConfig({ rpm: 60, durationSec: 2 });
      const { runId } = await engine.startLoadTest(config);

      await vi.advanceTimersByTimeAsync(600);

      expect(progressEvents.length).toBeGreaterThanOrEqual(1);
      const tick = progressEvents[0];
      expect(tick.runId).toBe(runId);
      expect(typeof tick.sent).toBe('number');
      expect(typeof tick.completed).toBe('number');
      expect(typeof tick.inFlight).toBe('number');
    });
  });
});
