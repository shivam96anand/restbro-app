/**
 * cURL Tool Tab Manager
 * Provides a user-friendly interface for executing cURL commands,
 * viewing parsed breakdowns, and visualizing responses.
 */

import { MonacoJsonEditor } from './request/MonacoJsonEditor';
import { MonacoXmlEditor } from './request/MonacoXmlEditor';
import { curlDisplayUrl, curlDisplayParsed } from '../../shared/curl-display';
import { redactHeaders } from '../../shared/redact';
import { formatStatusLine } from '../../shared/http-status';

interface CurlResponseSnapshot {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  time: number;
  size: number;
  parsed?: any;
  contentType?: string;
  error?: string;
}

interface CurlHistoryEntry {
  id: string;
  command: string;
  timestamp: number;
  method: string;
  url: string;
  status?: number;
  response?: CurlResponseSnapshot;
  pinned?: boolean;
}

export class CurlToolManager {
  private container: HTMLElement;
  private history: CurlHistoryEntry[] = [];
  private activeRequestId: string | null = null;
  private isExecuting = false;
  private selectedHistoryId: string | null = null;
  private monacoJsonEditor: MonacoJsonEditor | null = null;
  private monacoXmlEditor: MonacoXmlEditor | null = null;
  private currentResponseBody = '';

  constructor() {
    this.container = document.getElementById('curl-tool-tab')!;
  }

  initialize(): void {
    this.render();
    this.setupEventListeners();
  }

