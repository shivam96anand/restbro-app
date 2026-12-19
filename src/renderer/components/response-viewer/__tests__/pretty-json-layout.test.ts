import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrettyJsonLayout } from '../pretty-json-layout';
import { formatResponseJson } from '../response-text';

describe('large Pretty JSON layout', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('matches only nonempty containers and leaves braces inside strings and empty containers alone', async () => {
    const text = formatResponseJson(
      JSON.stringify({
        items: [{ s: '{",]}', a: {}, b: [] }, [], [1]],
        extra: {},
      }),
      true
    )!;
    const layout = (await PrettyJsonLayout.prepare(text, () => true))!;
    expect(layout.doc.toString()).toBe(text);
    const folds = text.split('\n').flatMap((_, i) => {
      const range = layout.foldAt(layout.doc.line(i + 1).to);
      return range
        ? [JSON.parse(text.slice(range.from - 1, range.to + 1))]
        : [];
    });
    const parsed = JSON.parse(text);
    expect(folds).toEqual([parsed, parsed.items, parsed.items[0], [1]]);
  });

  it('keeps exact text, line numbers and fold offsets across chunks', async () => {
    const text = '[\n' + '  "🍋",\n'.repeat(50000) + '  {\n    "id": 1\n  }\n]';
    const layout = (await PrettyJsonLayout.prepare(text, () => true))!;
    expect(layout.doc.lines).toBe(50005);
    expect(layout.doc.toString()).toBe(text);
    expect(layout.foldAt(1)).toEqual({ from: 1, to: text.length - 1 });
    const from = layout.doc.line(50002).to;
    expect(layout.foldAt(from)).toEqual({ from, to: text.lastIndexOf('}') });
  });

  it('bounds wrapped rows without changing the copied text or offsets after a very long value', async () => {
    const text = JSON.stringify(
      {
        before: Array(22000).fill(0),
        data: '📦'.repeat(90000),
        more: { end: true },
        after: Array(22000).fill(1),
      },
      null,
      2
    );
    const layout = (await PrettyJsonLayout.prepare(text, () => true))!;
    const wrapped = layout.display(true);
    const plain = layout.display(false);
    expect(plain.doc.toString()).toBe(text);
    expect(wrapped.doc.lines).toBeGreaterThan(plain.doc.lines);
    expect(wrapped.copyRange(0, wrapped.doc.length)).toBe(text);
    const start = text.indexOf('"more"');
    const display = wrapped.toDisplay(start);
    expect(display).toBeGreaterThan(start);
    expect(wrapped.toSource(display)).toBe(start);
    expect(wrapped.copyRange(display, display + 6)).toBe('"more"');
    const end = wrapped.doc.lineAt(display).to;
    expect(layout.foldAt(wrapped.toSource(end))?.to).toBe(
      text.indexOf('}', start)
    );
    expect(
      wrapped.doc.lineAt(wrapped.toDisplay(text.indexOf('📦'))).length
    ).toBeLessThanOrEqual(1025);
  });

  it('abandons preparation after a tab or view change at the next yield', async () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(20);
    expect(await PrettyJsonLayout.prepare('[]', () => false)).toBeNull();
  });
});
