import { compareDocuments } from '../compareDocuments';
import { describe, it, expect } from 'vitest';
import {
  toJsonPointer,
  findTextRangeForPath,
  computeDecorations,
} from '../../utils/diffMap';

describe('toJsonPointer', () => {
  it('returns empty string for empty path', () => {
    expect(toJsonPointer([])).toBe('');
  });

  it('builds single-segment pointer', () => {
    expect(toJsonPointer(['name'])).toBe('/name');
  });

  it('builds multi-segment pointer', () => {
    expect(toJsonPointer(['a', 'b', 'c'])).toBe('/a/b/c');
  });

  it('escapes ~ as ~0', () => {
    expect(toJsonPointer(['a~b'])).toBe('/a~0b');
  });

  it('escapes / as ~1', () => {
    expect(toJsonPointer(['a/b'])).toBe('/a~1b');
  });

  it('applies escaping in correct order (~ before /)', () => {
    expect(toJsonPointer(['a~/b'])).toBe('/a~0~1b');
  });
});

describe('diff rows from original documents', () => {
  const compare = (
    a: unknown,
    b: unknown
  ): ReturnType<typeof compareDocuments>['rows'] =>
    compareDocuments(JSON.stringify(a), JSON.stringify(b)).rows;

  it('returns empty rows for identical inputs', () => {
    expect(compare(null, null)).toEqual([]);
  });
  it('returns empty rows for empty documents', () => {
    expect(compare({}, {})).toEqual([]);
  });
  it('detects added values', () => {
    expect(compare({}, { name: 'John' })).toEqual([
      { path: '/name', type: 'added', rightValue: 'John' },
    ]);
  });
  it('detects removed values', () => {
    expect(compare({ age: 25 }, {})).toEqual([
      { path: '/age', type: 'removed', leftValue: 25 },
    ]);
  });
  it('compares a replacement of the entire document as one change at the root', () => {
    expect(compare(null, { pending: true })).toEqual([
      {
        path: '',
        type: 'changed',
        leftValue: null,
        rightValue: { pending: true },
      },
    ]);
    expect(compare(false, 0)).toEqual([
      { path: '', type: 'changed', leftValue: false, rightValue: 0 },
    ]);
  });
  it('detects changed values', () => {
    expect(compare({ status: 'active' }, { status: 'inactive' })).toEqual([
      {
        path: '/status',
        type: 'changed',
        leftValue: 'active',
        rightValue: 'inactive',
      },
    ]);
  });
  it('handles nested object edits', () => {
    expect(
      compare({ user: { name: 'Alice' } }, { user: { name: 'Bob' } })
    ).toMatchObject([{ path: '/user/name', type: 'changed' }]);
  });
  it('keeps full text values for long strings', () => {
    const before = 'old'.repeat(1000),
      after = 'new'.repeat(1000);
    expect(compare({ description: before }, { description: after })).toEqual([
      {
        path: '/description',
        type: 'changed',
        leftValue: before,
        rightValue: after,
      },
    ]);
  });
  it('skips pure moves by default', () => {
    expect(compare([1, 2, 3], [2, 3, 1])).toEqual([]);
  });
  it('maps array changes and insertions to distinct paths', () => {
    expect(compare(['old'], ['changed', 'new'])).toMatchObject([
      { type: 'changed', path: '/0' },
      { type: 'added', path: '/1' },
    ]);
  });
  it('handles literal marker keys as data', () => {
    expect(compare({ _t: 'a' }, { _t: 'a' })).toEqual([]);
    expect(compare({ _t: 'a' }, {})).toEqual([
      { path: '/_t', type: 'removed', leftValue: 'a' },
    ]);
  });
  it('preserves the full path to an inserted key', () => {
    expect(compare({ root: {} }, { root: { x: 1 } })[0].path).toBe('/root/x');
  });
});

