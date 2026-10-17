import { ApiResponse, RequestTab } from '../../shared/types';

export { sanitizeHistoryForPersistence } from '../../shared/history-persistence';

/** Preserve the complete captured response when saving an open tab. */
export function sanitizeResponseForPersistence(
  response?: ApiResponse
): ApiResponse | undefined {
  return response ? { ...response } : undefined;
}

export function sanitizeTabsForPersistence(tabs: RequestTab[]): RequestTab[] {
  return tabs.map((tab) => ({
    ...tab,
    response: sanitizeResponseForPersistence(tab.response),
    restResponse: sanitizeResponseForPersistence(tab.restResponse),
    soapResponse: sanitizeResponseForPersistence(tab.soapResponse),
  }));
}
