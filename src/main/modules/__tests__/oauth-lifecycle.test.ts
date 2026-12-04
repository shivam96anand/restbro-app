import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('electron', async () => import('../../../__mocks__/electron'));
vi.mock('../oauth-client-credentials-http', async () => ({
  fetchClientCredentials: (await import('electron')).net.fetch,
}));
import { BrowserWindow, net } from 'electron';
import { OAuthManager } from '../oauth';
import { OAuthConfig } from '../../../shared/types';

const config: OAuthConfig = {
  grantType: 'client_credentials',
  clientId: 'client',
  clientSecret: 'dummy-secret',
  tokenUrl: 'https://example.invalid/token',
  authUrl: 'https://example.invalid/authorize?tenant=one',
  redirectUri: 'http://localhost/callback',
};
const response = (data: unknown): Response =>
  ({ ok: true, json: vi.fn().mockResolvedValue(data) }) as unknown as Response;
const token = {
  access_token: 'new-access',
  refresh_token: 'new-refresh',
  expires_in: 3600,
};

describe('OAuth exchange lifecycle', () => {
  let manager: OAuthManager;
  beforeEach(() => {
    vi.clearAllMocks();
    manager = new OAuthManager();
  });
  afterEach(() => {
    manager.cancelAll();
    vi.useRealTimers();
  });

  it.each([
    {},
    { access_token: '' },
    { access_token: '  ' },
    { ...token, expires_in: 'bad' },
    { ...token, expires_in: null },
    { ...token, expires_in: -1 },
  ])('rejects invalid token responses: %j', async (data) => {
    vi.mocked(net.fetch).mockResolvedValue(response(data));
    expect((await manager.startFlow(config)).success).toBe(false);
  });

  it('preserves zero expiry and treats missing expiry as unknown', async () => {
    vi.mocked(net.fetch)
      .mockResolvedValueOnce(response({ ...token, expires_in: 0 }))
      .mockResolvedValueOnce(response({ access_token: 'unknown-expiry' }));
    expect((await manager.startFlow(config)).data?.expiresIn).toBe(0);
    expect((await manager.startFlow(config)).data?.expiresIn).toBeUndefined();
  });

  it.each(['fetch', 'body'])(
    'times out during %s and aborts the connection',
    async (phase) => {
      vi.useFakeTimers();
      const hanging = new Promise<Response>(() => {});
      vi.mocked(net.fetch).mockImplementation(() =>
        phase === 'fetch'
          ? hanging
          : Promise.resolve({
              ok: true,
              json: () => new Promise(() => {}),
            } as unknown as Response)
      );
      const work = manager.startFlow(config, { timeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(50);
      expect(await work).toMatchObject({
        success: false,
        error: expect.stringMatching(/timeout/i),
      });
      expect(vi.mocked(net.fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
    }
  );

  it('deduplicates concurrent refreshes and reuses a completed rotation', async () => {
    let finish!: (value: Response) => void;
    vi.mocked(net.fetch).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const cfg = {
      ...config,
      refreshToken: 'old-refresh',
      accessToken: 'old-access',
    };
    const a = manager.refreshToken(cfg, { requestId: 'A' });
    const b = manager.refreshToken(cfg, { requestId: 'B' });
    await vi.waitFor(() => expect(net.fetch).toHaveBeenCalledTimes(1));
    finish(response(token));
    expect((await a).data?.refreshToken).toBe('new-refresh');
    expect((await b).data?.refreshToken).toBe('new-refresh');
    expect((await manager.refreshToken(cfg)).data?.refreshToken).toBe(
      'new-refresh'
    );
    expect(net.fetch).toHaveBeenCalledTimes(1);
  });

  it('cancels one consumer without aborting another tab sharing the exchange', async () => {
    let finish!: (value: Response) => void;
    vi.mocked(net.fetch).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const a = manager.startFlow(config, { requestId: 'A' });
    const b = manager.startFlow(config, { requestId: 'B' });
    await vi.waitFor(() => expect(net.fetch).toHaveBeenCalled());
    expect(manager.cancelAll('A').cancelled).toBe(true);
    expect(await a).toMatchObject({
      success: false,
      error: expect.stringMatching(/cancel/),
    });
    expect(vi.mocked(net.fetch).mock.calls[0][1]?.signal?.aborted).toBe(false);
    finish(response(token));
    expect((await b).success).toBe(true);
  });

  it('aborts the exchange when its last consumer cancels and allows another attempt', async () => {
    vi.mocked(net.fetch).mockImplementation(() => new Promise(() => {}));
    const work = manager.startFlow(config, { requestId: 'A' });
    await vi.waitFor(() => expect(net.fetch).toHaveBeenCalled());
    manager.cancelAll('A');
    expect((await work).success).toBe(false);
    expect(vi.mocked(net.fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
    vi.mocked(net.fetch).mockResolvedValue(response(token));
    expect((await manager.startFlow(config, { requestId: 'A' })).success).toBe(
      true
    );
  });

  it.each(['headers', 'basic', 'body'] as const)(
    'sends punctuation using the selected credential method for new and refreshed tokens: %s',
    async (credentials) => {
      vi.mocked(net.fetch).mockResolvedValue(response(token));
      const clientId = 'example+client';
      const clientSecret = 'test[]^#*:%+&=';
      const cfg = {
        ...config,
        clientId,
        clientSecret,
        credentials,
        refreshToken: 'old-refresh',
      };
      expect((await manager.startFlow(cfg)).success).toBe(true);
      expect((await manager.refreshToken(cfg)).success).toBe(true);
      for (const [index, [, request]] of vi
        .mocked(net.fetch)
        .mock.calls.entries()) {
        const headers = request!.headers as Record<string, string>;
        const body = new URLSearchParams(String(request!.body));
        expect(body.get('grant_type')).toBe(
          index ? 'refresh_token' : 'client_credentials'
        );
        if (credentials === 'body') {
          expect(headers.Authorization).toBeUndefined();
          expect(body.get('client_id')).toBe(clientId);
          expect(body.get('client_secret')).toBe(clientSecret);
        } else {
          expect(body.has('client_id')).toBe(false);
          expect(body.has('client_secret')).toBe(false);
          const pair =
            credentials === 'basic'
              ? `${clientId}:${clientSecret}`
              : 'example%2Bclient:test%5B%5D%5E%23*%3A%25%2B%26%3D';
          expect(headers.Authorization).toBe(
            `Basic ${Buffer.from(pair).toString('base64')}`
          );
        }
      }
    }
  );

  it('rejects unresolved credentials before contacting the token endpoint', async () => {
    expect(
      await manager.startFlow({ ...config, clientSecret: '{{missing}}' })
    ).toMatchObject({
      success: false,
      error: expect.stringContaining('clientSecret'),
    });
    expect(net.fetch).not.toHaveBeenCalled();
  });

  it.each(['basic', 'headers'] as const)(
    'redacts secrets and %s credentials echoed by the token endpoint',
    async (credentials) => {
      const clientSecret = 'dummy[]^#*';
      const pair =
        credentials === 'basic'
          ? 'client:dummy[]^#*'
          : 'client:dummy%5B%5D%5E%23*';
      const echo = Buffer.from(pair).toString('base64');
      vi.mocked(net.fetch).mockResolvedValue({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        text: async () =>
          JSON.stringify({
            error: 'invalid_client',
            client_secret: clientSecret,
            access_token: 'server-token',
            message: `Received Basic ${echo}`,
          }),
      } as Response);
      const result = await manager.startFlow({
        ...config,
        clientSecret,
        credentials,
      });
      expect(result.error).toContain('invalid_client');
      expect(result.error).not.toContain(clientSecret);
      expect(result.error).not.toContain(echo);
      expect(result.error).not.toContain('server-token');
    }
  );

  it('handles authorization redirects exactly once and cleans up after success', async () => {
    vi.mocked(net.fetch).mockResolvedValue(response(token));
    const work = manager.startFlow({
      ...config,
      grantType: 'authorization_code',
    });
    await vi.waitFor(() => expect(BrowserWindow).toHaveBeenCalled());
    const win = vi.mocked(BrowserWindow).mock.results[0].value;
    const authUrl = new URL(win.loadURL.mock.calls[0][0]);
    expect(authUrl.searchParams.get('tenant')).toBe('one');
    const navigate = win.webContents.on.mock.calls.find(
      ([name]: [string]) => name === 'will-redirect'
    )[1];
    const event = { preventDefault: vi.fn() };
    await navigate(
      event,
      `${config.redirectUri}-wrong?code=bad&state=${authUrl.searchParams.get('state')}`
    );
    expect(net.fetch).not.toHaveBeenCalled();
    await navigate(
      event,
      `${config.redirectUri}?code=good&state=${authUrl.searchParams.get('state')}`
    );
    expect((await work).success).toBe(true);
    expect(win.close).toHaveBeenCalledOnce();
    expect(net.fetch).toHaveBeenCalledOnce();
  });

  it('cancels the initial device-code request before polling starts', async () => {
    vi.mocked(net.fetch).mockImplementation(() => new Promise(() => {}));
    const work = manager.startFlow(
      { ...config, grantType: 'device_code' },
      { requestId: 'device' }
    );
    await vi.waitFor(() => expect(net.fetch).toHaveBeenCalled());
    manager.cancelAll('device');
    expect(await work).toMatchObject({
      success: false,
      error: expect.stringMatching(/cancel/),
    });
    expect(vi.mocked(net.fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});
