import { ApiResponse, RequestMode } from '../../../shared/types';
import { formatStatusLine } from '../../../shared/http-status';
import { ResponseViewerConfig } from '../../types/response-types';
import { MonacoJsonEditor } from '../request/MonacoJsonEditor';
import { MonacoXmlEditor } from '../request/MonacoXmlEditor';
import { parseXml, prettyPrintXml } from '../request/soap-xml-helpers';
import { expandResponsePanel } from './fullscreen-response';
import { openFullscreenXml } from './fullscreen-xml';
import { createCertificateBanner } from './certificate-banner';
import { BodyStats } from './response-text';
import { LargeJsonEditor } from './LargeJsonEditor';
import { PrettyJsonLayout } from './pretty-json-layout';
import { PrettyResponseCache } from './pretty-response-cache';
import {
  BACKGROUND_TEXT_THRESHOLD,
  ResponseTextClient,
} from './response-text-client';
import { RawResponseEditor } from './RawResponseEditor';
import { showJsonExportModal } from '../export-modal';
import { formatResponseTimestamp } from '../../utils/format-timestamp';
import { showFontSizeIndicator } from '../../utils/font-size-indicator';
import {
  BODY_FONT_SIZE_CHANGED_EVENT,
  clampBodyFontSize,
  getBodyFontSize,
  setBodyFontSize,
} from '../../utils/body-font-size';

export type ResponseViewMode = 'pretty' | 'raw';

export class ResponseViewer {
  private static readonly LARGE_BODY_THRESHOLD_BYTES = 2 * 1024 * 1024;
  private static readonly JSON_SNIFF_LIMIT_BYTES = 256 * 1024;

  private container: HTMLElement;
  private jsonEditor: MonacoJsonEditor | LargeJsonEditor | null = null;
  private monacoXmlEditor: MonacoXmlEditor | null = null;
  private currentFormatter: 'json' | 'xml' | 'plain' | null = null;
  private textClient: ResponseTextClient | null = null;
  private bodyStats: BodyStats | null = null;
  private formattedJson: string | null = null;
  private formattedXml: string | null = null;
  private rawEditor: RawResponseEditor | null = null;
  private largeBody = false;
  private readonly prettyCache = new PrettyResponseCache();
  private displayedMode: RequestMode = 'rest';
  private readonly prunePrettyViews = (event: Event): void => {
    const tabs = (event as CustomEvent<{ tabs?: { id: string }[] }>).detail
      ?.tabs;
    if (!tabs) return;
    const open = new Set(tabs.map((tab) => tab.id));
    this.prettyCache.keepTabs(open);
    for (const id of this.largeJsonPrettySelections.keys()) {
      if (!open.has(id)) this.largeJsonPrettySelections.delete(id);
    }
    for (const id of this.monacoViewStateSelections.keys()) {
      if (!open.has(id)) this.monacoViewStateSelections.delete(id);
    }
  };
  private modeRevision = 0;
  private closeFullscreen?: () => void;
  private certificateBanner?: HTMLElement;
  private detectedJsonBody = false;
  private currentSoapFault = false;
  private currentRequestId: string = 'default';
  private currentResponseTimestamp: number | null = null;
  private currentRawBody: string | null = null;
  private largeJsonPrettySelections: Map<string, number> = new Map();
  private monacoViewStateSelections: Map<
    string,
    { responseTimestamp: number; viewState: Record<string, unknown> }
  > = new Map();

  // ── Bottom-bar view preferences (persist across responses) ──
  private wordWrap = true;
  private fontSize = getBodyFontSize();
  private viewMode: ResponseViewMode = 'pretty';
  private jsonPathDisposable: (() => void) | null = null;

  constructor(
    container: HTMLElement,
    private config: ResponseViewerConfig
  ) {
    this.container = container;
    this.ensureResponseSections();
    document.addEventListener('tabs-changed', this.prunePrettyViews);
    document.addEventListener(
      BODY_FONT_SIZE_CHANGED_EVENT,
      this.onFontSizeChanged
    );
  }

  public setRequestId(requestId: string): void {
    this.currentRequestId = requestId;
  }

  public setLargeJsonPrettySelection(
    requestId: string,
    responseTimestamp?: number
  ): void {
    if (typeof responseTimestamp === 'number') {
      this.largeJsonPrettySelections.set(requestId, responseTimestamp);
      return;
    }
    this.largeJsonPrettySelections.delete(requestId);
  }

  public setMonacoViewStateSelection(
    requestId: string,
    responseTimestamp?: number,
    viewState?: Record<string, unknown>
  ): void {
    if (
      typeof responseTimestamp === 'number' &&
      viewState &&
      typeof viewState === 'object'
    ) {
      this.monacoViewStateSelections.set(requestId, {
        responseTimestamp,
        viewState,
      });
      return;
    }
    this.monacoViewStateSelections.delete(requestId);
  }

  public captureMonacoViewState():
    | { responseTimestamp: number; viewState: Record<string, unknown> }
    | undefined {
    if (
      this.currentFormatter !== 'json' ||
      !this.jsonEditor ||
      typeof this.currentResponseTimestamp !== 'number'
    ) {
      return undefined;
    }

    const viewState = this.jsonEditor.saveViewState();
    if (!viewState) return undefined;

    const serializableViewState = viewState as unknown as Record<
      string,
      unknown
    >;
    const snapshot = {
      responseTimestamp: this.currentResponseTimestamp,
      viewState: serializableViewState,
    };

    this.monacoViewStateSelections.set(this.currentRequestId, snapshot);
    return snapshot;
  }

  private readonly onFontSizeChanged = (e: Event): void => {
    const next = (e as CustomEvent).detail?.fontSize;
    if (typeof next !== 'number' || next === this.fontSize) return;
    this.fontSize = next;
    this.applyViewPrefs();
    this.emitControlsState();
  };

  private ensureResponseSections(): void {
    const bodySection = this.container.querySelector('#response-body');
    if (!bodySection) {
      const section = document.createElement('div');
      section.id = 'response-body';
      section.className = 'response-section active';
      this.container.appendChild(section);
    }

    const headersSection = this.container.querySelector('#response-headers');
    if (!headersSection) {
      const section = document.createElement('div');
      section.id = 'response-headers';
      section.className = 'response-section';
      this.container.appendChild(section);
    }

    const cookiesSection = this.container.querySelector('#response-cookies');
    if (!cookiesSection) {
      const section = document.createElement('div');
      section.id = 'response-cookies';
      section.className = 'response-section';
      this.container.appendChild(section);
    }

    const metaSection = this.container.querySelector('#response-meta');
    if (!metaSection) {
      const section = document.createElement('div');
      section.id = 'response-meta';
      section.className = 'response-meta';
      this.container.appendChild(section);
    }
  }

