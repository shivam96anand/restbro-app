import { ApiRequest, Collection, RequestTab } from '../../../shared/types';

let environmentVersion = 0;
export const getEnvironmentVersion = (): number => environmentVersion;

/** Invalidate pending OAuth work even when switching A → B → A. */
export function invalidateEnvironmentTokens(): void {
  environmentVersion++;
  document.dispatchEvent(new CustomEvent('environment-tokens-invalidated'));
}

export function assertEnvironmentUnchanged(version: number): void {
  if (version !== environmentVersion) {
    throw new Error(
      'Environment changed. Send the request again to get a new token.'
    );
  }
}

export function clearGeneratedToken(
  request?: ApiRequest
): ApiRequest | undefined {
  if (request?.auth?.type !== 'oauth2') return request;
  if (
    !['accessToken', 'refreshToken', 'expiresAt', 'issuedAt'].some(
      (key) => key in request.auth!.config
    )
  )
    return request;
  const config = { ...request.auth.config };
  delete config.accessToken;
  delete config.refreshToken;
  delete config.expiresAt;
  delete config.issuedAt;
  return { ...request, auth: { ...request.auth, config } };
}

export function clearEnvironmentTokens(
  collections: Collection[],
  tabs: RequestTab[]
): void {
  const visit = (items: Collection[]) =>
    items.forEach((item) => {
      if (item.request) item.request = clearGeneratedToken(item.request);
      if (item.children) visit(item.children);
    });
  visit(collections);
  tabs.forEach((tab) => {
    tab.restDraft = clearGeneratedToken(tab.restDraft);
    tab.soapDraft = clearGeneratedToken(tab.soapDraft);
    const request = clearGeneratedToken(tab.request)!;
    if (request === tab.request) return;
    document.dispatchEvent(
      new CustomEvent('request-updated', {
        detail: { request, requestMode: tab.requestMode ?? 'rest' },
      })
    );
    tab.request = request;
  });
}
