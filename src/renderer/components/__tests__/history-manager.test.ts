/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { HistoryManager } from '../history-manager';
import { ApiRequest, ApiResponse } from '../../../shared/types';

function makeRequest(overrides: Partial<ApiRequest> = {}): ApiRequest {
  return {
    id: 'req-1',
    name: 'Test',
    method: 'GET',
    url: 'https://example.com',
    headers: {},
    ...overrides,
  } as ApiRequest;
}

function makeResponse(overrides: Partial<ApiResponse> = {}): ApiResponse {
  return {
    status: 200,
    statusText: 'OK',
    headers: {},
    body: '{}',
    time: 42,
    size: 2,
    timestamp: Date.now(),
    ...overrides,
  };
}

describe('HistoryManager', () => {
  let hm: HistoryManager;
  let dispatched: CustomEvent[];

  beforeEach(() => {
    vi.restoreAllMocks();
    dispatched = [];
    vi.spyOn(document, 'dispatchEvent').mockImplementation((e) => {
      dispatched.push(e as CustomEvent);
      return true;
    });
    vi.spyOn(document, 'addEventListener').mockImplementation(() => {});
    hm = new HistoryManager();
  });

  describe('addToHistory', () => {
    it('adds item at the beginning of history', () => {
      hm.addToHistory(makeRequest(), makeResponse());
      expect(hm.getHistory()).toHaveLength(1);
    });

    it('most recent item is first', () => {
      hm.addToHistory(makeRequest({ id: 'a' }), makeResponse());
      hm.addToHistory(makeRequest({ id: 'b' }), makeResponse());
      expect(hm.getHistory()[0].request.id).toBe('b');
    });

    it('dispatches history-changed event', () => {
      hm.addToHistory(makeRequest(), makeResponse());
      const evt = dispatched.find((e) => e.type === 'history-changed');
      expect(evt).toBeDefined();
      expect(evt!.detail.history).toHaveLength(1);
    });

    it('limits history to 100 items', () => {
      for (let i = 0; i < 105; i++) {
        hm.addToHistory(makeRequest({ id: `r-${i}` }), makeResponse());
      }
      expect(hm.getHistory()).toHaveLength(100);
    });

    it('oldest items are dropped when exceeding limit', () => {
      for (let i = 0; i < 105; i++) {
        hm.addToHistory(makeRequest({ id: `r-${i}` }), makeResponse());
      }
      const history = hm.getHistory();
      // Most recent (r-104) should be first, oldest kept should be r-5
      expect(history[0].request.id).toBe('r-104');
      expect(history[99].request.id).toBe('r-5');
    });
  });

  describe('getHistory / setHistory / clearHistory', () => {
    it('getHistory returns empty array initially', () => {
      expect(hm.getHistory()).toEqual([]);
    });

    it('setHistory replaces entire history', () => {
      hm.addToHistory(makeRequest(), makeResponse());
      hm.setHistory([]);
      expect(hm.getHistory()).toEqual([]);
    });

    it('clearHistory empties history and dispatches event', () => {
      hm.addToHistory(makeRequest(), makeResponse());
      dispatched = [];
      hm.clearHistory();
      expect(hm.getHistory()).toEqual([]);
      const evt = dispatched.find((e) => e.type === 'history-changed');
      expect(evt).toBeDefined();
    });
  });

  describe('getLastResponseForRequest', () => {
    it('returns null when no matching request', () => {
      expect(hm.getLastResponseForRequest('nonexistent')).toBeNull();
    });

    it('returns the most recent matching history item', () => {
      const req = makeRequest({ id: 'target' });
      const res = makeResponse({ status: 201 });
      hm.addToHistory(req, res);
      hm.addToHistory(makeRequest({ id: 'other' }), makeResponse());

      const result = hm.getLastResponseForRequest('target');
      expect(result).not.toBeNull();
      expect(result!.request.id).toBe('target');
    });
  });

  describe('cleared responses', () => {
    it('stops auto-restoring a response the user cleared', () => {
      hm.addToHistory(makeRequest({ id: 'target' }), makeResponse());
      expect(hm.getLastResponseForRequest('target')).not.toBeNull();

      hm.markResponsesCleared('target');

      expect(hm.getLastResponseForRequest('target')).toBeNull();
    });

    it('keeps the cleared response listed in history for the dropdown', () => {
      hm.addToHistory(makeRequest({ id: 'target' }), makeResponse());
      hm.markResponsesCleared('target');

      expect(hm.getHistory()).toHaveLength(1);
      expect(hm.getHistory()[0].request.id).toBe('target');
    });

    it('does not affect other requests', () => {
      hm.addToHistory(makeRequest({ id: 'target' }), makeResponse());
      hm.addToHistory(makeRequest({ id: 'other' }), makeResponse());

      hm.markResponsesCleared('target');

      expect(hm.getLastResponseForRequest('other')).not.toBeNull();
    });

    it('a new response supersedes an earlier clear', () => {
      hm.addToHistory(makeRequest({ id: 'target' }), makeResponse());
      hm.markResponsesCleared('target');

      hm.addToHistory(
        makeRequest({ id: 'target' }),
        makeResponse({ status: 201 })
      );

      const restored = hm.getLastResponseForRequest('target');
      expect(restored).not.toBeNull();
      expect(restored!.response.status).toBe(201);
      expect(hm.getClearedResponses()['target']).toBeUndefined();
    });

    it('survives a save/load round-trip', () => {
      hm.addToHistory(makeRequest({ id: 'target' }), makeResponse());
      hm.markResponsesCleared('target');

      const persistedHistory = hm.getHistory();
      const persistedCleared = hm.getClearedResponses();

      const reloaded = new HistoryManager();
      reloaded.setHistory(persistedHistory);
      reloaded.setClearedResponses(persistedCleared);

      expect(reloaded.getLastResponseForRequest('target')).toBeNull();
    });

    it('persists the marker via history-changed', () => {
      hm.addToHistory(makeRequest({ id: 'target' }), makeResponse());
      dispatched = [];
      hm.markResponsesCleared('target');
      expect(dispatched.some((e) => e.type === 'history-changed')).toBe(true);
    });

    it('prunes markers for requests with no history left', () => {
      const reloaded = new HistoryManager();
      reloaded.setHistory([]);
      reloaded.setClearedResponses({ 'long-gone': Date.now() });
      expect(reloaded.getClearedResponses()).toEqual({});
    });

    it('clearHistory resets the markers too', () => {
      hm.addToHistory(makeRequest({ id: 'target' }), makeResponse());
      hm.markResponsesCleared('target');
      hm.clearHistory();
      expect(hm.getClearedResponses()).toEqual({});
    });

    it('tolerates a missing marker map', () => {
      hm.addToHistory(makeRequest({ id: 'target' }), makeResponse());
      hm.setClearedResponses(undefined);
      expect(hm.getLastResponseForRequest('target')).not.toBeNull();
    });
  });

  describe('addToHistory — dedup and edge cases', () => {
    it('clones request to avoid reference issues', () => {
      const req = makeRequest({ id: 'ref-test' });
      const res = makeResponse();
      hm.addToHistory(req, res);

      // Mutating the original should not affect history
      req.url = 'https://mutated.com';
      expect(hm.getHistory()[0].request.url).toBe('https://example.com');
    });

    it('generates unique IDs for history items', () => {
      hm.addToHistory(makeRequest({ id: 'a' }), makeResponse());
      hm.addToHistory(makeRequest({ id: 'b' }), makeResponse());
      const ids = hm.getHistory().map((h) => h.id);
      expect(new Set(ids).size).toBe(2);
    });

    it('keeps the full body of the response it just captured', () => {
      const bigBody = 'x'.repeat(6_000_000);
      hm.addToHistory(makeRequest(), makeResponse({ body: bigBody }));
      expect(hm.getHistory()[0].response.body).toHaveLength(bigBody.length);
    });

    it('keeps older bodies when history exceeds the former memory budget', () => {
      const chunk = 'x'.repeat(10_000_001);
      hm.addToHistory(makeRequest({ id: 'a' }), makeResponse({ body: chunk }));
      hm.addToHistory(makeRequest({ id: 'b' }), makeResponse({ body: chunk }));

      const history = hm.getHistory();
      expect(history[0].response.body).toHaveLength(chunk.length);
      expect(history[1].response.body).toBe(chunk);
    });
  });

  describe('initialize', () => {
    it('does not duplicate an old response on close or lose a distinct response with the same status', () => {
      hm.initialize();
      const onClose = vi
        .mocked(document.addEventListener)
        .mock.calls.find(
          ([type]) => type === 'tab-closed-with-response'
        )![1] as EventListener;
      const request = makeRequest();
      const response = makeResponse({ timestamp: 10 });
      hm.setHistory([
        { id: 'saved', request, response, timestamp: new Date(10) },
      ]);
      const close = (capture: ApiResponse): void =>
        onClose(
          new CustomEvent('tab-closed-with-response', {
            detail: { request, response: capture },
          })
        );
      close({ ...response });
      expect(hm.getHistory()).toHaveLength(1);
      expect(dispatched).toHaveLength(0);
      close(makeResponse({ timestamp: 20 }));
      close(makeResponse({ timestamp: 30 }));
      expect(hm.getHistory()).toHaveLength(3);
    });

    it('sets up event listeners', () => {
      hm.initialize();
      expect(document.addEventListener).toHaveBeenCalledWith(
        'response-received',
        expect.any(Function)
      );
      expect(document.addEventListener).toHaveBeenCalledWith(
        'tab-closed-with-response',
        expect.any(Function)
      );
    });
  });
});
