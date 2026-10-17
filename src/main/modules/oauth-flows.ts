import { BrowserWindow } from 'electron';
import { randomBytes, createHash } from 'crypto';
import { OAuthConfig, OAuthTokenResponse } from '../../shared/types';
import { oauthHttp, tokenRequest, validateOAuthConfig } from './oauth-http';

const cancelled = (): Error => new Error('OAuth flow cancelled by user');

export async function authorizationCodeFlow(
  config: OAuthConfig,
  signal: AbortSignal,
  timeoutMs?: number
): Promise<OAuthTokenResponse> {
  validateOAuthConfig(config, true);
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const url = new URL(config.authUrl);
  const params = {
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: config.scope || '',
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  };
  Object.entries(params).forEach(([key, value]) =>
    url.searchParams.set(key, value)
  );
  const redirect = new URL(config.redirectUri);
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      width: 500,
      height: 600,
      show: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    let settled = false;
    let exchanging = false;
    const finish = (error?: Error, token?: OAuthTokenResponse): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (!win.isDestroyed()) win.close();
      if (error) reject(error);
      else resolve(token!);
    };
    const onAbort = (): void => finish(cancelled());
    const timer = setTimeout(
      () =>
        finish(new Error('OAuth authorization timeout. Please sign in again.')),
      300_000
    );
    signal.addEventListener('abort', onAbort, { once: true });
    win.on('closed', () =>
      finish(new Error('OAuth authentication cancelled: window was closed'))
    );
    const onNavigation = async (
      event: { preventDefault: () => void },
      destination: string
    ): Promise<void> => {
      let callback: URL;
      try {
        callback = new URL(destination);
      } catch {
        return;
      }
      if (
        callback.origin !== redirect.origin ||
        callback.pathname !== redirect.pathname
      )
        return;
      event.preventDefault();
      if (settled || exchanging) return;
      exchanging = true;
      try {
        if (callback.searchParams.get('state') !== state)
          throw new Error('Invalid state parameter');
        if (callback.searchParams.get('error'))
          throw new Error(`OAuth error: ${callback.searchParams.get('error')}`);
        const code = callback.searchParams.get('code');
        if (!code) throw new Error('No authorization code received');
        const token = await tokenRequest(
          config,
          new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: config.redirectUri,
            code_verifier: verifier,
          }),
          signal,
          timeoutMs
        );
        finish(undefined, token);
      } catch (error) {
        finish(
          error instanceof Error
            ? error
            : new Error('OAuth authorization failed')
        );
      }
    };
    win.webContents.on('will-navigate', onNavigation);
    win.webContents.on('will-redirect', onNavigation);
    if (signal.aborted) {
      onAbort();
      return;
    }
    void win
      .loadURL(url.toString())
      .catch(() =>
        finish(new Error('Could not open the OAuth authorization page.'))
      );
  });
}

function waitForPoll(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(cancelled());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

export async function deviceCodeFlow(
  config: OAuthConfig,
  signal: AbortSignal,
  timeoutMs?: number
): Promise<OAuthTokenResponse> {
  validateOAuthConfig(config, true);
  const deviceUrl = new URL(config.authUrl);
  deviceUrl.pathname = deviceUrl.pathname.replace(/\/authorize\/?$/, '/device');
  const data = await oauthHttp(
    deviceUrl.toString(),
    new URLSearchParams({
      client_id: config.clientId,
      scope: config.scope || '',
    }),
    signal,
    async (response) => {
      if (!response.ok)
        throw new Error(`Device code request failed: ${response.status}`);
      return (await response.json()) as Record<string, unknown>;
    },
    {},
    timeoutMs
  );
  if (
    typeof data?.device_code !== 'string' ||
    typeof data.user_code !== 'string' ||
    typeof data.verification_uri !== 'string'
  )
    throw new Error(
      'The authorization server returned an invalid device code response.'
    );
  const escape = (value: string): string =>
    value.replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c]!
    );
  const win = new BrowserWindow({
    width: 400,
    height: 300,
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) controller.abort();
  win.on('closed', onAbort);
  let interval = Math.max(1, Number(data.interval) || 5) * 1000;
  const lifetime = Number(data.expires_in);
  const deadline =
    Date.now() +
    (Number.isFinite(lifetime) && lifetime > 0 ? lifetime * 1000 : 300_000);
  try {
    await win.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(`<html><body style="font-family:Arial;padding:20px;text-align:center"><h2>Device Authorization</h2><p>To complete authentication, visit:</p><p>${escape(data.verification_uri)}</p><p>And enter this code:</p><h1>${escape(data.user_code)}</h1></body></html>`)}`
    );
    while (Date.now() < deadline) {
      await waitForPoll(
        Math.min(interval, deadline - Date.now()),
        controller.signal
      );
      if (Date.now() >= deadline) break;
      try {
        return await tokenRequest(
          config,
          new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
            device_code: data.device_code,
          }),
          controller.signal,
          timeoutMs
        );
      } catch (error) {
        if (controller.signal.aborted) throw cancelled();
        const message = error instanceof Error ? error.message : '';
        if (message.includes('slow_down')) interval += 5000;
        else if (!message.includes('authorization_pending')) throw error;
      }
    }
    throw new Error('Device authorization timeout. Please try again.');
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (!win.isDestroyed()) win.close();
  }
}
