// Record lexical state at sparse offsets so a jump to the end of a compact
// document costs one small prefix scan, even inside a long escaped string.
export const COLOR_BLOCK_SIZE = 4096;
export function jsonQuoteIndex(text: string): Uint8Array {
  const index = new Uint8Array(Math.ceil(text.length / COLOR_BLOCK_SIZE));
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    if (i % COLOR_BLOCK_SIZE === 0)
      index[i / COLOR_BLOCK_SIZE] = +quoted | (+escaped << 1);
    const code = text.charCodeAt(i);
    if (escaped) escaped = false;
    else if (code === 34) quoted = !quoted;
    else if (quoted && code === 92) escaped = true;
  }
  return index;
}

/** Scan only a viewport plus one short prefix. Never tokenize the whole line. */
export function colorJsonSlice(
  text: string,
  state: number,
  paint: (from: number, to: number, key: boolean) => void
): void {
  let quoted = !!(state & 1);
  let escaped = !!(state & 2);
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (escaped) {
      escaped = false;
    } else if (code === 34) {
      if (quoted) {
        let next = i + 1;
        while (next < text.length && text.charCodeAt(next) <= 32) next++;
        if (text.charCodeAt(next) === 58) paint(start, i + 1, true);
      } else {
        start = i;
      }
      quoted = !quoted;
    } else if (quoted) {
      escaped = code === 92;
    } else if (
      code === 123 ||
      code === 125 ||
      code === 91 ||
      code === 93 ||
      code === 44
    ) {
      paint(i, i + 1, false);
    }
  }
}
