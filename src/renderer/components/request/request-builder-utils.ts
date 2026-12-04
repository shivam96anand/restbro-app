import { ApiRequest } from '../../../shared/types';
import { addAuthHeader } from '../../../shared/request-builder-shared';

// Re-export shared utilities (single source of truth)
export {
  resolveContentType,
  buildAuthQueryParams,
  hasHeader,
  collectParams,
  appendParamsWithoutEncoding,
  buildUrlWithParams,
  buildBody,
} from '../../../shared/request-builder-shared';

/**
 * Builds headers from a request, including auth headers.
 * Renderer-specific: uses btoa + TextEncoder for Base64 encoding
 * (the main process version uses Buffer.from).
 */
export function buildHeaders(request: ApiRequest): Record<string, string> {
  const cleanHeaders: Record<string, string> = {};

  if (request.headers) {
    if (Array.isArray(request.headers)) {
      request.headers.forEach(({ key, value, enabled }) => {
        if (enabled && key.trim()) {
          cleanHeaders[key.trim()] = value.trim();
        }
      });
    } else {
      Object.entries(request.headers).forEach(([key, value]) => {
        if (key.trim()) {
          cleanHeaders[key.trim()] = value.trim();
        }
      });
    }
  }

  addAuthHeader(cleanHeaders, request.auth, (credentials) =>
    btoa(
      Array.from(new TextEncoder().encode(credentials), (byte) =>
        String.fromCharCode(byte)
      ).join('')
    )
  );

  return cleanHeaders;
}
