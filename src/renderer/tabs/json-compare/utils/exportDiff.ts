import type { DiffRow } from '../types';
import { displayPath } from './diffMap';

export interface JsonPatchOp {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
}

// Reconstruct non-round-tripping numbers only at the serialization boundary.
// JSON.rawJSON objects cannot pass through Worker structured clone.
function patchValue(row: DiffRow): unknown {
  if (!row.rightSource) return row.rightValue;
  const json = JSON as typeof JSON & { rawJSON: (text: string) => unknown };
  return JSON.parse(
    row.rightSource,
    (_name: string, value: unknown, context?: { source?: string }) => {
      if (
        typeof value === 'number' &&
        context?.source &&
        JSON.stringify(value) !== context.source
      )
        return json.rawJSON(context.source);
      return value;
    }
  );
}

/** Consume the engine's edit sequence, never a sorted or filtered table. */
export function diffRowsToJsonPatch(rows: DiffRow[]): JsonPatchOp[] {
  return rows.map((row) => {
    if (row.type === 'removed') return { op: 'remove', path: row.path };
    return {
      op: row.type === 'added' ? 'add' : 'replace',
      path: row.path,
      value: patchValue(row),
    };
  });
}

function codeCell(text: string): string {
  const tick = String.fromCharCode(96);
  let width = 1;
  for (const run of text.match(/\x60+/g) ?? [])
    width = Math.max(width, run.length + 1);
  const fence = tick.repeat(width);
  const pad = text.startsWith(tick) || text.endsWith(tick) ? ' ' : '';
  return (
    fence +
    pad +
    text.replace(/\r\n?|\n/g, '\\n').replace(/\|/g, '\\|') +
    pad +
    fence
  );
}

function label(text: string): string {
  return /[^\p{L}\p{N} ._-]/u.test(text) ? codeCell(text) : text;
}

function fmtValue(value: unknown, source?: string): string {
  if (value === undefined) return '_(empty)_';
  const text = source ?? JSON.stringify(value);
  return codeCell(text.length > 80 ? text.slice(0, 77) + '…' : text);
}

/** Convert diff rows to a Markdown table for pasting into tickets/PRs. */
export function diffRowsToMarkdown(
  rows: DiffRow[],
  meta?: { leftLabel?: string; rightLabel?: string }
): string {
  const left = label(meta?.leftLabel || 'Left');
  const right = label(meta?.rightLabel || 'Right');
  const header =
    '| Path | Change | ' +
    left +
    ' | ' +
    right +
    ' |\n| --- | --- | --- | --- |\n';
  if (rows.length === 0) return header + '| _(no differences)_ |  |  |  |\n';
  return (
    header +
    rows
      .map(
        (row) =>
          '| ' +
          [
            codeCell(displayPath(row)),
            row.type,
            fmtValue(row.leftValue, row.leftSource),
            fmtValue(row.rightValue, row.rightSource),
          ].join(' | ') +
          ' |'
      )
      .join('\n') +
    '\n'
  );
}