  private render(): void {
    this.container.innerHTML = `
      <div class="curl-tool">
        <div class="curl-tool__sidebar">
          <div class="curl-tool__sidebar-header">
            <h3>History</h3>
            <button class="curl-tool__clear-btn" id="curl-clear-history" title="Clear History">Clear</button>
          </div>
          <div class="curl-tool__history" id="curl-history-list">
            <div class="curl-tool__empty-history">No history yet</div>
          </div>
        </div>
        <div class="curl-tool__main">
          <div class="curl-tool__input-area">
            <div class="curl-tool__input-header">
              <h3>cURL Command</h3>
              <div class="curl-tool__input-actions">
                <button class="curl-tool__action-btn curl-tool__action-btn--primary" id="curl-new-btn" title="Start a new request (saves current to history)">
                  <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                    <path fill="currentColor" d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
                  </svg>
                  New
                </button>
                <button class="curl-tool__action-btn" id="curl-pin-btn" title="Pin current command to history">
                  <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                    <path fill="currentColor" d="M16 3a1 1 0 0 1 .707 1.707L15.414 6l2.293 2.293a1 1 0 0 1-1.414 1.414L14 7.414l-4.293 4.293.707.707a1 1 0 0 1-1.414 1.414l-.707-.707-3 3a1 1 0 0 1-1.414-1.414l3-3-.707-.707a1 1 0 0 1 1.414-1.414l.707.707L12.586 8l-1.293-1.293A1 1 0 0 1 12.707 5.293L15 7.586l1.293-1.293A1 1 0 0 1 16 3z"/>
                  </svg>
                  Pin
                </button>
                <button class="curl-tool__action-btn" id="curl-clear-btn" title="Clear input">
                  <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                    <path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/>
                  </svg>
                  Clear
                </button>
              </div>
            </div>
            <div class="curl-tool__editor-wrapper">
              <textarea
                id="curl-tool-input"
                class="curl-tool__input"
                spellcheck="false"
                aria-label="cURL command"
                title="Runs one HTTP(S) request using system cURL. Response headers appear below. Shell pipelines and file options require a terminal."
                placeholder="Paste your cURL command here...&#10;&#10;Example:&#10;curl -X GET https://jsonplaceholder.typicode.com/posts/1 \\&#10;  -H 'Accept: application/json'"
              ></textarea>
            </div>
            <div class="curl-tool__controls">
              <button class="curl-tool__send-btn" id="curl-execute-btn">
                <svg class="curl-tool__send-icon" viewBox="0 0 24 24" width="16" height="16">
                  <polygon points="5,3 19,12 5,21"/>
                </svg>
                Execute
              </button>
              <button class="curl-tool__cancel-btn" id="curl-cancel-btn" style="display:none;">Cancel</button>
            </div>
          </div>

          <div class="curl-tool__parsed" id="curl-parsed-section" style="display:none;">
            <div class="curl-tool__parsed-header">
              <h3>Parsed Breakdown</h3>
              <button class="curl-tool__toggle-btn" id="curl-toggle-parsed">Hide</button>
            </div>
            <div class="curl-tool__parsed-body" id="curl-parsed-body">
              <div class="curl-tool__parsed-row">
                <span class="curl-tool__parsed-label">Method</span>
                <span class="curl-tool__parsed-value" id="curl-parsed-method"></span>
              </div>
              <div class="curl-tool__parsed-row">
                <span class="curl-tool__parsed-label">URL</span>
                <span class="curl-tool__parsed-value curl-tool__parsed-url" id="curl-parsed-url"></span>
              </div>
              <div class="curl-tool__parsed-row" id="curl-parsed-headers-row" style="display:none;">
                <span class="curl-tool__parsed-label">Headers</span>
                <div class="curl-tool__parsed-headers" id="curl-parsed-headers"></div>
              </div>
              <div class="curl-tool__parsed-row" id="curl-parsed-body-row" style="display:none;">
                <span class="curl-tool__parsed-label">Body</span>
                <pre class="curl-tool__parsed-body-content" id="curl-parsed-body-content"></pre>
              </div>
              <div class="curl-tool__parsed-row" id="curl-parsed-flags-row" style="display:none;">
                <span class="curl-tool__parsed-label">Flags</span>
                <span class="curl-tool__parsed-value" id="curl-parsed-flags"></span>
              </div>
            </div>
          </div>

          <div class="curl-tool__response" id="curl-response-section" style="display:none;">
            <div class="curl-tool__response-header">
              <div class="curl-tool__response-tabs">
                <button class="curl-tool__resp-tab active" data-resp-tab="body">Body</button>
                <button class="curl-tool__resp-tab" data-resp-tab="headers">Headers</button>
              </div>
              <div class="curl-tool__response-meta" id="curl-response-meta">
                <span class="curl-tool__meta-chip curl-tool__meta-chip--status" id="curl-meta-status"></span>
                <span class="curl-tool__meta-chip curl-tool__meta-chip--time" id="curl-meta-time"></span>
                <span class="curl-tool__meta-chip curl-tool__meta-chip--size" id="curl-meta-size"></span>
              </div>
              <div class="curl-tool__response-actions">
                <button class="curl-tool__action-btn" id="curl-copy-response">Copy</button>
              </div>
            </div>
            <div class="curl-tool__resp-content" id="curl-resp-body" data-resp-content="body">
              <div class="curl-tool__response-body-container" id="curl-response-body-content"></div>
            </div>
            <div class="curl-tool__resp-content" id="curl-resp-headers" data-resp-content="headers" style="display:none;">
              <div class="curl-tool__response-headers-table" id="curl-response-headers-content"></div>
            </div>
          </div>

          <div class="curl-tool__loading" id="curl-loading" style="display:none;">
            <div class="curl-tool__spinner"></div>
            <span>Executing request...</span>
          </div>

          <div class="curl-tool__error" id="curl-error-section" style="display:none;">
            <div class="curl-tool__error-content" id="curl-error-content"></div>
          </div>
        </div>
      </div>
    `;
  }

  private setupEventListeners(): void {
    // Execute button
    this.container
      .querySelector('#curl-execute-btn')
      ?.addEventListener('click', () => this.execute());

    // Cancel button
    this.container
      .querySelector('#curl-cancel-btn')
      ?.addEventListener('click', () => this.cancel());

    // New request button
    this.container
      .querySelector('#curl-new-btn')
      ?.addEventListener('click', () => this.startNewRequest());

    // Pin button
    this.container
      .querySelector('#curl-pin-btn')
      ?.addEventListener('click', () => this.pinCurrentCommand());

    // Clear button
    this.container
      .querySelector('#curl-clear-btn')
      ?.addEventListener('click', () => this.clearInput());

    // Clear history
    this.container
      .querySelector('#curl-clear-history')
      ?.addEventListener('click', () => this.clearHistory());

    // Toggle parsed section
    this.container
      .querySelector('#curl-toggle-parsed')
      ?.addEventListener('click', () => this.toggleParsed());

    // Copy response
    this.container
      .querySelector('#curl-copy-response')
      ?.addEventListener('click', () => this.copyResponse());

    // Response tabs
    this.container.querySelectorAll('.curl-tool__resp-tab').forEach((tab) => {
      tab.addEventListener('click', (e) => {
        const target = (e.currentTarget as HTMLElement).dataset.respTab;
        if (target) this.switchResponseTab(target);
      });
    });

    // Keyboard shortcut: Ctrl/Cmd+Enter to execute
    const input = this.container.querySelector(
      '#curl-tool-input'
    ) as HTMLTextAreaElement;
    input?.addEventListener('keydown', (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void this.execute();
      } else if (e.key === 'Escape') {
        void this.cancel();
      }
    });

