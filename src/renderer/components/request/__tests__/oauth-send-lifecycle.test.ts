/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestDataManager } from '../request-data-manager';
import { OAuth2Manager } from '../OAuth2Manager';
import { RequestEditorsManager } from '../request-editors-manager';
import { VariableResolver } from '../VariableResolver';
import { UIHelpers } from '../UIHelpers';
import { ApiRequest } from '../../../../shared/types';

const config = {
  grantType: 'client_credentials',
  tokenUrl: 'https://example.invalid/token',
  clientId: 'client',
  clientSecret: '{{secret}}',
  accessToken: 'old-access',
  refreshToken: 'old-refresh',
  expiresAt: '2999-01-01',
};
const token = {
  success: true,
  data: {
    accessToken: 'new-access',
    refreshToken: 'rotated-refresh',
    expiresIn: 3600,
    tokenType: 'Bearer',
  },
};

describe('OAuth sending and cancellation', () => {
  let data: RequestDataManager;
  let request: ApiRequest;
  let resolver: VariableResolver;
  let send: ReturnType<typeof vi.fn>;
  let get: ReturnType<typeof vi.fn>;
  let refresh: ReturnType<typeof vi.fn>;
  let onError: ReturnType<typeof vi.fn>;
  let cancel: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.body.innerHTML =
      '<button id="send-request">Send</button><button id="cancel-request">Cancel</button>';
    request = {
      id: 'A',
      name: 'A',
      method: 'POST',
      url: 'https://example.invalid/api',
      headers: {},
      auth: { type: 'oauth2', config: { ...config } },
    };
    send = vi.fn().mockResolvedValue({ status: 200 });
    get = vi.fn().mockResolvedValue(token);
    refresh = vi.fn().mockResolvedValue(token);
    cancel = vi.fn().mockResolvedValue({ cancelled: true });
    Object.assign(window, {
      restbro: {
        request: { send, cancel: vi.fn().mockResolvedValue(false) },
        oauth: { startFlow: get, refreshToken: refresh, cancelAll: cancel },
      },
    });
    resolver = {
      resolveConfig: vi.fn(async (cfg) => cfg),
    } as unknown as VariableResolver;
    const oauth = new OAuth2Manager(vi.fn(), resolver, {} as UIHelpers);
    const editors = {
      autoGetOAuthToken: oauth.autoGetToken.bind(oauth),
      autoRefreshOAuthToken: oauth.autoRefreshToken.bind(oauth),
    } as unknown as RequestEditorsManager;
    onError = vi.fn();
    data = new RequestDataManager(onError, editors);
    data.setCurrentRequest(request);
  });
  afterEach(() => vi.restoreAllMocks());

  it('refreshes once on an HTTP 401, retains the rotated refresh token, and records the token used', async () => {
    send.mockResolvedValueOnce({ status: 401 });
    const dispatch = vi.spyOn(document, 'dispatchEvent');
    await data['sendRequest']();
    expect(send).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    expect(send.mock.calls[1][0].auth.config).toMatchObject({
      accessToken: 'new-access',
      refreshToken: 'rotated-refresh',
      clientSecret: '{{secret}}',
    });
    const received = dispatch.mock.calls
      .map(([event]) => event as CustomEvent)
      .find((event) => event.type === 'response-received');
    expect(received?.detail.request.auth.config.accessToken).toBe('new-access');
    expect(onError).not.toHaveBeenCalled();
  });

  it('regenerates an expired client-credentials token without requiring Get Token', async () => {
    request.auth!.config.expiresAt = '2000-01-01';
    delete request.auth!.config.refreshToken;
    await data['sendRequest']();
    expect(get).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].auth.config.accessToken).toBe('new-access');
  });

  it('uses a stored refresh token even when the access token is missing', async () => {
    delete request.auth!.config.accessToken;
    await data['sendRequest']();
    expect(refresh).toHaveBeenCalledOnce();
    expect(get).not.toHaveBeenCalled();
  });

  it('falls back to a new grant only when the refresh token is invalid', async () => {
    request.auth!.config.expiresAt = '2000-01-01';
    refresh.mockResolvedValue({
      success: false,
      error: 'OAuth error: invalid_grant',
    });
    await data['sendRequest']();
    expect(refresh).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    'Token request failed: 401 Unauthorized - invalid_client',
    'OAuth token request timeout',
  ])('stops before sending when fetching fails: %s', async (error) => {
    request.auth!.config.expiresAt = '2000-01-01';
    refresh.mockResolvedValue({ success: false, error });
    await data['sendRequest']();
    expect(get).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining(error));
    expect(data['sendingRequestIds'].size).toBe(0);
  });

  it('does not mint tokens for a 403 permission failure', async () => {
    send.mockResolvedValue({ status: 403 });
    await data['sendRequest']();
    expect(send).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('stops retrying after a second HTTP 401', async () => {
    send.mockResolvedValue({ status: 401 });
    await data['sendRequest']();
    expect(send).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
    expect(get).not.toHaveBeenCalled();
  });

  it('keeps cancellation effective while resolving OAuth variables', async () => {
    request.auth!.config.expiresAt = '2000-01-01';
    let resolve!: (cfg: Record<string, string>) => void;
    vi.mocked(resolver.resolveConfig).mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const work = data['sendRequest']();
    await data['cancelRequest']();
    expect(cancel).toHaveBeenCalledWith('A');
    resolve(request.auth!.config);
    await work;
    expect(send).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(data['sendingRequestIds'].size).toBe(0);
  });

  it('ignores repeated Send while the same request is already running', async () => {
    let finish!: (result: { status: number }) => void;
    send.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const first = data['sendRequest']();
    await data['sendRequest']();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    finish({ status: 200 });
    await first;
    expect(send).toHaveBeenCalledOnce();
  });

  it('passes request-local variables into OAuth resolution', async () => {
    request.variables = { secret: 'local-secret' };
    request.auth!.config.expiresAt = '2000-01-01';
    await data['sendRequest']();
    expect(resolver.resolveConfig).toHaveBeenCalledWith(
      request.auth!.config,
      undefined,
      request.variables
    );
  });
});
