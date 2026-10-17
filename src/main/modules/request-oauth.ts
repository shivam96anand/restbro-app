import {
  ApiRequest,
  OAuthConfig,
  OAuthOperationOptions,
} from '../../shared/types';
import { getOAuthTokenState } from '../../shared/oauth-token-state';
import { applyOAuthToken } from '../../shared/oauth-token-config';
import { oauthManager } from './oauth';

/** Shared by ordinary requests and load-test workers; never send a stale token. */
export async function ensureRequestOAuth(
  request: ApiRequest,
  options?: OAuthOperationOptions
): Promise<ApiRequest> {
  if (
    request.auth?.type !== 'oauth2' ||
    getOAuthTokenState(request.auth.config) === 'reusable'
  )
    return request;
  const config = request.auth.config as unknown as OAuthConfig;
  const context = options || { requestId: request.id };
  let refreshed = false;
  let result;
  if (config.refreshToken) {
    result = await oauthManager.refreshToken(config, context);
    refreshed = result.success;
    if (
      !result.success &&
      !/invalid_grant|expired_token/i.test(result.error || '')
    )
      throw new Error(result.error || 'OAuth token refresh failed.');
  }
  if (!refreshed) result = await oauthManager.startFlow(config, context);
  if (!result?.success || !result.data)
    throw new Error(result?.error || 'Failed to obtain OAuth token.');
  const updated = applyOAuthToken(request.auth.config, result.data, refreshed);
  if (getOAuthTokenState(updated, { skewMs: 0 }) === 'expired')
    throw new Error(
      'The authorization server returned an already expired token.'
    );
  return { ...request, auth: { ...request.auth, config: updated } };
}
