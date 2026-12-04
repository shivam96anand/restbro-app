import { createServer, RequestListener, Server } from 'http';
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
