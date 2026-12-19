import { jsonQuoteIndex } from './raw-json-colors';
import { jsonPathAtOffset } from './response-json-path';

export interface BodyStats {
  chars: number;
  bytes: number;
  lines: number;
}

export function bodyStats(text: string): BodyStats {
  let bytes = 0;
  let lines = text ? 1 : 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i)!;
    if (code === 10 || (code === 13 && text.charCodeAt(i + 1) !== 10)) lines++;
    if (code < 128) bytes++;
    else if (code < 2048) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else {
      bytes += 4;
      i++;
    }
  }
  return { chars: text.length, bytes, lines };
}

function jsonSource(body: string, strict = false): string | null {
  if (strict) {
    try {
      JSON.parse(body);
      return body;
    } catch {
      return null;
    }
  }
  const text = body.trim().replace(/^\)\]\}',?\s*/, '');
  try {
    JSON.parse(text);
    return text;
  } catch {
    // Some endpoints wrap the JSON in a prefix or suffix.
    const start = text.search(/[[{]/);
    const end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
    if (start < 0 || end <= start || (start === 0 && end === text.length - 1))
      return null;
    const extracted = text.slice(start, end + 1);
    try {
      JSON.parse(extracted);
      return extracted;
    } catch {
      return null;
    }
  }
}

/** Only change whitespace. Parsing and reserializing can round inventory IDs
 * above Number.MAX_SAFE_INTEGER and discard duplicate keys and numeric spelling. */
export function formatResponseJson(
  body: string,
  pretty: boolean,
  strict = false,
  indent = 2
): string | null {
  const text = jsonSource(body, strict);
  if (text === null) return null;
  const padding = ' '.repeat(Math.max(0, Math.min(indent, 10)));
  let result = '';
  let depth = 0;
  let previous = '';
  // String tokens include escaped characters. Other tokens are punctuation or literals.
  const tokens = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g;
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    const token = match[0];
    const closing = token === '}' || token === ']';
    const afterOpen = previous === '{' || previous === '[';
    if (closing) depth--;
    if (pretty) {
      if (
        (closing && !afterOpen) ||
        (afterOpen && !closing) ||
        previous === ','
      )
        result += '\n' + padding.repeat(Math.min(depth, 64));
      else if (previous === ':') result += ' ';
    }
    result += token;
    if (token === '{' || token === '[') depth++;
    previous = token;
  }
  return result;
}

export interface SearchOptions {
  pretty?: boolean;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
}

export interface SearchResult {
  length?: number;
  total: number;
  index: number;
  offset: number;
}

/** Keep one offset per 128 matches, even for queries matching every character. */
export class ResponseTextDocument {
  private formatted?: string | null;
  private rawNormalized?: string;
  private searchText?: string;
  private regex = false;
  private quotes?: Uint8Array;
  private searchPattern: RegExp | null = null;
  private checkpoints: number[] = [];
  private total = 0;

  constructor(private readonly raw: string) {}

  stats(): BodyStats {
    return bodyStats(this.raw);
  }

  pretty(): string | null {
    if (this.formatted === undefined)
      this.formatted = formatResponseJson(this.raw, true);
    return this.formatted;
  }

  strictPretty(indent = 2): string | null {
    return formatResponseJson(this.raw, true, true, indent);
  }

  minified(): string | null {
    return formatResponseJson(this.raw, false);
  }

  path(offset: number): string {
    return jsonPathAtOffset(this.pretty() ?? '', offset);
  }

  quoteIndex(): Uint8Array {
    return (this.quotes ??= jsonQuoteIndex(this.normalizedText()));
  }

  private normalizedText(): string {
    return (this.rawNormalized ??= this.raw.replace(/\r\n?/g, '\n'));
  }

  search(query: string, options?: SearchOptions): SearchResult {
    this.total = 0;
    this.checkpoints = [];
    this.searchPattern = null;
    if (query) {
      // CodeMirror normalizes line endings in its selection offsets.
      this.searchText = options?.pretty
        ? (this.pretty() ?? '')
        : this.normalizedText();
      this.regex = options?.regex ?? false;
      const pattern = this.regex
        ? query
        : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      try {
        this.searchPattern = new RegExp(
          options?.wholeWord ? '\\b(?:' + pattern + ')\\b' : pattern,
          options?.caseSensitive ? 'gm' : 'gim'
        );
      } catch {
        return this.match(0);
      }
      let match: RegExpExecArray | null;
      while ((match = this.nextMatch())) {
        if (this.total % 128 === 0) this.checkpoints.push(match.index);
        this.total++;
      }
    }
    return this.match(0);
  }

  private nextMatch(): RegExpExecArray | null {
    if (!this.searchPattern || !this.searchText) return null;
    let match: RegExpExecArray | null;
    while ((match = this.searchPattern.exec(this.searchText))) {
      if (match[0].length) return match;
      // A zero-length regex match must advance before the next lookup.
      this.searchPattern.lastIndex++;
    }
    return null;
  }

  match(index: number): SearchResult {
    if (!this.total || !this.searchPattern || !this.searchText)
      return { total: 0, index: -1, offset: -1 };
    index = ((index % this.total) + this.total) % this.total;
    const checkpoint = Math.floor(index / 128);
    this.searchPattern.lastIndex = this.checkpoints[checkpoint];
    let match: RegExpExecArray | null = null;
    for (let i = 0; i <= index % 128; i++) {
      match = this.nextMatch();
    }
    return {
      total: this.total,
      index,
      offset: match!.index,
      ...(this.regex && { length: match![0].length }),
    };
  }
}

export type TextOperation = keyof ResponseTextDocument;
export type TextResult = ReturnType<ResponseTextDocument[TextOperation]>;
export type TextCommand =
  | { type: 'init'; text: string }
  | { type: 'stats' | 'pretty' | 'minified' | 'quoteIndex' }
  | { type: 'strictPretty'; indent?: number }
  | { type: 'path' | 'match'; offset: number }
  | { type: 'search'; query: string; options?: SearchOptions };

export function runTextCommand(
  doc: ResponseTextDocument,
  command: Exclude<TextCommand, { type: 'init' }>
): TextResult {
  switch (command.type) {
    case 'quoteIndex':
    case 'stats':
    case 'pretty':
    case 'minified':
      return doc[command.type]();
    case 'strictPretty':
      return doc.strictPretty(command.indent);
    case 'search':
      return doc.search(command.query, command.options);
    case 'path':
      return doc.path(command.offset);
    case 'match':
      return doc.match(command.offset);
  }
}
