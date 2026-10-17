import { OAuthTokenResponse } from './types';

/** Keep credentials as templates; replace only the token metadata. */
export function applyOAuthToken(
  config: Record<string, string>,
  token: OAuthTokenResponse,
  refreshed = false
): Record<string, string> {
  if (!token.accessToken?.trim()) {
    throw new Error('The authorization server returned no access token.');
  }
  const updated = { ...config };
  delete updated.expiresAt;
  if (!refreshed) delete updated.refreshToken;
  updated.accessToken = token.accessToken;
  updated.issuedAt = token.issuedAt || new Date().toISOString();
  if (token.refreshToken) updated.refreshToken = token.refreshToken;
  if (token.expiresIn !== undefined) {
    if (!Number.isFinite(token.expiresIn) || token.expiresIn < 0) {
      throw new Error(
        'The authorization server returned an invalid token lifetime.'
      );
    }
    updated.expiresAt = new Date(
      Date.parse(updated.issuedAt) + token.expiresIn * 1000
    ).toISOString();
  }
  return updated;
}
