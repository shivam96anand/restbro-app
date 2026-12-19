import { confirmUnverifiedSend } from './confirm-unverified-send';
import * as http from 'http';
import * as https from 'https';
import { isIP } from 'net';
import type {
  ApiRequest,
  ApiResponse,
  RequestSettings,
} from '../../shared/types';
import { DEFAULT_MAX_RESPONSE_BYTES } from '../../shared/constants';
import { readHttpResponse } from './http-response';
import { getRequestTlsOptions } from './https-agent-cache';
import { sendLocalhostRequest } from './localhost-connection';
import { RequestBuilder } from './request-builder';
import { RequestErrorFormatter } from './request-error-formatter';
import {
  attachPeerCertificate,
  createProxyTunnel,
  forwardViaProxy,
  resolveRequestProxy,
  takeProxyHeaders,
  type RequestProxy,
} from './request-proxy';

interface TransportOptions {
  request: ApiRequest;
  target: URL;
  settings?: RequestSettings;
  proxy?: RequestProxy;
  timeoutMs: number;
  startTime: number;
  signal: AbortSignal;
  rejectNetworkErrors?: boolean;
}

function redirectRequest(
  request: ApiRequest,
  target: URL,
  next: URL,
  status: number,
  hasBody: boolean
): ApiRequest | undefined {
  if (
    !['http:', 'https:'].includes(next.protocol) ||
    next.username ||
    next.password
  )
    return;
  const switchToGet = status === 303 && request.method !== 'HEAD';
  const method = switchToGet ? 'GET' : request.method;
  if (target.origin !== next.origin) {
    // Never replay a payload to another origin. Let callers inspect the
    // redirect response when following it would require such a replay.
    if ((method !== 'GET' && method !== 'HEAD') || (hasBody && !switchToGet))
      return;
    // A fresh request cannot inherit cookies, API keys, client identity,
    // or a certificate verification exception from the original origin.
    return {
      id: request.id,
      name: request.name,
      method,
      url: next.href,
      headers: {},
    };
  }
  return {
    ...request,
    url: next.href,
    method,
    body: switchToGet ? undefined : request.body,
  };
}

