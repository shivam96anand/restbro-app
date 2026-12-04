/**
 * Request building utilities
 */

import { ApiRequest, FormDataField, KeyValuePair } from '../../shared/types';
import {
  addAuthHeader,
  buildEncodedUrl,
  collectParams,
  isBodySuppressedByMethod,
} from '../../shared/request-builder-shared';
import { readFileSync } from 'fs';
import * as path from 'path';

export class RequestBuilder {
  public static buildUrlWithParams(
    baseUrl: string,
    params?: KeyValuePair[] | Record<string, string>
  ): string {
    return buildEncodedUrl(baseUrl, collectParams(params));
  }

  public static buildHeaders(request: ApiRequest): Record<string, string> {
    const cleanHeaders: Record<string, string> = {};

    // Add user-specified headers, handling both formats.
    // Empty values ARE allowed (some APIs require empty headers like
    // `X-Trace-Hint:`). We only skip when the KEY is blank.
    if (request.headers) {
      if (Array.isArray(request.headers)) {
        request.headers.forEach(({ key, value, enabled }) => {
          if (enabled && key.trim()) {
            cleanHeaders[key.trim()] = (value ?? '').trim();
          }
        });
      } else {
        Object.entries(request.headers).forEach(([key, value]) => {
          if (key.trim()) {
            cleanHeaders[key.trim()] = (value ?? '').toString().trim();
          }
        });
      }
    }

    addAuthHeader(cleanHeaders, request.auth, (credentials) =>
      Buffer.from(credentials, 'utf8').toString('base64')
    );

    // Normalize SOAPAction header casing. Some intermediaries are picky and
    // only honour the canonical "SOAPAction" capitalization. Users routinely
    // type "soapaction" / "Soap-Action" / "SoapAction" — fold any variant
    // back to the canonical form (only when the request is SOAP).
    if (request.soap) {
      const canonical = 'SOAPAction';
      for (const key of Object.keys(cleanHeaders)) {
        if (
          key !== canonical &&
          key.toLowerCase().replace(/-/g, '') === 'soapaction'
        ) {
          cleanHeaders[canonical] = cleanHeaders[key];
          delete cleanHeaders[key];
        }
      }
    }

    return cleanHeaders;
  }

  public static buildAuthQueryParams(
    request: ApiRequest
  ): Record<string, string> {
    if (
      request.auth?.type === 'api-key' &&
      request.auth.config.location === 'query'
    ) {
      const key = request.auth.config.key || 'api_key';
      const value = request.auth.config.value || '';
      if (key.trim() && value.trim()) {
        return { [key]: value };
      }
    }

    return {};
  }

  public static mergeParams(
    params?: KeyValuePair[] | Record<string, string>,
    extraParams?: Record<string, string>
  ): KeyValuePair[] | Record<string, string> | undefined {
    if (!extraParams || Object.keys(extraParams).length === 0) {
      return params;
    }

    if (!params) {
      return extraParams;
    }

    if (Array.isArray(params)) {
      const extras = Object.entries(extraParams).map(([key, value]) => ({
        key,
        value,
        enabled: true,
      }));
      return [...params, ...extras];
    }

    return { ...params, ...extraParams };
  }

  public static buildBody(request: ApiRequest): {
    bodyData?: string | Buffer;
    contentType?: string;
  } {
    if (!request.body || request.body.type === 'none') {
      return {};
    }

    if (isBodySuppressedByMethod(request)) {
      return {};
    }

    const body = request.body;

    // Handle multipart/form-data with structured fields (files + text)
    if (body.type === 'form-data') {
      if (body.formDataFields && body.formDataFields.length > 0) {
        const { buffer, contentType } = this.buildMultipartBodyFromFields(
          body.formDataFields
        );
        return { bodyData: buffer, contentType };
      }
      // Fallback: legacy key=value text format
      if (body.content) {
        const { buffer, contentType } = this.buildMultipartBody(body.content);
        return { bodyData: buffer, contentType };
      }
      return {};
    }

    const bodyData: string | Buffer | undefined = body.content;
    const contentType = this.resolveContentType(body);

    return { bodyData, contentType };
  }