    // Open-in-curl-tool: navigate here and pre-fill command
    document.addEventListener('open-in-curl-tool', (e: Event) => {
      const { curlCommand } = (e as CustomEvent<{ curlCommand: string }>)
        .detail;
      const navBtn = document.querySelector(
        '[data-tab="curl-tool"]'
      ) as HTMLElement | null;
      navBtn?.click();
      this.startNewRequest();
      if (input) input.value = curlCommand;
    });
  }

  private async execute(): Promise<void> {
    const input = this.container.querySelector(
      '#curl-tool-input'
    ) as HTMLTextAreaElement;
    const raw = input?.value?.trim();
    if (!raw || this.isExecuting) return;

    const requestId = `curl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.activeRequestId = requestId;
    this.isExecuting = true;

    this.showLoading(true);
    this.hideError();
    this.hideResponse();

    try {
      const result = await window.restbro.curl.execute({
        id: requestId,
        rawCommand: raw,
      });

      if (this.activeRequestId !== requestId) return; // cancelled

      // Show parsed breakdown
      this.showParsed(result.parsed);

      const contentType =
        this.getHeaderValue(result.headers, 'content-type') || '';

      if (result.status > 0 || result.body) this.showResponse(result);
      if (result.error) this.showError(result.error);

      // Persist or update history entry
      const snapshot: CurlResponseSnapshot = {
        status: result.status,
        statusText: result.statusText,
        headers: result.headers || {},
        body: result.body || '',
        time: result.time,
        size: result.size,
        parsed: result.parsed,
        contentType,
        error: result.error,
      };

      this.upsertHistoryEntry(raw, snapshot);
    } catch (err: any) {
      if (this.activeRequestId !== requestId) return;
      this.hideParsed();
      this.showError(err.message || 'Failed to execute cURL command');
    } finally {
      if (this.activeRequestId === requestId) {
        this.isExecuting = false;
        this.activeRequestId = null;
        this.showLoading(false);
      }
    }
  }

  private async cancel(): Promise<void> {
    const id = this.activeRequestId;
    if (!id) return;
    // Detach synchronously so an old completion cannot reset a newer request.
    this.activeRequestId = null;
    this.isExecuting = false;
    this.showLoading(false);
    try {
      await window.restbro.curl.cancel(id);
    } catch {
      // The transfer may already have finished; its result remains detached.
    }
  }

  private clearInput(): void {
    void this.cancel();
    const input = this.container.querySelector(
      '#curl-tool-input'
    ) as HTMLTextAreaElement;
    if (input) input.value = '';
    this.hideResponse();
    this.hideParsed();
    this.hideError();
  }

  private pinCurrentCommand(): void {
    const input = this.container.querySelector(
      '#curl-tool-input'
    ) as HTMLTextAreaElement;
    const command = input?.value?.trim();

    // If a history entry is selected, toggle its pin state
    if (this.selectedHistoryId) {
      const entry = this.history.find((h) => h.id === this.selectedHistoryId);
      if (entry) {
        entry.pinned = !entry.pinned;
        this.renderHistory();
        return;
      }
    }

    // Otherwise pin the current command as a new history entry
    if (!command) return;
    const parsed = this.parseCommandForHistory(command);
    const entry: CurlHistoryEntry = {
      id: `curl-pin-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      command,
      timestamp: Date.now(),
      method: parsed.method,
      url: parsed.url,
      pinned: true,
    };
    this.history.unshift(entry);
    this.selectedHistoryId = entry.id;
    this.renderHistory();
  }

  private parseCommandForHistory(command: string): {
    method: string;
    url: string;
  } {
    const methodMatch = command.match(/-X\s+([A-Z]+)/i);
    const method = methodMatch ? methodMatch[1].toUpperCase() : 'GET';
    const urlMatch = command.match(
      /curl\s+(?:-[^\s]+\s+)*['"]?(https?:\/\/[^\s'"]+)/i
    );
    const url = urlMatch
      ? urlMatch[1]
      : command
          .replace(/^curl\s+/i, '')
          .trim()
          .slice(0, 60);
    return { method, url: curlDisplayUrl(url) };
  }

  private loadExample(): void {}

  private showParsed(parsed: any): void {
    // A response without a parse result (e.g. a blocked command) must not
    // leave the previous command's headers and body on screen.
    if (!parsed) {
      this.hideParsed();
      return;
    }
    parsed = curlDisplayParsed(parsed);
    const section = this.container.querySelector(
      '#curl-parsed-section'
    ) as HTMLElement;
    section.style.display = '';

    const methodEl = this.container.querySelector(
      '#curl-parsed-method'
    ) as HTMLElement;
    methodEl.textContent = parsed.method;
    methodEl.className = `curl-tool__parsed-value curl-tool__method-badge curl-tool__method-badge--${parsed.method.toLowerCase()}`;

    (
      this.container.querySelector('#curl-parsed-url') as HTMLElement
    ).textContent = parsed.url;

    // Headers
    const headersRow = this.container.querySelector(
      '#curl-parsed-headers-row'
    ) as HTMLElement;
    const headersDiv = this.container.querySelector(
      '#curl-parsed-headers'
    ) as HTMLElement;
    const headerEntries = Object.entries(redactHeaders(parsed.headers || {}));
    if (headerEntries.length > 0) {
      headersRow.style.display = '';
      headersDiv.innerHTML = headerEntries
        .map(
          ([k, v]) =>
            `<div class="curl-tool__header-pair"><span class="curl-tool__header-key">${this.escapeHtml(k)}</span><span class="curl-tool__header-val">${this.escapeHtml(String(v))}</span></div>`
        )
        .join('');
    } else {
      headersRow.style.display = 'none';
    }

    // Body
    const bodyRow = this.container.querySelector(
      '#curl-parsed-body-row'
    ) as HTMLElement;
    const bodyContent = this.container.querySelector(
      '#curl-parsed-body-content'
    ) as HTMLElement;
    if (parsed.body) {
      bodyRow.style.display = '';
      bodyContent.textContent = this.tryFormatJson(parsed.body);
    } else {
      bodyRow.style.display = 'none';
    }

    // Flags
    const flagsRow = this.container.querySelector(
      '#curl-parsed-flags-row'
    ) as HTMLElement;
    const flagsEl = this.container.querySelector(
      '#curl-parsed-flags'
    ) as HTMLElement;
    if (parsed.flags?.length > 0) {
      flagsRow.style.display = '';
      flagsEl.innerHTML = parsed.flags
        .map(
          (f: string) =>
            `<span class="curl-tool__flag-chip">${this.escapeHtml(f)}</span>`
        )
        .join(' ');
    } else {
      flagsRow.style.display = 'none';
    }
  }

  private hideParsed(): void {
    const section = this.container.querySelector(
      '#curl-parsed-section'
    ) as HTMLElement;
    if (section) section.style.display = 'none';
  }

  private toggleParsed(): void {
    const body = this.container.querySelector(
      '#curl-parsed-body'
    ) as HTMLElement;
    const btn = this.container.querySelector(
      '#curl-toggle-parsed'
    ) as HTMLElement;
    if (body.style.display === 'none') {
      body.style.display = '';
      btn.textContent = 'Hide';
    } else {
      body.style.display = 'none';
      btn.textContent = 'Show';
    }
  }

  private showResponse(result: any): void {
    const section = this.container.querySelector(
      '#curl-response-section'
    ) as HTMLElement;
    section.style.display = '';

    // Meta chips
    const statusEl = this.container.querySelector(
      '#curl-meta-status'
    ) as HTMLElement;
    statusEl.textContent = formatStatusLine(result.status, result.statusText);
    statusEl.className = `curl-tool__meta-chip curl-tool__meta-chip--status ${this.getStatusClass(result.status)}`;

    (
      this.container.querySelector('#curl-meta-time') as HTMLElement
    ).textContent = `${result.time}ms`;
    (
      this.container.querySelector('#curl-meta-size') as HTMLElement
    ).textContent = this.formatSize(result.size);

    // Body — detect content type and render accordingly
    const bodyEl = this.container.querySelector(
      '#curl-response-body-content'
    ) as HTMLElement;
    this.currentResponseBody = result.body || '';
    const contentType =
      this.getHeaderValue(result.headers, 'content-type') || '';
    this.renderResponseBody(bodyEl, this.currentResponseBody, contentType);

    // Headers
    const headersEl = this.container.querySelector(
      '#curl-response-headers-content'
    ) as HTMLElement;
    const headerEntries = Object.entries(redactHeaders(result.headers || {}));
    if (headerEntries.length > 0) {
      headersEl.innerHTML = `
        <table class="curl-tool__headers-table">
          <thead><tr><th>Header</th><th>Value</th></tr></thead>
          <tbody>
            ${headerEntries.map(([k, v]) => `<tr><td>${this.escapeHtml(k)}</td><td>${this.escapeHtml(String(v))}</td></tr>`).join('')}
          </tbody>
        </table>
      `;
    } else {
      headersEl.innerHTML =
        '<div class="curl-tool__empty-state">No response headers</div>';
    }

    // Ensure body tab is active
    this.switchResponseTab('body');
  }

  private renderResponseBody(
    container: HTMLElement,
    body: string,
    contentType: string
  ): void {
    this.disposeMonacoEditors();
    container.innerHTML = '';

    if (!body) {
      container.innerHTML =
        '<pre class="curl-tool__response-body">No response body</pre>';
      return;
    }

    // JSON
    if (this.isJsonContentType(contentType) || this.bodyLooksLikeJson(body)) {
      const parsed = this.tryParseJson(body);
      if (parsed !== null) {
        const editorDiv = document.createElement('div');
        editorDiv.style.cssText = 'width:100%;height:100%;min-height:0;';
        container.appendChild(editorDiv);
        const formatted = JSON.stringify(parsed, null, 2);
        this.currentResponseBody = formatted;
        this.monacoJsonEditor = new MonacoJsonEditor({
          container: editorDiv,
          value: formatted,
          onChange: () => {
            /* read-only */
          },
          readOnly: true,
        });
        return;
      }
    }

    // XML
    if (this.isXmlContentType(contentType)) {
      const xmlResult = this.tryParseXml(body);
      if (xmlResult.ok && xmlResult.formatted) {
        const editorDiv = document.createElement('div');
        editorDiv.style.cssText = 'width:100%;height:100%;min-height:0;';
        container.appendChild(editorDiv);
        this.currentResponseBody = xmlResult.formatted;
        this.monacoXmlEditor = new MonacoXmlEditor({
          container: editorDiv,
          value: xmlResult.formatted,
          onChange: () => {
            /* read-only */
          },
          readOnly: true,
        });
        return;
      }
    }

    // HTML — show in a sandboxed iframe preview
    if (this.isHtmlContentType(contentType)) {
      this.setupHtmlPreview(container, body);
      return;
    }

    // Fallback: plain text
    const pre = document.createElement('pre');
    pre.className = 'curl-tool__response-body';
    pre.textContent = body;
    container.appendChild(pre);
  }

  private disposeMonacoEditors(): void {
    if (this.monacoJsonEditor) {
      this.monacoJsonEditor.dispose();
      this.monacoJsonEditor = null;
    }
    if (this.monacoXmlEditor) {
      this.monacoXmlEditor.dispose();
      this.monacoXmlEditor = null;
    }
  }

  private getHeaderValue(
    headers: Record<string, string>,
    name: string
  ): string | undefined {
    if (!headers) return undefined;
    const direct = headers[name];
    if (typeof direct === 'string') return direct;
    const target = name.toLowerCase();
    const key = Object.keys(headers).find((k) => k.toLowerCase() === target);
    return key ? headers[key] : undefined;
  }

  private isJsonContentType(contentType: string): boolean {
    return /\bapplication\/(.+\+)?json\b/i.test(contentType);
  }

  private isXmlContentType(contentType: string): boolean {
    return /\b(application|text)\/(.+\+)?xml\b/i.test(contentType);
  }

  private isHtmlContentType(contentType: string): boolean {
    return /\btext\/html\b/i.test(contentType);
  }

  private bodyLooksLikeJson(body: string): boolean {
    for (let i = 0; i < Math.min(body.length, 64); i++) {
      const ch = body.charCodeAt(i);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 0xfeff)
        continue;
      return ch === 123 /* { */ || ch === 91 /* [ */;
    }
    return false;
  }

  private tryParseJson(text: string): unknown | null {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  private tryParseXml(str: string): { ok: boolean; formatted?: string } {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(str, 'application/xml');
      if (doc.querySelector('parsererror')) return { ok: false };
      return { ok: true, formatted: this.prettyPrintXml(doc) };
    } catch {
      return { ok: false };
    }
  }

  private prettyPrintXml(documentNode: Document): string {
    const serializeNode = (node: Node, depth: number): string => {
      const indent = '  '.repeat(depth);
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.nodeValue || '').trim();
        return text ? `${indent}${text}\n` : '';
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const element = node as Element;
      const attrs = Array.from(element.attributes)
        .map((attr) => `${attr.name}="${attr.value}"`)
        .join(' ');
      const openTag = attrs
        ? `<${element.tagName} ${attrs}>`
        : `<${element.tagName}>`;
      const children = Array.from(element.childNodes).filter(
        (child) =>
          child.nodeType === Node.ELEMENT_NODE ||
          (child.nodeType === Node.TEXT_NODE && (child.nodeValue || '').trim())
      );
      if (children.length === 0)
        return `${indent}${openTag.replace('>', '/>')}\n`;
      const textOnly = children.every(
        (child) => child.nodeType === Node.TEXT_NODE
      );
      if (textOnly) {
        const text = children
          .map((child) => (child.nodeValue || '').trim())
          .join('');
        return `${indent}${openTag}${text}</${element.tagName}>\n`;
      }
      let result = `${indent}${openTag}\n`;
      children.forEach((child) => {
        result += serializeNode(child, depth + 1);
      });
      result += `${indent}</${element.tagName}>\n`;
      return result;
    };
    return `<?xml version="1.0" encoding="UTF-8"?>\n${serializeNode(documentNode.documentElement, 0).trimEnd()}`;
  }

  private setupHtmlPreview(container: HTMLElement, body: string): void {
    const wrapper = document.createElement('div');
    wrapper.style.cssText =
      'width:100%;height:100%;display:flex;flex-direction:column;';

    const tabBar = document.createElement('div');
    tabBar.className = 'curl-tool__html-tabs';
    tabBar.innerHTML = `
      <button class="curl-tool__html-tab active" data-html-tab="preview">Preview</button>
      <button class="curl-tool__html-tab" data-html-tab="source">Source</button>
    `;
    wrapper.appendChild(tabBar);

    const previewPane = document.createElement('div');
    previewPane.style.cssText = 'flex:1;min-height:0;overflow:auto;';
    previewPane.dataset.htmlContent = 'preview';
    const iframe = document.createElement('iframe');
    iframe.sandbox.add('allow-same-origin');
    iframe.style.cssText =
      'width:100%;height:100%;border:none;background:#fff;';
    iframe.srcdoc = body;
    previewPane.appendChild(iframe);
    wrapper.appendChild(previewPane);

    const sourcePane = document.createElement('pre');
    sourcePane.className = 'curl-tool__response-body';
    sourcePane.style.display = 'none';
    sourcePane.dataset.htmlContent = 'source';
    sourcePane.textContent = body;
    wrapper.appendChild(sourcePane);

    tabBar.querySelectorAll('.curl-tool__html-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        tabBar
          .querySelectorAll('.curl-tool__html-tab')
          .forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const target = (tab as HTMLElement).dataset.htmlTab;
        previewPane.style.display = target === 'preview' ? '' : 'none';
        sourcePane.style.display = target === 'source' ? '' : 'none';
      });
    });

    container.appendChild(wrapper);
  }

  private hideResponse(): void {
    const section = this.container.querySelector(
      '#curl-response-section'
    ) as HTMLElement;
    if (section) section.style.display = 'none';
    this.disposeMonacoEditors();
  }

  private switchResponseTab(tab: string): void {
    this.container
      .querySelectorAll('.curl-tool__resp-tab')
      .forEach((t) => t.classList.remove('active'));
    this.container
      .querySelector(`.curl-tool__resp-tab[data-resp-tab="${tab}"]`)
      ?.classList.add('active');

    this.container.querySelectorAll('.curl-tool__resp-content').forEach((c) => {
      (c as HTMLElement).style.display = 'none';
    });
    const target = this.container.querySelector(
      `[data-resp-content="${tab}"]`
    ) as HTMLElement;
    if (target) target.style.display = '';
  }

  private showLoading(show: boolean): void {
    const loading = this.container.querySelector(
      '#curl-loading'
    ) as HTMLElement;
    const executeBtn = this.container.querySelector(
      '#curl-execute-btn'
    ) as HTMLElement;
    const cancelBtn = this.container.querySelector(
      '#curl-cancel-btn'
    ) as HTMLElement;
    if (loading) loading.style.display = show ? '' : 'none';
    if (executeBtn) executeBtn.style.display = show ? 'none' : '';
    if (cancelBtn) cancelBtn.style.display = show ? '' : 'none';
  }

  private showError(message: string): void {
    const section = this.container.querySelector(
      '#curl-error-section'
    ) as HTMLElement;
    const content = this.container.querySelector(
      '#curl-error-content'
    ) as HTMLElement;
    section.style.display = '';
    content.textContent = message;
  }

  private hideError(): void {
    const section = this.container.querySelector(
      '#curl-error-section'
    ) as HTMLElement;
    if (section) section.style.display = 'none';
  }

  private addToHistory(entry: CurlHistoryEntry): void {
    this.history.unshift(entry);
    if (this.history.length > 50) this.history.pop();
    this.selectedHistoryId = entry.id;
    this.renderHistory();
  }

  /**
   * Insert or update a history entry for an executed command.
   * If the currently-selected entry has the same command, update it in place
   * (response/timestamp/status). Otherwise create a new entry.
   */
  private upsertHistoryEntry(
    command: string,
    snapshot: CurlResponseSnapshot
  ): void {
    const method = snapshot.parsed?.method || 'GET';
    const url = snapshot.parsed?.url || '';
    const now = Date.now();

    const active = this.selectedHistoryId
      ? this.history.find((h) => h.id === this.selectedHistoryId)
      : undefined;

    if (active && active.command === command) {
      active.response = snapshot;
      active.status = snapshot.status;
      active.method = method;
      active.url = url;
      active.timestamp = now;
      this.renderHistory();
      return;
    }

    const id = `curl-${now}-${Math.random().toString(36).slice(2, 8)}`;
    this.addToHistory({
      id,
      command,
      timestamp: now,
      method,
      url,
      status: snapshot.status,
      response: snapshot,
    });
  }

  /**
   * Save current input as a draft history entry (if it has unsaved changes)
   * and reset the UI for a fresh request.
   */
  private startNewRequest(): void {
    void this.cancel();
    const input = this.container.querySelector(
      '#curl-tool-input'
    ) as HTMLTextAreaElement;
    const raw = input?.value?.trim() || '';

    if (raw) {
      const active = this.selectedHistoryId
        ? this.history.find((h) => h.id === this.selectedHistoryId)
        : undefined;
      const isUnsaved = !active || active.command !== raw;
      if (isUnsaved) {
        const id = `curl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        this.addToHistory({
          id,
          command: raw,
          timestamp: Date.now(),
          method: 'DRAFT',
          url: '',
        });
      }
    }

    if (input) input.value = '';
    this.selectedHistoryId = null;
    this.hideResponse();
    this.hideParsed();
    this.hideError();
    this.renderHistory();
    input?.focus();
  }

  private clearHistory(): void {
    this.history = [];
    this.selectedHistoryId = null;
    this.renderHistory();
  }

  private renderHistory(): void {
    const list = this.container.querySelector(
      '#curl-history-list'
    ) as HTMLElement;
    if (this.history.length === 0) {
      list.innerHTML =
        '<div class="curl-tool__empty-history">No history yet</div>';
      return;
    }

    // Sort: pinned first, then by timestamp descending
    const sorted = [...this.history].sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return 0; // preserve original order within groups
    });

    list.innerHTML = sorted
      .map((entry) => {
        const isDraft = entry.method === 'DRAFT';
        const subtitle = entry.url
          ? this.truncateUrl(curlDisplayUrl(entry.url))
          : 'Saved command';
        const badge = isDraft
          ? `<span class="curl-tool__method-badge curl-tool__method-badge--draft">Draft</span>`
          : `<span class="curl-tool__method-badge curl-tool__method-badge--${this.escapeHtml(entry.method.toLowerCase())}">${this.escapeHtml(entry.method)}</span>`;
        const status = entry.status
          ? `<span class="curl-tool__history-status ${this.getStatusClass(entry.status)}">${entry.status}</span>`
          : '';
        const pinIcon = entry.pinned
          ? '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/></svg>'
          : '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/></svg>';
        return `
      <div class="curl-tool__history-item${entry.id === this.selectedHistoryId ? ' active' : ''}${entry.pinned ? ' pinned' : ''}" data-history-id="${entry.id}">
        <div class="curl-tool__history-top">
          ${badge}
          ${status}
          <button class="curl-tool__pin-btn${entry.pinned ? ' pinned' : ''}" data-pin-id="${entry.id}" title="${entry.pinned ? 'Unpin' : 'Pin to top'}">${pinIcon}</button>
        </div>
        <div class="curl-tool__history-url" title="${this.escapeHtml(curlDisplayUrl(entry.url) || 'Saved command')}">${this.escapeHtml(subtitle)}</div>
        <div class="curl-tool__history-time">${this.formatTime(entry.timestamp)}</div>
      </div>
    `;
      })
      .join('');

    // Pin button click
    list.querySelectorAll('.curl-tool__pin-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pinId = (btn as HTMLElement).dataset.pinId;
        const entry = this.history.find((h) => h.id === pinId);
        if (entry) {
          entry.pinned = !entry.pinned;
          this.renderHistory();
        }
      });
    });

    // Click to restore
    list.querySelectorAll('.curl-tool__history-item').forEach((item) => {
      item.addEventListener('click', () => {
        const id = (item as HTMLElement).dataset.historyId;
        const entry = this.history.find((h) => h.id === id);
        if (!entry) return;
        void this.cancel();

        const input = this.container.querySelector(
          '#curl-tool-input'
        ) as HTMLTextAreaElement;
        if (input) input.value = entry.command;
        this.selectedHistoryId = entry.id;

        // Restore response (or clear UI if this entry has no response yet)
        this.hideError();
        if (entry.response) {
          this.showParsed(entry.response.parsed);
          this.hideResponse();
          if (entry.response.status > 0 || entry.response.body)
            this.showResponse(entry.response);
          if (entry.response.error) this.showError(entry.response.error);
        } else {
          this.hideParsed();
          this.hideResponse();
        }

        // Update active class without full re-render
        list
          .querySelectorAll('.curl-tool__history-item')
          .forEach((el) =>
            el.classList.toggle(
              'active',
              (el as HTMLElement).dataset.historyId === entry.id
            )
          );
      });
    });
  }

  private async copyResponse(): Promise<void> {
    const text =
      this.monacoJsonEditor?.getValue() ||
      this.monacoXmlEditor?.getValue() ||
      this.currentResponseBody;
    if (text) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        /* clipboard denied */
      }
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────

  private tryFormatJson(text: string): string {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private getStatusClass(status: number): string {
    if (status >= 200 && status < 300) return 'curl-tool__status--success';
    if (status >= 300 && status < 400) return 'curl-tool__status--redirect';
    if (status >= 400 && status < 500) return 'curl-tool__status--client-error';
    if (status >= 500) return 'curl-tool__status--server-error';
    return 'curl-tool__status--error';
  }

  private formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  private formatTime(timestamp: number): string {
    const d = new Date(timestamp);
    return d.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  private truncateUrl(url: string): string {
    try {
      const u = new URL(url);
      const path = u.pathname + u.search;
      if (path.length > 40) return u.host + path.slice(0, 37) + '...';
      return u.host + path;
    } catch {
      return url.length > 50 ? url.slice(0, 47) + '...' : url;
    }
  }

  private truncateCommand(cmd: string): string {
    const collapsed = cmd.replace(/\s+/g, ' ').trim();
    return collapsed.length > 50 ? collapsed.slice(0, 47) + '...' : collapsed;
  }
}
