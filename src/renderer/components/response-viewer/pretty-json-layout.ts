import { Text } from '@codemirror/state';
import { TextLayout, wrapLongLines } from './raw-text-layout';

/** Pretty JSON puts each nonempty opening delimiter at the end of a line.
 * Index just those offsets and their closing delimiters, in source order.
 * Strings always end in a quote, so escaped braces need no special handling. */
export class PrettyJsonLayout {
  private constructor(
    private readonly source: string,
    readonly doc: Text,
    private readonly wrapped: Text,
    private readonly breaks: number[],
    private readonly spans: number[]
  ) {}

  display(wrap: boolean): TextLayout {
    return new TextLayout(
      this.source,
      wrap ? this.wrapped : this.doc,
      this.breaks.length > 0,
      wrap ? this.breaks : []
    );
  }

  static async prepare(
    text: string,
    current: () => boolean
  ): Promise<PrettyJsonLayout | null> {
    const spans: number[] = [],
      stack: number[] = [],
      breaks: number[] = [];
    let doc = Text.empty;
    let wrapped: Text | undefined;
    let deadline = performance.now() + 5;
    // Building a single array of hundreds of thousands of lines blocks input.
    // Append bounded chunks, yielding between them for input and tab changes.
    for (let start = 0; start < text.length; ) {
      const next = text.indexOf('\n', start + 128 * 1024);
      const end = next < 0 ? text.length : next + 1;
      const lines = text.slice(start, end).split('\n');
      let offset = start;
      for (const line of lines) {
        offset += line.length;
        if (line.length) PrettyJsonLayout.indexLine(text, offset, spans, stack);
        offset++;
      }
      const rows = wrapLongLines(lines, start, breaks);
      const chunk = Text.of(lines);
      // Both layouts share every chunk without a very long value.
      if (rows !== lines) wrapped = (wrapped ?? doc).append(Text.of(rows));
      else if (wrapped) wrapped = wrapped.append(chunk);
      doc = doc.append(chunk);
      start = end;
      if (performance.now() >= deadline) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (!current()) return null;
        deadline = performance.now() + 5;
      }
    }
    return new PrettyJsonLayout(text, doc, wrapped ?? doc, breaks, spans);
  }

  private static indexLine(
    text: string,
    end: number,
    spans: number[],
    stack: number[]
  ): void {
    const last = text[end - 1] === ',' ? end - 2 : end - 1;
    const ch = text[last];
    if (ch === '{' || ch === '[') {
      stack.push(spans.length);
      spans.push(end, 0);
    } else if (
      (ch === '}' || ch === ']') &&
      text[last - 1] !== '{' &&
      text[last - 1] !== '['
    ) {
      const i = stack.pop();
      if (i !== undefined) spans[i + 1] = last;
    }
  }

  foldAt(from: number): { from: number; to: number } | null {
    let lo = 0,
      hi = this.spans.length / 2;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.spans[mid * 2] < from) lo = mid + 1;
      else hi = mid;
    }
    const i = lo * 2;
    return this.spans[i] === from ? { from, to: this.spans[i + 1] } : null;
  }
}
