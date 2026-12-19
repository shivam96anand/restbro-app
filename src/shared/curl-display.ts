import type { CurlParsed } from './curl';
import { isSensitiveHeader, redactHeaders } from './redact';

export function sensitiveField(name: string, configured?: string): boolean {
  return (
    isSensitiveHeader(name) ||
    name.toLowerCase() === configured?.trim().toLowerCase()
  );
}

function maskFields(text: string, configured?: string): string {
  return text.replace(
    /(^|[?&;])([^?&;=]+)=([^&;]*)/g,
    (part, separator, key) => {
      const decoded = new URLSearchParams(key + '=').keys().next().value;
      return sensitiveField(decoded || key, configured)
        ? separator + key + '=REDACTED'
        : part;
    }
  );
}

/** Mask the original query in place. URL serialization would collapse repeated
 * parameters and normalize literal /../ segments sent with --path-as-is. */
export function maskCurlUrl(value: string, configured?: string): string {
  const url = value.replace(/^(https?:\/\/)[^/?#]*@/i, '$1REDACTED@');
  const query = url.indexOf('?');
  if (query < 0) return url;
  return url.slice(0, query + 1) + maskFields(url.slice(query + 1), configured);
}

export function curlDisplayUrl(value: string, configured?: string): string {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return '';
    return maskCurlUrl(value, configured);
  } catch {
    return '';
  }
}

// Preserve numeric spelling, duplicate members and the exact text of ordinary
// fields. For composite credentials hide the whole payload rather than a prefix.
export function maskCurlBody(body: string, configured?: string): string {
  if (!/^\s*[[{]/.test(body)) return maskFields(body, configured);
  const tokens = /("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\],]|[^\s{}[\],:"]+/g;
  let hideNext = false;
  let through = 0;
  let output = '';
  for (const token of body.matchAll(tokens)) {
    if (hideNext) {
      if (token[0] === '{' || token[0] === '[') return '[REDACTED]';
      output += body.slice(through, token.index) + '"[REDACTED]"';
      through = token.index! + token[0].length;
      hideNext = false;
    } else if (token[2]) {
      try {
        hideNext = sensitiveField(JSON.parse(token[1]), configured);
      } catch {
        return '[REDACTED]';
      }
    }
  }
  if (!through && !hideNext) return body;
  try {
    JSON.parse(body);
  } catch {
    return '[REDACTED]';
  }
  return output + body.slice(through);
}

export function curlDisplayParsed(
  parsed: CurlParsed,
  configured?: string
): CurlParsed {
  const headers = redactHeaders(parsed.headers);
  for (const key of Object.keys(headers)) {
    if (sensitiveField(key, configured)) headers[key] = '[REDACTED]';
    else if (/^referer$/i.test(key))
      headers[key] = maskCurlUrl(headers[key], configured);
  }
  return {
    ...parsed,
    url: curlDisplayUrl(parsed.url, configured),
    headers,
    body: parsed.body && maskCurlBody(parsed.body, configured),
    flags: parsed.flags.map((flag) => {
      const option = flag.split(/\s/)[0];
      return /proxy|user|cookie|form|header|request-target/i.test(option) ||
        ['-F', '-x', '-U'].includes(option)
        ? `${option} [REDACTED]`
        : flag;
    }),
  };
}
