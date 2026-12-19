import * as http from 'http';
import * as https from 'https';
import { isIP } from 'net';
import { TLSSocket, type PeerCertificate } from 'tls';
import { session } from 'electron';
import type { RequestSettings } from '../../shared/types';
import { getPublicTlsOptions } from './https-agent-cache';

type ProxySettings = Pick<RequestSettings, 'proxyEnabled' | 'proxyUrl'>;

export interface RequestProxy {
  secure: boolean;
  hostname: string;
  port: number;
  authorization?: string;
}

export function parseRequestProxy(
  settings?: ProxySettings
): RequestProxy | undefined {
  if (!settings?.proxyEnabled) return;
  try {
    const url = new URL(settings.proxyUrl?.trim() || '');
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    const secure = url.protocol === 'https:';
    const proxy: RequestProxy = {
      secure,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: Number(url.port || (secure ? 443 : 80)),
    };
    if (url.username || url.password) {
      const credentials = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
      proxy.authorization = `Basic ${Buffer.from(credentials).toString('base64')}`;
    }
    return proxy;
  } catch {
    // A proxy URL can contain credentials. Never echo it or fall back to a direct connection.
    throw new Error(
      'Invalid proxy URL in Settings. Enter an HTTP or HTTPS proxy URL.'
    );
  }
}

/** Resolve each destination independently, including redirect hops. A failed
 * lookup or an unsupported proxy-only route must never imply DIRECT. */
