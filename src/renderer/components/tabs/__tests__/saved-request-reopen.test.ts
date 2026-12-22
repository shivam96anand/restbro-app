/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupEventListeners } from '../../../event-listeners';
import { TabsStateManager } from '../tabs-state-manager';
import { TabsEventHandler } from '../tabs-event-handler';
import { HistoryManager } from '../../history-manager';
import { CollectionsCore } from '../../collections/collections-core';
import type { ApiRequest, ApiResponse } from '../../../../shared/types';

describe('reopening saved requests', () => {
  let tabs: TabsStateManager;
  let history: HistoryManager;
  let collections: CollectionsCore;
  let cleanups: Array<() => void>;
  let saveState: ReturnType<typeof vi.fn<[], Promise<void>>>;
  const oldUrl = 'https://example.invalid/v1/orders';
  const newUrl = 'https://example.invalid/v2/orders';
  const request: ApiRequest = {
    id: 'orders',
    name: 'Orders',
    method: 'GET',
    url: oldUrl,
    headers: {},
  };
  const response: ApiResponse = {
    status: 200,
    statusText: 'OK',
    body: '{"ok":true}',
    headers: {},
    time: 1,
    size: 11,
    timestamp: Date.now(),
  };
  const emit = (type: string, detail: unknown) =>
    document.dispatchEvent(new CustomEvent(type, { detail }));
  const saved = () => collections.getCollections()[0].request!;
  const openSaved = () =>
    emit('open-request-in-tab', {
      request: saved(),
      collectionId: 'collection',
    });

  beforeEach(() => {
    vi.useFakeTimers();
    saveState = vi.fn<[], Promise<void>>().mockResolvedValue(undefined);
    cleanups = [];
    for (const target of [document, window]) {
      const add = target.addEventListener.bind(target);
      vi.spyOn(target, 'addEventListener').mockImplementation(
        (type, listener, options) => {
          add(type, listener, options);
          cleanups.push(() =>
            target.removeEventListener(type, listener, options)
          );
        }
      );
    }
    tabs = new TabsStateManager(vi.fn(), vi.fn());
    history = new HistoryManager();
    history.initialize();
    collections = new CollectionsCore();
    Object.assign(collections, {
      collections: [
        {
          id: 'collection',
          name: 'Orders',
          type: 'request',
          request: { ...request },
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });
    const tabEvents = new TabsEventHandler(
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      tabs.updateActiveTab.bind(tabs),
      vi.fn(),
      vi.fn(),
      tabs.updateTabByRequestId.bind(tabs),
      tabs.clearResponseForRequest.bind(tabs),
      tabs.receiveResponse.bind(tabs)
    );
    tabEvents.setupEventListeners();
    setupEventListeners({
      tabsManager: tabs as never,
      collectionsManager: collections as never,
      historyManager: history,
      environmentManager: {} as never,
      askAiTab: {} as never,
      saveState,
    });
  });

  afterEach(() => {
    cleanups.forEach((cleanup) => cleanup());
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(['idle', 'close', 'leave editor'])(
    'keeps each edit available immediately and persists the final body once on %s',
    (action) => {
      openSaved();
      saveState.mockClear();
      for (const content of ['a', 'ab', 'abc']) {
        emit('request-updated', {
          request: { ...request, body: { type: 'raw', content } },
          requestMode: 'rest',
        });
        expect(tabs.getActiveTab()?.request.body?.content).toBe(content);
        expect(saved().body?.content).toBe(content);
        vi.advanceTimersByTime(50);
      }
      expect(saveState).not.toHaveBeenCalled();
      if (action === 'close') window.dispatchEvent(new Event('beforeunload'));
      if (action === 'leave editor') {
        document.body.innerHTML =
          '<div id="request-body-editor-host"><textarea></textarea></div>';
        document
          .querySelector('textarea')!
          .dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      }
      if (action === 'idle') vi.runAllTimers();
      expect(saveState).toHaveBeenCalledTimes(1);
      vi.runAllTimers();
      expect(saveState).toHaveBeenCalledTimes(1);
    }
  );

  it('saves the complete tab response and history together after delivery', () => {
    openSaved();
    saveState.mockClear();
    const large = { ...response, body: 'x'.repeat(3 * 1024 * 1024) };
    emit('response-received', { request, response: large });
    expect(tabs.getActiveTab()?.response?.body).toBe(large.body);
    expect(history.getHistory()[0].response.body).toBe(large.body);
    expect(saveState).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(saveState).toHaveBeenCalledTimes(1);
  });

  it.each([200, 400])(
    'keeps the saved URL after closing and reopening with an older %s response',
    (status) => {
      openSaved();
      const previousResponse = { ...response, status };
      emit('response-received', { request, response: previousResponse });
      const updated = {
        ...request,
        url: newUrl,
        body: { type: 'json' as const, content: '{"new":true}' },
      };
      emit('request-updated', { request: updated, requestMode: 'rest' });
      expect(saved().url).toBe(newUrl);
      tabs.closeTab(tabs.getActiveTabId()!);
      expect(history.getLastResponseForRequest(request.id)!.request.url).toBe(
        oldUrl
      );
      openSaved();
      expect(tabs.getActiveTab()!.request).toMatchObject(updated);
      expect(tabs.getActiveTab()!.response).toEqual(previousResponse);
      emit('request-updated', {
        request: {
          ...tabs.getActiveTab()!.request,
          headers: { 'X-Test': '1' },
        },
        requestMode: 'rest',
      });
      expect(saved().url).toBe(newUrl);
      expect(saved().body).toEqual(updated.body);
    }
  );

  it('still opens the historical request when explicitly selected from history', () => {
    collections.updateCollectionRequest('collection', {
      ...request,
      url: newUrl,
    });
    emit('open-request-from-history', { request, response });
    expect(tabs.getActiveTab()!.request.url).toBe(oldUrl);
    expect(saved().url).toBe(newUrl);
  });

  it('preserves edits in an already open tab', () => {
    history.addToHistory(request, response);
    tabs.openRequestInTab({ ...request, url: newUrl }, 'collection');
    openSaved();
    expect(tabs.getActiveTab()!.request.url).toBe(newUrl);
  });

  it('loads a large stored response before reopening and keeps click order', async () => {
    const large = '{"items":"' + 'z'.repeat(20_000) + '"}';
    const get = vi.fn(async () => new TextEncoder().encode(large));
    Object.assign(window, { restbro: { responseBodies: { get } } });
    try {
      history.setHistory([
        {
          id: 'stored',
          request,
          response: { ...response, body: '', bodyRef: 'ref-1' },
          timestamp: new Date(),
        },
      ]);
      const other = { ...request, id: 'other', name: 'Other' };

      openSaved();
      emit('open-request-in-tab', { request: other });
      expect(tabs.getTabs()).toHaveLength(0);
      await vi.runAllTimersAsync();

      expect(get).toHaveBeenCalledWith('ref-1');
      expect(tabs.getTabs().map((tab) => tab.request.id)).toEqual([
        'orders',
        'other',
      ]);
      expect(tabs.getActiveTab()!.request.id).toBe('other');
      expect(tabs.getTabs()[0].response!.body).toBe(large);
    } finally {
      delete (window as { restbro?: unknown }).restbro;
    }
  });
});
