import type { CurlExecuteResponse, CurlParsed } from '../../../shared/types';
import { describeCurl } from '../../../shared/curl/parse';
import { checkedCurlCommand } from '../../../shared/curl/options';
import { curlDisplayUrl } from '../../../shared/curl-display';
import { escapeHtml, getStatusClass, notify } from './view';

export interface CurlDraft {
  command: string;
  sensitiveKey?: string;
}
export interface CurlEntry extends CurlDraft {
  id: string;
  timestamp: number;
  method: string;
  url: string;
  response?: CurlExecuteResponse;
  pinned?: boolean;
}
const limit = 50;
const time = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export class CurlHistory {
  private entries: CurlEntry[] = [];
  private selectedId?: string;
  private sequence = 0;
  constructor(
    private readonly list: HTMLElement,
    restore: (entry: CurlEntry) => void
  ) {
    list.onclick = (e): void => {
      const target = e.target as Element;
      const id =
        target.closest<HTMLElement>('[data-history-id]')?.dataset.historyId;
      const entry = this.entries.find((row) => row.id === id);
      if (!entry) return;
      if (target.closest('[data-pin-id]')) {
        entry.pinned = !entry.pinned;
        this.render();
      } else restore(entry);
    };
  }

  clear(): void {
    this.entries = [];
    this.selectedId = undefined;
    this.render();
  }

  select(id?: string): void {
    if (id === this.selectedId) return;
    this.selectedId = id;
    this.list
      .querySelectorAll<HTMLElement>('[data-history-id]')
      .forEach((el) =>
        el.classList.toggle('active', el.dataset.historyId === id)
      );
  }

  private matching(draft: CurlDraft): CurlEntry | undefined {
    return this.entries.find(
      (entry) =>
        entry.command === draft.command &&
        entry.sensitiveKey === draft.sensitiveKey
    );
  }

  saveDraft(draft: CurlDraft, protect?: string): boolean {
    if (!draft.command || this.matching(draft)) return true;
    return this.insert(this.create(draft), false, protect);
  }

  pin(draft: CurlDraft): void {
    if (!draft.command) return;
    const existing = this.matching(draft);
    if (existing) {
      existing.pinned = !existing.pinned;
      this.selectedId = existing.id;
      this.render();
      return;
    }
    const checked = checkedCurlCommand(draft.command);
    const parsed =
      checked.ok && checked.command.url
        ? describeCurl(checked.command)
        : undefined;
    this.insert({ ...this.create(draft, parsed), pinned: true }, true);
  }

  record(
    draft: CurlDraft,
    response: CurlExecuteResponse,
    select: boolean
  ): boolean {
    const previous = this.matching(draft);
    const row = this.create(draft, response.parsed);
    row.response = response;
    if (previous) {
      this.entries.splice(this.entries.indexOf(previous), 1);
      row.id = previous.id;
      row.pinned = previous.pinned;
    }
    return this.insert(row, select);
  }

  private create(draft: CurlDraft, parsed?: CurlParsed): CurlEntry {
    return {
      ...draft,
      id: 'curl-' + ++this.sequence,
      timestamp: Date.now(),
      method: parsed?.method || 'DRAFT',
      url: parsed ? curlDisplayUrl(parsed.url, draft.sensitiveKey) : '',
    };
  }

  private insert(entry: CurlEntry, select: boolean, protect?: string): boolean {
    if (this.entries.length >= limit) {
      // Protect the row being opened while storing unsent edits.
      let index = this.entries.length - 1;
      while (
        index >= 0 &&
        (this.entries[index].pinned || this.entries[index].id === protect)
      )
        index--;
      if (index < 0) {
        notify('History is full. Unpin an entry to save another command.');
        return false;
      }
      this.entries.splice(index, 1);
    }
    this.entries.unshift(entry);
    if (select) this.selectedId = entry.id;
    this.render();
    return true;
  }

  private render(): void {
    const sorted = [...this.entries].sort(
      (a, b) => Number(!!b.pinned) - Number(!!a.pinned)
    );
    this.list.innerHTML =
      sorted
        .map((entry) => {
          const raw = entry.url.replace(/^https?:\/\//i, '');
          const subtitle =
            raw.length > 54 ? raw.slice(0, 51) + '...' : raw || 'Saved command';
          const draft = entry.method === 'DRAFT';
          const method = draft ? 'Draft' : entry.method;
          const badge = `<span class="curl-tool__method-badge curl-tool__method-badge--${escapeHtml(method.toLowerCase())}">${escapeHtml(method)}</span>`;
          const http = entry.response?.status;
          const failed = !!entry.response?.error;
          const label = failed
            ? http
              ? `${http} · Failed`
              : entry.response?.parsed
                ? 'Failed'
                : 'Blocked'
            : http;
          const status = label
            ? `<span class="curl-tool__history-status ${getStatusClass(failed ? 0 : http || 0)}">${label}</span>`
            : '';
          const pinIcon = entry.pinned
            ? '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/></svg>'
            : '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/></svg>';
          return `
      <div class="curl-tool__history-item${entry.id === this.selectedId ? ' active' : ''}${entry.pinned ? ' pinned' : ''}" data-history-id="${entry.id}">
        <div class="curl-tool__history-top">
          ${badge}
          ${status}
          <button class="curl-tool__pin-btn${entry.pinned ? ' pinned' : ''}" data-pin-id="${entry.id}" title="${entry.pinned ? 'Unpin' : 'Pin to top'}">${pinIcon}</button>
        </div>
        <div class="curl-tool__history-url" title="${escapeHtml(entry.url || 'Saved command')}">${escapeHtml(subtitle)}</div>
        <div class="curl-tool__history-time">${time.format(entry.timestamp)}</div>
      </div>
    `;
        })
        .join('') ||
      '<div class="curl-tool__empty-history">No history yet</div>';
  }
}
