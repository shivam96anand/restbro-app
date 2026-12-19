import { cert, key } from './test-certificate';
import { once } from 'events';
import { createServer, type Server } from 'https';
import type { AddressInfo } from 'net';
import type { TLSSocket } from 'tls';
import { dialog, session } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storeManager } from '../store-manager';
import {
  importAuthorities,
  importIdentity,
  emptyCertificates,
} from '../certificate-store';
import { clearHttpsAgentCache } from '../https-agent-cache';
import { OAuthManager } from '../oauth';
import { sendHttpRequest } from '../request-transport';
import type { OAuthConfig } from '../../../shared/types';

vi.mock('electron', async () => ({
  ...(await import('../../../__mocks__/electron')),
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async (v: string) => Buffer.from(v),
    decryptStringAsync: async (v: Buffer) => ({ result: v.toString() }),
  },
}));
vi.mock('../store-manager', () => ({
  storeManager: {
    getState: () => ({}),
    getCertificateStore: vi.fn(),
  },
}));

const trusted = {
  ...emptyCertificates,
  authorities: importAuthorities(cert, false),
};
const state = vi.mocked(storeManager.getCertificateStore);
const manager = new OAuthManager();
let server: Server;
let port: number;
let config: OAuthConfig;
const received: { auth?: string; body: string; client: boolean }[] = [];

beforeEach(async () => {
  state.mockReturnValue(trusted);
  server = createServer(
    { cert, key, ca: cert, requestCert: true, rejectUnauthorized: false },
    (req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        received.push({
          auth: req.headers.authorization,
          body,
          client: (req.socket as TLSSocket).authorized,
        });
        switch (req.url) {
          case '/move':
            res.writeHead(307, { location: '/token' }).end();
            return;
          case '/other':
            res
              .writeHead(307, {
                location: 'https://127.0.0.1:' + port + '/token',
              })
              .end();
            return;
          case '/denied':
            res.writeHead(401).end('{"error":"invalid_client"}');
            return;
          case '/hang':
            res.writeHead(200);
            res.write('{');
            return;
          case '/abort':
            res.writeHead(200);
            res.write('partial');
            res.destroy();
            return;
          default:
            res.end(JSON.stringify({ access_token: 'local-token' }));
        }
      });
    }
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = (server.address() as AddressInfo).port;
  config = {
    grantType: 'client_credentials',
    authUrl: '',
    redirectUri: '',
    clientId: 'example',
    clientSecret: 'sample[]^#*',
    credentials: 'basic',
    tokenUrl: 'https://localhost:' + port + '/token',
  };
});

afterEach(async () => {
  manager.cancelAll();
  clearHttpsAgentCache();
  server.closeAllConnections();
  server.close();
  await once(server, 'close');
  received.length = 0;
  vi.clearAllMocks();
});

describe('OAuth transport and destination trust', () => {
  it('completes optional certificate negotiation once with the original Basic bytes and form', async () => {
    expect((await manager.startFlow(config)).data?.accessToken).toBe(
      'local-token'
    );
    expect(received).toEqual([
      {
        auth: 'Basic ' + Buffer.from('example:sample[]^#*').toString('base64'),
        body: 'grant_type=client_credentials',
        client: false,
      },
    ]);
  });
  it('uses the selected identity for token and refresh and stops trusting removed CAs immediately', async () => {
    const client = await importIdentity(
      { host: 'localhost', port, format: 'pem', fileId: 'unused' },
      cert,
      key
    );
    state.mockReturnValue({ ...trusted, clients: [client] });
    expect((await manager.startFlow(config)).success).toBe(true);
    expect(
      (await manager.refreshToken({ ...config, refreshToken: 'synthetic' }))
        .success
    ).toBe(true);
    expect(received.map((hit) => hit.client)).toEqual([true, true]);
    state.mockReturnValue(emptyCertificates);
    expect((await manager.startFlow(config)).error).toMatch(
      /chain|certificate/i
    );
    expect(received).toHaveLength(2);
  });
  it('follows a same-origin 307 only and never replays rejection or connection failures', async () => {
    const hit = (route: string) =>
      manager.startFlow({
        ...config,
        tokenUrl: config.tokenUrl.replace('/token', route),
      });
    expect((await hit('/move')).success).toBe(true);
    expect(received).toHaveLength(2);
    expect((await hit('/other')).error).toContain('final HTTPS URL');
    expect((await hit('/denied')).error).toContain('401');
    expect((await hit('/abort')).success).toBe(false);
    expect(received).toHaveLength(5);
  });
  it('keeps hostname validation and returns sanitized diagnostics with the peer certificate', async () => {
    const url = 'https://127.0.0.1:' + port + '/sensitive?token=secret';
    const response = await sendHttpRequest({
      target: new URL(url),
      request: { id: 'test', name: 'test', method: 'GET', url, headers: {} },
      timeoutMs: 2000,
      startTime: Date.now(),
      signal: new AbortController().signal,
    });
    expect(response.certificateError).toBe(true);
    expect(response.status).toBe(495);
    expect(response.body).not.toMatch(/secret|sensitive/);
    expect(JSON.parse(response.body)).toMatchObject({
      code: 'ERR_TLS_CERT_ALTNAME_INVALID',
      certificate: {
        subject: 'localhost',
        issuer: 'localhost',
        fingerprint: trusted.authorities[0].fingerprint,
      },
    });
    expect(received).toHaveLength(0);
  });
  it('does not switch to direct on proxy rejection, and honors cancellation during lookup', async () => {
    vi.mocked(session.defaultSession.resolveProxy).mockResolvedValueOnce(
      'SOCKS5 127.0.0.1:1'
    );
    expect((await manager.startFlow(config)).error).toContain('proxy');
    let release!: (route: string) => void;
    vi.mocked(session.defaultSession.resolveProxy).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    const result = manager.startFlow(config);
    await vi.waitFor(() =>
      expect(session.defaultSession.resolveProxy).toHaveBeenCalledTimes(2)
    );
    manager.cancelAll();
    release('DIRECT');
    expect((await result).error).toContain('cancelled');
    expect(received).toHaveLength(0);
  });
  it('requires confirmation before one development send and refuses to follow a redirect', async () => {
    state.mockReturnValue(emptyCertificates);
    const url = 'https://localhost:' + port + '/move';
    const send = (allowInsecureTls: boolean) =>
      sendHttpRequest({
        target: new URL(url),
        request: {
          id: 'test',
          name: 'test',
          method: 'GET',
          url,
          headers: {},
          allowInsecureTls,
        },
        timeoutMs: 2000,
        startTime: Date.now(),
        signal: new AbortController().signal,
      });
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({
      response: 0,
      checkboxChecked: false,
    });
    await expect(send(true)).rejects.toThrow('cancelled');
    expect(received).toHaveLength(0);
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({
      response: 1,
      checkboxChecked: false,
    });
    expect((await send(true)).status).toBe(307);
    expect(dialog.showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('localhost:' + port),
        defaultId: 0,
      })
    );
    expect((await send(false)).status).toBe(495);
    expect(received).toHaveLength(1);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });
  it('uses one deadline including the response body', async () => {
    const result = await manager.startFlow(
      { ...config, tokenUrl: config.tokenUrl.replace('/token', '/hang') },
      { timeoutMs: 300 }
    );
    expect(result.error).toMatch(/timeout/i);
    expect(received).toHaveLength(1);
  });
});
