import type { Globals } from './types';

export function validVariableKey(key: string): boolean {
  return (
    /^[\w.-]+$/.test(key) &&
    !['__proto__', 'constructor', 'prototype'].includes(key) &&
    !key.startsWith('__restbro_draft__')
  );
}

export type BulkFormat = 'JSON' | '.env';
export function parseVariables(
  text: string,
  format: BulkFormat
): Record<string, string> {
  const result: Record<string, string> = {};
  function add(key: string, value: unknown): void {
    if (!validVariableKey(key))
      throw new Error(
        'Use letters, digits, dots, hyphens and underscores in keys.'
      );
    if (Object.prototype.hasOwnProperty.call(result, key))
      throw new Error('Duplicate variable name.');
    if (!['string', 'boolean', 'number'].includes(typeof value))
      throw new Error('Values must be strings, numbers or booleans.');
    result[key] = String(value);
  }
  if (format === 'JSON') {
    let obj;
    try {
      obj = JSON.parse(text);
    } catch {
      throw new Error('Invalid JSON. Paste a flat object.');
    }
    if (!obj || Array.isArray(obj) || typeof obj !== 'object')
      throw new Error('Expected a JSON object.');
    const seen = new Set<string>();
    for (const match of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:/g)) {
      const key = JSON.parse(match[1]);
      if (seen.has(key)) throw new Error('Duplicate variable name.');
      seen.add(key);
    }
    Object.entries(obj).forEach(([k, v]) => add(k, v));
  } else {
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim() || line.trimStart().startsWith('#')) return;
      const pair = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*)$/.exec(line);
      const error = new Error('Invalid .env entry on line ' + (i + 1));
      if (!pair) throw error;
      let value = pair[2].trim();
      if (value.startsWith('"')) {
        const match = /^("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/.exec(value);
        if (!match) throw error;
        try {
          value = JSON.parse(match[1]);
        } catch {
          throw error;
        }
      } else if (value.startsWith("'")) {
        const match = /^'([^']*)'\s*(?:#.*)?$/.exec(value);
        if (!match) throw error;
        value = match[1];
      } else value = value.split('#')[0].trim();
      add(pair[1], value);
    });
  }
  return result;
}
export function formatVariables(scope: Globals, format: BulkFormat): string {
  const pairs = Object.entries(scope.variables).filter(
    ([k]) => validVariableKey(k) && !scope.variableSecrets?.[k]
  );
  return format === 'JSON'
    ? JSON.stringify(Object.fromEntries(pairs), null, 2)
    : pairs.map(([k, v]) => k + '=' + JSON.stringify(v)).join('\n');
}
