import { describe, expect, it } from 'vitest';
import { compareDocuments } from '../compareDocuments';
import { diffRowsToJsonPatch } from '../exportDiff';

describe('JSON Compare replacement rows', () => {
  it('emits a single change for an array element replacement', () => {
    expect(
      compareDocuments('{"tags":["a","b"]}', '{"tags":["a","c"]}').rows
    ).toEqual([
      { path: '/tags/1', type: 'changed', leftValue: 'b', rightValue: 'c' },
    ]);
  });
  it('retains a lone addition', () => {
    expect(compareDocuments('{}', '{"extra":true}').rows).toEqual([
      { path: '/extra', type: 'added', rightValue: true },
    ]);
  });
  it('retains a lone removal', () => {
    expect(
      compareDocuments('{"nested":{"y":2}}', '{"nested":{}}').rows
    ).toEqual([{ path: '/nested/y', type: 'removed', leftValue: 2 }]);
  });
  it('does not merge edits at different object paths', () => {
    expect(compareDocuments('{"b":2}', '{"a":1}').rows).toEqual([
      { path: '/b', type: 'removed', leftValue: 2 },
      { path: '/a', type: 'added', rightValue: 1 },
    ]);
  });
  it('keeps both values of a changed row', () => {
    expect(compareDocuments('{"version":1}', '{"version":2}').rows).toEqual([
      { path: '/version', type: 'changed', leftValue: 1, rightValue: 2 },
    ]);
  });
  it('changes the unmatched copy of a repeated item', () => {
    expect(compareDocuments('["b","b"]', '["c","b"]').rows).toEqual([
      {
        path: '/1',
        rightPath: '/0',
        type: 'changed',
        leftValue: 'b',
        rightValue: 'c',
      },
    ]);
  });
  it('reports genuine insertions and deletions separately', () => {
    const { rows } = compareDocuments(
      '{"first":[1],"second":[]}',
      '{"first":[],"second":[2]}'
    );
    expect(rows).toEqual([
      { path: '/first/0', type: 'removed', leftValue: 1 },
      { path: '/second/0', type: 'added', rightValue: 2 },
    ]);
  });
  it.each([true, false])(
    'keeps valid insertion positions after an ignored index (ignore order %s)',
    (ignoreArrayOrder) => {
      const { rows } = compareDocuments('[]', '[1,2]', {
        ignoreArrayOrder,
        ignorePaths: ['/0'],
      });
      expect(diffRowsToJsonPatch(rows)).toEqual([
        { op: 'add', path: '/0', value: 2 },
      ]);
      expect(rows[0].rightPath).toBe('/1');
    }
  );
});
