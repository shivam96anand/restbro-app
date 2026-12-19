import { describe, expect, it } from 'vitest';
import { compareDocuments } from '../compareDocuments';

describe('array identities', () => {
  it.each(['id', '_id', 'uuid', 'guid'])(
    'matches an edited record by %s',
    (name) => {
      const first = { [name]: 42, x: 1 },
        second = { [name]: '42', x: 2 };
      const { rows } = compareDocuments(
        JSON.stringify([first, second]),
        JSON.stringify([
          { ...second, x: 3 },
          { ...first, x: 4 },
        ])
      );
      expect(rows).toMatchObject([
        { path: '/0/x', rightPath: '/1/x', rightValue: 4 },
        { path: '/1/x', rightPath: '/0/x', rightValue: 3 },
      ]);
    }
  );
  it('matches anonymous items by content independent of key order', () => {
    expect(
      compareDocuments('[{"a":1,"b":2},0]', '[0,{"b":2,"a":1}]').rows
    ).toEqual([]);
  });
  it('retains primitive type and multiplicity', () => {
    expect(compareDocuments('[7,7,"7"]', '["7","7",7]').rows).toMatchObject([
      { type: 'changed', leftValue: 7, rightValue: '7' },
    ]);
  });
});
