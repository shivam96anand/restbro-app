import { ApiRequest } from '../../../shared/types';
import { RequestAuth } from './request-auth-update';
import { getOAuthTokenState } from '../../../shared/oauth-token-state';
import { RequestEditorsManager } from './request-editors-manager';

export type UpdateRequestFn = (request: ApiRequest, auth: RequestAuth) => void;

export class OAuthTokenManager {
  constructor(
    private editorsManager: RequestEditorsManager,
    private updateRequestAuth: UpdateRequestFn
  ) {}

  async ensureValidToken(
    request: ApiRequest,
    forceFresh = false,
    assertActive?: () => void
  ): Promise<ApiRequest> {
    if (!this.canManageToken(request)) return request;
    const auth = request.auth!;
    if (!forceFresh && getOAuthTokenState(auth.config) === 'reusable')
      return request;
    const context = {
      requestId: request.id,
      requestVars: request.variables,
      forceRefresh: forceFresh,
      assertActive,
    };
    const refreshed = auth.config.refreshToken
      ? await this.editorsManager.autoRefreshOAuthToken(
          auth,
          request.collectionId,
          context
        )
      : null;
    const generated =
      refreshed ||
      (await this.editorsManager.autoGetOAuthToken(
        auth,
        request.collectionId,
        context
      ));
    if (!generated)
      throw new Error(
        'Failed to obtain OAuth token. Please check your configuration.'
      );
    const updatedAuth: RequestAuth = {
      type: 'oauth2',
      config: { ...generated.config },
    };
    assertActive?.();
    if (getOAuthTokenState(updatedAuth.config, { skewMs: 0 }) === 'expired') {
      throw new Error(
        'The authorization server returned an already expired token.'
      );
    }
    this.updateRequestAuth(request, updatedAuth);
    return { ...request, auth: updatedAuth };
  }

  async forceRefresh(
    request: ApiRequest,
    assertActive?: () => void
  ): Promise<ApiRequest | null> {
    return this.canManageToken(request)
      ? this.ensureValidToken(request, true, assertActive)
      : null;
  }

  isAuthError(errorMessage: string): boolean {
    // Permission failures (403) cannot be repaired by minting another token.
    return /\b401\b|\bunauthorized\b|\binvalid_token\b|token.*expir/i.test(
      errorMessage
    );
  }

  canManageToken(request: ApiRequest): boolean {
    return request.auth?.type === 'oauth2';
  }
}
