import { describe, it, expect } from 'vitest';
import { marked } from 'marked';
import { compareDocuments } from '../compareDocuments';
import { displayPath } from '../diffMap';
import { diffRowsToJsonPatch, diffRowsToMarkdown } from '../exportDiff';
import { formatJson } from '../formatJson';
import { checkDuplicateKeys } from '../jsonDocument';

describe('JSON Compare input fidelity', () => {
  it('compares, formats, displays and exports exact unsafe IDs', () => {
    const left = '{"id":9007199254740992}';
    const right = '{"id":9007199254740993}';
    for (const text of [left, right])
      expect(formatJson(formatJson(text), false)).toBe(text);
    const { rows } = compareDocuments(left, right);
    expect(rows).toHaveLength(1);
    expect(rows[0].rightSource).toBe('9007199254740993');
    expect(diffRowsToMarkdown(rows)).toContain('9007199254740993');
    expect(JSON.stringify(diffRowsToJsonPatch(structuredClone(rows)))).toBe(
      '[{"op":"replace","path":"/id","value":9007199254740993}]'
    );
  });
  it('preserves nested precision and exponents beyond double range', () => {
    const source =
      '{"meta":[1.234567890123456789,1e999,1e-999,9007199254740993]}';
    const rows = compareDocuments('{}', source).rows;
    expect(JSON.stringify(diffRowsToJsonPatch(rows))).toContain(
      source.slice(8, -1)
    );
    expect(compareDocuments('1e-999', '0').rows).toHaveLength(1);
    expect(compareDocuments('1e999', '2e999').rows).toHaveLength(1);
    expect(
      compareDocuments('[1.00,-0,0.0100,2e+3]', '[0,10e-3,2000,1]').rows
    ).toEqual([]);
  });
  it('treats equivalent decoded keys as duplicates and preserves ambiguous input', () => {
    const source = '{"n":1, "\\u006e":2}';
    expect(() => checkDuplicateKeys(source)).toThrow(/Duplicate key "n"/);
    expect(() => compareDocuments(source, '{}')).toThrow(
      /Left JSON invalid: Duplicate/
    );
    expect(() => compareDocuments('{}', source)).toThrow(
      /Right JSON invalid: Duplicate/
    );
    expect(formatJson(source)).toBe(source);
    expect(formatJson(source, false)).toBe(source);
    expect(formatJson('prefix {} invalid')).toBe('prefix {} invalid');
    expect(() =>
      checkDuplicateKeys('[{"n":"\\"n\\":3"},{"n":2}]')
    ).not.toThrow();
  });
  it('uses normalization for equality only', () => {
    const { rows } = compareDocuments(
      '{"name":"Attn  Shivam","ok":"hello   World"}',
      '{"name":"Hello  WORLD","ok":"HELLO world "}',
      { caseInsensitive: true, ignoreStringWhitespace: true }
    );
    expect(rows).toEqual([
      {
        path: '/name',
        leftValue: 'Attn  Shivam',
        rightValue: 'Hello  WORLD',
        type: 'changed',
      },
    ]);
    expect(diffRowsToJsonPatch(rows)[0].value).toBe('Hello  WORLD');
  });
  it('keeps reserved-looking names, escaped pointers and inherited property names', () => {
    const { rows } = compareDocuments(
      '{"_t":"a","~/":2,"toString":0}',
      '{"_t":"b","~/":3,"__proto__":5}'
    );
    expect(rows.map((r) => [r.type, r.path])).toEqual([
      ['changed', '/_t'],
      ['changed', '/~0~1'],
      ['removed', '/toString'],
      ['added', '/__proto__'],
    ]);
  });
  it('distinguishes a root replacement from the empty key and highlights the original tokens', () => {
    const root = compareDocuments(' \r\n 42 ', ' 43');
    expect(displayPath(root.rows[0])).toBe('(root)');
    expect(diffRowsToJsonPatch(root.rows)[0].path).toBe('');
    expect(root.leftDecorations[0]).toMatchObject({
      path: '',
      startLine: 2,
      startColumn: 2,
      endColumn: 4,
    });
    expect(root.rightDecorations[0]).toMatchObject({
      path: '',
      startLine: 1,
      startColumn: 2,
      endColumn: 4,
    });
    expect(displayPath(compareDocuments('{"":1}', '{"":2}').rows[0])).toBe('/');
  });
});

