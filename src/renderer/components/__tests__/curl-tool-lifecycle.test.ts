/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../request/MonacoJsonEditor', () => ({
  MonacoJsonEditor: vi.fn(() => ({ dispose: vi.fn() })),
}));
vi.mock('../request/MonacoXmlEditor', () => ({
  MonacoXmlEditor: vi.fn(() => ({ dispose: vi.fn() })),
}));
import { CurlToolManager } from '../CurlToolManager';
import { CurlExecuteResponse } from '../../../shared/types';
const response = (body = 'response'): CurlExecuteResponse => ({
  id: 'response',
  status: 200,
  statusText: 'OK',
  body,
  headers: { 'Content-Type': 'text/plain' },
  time: 1,
  size: body.length,
  parsed: {
    method: 'GET',
    url: 'https://example.test/',
    headers: {},
    flags: [],
  },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const execute = vi.fn();
const cancel = vi.fn();
let manager: CurlToolManager;
beforeEach(() => {
  vi.clearAllMocks();
  cancel.mockResolvedValue(true);
  document.body.innerHTML = '<div id="curl-tool-tab"></div>';
  Object.defineProperty(window, 'restbro', {
    configurable: true,
    value: { curl: { execute, cancel } },
  });
  manager = new CurlToolManager();
  manager.initialize();
  (document.getElementById('curl-tool-input') as HTMLTextAreaElement).value =
    'curl https://example.test';
});
describe('cURL tab lifecycle', () => {
  it.each(['resolve', 'reject'] as const)(
    'an old %s after cancel does not clear the next request',
    async (outcome) => {
      const first = deferred<CurlExecuteResponse>();
      const second = deferred<CurlExecuteResponse>();
      execute
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const a = manager['execute']();
      await manager['cancel']();
      const b = manager['execute']();
      if (outcome === 'resolve') first.resolve(response('old'));
      else first.reject(new Error('old error'));
      await a;
      expect(document.getElementById('curl-loading')!.style.display).not.toBe(
        'none'
      );
      expect(document.getElementById('curl-error-section')!.style.display).toBe(
        'none'
      );
      second.resolve(response('new'));
      await b;
      expect(
        document.getElementById('curl-response-body-content')!.textContent
      ).toContain('new');
      expect(document.getElementById('curl-loading')!.style.display).toBe(
        'none'
      );
    }
  );
  it('shows and restores HTTP error bodies alongside curl exit errors', async () => {
    execute.mockResolvedValue({
      ...response('server failed'),
      status: 500,
      statusText: 'Internal Server Error',
      error: 'cURL error 22',
      exitCode: 22,
    });
    await manager['execute']();
    expect(
      document.getElementById('curl-response-section')!.style.display
    ).not.toBe('none');
    expect(document.getElementById('curl-error-content')!.textContent).toBe(
      'cURL error 22'
    );
    manager['clearInput']();
    (document.querySelector('.curl-tool__history-item') as HTMLElement).click();
    expect(
      document.getElementById('curl-response-body-content')!.textContent
    ).toContain('server failed');
    expect(
      document.getElementById('curl-response-section')!.style.display
    ).not.toBe('none');
  });
  it('cancels before clearing and ignores the detached response', async () => {
    const pending = deferred<CurlExecuteResponse>();
    execute.mockReturnValue(pending.promise);
    const run = manager['execute']();
    manager['clearInput']();
    pending.resolve(response('old'));
    await run;
    expect(cancel).toHaveBeenCalledOnce();
    expect(
      document.getElementById('curl-response-section')!.style.display
    ).toBe('none');
  });
  it('redacts credentials in parsed headers, flags, URLs and response headers', async () => {
    execute.mockResolvedValue({
      ...response(),
      headers: { 'Set-Cookie': 'secret-cookie' },
      parsed: {
        method: 'GET',
        url: 'https://user:secret-password@example.test/?token=secret-token',
        headers: { Authorization: 'Bearer secret-header' },
        flags: ['--proxy-user user:secret-proxy'],
      },
    });
    await manager['execute']();
    const summaries =
      document.getElementById('curl-parsed-section')!.textContent +
      document.getElementById('curl-response-headers-content')!.textContent +
      document.getElementById('curl-history-list')!.innerHTML;
    expect(summaries).not.toMatch(
      /secret-(cookie|password|token|header|proxy)/
    );
    expect(summaries).toContain('REDACTED');
  });
});

describe('cURL command and history isolation', () => {
  const input = (): HTMLTextAreaElement =>
    document.querySelector('#curl-tool-input')!;
  const click = (selector: string): void =>
    document.querySelector<HTMLElement>(selector)!.click();
  const edit = (text: string): void => {
    input().value = text;
    input().dispatchEvent(new Event('input'));
  };
  const history = (): HTMLElement[] =>
    Array.from(document.querySelectorAll('.curl-tool__history-item'));
  it('finishes a handed-off transfer under its original command without overwriting a new draft', async () => {
    const pending = deferred<CurlExecuteResponse>();
    execute.mockReturnValueOnce(pending.promise);
    const run = manager['execute']();
    const newer = 'curl https://example.test/new';
    document.dispatchEvent(
      new CustomEvent('open-in-curl-tool', { detail: { curlCommand: newer } })
    );
    expect(cancel).not.toHaveBeenCalled();
    expect(document.querySelector('#curl-edit-state')!.textContent).toMatch(
      /previous/i
    );
    pending.resolve(response('old body'));
    await run;
    expect(input().value).toBe(newer);
    expect(
      document.querySelector('#curl-response-body-content')!.textContent
    ).toBe('');
    history()[0].click();
    expect(
      document.querySelector('#curl-response-body-content')!.textContent
    ).toBe('old body');
    expect(history()).toHaveLength(2);
    history()[0].click();
    expect(input().value).toBe(newer);
  });
  it('marks partial transfers failed and clears all cached markup on discard', async () => {
    execute.mockResolvedValueOnce({
      ...response('marked response'),
      error: 'Incomplete transfer',
      exitCode: 18,
    });
    await manager['execute']();
    expect(history()[0].textContent).toMatch(/200.*failed/i);
    click('#curl-clear-btn');
    click('#curl-clear-history');
    expect(document.body.textContent).not.toMatch(
      /marked response|Incomplete transfer/
    );
  });
  it('pins edited text using the real parser, and protects pins while rotating drafts', async () => {
    execute.mockResolvedValueOnce(response());
    await manager['execute']();
    edit("curl -H 'X-Tag: red' --json '{}' https://example.test/pin");
    click('#curl-pin-btn');
    expect(history()[0].textContent).toMatch(/POST/);
    for (let i = 0; i < 52; i++) {
      edit('curl https://example.test/' + i);
      click('#curl-new-btn');
    }
    expect(history()).toHaveLength(50);
    expect(history()[0].classList.contains('pinned')).toBe(true);
    expect(history()[0].textContent).toContain('/pin');
  });
  it('copies the selected redacted header panel and the unchanged response source', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const raw = '{"id":9007199254740993,"id":2}';
    execute.mockResolvedValueOnce({
      ...response(raw),
      headers: { 'Set-Cookie': 'private', 'X-Tag': 'abc' },
    });
    await manager['execute']();
    click('#curl-copy-response');
    expect(writeText).toHaveBeenLastCalledWith(raw);
    click('[data-resp-tab=headers]');
    click('#curl-copy-response');
    expect(writeText).toHaveBeenLastCalledWith(
      'Set-Cookie: [REDACTED]\nX-Tag: abc'
    );
  });
});
