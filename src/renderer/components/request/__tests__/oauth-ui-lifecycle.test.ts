/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UIHelpers } from '../UIHelpers';
import { OAuth2UIRenderer } from '../OAuth2UIRenderer';
import { VariableResolver } from '../VariableResolver';

function render(): UIHelpers {
  document.body.innerHTML = '<div id="auth-config"></div>';
  new OAuth2UIRenderer().renderHTML(document.getElementById('auth-config')!);
  return new UIHelpers();
}

describe('OAuth UI lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it('does not mark long-lived tokens expired because the browser timer overflows', async () => {
    vi.useFakeTimers();
    const helpers = render();
    helpers.updateTokenInfo({
      accessToken: 'dummy',
      expiresAt: new Date(Date.now() + 40 * 86400_000).toISOString(),
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(document.getElementById('oauth-token-status')?.textContent).toBe(
      'Valid'
    );
    await vi.advanceTimersByTimeAsync(2_147_483_647);
    expect(document.getElementById('oauth-token-status')?.textContent).toBe(
      'Valid'
    );
    await vi.advanceTimersByTimeAsync(40 * 86400_000 - 2_147_483_647);
    expect(document.getElementById('oauth-token-status')?.textContent).toBe(
      'Expired'
    );
  });
  it('clears the old expiry timer with the token', async () => {
    vi.useFakeTimers();
    const helpers = render();
    helpers.updateTokenInfo({
      accessToken: 'dummy',
      expiresAt: new Date(Date.now() + 1000).toISOString(),
    });
    helpers.clearTokenInfo();
    expect(vi.getTimerCount()).toBe(0);
    expect(document.getElementById('oauth-token-info')?.style.display).toBe(
      'none'
    );
  });
  it('shows the authorization URL for device grants and hides the redirect URI', () => {
    render();
    new OAuth2UIRenderer().toggleGrantTypeFields('device_code');
    expect(
      (document.querySelector('.oauth-auth-code-fields') as HTMLElement).style
        .display
    ).toBe('block');
    expect(
      (
        document
          .querySelector('[data-field="redirectUri"]')
          ?.closest('.oauth-field') as HTMLElement
      ).style.display
    ).toBe('none');
  });
  it('resolves nested credentials with the same precedence for manual and automatic fetching', async () => {
    render();
    const log = vi.spyOn(console, 'log');
    Object.assign(window, {
      restbro: {
        store: {
          get: vi.fn().mockResolvedValue({
            activeEnvironmentId: 'env',
            environments: [{ id: 'env', variables: { secret: 'env-secret' } }],
            globals: { variables: {} },
            collections: [],
            openTabs: [
              {
                request: {
                  id: 'A',
                  variables: { secret: '{{nested}}', nested: 'local-secret' },
                },
              },
            ],
          }),
        },
      },
    });
    const resolver = new VariableResolver();
    const config = { clientSecret: '{{secret}}', scope: '{{scope:read}}' };
    expect(
      await resolver.resolveConfig(config, undefined, undefined, 'A')
    ).toEqual({ clientSecret: 'local-secret', scope: 'read' });
    expect(
      await resolver.resolveConfig(config, undefined, {
        secret: 'automatic-secret',
      })
    ).toEqual({ clientSecret: 'automatic-secret', scope: 'read' });
    expect(log).not.toHaveBeenCalled();
  });
});
