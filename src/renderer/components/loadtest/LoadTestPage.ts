import { LoadTestForm } from './LoadTestForm';
import { iconHtml } from '../../utils/icons';
import { RunProgress } from './RunProgress';
import { RunSummary } from './RunSummary';
import { RunHistory } from './RunHistory';
import type {
  LoadTestProgressTick,
  LoadTestHistoryEntry,
  LoadTestConfig,
  LoadTestSummary,
  LoadTestReport,
  ApiRequest,
} from '../../../shared/types';
import {
  resultTitle,
  escapeReportText,
  targetLabel,
} from '../../../shared/loadtest-report';

type LoadTestState = 'form' | 'running' | 'summary';

export class LoadTestPage {
  private container: HTMLElement;
  private state: LoadTestState = 'form';
  private form: LoadTestForm;
  private progress: RunProgress;
  private summary: RunSummary;
  private history: RunHistory;

  private currentRunId: string | null = null;
  private formView = document.createElement('div');
  private sessionRuns = new Set<string>();
  private onNavigate = (event: Event): void => {
    if (this.state !== 'form') return;
    if ((event as CustomEvent).detail.tab === 'load-testing') {
      this.form.resume();
      void this.form.loadCollections();
    } else this.form.suspend();
  };
  private prefill = (event: Event): void => {
    const { request, collectionId } =
      (event as CustomEvent<{ request: ApiRequest; collectionId?: string }>)
        .detail || {};
    if (!request) return;
    if (this.state === 'running') {
      this.showError(
        'A test is active. Finish or cancel it before opening another request.'
      );
      return;
    }
    if (this.state === 'summary') this.goBackToForm();
    this.form.prefillFromApiRequest(request, collectionId);
  };
  private progressCleanup: (() => void) | null = null;
  private summaryCleanup: (() => void) | null = null;

  constructor() {
    this.container = document.getElementById('load-testing-tab')!;
    this.form = new LoadTestForm();
    this.progress = new RunProgress();
    this.summary = new RunSummary();
    this.history = new RunHistory();

    this.setupEventListeners();
  }

  async initialize(): Promise<void> {
    await this.renderForm();
    this.setupIpcListeners();
    document.addEventListener('loadtest-prefill-request', this.prefill);
    document.addEventListener('nav-tab-switched', this.onNavigate);
  }

  private setupEventListeners(): void {
    this.form.onStart = (config): void => void this.startLoadTest(config);
    this.progress.onCancel = (): void => void this.cancelLoadTest();
    this.summary.onExportCsv = (runId): void => void this.exportCsv(runId);
    this.summary.onExportPdf = (runId, summary): void =>
      void this.exportPdf(runId, summary);
  }

  private setupIpcListeners(): void {
    this.progressCleanup = window.restbro.loadtest.onProgress(
      (progress: LoadTestProgressTick) => {
        if (progress.runId === this.currentRunId) {
          this.progress.updateProgress(progress);
        }
      }
    );

    this.summaryCleanup = window.restbro.loadtest.onSummary(
      (summary: LoadTestSummary) => {
        if (summary.runId === this.currentRunId) {
          this.currentRunId = null;
          this.sessionRuns.add(summary.runId);
          if (this.sessionRuns.size > 50)
            this.sessionRuns.delete(this.sessionRuns.values().next().value!);
          this.form.setBusy(false);
          this.showSummary(summary);
        }
      }
    );
  }

  private async startLoadTest(config: LoadTestConfig): Promise<void> {
    if (this.state !== 'form') return;
    this.state = 'running';
    this.form.setBusy(true);
    try {
      const result = await window.restbro.loadtest.start(config);
      this.currentRunId = result.runId;
      this.showProgress(result.report);
    } catch (error) {
      this.state = 'form';
      this.form.setBusy(false);
      const message =
        error instanceof Error
          ? error.message.replace(/^.*?Error: /, '')
          : 'Failed to start load test';
      this.form.showValidationErrors([message]);
    }
  }

  private async cancelLoadTest(): Promise<void> {
    if (!this.currentRunId) return;
    const button =
      this.container.querySelector<HTMLButtonElement>('#cancel-test-btn')!;
    button.disabled = true;
    button.textContent = 'Cancelling…';

    try {
      await window.restbro.loadtest.cancel(this.currentRunId);
    } catch (error) {
      button.disabled = false;
      button.textContent = 'Cancel Test';
      this.showError('Unable to cancel this test. Try again.');
    }
  }

  private async exportCsv(runId: string): Promise<void> {
    try {
      const result = await window.restbro.loadtest.exportCsv(runId);
      if (!result.ok && result.error !== 'Export cancelled') {
        this.showError(result.error || 'Export failed');
      }
    } catch (error) {
      console.error('Failed to export CSV:', error);
      this.showError('Failed to export CSV');
    }
  }

