import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryItem } from '../../../shared/types';

vi.mock('electron', async () => import('../../../__mocks__/electron'));

const state = vi.hoisted(() => ({
  history: [] as HistoryItem[],
  openTabs: [] as unknown[],
}));

vi.mock('../store-manager', () => ({
  storeManager: {
    getHistory: () => state.history,
    setHistory: vi.fn((history: HistoryItem[]) => {
      state.history = history.slice(0, 100);
    }),
    getState: () => ({ openTabs: state.openTabs }),
    listBackupBodyRefs: vi.fn(async () => new Set(['backup-ref'])),
  },
}));

vi.mock('../response-body-store', () => ({
  responseBodyStore: {
    isRef: (value: unknown) =>
      typeof value === 'string' && value.startsWith('ref-'),
    put: vi.fn(async () => 'ref-new'),
    collectGarbage: vi.fn(async () => 0),
  },
}));

import { historyStore } from '../history-store';
import { responseBodyStore } from '../response-body-store';

const entry = (id: string, body: string, bodyRef?: string): HistoryItem => ({
  id,
  request: { id: `req-${id}`, name: id, method: 'GET', url: '/', headers: {} },
  response: {
    status: 200,
    statusText: 'OK',
    headers: {},
    body,
    time: 1,
    size: body.length,
    timestamp: 1,
    ...(bodyRef && { bodyRef }),
  },
  timestamp: new Date(1),
});

describe('historyStore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.history = [];
    state.openTabs = [];
  });

  it('adds newest first and replaces an entry with the same id', async () => {
    await historyStore.add(entry('a', 'one'));
    await historyStore.add(entry('b', 'two'));
    await historyStore.add(entry('a', 'three'));

    expect(historyStore.list().map((item) => item.id)).toEqual(['a', 'b']);
    expect(historyStore.list()[0].response.body).toBe('three');
  });

  it('never keeps a large body inline in the history file', async () => {
    const large = 'x'.repeat(20_000);

    await historyStore.add(entry('uploaded', large, 'ref-known'));
    await historyStore.add(entry('inline', large));
    await historyStore.add(entry('forged', 'small', '../../escape'));

    const [forged, inline, uploaded] = historyStore.list();
    expect(uploaded.response).toMatchObject({ body: '', bodyRef: 'ref-known' });
    expect(inline.response).toMatchObject({ body: '', bodyRef: 'ref-new' });
    expect(responseBodyStore.put).toHaveBeenCalledTimes(1);
    expect(forged.response.bodyRef).toBeUndefined();
  });

  it('ignores malformed entries', async () => {
    await historyStore.add(undefined as never);
    await historyStore.add({ id: 'x' } as never);
    expect(historyStore.list()).toEqual([]);
  });

  it('replaces requests by id', () => {
    state.history = [entry('a', '1'), entry('b', '2')];
    const request = { ...state.history[1].request, url: '/clean' };

    historyStore.updateRequests([{ id: 'b', request }]);

    expect(historyStore.list()[0].request.url).toBe('/');
    expect(historyStore.list()[1].request).toEqual(request);
  });

  it('keeps bodies referenced by history, open tabs and snapshots', async () => {
    state.history = [entry('a', '', 'ref-history')];
    state.openTabs = [{ restResponse: { bodyRef: 'ref-tab' } }];

    await historyStore.collectGarbage(1000);

    expect(responseBodyStore.collectGarbage).toHaveBeenCalledWith(
      new Set(['ref-history', 'ref-tab', 'backup-ref']),
      1000
    );
  });

  it('cleans up bodies shortly after the history is deleted', async () => {
    vi.useFakeTimers();
    try {
      state.history = [entry('a', '', 'ref-history')];
      historyStore.clear();
      expect(historyStore.list()).toEqual([]);

      await vi.advanceTimersByTimeAsync(15_000);

      expect(responseBodyStore.collectGarbage).toHaveBeenCalledWith(
        new Set(['backup-ref']),
        2 * 60 * 1000
      );
    } finally {
      historyStore.stopMaintenance();
      vi.useRealTimers();
    }
  });
});
