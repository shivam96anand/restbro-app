import { sendHttpRequest } from './request-transport';
import { storeManager } from './store-manager';
import { RequestErrorFormatter } from './request-error-formatter';

export interface OAuthPostOptions {
  method: 'POST';
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

/** Token, refresh and device-code requests use the same verified transport
 * as API calls. They never inherit a request's verification exceptions. */
export async function postOAuthForm(
  url: string,
  options: OAuthPostOptions
): Promise<Response> {
  const { signal, headers, method, body } = options;
  const settings = storeManager.getState().requestSettings;
  const startTime = Date.now();
  let target = new URL(url);
  for (let hop = 0; ; hop++) {
    signal.throwIfAborted();
    const response = await sendHttpRequest({
      target,
      startTime,
      signal,
      // oauthHttp owns a single deadline including proxy lookup and redirects.
      timeoutMs: 0,
      settings: {
        ...settings,
        defaultTimeoutMs: 0,
        followRedirects: false,
        maxRedirects: 0,
        maxResponseSizeBytes: 2 * 1024 * 1024,
      },
      request: {
        id: 'oauth',
        name: 'OAuth',
        method,
        url: target.href,
        headers,
        body: { type: 'raw', content: body },
      },
      rejectNetworkErrors: true,
    }).catch((error) => {
      if (RequestErrorFormatter.getErrorStatusCode(error) === 495)
        throw new Error(
          RequestErrorFormatter.getErrorTitle(error) + ' (' + error.code + ')'
        );
      throw error;
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.location;
      if (location && [307, 308].includes(response.status) && hop < 5) {
        const next = new URL(location, target);
        if (next.origin === target.origin && !next.username && !next.password) {
          target = next;
          continue;
        }
      }
      throw new Error(
        'The token endpoint redirected the request. Enter its final HTTPS URL as the Token URL.'
      );
    }
    if (response.truncated)
      throw new Error('The token response exceeds the 2 MB limit.');
    if (response.status < 200 || response.status > 599)
      throw new Error('The token endpoint returned an invalid HTTP response.');
    return new Response(response.body || null, {
      status: response.status,
      statusText: response.statusText,
    });
  }
}
