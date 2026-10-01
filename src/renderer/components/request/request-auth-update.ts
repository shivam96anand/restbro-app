import { ApiRequest, RequestTab } from '../../../shared/types';

export type RequestAuth = NonNullable<ApiRequest['auth']>;

export interface RequestAuthUpdate {
  requestId: string;
  previousAuth: RequestAuth;
  auth: RequestAuth;
}

export function sameAuth(a?: RequestAuth, b?: RequestAuth): boolean {
  if (!a || !b) return a === b;
  return (
    a.type === b.type &&
    Object.keys(a.config).length === Object.keys(b.config).length &&
    Object.entries(a.config).every(([key, value]) => b.config[key] === value)
  );
}

export function publishAuthUpdate(
  request: Pick<ApiRequest, 'id' | 'auth'>,
  auth: RequestAuth
): void {
  if (!request.auth) return;
  document.dispatchEvent(
    new CustomEvent<RequestAuthUpdate>('request-auth-updated', {
      detail: {
        requestId: request.id,
        previousAuth: request.auth,
        auth,
      },
    })
  );
}

/** Merge into the owner's latest fields, never a snapshot or the active tab. */
export function setupRequestAuthUpdates(getTabs: () => RequestTab[]): void {
  document.addEventListener('request-auth-updated', ((
    event: CustomEvent<RequestAuthUpdate>
  ) => {
    const { requestId, previousAuth, auth } = event.detail;
    const tab = getTabs().find(
      (candidate) => candidate.request.id === requestId
    );
    // Closed requests and credentials edited while the operation ran are stale.
    if (
      !tab ||
      tab.requestMode === 'soap' ||
      !sameAuth(tab.request.auth, previousAuth)
    )
      return;

    document.dispatchEvent(
      new CustomEvent('request-updated', {
        detail: {
          request: {
            ...tab.request,
            auth: { ...auth, config: { ...auth.config } },
          },
          requestMode: 'rest',
        },
      })
    );
  }) as EventListener);
}
