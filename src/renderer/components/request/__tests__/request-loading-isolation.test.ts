/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestManager } from '../../request-manager';
import { ApiRequest, RequestTab } from '../../../../shared/types';

vi.mock('../request-editors-manager', () => ({
  RequestEditorsManager: vi.fn(),
}));
vi.mock('../request-form-handler', () => ({ RequestFormHandler: vi.fn() }));

describe('request loading isolation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('coalesces SOAP parsing while typing and checks the current XML before an immediate send', async () => {
    vi.useFakeTimers();
    const parser = vi.spyOn(DOMParser.prototype, 'parseFromString');
    const send = vi.fn().mockResolvedValue({ status: 200 });
    Object.assign(window, { restbro: { request: { send } } });
    const manager = new RequestManager();
    manager['currentMode'] = 'soap';
    const data = manager['dataManager'];
    data.setRequestMode('soap');
    data.setCurrentRequest({
      id: 'soap',
      name: 'SOAP',
      method: 'POST',
      headers: {},
      url: 'https://example.invalid',
      soap: { version: '1.2' },
    });
    const edit = (content: string) =>
      manager['updateRequest']({
        body: { type: 'raw', format: 'xml', content },
      });
    for (const text of ['<a', '<ab', '<abc/>']) edit(text);
    expect(parser).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(parser).toHaveBeenCalledTimes(1);
    edit('<incomplete');
    await data['sendRequest']();
    expect(send).not.toHaveBeenCalled();
    edit('<fixed/>');
    await data['sendRequest']();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ content: '<fixed/>' }),
      })
    );
    expect(parser).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(500);
    expect(parser).toHaveBeenCalledTimes(3);
  });

  it('publishes the destination draft before waiting for its variable context', async () => {
    const manager = new RequestManager();
    manager['currentTabId'] = 'owner';
    let resume!: () => void;
    Object.assign(manager, {
      loadVariableContext: () =>
        new Promise<void>((resolve) => {
          resume = resolve;
        }),
    });
    const request: ApiRequest = {
      id: 'owner',
      name: 'Owner',
      method: 'POST',
      url: 'https://example.invalid',
      headers: {},
      soap: { version: '1.2' },
    };
    const switched = vi.fn();
    document.addEventListener('request-mode-switched', switched, {
      once: true,
    });
    const transition = manager['switchToMode']('soap', request, 'body');
    expect(switched.mock.calls[0][0].detail).toMatchObject({
      request,
      requestMode: 'soap',
    });
    // Simulate leaving before the lookup finishes.
    manager['requestLoadVersion']++;
    resume();
    await transition;
  });

  it.each(['B', 'A', 'closed'])(
    'ignores older loads after switching to %s',
    async (destination) => {
      const manager = Object.create(RequestManager.prototype) as RequestManager;
      let current: ApiRequest | null = null;
      const loads: Array<(value: unknown) => void> = [];
      const render = vi.fn();
      Object.assign(manager, {
        requestLoadVersion: 0,
        dataManager: {
          setRequestMode: vi.fn(),
          setCurrentRequest: (request: ApiRequest | null) => {
            current = request;
          },
          getCurrentRequest: () => current,
        },
        formHandler: { showEmptyState: vi.fn() },
        clearForm: vi.fn(),
        getCachedRequestState: () => null,
        loadVariableContext: () =>
          new Promise((resolve) => {
            loads.push(resolve);
          }),
        renderRequestUI: render,
        cacheRequestState: vi.fn(),
      });
      const tab = (id: string): RequestTab => ({
        id: `tab-${id}`,
        name: id,
        isModified: false,
        request: {
          id,
          name: id,
          method: 'GET',
          url: 'https://example.invalid',
          headers: {},
          auth: { type: 'oauth2', config: { clientId: id } },
        },
      });
      const first = manager['loadRequest'](tab('A'));
      const second = manager['loadRequest'](tab('B'));
      const last =
        destination === 'A'
          ? manager['loadRequest'](tab('A'))
          : destination === 'closed'
            ? manager['loadRequest'](null)
            : second;
      const context = { globals: { variables: {} }, folderVars: {} };
      for (let i = loads.length - 1; i >= 0; i--) {
        loads[i](context);
        await Promise.resolve();
      }
      await Promise.all([first, second, last]);
      if (destination === 'closed') {
        expect(render).not.toHaveBeenCalled();
      } else {
        expect(render).toHaveBeenCalledTimes(1);
        expect(render.mock.calls[0][0].id).toBe(destination);
      }
    }
  );
});
