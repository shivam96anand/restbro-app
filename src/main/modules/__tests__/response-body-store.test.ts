import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

vi.mock('electron', async () => import('../../../__mocks__/electron'));

import { ResponseBodyStore } from '../response-body-store';
import type {
  ApiResponse,
  HistoryItem,
  RequestTab,
} from '../../../shared/types';

const decode = (bytes: Uint8Array | null) =>
  bytes ? Buffer.from(bytes).toString('utf8') : null;

const response = (body: string): ApiResponse => ({
  status: 200,
  statusText: 'OK',
  headers: {},
  body,
  time: 1,
  size: body.length,
  timestamp: 1,
});

describe('ResponseBodyStore', () => {
  let root: string;
  let store: ResponseBodyStore;
  const bodyDir = () => join(root, 'response-bodies');
  const age = (name: string, ms: number) => {
    const when = (Date.now() - ms) / 1000;
    return utimes(join(bodyDir(), name), when, when);
  };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'restbro-bodies-'));
    store = new ResponseBodyStore(() => root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('round-trips bytes and multi-megabyte text exactly', async () => {
    const bytes = new TextEncoder().encode('{"ok":"✓"}');
    expect(decode(await store.get(await store.put(bytes)))).toBe('{"ok":"✓"}');

    // A surrogate pair straddles the 1M code-unit write boundary.
    const text = 'a'.repeat((1 << 20) - 1) + '😀' + 'é'.repeat(1 << 20);
    expect(decode(await store.get(await store.put(text)))).toBe(text);
  });

  it('rejects references that are not store ids', async () => {
    expect(await store.get('../database.json')).toBeNull();
    expect(await store.get(undefined)).toBeNull();
    expect(await store.get('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('removes only unreferenced bodies older than the grace period', async () => {
    const live = await store.put('live');
    const old = await store.put('old');
    const fresh = await store.put('fresh');
    await writeFile(join(bodyDir(), 'notes.txt'), 'unrelated');
    await writeFile(join(bodyDir(), `${old}.body.abc.tmp`), 'partial');
    for (const name of await readdir(bodyDir()))
      if (!name.startsWith(fresh)) await age(name, 60_000);

    expect(await store.collectGarbage(new Set([live]), 30_000)).toBe(2);

    expect((await readdir(bodyDir())).sort()).toEqual(
      [`${live}.body`, `${fresh}.body`, 'notes.txt'].sort()
    );
  });

  it('moves large inline bodies out of legacy history and tabs', async () => {
    const large = 'x'.repeat(20_000);
    const history = [
      { id: 'a', request: {}, response: response(large) },
      { id: 'b', request: {}, response: response('small') },
    ] as unknown as HistoryItem[];
    const openTabs = [
      { id: 't', response: response(large), soapResponse: response('tiny') },
    ] as unknown as RequestTab[];

    expect(await store.detachInlineBodies({ history, openTabs })).toBe(2);

    for (const moved of [history[0].response, openTabs[0].response!]) {
      expect(moved.body).toBe('');
      expect(decode(await store.get(moved.bodyRef))).toBe(large);
    }
    expect(history[1].response).toEqual(response('small'));
    expect(openTabs[0].soapResponse).toEqual(response('tiny'));
  });
});
