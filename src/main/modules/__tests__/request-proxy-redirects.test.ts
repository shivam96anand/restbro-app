import { once } from 'events';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { session } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../../shared/types';
import { requestManager } from '../request-manager';
import { sendHttpRequest } from '../request-transport';

vi.mock('electron', async () => import('../../../__mocks__/electron'));
vi.mock('../store-manager', () => ({
  storeManager: {
    getState: vi.fn(() => ({ collections: [], environments: [], globals: {} })),
  },
}));

const servers: http.Server[] = [];
async function listen(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  return (server.address() as AddressInfo).port;
}

afterEach(async () => {
  vi.mocked(session.defaultSession.resolveProxy)
    .mockReset()
    .mockResolvedValue('DIRECT');
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((done) => {
          server.close(() => done());
          server.closeAllConnections();
        })
    )
  );
});

const request: ApiRequest = {
  id: 'redirects',
  name: 'Local redirects',
  method: 'POST',
  url: 'http://localhost:12345/',
  headers: {
    Authorization: 'Bearer test',
    Cookie: 'session=test',
    'X-Key': 'test',
  },
  body: { type: 'raw', content: 'payload' },
};

describe('proxy routing across redirects', () => {
  it('keeps same-origin credentials and resolves the route again before a clean cross-origin GET', async () => {
    const deliveries: unknown[] = [];
    const destination = 'http://localhost:12345/next';
    const listener: http.RequestListener = (req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        deliveries.push([
          req.url,
          req.method,
          req.headers.authorization,
          req.headers.cookie,
          req.headers['x-key'],
          body,
        ]);
        if (req.url === '/start') res.writeHead(307, { Location: '/same' });
        if (req.url === '/same') res.writeHead(303, { Location: destination });
        res.end('ready');
      });
    };
    const originPort = await listen(listener);
    const proxyPort = await listen(listener);
    vi.mocked(session.defaultSession.resolveProxy)
      .mockResolvedValueOnce('DIRECT')
      .mockResolvedValueOnce('DIRECT')
      .mockResolvedValueOnce(`PROXY 127.0.0.1:${proxyPort}`);
    const response = await requestManager.sendRequest({
      ...request,
      url: `http://127.0.0.1:${originPort}/start`,
    });
    expect(response).toMatchObject({ status: 200, body: 'ready' });
    expect(deliveries).toEqual([
      ['/start', 'POST', 'Bearer test', 'session=test', 'test', 'payload'],
      ['/same', 'POST', 'Bearer test', 'session=test', 'test', 'payload'],
      [destination, 'GET', undefined, undefined, undefined, ''],
    ]);
  });

  it('keeps proxy credentials away from a direct destination', async () => {
    const port = await listen((req, res) =>
      res.end(req.headers['proxy-authorization'] || 'clean')
    );
    const response = await requestManager.sendRequest({
      ...request,
      url: 'http://127.0.0.1:' + port,
      headers: { 'Proxy-Authorization': 'Basic sensitive' },
    });
    expect(response.body).toBe('clean');
  });

  it('returns an origin-changing 307 without replaying the POST', async () => {
    const destination = vi.fn((_, res) => res.end());
    const location = `http://127.0.0.1:${await listen(destination)}/target`;
    const port = await listen((_, res) => {
      res.writeHead(307, { Location: location });
      res.end();
    });
    const response = await requestManager.sendRequest({
      ...request,
      url: `http://127.0.0.1:${port}/`,
    });
    expect(response).toMatchObject({ status: 307, headers: { location } });
    expect(destination).not.toHaveBeenCalled();
  });

  it('can cancel while system route resolution is pending', async () => {
    let finish!: (route: string) => void;
    vi.mocked(session.defaultSession.resolveProxy).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve))
    );
    const pending = requestManager.sendRequest(request);
    await vi.waitFor(() =>
      expect(session.defaultSession.resolveProxy).toHaveBeenCalled()
    );
    expect(requestManager.cancelRequest(request.id)).toBe(true);
    await expect(pending).rejects.toThrow(/cancelled/);
    finish('DIRECT');
  });

  it('passes the original proxy error back to OAuth callers', async () => {
    vi.mocked(session.defaultSession.resolveProxy).mockResolvedValueOnce(
      'SOCKS localhost:1080'
    );
    await expect(
      sendHttpRequest({
        request,
        target: new URL(request.url),
        startTime: Date.now(),
        timeoutMs: 1000,
        signal: new AbortController().signal,
        rejectNetworkErrors: true,
      })
    ).rejects.toThrow(/unsupported/);
  });
});
