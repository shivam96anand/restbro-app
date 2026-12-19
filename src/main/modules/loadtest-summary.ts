import type {
  LoadSample,
  LoadTestReport,
  LoadTestSummary,
} from '../../shared/types';

export const SAMPLE_TTL_MS = 5 * 60 * 1000;

export function percentileOf(sortedAsc: number[], p: number): number {
  if (!sortedAsc.length) return 0;
  return sortedAsc[
    Math.min(
      sortedAsc.length - 1,
      Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1)
    )
  ];
}

export function summarize(run: {
  id: string;
  report: LoadTestReport;
  startedAt: number;
  sent: number;
  samples: LoadSample[];
  phase: string;
}): LoadTestSummary {
  const finishedAt = Date.now();
  const wallTimeMs = finishedAt - run.startedAt;
  const { report, startedAt, sent, samples } = run;
  const totalPlanned = Math.floor((report.rpm * report.durationSec) / 60);
  const unsent = totalPlanned - sent;
  const codeCounts: Record<string, number> = {};
  const failures: Record<string, number> = {};
  const durations: number[] = [];
  let success = 0,
    cancelled = 0;
  for (const sample of samples) {
    if (sample.failure === 'cancelled') {
      cancelled++;
      continue;
    }
    if (sample.failure || !sample.status) {
      const key = sample.failure || 'network';
      failures[key] = (failures[key] || 0) + 1;
      continue;
    }
    const status = sample.status;
    codeCounts[status] = (codeCounts[status] || 0) + 1;
    if (status >= 200 && status < 400) success++;
    durations.push(sample.durationMs);
  }
  durations.sort((a, b) => a - b);
  const responses = durations.length;
  return {
    runId: run.id,
    report,
    startedAt,
    finishedAt,
    wallTimeMs,
    totalPlanned,
    sent,
    unsent,
    completed: samples.length,
    responses,
    success,
    cancelled,
    error: samples.length - success - cancelled,
    failures,
    codeCounts,
    outcome:
      run.phase === 'cancelled'
        ? 'cancelled'
        : run.phase === 'failed'
          ? 'failed'
          : unsent
            ? 'incomplete'
            : 'completed',
    minMs: durations[0] ?? 0,
    maxMs: durations[responses - 1] ?? 0,
    avgMs: responses
      ? durations.reduce((sum, value) => sum + value, 0) / responses
      : 0,
    p50: percentileOf(durations, 50),
    p95: percentileOf(durations, 95),
    p99: percentileOf(durations, 99),
    throughputRps: wallTimeMs > 0 ? (responses * 1000) / wallTimeMs : 0,
    samplesExpireAt: finishedAt + SAMPLE_TTL_MS,
  };
}
