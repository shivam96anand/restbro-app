import { once } from 'events';
import * as http from 'http';
import * as https from 'https';
import { connect, type AddressInfo, type Socket, type Server } from 'net';
import type { TLSSocket } from 'tls';
import { dialog, session } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../../shared/types';
import { storeManager } from '../store-manager';
import { requestManager } from '../request-manager';
import { resolveRequestProxy } from '../request-proxy';
import { clearHttpsAgentCache } from '../https-agent-cache';
import { emptyCertificates, importAuthorities } from '../certificate-store';
import { cert, key } from './test-certificate';

vi.mock('electron', async () => import('../../../__mocks__/electron'));
vi.mock('../store-manager', () => ({
  storeManager: {
    getState: vi.fn(() => ({ collections: [], environments: [], globals: {} })),
    getCertificateStore: (): typeof emptyCertificates => emptyCertificates,
  },
}));

const servers: Server[] = [];
const sockets = new Set<Socket>();

async function listen(server: Server): Promise<number> {
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  return (server.address() as AddressInfo).port;
}

function useProxy(proxyUrl: string): void {
  vi.mocked(storeManager.getState).mockReturnValueOnce({
    ...storeManager.getState(),
    requestSettings: {
      defaultTimeoutMs: 2000,
      followRedirects: true,
      maxRedirects: 10,
      maxResponseSizeBytes: 32768,
      proxyEnabled: true,
      proxyUrl,
    },
  });
}

const request: ApiRequest = {
  id: 'proxy-test',
  name: 'Local proxy',
  method: 'POST',
  url: 'https://localhost:12345/example?x=1',
  headers: { Authorization: 'Bearer test', Host: 'custom.invalid' },
  body: { type: 'raw', content: 'send once' },
};

afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(session.defaultSession.resolveProxy)
    .mockReset()
    .mockResolvedValue('DIRECT');
  clearHttpsAgentCache();
  for (const socket of sockets) socket.destroy();
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((done) => server.close(() => done())))
  );
});