  private async exportPdf(
    runId: string,
    summary: LoadTestSummary
  ): Promise<void> {
    try {
      const result = await window.restbro.loadtest.exportPdf(runId, summary);
      if (!result.ok && result.error !== 'Export cancelled') {
        this.showError(result.error || 'Export failed');
      }
    } catch (error) {
      console.error('Failed to export PDF:', error);
      this.showError('Failed to export PDF');
    }
  }

  private async renderForm(): Promise<void> {
    this.state = 'form';
    this.container.innerHTML = `
      <div class="load-test-container">
        <div class="load-test-header">
          <h2>Load Testing</h2>
          <p>Performance test your APIs with configurable load patterns</p>
        </div>
        <div id="load-test-form-container"></div>
        <div id="load-test-history-container"></div>
      </div>
    `;

    this.formView = this.container.querySelector<HTMLDivElement>(
      '.load-test-container'
    )!;
    const formContainer = this.container.querySelector(
      '#load-test-form-container'
    )!;
    await this.form.render(formContainer as HTMLElement);

    await this.loadAndRenderHistory();
  }

  private showProgress(config: LoadTestReport): void {
    this.form.suspend();
    this.state = 'running';
    this.container.innerHTML = `
      <div class="load-test-container">
        <div class="load-test-header">
          <h2>Load Test Running</h2>
          <p id="loadtest-phase" role="status">Starting test…</p>
        </div>
        <div id="load-test-progress-container"></div>
      </div>
    `;

    const progressContainer = this.container.querySelector(
      '#load-test-progress-container'
    )!;
    this.progress.render(progressContainer as HTMLElement, config);
  }

  private showSummary(summary: LoadTestSummary): void {
    if (this.state === 'form') this.form.suspend();
    this.state = 'summary';
    const report = summary.report;
    const description = report
      ? targetLabel(report) +
        ' · ' +
        report.environmentName +
        ' · ' +
        report.rpm +
        ' RPM for ' +
        report.durationSec +
        ' s'
      : 'Historical result';
    this.container.innerHTML = `
      <div class="load-test-container">
        <div class="load-test-header load-test-header--with-back">
          <button id="loadtest-back-btn" class="loadtest-back-btn" type="button">
            ${iconHtml('arrow-left')}<span>Back</span>
          </button>
          <div class="load-test-header-text">
            <h2>${resultTitle(summary)}</h2>
            <p style="overflow-wrap:anywhere">${escapeReportText(description)}</p>
          </div>
        </div>
        <div id="load-test-summary-container"></div>
      </div>`;
    this.container
      .querySelector('#loadtest-back-btn')!
      .addEventListener('click', () => this.goBackToForm());
    this.summary.render(
      this.container.querySelector<HTMLElement>(
        '#load-test-summary-container'
      )!,
      summary,
      this.sessionRuns.has(summary.runId)
    );
  }

  private goBackToForm(): void {
    this.summary.destroy();
    this.state = 'form';
    this.container.replaceChildren(this.formView);
    this.form.resume();
    void this.loadAndRenderHistory();
  }

  private async loadAndRenderHistory(): Promise<void> {
    const historyContainer = this.container.querySelector(
      '#load-test-history-container'
    ) as HTMLElement | null;
    if (!historyContainer) return;

    let entries: LoadTestHistoryEntry[] = [];
    try {
      entries = await window.restbro.loadtest.history();
    } catch (error) {
      console.error('Failed to load load test history:', error);
    }

    this.history.render(historyContainer, entries, {
      onView: (entry) => {
        if (this.state === 'form') this.showSummary(entry.summary);
      },
      onClear: () => void this.clearHistory(),
    });
  }

  private async clearHistory(): Promise<void> {
    try {
      await window.restbro.store.set({ loadTestHistory: [] });
    } catch (error) {
      console.error('Failed to clear load test history:', error);
    }
    await this.loadAndRenderHistory();
  }

  private showError(message: string): void {
    const errorDiv = document.createElement('div');
    errorDiv.className = 'load-test-error';
    errorDiv.innerHTML = `
      <div class="error-message">
        <span class="error-icon">${iconHtml('warning')}</span>
        <span class="error-text">${escapeReportText(message)}</span>
      </div>
    `;

    this.container.prepend(errorDiv);

    setTimeout(() => {
      errorDiv.remove();
    }, 5000);
  }

  destroy(): void {
    document.removeEventListener('loadtest-prefill-request', this.prefill);
    document.removeEventListener('nav-tab-switched', this.onNavigate);
    if (this.currentRunId) void this.cancelLoadTest();
    this.form.destroy();
    this.summary.destroy();
    if (this.progressCleanup) {
      this.progressCleanup();
    }
    if (this.summaryCleanup) {
      this.summaryCleanup();
    }
  }
}
