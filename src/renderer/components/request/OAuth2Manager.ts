import {
  getEnvironmentVersion,
  assertEnvironmentUnchanged,
} from '../environments/environment-tokens';
import { VariableResolver } from './VariableResolver';
import { UIHelpers } from './UIHelpers';
import { OAuth2UIRenderer } from './OAuth2UIRenderer';
import { OAuthSecretReveal } from './oauth-secret-reveal';
import { publishAuthUpdate } from './request-auth-update';
import { applyOAuthToken } from '../../../shared/oauth-token-config';
import { OAuthConfig, OAuthOperationOptions } from '../../../shared/types';
import { getOAuthTokenState } from '../../../shared/oauth-token-state';

export interface OAuthTokenContext extends OAuthOperationOptions {
  forceRefresh?: boolean;
  requestVars?: Record<string, string>;
  assertActive?: () => void;
}

/**
 * OAuth2Manager - Manages OAuth 2.0 authentication flow
 * Handles OAuth token retrieval, refresh, and management
 */
export class OAuth2Manager {
  private variableResolver: VariableResolver;
  private uiHelpers: UIHelpers;
  private uiRenderer: OAuth2UIRenderer;
  private secretReveal: OAuthSecretReveal;
  private onConfigUpdate: (config: Record<string, string>) => void;
  private currentCollectionId?: string;
  private currentRequestId?: string;
  private contextVersion = 0;
  private isLoadingConfig = false; // Suppress onConfigUpdate while loading persisted config
  private currentConfig: Record<string, string> = {}; // Last known config including tokens

  constructor(
    onConfigUpdate: (config: Record<string, string>) => void,
    variableResolver: VariableResolver,
    uiHelpers: UIHelpers
  ) {
    this.onConfigUpdate = onConfigUpdate;
    this.variableResolver = variableResolver;
    this.uiHelpers = uiHelpers;
    this.uiRenderer = new OAuth2UIRenderer();
    this.secretReveal = new OAuthSecretReveal(async (clientSecret) => {
      const resolved = await this.variableResolver.resolveConfig(
        { clientSecret },
        this.currentCollectionId,
        undefined,
        this.currentRequestId
      );
      return resolved.clientSecret;
    });
  }

  /**
   * Temporarily disable config updates while populating the UI
   */
  setLoadingState(isLoading: boolean): void {
    this.isLoadingConfig = isLoading;
  }

  /**
   * Sets the current collection ID for variable resolution
   */
  setCollectionId(collectionId?: string, requestId?: string): void {
    this.currentCollectionId = collectionId;
    this.currentRequestId = requestId;
    this.contextVersion++;
    this.currentConfig = {};
    this.secretReveal.clearPreview();
  }

  /**
   * Renders the OAuth 2.0 configuration UI
   */
  renderConfig(authConfig: HTMLElement): void {
    this.uiRenderer.renderHTML(authConfig);
    this.uiRenderer.attachEventListeners(authConfig, {
      onGetToken: () => this.handleGetToken(),
      onClearToken: () => this.handleClearToken(),
      onGrantTypeChange: (grantType) =>
        this.uiRenderer.toggleGrantTypeFields(grantType),
      onAdvancedToggle: () => this.uiRenderer.toggleAdvancedOptions(),
      onPasswordToggle: () => this.secretReveal.toggle(),
      onCopyToken: () => this.uiHelpers.copyAccessToken(),
    });

    authConfig
      .querySelector('#oauth-client-secret')
      ?.addEventListener('input', () => this.secretReveal.clearPreview());

    // Add input listeners to save field changes
    this.setupFieldListeners(authConfig);
  }