export async function resolveRequestProxy(
  settings: ProxySettings | undefined,
  target: URL,
  timeoutMs = 0
): Promise<RequestProxy | undefined> {
  if (settings?.proxyEnabled) return parseRequestProxy(settings);
  let timer: NodeJS.Timeout | undefined;
  try {
    const lookup = session.defaultSession
      .resolveProxy(target.href)
      .catch(() => {
        throw new Error(
          'Could not resolve the system proxy. Check your network settings.'
        );
      });
    const routes =
      timeoutMs > 0
        ? await Promise.race([
            lookup,
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new Error('System proxy lookup timed out.')),
                timeoutMs
              );
            }),
          ])
        : await lookup;
    for (const route of routes.split(';')) {
      const directive = route.trim();
      if (directive.toUpperCase() === 'DIRECT') return;
      const match = /^(PROXY|HTTP|HTTPS)\s+(\S+)$/i.exec(directive);
      if (match) {
        const scheme = match[1].toUpperCase() === 'HTTPS' ? 'https' : 'http';
        return parseRequestProxy({
          proxyEnabled: true,
          proxyUrl: `${scheme}://${match[2]}`,
        });
      }
    }
    throw new Error(
      'The system proxy route is unsupported. Configure an HTTP or HTTPS proxy.'
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Node destroys the TLS socket before emitting a failed verification error.
 * Read its public certificate before verification and release it on success. */
export function attachPeerCertificate(
  req: http.ClientRequest,
  proxy?: RequestProxy
): void {
  req.on('socket', (socket) => {
    if (
      !(socket instanceof TLSSocket) ||
      req.reusedSocket ||
      socket.authorized ||
      socket.authorizationError
    )
      return;
    if (proxy) {
      const host =
        isIP(proxy.hostname) === 6 ? `[${proxy.hostname}]` : proxy.hostname;
      const identify = (error: Error & { proxyHost?: string }): void => {
        error.proxyHost = `${host}:${proxy.port}`;
      };
      req.prependOnceListener('error', identify);
      socket.once('secureConnect', () => req.removeListener('error', identify));
    }
    socket.prependOnceListener('secure', () => {
      const cert = socket.getPeerCertificate();
      const attach = (error: Error & { cert?: PeerCertificate }): void => {
        if (cert?.raw) error.cert ??= cert;
      };
      req.prependOnceListener('error', attach);
      socket.once('secureConnect', () => req.removeListener('error', attach));
    });
  });
}

export function takeProxyHeaders(
  proxy: RequestProxy | undefined,
  targetHeaders: http.OutgoingHttpHeaders
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  if (proxy?.authorization)
    headers['Proxy-Authorization'] = proxy.authorization;
  for (const key of Object.keys(targetHeaders)) {
    if (key.toLowerCase() === 'proxy-authorization') {
      headers['Proxy-Authorization'] = targetHeaders[key];
      delete targetHeaders[key];
    }
  }
  return headers;
}

function proxyTls(
  proxy: RequestProxy
): Pick<
  https.AgentOptions,
  'secureContext' | 'servername' | 'rejectUnauthorized'
> {
  if (!proxy.secure) return {};
  // The Host header names the origin, not the TLS peer on this first hop.
  return {
    ...getPublicTlsOptions(),
    servername: isIP(proxy.hostname) ? '' : proxy.hostname,
  };
}

export function forwardViaProxy(
  proxy: RequestProxy,
  target: URL,
  options: http.RequestOptions
): http.RequestOptions {
  const headers = { ...options.headers } as http.OutgoingHttpHeaders;
  if (!Object.keys(headers).some((key) => key.toLowerCase() === 'host')) {
    headers.Host = target.host;
  }
  const authorization = takeProxyHeaders(proxy, headers);
  return {
    ...options,
    ...proxyTls(proxy),
    ...(proxy.secure ? { agent: false } : {}),
    hostname: proxy.hostname,
    port: proxy.port,
    path: target.origin + target.pathname + target.search,
    headers: { ...headers, ...authorization },
  };
}

/** Track CONNECT as the active request until the destination's request takes over. */
export function createProxyTunnel(
  proxy: RequestProxy,
  target: URL,
  options: http.RequestOptions,
  timeoutMs: number,
  onConnected: (options: http.RequestOptions) => void,
  onError: (error: Error) => void
): http.ClientRequest {
  const authority = `${target.hostname}:${target.port || 443}`;
  const headers = { ...options.headers } as http.OutgoingHttpHeaders;
  const transport = proxy.secure ? https : http;
  const connect = transport.request({
    ...proxyTls(proxy),
    hostname: proxy.hostname,
    port: proxy.port,
    method: 'CONNECT',
    path: authority,
    headers: { Host: authority, ...takeProxyHeaders(proxy, headers) },
    agent: false,
  });
  if (proxy.secure) attachPeerCertificate(connect, proxy);
  connect.on('error', onError);
  if (timeoutMs > 0) {
    const timer = setTimeout(() => {
      connect.destroy(
        new Error(`Proxy tunnel timed out after ${timeoutMs / 1000}s`)
      );
    }, timeoutMs);
    connect.once('close', () => clearTimeout(timer));
  }
  connect.once('connect', (response, socket, head) => {
    if (connect.destroyed) {
      socket.destroy();
      return;
    }
    const status = response.statusCode || 0;
    if (status < 200 || status >= 300) {
      socket.destroy();
      const hint = status === 407 ? ' Check the proxy credentials.' : '';
      onError(
        Object.assign(
          new Error(`Proxy CONNECT failed (HTTP ${status}).${hint}`),
          {
            code: 'ERR_PROXY_CONNECT',
            statusCode: status,
          }
        )
      );
      return;
    }
    try {
      if (head.length) socket.unshift(head);
      // Reuse only the destination TLS configuration. The cached agent's
      // pool might contain a direct connection that would bypass the proxy.
      const agent = new https.Agent({
        ...(options.agent instanceof https.Agent ? options.agent.options : {}),
        socket,
        servername:
          options.hostname && !isIP(options.hostname) ? options.hostname : '',
        keepAlive: false,
        maxCachedSessions: 0,
      });
      onConnected({ ...options, headers, agent });
    } catch (error) {
      socket.destroy();
      onError(error as Error);
    }
  });
  return connect;
}
