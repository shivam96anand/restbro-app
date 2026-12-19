/**
 * Glob-style matcher for JSON Pointer paths.
 *
 * Patterns:
 *   - "/users/0/name"         exact
 *   - "/users/* /createdAt"    "*"  matches a single segment
 *   - "/audit/**"             "**" matches any number of segments (zero or more)
 *   - leading "/" optional; matching is case-sensitive
 *   - lines starting with "#" or empty lines are ignored when normalising input
 */

export function normalizeIgnorePatterns(
  patterns: string[] | undefined
): string[] {
  if (!patterns) return [];
  return patterns
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !p.startsWith('#'));
}

function patternToRegex(pattern: string): RegExp {
  const segments = pattern.replace(/^\//, '').split('/');
  const source = segments
    .map((segment) => {
      if (segment === '**') return '(?:/[^/]*)*';
      return (
        '/' +
        segment.replace(/[.+?^$}{()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')
      );
    })
    .join('');
  return new RegExp('^' + source + '$');
}

export function buildIgnoreMatcher(
  patterns: string[] | undefined
): (path: string) => boolean {
  const list = normalizeIgnorePatterns(patterns);
  if (list.length === 0) return () => false;
  const regexes = list.map(patternToRegex);
  return (path: string) => regexes.some((r) => r.test(path));
}