describe('array edits', () => {
  it('deletes descending and preserves common suffixes', () => {
    const options = { ignoreArrayOrder: false };
    expect(
      diffRowsToJsonPatch(compareDocuments('[1,2]', '[]', options).rows)
    ).toEqual([
      { op: 'remove', path: '/1' },
      { op: 'remove', path: '/0' },
    ]);
    expect(
      diffRowsToJsonPatch(
        compareDocuments('{"a":[1,3]}', '{"a":[1,2,3]}', options).rows
      )
    ).toEqual([{ op: 'add', path: '/a/1', value: 2 }]);
    expect(
      diffRowsToJsonPatch(compareDocuments('[1,2]', '[2,1]', options).rows)
    ).toEqual([
      { op: 'replace', path: '/0', value: 2 },
      { op: 'replace', path: '/1', value: 1 },
    ]);
  });
  it('matches moved records with separate highlight and export paths', () => {
    const { rows, leftDecorations, rightDecorations } = compareDocuments(
      '[{"id":1,"n":"A"},{"id":2,"n":"B"}]',
      '[{"id":2,"n":"C"},{"id":1,"n":"A"}]'
    );
    expect(rows).toEqual([
      {
        path: '/1/n',
        rightPath: '/0/n',
        type: 'changed',
        leftValue: 'B',
        rightValue: 'C',
      },
    ]);
    expect(leftDecorations[0].path).toBe('/1/n');
    expect(rightDecorations[0].path).toBe('/0/n');
    expect(displayPath(rows[0])).toBe('/1/n → /0/n');
    expect(diffRowsToJsonPatch(rows)).toEqual([
      { op: 'replace', path: '/1/n', value: 'C' },
    ]);
  });
  it('keeps IDs distinct even if JavaScript rounds them to the same number', () => {
    const a = '{"id":9007199254740992,"n":"A"}',
      b = '{"id":9007199254740993,"n":"B"}';
    const { rows } = compareDocuments(
      '[' + a + ',' + b + ']',
      '[' + b.replace('B', 'C') + ',' + a.replace('A', 'D') + ']'
    );
    expect(diffRowsToJsonPatch(rows)).toEqual([
      { op: 'replace', path: '/0/n', value: 'D' },
      { op: 'replace', path: '/1/n', value: 'C' },
    ]);
  });
  it('updates nested records before deleting earlier slots', () => {
    const { rows } = compareDocuments(
      '[{"id":1},{"id":2,"tags":["a","b","a"]}]',
      '[{"id":2,"tags":["b","c","a"]}]'
    );
    expect(diffRowsToJsonPatch(rows)).toEqual([
      { op: 'replace', path: '/1/tags/2', value: 'c' },
      { op: 'remove', path: '/0' },
    ]);
    expect(rows[0].rightPath).toBe('/0/tags/1');
  });
  it('ignores object key order and excluded fields without IDs', () => {
    const opts = { ignorePaths: ['/users/*/createdAt', '/audit/**'] };
    expect(
      compareDocuments(
        '{"users":[{"name":"A","createdAt":1,"n":2},{"name":"B"}]}',
        '{"users":[{"name":"B"},{"n":2,"name":"A","createdAt":5}],"audit":{"ok":true}}',
        opts
      ).rows
    ).toEqual([]);
    expect(
      compareDocuments(
        '{"users":[{"name":"A","createdAt":1}]}',
        '{"users":[{"name":"B","createdAt":2}]}',
        opts
      ).rows.map((r) => r.path)
    ).toEqual(['/users/0/name']);
  });
});

it('keeps Markdown labels, paths and values in four columns with pipes, ticks and newlines', () => {
  const name = 'a|b\x60\x60\nz';
  const { rows } = compareDocuments(
    JSON.stringify({ [name]: 'A|x\x60' }),
    JSON.stringify({ [name]: 'B' })
  );
  const md = diffRowsToMarkdown(rows, {
    leftLabel: 'file|1',
    rightLabel: '\x60file\n2',
  });
  const html = marked.parse(md, { async: false }) as string;
  expect(html.match(/<th>/g)).toHaveLength(4);
  expect(html.match(/<td>/g)).toHaveLength(4);
  expect(html).toContain('file|1');
  expect(html).toContain('A|x\x60');
  expect(html).toContain('&quot;B&quot;');
});
