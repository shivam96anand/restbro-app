/** @vitest-environment jsdom */
import { invalidateEnvironmentTokens } from '../../environments/environment-tokens';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OAuth2Manager } from '../OAuth2Manager';
import { AuthConfigManager } from '../AuthConfigManager';
import { VariableResolver } from '../VariableResolver';
import { VariableContextHandler } from '../variable-context-handler';
import { UIHelpers } from '../UIHelpers';
import { OAuthResult } from '../../../../shared/types';

describe('OAuth editor isolation', () => {
  const configA = {
    clientId: 'client-A',
    clientSecret: 'dummy-A',
    tokenUrl: 'https://example.invalid/token',
  };
  const configB = {
    clientId: 'client-B',
    clientSecret: 'dummy-B',
    tokenUrl: 'https://example.invalid/token',
  };
  let manager: OAuth2Manager;
  let auth: AuthConfigManager;
  let updates: ReturnType<typeof vi.fn>;
  let startFlow: () => Promise<OAuthResult>;
  let helpers: UIHelpers;
  let resolver: VariableResolver;
  let finish: (value: OAuthResult) => void;
  let pending: Promise<OAuthResult>;

  beforeEach(() => {
    document.body.innerHTML =
      '<div id="auth-section"><select id="auth-type"><option value="oauth2">OAuth</option><option value="basic">Basic</option><option value="none">None</option></select><div id="auth-config"></div></div>';
    pending = new Promise((resolve) => {
      finish = resolve;
    });
    startFlow = vi.fn(() => pending);
    Object.assign(window, {
      restbro: {
        oauth: {
          startFlow,
          refreshToken: vi.fn(() => pending),
        },
      },
    });
    helpers = {
      updateOAuthStatus: vi.fn(),
      showClearButton: vi.fn(),
      clearTokenInfo: vi.fn(),
      updateTokenInfo: vi.fn(),
      toggleOAuthStatus: vi.fn(),
    } as unknown as UIHelpers;
    resolver = {
      resolveConfig: vi.fn(async (config) => config),
    } as unknown as VariableResolver;
    updates = vi.fn();
    manager = new OAuth2Manager(updates, resolver, helpers);
    auth = new AuthConfigManager(updates, manager, helpers);
    auth.setup();
    auth.load({ type: 'oauth2', config: configA }, 'folder-A', 'A');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hides environment prefixes while editing and keeps them for Get Token', async () => {
    const context = new VariableContextHandler();
    context.setVariableContext({
      activeEnvironment: {
        id: 'test',
        name: 'Test',
        variables: {
          CLIENT_ID: 'env-id',
          TOKEN_URL_SIT: 'https://example.test',
        },
      },
      globals: { variables: { CLIENT_ID: 'global-id' } },
      folderVars: {},
    });
    const config = {
      tokenUrl: '{{@env.TOKEN_URL_SIT}}',
      clientId: '{{@env.CLIENT_ID}}',
      clientSecret: '{{CLIENT_SECRET}}',
      audience: '{{@global.audience}}',
    };
    auth.load({ type: 'oauth2', config }, 'folder-A', 'A');
    context.initializeAuthTooltips();
    context.refreshAuthInputHighlighting();
    const field = (name: string): HTMLInputElement =>
      document.querySelector<HTMLInputElement>(`[data-field="${name}"]`)!;
    const url = field('tokenUrl');
    expect(url.value).toBe('{{TOKEN_URL_SIT}}');
    expect(field('clientId').value).toBe('{{CLIENT_ID}}');
    expect(field('clientSecret').value).toBe('{{CLIENT_SECRET}}');
    expect(field('audience').value).toBe(config.audience);
    expect(document.querySelector('.variable-highlight')?.textContent).toBe(
      url.value
    );
    url.setRangeText('/token', url.value.length, url.value.length, 'end');
    url.dispatchEvent(new Event('input', { bubbles: true }));
    const edited = { ...config, tokenUrl: '{{@env.TOKEN_URL_SIT}}/token' };
    expect(updates).toHaveBeenLastCalledWith(expect.objectContaining(edited));

    Object.assign(window.restbro, {
      store: {
        get: vi.fn().mockResolvedValue({
          activeEnvironmentId: 'test',
          environments: [context.getActiveEnvironment()],
          globals: { variables: { audience: 'test' } },
          collections: [],
          openTabs: [
            {
              request: {
                id: 'A',
                variables: { CLIENT_ID: 'local-id', CLIENT_SECRET: 'dummy' },
              },
            },
          ],
        }),
      },
    });
    const actual = new VariableResolver();
    vi.mocked(resolver.resolveConfig).mockImplementation(
      actual.resolveConfig.bind(actual)
    );
    const operation = manager['handleGetToken']();
    expect(resolver.resolveConfig).toHaveBeenCalledWith(
      expect.objectContaining(edited),
      'folder-A',
      undefined,
      'A'
    );
    finish({ success: false, error: 'Test complete' });
    await operation;
    expect(startFlow).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenUrl: 'https://example.test/token',
        clientId: 'env-id',
        clientSecret: 'dummy',
        audience: 'test',
      }),
      { requestId: 'A' }
    );
  });

  it('preserves the source of a picker selection alongside unscoped Basic Auth fields', () => {
    auth.load({
      type: 'basic',
      config: { username: '{{name}}', password: '{{pass}}' },
    });
    const context = new VariableContextHandler();
    context.setVariableContext({
      activeEnvironment: {
        id: 'env',
        name: 'Env',
        variables: { name: 'test' },
      },
      globals: { variables: {} },
      folderVars: {},
    });
    context.initializeAuthTooltips();
    const input = document.querySelector<HTMLInputElement>(
      '[data-field="username"]'
    )!;
    input.setSelectionRange(6, 6);
    input.click();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(input.value).toBe('{{name}}');
    expect(input.selectionStart).toBe(input.value.length);
    expect(updates).toHaveBeenLastCalledWith({
      type: 'basic',
      config: { username: '{{@env.name}}', password: '{{pass}}' },
    });
  });

  it.each<[Record<string, string>, string]>([
    [{}, 'headers'],
    [{ credentials: 'headers' }, 'headers'],
    [{ credentials: 'basic' }, 'basic'],
    [{ credentials: 'body' }, 'body'],
  ])(
    'preserves saved client authentication %j through edits and toggles',
    (saved, expected) => {
      const config = { ...configA, ...saved, accessToken: 'dummy-token' };
      auth.load({ type: 'oauth2', config }, 'folder-A', 'A');
      const field = document.querySelector<HTMLSelectElement>(
        '#oauth-client-authentication'
      )!;
      expect(field.closest('#oauth-advanced-content')).toBeNull();
      expect(Array.from(field.options, (option) => option.text)).toEqual([
        'Send as Basic Auth header',
        'Send client credentials in body',
      ]);
      expect(field.value).toBe(expected);
      expect(updates).not.toHaveBeenCalled();
      const prefix = document.querySelector<HTMLInputElement>(
        '[data-field="headerPrefix"]'
      )!;
      prefix.value = 'Token';
      prefix.dispatchEvent(new Event('input', { bubbles: true }));
      expect(updates).toHaveBeenLastCalledWith(
        expect.objectContaining({
          credentials: expected,
          accessToken: 'dummy-token',
          headerPrefix: 'Token',
        })
      );
      const header = expected === 'headers' ? 'headers' : 'basic';
      for (const index of [1, 0]) {
        field.selectedIndex = index;
        field.dispatchEvent(new Event('change', { bubbles: true }));
        expect(updates).toHaveBeenLastCalledWith(
          expect.objectContaining({
            credentials: index ? 'body' : header,
          })
        );
      }
      expect(startFlow).not.toHaveBeenCalled();
    }
  );

  it('defaults a new request to Basic after loading an older request', async () => {
    auth.load({ type: 'oauth2', config: {} }, 'folder-B', 'B');
    const client = document.querySelector<HTMLInputElement>(
      '[data-field="clientId"]'
    )!;
    client.value = 'new-client';
    client.dispatchEvent(new Event('input', { bubbles: true }));
    expect(updates).toHaveBeenLastCalledWith(
      expect.objectContaining({ credentials: 'basic', clientId: 'new-client' })
    );
    const operation = manager['handleGetToken']();
    await vi.waitFor(() =>
      expect(startFlow).toHaveBeenCalledWith(
        expect.objectContaining({ credentials: 'basic' }),
        { requestId: 'B' }
      )
    );
    finish({ success: false, error: 'Test complete' });
    await operation;
  });

  it.each(['get', 'refresh'])(
    'rejects %s tokens returned after an environment switch',
    async (operation) => {
      const original = {
        type: 'oauth2',
        config: {
          ...configA,
          accessToken: 'dummy-old',
          refreshToken: 'dummy-refresh',
          expiresAt: '2000-01-01',
        },
      };
      const result =
        operation === 'get'
          ? manager.autoGetToken(original, 'folder-A')
          : manager.autoRefreshToken(original, 'folder-A');
      await Promise.resolve();
      invalidateEnvironmentTokens();
      finish({
        success: true,
        data: {
          accessToken: 'dummy-stale',
          expiresIn: 3600,
          tokenType: 'Bearer',
        },
      });
      await expect(result).rejects.toThrow('Environment changed');
    }
  );

  it('loads rapidly switched auth fields synchronously without pending frame writes', () => {
    const frame = vi.spyOn(window, 'requestAnimationFrame');
    auth.load(
      { type: 'basic', config: { username: 'A', password: 'dummy-A' } },
      'folder-A',
      'A'
    );
    auth.load(
      { type: 'basic', config: { username: 'B', password: 'dummy-B' } },
      'folder-B',
      'B'
    );
    expect(
      (document.querySelector('[data-field="username"]') as HTMLInputElement)
        .value
    ).toBe('B');
    expect(frame).not.toHaveBeenCalled();
    expect(updates).not.toHaveBeenCalled();
  });

  it('routes manual Get Token to A after switching the editor to B', async () => {
    const dispatch = vi.spyOn(document, 'dispatchEvent');
    const operation = manager['handleGetToken']();
    await vi.waitFor(() =>
      expect(startFlow).toHaveBeenCalledWith(
        expect.objectContaining({ credentials: 'headers' }),
        { requestId: 'A' }
      )
    );
    auth.load({ type: 'oauth2', config: configB }, 'folder-B', 'B');
    vi.mocked(helpers.updateTokenInfo).mockClear();
    finish({
      success: true,
      data: {
        accessToken: 'dummy-token-A',
        expiresIn: 3600,
        tokenType: 'Bearer',
      },
    });
    await operation;
    const event = dispatch.mock.calls
      .map(([e]) => e as CustomEvent)
      .find((e) => e.type === 'request-auth-updated');
    expect(event?.detail).toMatchObject({
      requestId: 'A',
      previousAuth: { config: configA },
      auth: {
        config: {
          clientId: 'client-A',
          credentials: 'headers',
          accessToken: 'dummy-token-A',
        },
      },
    });
    expect(updates).not.toHaveBeenCalled();
    expect(helpers.updateTokenInfo).not.toHaveBeenCalled();
    expect(
      (document.querySelector('[data-field="clientId"]') as HTMLInputElement)
        .value
    ).toBe('client-B');
  });

  it.each(['get', 'refresh'])(
    'background %s uses the captured folder and cannot contaminate subsequent edits',
    async (operation) => {
      const original = {
        type: 'oauth2',
        config: {
          ...configA,
          credentials: 'headers',
          refreshToken: 'dummy-refresh',
          accessToken: 'dummy-old',
          expiresAt: '2000-01-01',
        },
      };
      const result =
        operation === 'get'
          ? manager.autoGetToken(original, 'folder-A')
          : manager.autoRefreshToken(original, 'folder-A');
      auth.load({ type: 'oauth2', config: configB }, 'folder-B', 'B');
      vi.mocked(helpers.updateTokenInfo).mockClear();
      finish({
        success: true,
        data: {
          accessToken: 'dummy-token-A',
          expiresIn: 3600,
          tokenType: 'Bearer',
        },
      });
      expect((await result)?.config.credentials).toBe('headers');
      const input = document.querySelector(
        '[data-field="clientId"]'
      ) as HTMLInputElement;
      input.value = 'edited-B';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(resolver.resolveConfig).toHaveBeenCalledWith(
        original.config,
        'folder-A',
        undefined
      );
      expect(updates).toHaveBeenLastCalledWith(
        expect.objectContaining({
          clientId: 'edited-B',
          clientSecret: 'dummy-B',
        })
      );
      expect(updates.mock.lastCall?.[0].accessToken).toBeUndefined();
      expect(helpers.updateTokenInfo).not.toHaveBeenCalled();
    }
  );

  it('does not show a late manual token failure on B', async () => {
    const operation = manager['handleGetToken']();
    await vi.waitFor(() => expect(startFlow).toHaveBeenCalled());
    auth.load({ type: 'oauth2', config: configB }, 'folder-B', 'B');
    vi.mocked(helpers.updateOAuthStatus).mockClear();
    finish({ success: false, error: 'Token request failed' });
    await operation;
    expect(helpers.updateOAuthStatus).not.toHaveBeenCalled();
  });
});