  /**
   * Sets up input listeners for OAuth fields to save changes
   */
  private setupFieldListeners(authConfig: HTMLElement): void {
    const inputs = authConfig.querySelectorAll('input, select');
    inputs.forEach((input) => {
      if ((input as HTMLElement).dataset.field) {
        const saveField = (): void => {
          if (this.isLoadingConfig) {
            return;
          }
          const domConfig = this.uiRenderer.getConfigFromDOM();
          if (
            Object.entries(domConfig).every(
              ([key, value]) => this.currentConfig[key] === value
            )
          )
            return;
          // Merge with currentConfig to avoid losing tokens on field edits
          const mergedConfig = {
            ...this.currentConfig,
            ...domConfig,
          };
          if ((input as HTMLElement).dataset.field !== 'headerPrefix') {
            delete mergedConfig.accessToken;
            delete mergedConfig.refreshToken;
            delete mergedConfig.expiresAt;
            delete mergedConfig.issuedAt;
            this.uiHelpers.clearTokenInfo();
          }
          this.contextVersion++;
          this.currentConfig = mergedConfig;
          this.onConfigUpdate(mergedConfig);
        };
        input.addEventListener('input', saveField);
        input.addEventListener('change', saveField);
      }
    });
  }

  /**
   * Handles getting a new OAuth token
   */
  private async handleGetToken(): Promise<void> {
    const authConfig = document.getElementById('auth-config');
    if (!authConfig) {
      console.error('[OAuth2Manager] Auth config element not found');
      return;
    }

    const config = this.uiRenderer.getConfigFromDOM();
    const requestId = this.currentRequestId;
    if (!requestId) return;
    const previousAuth = {
      type: 'oauth2' as const,
      config: { ...this.currentConfig },
    };
    const contextVersion = this.contextVersion;
    const environmentVersion = getEnvironmentVersion();
    const collectionId = this.currentCollectionId;

    try {
      this.uiHelpers.updateOAuthStatus('Getting token...', 'loading');

      // Resolve variables in the config
      const resolvedConfig = await this.variableResolver.resolveConfig(
        config,
        collectionId,
        undefined,
        requestId
      );

      assertEnvironmentUnchanged(environmentVersion);
      if (contextVersion !== this.contextVersion) return;
      const result = await window.restbro.oauth.startFlow(
        resolvedConfig as unknown as OAuthConfig,
        { requestId }
      );

      assertEnvironmentUnchanged(environmentVersion);
      if (result.success) {
        const updatedConfig = applyOAuthToken(config, result.data!);

        publishAuthUpdate(
          { id: requestId, auth: previousAuth },
          { type: 'oauth2', config: updatedConfig }
        );
      } else if (contextVersion === this.contextVersion) {
        this.uiHelpers.updateOAuthStatus(result.error, 'error');
      }
    } catch (error) {
      if (contextVersion !== this.contextVersion) return;
      this.uiHelpers.updateOAuthStatus(
        error instanceof Error ? error.message : 'Unknown error',
        'error'
      );
    }
  }

  /**
   * Handles clearing the OAuth token
   */
  private handleClearToken(): void {
    // Get current config and clear token-related fields
    const config = this.uiRenderer.getConfigFromDOM();
    const clearedConfig = {
      ...config,
      accessToken: '',
      refreshToken: '',
      expiresAt: '',
      issuedAt: '',
    };
    this.contextVersion++;
    this.currentConfig = clearedConfig;
    this.onConfigUpdate(clearedConfig);

    // Hide the clear button and token info
    this.uiHelpers.showClearButton(false);

    // Hide token info panel
    const tokenInfo = document.getElementById('oauth-token-info');
    if (tokenInfo) {
      tokenInfo.style.display = 'none';
    }
  }

  /**
   * Loads OAuth configuration into the UI
   */
  loadConfig(config: Record<string, string>): void {
    this.currentConfig = { ...config };
    this.uiRenderer.loadConfigToDOM(config);
    this.uiRenderer.toggleGrantTypeFields(
      config.grantType || 'client_credentials'
    );

    // Clear any existing status message from previous requests before showing new status
    // This prevents error messages from previous failed attempts from persisting
    this.uiHelpers.toggleOAuthStatus(false);

    // Show OAuth status and refresh button if token exists
    if (config.accessToken) {
      // No status messages needed - Token Information panel displays all token details
      // including expiry status (VALID or EXPIRED badge)
      this.uiHelpers.showClearButton(true);
      // Update token info display
    }
    this.uiHelpers.updateTokenInfo(config);
  }

