import {
  maskCurlBody,
  maskCurlUrl,
  sensitiveField,
} from '../../../shared/curl-display';
import { isBodySuppressedByMethod } from '../../../shared/request-builder-shared';
import { ApiRequest } from '../../../shared/types';
import {
  buildHeaders,
  buildBody,
  buildUrlWithParams,
  buildAuthQueryParams,
} from './request-builder-utils';

/**
 * Shell-escapes a value for safe use in a shell command
 */
export function shellEscape(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Builds the URL, header arguments, and body argument for a cURL command
 */
export function buildCurlParts(
  request: ApiRequest,
  redacted = false
): {
  url: string;
  headerArgs: string[];
  bodyArg?: string;
  formArgs?: string[];
} {
  const headers = buildHeaders(request);
  const { bodyData, contentType } = buildBody(request);
  const headerArgs: string[] = [];

  const configured =
    request.auth?.type === 'api-key' ? request.auth.config.key : undefined;
  const form =
    request.body?.type === 'form-data' && !isBodySuppressedByMethod(request);
  const formArgs: string[] = [];
  if (form) {
    const fields = request.body?.formDataFields;
    if (fields?.length) {
      for (const field of fields) {
        const key = field.key.trim();
        if (!field.enabled || !key) continue;
        if (field.type === 'file' || /[=\r\n"]/.test(key))
          throw new CurlPreviewError(
            'This multipart request needs API Send. The cURL tab supports inline text fields only.'
          );
        formArgs.push(
          key +
            '=' +
            (redacted && sensitiveField(key, configured)
              ? '<REDACTED>'
              : field.value)
        );
      }
    } else {
      for (const line of (bodyData || '').split(/\r\n?|\n/)) {
        const i = line.indexOf('=');
        const key = line.slice(0, i).trim();
        if (i > 0 && key)
          formArgs.push(
            key +
              '=' +
              (redacted && sensitiveField(key, configured)
                ? '<REDACTED>'
                : line.slice(i + 1))
          );
      }
    }
    if (!formArgs.length)
      throw new CurlPreviewError(
        'Add an enabled form field or use API Send for an empty multipart body.'
      );
  }
  if (!form && contentType && !hasHeader(headers, 'content-type')) {
    headers['Content-Type'] = contentType;
  }

  Object.entries(headers).forEach(([key, value]) => {
    if (!key.trim()) return;
    if (
      form &&
      /^content-type$/i.test(key) &&
      /^multipart\/form-data\b/i.test(value)
    )
      return;
    const field =
      redacted && sensitiveField(key, configured) ? '<REDACTED>' : value.trim();
    headerArgs.push(field ? `${key.trim()}: ${field}` : key.trim() + ';');
  });

  const authParams = buildAuthQueryParams(request);
  if (redacted && authParams) {
    for (const key of Object.keys(authParams)) authParams[key] = 'REDACTED';
  }
  const url = buildUrlWithParams(request.url, request.params, authParams);
  return {
    url: redacted ? maskCurlUrl(url, configured) : url,
    headerArgs,
    bodyArg:
      form || !bodyData
        ? undefined
        : redacted
          ? maskCurlBody(bodyData, configured)
          : bodyData,
    ...(form ? { formArgs } : {}),
  };
}

/**
 * Checks if a header exists (case-insensitive)
 */
function hasHeader(
  headers: Record<string, string>,
  headerName: string
): boolean {
  const target = headerName.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

/**
 * Builds a complete cURL command string from a request
 */
export function buildCurlCommand(
  request: ApiRequest,
  redacted = false
): string {
  const method = request.method || 'GET';
  const { url, headerArgs, bodyArg, formArgs } = buildCurlParts(
    request,
    redacted
  );
  if (method === 'HEAD' && (bodyArg || formArgs))
    throw new CurlPreviewError(
      'Use API Send for a HEAD request with an explicit body.'
    );
  const parts = [
    'curl',
    ...(method === 'HEAD' ? ['--head'] : ['-X', method]),
    shellEscape(url),
  ];

  headerArgs.forEach((header) => {
    parts.push('-H', shellEscape(header));
  });

  formArgs?.forEach((field) => parts.push('--form-string', shellEscape(field)));
  if (bodyArg) {
    parts.push('--data-raw', shellEscape(bodyArg));
  }

  return parts.join(' ');
}

export class CurlPreviewError extends Error {}
