import type { DiffRow, DiffDecoration, DiffResult } from '../types';
import { JsonDocument, childPointer } from './jsonDocument';

export function toJsonPointer(pathSegments: string[]): string {
  return pathSegments.reduce(childPointer, '');
}

function asDocument(input: JsonDocument | string): JsonDocument | null {
  if (typeof input !== 'string') return input;
  try {
    return new JsonDocument(input);
  } catch {
    return null;
  }
}

export function findTextRangeForPath(
  text: string,
  path: string
): ReturnType<JsonDocument['range']> {
  return asDocument(text)?.range(path) ?? null;
}

export function computeDecorations(
  rows: DiffRow[],
  left: JsonDocument | string,
  right: JsonDocument | string
): Pick<DiffResult, 'leftDecorations' | 'rightDecorations'> {
  const leftDecorations: DiffDecoration[] = [];
  const rightDecorations: DiffDecoration[] = [];
  const a = asDocument(left);
  const b = asDocument(right);
  for (const { type, path, rightPath = path } of rows) {
    const before = type !== 'added' && a?.range(path);
    const after = type !== 'removed' && b?.range(rightPath);
    if (before) leftDecorations.push({ path, type, ...before });
    if (after) rightDecorations.push({ path: rightPath, type, ...after });
  }
  return { leftDecorations, rightDecorations };
}

export function displayPath({ path, rightPath, type }: DiffRow): string {
  if (rightPath !== undefined && rightPath !== path)
    return type === 'added' ? rightPath : path + ' → ' + rightPath;
  return path || '(root)';
}