  public suspendPrettyView(): void {
    const host = this.container.querySelector<HTMLElement>(
      '#response-body > .response-json-host'
    );
    if (
      !this.textClient ||
      !this.bodyStats ||
      !this.jsonEditor ||
      !host ||
      !this.formattedJson ||
      this.currentRawBody === null ||
      this.currentResponseTimestamp === null ||
      (!this.largeBody &&
        this.currentRawBody.length < BACKGROUND_TEXT_THRESHOLD)
    )
      return;
    this.clearJsonPathTracking();
    const restoreScroll = this.textEditor()?.preserveScroll();
    host.remove();
    this.prettyCache.store(`${this.displayedMode}:${this.currentRequestId}`, {
      tabId: this.currentRequestId,
      timestamp: this.currentResponseTimestamp,
      raw: this.currentRawBody,
      client: this.textClient,
      formatted: this.formattedJson,
      stats: this.bodyStats,
      large: this.largeBody,
      editor: this.jsonEditor,
      host,
      restoreScroll,
    });
    this.jsonEditor = null;
    this.textClient = null;
  }

  public async displayResponse(
    response: ApiResponse,
    requestMode: RequestMode = 'rest'
  ): Promise<void> {
    this.textClient?.dispose();
    this.disposeEditors();
    this.modeRevision++;
    this.displayedMode = requestMode;
    this.currentResponseTimestamp = response.timestamp;
    this.currentRawBody = response.body ?? '';
    this.viewMode = 'pretty';
    this.largeBody = false;
    this.formattedJson = null;
    this.formattedXml = null;
    this.bodyStats = null;
    this.currentFormatter = null;
    this.detectedJsonBody = false;

    this.updateResponseHeaders(response);
    this.updateResponseCookies(response);
    this.updateResponseMeta(response);
    this.updateTruncationBanner(response);
    this.certificateBanner?.remove();
    this.certificateBanner = createCertificateBanner(response, () => {
      this.closeFullscreen?.();
      document.dispatchEvent(new CustomEvent('open-certificate-settings'));
    });
    if (this.certificateBanner)
      this.container
        .querySelector('#response-body')
        ?.before(this.certificateBanner);
    const cached = this.prettyCache.take(
      `${requestMode}:${this.currentRequestId}`,
      response.timestamp,
      this.currentRawBody
    );
    if (cached) {
      const host = this.container.querySelector<HTMLElement>('#response-body');
      if (
        host &&
        (!cached.large ||
          this.largeJsonPrettySelections.get(this.currentRequestId) ===
            response.timestamp)
      ) {
        this.textClient = cached.client;
        this.largeBody = cached.large;
        this.currentFormatter = 'json';
        this.detectedJsonBody = true;
        this.currentSoapFault = false;
        this.updateSoapFaultBadge(false);
        this.formattedJson = cached.formatted;
        this.jsonEditor = cached.editor;
        host.replaceChildren(cached.host);
        // Keep the live folds and selection. Only restore the scroll container.
        cached.restoreScroll?.();
        this.bodyStats = cached.stats;
        this.emitModeChanged();
        this.afterBodyRendered();
        return;
      }
      cached.editor.dispose();
      cached.client.dispose();
    }
    const client = new ResponseTextClient(this.currentRawBody);
    this.textClient = client;
    const stats = client.run({ type: 'stats' });
    const size = Math.max(response.size || 0, response.body?.length ?? 0);
    const threshold = ResponseViewer.LARGE_BODY_THRESHOLD_BYTES;
    // Wire size can be compressed. UTF-8 may also use up to three bytes per UTF-16 code unit.
    this.largeBody = size >= threshold;
    if (!this.largeBody && (response.body?.length ?? 0) * 3 >= threshold) {
      const counts = await stats;
      if (client !== this.textClient) return;
      this.largeBody = (counts?.bytes ?? 0) >= threshold;
    }
    await this.updateResponseBody(response, requestMode, client);
    const counts = await stats;
    if (this.textClient !== client) return;
    this.bodyStats = counts ?? null;
    this.afterBodyRendered();
  }

  /**
   * Show / hide a non-destructive banner above the body when the response was
   * cut off due to size limits. We deliberately don't mutate `response.body`
   * here — the body is rendered as-is so JSON/XML/binary previews still work
   * up to the truncation point.
   */
  private updateTruncationBanner(response: ApiResponse): void {
    const bodyContainer = document.getElementById('response-body');
    if (!bodyContainer) return;
    const existing = document.getElementById('response-truncated-banner');
    if (!response.truncated) {
      existing?.remove();
      return;
    }
    const banner = existing ?? document.createElement('div');
    banner.id = 'response-truncated-banner';
    banner.className = 'response-truncated-banner';
    const sizeMb = response.truncatedSize
      ? (response.truncatedSize / 1024 / 1024).toFixed(2)
      : '?';
    banner.textContent = `Response truncated — body exceeded the configured size limit (~${sizeMb} MB shown).`;
    if (!existing)
      bodyContainer.parentElement?.insertBefore(banner, bodyContainer);
  }

