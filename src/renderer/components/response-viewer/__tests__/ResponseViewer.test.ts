/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PrettyJsonLayout } from '../pretty-json-layout';
import { ResponseTextClient } from '../response-text-client';
import { ResponseViewer } from '../ResponseViewer';

// Mock Monaco editors since they need a full browser environment
vi.mock('../../request/MonacoJsonEditor', () => ({
  MonacoJsonEditor: vi.fn().mockImplementation(() => ({
    dispose: vi.fn(),
    saveViewState: vi.fn(),
    restoreViewState: vi.fn(),
    setWordWrap: vi.fn(),
    setFontSize: vi.fn(),
    getFontSize: vi.fn(() => 12),
    getEditor: vi.fn(() => null),
  })),
}));

vi.mock('../../request/MonacoXmlEditor', () => ({
  MonacoXmlEditor: vi.fn().mockImplementation(() => ({
    dispose: vi.fn(),
    setWordWrap: vi.fn(),
    setFontSize: vi.fn(),
    getEditor: vi.fn(() => null),
  })),
}));

vi.mock('../../json-viewer/utilities', () => ({
  JsonViewerUtilities: {
    format: vi.fn(),
  },
}));

function createContainer(): HTMLElement {
  const container = document.createElement('div');
  container.id = 'response-container';
  document.body.appendChild(container);
  return container;
}

// Mock URL.createObjectURL for jsdom
if (typeof URL.createObjectURL === 'undefined') {
  URL.createObjectURL = vi.fn(() => 'blob:mock-url');
}
if (typeof URL.revokeObjectURL === 'undefined') {
  URL.revokeObjectURL = vi.fn();
}

// CodeMirror measures visible text on the next animation frame. jsdom
// implements Range but has no layout engine to provide these measurements.
if (!Range.prototype.getClientRects) {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  });
}

