import { describe, expect, it, vi } from 'vitest';
import { ResponseBodies, ResponseBodyApi } from '../response-bodies';
import type { ApiResponse, RequestTab } from '../../../shared/types';

const response = (body: string, extra: Partial<ApiResponse> = {}) =>
  ({
    status: 200,
    statusText: 'OK',
    headers: {},
    body,
    time: 1,
    size: body.length,
    timestamp: 1,
    ...extra,
  }) as ApiResponse;

function fakeStore() {
  const bodies = new Map<string, Uint8Array>();
  const api: ResponseBodyApi = {
    put: vi.fn(async (data: Uint8Array) => {
      const ref = `ref-${bodies.size}`;
      bodies.set(ref, data);
      return ref;
    }),
    get: vi.fn(async (ref: string) => bodies.get(ref) ?? null),
  };
  return { api, client: new ResponseBodies(() => api) };
}

describe('ResponseBodies', () => {
  const large = '{"name":"✓"}'.repeat(4000);

  it('keeps small bodies inline and uploads a large body only once', async () => {
    const { api, client } = fakeStore();
    const small = response('{}');
    const captured = response(large);

    expect(await client.detach(small)).toBe(small);
    const [first, second] = await Promise.all([
      client.detach(captured),
      client.detach(captured),
    ]);

    expect(api.put).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ ...captured, body: '', bodyRef: 'ref-0' });
    expect(second).toEqual(first);
    // The live response keeps its body and remembers the reference.
    expect(captured.body).toBe(large);
    expect(captured.bodyRef).toBe('ref-0');
    await client.detach({ ...captured });
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it('retries an upload that failed', async () => {
    const { api, client } = fakeStore();
    vi.mocked(api.put).mockRejectedValueOnce(new Error('disk full'));
    const captured = response(large);

    await expect(client.detach(captured)).rejects.toThrow('disk full');
    await expect(client.detach(captured)).resolves.toMatchObject({
      bodyRef: 'ref-0',
    });
  });

  it('loads detached bodies as UTF-8 and leaves inline ones alone', async () => {
    const { api, client } = fakeStore();
    const stored = await client.detach(response(large));
    const inline = response('{}');

    expect((await client.hydrate(stored)).body).toBe(large);
    expect(await client.hydrate(inline)).toBe(inline);
    expect(api.get).toHaveBeenCalledTimes(1);
    const missing = response('', { bodyRef: 'ref-gone' });
    expect(await client.hydrate(missing)).toBe(missing);
  });

  it('calls back synchronously for inline bodies', async () => {
    const { client } = fakeStore();
    const used: string[] = [];
    const pending = client.withBody(response('{}'), (r) => used.push(r.body));
    expect(used).toEqual(['{}']);

    const stored = await client.detach(response(large));
    const loading = client.withBody(stored, (r) => used.push(r.body));
    expect(used).toHaveLength(1);
    await Promise.all([pending, loading]);
    expect(used[1]).toBe(large);
  });

  it('persists tab response slots by reference and restores them', async () => {
    const { client } = fakeStore();
    const tab = {
      id: 't',
      response: response(large),
      restResponse: response('{}'),
      soapResponse: response(large + 'soap'),
    } as unknown as RequestTab;

    const [persisted] = await client.detachTabs([tab]);
    expect(persisted.response).toMatchObject({ body: '', bodyRef: 'ref-0' });
    expect(persisted.restResponse!.body).toBe('{}');
    expect(persisted.soapResponse).toMatchObject({ body: '' });
    expect(tab.response!.body).toBe(large);

    const [restored] = await client.hydrateTabs([persisted]);
    expect(restored.response!.body).toBe(large);
    expect(restored.soapResponse!.body).toBe(large + 'soap');
  });
});
