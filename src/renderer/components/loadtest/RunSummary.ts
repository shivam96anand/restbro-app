import type { LoadTestSummary } from '../../../shared/types';
import {
  escapeReportText,
  responseRate,
} from '../../../shared/loadtest-report';

export class RunSummary {
  private expiryTimer?: number;
  private container: HTMLElement | null = null;
  private summary: LoadTestSummary | null = null;

  public onExportCsv: ((runId: string) => void) | null = null;
  public onExportPdf:
    | ((runId: string, summary: LoadTestSummary) => void)
    | null = null;

  render(
    container: HTMLElement,
    summary: LoadTestSummary,
    sessionRun: boolean
  ): void {
    this.destroy();
    this.container = container;
    this.summary = summary;
    const latency = (value: number): string =>
      summary.responses === 0 ? '—' : value.toFixed(0) + ' ms';
    const missed = summary.unsent ?? summary.totalPlanned - summary.sent;
    const metrics: Record<string, number | string> = {
      Planned: summary.totalPlanned,
      Sent: summary.sent,
      Unsent: missed,
      Settled: summary.completed,
      'HTTP responses': summary.responses ?? summary.completed,
      'HTTP success': responseRate(summary),
      'HTTP throughput': summary.throughputRps.toFixed(2) + ' RPS',
      Cancelled: summary.cancelled ?? 0,
      Successful: summary.success,
      'HTTP errors': (summary.responses ?? summary.completed) - summary.success,
      'Client failures': Object.values(summary.failures ?? {}).reduce(
        (sum, n) => sum + n,
        0
      ),
      'Total errors': summary.error,
    };
    const timings = {
      Minimum: summary.minMs,
      Average: summary.avgMs,
      Maximum: summary.maxMs,
      P50: summary.p50,
      P95: summary.p95,
      P99: summary.p99,
    };
    const cards = (values: Record<string, number | string>): string =>
      Object.entries(values)
        .map(
          ([name, value]) =>
            `<div class="metric-card"><div class="metric-label">${escapeReportText(name)}</div><div class="metric-value">${escapeReportText(value.toLocaleString())}</div></div>`
        )
        .join('');
    const problems = Object.entries(summary.failures ?? {})
      .map(([reason, count]) => escapeReportText(reason) + ' ' + Number(count))
      .join(' · ');
    const explanation =
      summary.outcome === 'incomplete'
        ? missed +
          ' requests were unsent when the send window closed. The concurrency limit was reached.'
        : summary.outcome === 'failed'
          ? 'Authorization failed. Check the token and client settings.'
          : '';
    const startTime = new Date(summary.startedAt).toLocaleString();
    const endTime = new Date(summary.finishedAt).toLocaleString();
    const duration = (summary.wallTimeMs / 1000).toFixed(2) + ' s';

    container.innerHTML = `
      <div class="load-test-summary">
        <div class="summary-header">
          <div class="summary-info">
            <div class="info-row">
              <span class="info-label">Started:</span>
              <span class="info-value">${startTime}</span>
            </div>
            <div class="info-row">
              <span class="info-label">Finished:</span>
              <span class="info-value">${endTime}</span>
            </div>
            <div class="info-row">
              <span class="info-label">Duration:</span>
              <span class="info-value">${duration}</span>
            </div>
          </div>
          <div class="summary-actions">
            <button id="export-csv-btn" class="btn btn-secondary">Export CSV</button>
            <button id="export-pdf-btn" class="btn btn-secondary">Export PDF</button>
          </div>
        </div>
        <small id="sample-expiry" role="status"></small>
        ${explanation ? `<p role="status">${explanation}</p>` : ''}
        <div class="metrics-section">
          <h3>Delivery</h3>
          <div class="metrics-grid">${cards(metrics)}</div>
          ${problems ? `<p>Client failures · ${problems}</p>` : ''}
          <h3>HTTP response latency</h3>
          <div class="metrics-grid">${cards(Object.fromEntries(Object.entries(timings).map(([name, ms]) => [name, latency(ms)])))}</div>
        </div>

        <div class="status-codes-section">
          <h3>Response Status Codes</h3>
          <div class="status-codes-grid">
            ${this.renderStatusCodes(summary.codeCounts)}
          </div>
        </div>
      </div>
    `;

    const button =
      container.querySelector<HTMLButtonElement>('#export-csv-btn')!;
    const help = container.querySelector<HTMLElement>('#sample-expiry')!;
    const expire = (): void => {
      button.disabled = true;
      help.textContent =
        'CSV samples are unavailable. PDF summaries remain available in History.';
    };
    const expiry = summary.samplesExpireAt ?? 0;
    const remaining = expiry - Date.now();
    if (summary.completed === 0) {
      button.disabled = true;
      help.textContent =
        'No samples were collected. A PDF summary is available.';
    } else if (sessionRun && remaining > 0) {
      help.textContent =
        'CSV available until ' +
        new Date(expiry).toLocaleTimeString() +
        ' in this session. PDF summaries stay in History.';
      this.expiryTimer = window.setTimeout(expire, remaining);
    } else expire();
    this.setupEventListeners();
  }

  private renderStatusCodes(codeCounts: Record<string, number>): string {
    const entries = Object.entries(codeCounts).sort((a, b) => {
      // Sort by status code, but put 'error' at the end
      if (a[0] === 'error') return 1;
      if (b[0] === 'error') return -1;
      return parseInt(a[0]) - parseInt(b[0]);
    });

    return entries
      .map(([code, count]) => {
        const statusClass = this.getStatusClass(code);
        return `
        <div class="status-code-item ${statusClass}">
          <div class="status-code">${escapeReportText(code)}</div>
          <div class="status-count">${count.toLocaleString()}</div>
        </div>
      `;
      })
      .join('');
  }

  private getStatusClass(code: string): string {
    if (code === 'error') return 'status-error';

    const numCode = parseInt(code);
    if (numCode >= 200 && numCode < 300) return 'status-success';
    if (numCode >= 300 && numCode < 400) return 'status-redirect';
    if (numCode >= 400 && numCode < 500) return 'status-client-error';
    if (numCode >= 500) return 'status-server-error';
    return 'status-unknown';
  }

  private setupEventListeners(): void {
    if (!this.container) return;

    const exportCsvBtn = this.container.querySelector('#export-csv-btn');
    exportCsvBtn?.addEventListener('click', () => {
      if (this.onExportCsv && this.summary) {
        this.onExportCsv(this.summary.runId);
      }
    });

    const exportPdfBtn = this.container.querySelector('#export-pdf-btn');
    exportPdfBtn?.addEventListener('click', () => {
      if (this.onExportPdf && this.summary) {
        this.onExportPdf(this.summary.runId, this.summary);
      }
    });
  }

  destroy(): void {
    window.clearTimeout(this.expiryTimer);
    this.container = null;
    this.summary = null;
  }
}
