import type { CurlParsed } from '../curl';
import { readCurlCommand, type CurlCommand } from './options';

/** Preview/import model only. Execution always forwards the original arguments. */
export function parseCurlCommand(raw: string): CurlParsed {
  return describeCurl(readCurlCommand(raw, true));
}

export function describeCurl({
  options,
  url: rawUrl,
}: CurlCommand): CurlParsed {
  const headers: Record<string, string> = Object.create(null);
  const removedHeaders: string[] = [];
  const flags: string[] = [];
  const data: string[] = [];
  const query: string[] = [];
  let explicitMethod = '';
  let get = false;
  let head = false;
  let form = false;
  let json = false;
  let literalPath = false;
  const setHeader = (key: string, value: string, defaultOnly = false): void => {
    const existing = Object.keys(headers).find(
      (k) => k.toLowerCase() === key.toLowerCase()
    );
    if (
      defaultOnly &&
      (existing ||
        removedHeaders.some((k) => k.toLowerCase() === key.toLowerCase()))
    )
      return;
    headers[existing || key] = value;
  };
  const encode = (value: string): string => {
    const eq = value.indexOf('=');
    const encoded = encodeURIComponent(
      eq < 0 ? value : value.slice(eq + 1)
    ).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
    );
    return eq > 0 ? `${value.slice(0, eq)}=${encoded}` : encoded;
  };
  for (const { name, value = '', spelling } of options) {
    if (name === 'url') continue;
    if (name === 'request') explicitMethod = value;
    else if (name === 'header') {
      const colon = value.indexOf(':');
      const key = (
        colon > 0
          ? value.slice(0, colon)
          : value.endsWith(';')
            ? value.slice(0, -1)
            : ''
      ).trim();
      if (!key) continue;
      const field = colon > 0 ? value.slice(colon + 1).trim() : '';
      if (colon > 0 && !field) {
        removedHeaders.push(key);
        continue;
      }
      const existing = Object.keys(headers).find(
        (k) => k.toLowerCase() === key.toLowerCase()
      );
      setHeader(key, existing ? headers[existing] + '\n' + field : field);
    } else if (
      [
        'data',
        'data-ascii',
        'data-raw',
        'data-binary',
        'data-urlencode',
        'json',
      ].includes(name)
    ) {
      json ||= name === 'json';
      data.push(name === 'data-urlencode' ? encode(value) : value);
    } else if (name === 'url-query')
      query.push(value.startsWith('+') ? value.slice(1) : encode(value));
    else if (name === 'user')
      setHeader(
        'Authorization',
        `Basic ${btoa(Array.from(new TextEncoder().encode(value), (b) => String.fromCharCode(b)).join(''))}`
      );
    else if (name === 'oauth2-bearer')
      setHeader('Authorization', `Bearer ${value}`);
    else if (name === 'user-agent') setHeader('User-Agent', value);
    else if (name === 'cookie') setHeader('Cookie', value);
    else if (name === 'referer') setHeader('Referer', value);
    else {
      if (name === 'get' || name === 'no-get') get = name === 'get';
      if (name === 'path-as-is' || name === 'no-path-as-is')
        literalPath = name === 'path-as-is';
      if (name === 'head' || name === 'no-head') head = name === 'head';
      if (name === 'form' || name === 'form-string') form = true;
      flags.push(`${spelling}${value ? ` ${value}` : ''}`);
    }
  }
  let body = data.length ? data.join(json ? '' : '&') : undefined;
  if (get && body !== undefined) {
    // Native cURL uses GET data in preference to --url-query.
    query.splice(0, query.length, body);
    body = undefined;
  }
  if (body !== undefined)
    setHeader(
      'Content-Type',
      json ? 'application/json' : 'application/x-www-form-urlencoded',
      true
    );
  if (json) setHeader('Accept', 'application/json', true);
  // HTTP is curl's default for ordinary scheme-less hosts.
  let url =
    rawUrl && !/^[a-z][a-z\d+.-]*:\/\//i.test(rawUrl)
      ? `http://${rawUrl}`
      : rawUrl;
  if (!literalPath && /\/\.\.?(?:\/|[?#]|$)/.test(url)) {
    try {
      url = new URL(url).toString();
    } catch {
      /* Let native cURL report invalid URLs. */
    }
  }
  if (query.length) {
    const hash = url.indexOf('#');
    const suffix = hash < 0 ? '' : url.slice(hash);
    const base = hash < 0 ? url : url.slice(0, hash);
    url = `${base}${base.includes('?') ? '&' : '?'}${query.join('&')}${suffix}`;
  }
  return {
    method:
      explicitMethod ||
      (head ? 'HEAD' : get ? 'GET' : data.length || form ? 'POST' : 'GET'),
    url,
    headers,
    body,
    flags,
    ...(removedHeaders.length ? { removedHeaders } : {}),
  };
}
