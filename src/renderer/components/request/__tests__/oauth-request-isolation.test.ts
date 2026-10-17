/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequest, RequestTab } from '../../../../shared/types';
import { TabsManager } from '../../tabs-manager';
import { RequestDataManager } from '../request-data-manager';
import { RequestEditorsManager } from '../request-editors-manager';
import { setupEventListeners } from '../../../event-listeners';
import { publishAuthUpdate } from '../request-auth-update';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function request(id: string): ApiRequest {
  return {
    id,
    name: id,
    method: 'POST',
    url: `https://example.invalid/${id}`,
    collectionId: `collection-${id}`,
    headers: { 'X-Owner': id },
    body: { type: 'raw', content: id },
    auth: {
      type: 'oauth2',
      config: {
        clientId: `client-${id}`,
        clientSecret: `dummy-${id}`,
        tokenUrl: `https://example.invalid/${id}/token`,
      },
    },
  };
}

describe('OAuth completion is isolated to its owning request', () => {
  let tabs: TabsManager;
  let data: RequestDataManager;
  let a: ApiRequest;
  let b: ApiRequest;
  let pending: ReturnType<typeof deferred<NonNullable<ApiRequest['auth']>>>;
  let editors: RequestEditorsManager;
  let send: ReturnType<typeof vi.fn<[ApiRequest], Promise<{ status: number }>>>;
  let saveCollection: ReturnType<typeof vi.fn>;
  let listeners: Array<[string, EventListenerOrEventListenerObject]>;

  beforeEach(() => {
    vi.useFakeTimers();
    listeners = [];
    const add = document.addEventListener.bind(document);
    vi.spyOn(document, 'addEventListener').mockImplementation(
      (name, listener, options) => {
        if (listener) listeners.push([name, listener]);
        add(name, listener, options);
      }
    );
    document.body.innerHTML = '<button id="send-request">Send</button>';
    a = request('A');
    b = request('B');
    tabs = new TabsManager();
    tabs.initialize();
    tabs.setTabs(
      [a, b].map(
        (req) =>
          ({
            id: `tab-${req.id}`,
            request: req,
            collectionId: req.collectionId,
            requestMode: 'rest',
            isModified: false,
          }) as RequestTab
      ),
      'tab-A'
    );
    pending = deferred();
    editors = {
      autoGetOAuthToken: vi.fn(() => pending.promise),
      autoRefreshOAuthToken: vi.fn(() => pending.promise),
      loadAuth: vi.fn(),
      updateTokenInfo: vi.fn(),
      updateOAuthStatus: vi.fn(),
    } as unknown as RequestEditorsManager;
    data = new RequestDataManager(vi.fn(), editors);
    data.setCurrentRequest(a);
    data.setupSendButton();
    data.setupTabChangeListener();
    send = vi
      .fn<[ApiRequest], Promise<{ status: number }>>()
      .mockResolvedValue({ status: 200 });
    Object.assign(window, { restbro: { request: { send } } });
    saveCollection = vi.fn();
    setupEventListeners({
      tabsManager: tabs,
      collectionsManager: {
        updateCollectionRequest: saveCollection,
        setSelectedCollection: vi.fn(),
        setActiveRequest: vi.fn(),
      },
      historyManager: { addToHistory: vi.fn() },
      environmentManager: {},
      askAiTab: {},
      saveState: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof setupEventListeners>[0]);
  });

  afterEach(() => {
    listeners.forEach(([name, listener]) =>
      document.removeEventListener(name, listener)
    );
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function finish(): Promise<void> {
    pending.resolve({
      type: 'oauth2',
      config: {
        ...a.auth!.config,
        accessToken: 'dummy-token-A',
        expiresAt: '2999-01-01',
      },
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
  }

  it.each(['missing', 'expired', 'retry'])(
    'preserves B while A completes a %s token operation',
    async (scenario) => {
      if (scenario !== 'missing') {
        a.auth!.config.accessToken = 'dummy-old';
        a.auth!.config.expiresAt =
          scenario === 'expired' ? '2000-01-01' : '2999-01-01';
        a.auth!.config.refreshToken = 'dummy-refresh';
      }
      if (scenario === 'retry') {
        vi.mocked(send).mockRejectedValueOnce(new Error('401 Unauthorized'));
      }
      document.getElementById('send-request')!.click();
      if (scenario === 'retry') {
        await vi.waitFor(() =>
          expect(editors.autoRefreshOAuthToken).toHaveBeenCalled()
        );
      }
      tabs['switchToTabAndRender']('tab-B');
      const bBefore = JSON.stringify(tabs.getActiveTab());
      await finish();
      await vi.waitFor(() =>
        expect(tabs.getTabs()[0].request.auth?.config.accessToken).toBe(
          'dummy-token-A'
        )
      );
      expect(JSON.stringify(tabs.getActiveTab())).toBe(bBefore);
      expect(data.getCurrentRequest()).toEqual(b);
      expect(tabs.getTabs()[0].request.auth?.config.clientId).toBe('client-A');
      expect(saveCollection).toHaveBeenCalledWith(
        'collection-A',
        expect.objectContaining({ id: 'A' })
      );
      expect(saveCollection).not.toHaveBeenCalledWith(
        'collection-B',
        expect.anything()
      );
      expect(editors.loadAuth).not.toHaveBeenCalled();
      expect(editors.updateTokenInfo).not.toHaveBeenCalled();
      expect(send).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: 'A',
          auth: expect.objectContaining({
            config: expect.objectContaining({ clientId: 'client-A' }),
          }),
        })
      );
    }
  );

  it('keeps edits made to other fields of A while its token is pending', async () => {
    document.getElementById('send-request')!.click();
    data.updateCurrentRequest({
      url: 'https://example.invalid/edited',
      body: { type: 'raw', content: 'edited' },
    });
    tabs['switchToTabAndRender']('tab-B');
    await finish();
    expect(tabs.getTabs()[0].request).toMatchObject({
      url: 'https://example.invalid/edited',
      body: { content: 'edited' },
      auth: { config: { accessToken: 'dummy-token-A' } },
    });
    expect(vi.mocked(send).mock.calls[0][0].url).toBe(a.url);
  });

  it('keeps simultaneous token operations separate when B finishes before A', async () => {
    const pendingB = deferred<NonNullable<ApiRequest['auth']>>();
    vi.mocked(editors.autoGetOAuthToken).mockImplementation((auth) =>
      auth.config.clientId === 'client-A' ? pending.promise : pendingB.promise
    );
    document.getElementById('send-request')!.click();
    tabs['switchToTabAndRender']('tab-B');
    document.getElementById('send-request')!.click();
    pendingB.resolve({
      type: 'oauth2',
      config: { ...b.auth!.config, accessToken: 'dummy-token-B' },
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    tabs['switchToTabAndRender']('tab-A');
    await finish();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(
      tabs.getTabs().map((tab) => tab.request.auth?.config.clientId)
    ).toEqual(['client-A', 'client-B']);
    expect(
      tabs.getTabs().map((tab) => tab.request.auth?.config.accessToken)
    ).toEqual(['dummy-token-A', 'dummy-token-B']);
    expect(vi.mocked(send).mock.calls.map(([req]) => req.id)).toEqual([
      'B',
      'A',
    ]);
  });

  it('discards a stale token if the owner changed credentials', async () => {
    document.getElementById('send-request')!.click();
    data.updateCurrentRequest({
      auth: { type: 'oauth2', config: { clientId: 'edited' } },
    });
    tabs['switchToTabAndRender']('tab-B');
    await finish();
    expect(tabs.getTabs()[0].request.auth?.config).toEqual({
      clientId: 'edited',
    });
    expect(tabs.getActiveTab()?.request).toEqual(b);
  });

  it('does not update a different tab when the owner has been closed', () => {
    tabs.setTabs([tabs.getTabs()[1]], 'tab-B');
    publishAuthUpdate(a, { type: 'oauth2', config: { accessToken: 'dummy' } });
    expect(tabs.getActiveTab()?.request).toEqual(b);
    expect(saveCollection).not.toHaveBeenCalled();
  });
});
