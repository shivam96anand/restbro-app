import { OAuthTokenContext } from './OAuth2Manager';
import { OAuth2Manager } from './OAuth2Manager';
import { UIHelpers } from './UIHelpers';

/**
 * AuthConfigManager - Manages authentication configuration UI
 * Handles rendering and updates for various auth types (basic, bearer, API key, OAuth2)
 */
export class AuthConfigManager {
  private oauth2Manager: OAuth2Manager;
  private uiHelpers: UIHelpers;
  private onAuthUpdate: (auth: {
    type: string;
    config: Record<string, string>;
  }) => void;
  private authConfigInputListener?: (event: Event) => void;
  private isLoading: boolean = false; // Flag to suppress updates during loading

  constructor(
    onAuthUpdate: (auth: {
      type: string;
      config: Record<string, string>;
    }) => void,
    oauth2Manager: OAuth2Manager,
    uiHelpers: UIHelpers
  ) {
    this.onAuthUpdate = onAuthUpdate;
    this.oauth2Manager = oauth2Manager;
    this.uiHelpers = uiHelpers;
  }

  /**
   * Initializes the auth editor with event listeners
   */
  setup(): void {
    // Delegate the change handler to the stable #auth-section container instead
    // of binding directly to #auth-type. The auth-type/auth-config elements are
    // destroyed and rebuilt whenever SOAP certs replace the auth UI and it is
    // later restored (SoapCertsManager rewrites #auth-section innerHTML), which
    // would otherwise silently drop a listener bound to the original select and
    // leave selecting an auth type (e.g. OAuth 2.0) doing nothing.
    const authSection = document.getElementById('auth-section');
    if (!authSection) return;

    authSection.addEventListener('change', (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.id !== 'auth-type') return;

      const newAuthType = (target as HTMLSelectElement).value;
      this.renderConfig(newAuthType);
      this.uiHelpers.toggleOAuthStatus(newAuthType === 'oauth2');

      // Update the request with the new auth type and empty config
      this.onAuthUpdate({
        type: newAuthType,
        config: {},
      });
    });
  }

  /**
   * Renders authentication configuration UI based on auth type
   */
  renderConfig(authType: string): void {
    const authConfig = document.getElementById('auth-config');
    if (!authConfig) return;

    // Always detach old listeners before re-rendering inputs
    if (this.authConfigInputListener) {
      authConfig.removeEventListener('input', this.authConfigInputListener);
      this.authConfigInputListener = undefined;
    }

    authConfig.innerHTML = '';

    const configs: Record<string, string[]> = {
      basic: ['username', 'password'],
      bearer: ['token'],
      'api-key': ['key', 'value', 'location'],
      oauth2: [], // OAuth2 has custom rendering
    };

    if (authType === 'oauth2') {
      // Delegate OAuth2 rendering to OAuth2Manager
      this.oauth2Manager.renderConfig(authConfig);
    } else {
      // Handle other auth types
      const fields = configs[authType] || [];

      fields.forEach((field) => {
        if (field === 'location') {
          const select = document.createElement('select');
          select.dataset.field = field;
          select.innerHTML =
            '<option value="header">Header</option><option value="query">Query</option>';
          authConfig.appendChild(select);
        } else {
          const input = document.createElement('input');
          input.type = field === 'password' ? 'password' : 'text';
          input.placeholder = field.charAt(0).toUpperCase() + field.slice(1);
          input.dataset.field = field;
          authConfig.appendChild(input);
        }
      });

      // Add input listener for non-OAuth types
      this.authConfigInputListener = () => {
        this.updateFromDOM(authType);
      };
      authConfig.addEventListener('input', this.authConfigInputListener);
    }

    // Dispatch event to notify that auth inputs have been rendered
    const event = new CustomEvent('auth-inputs-rendered');
    document.dispatchEvent(event);
  }

  /**
   * Updates auth configuration from DOM inputs
   */
  private updateFromDOM(authType: string): void {
    // Don't update during loading to prevent overwriting saved config
    if (this.isLoading) {
      return;
    }

    const authConfig = document.getElementById('auth-config');
    if (!authConfig) return;

    const config: Record<string, string> = {};
    const inputs = authConfig.querySelectorAll('input, select');

    inputs.forEach((input) => {
      const field = (input as HTMLElement).dataset.field;
      const value = (input as HTMLInputElement | HTMLSelectElement).value;

      if (field) {
        config[field] = value;
      }
    });

    this.onAuthUpdate({
      type: authType,
      config,
    });
  }

  /**
   * Loads authentication configuration into the UI
   */
  load(
    auth: { type: string; config: Record<string, string> },
    collectionId?: string,
    requestId?: string
  ): void {
    // Set loading flag to suppress spurious updates
    this.isLoading = true;

    // Set collectionId in OAuth2Manager for variable resolution
    this.oauth2Manager.setCollectionId(collectionId, requestId);

    const authTypeSelect = document.getElementById(
      'auth-type'
    ) as HTMLSelectElement;

    if (authTypeSelect) {
      authTypeSelect.value = auth.type;
      this.renderConfig(auth.type);
      this.uiHelpers.toggleOAuthStatus(auth.type === 'oauth2');

      // Inputs are created synchronously by renderConfig. Populate them in the
      // same turn so an old animation-frame callback cannot write into a new tab.
      this.oauth2Manager.setLoadingState(true);
      try {
        if (auth.type === 'oauth2') {
          this.oauth2Manager.loadConfig(auth.config);
        } else {
          const authConfig = document.getElementById('auth-config');
          Object.entries(auth.config).forEach(([field, value]) => {
            const input = authConfig?.querySelector(
              `[data-field="${field}"]`
            ) as HTMLInputElement | null;
            if (input) {
              input.value = value;
              input.dispatchEvent(new Event('input', { bubbles: true }));
            }
          });
        }
      } finally {
        this.oauth2Manager.setLoadingState(false);
        this.isLoading = false;
      }
    } else {
      this.isLoading = false;
    }
  }

  /**
   * Clears authentication configuration
   */
  clear(): void {
    this.oauth2Manager.setCollectionId(undefined);
    this.oauth2Manager.setLoadingState(false);
    this.isLoading = false; // Reset flag when clearing
    const authTypeSelect = document.getElementById(
      'auth-type'
    ) as HTMLSelectElement;
    if (authTypeSelect) {
      authTypeSelect.value = 'none';
      this.renderConfig('none');
    }
  }

  /**
   * Checks if OAuth token is expired
   */
  isOAuthTokenExpired(auth: {
    type: string;
    config: Record<string, string>;
  }): boolean {
    return this.oauth2Manager.isTokenExpired(auth);
  }

  /**
   * Auto-refreshes OAuth token if expired
   */
  async autoRefreshOAuthToken(
    auth: {
      type: string;
      config: Record<string, string>;
    },
    collectionId?: string,
    context?: OAuthTokenContext
  ): Promise<{ type: string; config: Record<string, string> } | null> {
    return this.oauth2Manager.autoRefreshToken(auth, collectionId, context);
  }

  /**
   * Auto-gets OAuth token if none exists
   */
  async autoGetOAuthToken(
    auth: {
      type: string;
      config: Record<string, string>;
    },
    collectionId?: string,
    context?: OAuthTokenContext
  ): Promise<{ type: string; config: Record<string, string> } | null> {
    return this.oauth2Manager.autoGetToken(auth, collectionId, context);
  }
}
