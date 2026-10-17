import { describe, expect, it } from 'vitest';
import { parseResponseHeaders } from '../curl/response';
describe('native response headers', () => {
  it('selects the final response after CONNECT, interim responses and redirects', () => {
    const raw =
      'HTTP/1.1 200 Connection established\r\nProxy-Agent: test\r\n\r\nHTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 302 Found\r\nLocation: /final\r\n\r\nHTTP/2 200\r\nContent-Type: application/json\r\nSet-Cookie: first=1\r\nSet-Cookie: second=2\r\n\r\n';
    expect(parseResponseHeaders(raw, 200)).toEqual({
      statusText: 'OK',
      headers: {
        'content-type': 'application/json',
        'set-cookie': 'first=1\nsecond=2',
      },
    });
  });
  it('uses the actual reason phrase when present', () => {
    expect(
      parseResponseHeaders('HTTP/1.1 299 Custom status\r\n\r\n', 299).statusText
    ).toBe('Custom status');
  });
});
