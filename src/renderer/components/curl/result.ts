import type { CurlParsed, CurlExecuteResponse } from '../../../shared/types';
import { curlDisplayParsed } from '../../../shared/curl-display';
import { redactHeaders } from '../../../shared/redact';
import { formatStatusLine } from '../../../shared/http-status';
import { formatResponseJson } from '../response-viewer/response-text';
import { CurlBody } from './body';
import { escapeHtml, getStatusClass, formatSize, notify } from './view';

export class CurlResult {
  private readonly body: CurlBody;
  private source = '';
  private headers = '';
  private tab = 'body';
  constructor(private readonly root: HTMLElement) {
    this.body = new CurlBody(root);
    this.el('curl-toggle-parsed').onclick = (): void => {
      const body = this.el('curl-parsed-body');
      const show = body.style.display === 'none';
      body.style.display = show ? '' : 'none';
      this.el('curl-toggle-parsed').textContent = show ? 'Hide' : 'Show';
    };
    this.el('curl-copy-response').onclick = (): void => void this.copy();
    root.querySelectorAll<HTMLElement>('[data-resp-tab]').forEach((btn) => {
      btn.onclick = (): void => this.select(btn.dataset.respTab!);
    });
  }

  private el(id: string): HTMLElement {
    return this.root.querySelector<HTMLElement>('#' + id)!;
  }

  clear(): void {
    this.body.clear();
    this.source = this.headers = '';
    for (const section of ['response', 'parsed', 'error'])
      this.el(`curl-${section}-section`).style.display = 'none';
    for (const id of [
      'parsed-method',
      'parsed-url',
      'parsed-headers',
      'parsed-body-content',
      'parsed-flags',
      'error-content',
      'response-headers-content',
      'meta-status',
      'meta-time',
      'meta-size',
    ]) {
      this.el('curl-' + id).replaceChildren();
    }
  }

  forgetHistory(): void {
    this.body.forgetHistory();
  }

  error(message: string): void {
    this.el('curl-error-section').style.display = '';
    this.el('curl-error-content').textContent = message;
  }

  show(result: CurlExecuteResponse): void {
    this.clear();
    if (result.parsed) this.parsed(curlDisplayParsed(result.parsed));
    if (result.error) this.error(result.error);
    if (!result.status && !result.body && !result.bodyNotice) return;
    this.el('curl-response-section').style.display = '';
    const status = this.el('curl-meta-status');
    status.textContent = formatStatusLine(result.status, result.statusText);
    status.className = `curl-tool__meta-chip curl-tool__meta-chip--status ${getStatusClass(result.error ? 0 : result.status)}`;
    this.el('curl-meta-time').textContent = `${result.time}ms`;
    this.el('curl-meta-size').textContent = formatSize(result.size);

    const entries = Object.entries(redactHeaders(result.headers));
    this.headers = entries.map(([k, v]) => `${k}: ${v}`).join('\n');
    this.el('curl-response-headers-content').innerHTML = entries.length
      ? `
      <table class="curl-tool__headers-table">
        <thead><tr><th>Header</th><th>Value</th></tr></thead>
        <tbody>${entries.map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')}</tbody>
      </table>`
      : '<div class="curl-tool__empty-state">No response headers</div>';
    this.source = result.bodyNotice ? '' : result.body;
    this.select('body');
    this.body.show(result);
  }

  private parsed(parsed: CurlParsed): void {
    this.el('curl-parsed-section').style.display = '';
    this.el('curl-parsed-body').scrollTop = 0;
    const method = this.el('curl-parsed-method');
    method.textContent = parsed.method;
    method.className = `curl-tool__parsed-value curl-tool__method-badge curl-tool__method-badge--${parsed.method.toLowerCase()}`;
    this.el('curl-parsed-url').textContent = parsed.url;
    const headers = Object.entries(parsed.headers).flatMap(([k, v]) =>
      v.split('\n').map((value) => [k, value || '(empty)'])
    );
    for (const key of parsed.removedHeaders ?? [])
      headers.push([key, '(removed)']);
    this.el('curl-parsed-headers-row').style.display = headers.length
      ? ''
      : 'none';
    this.el('curl-parsed-headers').innerHTML = headers
      .map(
        ([k, v]) =>
          `<div class="curl-tool__header-pair"><span class="curl-tool__header-key">${escapeHtml(k)}</span><span class="curl-tool__header-val">${escapeHtml(v)}</span></div>`
      )
      .join('');
    this.el('curl-parsed-body-row').style.display = parsed.body ? '' : 'none';
    if (parsed.body) {
      const text = parsed.body;
      this.el('curl-parsed-body-content').textContent =
        text.length > 128 * 1024
          ? text.slice(0, 128 * 1024) +
            '\n… Preview truncated. Full body in command.'
          : (formatResponseJson(text, true, true) ?? text);
    }
    this.el('curl-parsed-flags-row').style.display = parsed.flags.length
      ? ''
      : 'none';
    this.el('curl-parsed-flags').innerHTML = parsed.flags
      .map((f) => `<span class="curl-tool__flag-chip">${escapeHtml(f)}</span>`)
      .join(' ');
  }

  private select(tab: string): void {
    this.tab = tab;
    this.root
      .querySelectorAll<HTMLElement>('[data-resp-tab]')
      .forEach((el) =>
        el.classList.toggle('active', el.dataset.respTab === tab)
      );
    this.root
      .querySelectorAll<HTMLElement>('[data-resp-content]')
      .forEach((el) => {
        el.style.display = el.dataset.respContent === tab ? '' : 'none';
      });
    const copy = this.el('curl-copy-response') as HTMLButtonElement;
    copy.disabled = !(tab === 'headers' ? this.headers : this.source);
    copy.title =
      tab === 'headers'
        ? 'Copy displayed headers'
        : 'Copy original response body';
    this.body.selectBody(tab === 'body');
  }

  private async copy(): Promise<void> {
    const text = this.tab === 'headers' ? this.headers : this.source;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      notify('Could not copy the response. Check clipboard permissions.');
    }
  }
}
