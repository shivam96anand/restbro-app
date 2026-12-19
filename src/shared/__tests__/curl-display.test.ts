import { describe, expect, it } from 'vitest';
import { parseCurlCommand } from '../curl/parse';
import {
  curlDisplayParsed,
  curlDisplayUrl,
  maskCurlBody,
} from '../curl-display';
import {
  redactSnippetCredentials,
  snippetContainsCredentials,
} from '../redact-snippet';

describe('cURL summaries', () => {
  it('keeps literal paths and repeated query parameters while masking every credential', () => {
    const url =
      'https://user:MARK@example.test/docs/../about?q=a+b&q=c%20d&%6Bey=MARK&key=MARK&signature=MARK&tenant=MARK';
    const shown = curlDisplayUrl(url, 'tenant');
    expect(shown).not.toContain('MARK');
    expect(shown).toContain('/docs/../about?q=a+b&q=c%20d');
    expect(shown.match(/=REDACTED/g)).toHaveLength(4);
    expect(curlDisplayUrl(shown, 'tenant')).toBe(shown);
  });
  it('recognizes query-only credentials in generated snippets', () => {
    const snippet = "curl 'https://example.test?a=1&api_key=MARK&b=2'";
    expect(snippetContainsCredentials(snippet)).toBe(true);
    expect(redactSnippetCredentials(snippet)).toBe(
      snippet.replace('MARK', 'REDACTED')
    );
  });
  it.each(['-F', '--form', '--form-string', '-x', '-U', '--proxy-user'])(
    'removes sensitive flag values for %s',
    (flag) => {
      const raw = parseCurlCommand(
        `curl ${flag} 'client_secret=MARK:MARK' https://example.test`
      );
      expect(curlDisplayParsed(raw).flags).toEqual([flag + ' [REDACTED]']);
    }
  );
  it('preserves raw member spelling and masks nested and escaped JSON field names', () => {
    const source = String.raw`{"id":9007199254740993,"id":2,"a":[{"client\u005fsecret":"MARK\"x","token":123}],"password":false}`;
    const masked = maskCurlBody(source);
    expect(masked).not.toContain('MARK');
    expect(masked).toContain('"id":9007199254740993,"id":2');
    expect(JSON.parse(masked).a[0]).toEqual({
      client_secret: '[REDACTED]',
      token: '[REDACTED]',
    });
    expect(maskCurlBody('{"password":{"nested":"MARK"}}')).toBe('[REDACTED]');
    expect(maskCurlBody('q=a&client_secret=MARK')).toBe(
      'q=a&client_secret=REDACTED'
    );
  });
  it('distinguishes repeated, intentionally empty and removed headers', () => {
    const parsed = parseCurlCommand(
      "curl -H 'X-Tag: red' -H 'x-tag: blue' -H 'X-Empty;' -H 'Accept:' --json '{}' https://example.test"
    );
    expect(parsed.headers).toMatchObject({
      'X-Tag': 'red\nblue',
      'X-Empty': '',
    });
    expect(parsed.headers).not.toHaveProperty('Accept');
    expect(parsed.removedHeaders).toEqual(['Accept']);
  });
  it('uses GET data in place of --url-query and respects --path-as-is', () => {
    const url = 'https://example.test/docs/../about';
    expect(parseCurlCommand(`curl ${url}`).url).toBe(
      'https://example.test/about'
    );
    const command = `curl --path-as-is -G --url-query 'region=west' --data-urlencode 'q=a b' ${url}`;
    expect(curlDisplayParsed(parseCurlCommand(command)).url).toBe(
      url + '?q=a%20b'
    );
  });
});