describe('ResponseViewer', () => {
  let container: HTMLElement;
  let viewer: ResponseViewer;

  beforeEach(() => {
    document.body.innerHTML = '';
    container = createContainer();
    viewer = new ResponseViewer(container, {
      prettyConfig: {},
      rawConfig: { wrapLines: true, fontSize: 12 },
      headersConfig: { showSize: true, groupByType: false },
    });
  });

  describe('ensureResponseSections', () => {
    it('creates body, headers, cookies, and meta sections', () => {
      expect(container.querySelector('#response-body')).toBeTruthy();
      expect(container.querySelector('#response-headers')).toBeTruthy();
      expect(container.querySelector('#response-cookies')).toBeTruthy();
      expect(container.querySelector('#response-meta')).toBeTruthy();
    });
  });

  describe('certificate failures', () => {
    const diagnostics = {
      error: 'Network Error',
      code: 'SELF_SIGNED_CERT_IN_CHAIN',
      details: '<img src=x onerror=alert(1)>',
      certificate: { issuer: 'Untrusted issuer text' },
    };
    const failure = {
      status: 495,
      statusText: 'Untrusted Certificate Chain',
      certificateError: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(diagnostics),
      time: 30,
      size: 160,
      timestamp: 1,
    };
    const banner = (): HTMLElement | null =>
      container.querySelector('.response-certificate-banner');

    it('opens settings from fullscreen without copying diagnostics into the banner or event', async () => {
      container.className = 'response-panel';
      await viewer.displayResponse(failure);
      const notice = banner()!;
      expect(notice.nextElementSibling?.id).toBe('response-body');
      expect(notice.textContent).toContain('server certificate');
      expect(notice.textContent).not.toContain(diagnostics.details);
      expect(notice.textContent).not.toContain(diagnostics.certificate.issuer);
      expect(notice.querySelector('img')).toBeNull();
      expect(JSON.parse(viewer.getJsonText()!)).toEqual(diagnostics);
      await viewer.setViewMode('raw');
      expect(viewer.getJsonText()).toBe(failure.body);
      expect(banner()).toBe(notice);
      viewer.openFullscreen();
      expect(document.querySelector('.json-fullscreen-modal')).toBeTruthy();
      const open = vi.fn();
      document.addEventListener('open-certificate-settings', open, {
        once: true,
      });
      const button = notice.querySelector('button')!;
      expect(button.textContent).toBe('Security & Certificates');
      button.click();
      expect(open).toHaveBeenCalledOnce();
      expect(open.mock.calls[0][0].detail).toBeNull();
      expect(document.querySelector('.json-fullscreen-modal')).toBeNull();
      viewer.destroy();
      expect(banner()).toBeNull();
    });

    it.each([
      ['CERT_HAS_EXPIRED', 'expired'],
      ['ERR_TLS_CERT_ALTNAME_INVALID', 'request URL'],
      ['ERR_SSL_SSLV3_ALERT_BAD_CERTIFICATE', 'client certificate'],
    ])('offers specific guidance for %s', async (code, guidance) => {
      await viewer.displayResponse({
        ...failure,
        body: JSON.stringify({
          error: 'Network Error',
          code,
          details: 'reason',
        }),
      });
      expect(banner()?.textContent).toContain(guidance);
      viewer.destroy();
    });

    it('replaces the banner on a new failure and removes it on a response change or clear', async () => {
      await viewer.displayResponse(failure);
      await viewer.displayResponse({
        ...failure,
        body: JSON.stringify({
          ...diagnostics,
          code: 'ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED',
        }),
      });
      expect(
        container.querySelectorAll('.response-certificate-banner')
      ).toHaveLength(1);
      expect(banner()?.textContent).toContain('client certificate');
      await viewer.displayResponse({ ...failure, status: 200, body: '{}' });
      expect(banner()).toBeNull();
      await viewer.displayResponse(failure);
      viewer.clear();
      expect(banner()).toBeNull();
      viewer.destroy();
    });

    it.each([
      { certificateError: undefined },
      { truncated: true },
      { body: 'null' },
      { body: 'invalid json' },
      { body: JSON.stringify({ ...diagnostics, code: [] }) },
      { body: JSON.stringify({ ...diagnostics, error: 'Remote error' }) },
      { body: JSON.stringify({ ...diagnostics, details: null }) },
    ])('ignores remote or malformed 495 responses %j', async (override) => {
      await viewer.displayResponse({ ...failure, ...override });
      expect(banner()).toBeNull();
      viewer.destroy();
    });
  });

  describe('displayResponse with image content-type', () => {
    it('renders an img element for image/png', async () => {
      await viewer.displayResponse({
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': 'image/png' },
        body: 'iVBORw0KGgoAAAANSUhEUg==',
        time: 100,
        size: 24,
        timestamp: Date.now(),
      });

      const bodyEl = container.querySelector('#response-body');
      expect(bodyEl?.querySelector('img')).toBeTruthy();
    });

    it('renders an img element for image/jpeg', async () => {
      await viewer.displayResponse({
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': 'image/jpeg' },
        body: '/9j/4AAQSkZJRgABAQ==',
        time: 100,
        size: 20,
        timestamp: Date.now(),
      });

      const bodyEl = container.querySelector('#response-body');
      expect(bodyEl?.querySelector('img')).toBeTruthy();
    });

    it('renders an img element for image/svg+xml', async () => {
      await viewer.displayResponse({
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': 'image/svg+xml' },
        body: '<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>',
        time: 100,
        size: 60,
        timestamp: Date.now(),
      });

      const bodyEl = container.querySelector('#response-body');
      expect(bodyEl?.querySelector('img')).toBeTruthy();
    });
  });

  describe('displayResponse with HTML content-type', () => {
    it('renders HTML preview with iframe for text/html', async () => {
      await viewer.displayResponse({
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
        body: '<html><body><h1>Hello</h1></body></html>',
        time: 100,
        size: 40,
        timestamp: Date.now(),
      });

      const bodyEl = container.querySelector('#response-body');
      expect(bodyEl?.querySelector('iframe')).toBeTruthy();
    });

    it('shows Preview and Source buttons for HTML', async () => {
      await viewer.displayResponse({
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': 'text/html' },
        body: '<html><body>Test</body></html>',
        time: 100,
        size: 30,
        timestamp: Date.now(),
      });

      const bodyEl = container.querySelector('#response-body');
      const buttons = bodyEl?.querySelectorAll('button');
      const labels = Array.from(buttons || []).map((b) => b.textContent);
      expect(labels).toContain('Preview');
      expect(labels).toContain('Source');
    });

    it('does NOT show HTML preview for error responses', async () => {
      await viewer.displayResponse({
        status: 500,
        statusText: 'Internal Server Error',
        headers: { 'Content-Type': 'text/html' },
        body: '<html><body>Error</body></html>',
        time: 100,
        size: 30,
        timestamp: Date.now(),
      });

      const bodyEl = container.querySelector('#response-body');
      expect(bodyEl?.querySelector('iframe')).toBeFalsy();
    });
  });

  describe('displayResponse with empty body', () => {
    it('shows placeholder for no body', async () => {
      await viewer.displayResponse({
        status: 204,
        statusText: 'No Content',
        headers: {},
        body: '',
        time: 50,
        size: 0,
        timestamp: Date.now(),
      });

      const bodyEl = container.querySelector('#response-body');
      expect(bodyEl?.textContent).toContain('No response body');
    });
  });

  describe('cookies parsing', () => {
    it('parses Set-Cookie headers into cookies table', async () => {
      await viewer.displayResponse({
        status: 200,
        statusText: 'OK',
        headers: {
          'Content-Type': 'application/json',
          'Set-Cookie':
            'session=abc123; Path=/; HttpOnly, theme=dark; Path=/; Secure',
        },
        body: '{"ok":true}',
        time: 100,
        size: 11,
        timestamp: Date.now(),
      });

      const cookiesEl = container.querySelector('#response-cookies');
      expect(cookiesEl).toBeTruthy();
      // Should contain a table with cookie data
      const table = cookiesEl?.querySelector('table');
      if (table) {
        expect(table.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
      }
    });
  });

  describe('setRequestId', () => {
    it('sets the current request id', () => {
      viewer.setRequestId('req-123');
      // No error thrown
      expect(true).toBe(true);
    });
  });

  describe('destroy', () => {
    it('cleans up without throwing', () => {
      expect(() => viewer.destroy()).not.toThrow();
    });
  });

  describe('clear', () => {
    it('resets body content', () => {
      viewer.clear();
      const bodyEl = container.querySelector('#response-body');
      // clear() shows the default placeholder
      expect(bodyEl?.textContent).toBeTruthy();
    });
  });
});

describe('large, single-line inventory responses', () => {
  let container: HTMLElement;
  let viewer: ResponseViewer;
  const response = (body: string, timestamp = 1) => ({
    body,
    timestamp,
    headers: { 'Content-Type': 'application/json' },
    status: 200,
    statusText: 'OK',
    time: 5,
    size: body.length,
  });

  beforeEach(() => {
    document.body.replaceChildren();
    container = createContainer();
    viewer = new ResponseViewer(container, {
      prettyConfig: {},
      rawConfig: { wrapLines: true, fontSize: 12 },
      headersConfig: { showSize: true, groupByType: false },
    });
  });

  it('keeps the whole raw body searchable beyond the rendered viewport', async () => {
    const raw = JSON.stringify(
      Array.from({ length: 300 }, (_, i) => ({
        description: 'inventory '.repeat(820),
        id: 'product-' + i,
      }))
    );
    await viewer.displayResponse(response(raw));
    expect(viewer.getViewMode()).toBe('raw');
    expect(viewer.getJsonText()).toBe(raw);
    expect(viewer.canFold()).toBe(false);
    expect(viewer.getBodyStats()?.lines).toBe(1);
    expect(document.querySelector('.raw-response-key')?.textContent).toBe(
      '"description"'
    );
    expect(
      document.querySelector('.cm-content')?.textContent?.length
    ).toBeLessThan(40000);
    viewer.toggleMonacoSearch();
    const input = document.querySelector<HTMLInputElement>(
      '.floating-search-input'
    )!;
    input.value = 'PRODUCT-299';
    input.dispatchEvent(new Event('input'));
    await vi.waitFor(() =>
      expect(viewer.getSearchInfo()).toEqual({ total: 1, current: 1 })
    );
    viewer.clear();
    expect(viewer.getJsonText()).toBe(null);
  });

  it('restores the same formatted editor synchronously without mounting Raw or reformatting', async () => {
    const payload = { ...response('{"value":42}'), size: 3 * 1024 * 1024 };
    viewer.setRequestId('large');
    await viewer.displayResponse(payload);
    await viewer.setViewMode('pretty');
    const editor = document.querySelector('#response-monaco-json-container')!;
    viewer.suspendPrettyView();
    viewer.setRequestId('other');
    await viewer.displayResponse(response('{"other":1}'));
    viewer.setRequestId('large');
    const run = vi.spyOn(ResponseTextClient.prototype, 'run');
    try {
      const restored = viewer.displayResponse({ ...payload });
      expect(document.querySelector('#response-monaco-json-container')).toBe(
        editor
      );
      expect(document.querySelector('.large-json-notice')).toBeNull();
      await restored;
      expect(
        run.mock.calls.filter(([command]) => command.type === 'pretty')
      ).toHaveLength(0);
      viewer.suspendPrettyView();
      await viewer.displayResponse({ ...payload, body: '{"value":43}' });
      expect(viewer.getJsonText()).toContain('43');
      expect(
        document.querySelector('#response-monaco-json-container')
      ).not.toBe(editor);
    } finally {
      run.mockRestore();
      viewer.destroy();
    }
  });

  it('renders, folds, restores and releases a large Pretty response without mounting Monaco', async () => {
    const body = '[\n' + '  {"id":1},\n'.repeat(180000) + '  {"id":2}\n]';
    const capture = response(body);
    viewer.setRequestId('inventory');
    await viewer.displayResponse(capture);
    await viewer.setViewMode('pretty');
    const host = container.querySelector('.pretty-json-editor')!;
    expect(host).toBeTruthy();
    expect(host.querySelectorAll('.cm-line').length).toBeLessThan(300);
    expect(host.querySelector('.raw-response-key')?.textContent).toBe('"id"');
    expect(viewer.getJsonText()).toMatch(/"id": 2\s*}\s*]$/);
    expect(viewer.canFold()).toBe(true);
    viewer.collapseAll();
    expect(host.querySelector('.cm-foldPlaceholder')).toBeTruthy();
    const snapshot = viewer.captureMonacoViewState()!;
    viewer.suspendPrettyView();
    viewer.setRequestId('small');
    await viewer.displayResponse(response('{"small":true}', 2));
    viewer.setRequestId('inventory');
    await viewer.displayResponse(capture);
    expect(container.querySelector('.pretty-json-editor')).toBe(host);
    expect(host.querySelector('.cm-foldPlaceholder')).toBeTruthy();
    viewer.expandAll();
    expect(host.querySelector('.cm-foldPlaceholder')).toBeNull();
    viewer.toggleMonacoSearch();
    expect(
      host.querySelector<HTMLElement>('.floating-search-bar')?.style.display
    ).toBe('flex');
    viewer.search('"id": 2');
    await vi.waitFor(() =>
      expect(viewer.getSearchInfo()).toEqual({ total: 1, current: 1 })
    );
    viewer.clearSearch();
    expect(
      host.querySelector<HTMLElement>('.floating-search-bar')?.style.display
    ).toBe('none');
    viewer.suspendPrettyView();
    document.dispatchEvent(
      new CustomEvent('tabs-changed', { detail: { tabs: [] } })
    );
    expect(host.querySelector('.cm-editor')).toBeNull();
    await viewer.displayResponse(capture);
    expect(viewer.getViewMode()).toBe('raw');
    viewer.setMonacoViewStateSelection(
      'inventory',
      snapshot.responseTimestamp,
      snapshot.viewState
    );
    await viewer.setViewMode('pretty');
    expect(container.querySelector('.cm-foldPlaceholder')).toBeTruthy();
    viewer.destroy();
  });

  it('remembers switching a large response back to Raw when it reopens', async () => {
    const payload = { ...response('{"value":42}'), size: 3 * 1024 * 1024 };
    await viewer.displayResponse(payload);
    await viewer.setViewMode('pretty');
    expect(viewer.getViewMode()).toBe('pretty');
    const selection = vi.fn();
    document.addEventListener(
      'response-large-json-pretty-selected',
      selection,
      { once: true }
    );
    await viewer.setViewMode('raw');
    expect(selection.mock.calls[0][0].detail.selected).toBe(false);
    await viewer.displayResponse(payload);
    expect(viewer.getViewMode()).toBe('raw');
    viewer.clear();
  });

  it('defers large XML formatting and preserves a searchable raw log or error body', async () => {
    const xml = {
      ...response('<root><sku>1</sku></root>'),
      headers: { 'Content-Type': 'application/xml' },
      size: 3 * 1024 * 1024,
    };
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
    await viewer.displayResponse(xml);
    expect(parse).not.toHaveBeenCalled();
    expect(viewer.isXmlBody()).toBe(true);
    expect(viewer.getViewMode()).toBe('raw');
    expect(viewer.canFold()).toBe(false);
    expect(viewer.canSearch()).toBe(true);
    await viewer.setViewMode('pretty');
    expect(viewer.canFold()).toBe(true);
    expect(viewer.getPrettyXml()).toContain('  <sku>1</sku>');
    parse.mockRestore();
    await viewer.displayResponse({
      ...xml,
      body: 'large log',
      status: 500,
      headers: { 'Content-Type': 'text/plain' },
    });
    expect(viewer.getAvailableViewModes()).toEqual([]);
    expect(viewer.canSearch()).toBe(true);
    expect(document.querySelector('.cm-content')?.textContent).toBe(
      'large log'
    );
    viewer.destroy();
  });

  it('opens large HTML in a bounded source view and allows an explicit preview', async () => {
    await viewer.displayResponse({
      ...response('<html><body>large</body></html>'),
      size: 4 * 1024 * 1024,
      headers: { 'Content-Type': 'text/html' },
    });
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.querySelector('.cm-content')?.textContent).toContain(
      '<body>'
    );
    const buttons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#response-body button')
    );
    buttons.find((b) => b.textContent === 'Preview')!.click();
    expect(document.querySelector('iframe')).toBeTruthy();
    expect(viewer.canSearch()).toBe(false);
    buttons.find((b) => b.textContent === 'Source')!.click();
    expect(viewer.canSearch()).toBe(true);
    viewer.destroy();
  });

  it('enlarges the existing response panel and restores it on Escape', async () => {
    const panel = document.querySelector('#response-container')!;
    panel.className = 'response-panel';
    await viewer.displayResponse(response('{"id":"large"}'));
    viewer.openFullscreen();
    expect(
      document.querySelector('.json-fullscreen-modal .response-panel')
    ).toBe(panel);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(panel.parentNode).toBe(document.body);
    expect(document.querySelector('.json-fullscreen-modal')).toBeNull();
    viewer.destroy();
  });

  it('captures Escape before the focused editor consumes it and restores focus', async () => {
    container.className = 'response-panel';
    await viewer.displayResponse(response('{"id":1}'));
    const opener = document.createElement('button');
    opener.id = 'enlarge-btn';
    container.append(opener);
    viewer.openFullscreen();
    const button = document.querySelector<HTMLButtonElement>(
      '.json-fullscreen-modal .close-btn'
    )!;
    expect(button.querySelector('svg.ui-icon')).toBeTruthy();
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(document.activeElement).toBe(button);
    const editor = document.createElement('textarea');
    container.append(editor);
    editor.addEventListener('keydown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    editor.focus();
    editor.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
    );
    expect(container.parentElement).toBe(document.body);
    expect(document.activeElement).toBe(opener);
    viewer.openFullscreen();
    document
      .querySelector<HTMLButtonElement>('.json-fullscreen-modal .close-btn')!
      .click();
    expect(container.parentElement).toBe(document.body);
    viewer.destroy();
  });

  it('leaves Escape to a nested search or export then restores the response once', async () => {
    container.className = 'response-panel';
    await viewer.displayResponse(response('{"id":1}'));
    viewer.openFullscreen();
    const modal = document.querySelector<HTMLElement>(
      '.json-fullscreen-modal'
    )!;
    for (const className of ['find-widget visible', 'export-modal-overlay']) {
      const overlay = document.createElement('div');
      overlay.className = className;
      container.append(overlay);
      const escape = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      overlay.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(false);
      expect(modal.isConnected).toBe(true);
      overlay.remove();
    }
    modal.click();
    expect(modal.isConnected).toBe(false);
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
    viewer.destroy();
  });

  it('cancels the large layout when the viewer is destroyed during preparation', async () => {
    const capture = response(
      JSON.stringify({ data: 'a'.repeat(2 * 1024 * 1024) })
    );
    await viewer.displayResponse(capture);
    const prepare = vi
      .spyOn(PrettyJsonLayout, 'prepare')
      .mockImplementationOnce(async (_, current) => {
        viewer.destroy();
        expect(current()).toBe(false);
        return null;
      });
    try {
      await viewer.setViewMode('pretty');
      expect(prepare).toHaveBeenCalledOnce();
      expect(
        container.querySelector('.cm-editor, .response-json-host')
      ).toBeNull();
    } finally {
      prepare.mockRestore();
    }
  });

  it('discards a pending Pretty Print when a different response arrives', async () => {
    const staleBody = '{"items":[' + '"sku",'.repeat(370000) + '"old"]}';
    await viewer.displayResponse(response(staleBody));
    const formatting = viewer.setViewMode('pretty');
    await viewer.displayResponse(response('{"new":true}', 2));
    await formatting;
    expect(viewer.getJsonText()).toBe('{\n  "new": true\n}');
    expect(viewer.getBodyStats()?.chars).toBe(12);
    viewer.destroy();
  });
});
