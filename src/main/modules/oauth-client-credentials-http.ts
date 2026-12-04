import { net, session } from 'electron';

const redirectMessage =
  'The token endpoint redirected the request. Enter its final HTTPS URL as the Token URL.';

export interface OAuthPostOptions {
  method: 'POST';
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

/** net.fetch in Electron 26 hides redirect events. Observe them before
 * allowing the native TLS fallback to resubmit a client-credentials POST. */
function chromiumPost(
  url: string,
  options: OAuthPostOptions
): Promise<Response> {
  let abort!: () => void;
  const result = new Promise<Response>((resolve, reject) => {
    const request = net.request({
      url,
      method: options.method,
      redirect: 'manual',
    });
    let sawResponse = false;
    const stop = (error: Error): void => {
      reject(error);
      request.abort();
    };
    abort = (): void => stop(new Error('OAuth flow cancelled by user'));
    let uploaded = false;
    request.once('finish', () => {
      uploaded = true;
    });
    request.once('close', () => {
      // Electron 26 may close the writable upload before delivering a redirect
      // or final response. The response stream owns completion after upload.
      if (!uploaded)
        reject(
          new Error(
            'The token connection closed before the response was complete.'
          )
        );
    });
    request.on('error', (error) => {
      if (
        !sawResponse &&
        error.message === 'net::ERR_SSL_CLIENT_AUTH_CERT_NEEDED'
      ) {
        reject(new ClientCertificateChallenge());
      } else {
        reject(error);
      }
    });
    request.on('redirect', (_status, _method, target) => {
      sawResponse = true;
      try {
        const next = new URL(target, url);
        if (
          next.origin === new URL(url).origin &&
          !next.username &&
          !next.password
        ) {
          request.followRedirect();
          return;
        }
      } catch {
        // Malformed redirect locations cannot be used for token exchange.
      }
      stop(new Error(redirectMessage));
    });
    request.on('response', (response) => {
      sawResponse = true;
      if (!Number.isInteger(response.statusCode)) {
        stop(
          new Error('The token endpoint returned an invalid HTTP response.')
        );
        return;
      }
      const chunks: Buffer[] = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', stop);
      response.on('aborted', () =>
        stop(new Error('The token response was interrupted.'))
      );
      (response as NodeJS.EventEmitter).once('close', () =>
        reject(new Error('The token response stream closed.'))
      );
      response.on('end', () => {
        try {
          resolve(
            new Response(chunks.length ? Buffer.concat(chunks) : null, {
              status: response.statusCode,
              statusText: response.statusMessage,
            })
          );
        } catch {
          stop(
            new Error('The token endpoint returned an invalid HTTP response.')
          );
        }
      });
    });
    options.signal.addEventListener('abort', abort, { once: true });
    if (options.signal.aborted) {
      abort();
      return;
    }
    try {
      for (const [name, value] of Object.entries(options.headers))
        request.setHeader(name, value);
      request.end(options.body);
    } catch {
      stop(new Error('The token request could not be sent.'));
    }
  });
  return result.finally(() =>
    options.signal.removeEventListener('abort', abort)
  );
}

class ClientCertificateChallenge extends Error {}

/** Electron 26 cannot continue a net.fetch TLS handshake without a client
 * certificate when the server requests one, even when it is optional. */
export async function fetchClientCredentials(
  url: string,
  options: OAuthPostOptions
): Promise<Response> {
  try {
    return await chromiumPost(url, options);
  } catch (error) {
    if (!(error instanceof ClientCertificateChallenge)) throw error;
  }

  // Node fetch does not use Chromium's proxy settings. Only open a direct
  // connection when that is the configured route for this exact endpoint.
  const route = await session.defaultSession.resolveProxy(url);
  options.signal.throwIfAborted();
  if (route.split(';')[0].trim() !== 'DIRECT') {
    throw new Error(
      'The OAuth endpoint requested a TLS client certificate through the configured proxy. Check the proxy or the endpoint’s client certificate requirements.'
    );
  }
  // Node uses normal TLS verification and supplies no client certificate.
  // Keep the original deadline and do not follow a redirect with credentials.
  const response = await fetch(url, { ...options, redirect: 'manual' });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel();
    throw new Error(redirectMessage);
  }
  return response;
}
