import { describe, it, expect } from 'vitest';
import {
  bodyStats,
  formatResponseJson,
  ResponseTextDocument,
} from '../response-text';

describe('response text', () => {
  it('changes only insignificant whitespace, preserving large IDs, duplicate keys, strings and numeric spelling', () => {
    const text =
      '{"id":90071992547409931234,"id":-0,"s":"a\\\" b","n":1.80e+3,"a":[{},[]]}';
    const pretty = formatResponseJson(text, true)!;
    expect(pretty).toContain('90071992547409931234');
    expect(pretty).toContain('"id": -0');
    expect(pretty).toContain('"n": 1.80e+3');
    expect(formatResponseJson(pretty, false)).toBe(text);
  });

  it('accepts supported prefixes and returns null for invalid JSON', () => {
    expect(formatResponseJson('\uFEFF)]}\',\n{"x": 7}', false)).toBe('{"x":7}');
    expect(formatResponseJson('data([42]);', false)).toBe('[42]');
    expect(formatResponseJson('{"inventory":', true)).toBeNull();
  });

  it('counts UTF-8 bytes and lines without splitting or encoding the body', () => {
    const text = '商品📦\r\n\ud800\n';
    expect(bodyStats(text)).toEqual({
      chars: text.length,
      bytes: new TextEncoder().encode(text).length,
      lines: 3,
    });
    expect(bodyStats('')).toEqual({ chars: 0, bytes: 0, lines: 0 });
  });

  it('locates literal matches across the full document and wraps in both directions', () => {
    const text = 'PRODUCT[1]\r\n'.repeat(300);
    const doc = new ResponseTextDocument(text);
    expect(doc.search('product[1]')).toEqual({
      total: 300,
      index: 0,
      offset: 0,
    });
    expect(doc.match(-1)).toEqual({ total: 300, index: 299, offset: 299 * 11 });
    expect(doc.match(300)).toEqual({ total: 300, index: 0, offset: 0 });
    expect(doc.search('absent').total).toBe(0);
    expect(doc.match(0).offset).toBe(-1);
  });
});
