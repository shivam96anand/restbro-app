/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthConfigManager } from '../AuthConfigManager';
import { OAuth2Manager } from '../OAuth2Manager';
import { UIHelpers } from '../UIHelpers';
import { VariableResolver } from '../VariableResolver';

describe('OAuth client secret reveal', () => {
  const updates = vi.fn();
  let auth: AuthConfigManager;
  let getStore: ReturnType<typeof vi.fn>;

  const input = (): HTMLInputElement =>
    document.querySelector<HTMLInputElement>('#oauth-client-secret')!;
  const preview = (): HTMLElement =>
    document.getElementById('oauth-secret-preview')!;
  const eye = (): HTMLButtonElement =>
    document.querySelector<HTMLButtonElement>('#oauth-eye-button')!;
  const load = (clientSecret: string, requestId = 'A'): void =>
    auth.load(
      { type: 'oauth2', config: { clientSecret } },
      undefined,
      requestId
    );
  const reveal = async (): Promise<void> => {
    eye().click();
    await vi.waitFor(() => expect(preview().hidden).toBe(false));
  };

  beforeEach(() => {
    updates.mockClear();
    document.body.innerHTML =
      '<div id="auth-section"><select id="auth-type"><option value="oauth2">OAuth</option></select><div id="auth-config"></div></div>';
    getStore = vi.fn().mockResolvedValue({
      activeEnvironmentId: 'env',
      environments: [
        {
          id: 'env',
          name: 'Env',
          variables: { CLIENT_SECRET: 'dummy-env', EMPTY: '' },
          variableSecrets: { CLIENT_SECRET: true },
        },
      ],
      globals: { variables: { CLIENT_SECRET: 'dummy-global' } },
      collections: [],
      openTabs: [],
    });
    Object.assign(window, { restbro: { store: { get: getStore } } });
    const helpers = new UIHelpers();
    const manager = new OAuth2Manager(updates, new VariableResolver(), helpers);
    auth = new AuthConfigManager(updates, manager, helpers);
    auth.setup();
  });

  it('shows and hides the resolved secret without changing the saved template', async () => {
    load('{{@env.CLIENT_SECRET}}');
    await reveal();
    expect(preview().textContent).toBe('dummy-env');
    expect(eye().title).toBe('Hide secret');
    expect(input().value).toBe('{{CLIENT_SECRET}}');

    eye().click();
    expect(preview().hidden).toBe(true);
    expect(preview().textContent).toBe('');
    expect(eye().title).toBe('Show secret');
    expect(updates).not.toHaveBeenCalled();
  });

  it('unmasks a literal secret in place', () => {
    load('dummy-literal');
    eye().click();
    expect(input().type).toBe('text');
    expect(preview().hidden).toBe(true);
    eye().click();
    expect(input().type).toBe('password');
    expect(getStore).not.toHaveBeenCalled();
  });

  it.each([
    ['{{MISSING}}', 'Variable is not defined'],
    ['{{EMPTY}}', 'Value is empty'],
  ])('explains why %s has nothing to show', async (template, message) => {
    load(template);
    await reveal();
    expect(preview().textContent).toBe(message);
  });

  it.each([
    ['editing the field', () => input().dispatchEvent(new Event('input'))],
    [
      'an environment change',
      () =>
        document.dispatchEvent(
          new CustomEvent('environment-tokens-invalidated')
        ),
    ],
    ['switching requests', () => load('{{CLIENT_SECRET}}', 'B')],
  ])('removes a revealed secret after %s', async (_name, act) => {
    load('{{CLIENT_SECRET}}');
    await reveal();
    act();
    expect(preview().hidden).toBe(true);
    expect(document.body.textContent).not.toContain('dummy-env');
    expect(eye().title).toBe('Show secret');
  });

  it('drops a reveal that resolves after the environment changed', async () => {
    let finish!: (state: unknown) => void;
    const state = await getStore();
    getStore.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    load('{{CLIENT_SECRET}}');
    eye().click();
    document.dispatchEvent(new CustomEvent('environment-tokens-invalidated'));
    finish(state);
    await new Promise((resolve) => setTimeout(resolve));
    expect(preview().hidden).toBe(true);
    expect(preview().textContent).toBe('');
  });
});
