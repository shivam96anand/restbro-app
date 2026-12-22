import type { ApiRequest } from './types';
import { isSensitiveHeader } from './redact';

// Preserve references that a teammate can populate. A template with a
// literal fallback can still contain the original credential.
function reference(value: string): string {
  return /^(?:(?:Basic|Bearer)\s+)?{{\s*(?:@(?:env|folder|global)\.)?[\w.-]+\s*}}$/i.test(
    value
  )
    ? value
    : '';
}
export function exportRequest(source: ApiRequest): ApiRequest {
  const clean = (key: string, value: string): string =>
    isSensitiveHeader(key) ? reference(value) : value;
  const pairs = (input: ApiRequest['headers']): ApiRequest['headers'] =>
    Array.isArray(input)
      ? input.map((row) => ({ ...row, value: clean(row.key, row.value) }))
      : Object.fromEntries(
          Object.entries(input ?? {}).map(([key, value]) => [
            key,
            clean(key, value),
          ])
        );
  const request = { ...source, headers: pairs(source.headers) };
  if (source.params) request.params = pairs(source.params);
  if (source.auth) {
    const config = { ...source.auth.config };
    for (const key of ['accessToken', 'refreshToken', 'issuedAt', 'expiresAt'])
      delete config[key];
    for (const key of [
      'token',
      'password',
      'clientSecret',
      'client_secret',
      ...(source.auth.type === 'api-key' ? ['value'] : []),
    ]) {
      if (typeof config[key] === 'string') config[key] = reference(config[key]);
    }
    request.auth = { ...source.auth, config };
  }
  return request;
}
