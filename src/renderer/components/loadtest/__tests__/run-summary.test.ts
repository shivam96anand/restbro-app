/** @vitest-environment jsdom */
import { describe, expect, it, vi, afterEach } from 'vitest';
import type { LoadTestSummary } from '../../../../shared/types';
import { RunSummary } from '../RunSummary';

function completed(): LoadTestSummary {
  return {
    runId: 'finished',
    totalPlanned: 2,
    sent: 2,
    completed: 2,
    responses: 1,
    success: 1,
    error: 1,
    failures: { timeout: 1 },
    codeCounts: { 200: 1 },
    minMs: 30,
    maxMs: 30,
    p50: 30,
    p95: 30,
    p99: 30,
    avgMs: 30,
    throughputRps: 0.5,
    startedAt: Date.now() - 2000,
    finishedAt: Date.now(),
    wallTimeMs: 2000,
    samplesExpireAt: Date.now() + 300000,
  };
}

describe('load test results', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it('expires CSV after five minutes and keeps the PDF action available', () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    const view = new RunSummary();
    const result = completed();
    view.onExportPdf = vi.fn();
    view.render(root, result, true);
    const csv = root.querySelector<HTMLButtonElement>('#export-csv-btn')!;
    const pdf = root.querySelector<HTMLButtonElement>('#export-pdf-btn')!;
    expect(root.textContent).toContain('CSV available until');
    expect(root.textContent).toContain('100.0%');
    expect(root.textContent).toContain('timeout 1');
    vi.advanceTimersByTime(299999);
    expect(csv.disabled).toBe(false);
    vi.advanceTimersByTime(1);
    expect(csv.disabled).toBe(true);
    expect(root.textContent).toContain('unavailable');
    pdf.click();
    expect(view.onExportPdf).toHaveBeenCalledWith(result.runId, result);
    view.destroy();
  });
  it('disables CSV when a previous session has no samples and clears timers on Back', () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    const view = new RunSummary();
    view.render(root, completed(), true);
    expect(vi.getTimerCount()).toBe(1);
    view.destroy();
    expect(vi.getTimerCount()).toBe(0);
    view.render(root, completed(), false);
    expect(
      root.querySelector<HTMLButtonElement>('#export-csv-btn')!.disabled
    ).toBe(true);
    expect(
      root.querySelector<HTMLButtonElement>('#export-pdf-btn')!.disabled
    ).toBe(false);
    view.destroy();
  });
});
