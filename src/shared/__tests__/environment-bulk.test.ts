import { expect, it } from 'vitest';
import { parseVariables, formatVariables } from '../environment-bulk';
import { enabled } from '../environment-values';

it('round-trips literals and excludes secrets from editable bulk text', () => {
  const scope = {
    variables: {
      api: 'https://example.test#a?b=2',
      text: 'a\n"b',
      token: 'sensitive',
    },
    variableSecrets: { token: true },
    variableDisabled: { text: true },
  };
  for (const format of ['.env', 'JSON'] as const) {
    expect(parseVariables(formatVariables(scope, format), format)).toEqual({
      api: scope.variables.api,
      text: scope.variables.text,
    });
  }
  expect(enabled(scope).variables).toEqual({
    api: scope.variables.api,
    token: 'sensitive',
  });
  expect(scope.variables.text).toBe('a\n"b');
});
it('does not execute dotenv syntax, and rejects malformed or conflicting rows', () => {
  expect(
    parseVariables("export a='b # c'\nx=$(echo) # comment", '.env')
  ).toEqual({ a: 'b # c', x: '$(echo)' });
  for (const input of ['missing', 'a=b\na=b', '__proto__=a'])
    expect(() => parseVariables(input, '.env')).toThrow();
  for (const input of ['[]', '{"x":2,"x":1}', '{"x":{}}'])
    expect(() => parseVariables(input, 'JSON')).toThrow();
});