  /**
   * Escapes a multipart field name / filename for a Content-Disposition header,
   * matching the WHATWG multipart/form-data algorithm browsers use for
   * FormData. Prevents header/body injection via CR, LF, or a double-quote in a
   * crafted name.
   */
  private static escapeMultipartName(name: string): string {
    return name
      .replace(/\r/g, '%0D')
      .replace(/\n/g, '%0A')
      .replace(/"/g, '%22');
  }

  /**
   * Builds multipart/form-data from structured FormDataField array
   * Supports both text fields and file uploads
   */
  private static buildMultipartBodyFromFields(fields: FormDataField[]): {
    buffer: Buffer;
    contentType: string;
  } {
    const boundary = `----RestbroBoundary${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const parts: Buffer[] = [];
    const CRLF = '\r\n';

    for (const field of fields) {
      if (!field.enabled || !field.key.trim()) continue;

      const key = field.key.trim();

      if (field.type === 'file' && field.value) {
        // File field — read file from disk
        try {
          const fileData = readFileSync(field.value);
          const fileName = field.fileName || path.basename(field.value);
          const mimeType = (
            field.contentType || 'application/octet-stream'
          ).replace(/[\r\n]/g, '');

          const header = Buffer.from(
            `--${boundary}${CRLF}` +
              `Content-Disposition: form-data; name="${this.escapeMultipartName(key)}"; filename="${this.escapeMultipartName(fileName)}"${CRLF}` +
              `Content-Type: ${mimeType}${CRLF}${CRLF}`
          );
          parts.push(header);
          parts.push(fileData);
          parts.push(Buffer.from(CRLF));
        } catch {
          // Skip file if it can't be read (e.g. deleted after selection)
          continue;
        }
      } else {
        // Text field
        parts.push(
          Buffer.from(
            `--${boundary}${CRLF}` +
              `Content-Disposition: form-data; name="${this.escapeMultipartName(key)}"${CRLF}${CRLF}` +
              `${field.value}${CRLF}`
          )
        );
      }
    }

    parts.push(Buffer.from(`--${boundary}--${CRLF}`));

    return {
      buffer: Buffer.concat(parts),
      contentType: `multipart/form-data; boundary=${boundary}`,
    };
  }

  /**
   * Builds a proper multipart/form-data body with boundary
   * Parses key=value pairs separated by newlines (legacy format)
   */
  private static buildMultipartBody(content: string): {
    buffer: Buffer;
    contentType: string;
  } {
    const boundary = `----RestbroBoundary${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const parts: Buffer[] = [];
    const CRLF = '\r\n';

    const lines = content.split(/\r\n|\r|\n/).filter((line) => line.trim());
    for (const line of lines) {
      const eqIndex = line.indexOf('=');
      if (eqIndex === -1) continue;

      const key = line.slice(0, eqIndex).trim();
      const value = line.slice(eqIndex + 1);

      if (!key) continue;

      parts.push(
        Buffer.from(
          `--${boundary}${CRLF}` +
            `Content-Disposition: form-data; name="${this.escapeMultipartName(key)}"${CRLF}${CRLF}` +
            `${value}${CRLF}`
        )
      );
    }

    parts.push(Buffer.from(`--${boundary}--${CRLF}`));

    return {
      buffer: Buffer.concat(parts),
      contentType: `multipart/form-data; boundary=${boundary}`,
    };
  }

  public static addDefaultHeaders(
    headers: Record<string, string>,
    bodyData?: string | Buffer,
    contentType?: string
  ): Record<string, string> {
    const result = { ...headers };

    // Only set Content-Type if not already specified by user (case-insensitive).
    if (contentType && !this.hasHeader(result, 'Content-Type')) {
      result['Content-Type'] = contentType;
    }

    // Set Content-Length if body exists and not already specified by user.
    if (bodyData && !this.hasHeader(result, 'Content-Length')) {
      result['Content-Length'] = Buffer.byteLength(bodyData).toString();
    }

    return result;
  }

  private static resolveContentType(
    body: ApiRequest['body']
  ): string | undefined {
    if (!body) return undefined;

    if (body.contentType) {
      return body.contentType;
    }

    switch (body.format) {
      case 'json':
        return 'application/json';
      case 'xml':
        return 'application/xml';
      case 'yaml':
        return 'application/x-yaml';
      case 'text':
        return 'text/plain';
      case 'form-urlencoded':
        return 'application/x-www-form-urlencoded';
      default:
        break;
    }

    switch (body.type) {
      case 'json':
        return 'application/json';
      case 'form-data':
        return 'multipart/form-data';
      case 'form-urlencoded':
        return 'application/x-www-form-urlencoded';
      default:
        return undefined;
    }
  }

  public static hasHeader(
    headers: Record<string, string>,
    headerName: string
  ): boolean {
    const expected = headerName.toLowerCase();
    return Object.keys(headers).some((key) => key.toLowerCase() === expected);
  }
}
