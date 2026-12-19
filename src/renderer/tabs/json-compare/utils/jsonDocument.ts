import type { DiffDecoration } from '../types';

type Range = Omit<DiffDecoration, 'type' | 'path'>;
interface Span {
  start: number;
  end: number;
}

export function childPointer(parent: string, key: string): string {
  return parent + '/' + key.replace(/~/g, '~0').replace(/\//g, '~1');
}

/** Validate syntax natively, then index the original tokens. JSON.parse alone
 * rounds numbers and only keeps the last occurrence of a duplicate name. */
export class JsonDocument {
  readonly value: unknown;
  private readonly positions = new Map<string, Span>();
  private readonly lines = [0];
  private hasNonCanonicalNumber = false;

  constructor(private readonly text: string) {
    this.value = JSON.parse(text);
    const breaks = /\r\n?|\n/g;
    while (breaks.exec(text)) this.lines.push(breaks.lastIndex);

    // Separators can be skipped since syntax is already validated.
    const tokens = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\]]|[^\s{}[\],:"]+/g;
    const next = (): RegExpExecArray => tokens.exec(text)!;
    const read = (path: string, token: RegExpExecArray): void => {
      const literal = token[0];
      if (literal === '{') {
        for (let key = next(); key[0] !== '}'; key = next()) {
          const name: string = JSON.parse(key[0]);
          const child = childPointer(path, name);
          if (this.positions.has(child)) throw duplicateKey(name, key.index);
          read(child, next());
        }
      } else if (literal === '[') {
        let index = 0;
        for (let item = next(); item[0] !== ']'; item = next()) {
          read(path + '/' + index++, item);
        }
      } else if (
        /^[-0-9]/.test(literal) &&
        JSON.stringify(Number(literal)) !== literal
      ) {
        this.hasNonCanonicalNumber = true;
      }
      this.positions.set(path, { start: token.index, end: tokens.lastIndex });
    };
    read('', next());
  }

  source(path: string): string {
    const { start, end } = this.positions.get(path)!;
    return this.text.slice(start, end);
  }

  /** Preserve non-round-tripping number tokens through worker structured clone. */
  original(path: string, value: unknown): string | undefined {
    if (!this.hasNonCanonicalNumber || value === null) return;
    if (typeof value === 'object') return this.source(path);
    if (typeof value === 'number') {
      const token = this.source(path);
      if (JSON.stringify(value) !== token) return token;
    }
  }

  private point(offset: number): [number, number] {
    let lo = 0,
      hi = this.lines.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.lines[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return [lo + 1, offset - this.lines[lo] + 1];
  }

  range(path: string): Range | null {
    const span = this.positions.get(path);
    if (!span) return null;
    const [startLine, startColumn] = this.point(span.start);
    const [endLine, endColumn] = this.point(span.end);
    return { startLine, startColumn, endLine, endColumn };
  }
}

function duplicateKey(name: string, offset: number): Error {
  return new Error(
    'Duplicate key ' +
      JSON.stringify(name) +
      ' at position ' +
      offset +
      '. Resolve it before comparing or formatting.'
  );
}

/** A lightweight check for the editor. Ignore keys inside quoted strings and
 * compare decoded names independently within each object. Requires valid JSON. */
export function checkDuplicateKeys(text: string): void {
  const stack: Set<string>[] = [];
  const tokens = /"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?|[{}]/g;
  for (let token = tokens.exec(text); token; token = tokens.exec(text)) {
    if (token[0] === '{') stack.push(new Set());
    else if (token[0] === '}') stack.pop();
    else if (token[1]) {
      const name: string = JSON.parse(token[0].slice(0, -token[1].length));
      const names = stack[stack.length - 1];
      if (names.has(name)) throw duplicateKey(name, token.index);
      names.add(name);
    }
  }
}

/** Compare significant digits and exponent without converting through a double
 * or expanding large exponents. Equivalent spellings (e.g. 1.0 and 1e0) match. */
export function decimalKey(text: string): string {
  const [mantissa, exponent = '0'] = text.split(/e/i);
  const negative = mantissa[0] === '-';
  const [int, fraction = ''] = mantissa.slice(negative ? 1 : 0).split('.');
  const digits = (int + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const scale =
    BigInt(exponent) + BigInt(digits.length - end - fraction.length);
  return (negative ? '-' : '') + digits.slice(0, end) + 'e' + scale;
}
