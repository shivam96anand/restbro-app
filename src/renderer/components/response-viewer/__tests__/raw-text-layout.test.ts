import { expect, it } from 'vitest';
import { RawTextLayout, rawTextLayout } from '../raw-text-layout';
import {
  COLOR_BLOCK_SIZE,
  colorJsonSlice,
  jsonQuoteIndex,
} from '../raw-json-colors';

it('maps a wrapped selection across artificial rows to its exact original text', () => {
  const prefix = '商品\r\n';
  const line = 'x'.repeat(1023) + '📦' + 'tail'.repeat(3000);
  const text = prefix + line + '\rsecond line';
  const layout = new RawTextLayout(text, true);
  expect(layout.doc.lines).toBeGreaterThan(3);
  const start = layout.source.indexOf('📦');
  const end = layout.source.indexOf('second') + 6;
  const a = layout.toDisplay(start),
    b = layout.toDisplay(end, true);
  expect(layout.copyRange(a, b)).toBe(
    text.slice(text.indexOf('📦'), text.indexOf('second') + 6)
  );
  expect(layout.copyRange(0, layout.doc.length)).toBe(text);
  expect(layout.toSource(a)).toBe(start);
  expect(layout.toSource(b)).toBe(end);
  expect(layout.doc.line(2).text.endsWith('📦')).toBe(true);
  expect(new RawTextLayout(text, false).doc.lines).toBe(3);
});

it('rescans only the current block to color a property after a long escaped string', () => {
  const body =
    '{"a":"' +
    ' '.repeat(COLOR_BLOCK_SIZE - 7) +
    '\\' +
    '\" followed by [brackets]","next":1}';
  expect(body[COLOR_BLOCK_SIZE - 1]).toBe('\\');
  const index = jsonQuoteIndex(body);
  const visible = body.slice(COLOR_BLOCK_SIZE);
  const keys: string[] = [];
  const delimiters: string[] = [];
  colorJsonSlice(visible, index[1], (a, b, key) => {
    (key ? keys : delimiters).push(visible.slice(a, b));
  });
  expect(keys).toEqual(['"next"']);
  expect(delimiters).toEqual([',', '}']);
});

it('reuses the layout of a recently shown large response', () => {
  const big = '{"a":1}\n'.repeat(20_000);
  const first = rawTextLayout(big, true);

  expect(rawTextLayout(big, true)).toBe(first);
  expect(rawTextLayout(big, false)).not.toBe(first);
  // Small bodies are cheap to lay out and are not retained.
  expect(rawTextLayout('{}', true)).not.toBe(rawTextLayout('{}', true));

  // The cache is bounded: older entries make way for new responses.
  for (let i = 0; i < 4; i++) rawTextLayout(big + i, true);
  expect(rawTextLayout(big, true)).not.toBe(first);
});