describe('request proxy', () => {
  it.each(['http', 'https'])(
    'uses CONNECT via %s with the target CA, client certificate and URL hostname, without sharing credentials',
    async (scheme) => {
      const delivered: unknown[] = [];
      const target = https.createServer(
        {
          cert,
          key,
          ca: cert,
          requestCert: true,
          rejectUnauthorized: true,
        },
        (req, res) => {
          let body = '';
          req.on('data', (chunk) => (body += chunk));
          req.on('end', () => {
            const socket = req.socket as TLSSocket;
            delivered.push([
              req.url,
              req.headers.host,
              req.headers.authorization,
              req.headers['proxy-authorization'],
              body,
              socket.authorized,
            ]);
            res.end('ready');
          });
        }
      );
      const port = await listen(target);
      const tunnels: unknown[] = [];
      const secure = scheme === 'https';
      const proxy = secure
        ? https.createServer({
            cert,
            key,
            ca: cert,
            requestCert: true,
            rejectUnauthorized: false,
          })
        : http.createServer();
      if (secure) {
        vi.spyOn(storeManager, 'getCertificateStore').mockReturnValue({
          ...emptyCertificates,
          authorities: importAuthorities(cert, false),
        });
      }
      proxy.on('connect', (req, socket) => {
        tunnels.push([
          req.url,
          req.headers.host,
          req.headers.authorization,
          req.headers['proxy-authorization'],
          secure && (req.socket as TLSSocket).authorized,
        ]);
        const origin = connect(port, '127.0.0.1', () => {
          socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          socket.pipe(origin).pipe(socket);
        });
        socket.on('close', () => origin.destroy());
        origin.on('error', () => socket.destroy());
      });
      useProxy(`${scheme}://user:p%40ss@localhost:${await listen(proxy)}`);
      const response = await requestManager.sendRequest({
        ...request,
        url: `https://localhost:${port}/example?x=1`,
        soapCerts: {
          mode: 'pem',
          clientCert: { source: 'text', content: cert.toString() },
          clientKey: { source: 'text', content: key.toString() },
          caCert: { source: 'text', content: cert.toString() },
        },
      });
      expect(response).toMatchObject({ status: 200, body: 'ready' });
      expect(tunnels).toEqual([
        [
          `localhost:${port}`,
          `localhost:${port}`,
          undefined,
          `Basic ${Buffer.from('user:p@ss').toString('base64')}`,
          false,
        ],
      ]);
      expect(delivered).toEqual([
        [
          '/example?x=1',
          'custom.invalid',
          'Bearer test',
          undefined,
          'send once',
          true,
        ],
      ]);
      expect(session.defaultSession.resolveProxy).not.toHaveBeenCalled();
    }
  );

  it('uses the system route and reports proxy refusal without sending to the destination', async () => {
    let deliveries = 0;
    const target = https.createServer({ cert, key }, (_, res) => {
      deliveries++;
      res.end('unexpected');
    });
    const proxy = http.createServer();
    proxy.on('connect', (_, socket) => {
      socket.end('HTTP/1.1 407 private-message\r\n\r\n');
    });
    vi.mocked(session.defaultSession.resolveProxy).mockResolvedValueOnce(
      `PROXY 127.0.0.1:${await listen(proxy)}; DIRECT`
    );
    const response = await requestManager.sendRequest({
      ...request,
      url: `https://localhost:${await listen(target)}`,
    });
    expect(response.body).toContain('407');
    expect(response.body).not.toContain('private-message');
    expect(deliveries).toBe(0);
  });

  it('forwards HTTP with the target authority, query and no fragment', async () => {
    const proxy = http.createServer((req, res) => {
      res.end(JSON.stringify([req.url, req.headers.host]));
    });
    useProxy(`http://127.0.0.1:${await listen(proxy)}`);
    const response = await requestManager.sendRequest({
      ...request,
      url: 'http://localhost:12345/items?x=1#fragment',
      headers: {},
    });
    expect(JSON.parse(response.body)).toEqual([
      'http://localhost:12345/items?x=1',
      'localhost:12345',
    ]);
  });

  it('can cancel CONNECT while the proxy has not responded', async () => {
    const proxy = http.createServer();
    useProxy(`http://127.0.0.1:${await listen(proxy)}`);
    const received = once(proxy, 'connect');
    const pending = requestManager.sendRequest(request);
    await received;
    expect(requestManager.cancelRequest(request.id)).toBe(true);
    await expect(pending).rejects.toThrow(/cancelled/i);
    expect(requestManager.cancelRequest(request.id)).toBe(false);
  });

  it.each([true, false])(
    'times out a stalled tunnel (CONNECT accepted = %s)',
    async (accepted) => {
      const proxy = http.createServer();
      proxy.on('connect', (_, socket) => {
        if (accepted) socket.write('HTTP/1.1 200 OK\r\n\r\n');
      });
      useProxy(`http://127.0.0.1:${await listen(proxy)}`);
      const response = await requestManager.sendRequest(request, {
        timeoutMs: 150,
      });
      expect(response.status).toBe(408);
    },
    2000
  );

  it.each(['', 'socks://localhost:1', 'http://private:secret@wrong port'])(
    'rejects invalid explicit routes without echoing credentials',
    async (url) => {
      useProxy(url);
      await expect(requestManager.sendRequest(request)).rejects.toThrow(
        /^Invalid proxy URL in Settings\. Enter an HTTP or HTTPS proxy URL\.$/
      );
    }
  );

  it('fails closed for unsupported system routes unless DIRECT is explicitly offered', async () => {
    const target = new URL(request.url);
    vi.mocked(session.defaultSession.resolveProxy)
      .mockResolvedValueOnce('SOCKS5 localhost:1080')
      .mockResolvedValueOnce('SOCKS5 localhost:1080; DIRECT')
      .mockRejectedValueOnce(new Error('private details'));
    await expect(resolveRequestProxy(undefined, target)).rejects.toThrow(
      /unsupported/
    );
    await expect(
      resolveRequestProxy(undefined, target)
    ).resolves.toBeUndefined();
    await expect(resolveRequestProxy(undefined, target)).rejects.toThrow(
      /Could not resolve/
    );
  });

  it('attaches a rejected peer certificate to the diagnostic without sending the payload', async () => {
    const received = vi.fn();
    const target = https.createServer({ cert, key }, received);
    const response = await requestManager.sendRequest({
      ...request,
      url: `https://localhost:${await listen(target)}`,
    });
    expect(received).not.toHaveBeenCalled();
    expect(response).toMatchObject({ status: 495, certificateError: true });
    expect(JSON.parse(response.body).certificate.subject).toBe('localhost');
    expect(response.body).not.toContain('PRIVATE KEY');
  });

  it.each(['http:', 'https:'])(
    'checks HTTPS proxy identity independently from %s request trust',
    async (protocol) => {
      const proxy = https.createServer({ cert, key });
      const contacted = vi.fn((_, socket) => socket.destroy());
      proxy.on('connect', contacted);
      proxy.on('request', contacted);
      const host = `127.0.0.1:${await listen(proxy)}`;
      useProxy(`https://${host}`);
      if (protocol === 'https:')
        vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({
          response: 1,
          checkboxChecked: false,
        });
      const response = await requestManager.sendRequest({
        ...request,
        url: request.url.replace('https:', protocol),
        allowInsecureTls: protocol === 'https:',
      });
      expect(contacted).not.toHaveBeenCalled();
      expect(JSON.parse(response.body).certificate.host).toBe(host);
    }
  );
});
