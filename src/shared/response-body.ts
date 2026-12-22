import type { ApiResponse, HistoryItem, RequestTab } from './types';

/**
 * Bodies longer than this (UTF-16 code units) are stored once in the response
 * body store. Persisted history entries and open tabs keep only a `bodyRef`,
 * so routine saves never re-serialize large payloads.
 */
export const INLINE_BODY_LIMIT = 16 * 1024;

/** Response slots on a tab that can hold a captured response. */
export const TAB_RESPONSE_SLOTS = [
  'response',
  'restResponse',
  'soapResponse',
] as const;

export function shouldDetachBody(response?: ApiResponse | null): boolean {
  return (
    typeof response?.body === 'string' &&
    response.body.length > INLINE_BODY_LIMIT
  );
}

/** True when the body must be loaded from the store before it can be shown. */
export function isBodyDetached(response?: ApiResponse | null): boolean {
  return !!response?.bodyRef && !response.body;
}

export function withDetachedBody(
  response: ApiResponse,
  bodyRef: string
): ApiResponse {
  return { ...response, body: '', bodyRef };
}

/** Every body reference held by the given history entries and open tabs. */
export function collectBodyRefs(
  history: readonly HistoryItem[] = [],
  tabs: readonly RequestTab[] = []
): Set<string> {
  const refs = new Set<string>();
  const add = (response?: ApiResponse): void => {
    if (typeof response?.bodyRef === 'string') refs.add(response.bodyRef);
  };
  history.forEach((item) => add(item?.response));
  tabs.forEach((tab) => TAB_RESPONSE_SLOTS.forEach((slot) => add(tab?.[slot])));
  return refs;
}
