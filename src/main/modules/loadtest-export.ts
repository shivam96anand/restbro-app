import { dialog, BrowserWindow } from 'electron';
import { promises as fs } from 'fs';
import {
  escapeReportText,
  reportUrl,
  responseRate,
  resultTitle,
} from '../../shared/loadtest-report';
import { loadTestEngine } from './loadtest-engine';
import {
  LoadTestSummary,
  LoadSample,
  LoadTestConfig,
  LoadTestReport,
  LoadTestHistoryEntry,
} from '../../shared/types';

interface ExportResult {
  ok: boolean;
  error?: string;
}

class LoadTestExporter {
  async exportCsv(runId: string): Promise<ExportResult> {
    try {
      const samples = loadTestEngine.getSamples(runId);
      const config = loadTestEngine.getRunConfig(runId);

      if (!samples || !config) {
        return { ok: false, error: 'Run not found or expired' };
      }

      // Show save dialog
      const result = await dialog.showSaveDialog({
        title: 'Export Load Test Results as CSV',
        defaultPath: `loadtest-${runId}.csv`,
        filters: [
          { name: 'CSV Files', extensions: ['csv'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { ok: false, error: 'Export cancelled' };
      }

      // Generate CSV content
      const csvContent = this.generateCsvContent(samples, config, runId);

      // Write file
      await fs.writeFile(result.filePath, csvContent, 'utf-8');

      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Export failed',
      };
    }
  }

  async exportPdf(
    runId: string,
    summary: LoadTestSummary,
    legacy?: LoadTestHistoryEntry
  ): Promise<ExportResult> {
    try {
      const config = loadTestEngine.getRunConfig(runId);

      const metadata = summary.report ?? config?.report ?? legacy ?? config;
      if (!metadata) {
        return { ok: false, error: 'Run not found or expired' };
      }

      // Show save dialog
      const result = await dialog.showSaveDialog({
        title: 'Export Load Test Summary as PDF',
        defaultPath: `loadtest-summary-${runId}.pdf`,
        filters: [
          { name: 'PDF Files', extensions: ['pdf'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { ok: false, error: 'Export cancelled' };
      }

      // Create offscreen window for PDF generation
      const offscreenWindow = new BrowserWindow({
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          javascript: false,
        },
      });

      try {
        // Generate HTML content
        const htmlContent = this.generatePdfHtml(summary, metadata, runId);

        // Load HTML content
        await offscreenWindow.loadURL(
          `data:text/html,${encodeURIComponent(htmlContent)}`
        );

        // Generate PDF
        const pdfBuffer = await offscreenWindow.webContents.printToPDF({
          printBackground: true,
        });

        // Write PDF file
        await fs.writeFile(result.filePath, pdfBuffer);
      } finally {
        offscreenWindow.destroy();
      }

      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'PDF export failed',
      };
    }
  }

  private generateCsvContent(
    samples: LoadSample[],
    config: LoadTestConfig & { report?: LoadTestReport },
    runId: string
  ): string {
    const headers = [
      'runId',
      'timestamp_iso',
      'method',
      'url',
      'status',
      'duration_ms',
      'bytes',
      'error',
      'environment',
    ];

    const { method, url, environmentName } = config.report
      ? { ...config.report, url: reportUrl(config.report.url) }
      : this.legacyTarget(config);
    const rows = samples.map((sample) => {
      const timestamp = new Date(sample.t0).toISOString();
      const status = sample.status?.toString() || '';
      const durationMs = sample.durationMs.toString();
      const bytes = sample.bytes?.toString() || '';
      const error = sample.failure || sample.error || '';

      return [
        runId,
        timestamp,
        method,
        url,
        status,
        durationMs,
        bytes,
        error,
        environmentName,
      ]
        .map((value) => (/^[=+@\-\t\r]/.test(value) ? "'" + value : value))
        .map((value) =>
          /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
        )
        .join(',');
    });

    return [headers.join(','), ...rows].join('\n');
  }

  private legacyTarget(config: LoadTestConfig): {
    method: string;
    url: string;
    environmentName: string;
  } {
    const target =
      config.target.kind === 'adhoc' ? config.target : config.target.snapshot;
    return {
      method: target?.method ?? '',
      url: target ? reportUrl(target.url) : 'Unavailable',
      environmentName: 'Unavailable',
    };
  }

  private generatePdfHtml(
    summary: LoadTestSummary,
    config: LoadTestConfig | LoadTestReport | LoadTestHistoryEntry,
    runId: string
  ): string {
    const target =
      'targetLabel' in config
        ? {
            method: '',
            url: config.targetLabel,
            environmentName: config.environmentName ?? 'Unavailable',
          }
        : 'target' in config
          ? this.legacyTarget(config)
          : { ...config, url: reportUrl(config.url) };
    const latency = (ms: number): string =>
      summary.responses === 0 ? '—' : ms.toFixed(0) + ' ms';
    const rows = (values: Record<string, string | number>): string =>
      Object.entries(values)
        .map(
          ([name, value]) =>
            `<tr><th>${escapeReportText(name)}</th><td>${escapeReportText(String(value))}</td></tr>`
        )
        .join('');
    return `<!doctype html><html><head><meta charset="UTF-8"><style>
      body{font:13px system-ui;color:#182536;margin:22px} h1{font-size:24px}h2{font-size:16px;color:#136965}
      table{width:100%;border-collapse:collapse}th,td{padding:5px;text-align:left;vertical-align:top;border-bottom:1px solid #dde2e7;overflow-wrap:anywhere}th{width:35%}
    </style></head><body>
    <h1>${resultTitle(summary)}</h1><p>Restbro · ${escapeReportText(runId)}</p>
    <table>${rows({ Target: target.method + ' ' + target.url, Environment: target.environmentName, 'Planned rate': config.rpm + ' RPM', 'Send window': config.durationSec + ' s', Started: new Date(summary.startedAt).toLocaleString(), Finished: new Date(summary.finishedAt).toLocaleString(), 'Elapsed time': (summary.wallTimeMs / 1000).toFixed(2) + ' s' })}</table>
    <h2>Delivery</h2><table>${rows({ Planned: summary.totalPlanned, Sent: summary.sent, Unsent: summary.unsent ?? summary.totalPlanned - summary.sent, Settled: summary.completed, Cancelled: summary.cancelled ?? 0, 'HTTP responses': summary.responses ?? summary.completed, 'HTTP success': responseRate(summary), 'HTTP throughput': summary.throughputRps.toFixed(2) + ' RPS', Errors: summary.error, ...summary.failures })}</table>
    <h2>HTTP response latency</h2><table>${rows({ Minimum: latency(summary.minMs), Average: latency(summary.avgMs), P50: latency(summary.p50), P95: latency(summary.p95), P99: latency(summary.p99), Maximum: latency(summary.maxMs) })}</table>
    <h2>HTTP status codes</h2><table>${rows(summary.codeCounts)}</table></body></html>`;
  }
}
export const loadTestExporter = new LoadTestExporter();