  /**
   * Checks if OAuth token is expired
   */
  isTokenExpired(auth: {
    type: string;
    config: Record<string, string>;
  }): boolean {
    if (auth.type !== 'oauth2') return false;

    const state = getOAuthTokenState(auth.config);
    return state === 'expired' || state === 'expiring';
  }

  /**
   * Auto-refreshes OAuth token if expired and refresh token is available
   */
  async autoRefreshToken(
    auth: {
      type: string;
      config: Record<string, string>;
    },
    collectionId?: string,
    context?: OAuthTokenContext
  ): Promise<{ type: string; config: Record<string, string> } | null> {
    if (auth.type !== 'oauth2') return null;
    const environmentVersion = getEnvironmentVersion();

    // Check if we have a refresh token - if not, can't refresh
    if (!auth.config.refreshToken) return null;

    // Only refresh if token is expired or expiring soon
    if (
      !context?.forceRefresh &&
      getOAuthTokenState(auth.config) === 'reusable'
    )
      return null;

    try {
      // Resolve environment variables before refreshing
      const resolvedConfig = await this.variableResolver.resolveConfig(
        auth.config,
        collectionId,
        context?.requestVars
      );
      assertEnvironmentUnchanged(environmentVersion);
      context?.assertActive?.();
      const result = await window.restbro.oauth.refreshToken(
        resolvedConfig as unknown as OAuthConfig,
        { requestId: context?.requestId, timeoutMs: context?.timeoutMs }
      );

      assertEnvironmentUnchanged(environmentVersion);
      if (result.success) {
        const refreshedConfig = applyOAuthToken(
          auth.config,
          result.data!,
          true
        );
        return {
          type: 'oauth2',
          config: refreshedConfig,
        };
      }

      // Propagate user-triggered cancellation so the caller can distinguish
      // it from a real failure (otherwise the UI shows "Request failed").
      if (result.error && !/invalid_grant|expired_token/i.test(result.error)) {
        throw new Error(result.error);
      }
    } catch (error) {
      assertEnvironmentUnchanged(environmentVersion);
      if (/cancel/i.test((error as Error)?.message || '')) throw error;
      throw error;
    }

    return null;
  }

  /**
   * Auto-gets OAuth token if none exists
   */
  async autoGetToken(
    auth: {
      type: string;
      config: Record<string, string>;
    },
    collectionId?: string,
    context?: OAuthTokenContext
  ): Promise<{ type: string; config: Record<string, string> } | null> {
    if (auth.type !== 'oauth2') return null;
    const environmentVersion = getEnvironmentVersion();

    // Check if we have the required configuration to get a token
    if (!auth.config.tokenUrl || !auth.config.clientId)
      throw new Error('OAuth Token URL and Client ID are required.');

    // Resolve environment variables before getting token
    const resolvedConfig = await this.variableResolver.resolveConfig(
      auth.config,
      collectionId,
      context?.requestVars
    );
    assertEnvironmentUnchanged(environmentVersion);
    context?.assertActive?.();
    const result = await window.restbro.oauth.startFlow(
      resolvedConfig as unknown as OAuthConfig,
      { requestId: context?.requestId, timeoutMs: context?.timeoutMs }
    );

    assertEnvironmentUnchanged(environmentVersion);
    if (result.success) {
      const updatedConfig = applyOAuthToken(auth.config, result.data!);

      return {
        type: 'oauth2',
        config: updatedConfig,
      };
    }

    // Propagate user-triggered cancellation so the caller can distinguish
    // it from a real failure (otherwise the UI shows "Request failed").
    if (result.error && /cancel/i.test(result.error)) {
      throw new Error(result.error);
    }

    // Surface the real reason: callers only see a generic
    // "Failed to obtain OAuth token" otherwise.
    if (result.error) {
      throw new Error(result.error);
    }

    return null;
  }
}
