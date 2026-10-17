import { describe, expect, it } from 'vitest';
import { applyOAuthToken } from '../oauth-token-config';
import { getOAuthTokenState } from '../oauth-token-state';

const config = {
  clientSecret: '{{secret}}',
  accessToken: 'old-access',
  refreshToken: 'old-refresh',
  expiresAt: '2000-01-01',
};
const issuedAt = '2026-10-03T10:00:00.000Z';

describe('OAuth token metadata', () => {
  it('retains rotated refresh tokens and preserves credential templates', () => {
    const updated = applyOAuthToken(
      config,
      {
        accessToken: 'new',
        refreshToken: 'rotated',
        expiresIn: 60,
        issuedAt,
        tokenType: 'Bearer',
      },
      true
    );
    expect(updated).toMatchObject({
      clientSecret: '{{secret}}',
      refreshToken: 'rotated',
      expiresAt: '2026-10-03T10:01:00.000Z',
    });
    expect(config.accessToken).toBe('old-access');
  });
  it('retains an existing refresh token only for a refresh grant', () => {
    expect(
      applyOAuthToken(config, { accessToken: 'new', tokenType: 'Bearer' }, true)
        .refreshToken
    ).toBe('old-refresh');
    const generated = applyOAuthToken(config, {
      accessToken: 'new',
      tokenType: 'Bearer',
    });
    expect(generated.refreshToken).toBeUndefined();
    expect(generated.expiresAt).toBeUndefined();
  });
  it('reuses a freshly issued short-lived token until it nears its actual expiry', () => {
    const updated = applyOAuthToken(config, {
      accessToken: 'new',
      expiresIn: 10,
      issuedAt,
      tokenType: 'Bearer',
    });
    expect(getOAuthTokenState(updated, { now: Date.parse(issuedAt) })).toBe(
      'reusable'
    );
    expect(
      getOAuthTokenState(updated, { now: Date.parse(issuedAt) + 9500 })
    ).toBe('expiring');
  });
});
