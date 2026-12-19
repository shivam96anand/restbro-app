import { CurlHistory, type CurlDraft, type CurlEntry } from './curl/history';
import { CurlResult } from './curl/result';
import { renderCurl, notify } from './curl/view';

export class CurlToolManager {
  private readonly container = document.getElementById('curl-tool-tab')!;
  private history!: CurlHistory;
  private result!: CurlResult;
  private input!: HTMLTextAreaElement;
  private running?: CurlDraft & { id: string };
  private sensitiveKey?: string;
  private displayed?: string;

  initialize(): void {
    renderCurl(this.container);
    this.input =
      this.container.querySelector<HTMLTextAreaElement>('#curl-tool-input')!;
    this.history = new CurlHistory(this.el('history-list'), (entry) =>
      this.restore(entry)
    );
    this.result = new CurlResult(this.container);
    this.el('execute-btn').onclick = (): void => void this.execute();
    this.el('cancel-btn').onclick = (): void => void this.cancel();
    this.el('new-btn').onclick = (): void => this.open({ command: '' });
    this.el('pin-btn').onclick = (): void => this.history.pin(this.draft());
    this.el('clear-btn').onclick = (): void => this.clearInput();
    this.el('clear-history').onclick = (): void => {
      this.history.clear();
      this.result.forgetHistory();
    };
    this.input.addEventListener('input', () => {
      if (
        this.displayed !== undefined &&
        this.input.value.trim() !== this.displayed
      )
        this.resetView();
      this.history.select();
      this.indicateEdit();
    });
    this.input.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void this.execute();
      } else if (e.key === 'Escape') void this.cancel();
    });
    document.addEventListener('open-in-curl-tool', (event) => {
      if (!this.container.isConnected) return;
      const { curlCommand, sensitiveKey } = (
        event as CustomEvent<{ curlCommand: string; sensitiveKey?: string }>
      ).detail;
      document.querySelector<HTMLElement>('[data-tab="curl-tool"]')?.click();
      this.open({ command: curlCommand, sensitiveKey });
    });
  }

  private el(name: string): HTMLElement {
    return this.container.querySelector<HTMLElement>('#curl-' + name)!;
  }

  private draft(): CurlDraft {
    return {
      command: this.input.value.trim(),
      sensitiveKey: this.sensitiveKey,
    };
  }

  private matches(draft: CurlDraft): boolean {
    return (
      this.input.value.trim() === draft.command &&
      draft.sensitiveKey === this.sensitiveKey
    );
  }

  private resetView(): void {
    this.displayed = undefined;
    this.result.clear();
  }

  private indicateEdit(): void {
    const different = this.running && !this.matches(this.running);
    this.el('edit-state').textContent = different
      ? '· Previous request running'
      : '';
    this.el('loading').querySelector('span')!.textContent = different
      ? 'Previous request running. Its result will appear in History.'
      : 'Executing request…';
  }

  private loading(): void {
    this.el('loading').style.display = this.running ? '' : 'none';
    this.el('execute-btn').style.display = this.running ? 'none' : '';
    this.el('cancel-btn').style.display = this.running ? '' : 'none';
    (this.el('clear-btn') as HTMLButtonElement).disabled = !!this.running;
    this.indicateEdit();
  }

  private async execute(): Promise<void> {
    const draft = this.draft();
    if (!draft.command || this.running) return;
    const id = crypto.randomUUID();
    this.running = { ...draft, id };
    this.resetView();
    this.loading();
    try {
      const result = await window.restbro.curl.execute({
        id,
        rawCommand: draft.command,
        sensitiveKey: draft.sensitiveKey,
      });
      if (this.running?.id !== id) return;
      const current = this.matches(draft);
      const saved = this.history.record(draft, result, current);
      if (current) {
        this.displayed = draft.command;
        this.result.show(result);
      } else if (saved)
        notify(
          'Previous cURL request finished. Open History to view the result.'
        );
    } catch {
      if (this.running?.id !== id) return;
      if (this.matches(draft)) {
        this.displayed = draft.command;
        this.result.error(
          'Could not run the cURL request. Check the command and try again.'
        );
      } else notify('The previous cURL request failed.');
    } finally {
      if (this.running?.id === id) {
        this.running = undefined;
        this.loading();
      }
    }
  }

  private async cancel(): Promise<void> {
    if (!this.running) return;
    const { id } = this.running;
    this.running = undefined;
    this.loading();
    try {
      await window.restbro.curl.cancel(id);
    } catch {
      notify('Could not confirm cURL cancellation.');
    }
  }

  private clearInput(): void {
    void this.cancel();
    this.input.value = '';
    this.sensitiveKey = undefined;
    this.history.select();
    this.resetView();
  }

  // A handoff changes the draft. Only Cancel or Escape stops a running transfer.
  private open(next: CurlDraft, entry?: CurlEntry): void {
    if (
      !(this.running && this.matches(this.running)) &&
      !this.history.saveDraft(this.draft(), entry?.id)
    )
      return;
    this.resetView();
    this.input.value = next.command;
    this.sensitiveKey = next.sensitiveKey;
    this.history.select(entry?.id);
    this.indicateEdit();
    if (entry?.response) {
      this.displayed = entry.command;
      this.result.show(entry.response);
    }
    if (!entry) this.input.focus();
  }

  private restore(entry: CurlEntry): void {
    this.open(entry, entry);
  }
}
