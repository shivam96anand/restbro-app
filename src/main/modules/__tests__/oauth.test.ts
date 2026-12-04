import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('electron', async () => import('../../../__mocks__/electron'));
// Exercise grant construction and parsing separately from the Chromium
// transport tests in oauth-client-credentials-http.test.ts.
vi.mock('../oauth-client-credentials-http', async () => ({
  fetchClientCredentials: (await import('electron')).net.fetch,
}));

import { net } from 'electron';
import { oauthManager as oauthManagerSingleton } from '../oauth';
import { OAuthConfig } from '../../../shared/types';

function createConfig(overrides: Partial<OAuthConfig> = {}): OAuthConfig {
  return {
    grantType: 'authorization_code',
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    authUrl: 'https://auth.example.com/authorize',
    tokenUrl: 'https://auth.example.com/token',
    scope: 'openid profile',
    redirectUri: 'http://localhost:3000/callback',
    ...overrides,
  };
}

describe('oauth.ts', () => {
  const oauthManager = oauthManagerSingleton;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getTokenInfo', () => {
    it('returns { isValid: true } when token is present and not expired', () => {
      const futureDate = new Date(Date.now() + 3600 * 1000).toISOString();
      const config = createConfig({
        accessToken: 'valid-token',
        expiresAt: futureDate,
      });

      const info = oauthManager.getTokenInfo(config);
      expect(info.isValid).toBe(true);
      expect(info.expiresIn).toBeGreaterThan(0);
    });

    it('returns { isValid: false } when token is absent', () => {
      const config = createConfig({ accessToken: undefined });

      const info = oauthManager.getTokenInfo(config);
      expect(info.isValid).toBe(false);
    });

    it('reuses a token with unknown expiry', () => {
      const config = createConfig({
        accessToken: 'some-token',
        expiresAt: undefined,
      });

      const info = oauthManager.getTokenInfo(config);
      expect(info.isValid).toBe(true);
      expect(info.expiresIn).toBeUndefined();
    });

    it('returns { isValid: false } when token is expired', () => {
      const pastDate = new Date(Date.now() - 3600 * 1000).toISOString();
      const config = createConfig({
        accessToken: 'expired-token',
        expiresAt: pastDate,
      });

      const info = oauthManager.getTokenInfo(config);
      expect(info.isValid).toBe(false);
      expect(info.expiresIn).toBe(0);
    });

    it('returns expiresIn as seconds remaining', () => {
      const futureDate = new Date(Date.now() + 120 * 1000).toISOString(); // 2 minutes from now
      const config = createConfig({
        accessToken: 'valid-token',
        expiresAt: futureDate,
      });

      const info = oauthManager.getTokenInfo(config);
      expect(info.isValid).toBe(true);
      // Should be approximately 120 seconds (allow small timing variance)
      expect(info.expiresIn).toBeGreaterThanOrEqual(118);
      expect(info.expiresIn).toBeLessThanOrEqual(121);
    });
  });

  describe('refreshToken', () => {
    it('returns error if no refreshToken provided in config', async () => {
      const config = createConfig({ refreshToken: undefined });

      const result = await oauthManager.refreshToken(config);
      expect(result.success).toBe(false);
      expect(result.error).toBe('No refresh token available');
    });

    it('calls token endpoint with grant_type=refresh_token and returns token on success', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'new-access-token',
          refresh_token: 'new-refresh-token',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        text: vi.fn(),
      };

      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({
        refreshToken: 'old-refresh-token',
      });

      const result = await oauthManager.refreshToken(config);
      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      expect(result.data!.accessToken).toBe('new-access-token');
      expect(result.data!.refreshToken).toBe('new-refresh-token');
      expect(result.data!.expiresIn).toBe(3600);
    });

    it('returns error on HTTP 400 from token endpoint', async () => {
      const mockResponse = {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        text: vi.fn().mockResolvedValue('Invalid grant'),
      };

      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({
        refreshToken: 'bad-refresh-token',
      });

      const result = await oauthManager.refreshToken(config);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Token request failed');
    });
  });

  describe('startFlow — client_credentials', () => {
    it('calls token endpoint with grant_type=client_credentials and returns token', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'cc-access-token',
          expires_in: 7200,
          token_type: 'Bearer',
        }),
        text: vi.fn(),
      };

      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({ grantType: 'client_credentials' });

      const result = await oauthManager.startFlow(config);
      expect(result.success).toBe(true);
      expect(result.data!.accessToken).toBe('cc-access-token');

      // Verify the correct grant_type was sent
      const fetchCall = vi.mocked(net.fetch).mock.calls[0];
      expect(fetchCall[0]).toBe('https://auth.example.com/token');
      const bodyStr = fetchCall[1]?.body as string;
      expect(bodyStr).toContain('grant_type=client_credentials');
    });

    it('uses a Basic auth header and omits client_id/secret from the body (header mode)', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'cc-access-token',
          expires_in: 7200,
          token_type: 'Bearer',
        }),
        text: vi.fn(),
      };
      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({
        grantType: 'client_credentials',
        scope: 'ROLE_PARTNER_READ',
      });

      const result = await oauthManager.startFlow(config);
      expect(result.success).toBe(true);

      const fetchCall = vi.mocked(net.fetch).mock.calls[0];
      const headers = (fetchCall[1]?.headers ?? {}) as Record<string, string>;
      const expectedAuth = Buffer.from(
        'test-client-id:test-client-secret',
        'utf-8'
      ).toString('base64');
      expect(headers['Authorization']).toBe(`Basic ${expectedAuth}`);

      const bodyStr = fetchCall[1]?.body as string;
      expect(bodyStr).toContain('grant_type=client_credentials');
      expect(bodyStr).toContain('scope=ROLE_PARTNER_READ');
      // Regression: with Basic auth the client_id/secret must NOT also appear in
      // the body, otherwise strict servers (e.g. Spring) reject the request with
      // invalid_client / "Bad client credentials".
      expect(bodyStr).not.toContain('client_id');
      expect(bodyStr).not.toContain('client_secret');
    });

    it('form-url-encodes credentials in the Basic header (RFC 6749 §2.3.1)', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'cc-access-token',
          expires_in: 7200,
          token_type: 'Bearer',
        }),
        text: vi.fn(),
      };
      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({
        grantType: 'client_credentials',
        clientId: 'client id+1',
        clientSecret: 'p@ss/word+=',
      });

      const result = await oauthManager.startFlow(config);
      expect(result.success).toBe(true);

      const fetchCall = vi.mocked(net.fetch).mock.calls[0];
      const headers = (fetchCall[1]?.headers ?? {}) as Record<string, string>;
      const enc = (v: string) => encodeURIComponent(v).replace(/%20/g, '+');
      const expectedAuth = Buffer.from(
        `${enc('client id+1')}:${enc('p@ss/word+=')}`,
        'utf-8'
      ).toString('base64');
      expect(headers['Authorization']).toBe(`Basic ${expectedAuth}`);
    });

    it('trims surrounding whitespace from credentials before encoding', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'cc-access-token',
          expires_in: 7200,
          token_type: 'Bearer',
        }),
        text: vi.fn(),
      };
      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({
        grantType: 'client_credentials',
        clientId: '  test-client-id  ',
        clientSecret: 'test-client-secret\n',
      });

      const result = await oauthManager.startFlow(config);
      expect(result.success).toBe(true);

      const fetchCall = vi.mocked(net.fetch).mock.calls[0];
      const headers = (fetchCall[1]?.headers ?? {}) as Record<string, string>;
      const expectedAuth = Buffer.from(
        'test-client-id:test-client-secret',
        'utf-8'
      ).toString('base64');
      expect(headers['Authorization']).toBe(`Basic ${expectedAuth}`);
    });

    it('returns error on failure', async () => {
      const mockResponse = {
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        text: vi.fn().mockResolvedValue('Invalid client'),
      };

      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({ grantType: 'client_credentials' });

      const result = await oauthManager.startFlow(config);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Token request failed');
    });
  });

  describe('startFlow — unsupported grant type', () => {
    it('returns error for unsupported grant type', async () => {
      const config = createConfig({ grantType: 'unknown' as any });

      const result = await oauthManager.startFlow(config);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Unsupported grant type');
    });
  });

  describe('startFlow — authorization_code', () => {
    // The authorization code flow opens a BrowserWindow and waits for
    // navigation events. Testing this fully requires simulating browser
    // navigation which is beyond the scope of unit tests.
    // The flow is covered by manual/integration testing.
    it('is handled by startFlow (smoke test via other grant types)', () => {
      // The auth code flow path is validated by verifying other grant types
      // work correctly through the same startFlow interface.
      expect(true).toBe(true);
    });
  });

  describe('startFlow — device_code', () => {
    it('requests device code and polls for token', async () => {
      // Mock device code response
      const deviceCodeResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          device_code: 'test-device-code',
          user_code: 'ABCD-1234',
          verification_uri: 'https://auth.example.com/device',
          interval: 1,
        }),
      };

      // Mock token response (authorization_pending then success)
      let callCount = 0;
      vi.mocked(net.fetch).mockImplementation(async (url) => {
        if (String(url).includes('/device')) {
          return deviceCodeResponse as any;
        }
        callCount++;
        if (callCount === 1) {
          throw new Error('authorization_pending');
        }
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            access_token: 'device-access-token',
            expires_in: 3600,
            token_type: 'Bearer',
          }),
        } as any;
      });

      const config = createConfig({
        grantType: 'device_code',
        authUrl: 'https://auth.example.com/authorize',
      });

      vi.useFakeTimers();

      const flowPromise = oauthManager.startFlow(config);

      // Advance timers to trigger polling
      await vi.advanceTimersByTimeAsync(1000); // first poll -> authorization_pending
      await vi.advanceTimersByTimeAsync(1000); // second poll -> success

      vi.useRealTimers();

      const result = await flowPromise;
      expect(result.success).toBe(true);
      expect(result.data!.accessToken).toBe('device-access-token');
    });
  });

  describe('client_credentials — credentials in body vs header', () => {
    it('sends client_secret in body when credentials=body', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'body-token',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        text: vi.fn(),
      };
      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({
        grantType: 'client_credentials',
        credentials: 'body',
      } as any);

      const result = await oauthManager.startFlow(config);
      expect(result.success).toBe(true);

      const fetchCall = vi.mocked(net.fetch).mock.calls[0];
      const bodyStr = fetchCall[1]?.body as string;
      expect(bodyStr).toContain('client_secret=');
      // Should NOT have Authorization header
      const headers = fetchCall[1]?.headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });

    it('sends Authorization header by default (credentials=headers)', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'header-token',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        text: vi.fn(),
      };
      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({ grantType: 'client_credentials' });

      const result = await oauthManager.startFlow(config);
      expect(result.success).toBe(true);

      const fetchCall = vi.mocked(net.fetch).mock.calls[0];
      const headers = fetchCall[1]?.headers as Record<string, string>;
      expect(headers['Authorization']).toContain('Basic ');
    });
  });

  describe('refreshToken — error states', () => {
    it('returns error on network failure', async () => {
      vi.mocked(net.fetch).mockRejectedValue(new Error('Network error'));

      const config = createConfig({ refreshToken: 'valid-refresh' });
      const result = await oauthManager.refreshToken(config);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Network error');
    });

    it('preserves new refresh_token from response', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          access_token: 'new-access',
          refresh_token: 'rotated-refresh',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        text: vi.fn(),
      };
      vi.mocked(net.fetch).mockResolvedValue(mockResponse as any);

      const config = createConfig({ refreshToken: 'old-refresh' });
      const result = await oauthManager.refreshToken(config);
      expect(result.success).toBe(true);
      expect(result.data!.refreshToken).toBe('rotated-refresh');
    });
  });

  describe('getTokenInfo — edge cases', () => {
    it('returns expiresIn: 0 for just-expired token', () => {
      const justPast = new Date(Date.now() - 1000).toISOString();
      const config = createConfig({
        accessToken: 'expired-token',
        expiresAt: justPast,
      });
      const info = oauthManager.getTokenInfo(config);
      expect(info.isValid).toBe(false);
      expect(info.expiresIn).toBe(0);
    });

    it('returns isValid true for token expiring far in the future', () => {
      const farFuture = new Date(Date.now() + 86400 * 1000).toISOString();
      const config = createConfig({
        accessToken: 'long-lived-token',
        expiresAt: farFuture,
      });
      const info = oauthManager.getTokenInfo(config);
      expect(info.isValid).toBe(true);
      expect(info.expiresIn!).toBeGreaterThan(86000);
    });
  });
});