export function sendHttpRequest(input: TransportOptions): Promise<ApiResponse> {
  const { settings, timeoutMs, startTime, signal } = input;
  const followRedirects =
    !input.request.allowInsecureTls && (settings?.followRedirects ?? true);
  const maxRedirects = settings?.maxRedirects ?? 10;
  const maxResponseSize =
    settings?.maxResponseSizeBytes ?? DEFAULT_MAX_RESPONSE_BYTES;

  return new Promise((resolve, reject) => {
    let active: http.ClientRequest | undefined;
    let settled = false;
    const cancel = (): void => {
      if (settled) return;
      settled = true;
      // Settle before destroying the socket, which can emit an error synchronously.
      signal.removeEventListener('abort', cancel);
      reject(new DOMException('Request cancelled by user', 'AbortError'));
      active?.destroy();
    };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) return cancel();
    const complete = (response: ApiResponse): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', cancel);
      resolve(response);
    };
    const fail = (
      status: number,
      statusText: string,
      body: string,
      proxyResponse = false,
      failure: ApiResponse['clientFailure'] = 'network'
    ): void => {
      const timestamp = Date.now();
      complete({
        status,
        clientFailure: failure,
        ...(status === 495 && !proxyResponse ? { certificateError: true } : {}),
        statusText,
        body,
        timestamp,
        headers: { 'Content-Type': 'application/json' },
        time: timestamp - startTime,
        size: Buffer.byteLength(body),
      });
    };

    const dispatch = async (
      request: ApiRequest,
      target: URL,
      hops: number
    ): Promise<void> => {
      const onError = (error: NodeJS.ErrnoException): void => {
        if (settled) return;
        if (input.rejectNetworkErrors) {
          settled = true;
          signal.removeEventListener('abort', cancel);
          reject(error);
          return;
        }
        fail(
          RequestErrorFormatter.getErrorStatusCode(error),
          RequestErrorFormatter.getErrorTitle(error),
          RequestErrorFormatter.formatNetworkError(error, target.href),
          error.code === 'ERR_PROXY_CONNECT',
          error.code === 'ETIMEDOUT' || error.message?.includes('timed out')
            ? 'timeout'
            : 'network'
        );
      };
      try {
        if (target.protocol !== 'http:' && target.protocol !== 'https:') {
          throw new Error('Only HTTP and HTTPS URLs are supported.');
        }
        if (request.allowInsecureTls === true) {
          if (target.protocol !== 'https:')
            throw new Error(
              'Skipping TLS verification only applies to HTTPS requests.'
            );
          if (!(await confirmUnverifiedSend(target))) {
            cancel();
            return;
          }
          if (settled) return;
        }
        const proxy =
          input.proxy ??
          (await resolveRequestProxy(settings, target, timeoutMs));
        if (settled) return;
        const secure = target.protocol === 'https:';
        const transport = secure || proxy?.secure ? https : http;
        const hostname = target.hostname.replace(/^\[|\]$/g, '');
        const tls = secure ? await getRequestTlsOptions(request, target) : {};
        if (settled) return;

        const { bodyData, contentType } = RequestBuilder.buildBody(request);
        const headers = RequestBuilder.addDefaultHeaders(
          RequestBuilder.buildHeaders(request),
          bodyData,
          contentType
        );
        if (!proxy) takeProxyHeaders(undefined, headers);
        const hasEncoding = Object.keys(headers).some(
          (key) => key.toLowerCase() === 'accept-encoding'
        );
        if (!hasEncoding) {
          headers['Accept-Encoding'] = 'gzip, deflate, br';
        }
        const options: https.RequestOptions = {
          hostname,
          port: target.port || (secure ? 443 : 80),
          path: target.pathname + target.search,
          method: request.method,
          headers,
          ...tls,
          ...(secure ? { servername: isIP(hostname) ? '' : hostname } : {}),
        };

        const onResponse = (res: http.IncomingMessage): void => {
          if (settled) {
            res.resume();
            return;
          }
          const status = res.statusCode ?? 0;
          if (
            followRedirects &&
            [301, 302, 303, 307, 308].includes(status) &&
            res.headers.location
          ) {
            let next: URL;
            try {
              next = new URL(res.headers.location, target);
            } catch {
              res.resume();
              onError(
                new Error('The server returned an invalid redirect URL.')
              );
              return;
            }
            const redirected = redirectRequest(
              request,
              target,
              next,
              status,
              !!bodyData
            );
            if (redirected) {
              res.resume();
              if (hops >= maxRedirects) {
                const title = 'Too Many Redirects';
                fail(
                  0,
                  title,
                  JSON.stringify(
                    {
                      error: title,
                      message: `Exceeded maximum of ${maxRedirects} redirects`,
                      url: target.href,
                      redirectCount: hops,
                      timestamp: new Date().toISOString(),
                    },
                    null,
                    2
                  )
                );
                return;
              }
              void dispatch(redirected, next, hops + 1);
              return;
            }
          }
          readHttpResponse(
            res,
            request.method,
            startTime,
            maxResponseSize,
            complete,
            onError
          );
        };

        const send = (
          connection: http.RequestOptions,
          handleError: (error: Error) => void
        ): void => {
          if (settled) return;
          const req = transport.request(connection, onResponse);
          active = req;
          if (secure || proxy?.secure)
            attachPeerCertificate(req, secure ? undefined : proxy);
          req.on('error', handleError);
          if (timeoutMs > 0) {
            req.setTimeout(timeoutMs, () => {
              req.destroy(
                new Error(`Request timed out after ${timeoutMs / 1000}s`)
              );
            });
          }
          if (bodyData) req.write(bodyData);
          req.end();
        };

        if (proxy && secure) {
          active = createProxyTunnel(
            proxy,
            target,
            options,
            timeoutMs,
            (tunnel) => send(tunnel, onError),
            onError
          );
          active.end();
        } else if (proxy) {
          send(forwardViaProxy(proxy, target, options), onError);
        } else if (target.hostname === 'localhost') {
          sendLocalhostRequest(options, send, onError);
        } else {
          send(options, onError);
        }
      } catch (error) {
        onError(error as Error);
      }
    };
    void dispatch(input.request, input.target, 0);
  });
}
