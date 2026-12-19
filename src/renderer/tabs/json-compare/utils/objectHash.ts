import type { CompareOptions } from '../types';
import { applyCompareOptions } from './applyCompareOptions';
import { childPointer, decimalKey, type JsonDocument } from './jsonDocument';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function own(obj: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

type GetKey = (doc: JsonDocument, path: string, value: unknown) => string;

export function arrayKeys(
  options: CompareOptions,
  ignored: (path: string) => boolean
): { key: GetKey; identity: GetKey } {
  const unordered = options.ignoreArrayOrder !== false;
  // Use unambiguous, typed keys for matching. Array multiplicity matters even
  // when ordering doesn't. Only values used for comparison are normalized.
  function key(doc: JsonDocument, path: string, value: unknown): string {
    if (ignored(path)) return '';
    if (typeof value === 'number') return decimalKey(doc.source(path));
    if (Array.isArray(value)) {
      const items = value
        .map((item, index) => key(doc, path + '/' + index, item))
        .filter(Boolean);
      if (unordered) items.sort();
      return '[' + items.join(',') + ']';
    }
    if (isRecord(value)) {
      const fields: string[] = [];
      for (const name of Object.keys(value).sort()) {
        const item = key(doc, childPointer(path, name), value[name]);
        if (item) fields.push(JSON.stringify(name) + ':' + item);
      }
      return '{' + fields.join(',') + '}';
    }
    return JSON.stringify(applyCompareOptions(value, options));
  }

  function identity(doc: JsonDocument, path: string, value: unknown): string {
    if (!isRecord(value) || ignored(path)) return '';
    for (const name of ['id', '_id', 'uuid', 'guid']) {
      const id = own(value, name);
      if (typeof id === 'string' || typeof id === 'number') {
        const token = key(doc, childPointer(path, name), id);
        if (token) return name + ':' + token;
      }
    }
    return '';
  }

  return { key, identity };
}
