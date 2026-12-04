import { expect, it, vi } from 'vitest';
import {
  PrettyResponseCache,
  type PrettyResponseView,
} from '../pretty-response-cache';

function view(tabId: string, raw = '123'): PrettyResponseView {
  return {
    tabId,
    raw,
    formatted: raw,
    timestamp: 1,
    editor: { dispose: vi.fn() },
    client: { dispose: vi.fn() },
  } as unknown as PrettyResponseView;
}

it('evicts the least recently suspended editor, releases its worker, and removes closed tabs', () => {
  const cache = new PrettyResponseCache(2, 20);
  const a = view('a'),
    b = view('b'),
    c = view('c');
  cache.store('a', a);
  cache.store('b', b);
  const restored = cache.take('a', 1, '123')!;
  cache.store('a', restored);
  cache.store('c', c);
  expect(b.editor.dispose).toHaveBeenCalledOnce();
  expect(b.client.dispose).toHaveBeenCalledOnce();
  cache.keepTabs(new Set(['a']));
  expect(c.client.dispose).toHaveBeenCalledOnce();
  expect(cache.take('a', 1, '123')).toBe(a);
  expect(a.editor.dispose).not.toHaveBeenCalled();
});

it('enforces the combined text budget and rejects a mismatched body or timestamp', () => {
  const cache = new PrettyResponseCache(3, 8);
  const a = view('a'),
    b = view('b');
  cache.store('a', a);
  cache.store('b', b);
  expect(a.editor.dispose).toHaveBeenCalledOnce();
  expect(cache.take('b', 2, '123')).toBeUndefined();
  expect(b.client.dispose).toHaveBeenCalledOnce();
  const changed = view('c');
  cache.store('c', changed);
  expect(cache.take('c', 1, '124')).toBeUndefined();
  const oversized = view('big', '12345');
  cache.store('big', oversized);
  expect(oversized.editor.dispose).toHaveBeenCalledOnce();
});