  private async updateResponseBody(
    response: ApiResponse,
    requestMode: RequestMode,
    client: ResponseTextClient
  ): Promise<void> {
    const bodyElement = document.getElementById('response-body');
    if (!bodyElement) return;

    if (!response.body) {
      bodyElement.innerHTML =
        '<div class="response-placeholder">No response body</div>';
      this.disposeEditors();
      this.currentFormatter = null;
      this.detectedJsonBody = false;
      this.currentSoapFault = false;
      this.updateSoapFaultBadge(false);
      this.emitModeChanged();
      return;
    }

    const contentType =
      this.getHeaderValueCaseInsensitive(response.headers, 'content-type') ||
      '';
    this.currentSoapFault = false;

    // Image preview
    if (this.isImageContentType(contentType) && response.body) {
      this.setupImageView(bodyElement, response.body, contentType);
      this.currentFormatter = 'plain';
      this.detectedJsonBody = false;
      this.updateSoapFaultBadge(false);
      this.emitModeChanged();
      return;
    }

    // HTML preview
    if (
      this.isHtmlContentType(contentType) &&
      response.body &&
      response.status < 400
    ) {
      this.currentFormatter = 'plain';
      this.setupHtmlPreview(bodyElement, response.body);
      this.detectedJsonBody = false;
      this.updateSoapFaultBadge(false);
      this.emitModeChanged();
      return;
    }

    const isXmlMode =
      requestMode === 'soap' || this.isXmlContentType(contentType);
    const bytes = Math.max(response.size || 0, response.body.length);
    const jsonType = this.isJsonContentType(contentType);
    const looksLikeJson = this.bodyLooksLikeJson(response.body);
    if (this.largeBody) {
      const looksLikeXml = isXmlMode && !looksLikeJson;
      this.detectedJsonBody = !looksLikeXml && (jsonType || looksLikeJson);
      this.currentFormatter = looksLikeXml
        ? 'xml'
        : this.detectedJsonBody
          ? 'json'
          : 'plain';
      this.updateSoapFaultBadge(false);
      if (
        this.detectedJsonBody &&
        this.largeJsonPrettySelections.get(this.currentRequestId) ===
          response.timestamp
      ) {
        // A cold restore (restart or an evicted view) goes straight to Pretty.
        bodyElement.replaceChildren();
        const formatted = await client.run({ type: 'pretty' });
        if (client !== this.textClient) return;
        if (formatted != null) {
          this.formattedJson = formatted;
          if (!(await this.setupJsonViewer(bodyElement, formatted))) return;
          this.emitModeChanged();
          return;
        }
      }
      this.viewMode = 'raw';
      this.setupRawView(bodyElement, response.body);
      this.emitModeChanged();
      return;
    }

    if (isXmlMode && this.formatXml(response.body)) {
      this.setupXmlView(bodyElement, this.formattedXml!, this.currentSoapFault);
      this.currentFormatter = 'xml';
      this.updateSoapFaultBadge(this.currentSoapFault);
      this.emitModeChanged();
      return;
    }

    if (
      jsonType ||
      looksLikeJson ||
      bytes <= ResponseViewer.JSON_SNIFF_LIMIT_BYTES
    ) {
      const formatted = await client.run({ type: 'pretty' });
      if (this.textClient !== client) return;
      if (formatted != null) {
        this.formattedJson = formatted;
        this.currentFormatter = 'json';
        this.detectedJsonBody = true;
        if (!(await this.setupJsonViewer(bodyElement, formatted))) return;
        this.updateSoapFaultBadge(false);
        this.emitModeChanged();
        return;
      }
    }

    if (response.status >= 400) {
      this.setupErrorBodyView(
        bodyElement,
        response.body,
        response.status,
        response.statusText
      );
    } else {
      this.setupPlainTextView(bodyElement, response.body);
    }
    this.currentFormatter = 'plain';
    this.detectedJsonBody = false;
    this.updateSoapFaultBadge(this.currentSoapFault);
    this.emitModeChanged();
  }

  private setupXmlView(
    container: HTMLElement,
    xml: string,
    hasSoapFault: boolean
  ): void {
    this.disposeEditors();

    const wrapper = document.createElement('div');
    wrapper.className = `xml-response-wrapper${hasSoapFault ? ' has-soap-fault' : ''}`;
    wrapper.style.cssText =
      'width:100%;height:100%;display:flex;flex-direction:column;min-height:0;';

    if (hasSoapFault) {
      const banner = document.createElement('div');
      banner.className = 'soap-fault-banner';
      banner.textContent = 'SOAP Fault detected';
      wrapper.appendChild(banner);
    }

    const editorContainer = document.createElement('div');
    editorContainer.id = 'response-monaco-xml-container';
    editorContainer.style.cssText = 'flex:1;min-height:0;width:100%;';
    wrapper.appendChild(editorContainer);

    container.innerHTML = '';
    container.appendChild(wrapper);

    this.monacoXmlEditor = new MonacoXmlEditor({
      container: editorContainer,
      value: xml,
      onChange: () => {
        /* read-only */
      },
      readOnly: true,
    });
  }

  private async setupJsonViewer(
    container: HTMLElement,
    formatted: string
  ): Promise<boolean> {
    const client = this.textClient;
    if (!client) return false;
    const revision = this.modeRevision;
    const current = (): boolean =>
      client === this.textClient && revision === this.modeRevision;
    const layout =
      formatted.length >= ResponseViewer.LARGE_BODY_THRESHOLD_BYTES
        ? await PrettyJsonLayout.prepare(formatted, current)
        : null;
    if (!current()) return false;
    this.disposeEditors();
    const host = document.createElement('div');
    host.className = 'response-json-host';
    if (!layout) host.id = 'response-monaco-json-container';
    host.style.cssText = 'width:100%;height:100%;min-height:0;';
    container.replaceChildren(host);
    try {
      this.jsonEditor = layout
        ? new LargeJsonEditor(
            host,
            layout,
            client,
            this.wordWrap,
            this.fontSize
          )
        : new MonacoJsonEditor({
            container: host,
            value: formatted,
            onChange: (): void => {},
            readOnly: true,
            wordWrap: this.wordWrap,
            toggleFindShortcut: true,
          });
      this.tryRestoreJsonViewState();
    } catch {
      this.setupRawView(container, this.currentRawBody ?? formatted);
      this.viewMode = 'raw';
    }
    return true;
  }

  private setupRawView(container: HTMLElement, content: string): void {
    this.disposeEditors();
    const host = document.createElement('div');
    container.replaceChildren(host);
    if (this.largeBody && this.isEditorBody()) {
      const notice = document.createElement('div');
      notice.className = 'large-json-notice';
      const message = document.createElement('span');
      message.className = 'large-json-notice__message';
      message.textContent = `Large ${this.currentFormatter?.toUpperCase()} response shown as raw text.`;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'response-action-btn';
      button.textContent = 'Pretty Print';
      button.addEventListener('click', () => void this.setViewMode('pretty'));
      notice.append(message, button);
      container.prepend(notice);
    }
    this.rawEditor = new RawResponseEditor(
      host,
      content,
      this.textClient!,
      this.wordWrap,
      this.fontSize,
      this.currentFormatter ?? 'plain'
    );
  }

