import { CurlParsed } from '../../../shared/types';
import { readCurlCommand } from './options';

/** Preview/import model only. Execution always forwards the original arguments. */
export function parseCurlCommand(raw: string): CurlParsed {
  const { options, url: rawUrl } = readCurlCommand(raw, true);
  const headers: Record<string, string> = {};
  const flags: string[] = [];
  const data: string[] = [];
  const query: string[] = [];
  let explicitMethod = '';
  let get = false;
  let head = false;
  let form = false;
  let json = false;
  const setHeader = (key: string, value: string, defaultOnly = false) => {
    const existing = Object.keys(headers).find(
      (k) => k.toLowerCase() === key.toLowerCase()
    );
    if (existing && defaultOnly) return;
    headers[existing || key] = value;
  };
  const encode = (value: string) => {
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
      if (colon > 0)
        setHeader(value.slice(0, colon).trim(), value.slice(colon + 1).trim());
      else if (value.endsWith(';')) setHeader(value.slice(0, -1), '');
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
        `Basic ${Buffer.from(value).toString('base64')}`
      );
    else if (name === 'oauth2-bearer')
      setHeader('Authorization', `Bearer ${value}`);
    else if (name === 'user-agent') setHeader('User-Agent', value);
    else if (name === 'cookie') setHeader('Cookie', value);
    else if (name === 'referer') setHeader('Referer', value);
    else {
      if (name === 'get' || name === 'no-get') get = name === 'get';
      if (name === 'head' || name === 'no-head') head = name === 'head';
      if (name === 'form' || name === 'form-string') form = true;
      flags.push(`${spelling}${value ? ` ${value}` : ''}`);
    }
  }
  let body = data.length ? data.join(json ? '' : '&') : undefined;
  if (get && body !== undefined) {
    query.push(body);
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
  };
}
