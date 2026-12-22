import { describe, expect, it } from 'vitest';
import { serializeCore } from '../store-segments';

const item = (
  id: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> => ({
  id,
  name: `Request ${id}`,
  type: 'request',
  request: { id: `r-${id}`, method: 'GET', url: '/x?a="1"\n', headers: {} },
  createdAt: new Date(0),
  ...extra,
});

describe('serializeCore', () => {
  it('writes exactly what JSON.stringify(state, null, 2) writes', () => {
    const states = [
      { collections: [item('a'), item('b')], openTabs: [], theme: { n: 1 } },
      { collections: [item('a')] },
      { collections: [], navOrder: ['api'] },
      { navOrder: ['api'] },
    ];
    for (const state of states) {
      expect(serializeCore(state)).toBe(JSON.stringify(state, null, 2));
    }
  });

  it('serializes an unchanged collection item only once', () => {
    let serialized = 0;
    const counted = (id: string): Record<string, unknown> => ({
      ...item(id),
      toJSON(): { id: string } {
        serialized += 1;
        return { id };
      },
    });
    const kept = counted('kept');
    serializeCore({ collections: [kept, counted('old')] });
    expect(serialized).toBe(2);

    // A tab switch or a single edit rewrites the file with mostly the same items.
    const output = serializeCore({ collections: [kept, counted('new')] });
    expect(serialized).toBe(3);
    expect(JSON.parse(output).collections).toEqual([
      { id: 'kept' },
      { id: 'new' },
    ]);
  });
});