describe('findTextRangeForPath', () => {
  const json = `{
  "name": "Alice",
  "age": 30
}`;

  it('returns full document range for root path', () => {
    const range = findTextRangeForPath(json, '');
    expect(range).not.toBeNull();
    expect(range!.startLine).toBe(1);
    expect(range!.endLine).toBe(4);
  });

  it('finds range for top-level key', () => {
    const range = findTextRangeForPath(json, '/name');
    expect(range).not.toBeNull();
    expect(range!.startLine).toBe(2);
  });

  it('returns null for non-matching path', () => {
    const range = findTextRangeForPath(json, '/nonexistent');
    expect(range).toBeNull();
  });

  it('works with nested objects', () => {
    const nested = '{"a":{"b":"c"}}';
    const range = findTextRangeForPath(nested, '/a/b');
    expect(range).not.toBeNull();
  });

  it('works with arrays', () => {
    const arr = '{"items":["x","y","z"]}';
    const range = findTextRangeForPath(arr, '/items/1');
    expect(range).not.toBeNull();
  });

  it('returns empty for invalid JSON', () => {
    const range = findTextRangeForPath('not json', '/foo');
    expect(range).toBeNull();
  });
});

describe('computeDecorations', () => {
  it('returns empty decorations for no rows', () => {
    const { leftDecorations, rightDecorations } = computeDecorations(
      [],
      '{}',
      '{}'
    );
    expect(leftDecorations).toEqual([]);
    expect(rightDecorations).toEqual([]);
  });

  it('creates left decoration for removed row', () => {
    const leftJson = '{"name":"Alice"}';
    const rightJson = '{}';
    const rows = [
      { path: '/name', type: 'removed' as const, leftValue: 'Alice' },
    ];

    const { leftDecorations, rightDecorations } = computeDecorations(
      rows,
      leftJson,
      rightJson
    );
    expect(leftDecorations).toHaveLength(1);
    expect(leftDecorations[0].type).toBe('removed');
    expect(rightDecorations).toHaveLength(0);
  });

  it('creates right decoration for added row', () => {
    const leftJson = '{}';
    const rightJson = '{"name":"Bob"}';
    const rows = [{ path: '/name', type: 'added' as const, rightValue: 'Bob' }];

    const { leftDecorations, rightDecorations } = computeDecorations(
      rows,
      leftJson,
      rightJson
    );
    expect(rightDecorations).toHaveLength(1);
    expect(rightDecorations[0].type).toBe('added');
    expect(leftDecorations).toHaveLength(0);
  });

  it('creates both decorations for changed row', () => {
    const leftJson = '{"x":1}';
    const rightJson = '{"x":2}';
    const rows = [
      {
        path: '/x',
        type: 'changed' as const,
        leftValue: 1,
        rightValue: 2,
      },
    ];

    const { leftDecorations, rightDecorations } = computeDecorations(
      rows,
      leftJson,
      rightJson
    );
    expect(leftDecorations).toHaveLength(1);
    expect(rightDecorations).toHaveLength(1);
    expect(leftDecorations[0].type).toBe('changed');
    expect(rightDecorations[0].type).toBe('changed');
  });

  it('skips rows whose paths are not found in JSON', () => {
    const leftJson = '{}';
    const rightJson = '{}';
    const rows = [{ path: '/missing', type: 'changed' as const }];

    const { leftDecorations, rightDecorations } = computeDecorations(
      rows,
      leftJson,
      rightJson
    );
    expect(leftDecorations).toHaveLength(0);
    expect(rightDecorations).toHaveLength(0);
  });

  it('handles multiple rows efficiently', () => {
    const leftJson = '{"a":1,"b":2,"c":3}';
    const rightJson = '{"a":10,"b":20,"d":4}';
    const rows = [
      { path: '/a', type: 'changed' as const, leftValue: 1, rightValue: 10 },
      { path: '/b', type: 'changed' as const, leftValue: 2, rightValue: 20 },
      { path: '/c', type: 'removed' as const, leftValue: 3 },
      { path: '/d', type: 'added' as const, rightValue: 4 },
    ];

    const { leftDecorations, rightDecorations } = computeDecorations(
      rows,
      leftJson,
      rightJson
    );
    // left: /a (changed), /b (changed), /c (removed) = 3
    expect(leftDecorations).toHaveLength(3);
    // right: /a (changed), /b (changed), /d (added) = 3
    expect(rightDecorations).toHaveLength(3);
  });
});
