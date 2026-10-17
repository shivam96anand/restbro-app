import { describe, expect, it } from 'vitest';
import {
  sanitizeResponseForPersistence,
  sanitizeTabsForPersistence,
  sanitizeHistoryForPersistence,
} from '../response-persistence';
import { ApiResponse, HistoryItem, RequestTab } from '../../../shared/types';

function makeResponse(bodySize: number): ApiResponse {
  return {
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    body: 'x'.repeat(bodySize),
    time: 100,
    size: bodySize,
  };
}

function makeTab(overrides: Partial<RequestTab> = {}): RequestTab {
  return {
    id: 'tab-1',
    name: 'Test Tab',
    request: {
      id: 'req-1',
      name: 'Test',
      method: 'GET',
      url: 'https://api.example.com',
    },
    ...overrides,
  } as RequestTab;
}

function makeHistoryItem(overrides: Partial<HistoryItem> = {}): HistoryItem {
  return {
    id: 'hist-1',
    name: 'Test',
    method: 'GET',
    url: 'https://api.example.com',
    timestamp: Date.now(),
    response: makeResponse(100),
    ...overrides,
  } as HistoryItem;
}

describe('response-persistence.ts', () => {
  describe('sanitizeResponseForPersistence', () => {
    it('returns undefined for undefined input', () => {
      expect(sanitizeResponseForPersistence(undefined)).toBeUndefined();
    });

    it('preserves body under 5MB', () => {
      const response = makeResponse(1000);
      const result = sanitizeResponseForPersistence(response);
      expect(result!.body).toBe(response.body);
      expect(result!.body.length).toBe(1000);
      expect(result!.truncated).toBeUndefined();
    });

    it('preserves complete bodies exceeding 5 million characters', () => {
      const response = makeResponse(6_000_000);
      const result = sanitizeResponseForPersistence(response);
      expect(result!.body).toBe(response.body);
      expect(result!.truncated).toBeUndefined();
      expect(result!.truncatedSize).toBeUndefined();
    });

    it('handles empty body', () => {
      const response = { ...makeResponse(0), body: '' };
      const result = sanitizeResponseForPersistence(response);
      expect(result!.body).toBe('');
    });

    it('preserves other response fields', () => {
      const response = makeResponse(100);
      const result = sanitizeResponseForPersistence(response);
      expect(result!.status).toBe(200);
      expect(result!.statusText).toBe('OK');
      expect(result!.headers).toEqual({ 'content-type': 'application/json' });
      expect(result!.time).toBe(100);
    });
  });

  describe('sanitizeTabsForPersistence', () => {
    it('preserves large response bodies in tabs', () => {
      const tabs = [
        makeTab({ response: makeResponse(6_000_000) }),
        makeTab({ response: makeResponse(100) }),
      ];
      const result = sanitizeTabsForPersistence(tabs);
      expect(result[0].response!.body).toBe(tabs[0].response!.body);
      expect(result[0].response!.truncated).toBeUndefined();
      expect(result[1].response!.body.length).toBe(100);
    });

    it('handles tabs without responses', () => {
      const tabs = [makeTab({ response: undefined })];
      const result = sanitizeTabsForPersistence(tabs);
      expect(result[0].response).toBeUndefined();
    });

    it('preserves large per-mode stashed REST/SOAP response bodies', () => {
      const tabs = [
        makeTab({
          restResponse: makeResponse(6_000_000),
          soapResponse: makeResponse(7_000_000),
        }),
      ];
      const result = sanitizeTabsForPersistence(tabs);
      expect(result[0].restResponse!.body).toBe(tabs[0].restResponse!.body);
      expect(result[0].soapResponse!.body).toBe(tabs[0].soapResponse!.body);
    });

    it('returns empty array for empty input', () => {
      expect(sanitizeTabsForPersistence([])).toEqual([]);
    });
  });

  describe('sanitizeHistoryForPersistence', () => {
    it('preserves response body for typical sized history items', () => {
      const history = [makeHistoryItem({ response: makeResponse(5000) })];
      const result = sanitizeHistoryForPersistence(history);
      expect(result[0].response.body.length).toBe(5000);
    });

    it('preserves a response body larger than the former per-item cap', () => {
      const history = [
        makeHistoryItem({
          response: makeResponse(5_000_001),
        }),
      ];
      const result = sanitizeHistoryForPersistence(history);
      expect(result[0].response.body).toBe(history[0].response.body);
    });

    it('retains the newest 100 complete responses regardless of total size', () => {
      const history = Array.from({ length: 101 }, (_, i) =>
        makeHistoryItem({ id: `hist-${i}`, response: makeResponse(300_000) })
      );

      const result = sanitizeHistoryForPersistence(history);

      expect(result).toHaveLength(100);
      expect(result[0].id).toBe('hist-0');
      expect(result[99].id).toBe('hist-99');
      result.forEach((item, i) => {
        expect(item.response.body).toBe(history[i].response.body);
      });
      expect(history).toHaveLength(101);
      expect(history[100].response.body).toHaveLength(300_000);
    });

    it('preserves other response fields in history', () => {
      const history = [makeHistoryItem()];
      const result = sanitizeHistoryForPersistence(history);
      expect(result[0].response.status).toBe(200);
      expect(result[0].response.statusText).toBe('OK');
    });

    it('returns empty array for empty input', () => {
      expect(sanitizeHistoryForPersistence([])).toEqual([]);
    });
  });
});
