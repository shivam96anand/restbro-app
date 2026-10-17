import { createHash } from 'crypto';
import {
  OAuthConfig,
  OAuthOperationOptions,
  OAuthResult,
  OAuthTokenResponse,
} from '../../shared/types';
import { getOAuthTokenState } from '../../shared/oauth-token-state';
import { authorizationCodeFlow, deviceCodeFlow } from './oauth-flows';
import {
  tokenRequest,
  redactOAuthError,
  OAUTH_HTTP_TIMEOUT_MS,
} from './oauth-http';

interface Operation {
  controller: AbortController;
  promise: Promise<OAuthResult>;
  consumers: Set<{ requestId?: string; cancel: () => void }>;
}

export class OAuthManager {
  private operations = new Map<string, Operation>();
  // A rotated refresh token may be shared by multiple saved requests. Reuse
  // the completed rotation briefly instead of submitting the consumed token.
  private rotations = new Map<string, { result: OAuthResult; until: number }>();

  cancelAll(requestId?: string): { cancelled: boolean } {
    let cancelled = false;
    for (const operation of this.operations.values()) {
      for (const consumer of [...operation.consumers]) {
        if (requestId === undefined || consumer.requestId === requestId) {
          cancelled = true;
          consumer.cancel();
        }
      }
    }
    return { cancelled };
  }

  async startFlow(
    config: OAuthConfig,
    options?: OAuthOperationOptions
  ): Promise<OAuthResult> {
    return this.run(config, options, false, async (signal, timeoutMs) => {
      switch (config.grantType) {
        case 'authorization_code':
          return authorizationCodeFlow(config, signal, timeoutMs);
        case 'device_code':
          return deviceCodeFlow(config, signal, timeoutMs);
        case 'client_credentials':
          return tokenRequest(
            config,
            new URLSearchParams({ grant_type: 'client_credentials' }),
            signal,
            timeoutMs
          );
        default:
          throw new Error(`Unsupported grant type: ${config.grantType}`);
      }
    });
  }

  async refreshToken(
    config: OAuthConfig,
    options?: OAuthOperationOptions
  ): Promise<OAuthResult> {
    if (!config.refreshToken)
      return { success: false, error: 'No refresh token available' };
    return this.run(config, options, true, (signal, timeoutMs) =>
      tokenRequest(
        config,
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: config.refreshToken!,
        }),
        signal,
        timeoutMs
      )
    );
  }

  getTokenInfo(config: OAuthConfig): { isValid: boolean; expiresIn?: number } {
    const state = getOAuthTokenState(config, { skewMs: 0 });
    const expiry = Date.parse(config.expiresAt || '');
    return {
      isValid: state === 'reusable',
      ...(Number.isFinite(expiry) && {
        expiresIn: Math.max(0, Math.floor((expiry - Date.now()) / 1000)),
      }),
    };
  }

  private run(
    config: OAuthConfig,
    options: OAuthOperationOptions | undefined,
    refresh: boolean,
    work: (
      signal: AbortSignal,
      timeoutMs: number
    ) => Promise<OAuthTokenResponse>
  ): Promise<OAuthResult> {
    const timeoutMs =
      options?.timeoutMs &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? Math.min(options.timeoutMs, 300_000)
        : OAUTH_HTTP_TIMEOUT_MS;
    const key = createHash('sha256')
      .update(JSON.stringify({ refresh, config, timeoutMs }))
      .digest('hex');
    const rotation = this.rotations.get(key);
    if (
      refresh &&
      rotation &&
      rotation.until > Date.now() &&
      rotation.result.data?.accessToken !== config.accessToken
    )
      return Promise.resolve(rotation.result);
    this.rotations.delete(key);
    let operation = this.operations.get(key);
    if (!operation) {
      operation = {
        controller: new AbortController(),
        consumers: new Set(),
        promise: Promise.resolve({ success: false }),
      };
      const current = operation;
      current.promise = Promise.resolve()
        .then(() => {
          if (current.controller.signal.aborted)
            throw new Error('OAuth flow cancelled by user');
          return work(current.controller.signal, timeoutMs);
        })
        .then((data): OAuthResult => ({ success: true, data }))
        .catch(
          (error): OAuthResult => ({
            success: false,
            error: redactOAuthError(
              error instanceof Error ? error.message : 'OAuth flow failed',
              config
            ),
          })
        )
        .then((result) => {
          if (this.operations.get(key) === current) this.operations.delete(key);
          if (refresh && result.success && !current.controller.signal.aborted) {
            const ttl = Math.min(
              60_000,
              Math.max(0, (result.data?.expiresIn ?? 60) * 1000 - 1000)
            );
            this.rotations.set(key, { result, until: Date.now() + ttl });
            if (this.rotations.size > 100)
              this.rotations.delete(this.rotations.keys().next().value!);
          }
          current.controller.abort();
          return result;
        });
      this.operations.set(key, current);
    }
    const current = operation;
    return new Promise((resolve) => {
      const consumer = {
        requestId: options?.requestId,
        cancel: (): void => {
          current.consumers.delete(consumer);
          resolve({ success: false, error: 'OAuth flow cancelled by user' });
          if (!current.consumers.size) {
            current.controller.abort();
            if (this.operations.get(key) === current)
              this.operations.delete(key);
          }
        },
      };
      current.consumers.add(consumer);
      void current.promise.then((result) => {
        current.consumers.delete(consumer);
        resolve(result);
      });
    });
  }
}

export const oauthManager = new OAuthManager();
