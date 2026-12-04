import type { KeyValuePair } from '../../../shared/types';

export interface SplitUrlResult {
  /** The URL with its query string removed (fragment preserved). */
  baseUrl: string;
  /** Query pairs, percent-decoded for display in the Params table. */
  params: KeyValuePair[];
}

/** `decodeURIComponent` throws on malformed input such as `%zz`. */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/**
 * Imported and previously saved requests can store the same query in both
 * the URL and the Params table. The sender already gives enabled rows
 * precedence. Remove those raw URL keys from the editable copy so blurring
 * the field cannot append them again. Keep unrelated raw values verbatim.
 */
export function urlWithoutTableParams(
  url: string,
  table?: KeyValuePair[] | Record<string, string>
): string {
  if (!table) return url;
  const queryAt = url.indexOf('?');
  const hashAt = url.indexOf('#');
  if (queryAt < 0 || (hashAt >= 0 && hashAt < queryAt)) return url;
  const keys = Array.isArray(table)
    ? table.filter((row) => row.enabled).map((row) => row.key)
    : Object.keys(table);
  const owned = new Set(keys.map((key) => key.trim()).filter(Boolean));
  if (!owned.size) return url;
  const fields = url
    .slice(queryAt + 1, hashAt < 0 ? undefined : hashAt)
    .split('&');
  const remaining = fields.filter(
    (field) => !owned.has(safeDecode(field.split('=', 1)[0]))
  );
  if (remaining.length === fields.length) return url;
  return (
    url.slice(0, queryAt) +
    (remaining.length ? '?' + remaining.join('&') : '') +
    (hashAt < 0 ? '' : url.slice(hashAt))
  );
}

/**
 * Splits a typed or pasted URL into its base and its query pairs.
 *
 * The Params table owns the query string, so leaving it in the URL bar means
 * the two disagree and the table silently wins at send time.
 */
export function splitUrlAndParams(url: string): SplitUrlResult {
  const questionIndex = url.indexOf('?');
  const fragmentIndex = url.indexOf('#');
  if (
    questionIndex === -1 ||
    (fragmentIndex >= 0 && fragmentIndex < questionIndex)
  ) {
    return { baseUrl: url, params: [] };
  }

  const base = url.slice(0, questionIndex);
  const rest = url.slice(questionIndex + 1);

  // A fragment always follows the query, so anything after '#' stays with the URL.
  const hashIndex = rest.indexOf('#');
  const queryString = hashIndex === -1 ? rest : rest.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? '' : rest.slice(hashIndex);

  const params: KeyValuePair[] = [];
  queryString
    .split('&')
    .filter((pair) => pair.length > 0)
    .forEach((pair) => {
      const eq = pair.indexOf('=');
      const rawKey = eq === -1 ? pair : pair.slice(0, eq);
      const rawValue = eq === -1 ? '' : pair.slice(eq + 1);
      const key = safeDecode(rawKey).trim();
      if (!key) return;
      params.push({ key, value: safeDecode(rawValue), enabled: true });
    });

  return { baseUrl: `${base}${fragment}`, params };
}

/**
 * Appends newly parsed pairs to the existing table.
 *
 * Duplicate keys are kept as separate rows rather than overwritten — a repeated
 * key is legal in a query string, and silently replacing a value the user
 * already typed would be worse than showing both.
 */
export function mergeParams(
  existing: KeyValuePair[],
  incoming: KeyValuePair[]
): { params: KeyValuePair[]; duplicateKeys: string[] } {
  const meaningful = existing.filter((p) => (p.key ?? '').trim() !== '');
  const existingKeys = new Set(meaningful.map((p) => p.key));
  const duplicateKeys = incoming
    .filter((p) => existingKeys.has(p.key))
    .map((p) => p.key);

  return { params: [...meaningful, ...incoming], duplicateKeys };
}
