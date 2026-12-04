import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('electron', async () => import('../../../__mocks__/electron'));
import { net, session } from 'electron';
import { EventEmitter } from 'events';
import { OAuthManager } from '../oauth';
import type { OAuthConfig } from '../../../shared/types';

const config: OAuthConfig = {
  grantType: 'client_credentials',
  tokenUrl: 'https://identity.example.invalid/oauth_token.do',
  authUrl: '',
  redirectUri: '',
  clientId: 'example',
  clientSecret: 'sample[]^#*',
  credentials: 'basic',
};
const challenge = new Error('net::ERR_SSL_CLIENT_AUTH_CERT_NEEDED');

class MockRequest extends EventEmitter {
  setHeader = vi.fn();
  followRedirect = vi.fn();
  abort = vi.fn(() => this.emit('close'));
  end = vi.fn();
}

function mockRequest(onSend: (request: MockRequest) => void) {
  const req = new MockRequest();
  req.end.mockImplementation(() => onSend(req));
  vi.mocked(net.request).mockReturnValueOnce(
    req as unknown as Electron.ClientRequest
  );
  return req;
}

function respond(req: MockRequest, statusCode: number, body: string) {
  const response = Object.assign(new EventEmitter(), {
    statusCode,
    statusMessage: '',
  });
  req.emit('response', response);
  response.emit('data', Buffer.from(body));
  response.emit('end');
  req.emit('close');
}

function failHandshake() {
  return mockRequest((req) => {
    req.emit('error', challenge);
    req.emit('close');
  });
}

describe('OAuth optional TLS client certificate', () => {
  const manager = new OAuthManager();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
    vi.mocked(session.defaultSession.resolveProxy).mockResolvedValue('DIRECT');
  });
  afterEach(() => {
    manager.cancelAll();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('uses the same HTTPS URL, credentials, form and abort signal exactly once after a pre-HTTP challenge', async () => {
    const req = failHandshake();
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ access_token: 'local-token' })
    );
    expect((await manager.startFlow(config)).success).toBe(true);
    expect(net.request).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(net.request).toHaveBeenCalledWith({
      url: config.tokenUrl,
      method: 'POST',
      redirect: 'manual',
    });
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe(config.tokenUrl);
    expect(options?.body).toBe('grant_type=client_credentials');
    expect(req.end).toHaveBeenCalledWith(options?.body);
    expect(options?.headers).toEqual(
      Object.fromEntries(req.setHeader.mock.calls)
    );
    expect(req.setHeader).toHaveBeenCalledWith(
      'Authorization',
      'Basic ' + Buffer.from('example:sample[]^#*').toString('base64')
    );
    expect(options?.redirect).toBe('manual');
  });

  it('leaves HTTP rejection and unrelated TLS failures on the original transport', async () => {
    mockRequest((req) => respond(req, 401, challenge.message));
    mockRequest((req) =>
      req.emit('error', new Error('net::ERR_CERT_AUTHORITY_INVALID'))
    );
    expect((await manager.startFlow(config)).error).toContain('401');
    expect((await manager.startFlow(config)).error).toContain(
      'ERR_CERT_AUTHORITY_INVALID'
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(session.defaultSession.resolveProxy).not.toHaveBeenCalled();
  });

  it('follows a same-origin redirect but does not fall back after a redirect', async () => {
    const target = 'https://identity.example.invalid/v2/token';
    const success = mockRequest((req) => {
      // In Electron 26 the writable request can close before Chromium emits
      // redirects or starts delivering the readable response.
      req.emit('finish');
      req.emit('close');
      req.emit('redirect', 307, 'POST', target);
      respond(req, 200, JSON.stringify({ access_token: 'redirect-token' }));
    });
    expect((await manager.startFlow(config)).data?.accessToken).toBe(
      'redirect-token'
    );
    expect(success.followRedirect).toHaveBeenCalledOnce();
    const failure = mockRequest((req) => {
      req.emit('redirect', 307, 'POST', target);
      req.emit('error', challenge);
    });
    expect((await manager.startFlow(config)).success).toBe(false);
    expect(failure.followRedirect).toHaveBeenCalledOnce();
    const crossOrigin = mockRequest((req) =>
      req.emit('redirect', 307, 'POST', 'https://another.example.invalid/token')
    );
    expect((await manager.startFlow(config)).error).toContain(
      'final HTTPS URL'
    );
    expect(crossOrigin.followRedirect).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('preserves the existing Chromium transport for other grants', async () => {
    vi.mocked(net.fetch).mockRejectedValueOnce(challenge);
    await manager.refreshToken({
      ...config,
      grantType: 'authorization_code',
      refreshToken: 'synthetic-refresh',
    });
    expect(vi.mocked(net.fetch).mock.calls[0][1]?.redirect).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a closed or malformed HTTP response without replaying the request', async () => {
    mockRequest((req) => req.emit('close'));
    expect((await manager.startFlow(config)).error).toContain('closed');
    const incomplete = mockRequest((req) => {
      const response = Object.assign(new EventEmitter(), { statusCode: 200 });
      req.emit('response', response);
      response.emit('data', Buffer.from('partial'));
      response.emit('aborted');
    });
    expect((await manager.startFlow(config)).error).toContain('interrupted');
    expect(incomplete.abort).toHaveBeenCalledOnce();
    mockRequest((req) => {
      req.emit('finish');
      req.emit('close');
      const response = Object.assign(new EventEmitter(), { statusCode: 200 });
      req.emit('response', response);
      response.emit('data', Buffer.from('{"access_token":"partial"}'));
      response.emit('close');
    });
    expect((await manager.startFlow(config)).error).toContain('stream closed');
    const malformed = mockRequest((req) => respond(req, 600, 'invalid'));
    expect((await manager.startFlow(config)).error).toContain(
      'invalid HTTP response'
    );
    expect(malformed.abort).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps a configured proxy route and rejects a redirect on fallback', async () => {
    failHandshake();
    failHandshake();
    vi.mocked(session.defaultSession.resolveProxy).mockResolvedValueOnce(
      'PROXY example.invalid:8080; DIRECT'
    );
    expect((await manager.startFlow(config)).error).toContain('proxy');
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(null, {
        status: 307,
        headers: { Location: 'https://another.example.invalid' },
      })
    );
    expect((await manager.startFlow(config)).error).toContain(
      'final HTTPS URL'
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not restart a cancelled exchange while proxy resolution is pending', async () => {
    failHandshake();
    let resolveProxy!: (value: string) => void;
    vi.mocked(session.defaultSession.resolveProxy).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveProxy = resolve;
      })
    );
    const result = manager.startFlow(config);
    await vi.waitFor(() =>
      expect(session.defaultSession.resolveProxy).toHaveBeenCalled()
    );
    manager.cancelAll();
    resolveProxy('DIRECT');
    expect((await result).error).toContain('cancelled');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('applies the original deadline to the fallback response body', async () => {
    vi.useFakeTimers();
    failHandshake();
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: () => new Promise(() => {}),
    } as Response);
    const result = manager.startFlow(config, { timeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(100);
    expect((await result).error).toContain('timeout');
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});
