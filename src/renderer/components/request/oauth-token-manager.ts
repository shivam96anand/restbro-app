import { ApiRequest } from '../../../shared/types';
import { RequestAuth } from './request-auth-update';
import { getOAuthTokenState } from '../../../shared/oauth-token-state';
import { RequestEditorsManager } from './request-editors-manager';

export type UpdateRequestFn = (request: ApiRequest, auth: RequestAuth) => void;

/**
 * Manages OAuth token acquisition, refresh, and validation
 */
export class OAuthTokenManager {
  private editorsManager: RequestEditorsManager;
  private updateRequestAuth: UpdateRequestFn;

  constructor(
    editorsManager: RequestEditorsManager,
    updateRequestAuth: UpdateRequestFn
  ) {
    this.editorsManager = editorsManager;
    this.updateRequestAuth = updateRequestAuth;
  }

  /**
   * Ensures a valid OAuth token exists on the request, refreshing or obtaining as needed
   */
  async ensureValidToken(
    request: ApiRequest,
    forceFresh: boolean
  ): Promise<ApiRequest> {
    if (!request.auth || request.auth.type !== 'oauth2') {
      return request;
    }

    const requestToUpdate = { ...request, auth: request.auth };
    const tokenState = getOAuthTokenState(requestToUpdate.auth.config);

    // A token we already hold and that is not about to expire is reused as-is;
    // only an explicit retry after an auth error (forceFresh) overrides that.
    if (!forceFresh && tokenState === 'reusable') {
      return requestToUpdate;
    }

    // Case 1: No token exists at all
    if (tokenState === 'missing') {
      const newAuth = await this.editorsManager.autoGetOAuthToken(
        requestToUpdate.auth,
        request.collectionId
      );
      if (newAuth) {
        requestToUpdate.auth = { ...newAuth, type: 'oauth2' };
        this.updateRequestAuth(request, { ...newAuth, type: 'oauth2' });
      } else {
        throw new Error(
          'Failed to obtain OAuth token. Please check your configuration.'
        );
      }
      return requestToUpdate;
    }

    // Case 2: token is expired/expiring (or the caller forced a fresh one).
    // Try to refresh first if we have a refresh token
    const refreshedAuth = await this.editorsManager.autoRefreshOAuthToken(
      requestToUpdate.auth,
      request.collectionId
    );

    if (refreshedAuth) {
      requestToUpdate.auth = { ...refreshedAuth, type: 'oauth2' };
      this.updateRequestAuth(request, { ...refreshedAuth, type: 'oauth2' });
      return requestToUpdate;
    }

    // Refresh failed or no refresh token - get a new token
    const newAuth = await this.editorsManager.autoGetOAuthToken(
      requestToUpdate.auth,
      request.collectionId
    );
    if (!newAuth) {
      throw new Error('Failed to refresh or obtain new OAuth token.');
    }

    requestToUpdate.auth = { ...newAuth, type: 'oauth2' };
    this.updateRequestAuth(request, { ...newAuth, type: 'oauth2' });

    return requestToUpdate;
  }

  /**
   * Forces a token refresh after an authentication error
   */
  async forceRefresh(request: ApiRequest): Promise<ApiRequest | null> {
    if (!request.auth || request.auth.type !== 'oauth2') {
      return null;
    }

    console.log('Forcing token refresh after auth error...');

    // Try refresh first
    const refreshedAuth = await this.editorsManager.autoRefreshOAuthToken(
      request.auth,
      request.collectionId
    );

    if (refreshedAuth) {
      const updatedRequest = {
        ...request,
        auth: { ...refreshedAuth, type: 'oauth2' } as RequestAuth,
      };
      this.updateRequestAuth(request, { ...refreshedAuth, type: 'oauth2' });
      return updatedRequest;
    }

    // If refresh failed, get new token
    const newAuth = await this.editorsManager.autoGetOAuthToken(
      request.auth,
      request.collectionId
    );

    if (newAuth) {
      const updatedRequest = {
        ...request,
        auth: { ...newAuth, type: 'oauth2' } as RequestAuth,
      };
      this.updateRequestAuth(request, { ...newAuth, type: 'oauth2' });
      return updatedRequest;
    }

    return null;
  }

  /**
   * Checks if the error indicates an authentication failure
   */
  isAuthError(errorMessage: string): boolean {
    const message = errorMessage.toLowerCase();
    return (
      message.includes('401') ||
      message.includes('403') ||
      message.includes('unauthorized') ||
      message.includes('forbidden') ||
      (message.includes('token') && message.includes('expir'))
    );
  }

  /**
   * Checks if OAuth token management is available for the request
   */
  canManageToken(request: ApiRequest): boolean {
    return !!(request.auth && request.auth.type === 'oauth2');
  }
}
