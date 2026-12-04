import { net } from 'electron';
import { OAuthConfig, OAuthTokenResponse } from '../../shared/types';
import {
  fetchClientCredentials,
  OAuthPostOptions,
} from './oauth-client-credentials-http';

export const OAUTH_HTTP_TIMEOUT_MS = 30_000;
const formEncode = (value: string): string =>
  new URLSearchParams({ value }).toString().slice(6);

function basicCredentials(config: OAuthConfig): string {
  const id = config.clientId;
  const secret = config.clientSecret || '';
  // Postman's Basic auth sends the original UTF-8 values. Existing Restbro
  // requests use RFC 6749 §2.3.1 form encoding and trim pasted credentials.
  const pair =
    config.credentials === 'basic'
      ? `${id}:${secret}`
      : `${formEncode(id.trim())}:${formEncode(secret.trim())}`;
  return Buffer.from(pair, 'utf8').toString('base64');
}

export function validateOAuthConfig(
  config: OAuthConfig,
  interactive = false
): void {
  for (const field of [
    'tokenUrl',
    'clientId',
    'clientSecret',
    'scope',
    'resource',
    'audience',
    ...(interactive ? (['authUrl', 'redirectUri'] as const) : []),
  ] as const) {
    const value = config[field];
    if (value?.includes('{{'))
      throw new Error(
        `Unresolved OAuth variable in ${field}. Check your environment and request variables.`
      );
  }
  if (!config.clientId?.trim()) throw new Error('OAuth Client ID is required.');
  validateUrl(config.tokenUrl, 'Token URL');
  if (interactive) validateUrl(config.authUrl, 'Authorization URL');
  if (interactive && config.grantType === 'authorization_code')
    validateUrl(config.redirectUri, 'Redirect URI');
}

function validateUrl(value: string, label: string): void {
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new Error();
  } catch {
    throw new Error(`OAuth ${label} must be a valid HTTP or HTTPS URL.`);
  }
}

/** Redact endpoint echoes as well as locally-known credentials. */
export function redactOAuthError(message: string, config: OAuthConfig): string {
  let safe = message.replace(
    /("(?:access_token|refresh_token|client_secret)"\s*:\s*")[^"]*/gi,
    '$1<REDACTED>'
  );
  if (config.clientId && config.clientSecret && config.credentials !== 'body')
    safe = safe.split(basicCredentials(config)).join('<REDACTED>');
  const values = [
    config.clientSecret,
    config.accessToken,
    config.refreshToken,
  ].filter((v): v is string => !!v);
  for (const value of values.sort((a, b) => b.length - a.length)) {
    for (const variant of [value, encodeURIComponent(value), formEncode(value)])
      safe = safe.split(variant).join('<REDACTED>');
  }
  return safe;
}

/** A deadline covers the complete exchange, including reading the response body. */
export async function oauthHttp<T>(
  url: string,
  params: URLSearchParams,
  signal: AbortSignal,
  read: (response: Response) => Promise<T>,
  headers: Record<string, string> = {},
  timeoutMs = OAUTH_HTTP_TIMEOUT_MS,
  clientCredentials = false
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => {
      controller.abort();
      reject(new Error('OAuth flow cancelled by user'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    timer = setTimeout(() => {
      controller.abort();
      reject(
        new Error(
          'OAuth token request timeout. Check the token endpoint and your network.'
        )
      );
    }, timeoutMs);
  });
  try {
    if (signal.aborted) throw new Error('OAuth flow cancelled by user');
    const options: OAuthPostOptions = {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body: params.toString(),
      signal: controller.signal,
    };
    const request =
      clientCredentials && new URL(url).protocol === 'https:'
        ? fetchClientCredentials(url, options)
        : net.fetch(url, options);
    return await Promise.race([request.then(read), interrupted]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

export async function tokenRequest(
  config: OAuthConfig,
  params: URLSearchParams,
  signal: AbortSignal,
  timeoutMs?: number
): Promise<OAuthTokenResponse> {
  validateOAuthConfig(config);
  const headers: Record<string, string> = {};
  const legacyBasic =
    config.credentials !== 'basic' && config.credentials !== 'body';
  const clientId = legacyBasic ? config.clientId.trim() : config.clientId;
  const secret = legacyBasic
    ? config.clientSecret?.trim()
    : config.clientSecret;
  if (config.credentials === 'body' || !secret) {
    params.set('client_id', clientId);
    if (secret) params.set('client_secret', secret);
  } else {
    headers.Authorization = `Basic ${basicCredentials(config)}`;
  }
  for (const field of ['scope', 'resource', 'audience'] as const) {
    if (config[field]?.trim()) params.set(field, config[field]!.trim());
  }
  try {
    return await oauthHttp(
      config.tokenUrl,
      params,
      signal,
      async (response) => {
        if (!response.ok) {
          const body = (await response.text()).slice(0, 2000);
          throw new Error(
            `Token request failed: ${response.status} ${response.statusText} - ${body}`
          );
        }
        let data: Record<string, unknown>;
        try {
          data = (await response.json()) as Record<string, unknown>;
        } catch {
          throw new Error(
            'The authorization server returned invalid JSON. Check the Token URL.'
          );
        }
        if (!data || typeof data !== 'object')
          throw new Error(
            'The authorization server returned an invalid token response.'
          );
        if (data.error)
          throw new Error(
            `OAuth error: ${data.error} - ${data.error_description || ''}`
          );
        if (typeof data.access_token !== 'string' || !data.access_token.trim())
          throw new Error('The authorization server returned no access token.');
        const lifetime =
          data.expires_in === undefined ? undefined : Number(data.expires_in);
        if (
          lifetime !== undefined &&
          ((typeof data.expires_in !== 'number' &&
            typeof data.expires_in !== 'string') ||
            data.expires_in === null ||
            (typeof data.expires_in === 'string' && !data.expires_in.trim()) ||
            !Number.isFinite(lifetime) ||
            lifetime < 0 ||
            Date.now() + lifetime * 1000 > 8640000000000000)
        )
          throw new Error(
            'The authorization server returned an invalid token lifetime.'
          );
        return {
          accessToken: data.access_token,
          refreshToken:
            typeof data.refresh_token === 'string'
              ? data.refresh_token
              : undefined,
          expiresIn: lifetime,
          issuedAt: new Date().toISOString(),
          tokenType:
            typeof data.token_type === 'string' ? data.token_type : 'Bearer',
          scope: typeof data.scope === 'string' ? data.scope : undefined,
        };
      },
      headers,
      timeoutMs,
      config.grantType === 'client_credentials'
    );
  } catch (error) {
    throw new Error(
      redactOAuthError(
        error instanceof Error ? error.message : 'OAuth token request failed',
        config
      )
    );
  }
}
