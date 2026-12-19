import { Text } from '@codemirror/state';

// Chromium can spend hundreds of milliseconds measuring even a virtualized,
// wrapped multi-megabyte editable line. Limit physical line layout work while
// keeping search, selection and clipboard offsets in the original response.
const LONG_LINE = 8192;
const ROW_LENGTH = 1024;

function countBefore(
  points: number[],
  offset: number,
  display = false
): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid] + (display ? mid : 0) < offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Return the input array unchanged if the chunk needs no synthetic rows.
export function wrapLongLines(
  lines: string[],
  offset: number,
  breaks: number[]
): string[] {
  if (!lines.some((line) => line.length > LONG_LINE)) return lines;
  const rows: string[] = [];

  for (const line of lines) {
    let start = 0;
    if (line.length > LONG_LINE) {
      while (line.length - start > ROW_LENGTH) {
        let end = start + ROW_LENGTH;
        // Keep both halves of a surrogate pair on the same display row.
        const code = line.charCodeAt(end);
        if (code >= 0xdc00 && code <= 0xdfff) end++;
        rows.push(line.slice(start, end));
        breaks.push(offset + end);
        start = end;
      }
    }
    rows.push(line.slice(start));
    offset += line.length + 1;
  }
  return rows;
}

export class TextLayout {
  constructor(
    readonly source: string,
    readonly doc: Text,
    readonly hasLongLines: boolean,
    private readonly breaks: number[] = [],
    readonly raw = source,
    private readonly crlf: number[] = []
  ) {}

  toSource(displayOffset: number): number {
    return displayOffset - countBefore(this.breaks, displayOffset, true);
  }

  toDisplay(sourceOffset: number, end = false): number {
    return (
      sourceOffset + countBefore(this.breaks, sourceOffset + (end ? 0 : 1))
    );
  }

  copyRange(from: number, to: number): string {
    const a = this.toSource(from),
      b = this.toSource(to);
    return this.raw.slice(
      a + countBefore(this.crlf, a),
      b + countBefore(this.crlf, b)
    );
  }
}

export class RawTextLayout extends TextLayout {
  constructor(raw: string, wrap: boolean) {
    const crlf: number[] = [];
    const source = raw.replace(/\r\n?/g, (eol, offset: number) => {
      if (eol.length === 2) crlf.push(offset - crlf.length);
      return '\n';
    });
    const lines = source.split('\n');
    const breaks: number[] = [];
    const rows = wrap ? wrapLongLines(lines, 0, breaks) : lines;
    const hasLongLines = wrap
      ? rows !== lines
      : lines.some((line) => line.length > LONG_LINE);
    super(source, Text.of(rows), hasLongLines, breaks, raw, crlf);
  }
}
