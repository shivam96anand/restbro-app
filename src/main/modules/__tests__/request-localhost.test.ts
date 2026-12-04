import { createServer, RequestListener, Server } from 'http';
import { gzipSync } from 'zlib';
import { storeManager } from '../store-manager';

import type { AddressInfo } from 'net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestManager } from '../request-manager';
import type { ApiRequest } from '../../../shared/types';

vi.mock('electron', async () => import('../../../__mocks__/electron'));
vi.mock('../store-manager', () => ({
  storeManager: {
    getState: vi.fn(() => ({ collections: [], environments: [], globals: {} })),
  },
}));

const servers: Server[] = [];

async function listen(
  host: string,
  handler: RequestListener,
  port = 0
): Promise<number> {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  servers.push(server);
  return (server.address() as AddressInfo).port;
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(close));
});

function request(port: number, method: ApiRequest['method']): ApiRequest {
  return {
    id: 'local-test',
    name: 'Saved localhost request',
    url: `http://localhost:${port}/items?active=true`,
    method,
    headers: {},
    body: { type: 'raw', content: 'one update' },
  };
}

describe('localhost requests', () => {
  it.each(['127.0.0.1', '::1'])(
    'delivers POST and PATCH once to a service listening only on %s',
    async (address) => {
      const received: unknown[] = [];
      const port = await listen(address, (req, res) => {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          received.push([req.method, req.headers.host, req.url, body]);
          res.end('ready');
        });
      });
      for (const method of ['POST', 'PATCH'] as const) {
        const response = await requestManager.sendRequest(
          request(port, method)
        );
        expect(response).toMatchObject({ status: 200, body: 'ready' });
      }
      expect(received).toEqual([
        ['POST', `localhost:${port}`, '/items?active=true', 'one update'],
        ['PATCH', `localhost:${port}`, '/items?active=true', 'one update'],
      ]);
    }
  );

  it('connects to a bracketed IPv6 loopback URL', async () => {
    const port = await listen('::1', (_, res) => res.end('ipv6'));
    const response = await requestManager.sendRequest({
      ...request(port, 'GET'),
      url: `http://[::1]:${port}/`,
    });
    expect(response).toMatchObject({ status: 200, body: 'ipv6' });
  });

  it.each([
    ['HEAD', 200, ''],
    ['GET', 204, ''],
    ['GET', 205, ''],
    ['GET', 304, ''],
    ['GET', 200, 'compressed'],
  ] as const)(
    'decodes only actual content on %s %i',
    async (method, status, body) => {
      const port = await listen('127.0.0.1', (_, res) => {
        res.writeHead(status, { 'Content-Encoding': body ? 'GZip' : 'gzip' });
        res.end(body ? gzipSync(body) : undefined);
      });
      expect(
        await requestManager.sendRequest(request(port, method))
      ).toMatchObject({ status, body });
    }
  );

  it('preserves HEAD on a 303 redirect', async () => {
    const methods: string[] = [];
    const port = await listen('127.0.0.1', (req, res) => {
      methods.push(req.method!);
      if (methods.length === 1) res.writeHead(303, { Location: '/target' });
      res.end();
    });
    await requestManager.sendRequest(request(port, 'HEAD'));
    expect(methods).toEqual(['HEAD', 'HEAD']);
  });

  it('counts response bytes before text decoding', async () => {
    const port = await listen('127.0.0.1', (_, res) =>
      res.end(Buffer.from([255, 254]))
    );
    expect(
      await requestManager.sendRequest(request(port, 'GET'))
    ).toMatchObject({ status: 200, size: 2 });
  });

  it.each([false, true])(
    'returns a bounded response prefix (gzip=%s)',
    async (compressed) => {
      const settings = {
        defaultTimeoutMs: 1000,
        followRedirects: true,
        maxRedirects: 10,
        maxResponseSizeBytes: 4,
      };
      vi.mocked(storeManager.getState).mockReturnValueOnce({
        ...storeManager.getState(),
        requestSettings: settings,
      });
      const port = await listen('127.0.0.1', (_, res) => {
        if (compressed) res.setHeader('Content-Encoding', 'gzip');
        res.write(compressed ? gzipSync('0123456789') : '0123456789');
        setTimeout(() => res.end(), 100);
      });
      const result = await requestManager.sendRequest(request(port, 'GET'));
      expect(result).toMatchObject({
        status: 200,
        body: '0123',
        truncated: true,
      });
    },
    2000
  );

  it('reports both attempted endpoints when neither accepts a connection', async () => {
    const port = await listen('127.0.0.1', () => {});
    await close(servers.pop()!);
    const response = await requestManager.sendRequest(request(port, 'GET'));
    expect(response).toMatchObject({
      status: 0,
      statusText: 'Connection Refused',
    });
    const { message } = JSON.parse(response.body);
    expect(message).toContain(`[::1]:${port}`);
    expect(message).toContain(`127.0.0.1:${port}`);
  });

  it('does not replay a POST if the service receives it and drops the connection', async () => {
    let deliveries = 0;
    const drop: RequestListener = (req) => {
      deliveries++;
      req.socket.destroy();
    };
    const port = await listen('127.0.0.1', drop);
    await listen('::1', drop, port);
    const response = await requestManager.sendRequest(request(port, 'POST'));
    expect(response.statusText).toBe('Connection Reset');
    expect(deliveries).toBe(1);
  });
});
