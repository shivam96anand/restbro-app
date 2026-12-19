import type { CompareOptions, DiffResult, DiffRow, DiffStats } from '../types';
import { applyCompareOptions } from './applyCompareOptions';
import { computeDecorations } from './diffMap';
import { childPointer, decimalKey, JsonDocument } from './jsonDocument';
import { arrayKeys, isRecord, own } from './objectHash';
import { buildIgnoreMatcher } from './pathMatcher';

function parse(text: string, side: string): JsonDocument {
  try {
    return new JsonDocument(text);
  } catch (error) {
    throw new Error(side + ' JSON invalid: ' + (error as Error).message);
  }
}

/** Emit edits in application order. An unordered match keeps its left slot.
 * Display, navigation and patch serialization all use the original values. */
export function compareDocuments(
  leftJson: string,
  rightJson: string,
  options: CompareOptions = {}
): DiffResult {
  const start = performance.now();
  const left = parse(leftJson, 'Left');
  const right = parse(rightJson, 'Right');
  const ignored = buildIgnoreMatcher(options.ignorePaths);
  const unordered = options.ignoreArrayOrder !== false;
  const rows: DiffRow[] = [];
  const stats: DiffStats = { added: 0, removed: 0, changed: 0, totalTime: 0 };

  const { key, identity } = arrayKeys(options, ignored);

  function compareArray(
    a: unknown[],
    b: unknown[],
    lp: string,
    rp: string
  ): void {
    let from = a.map((_, i) => i);
    let to = b.map((_, i) => i);
    if (unordered) {
      // Reserve exact matches before pairing edited records by identity.
      // Pop from the end to handle duplicate values/IDs in linear time.
      for (const identify of [key, identity]) {
        const buckets = new Map<string, number[]>();
        for (let k = to.length - 1; k >= 0; k--) {
          const j = to[k];
          const token = identify(right, rp + '/' + j, b[j]);
          if (!token) continue;
          const indices = buckets.get(token);
          if (indices) indices.push(j);
          else buckets.set(token, [j]);
        }
        const matched = new Set<number>();
        from = from.filter((i) => {
          const j = buckets.get(identify(left, lp + '/' + i, a[i]))?.pop();
          if (j === undefined) return true;
          matched.add(j);
          if (identify === identity)
            visit(a[i], b[j], lp + '/' + i, rp + '/' + j);
          return false;
        });
        to = to.filter((j) => !matched.has(j));
        if (!from.length || !to.length) break;
      }
    } else if (a.length !== b.length) {
      // Keep a common suffix intact for insertions/deletions in the middle.
      while (from.length && to.length) {
        const i = from.length - 1,
          j = to.length - 1;
        if (key(left, lp + '/' + i, a[i]) !== key(right, rp + '/' + j, b[j]))
          break;
        from.pop();
        to.pop();
      }
    }

    const common = Math.min(from.length, to.length);
    for (let k = 0; k < common; k++) {
      const i = from[k],
        j = to[k];
      visit(a[i], b[j], lp + '/' + i, rp + '/' + j);
    }
    // Never shift a pending left index. Remove backwards, insert forwards.
    for (let k = from.length - 1; k >= common; k--) {
      const i = from[k];
      visit(a[i], undefined, lp + '/' + i, lp + '/' + i);
    }
    // Skipped additions must not leave holes in the exported patch.
    let index = unordered ? a.length : common;
    for (let k = common; k < to.length; k++) {
      const j = to[k];
      if (ignored(rp + '/' + j)) continue;
      visit(undefined, b[j], lp + '/' + index++, rp + '/' + j);
    }
  }

  function visit(a: unknown, b: unknown, lp: string, rp: string): void {
    if ((a !== undefined && ignored(lp)) || (b !== undefined && ignored(rp)))
      return;
    if (Array.isArray(a) && Array.isArray(b)) return compareArray(a, b, lp, rp);
    if (isRecord(a) && isRecord(b)) {
      const names = [...new Set([...Object.keys(a), ...Object.keys(b)])];
      if (options.sortKeys) names.sort();
      for (const name of names)
        visit(
          own(a, name),
          own(b, name),
          childPointer(lp, name),
          childPointer(rp, name)
        );
      return;
    }
    if (typeof a === 'number' && typeof b === 'number') {
      if (
        a === b &&
        decimalKey(left.source(lp)) === decimalKey(right.source(rp))
      )
        return;
    } else if (typeof a === 'string' && typeof b === 'string') {
      if (applyCompareOptions(a, options) === applyCompareOptions(b, options))
        return;
    } else if (a === b) return;

    const type =
      a === undefined ? 'added' : b === undefined ? 'removed' : 'changed';
    const row: DiffRow = { path: lp, type };
    if (lp !== rp && b !== undefined) row.rightPath = rp;
    if (a !== undefined) {
      row.leftValue = a;
      const source = left.original(lp, a);
      if (source !== undefined) row.leftSource = source;
    }
    if (b !== undefined) {
      row.rightValue = b;
      const source = right.original(rp, b);
      if (source !== undefined) row.rightSource = source;
    }
    rows.push(row);
    stats[type]++;
  }
  visit(left.value, right.value, '', '');
  const decorations = computeDecorations(rows, left, right);
  stats.totalTime = performance.now() - start;
  return { rows, stats, ...decorations };
}