  private setupErrorBodyView(
    container: HTMLElement,
    content: string,
    status: number,
    statusText: string
  ): void {
    this.disposeEditors();

    const wrapper = document.createElement('div');
    wrapper.style.cssText =
      'display: flex; flex-direction: column; gap: 12px; padding: 16px;';

    // Extract a human-readable message from HTML body if present
    const h1Match = content.match(/<h1[^>]*>([^<]+)<\/h1>/i);
    const titleMatch = content.match(/<title[^>]*>([^<]+)<\/title>/i);
    const rawMessage = (h1Match?.[1] || titleMatch?.[1] || '')
      .replace(/&[a-z#0-9]+;/gi, ' ')
      .trim();
    const humanMessage =
      rawMessage.toLowerCase() !==
      formatStatusLine(status, statusText).toLowerCase()
        ? rawMessage
        : '';

    const isServerError = status >= 500;
    const accentColor = isServerError
      ? 'var(--error-color, #ef4444)'
      : 'var(--warning-color, #f59e0b)';
    const bgColor = isServerError
      ? 'rgba(239,68,68,0.08)'
      : 'rgba(245,158,11,0.08)';
    const borderColor = isServerError
      ? 'rgba(239,68,68,0.3)'
      : 'rgba(245,158,11,0.3)';

    const banner = document.createElement('div');
    banner.style.cssText = [
      'display:flex',
      'align-items:flex-start',
      'gap:12px',
      `padding:14px 16px`,
      `background:${bgColor}`,
      `border:1px solid ${borderColor}`,
      `border-left:4px solid ${accentColor}`,
      'border-radius:8px',
    ].join(';');

    const icon = document.createElement('div');
    icon.style.cssText = `font-size:20px; line-height:1; flex-shrink:0; margin-top:2px; color:${accentColor};`;
    icon.textContent = isServerError ? '✕' : '!';

    const textWrapper = document.createElement('div');
    textWrapper.style.flex = '1';

    const statusLine = document.createElement('div');
    statusLine.style.cssText = `font-size:15px; font-weight:600; color:${accentColor}; margin-bottom:2px; font-family:var(--font-mono);`;
    statusLine.textContent = formatStatusLine(status, statusText);
    textWrapper.appendChild(statusLine);

    if (humanMessage) {
      const msgLine = document.createElement('div');
      msgLine.style.cssText =
        'font-size:13px; color:var(--text-secondary); margin-top:4px;';
      msgLine.textContent = humanMessage;
      textWrapper.appendChild(msgLine);
    }

    banner.appendChild(icon);
    banner.appendChild(textWrapper);
    wrapper.appendChild(banner);

    // Collapsible raw body
    const rawIsHtml = /<html[\s>]/i.test(content);
    const details = document.createElement('details');

    const summary = document.createElement('summary');
    summary.style.cssText = [
      'cursor:pointer',
      'user-select:none',
      'padding:6px 8px',
      'border-radius:4px',
      'color:var(--text-secondary)',
      'font-size:12px',
      'list-style:none',
      'display:flex',
      'align-items:center',
      'gap:6px',
    ].join(';');
    summary.textContent = rawIsHtml
      ? '▶  Raw HTML response'
      : '▶  Raw response body';
    summary.addEventListener('click', () => {
      requestAnimationFrame(() => {
        summary.textContent = details.open
          ? rawIsHtml
            ? '▼  Raw HTML response'
            : '▼  Raw response body'
          : rawIsHtml
            ? '▶  Raw HTML response'
            : '▶  Raw response body';
      });
    });

    const preElement = this.buildPlainTextElement(content);
    preElement.style.marginTop = '6px';

    details.appendChild(summary);
    details.appendChild(preElement);
    wrapper.appendChild(details);

    container.innerHTML = '';
    container.appendChild(wrapper);
  }

  private setupPlainTextView(container: HTMLElement, content: string): void {
    this.disposeEditors();

    const preElement = this.buildPlainTextElement(content);
    container.innerHTML = '';
    container.appendChild(preElement);
  }

  private buildPlainTextElement(content: string): HTMLPreElement {
    const preElement = document.createElement('pre');
    preElement.style.whiteSpace = 'pre-wrap';
    preElement.style.wordBreak = 'break-word';
    preElement.style.fontSize = `${this.fontSize}px`;
    preElement.style.lineHeight = '1.4';
    preElement.style.margin = '0';
    preElement.style.padding = '16px';
    preElement.style.backgroundColor = 'var(--bg-primary)';
    preElement.style.border = 'none';
    preElement.style.borderRadius = '0';
    preElement.style.overflow = 'auto';
    preElement.style.flex = '1';
    preElement.style.minHeight = '0';
    preElement.style.maxHeight = 'none';

    const codeElement = document.createElement('code');
    codeElement.textContent = content;
    preElement.appendChild(codeElement);
    return preElement;
  }

  private updateResponseHeaders(response: ApiResponse): void {
    const headersElement = document.getElementById('response-headers');
    if (!headersElement) return;

    if (!response.headers || Object.keys(response.headers).length === 0) {
      headersElement.innerHTML =
        '<div class="response-placeholder">No response headers</div>';
      return;
    }

    const table = document.createElement('table');
    table.style.width = '100%';
    table.style.borderCollapse = 'collapse';
    table.style.fontSize = '12px';

    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    headerRow.innerHTML = `
      <th style="text-align: left; padding: 8px; border-bottom: 1px solid var(--border-color);">Name</th>
      <th style="text-align: left; padding: 8px; border-bottom: 1px solid var(--border-color);">Value</th>
    `;
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    Object.entries(response.headers).forEach(([name, value]) => {
      const row = document.createElement('tr');

      const nameCell = document.createElement('td');
      nameCell.style.cssText =
        'padding: 8px; border-bottom: 1px solid var(--border-color); font-weight: 500;';
      nameCell.textContent = name;

      const valueCell = document.createElement('td');
      valueCell.style.cssText =
        'padding: 8px; border-bottom: 1px solid var(--border-color); word-break: break-word;';
      valueCell.textContent = value;

      row.appendChild(nameCell);
      row.appendChild(valueCell);
      tbody.appendChild(row);
    });
    table.appendChild(tbody);

    headersElement.innerHTML = '';
    headersElement.appendChild(table);
  }

  private updateResponseCookies(response: ApiResponse): void {
    const cookiesElement = document.getElementById('response-cookies');
    if (!cookiesElement) return;

    const cookies = this.parseCookies(response.headers);
    if (cookies.length === 0) {
      cookiesElement.innerHTML =
        '<div class="response-placeholder">No cookies in response</div>';
      return;
    }

    const table = document.createElement('table');
    table.style.width = '100%';
    table.style.borderCollapse = 'collapse';
    table.style.fontSize = '12px';

    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    const cols = [
      'Name',
      'Value',
      'Domain',
      'Path',
      'Expires',
      'HttpOnly',
      'Secure',
      'SameSite',
    ];
    cols.forEach((col) => {
      const th = document.createElement('th');
      th.style.cssText =
        'text-align: left; padding: 8px; border-bottom: 1px solid var(--border-color); font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: 0.3px; color: var(--text-secondary);';
      th.textContent = col;
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    cookies.forEach((cookie) => {
      const row = document.createElement('tr');
      const values = [
        cookie.name,
        cookie.value,
        cookie.domain || '',
        cookie.path || '',
        cookie.expires || '',
        cookie.httpOnly ? '✓' : '',
        cookie.secure ? '✓' : '',
        cookie.sameSite || '',
      ];
      values.forEach((val) => {
        const td = document.createElement('td');
        td.style.cssText =
          'padding: 8px; border-bottom: 1px solid var(--border-color); word-break: break-word; max-width: 200px;';
        td.textContent = val;
        row.appendChild(td);
      });
      tbody.appendChild(row);
    });
    table.appendChild(tbody);

    cookiesElement.innerHTML = '';
    cookiesElement.appendChild(table);
  }

  private parseCookies(headers: Record<string, string>): Array<{
    name: string;
    value: string;
    domain?: string;
    path?: string;
    expires?: string;
    httpOnly: boolean;
    secure: boolean;
    sameSite?: string;
  }> {
    const cookies: Array<{
      name: string;
      value: string;
      domain?: string;
      path?: string;
      expires?: string;
      httpOnly: boolean;
      secure: boolean;
      sameSite?: string;
    }> = [];

    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() !== 'set-cookie') continue;
      // set-cookie values might be comma-separated (but also dates have commas)
      // Split carefully: only split on commas followed by a cookie name=value pattern
      const cookieStrings = value
        .split(/,(?=\s*[^;=\s]+=[^;]*)/)
        .map((s) => s.trim());
      for (const cookieStr of cookieStrings) {
        const parts = cookieStr.split(';').map((p) => p.trim());
        if (parts.length === 0) continue;
        const nameVal = parts[0];
        const eqIdx = nameVal.indexOf('=');
        if (eqIdx === -1) continue;

        const cookie: {
          name: string;
          value: string;
          domain?: string;
          path?: string;
          expires?: string;
          httpOnly: boolean;
          secure: boolean;
          sameSite?: string;
        } = {
          name: nameVal.slice(0, eqIdx).trim(),
          value: nameVal.slice(eqIdx + 1).trim(),
          httpOnly: false,
          secure: false,
        };

        for (let i = 1; i < parts.length; i++) {
          const attr = parts[i];
          const attrLower = attr.toLowerCase();
          if (attrLower === 'httponly') {
            cookie.httpOnly = true;
          } else if (attrLower === 'secure') {
            cookie.secure = true;
          } else {
            const attrEq = attr.indexOf('=');
            if (attrEq !== -1) {
              const attrName = attr.slice(0, attrEq).trim().toLowerCase();
              const attrVal = attr.slice(attrEq + 1).trim();
              if (attrName === 'domain') cookie.domain = attrVal;
              else if (attrName === 'path') cookie.path = attrVal;
              else if (attrName === 'expires') cookie.expires = attrVal;
              else if (attrName === 'samesite') cookie.sameSite = attrVal;
            }
          }
        }

        cookies.push(cookie);
      }
    }

    return cookies;
  }

  private updateResponseMeta(response: ApiResponse): void {
    const statusEl = document.getElementById('meta-status');
    const timeEl = document.getElementById('meta-time');
    const sizeEl = document.getElementById('meta-size');

    if (statusEl) {
      statusEl.textContent = formatStatusLine(
        response.status,
        response.statusText
      );
      statusEl.title = '';
      statusEl.classList.remove(
        'meta-chip--success',
        'meta-chip--info',
        'meta-chip--warning',
        'meta-chip--error'
      );
      // Semantic status palette:
      //   2xx success → green
      //   3xx redirect → blue (informational, not a problem)
      //   4xx client  → amber/orange (user-actionable)
      //   5xx / 0    → red (server fault / network)
      if (response.status >= 200 && response.status < 300) {
        statusEl.classList.add('meta-chip--success');
      } else if (response.status >= 300 && response.status < 400) {
        statusEl.classList.add('meta-chip--info');
      } else if (response.status >= 400 && response.status < 500) {
        statusEl.classList.add('meta-chip--warning');
      } else {
        statusEl.classList.add('meta-chip--error');
      }
    }
    if (timeEl) timeEl.textContent = this.formatResponseTime(response.time);
    if (sizeEl) sizeEl.textContent = this.formatBytes(response.size);

    this.updateResponseTimestamp(response.timestamp);

    // Add status class to toolbar for subtle background tint
    const toolbar = document.querySelector('.response-toolbar');
    if (toolbar) {
      toolbar.classList.remove(
        'status-2xx',
        'status-3xx',
        'status-4xx',
        'status-5xx'
      );
      if (response.status >= 200 && response.status < 300) {
        toolbar.classList.add('status-2xx');
      } else if (response.status >= 300 && response.status < 400) {
        toolbar.classList.add('status-3xx');
      } else if (response.status >= 400 && response.status < 500) {
        toolbar.classList.add('status-4xx');
      } else if (response.status >= 500) {
        toolbar.classList.add('status-5xx');
      }
    }
  }

  private formatResponseTime(timeMs: number): string {
    if (timeMs >= 1000) {
      const timeInSeconds = timeMs / 1000;
      return `${timeInSeconds.toFixed(2)} s`;
    }
    return `${timeMs} ms`;
  }

  private updateResponseTimestamp(timestamp: number): void {
    const timestampElement = document.getElementById('response-timestamp');
    if (!timestampElement) return;

    timestampElement.textContent = formatResponseTimestamp(timestamp);
  }

  public switchTab(tab: string): void {
    const sections = this.container.querySelectorAll('.response-section');
    sections.forEach((section) => section.classList.remove('active'));

    const targetSection = document.getElementById(`response-${tab}`);
    targetSection?.classList.add('active');
  }

  private activeEditor():
    | MonacoJsonEditor
    | LargeJsonEditor
    | MonacoXmlEditor
    | null {
    return this.jsonEditor ?? this.monacoXmlEditor;
  }

  /** Open the find widget of the editor currently on screen. */
  public triggerMonacoSearch(): void {
    (this.rawEditor ?? this.activeEditor())?.triggerFind();
  }

  public toggleMonacoSearch(): void {
    (this.rawEditor ?? this.activeEditor())?.toggleFind();
  }

  private textEditor(): RawResponseEditor | null {
    return this.jsonEditor instanceof LargeJsonEditor
      ? this.jsonEditor
      : this.rawEditor;
  }

  selectedText(): string {
    const raw = this.textEditor();
    if (raw) return raw.selectedText();
    const active = this.activeEditor();
    if (active instanceof RawResponseEditor) return active.selectedText();
    const editor = active?.getEditor();
    const selection = editor?.getSelection();
    return selection
      ? (editor?.getModel()?.getValueInRange(selection) ?? '')
      : '';
  }

  public search(query: string): void {
    const text = this.textEditor();
    if (text) text.search(query);
    else this.activeEditor()?.triggerFind();
  }

  public navigateSearch(direction: number): void {
    const editor = this.rawEditor ?? this.activeEditor();
    if (editor instanceof RawResponseEditor) {
      void editor.navigate(direction);
      return;
    }
    const action =
      direction > 0
        ? 'editor.action.nextMatchFindAction'
        : 'editor.action.previousMatchFindAction';
    void editor?.getEditor()?.getAction(action)?.run();
  }

  public getSearchInfo(): { total: number; current: number } {
    return this.textEditor()?.getSearchInfo() ?? { total: 0, current: 0 };
  }

  public clearSearch(): void {
    const editor = this.rawEditor ?? this.activeEditor();
    if (editor instanceof RawResponseEditor) editor.clearSearch();
    else void editor?.getEditor()?.getAction('closeFindWidget')?.run();
  }

  public canSearch(): boolean {
    return !!(this.rawEditor || this.activeEditor());
  }

  public canFold(): boolean {
    return !!this.activeEditor();
  }

  public collapseAll(): void {
    this.activeEditor()?.foldAll();
  }

  public expandAll(): void {
    this.activeEditor()?.unfoldAll();
  }

  public scrollToTop(): void {
    const editor = this.rawEditor ?? this.activeEditor();
    if (editor) {
      editor.scrollToTop();
      return;
    }
    const responseBody = document.getElementById('response-body');
    if (responseBody) {
      responseBody.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  public scrollToBottom(): void {
    const editor = this.rawEditor ?? this.activeEditor();
    if (editor) {
      editor.scrollToBottom();
      return;
    }
    const responseBody = document.getElementById('response-body');
    if (responseBody) {
      responseBody.scrollTo({
        top: responseBody.scrollHeight,
        behavior: 'smooth',
      });
    }
  }

  public openFullscreen(): void {
    const xml = this.getPrettyXml();
    if (xml !== null && this.viewMode === 'pretty') {
      openFullscreenXml(xml, this.currentSoapFault);
      return;
    }
    if (
      (this.isJsonBody() || this.isXmlBody()) &&
      this.currentRawBody != null
    ) {
      // Expand the live view, preserving its virtualized document, search and selection.
      const panel =
        this.container
          .querySelector('#response-body')
          ?.closest<HTMLElement>('.response-panel') ?? this.container;
      if (panel === document.body) return;
      if (this.closeFullscreen) this.closeFullscreen();
      else
        this.closeFullscreen = expandResponsePanel(
          panel,
          () => {
            this.closeFullscreen = undefined;
          },
          () => this.textEditor()?.preserveScroll()
        );
    }
  }

  /** Pretty-printed XML body, or null when the body isn't XML. Falls back to the raw text. */
  public getPrettyXml(): string | null {
    if (this.currentFormatter !== 'xml' || !this.currentRawBody) return null;
    return this.formattedXml ?? this.currentRawBody;
  }

  public exportJson(): void {
    const body = this.currentRawBody;
    if (body == null || !this.isJsonBody()) return;
    showJsonExportModal(body, {
      serialize: async (format) => {
        const client = new ResponseTextClient(body);
        try {
          return (await client.run({ type: format })) ?? null;
        } finally {
          client.dispose();
        }
      },
    });
  }

  public isJsonBody(): boolean {
    return this.currentFormatter === 'json';
  }

  public isXmlBody(): boolean {
    return this.currentFormatter === 'xml';
  }

  public getJsonText(): string | null {
    if (!this.isJsonBody()) return null;
    return this.viewMode === 'pretty'
      ? (this.formattedJson ?? this.currentRawBody)
      : this.currentRawBody;
  }

  public clear(): void {
    this.closeFullscreen?.();
    this.textClient?.dispose();
    this.textClient = null;
    this.bodyStats = null;
    this.formattedJson = null;
    this.formattedXml = null;
    this.modeRevision++;
    document.getElementById('response-truncated-banner')?.remove();
    this.certificateBanner?.remove();
    this.certificateBanner = undefined;
    const bodyElement = document.getElementById('response-body');
    const headersElement = document.getElementById('response-headers');
    const timestampElement = document.getElementById('response-timestamp');

    this.disposeEditors();

    if (bodyElement) {
      bodyElement.innerHTML =
        '<div class="response-placeholder">Send a request to see the response here</div>';
    }

    if (headersElement) {
      headersElement.innerHTML =
        '<div class="response-placeholder">No response headers</div>';
    }

    const cookiesElement = document.getElementById('response-cookies');
    if (cookiesElement) {
      cookiesElement.innerHTML =
        '<div class="response-placeholder">No cookies in response</div>';
    }

    // Reset individual meta chips without destroying them
    const statusEl = document.getElementById('meta-status');
    const timeEl = document.getElementById('meta-time');
    const sizeEl = document.getElementById('meta-size');
    if (statusEl) {
      statusEl.textContent = '---';
      statusEl.title = '';
      statusEl.classList.remove(
        'meta-chip--success',
        'meta-chip--warning',
        'meta-chip--error'
      );
    }
    if (timeEl) timeEl.textContent = '---';
    if (sizeEl) sizeEl.textContent = '---';

    // Remove toolbar status tint
    const toolbar = document.querySelector('.response-toolbar');
    if (toolbar) {
      toolbar.classList.remove(
        'status-2xx',
        'status-3xx',
        'status-4xx',
        'status-5xx'
      );
    }

    if (timestampElement) {
      timestampElement.textContent = '';
    }

    this.currentFormatter = null;
    this.currentResponseTimestamp = null;
    this.detectedJsonBody = false;
    this.currentSoapFault = false;
    this.currentRawBody = null;
    this.viewMode = 'pretty';
    this.clearJsonPathTracking();
    this.emitJsonPath(null);
    this.updateSoapFaultBadge(false);
    this.emitModeChanged();
    this.emitControlsState();
  }

  private tryRestoreJsonViewState(): void {
    if (!this.jsonEditor || typeof this.currentResponseTimestamp !== 'number')
      return;

    const persistedState = this.monacoViewStateSelections.get(
      this.currentRequestId
    );
    if (
      !persistedState ||
      persistedState.responseTimestamp !== this.currentResponseTimestamp
    )
      return;

    this.jsonEditor.restoreViewState(persistedState.viewState);
  }

  private bodyLooksLikeJson(body: string): boolean {
    for (let i = 0, len = Math.min(body.length, 64); i < len; i++) {
      const ch = body.charCodeAt(i);
      // Skip whitespace and BOM
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 0xfeff)
        continue;
      return ch === 123 /* { */ || ch === 91 /* [ */;
    }
    return false;
  }

  private getHeaderValueCaseInsensitive(
    headers: Record<string, string>,
    headerName: string
  ): string | undefined {
    const direct = headers[headerName];
    if (typeof direct === 'string') {
      return direct;
    }

    const target = headerName.toLowerCase();
    const foundKey = Object.keys(headers).find(
      (key) => key.toLowerCase() === target
    );
    return foundKey ? headers[foundKey] : undefined;
  }

  private isJsonContentType(contentType: string): boolean {
    return /\bapplication\/(.+\+)?json\b/i.test(contentType);
  }

  private isXmlContentType(contentType: string): boolean {
    return /\b(application|text)\/(.+\+)?xml\b/i.test(contentType);
  }

  private formatXml(raw: string): boolean {
    const parsed = parseXml(raw);
    if (!parsed.document) return false;
    this.currentSoapFault = this.hasSoapFault(parsed.document);
    this.formattedXml = prettyPrintXml(parsed.document, raw);
    return true;
  }

  private hasSoapFault(documentNode: Document): boolean {
    const allElements = Array.from(documentNode.getElementsByTagName('*'));
    return allElements.some(
      (element) => element.localName?.toLowerCase() === 'fault'
    );
  }

  private updateSoapFaultBadge(hasFault: boolean): void {
    const faultChip = document.getElementById('meta-soap-fault');
    if (!faultChip) return;
    faultChip.style.display = hasFault ? 'inline-flex' : 'none';
  }

  private emitModeChanged(): void {
    document.dispatchEvent(
      new CustomEvent('response-viewer-mode-changed', {
        detail: {
          isJson: this.detectedJsonBody,
          formatter: this.currentFormatter,
        },
      })
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  // Bottom-bar controls: view mode, word wrap, font size, stats, JSON path
  // ─────────────────────────────────────────────────────────────────────

  /** Whether word-wrap / font-size controls apply to the current body. */
  private isEditorBody(): boolean {
    return this.currentFormatter === 'json' || this.currentFormatter === 'xml';
  }

  /** View modes available for the current body ([] when not switchable). */
  public getAvailableViewModes(): ResponseViewMode[] {
    return this.isEditorBody() ? ['pretty', 'raw'] : [];
  }

  public getViewMode(): ResponseViewMode {
    return this.viewMode;
  }

  public getWordWrap(): boolean {
    return this.wordWrap;
  }

  public getFontSize(): number {
    return this.fontSize;
  }

  public setWordWrap(on: boolean): void {
    this.wordWrap = on;
    this.applyViewPrefs();
    this.emitControlsState();
  }

  public adjustFontSize(delta: number): void {
    const next = clampBodyFontSize(this.fontSize + delta);
    if (next === this.fontSize) return;
    setBodyFontSize(next);
    showFontSizeIndicator(
      this.container.querySelector<HTMLElement>('#response-body'),
      next
    );
  }

  /** Byte / char / line counts for the raw response body. */
  public getBodyStats(): BodyStats | null {
    return this.bodyStats;
  }

  public async setViewMode(mode: ResponseViewMode): Promise<void> {
    if (mode === this.viewMode || !this.getAvailableViewModes().includes(mode))
      return;
    const body = document.getElementById('response-body');
    const client = this.textClient;
    if (!body || !client) return;
    const revision = ++this.modeRevision;
    this.viewMode = mode;

    if (mode === 'raw') {
      this.setupRawView(body, this.currentRawBody ?? '');
    } else {
      const notice = body.querySelector('.large-json-notice');
      const button = notice?.querySelector('button');
      if (button) {
        button.disabled = true;
        button.textContent = 'Formatting…';
      }
      const isJson = this.isJsonBody();
      if (!isJson && this.formattedXml == null && this.currentRawBody != null) {
        if (this.largeBody)
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (client !== this.textClient || revision !== this.modeRevision)
          return;
        this.formatXml(this.currentRawBody);
      }
      const formatted = isJson
        ? (this.formattedJson ?? (await client.run({ type: 'pretty' })))
        : this.formattedXml;
      if (client !== this.textClient || revision !== this.modeRevision) return;
      if (formatted == null) {
        this.viewMode = 'raw';
        const message = notice?.querySelector('.large-json-notice__message');
        if (message)
          message.textContent = `Could not format this response as ${isJson ? 'JSON' : 'XML'}.`;
        if (button) {
          button.disabled = false;
          button.textContent = 'Pretty Print';
        }
      } else if (!isJson) {
        this.setupXmlView(body, formatted, this.currentSoapFault);
        this.updateSoapFaultBadge(this.currentSoapFault);
      } else {
        this.formattedJson = formatted;
        if (!(await this.setupJsonViewer(body, formatted))) return;
      }
    }
    this.rememberLargeJsonViewMode();
    this.emitModeChanged();
    this.afterBodyRendered();
  }

  private rememberLargeJsonViewMode(): void {
    const timestamp = this.currentResponseTimestamp;
    if (!this.largeBody || !this.isJsonBody() || timestamp === null) return;
    const selected = this.viewMode === 'pretty';
    const remembered = this.largeJsonPrettySelections.get(
      this.currentRequestId
    );
    if (selected === (remembered === timestamp)) return;
    this.setLargeJsonPrettySelection(
      this.currentRequestId,
      selected ? timestamp : undefined
    );
    document.dispatchEvent(
      new CustomEvent('response-large-json-pretty-selected', {
        detail: {
          tabId: this.currentRequestId,
          responseTimestamp: timestamp,
          selected,
        },
      })
    );
  }

  /** Apply the current word-wrap / font-size preferences to the live view. */
  private applyViewPrefs(): void {
    this.rawEditor?.setWordWrap(this.wordWrap);
    this.rawEditor?.setFontSize(this.fontSize);
    this.jsonEditor?.setWordWrap(this.wordWrap);
    this.jsonEditor?.setFontSize(this.fontSize);
    this.monacoXmlEditor?.setWordWrap(this.wordWrap);
    this.monacoXmlEditor?.setFontSize(this.fontSize);
  }

  /** Runs after any body (re)render to sync prefs, path tracking and state. */
  private afterBodyRendered(): void {
    this.applyViewPrefs();
    this.attachJsonPathTracking();
    this.emitControlsState();
  }

  private clearJsonPathTracking(): void {
    this.jsonPathDisposable?.();
    this.jsonPathDisposable = null;
  }

  private emitJsonPath(path: string | null): void {
    document.dispatchEvent(
      new CustomEvent('response-json-path-changed', { detail: { path } })
    );
  }

  private attachJsonPathTracking(): void {
    this.clearJsonPathTracking();

    if (
      this.currentFormatter !== 'json' ||
      this.viewMode !== 'pretty' ||
      !this.jsonEditor
    ) {
      this.emitJsonPath(null);
      return;
    }

    const client = this.textClient;
    let timer: ReturnType<typeof setTimeout>;
    let revision = 0;
    const update = (offset: number): void => {
      clearTimeout(timer);
      const cursorRevision = ++revision;
      if (offset === 0) {
        this.emitJsonPath('root');
        return;
      }
      timer = setTimeout(async () => {
        const path = await client?.run({ type: 'path', offset });
        if (cursorRevision === revision && path !== undefined)
          this.emitJsonPath(path);
      }, 80);
    };
    if (this.jsonEditor instanceof LargeJsonEditor) {
      const detach = this.jsonEditor.trackCursor(update);
      this.jsonPathDisposable = (): void => {
        revision++;
        clearTimeout(timer);
        detach();
      };
      return;
    }
    const editor = this.jsonEditor.getEditor();
    const model = editor?.getModel();
    if (!editor || !model) {
      this.emitJsonPath(null);
      return;
    }
    const listener = editor.onDidChangeCursorPosition((e) =>
      update(model.getOffsetAt(e.position))
    );
    this.jsonPathDisposable = (): void => {
      revision++;
      clearTimeout(timer);
      listener.dispose();
    };
    const pos = editor.getPosition();
    update(pos ? model.getOffsetAt(pos) : 0);
  }

  private emitControlsState(): void {
    document.dispatchEvent(
      new CustomEvent('response-controls-state', {
        detail: {
          hasBody: this.currentRawBody != null && this.currentFormatter != null,
          availableModes: this.getAvailableViewModes(),
          viewMode: this.viewMode,
          editorApplicable: !!this.rawEditor || this.isEditorBody(),
          wordWrap: this.wordWrap,
          fontSize: this.fontSize,
          stats: this.getBodyStats(),
        },
      })
    );
  }

  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 B';

    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));

    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  private isImageContentType(contentType: string): boolean {
    return /^image\/(png|jpe?g|gif|webp|svg\+xml|bmp|ico|x-icon)/i.test(
      contentType.trim()
    );
  }

  private isHtmlContentType(contentType: string): boolean {
    return /\btext\/html\b/i.test(contentType);
  }

  private setupImageView(
    container: HTMLElement,
    body: string,
    contentType: string
  ): void {
    this.disposeEditors();

    container.innerHTML = '';

    const wrapper = document.createElement('div');
    wrapper.style.cssText =
      'display:flex;align-items:center;justify-content:center;width:100%;height:100%;padding:16px;overflow:auto;background:var(--bg-primary);';

    const img = document.createElement('img');
    const mimeType = contentType.split(';')[0].trim();

    // Detect if body is base64 encoded binary
    const isBase64 = /^[A-Za-z0-9+/\n\r]+=*$/.test(body.trim());
    if (isBase64) {
      img.src = `data:${mimeType};base64,${body.replace(/\s/g, '')}`;
    } else if (mimeType.includes('svg')) {
      const blob = new Blob([body], { type: mimeType });
      img.src = URL.createObjectURL(blob);
    } else {
      // Binary data represented as string - try to create a data URI
      const base64 = btoa(
        body
          .split('')
          .map((c) => String.fromCharCode(c.charCodeAt(0) & 0xff))
          .join('')
      );
      img.src = `data:${mimeType};base64,${base64}`;
    }

    img.style.cssText =
      'max-width:100%;max-height:100%;object-fit:contain;border-radius:4px;';
    img.alt = 'Response image';

    wrapper.appendChild(img);
    container.appendChild(wrapper);
  }

  private setupHtmlPreview(container: HTMLElement, body: string): void {
    this.disposeEditors();

    container.innerHTML = '';

    const toolbar = document.createElement('div');
    toolbar.style.cssText =
      'display:flex;gap:8px;padding:8px 12px;border-bottom:1px solid var(--border-color);background:var(--bg-secondary);';

    let showingPreview = !this.largeBody;

    const previewBtn = document.createElement('button');
    previewBtn.className = 'response-action-btn';
    previewBtn.classList.toggle('active', showingPreview);
    previewBtn.textContent = 'Preview';

    const sourceBtn = document.createElement('button');
    sourceBtn.className = 'response-action-btn';
    sourceBtn.classList.toggle('active', !showingPreview);
    sourceBtn.textContent = 'Source';

    toolbar.appendChild(previewBtn);
    toolbar.appendChild(sourceBtn);

    const contentArea = document.createElement('div');
    contentArea.style.cssText = 'flex:1;min-height:0;overflow:auto;';

    const renderPreview = (): void => {
      this.disposeEditors();
      contentArea.innerHTML = '';
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-same-origin');
      iframe.style.cssText =
        'width:100%;height:100%;border:none;background:white;';
      contentArea.appendChild(iframe);
      const iframeDoc =
        iframe.contentDocument || iframe.contentWindow?.document;
      if (iframeDoc) {
        iframeDoc.open();
        iframeDoc.write(body);
        iframeDoc.close();
      }
    };

    const renderSource = (): void => {
      contentArea.innerHTML = '';
      if (this.largeBody) this.setupRawView(contentArea, body);
      else contentArea.appendChild(this.buildPlainTextElement(body));
    };

    previewBtn.addEventListener('click', () => {
      if (showingPreview) return;
      showingPreview = true;
      previewBtn.classList.add('active');
      sourceBtn.classList.remove('active');
      renderPreview();
      this.emitModeChanged();
      this.emitControlsState();
    });

    sourceBtn.addEventListener('click', () => {
      if (!showingPreview) return;
      showingPreview = false;
      sourceBtn.classList.add('active');
      previewBtn.classList.remove('active');
      renderSource();
      this.emitModeChanged();
      this.emitControlsState();
    });

    const wrapper = document.createElement('div');
    wrapper.style.cssText =
      'display:flex;flex-direction:column;width:100%;height:100%;';
    wrapper.appendChild(toolbar);
    wrapper.appendChild(contentArea);

    container.appendChild(wrapper);
    contentArea.style.display = 'flex';
    contentArea.style.flexDirection = 'column';
    if (showingPreview) renderPreview();
    else renderSource();
  }

  public destroy(): void {
    this.certificateBanner?.remove();
    this.certificateBanner = undefined;
    document.removeEventListener('tabs-changed', this.prunePrettyViews);
    this.prettyCache.keepTabs(new Set());
    document.removeEventListener(
      BODY_FONT_SIZE_CHANGED_EVENT,
      this.onFontSizeChanged
    );
    this.closeFullscreen?.();
    this.textClient?.dispose();
    this.textClient = null;
    this.formattedJson = null;
    this.formattedXml = null;
    this.currentRawBody = null;
    this.disposeEditors();
    this.currentFormatter = null;
    this.detectedJsonBody = false;
    this.currentSoapFault = false;
  }

  private disposeEditors(): void {
    this.clearJsonPathTracking();
    this.rawEditor?.dispose();
    this.rawEditor = null;
    if (this.jsonEditor) {
      this.jsonEditor.dispose();
      this.jsonEditor = null;
    }
    if (this.monacoXmlEditor) {
      this.monacoXmlEditor.dispose();
      this.monacoXmlEditor = null;
    }
  }
}
