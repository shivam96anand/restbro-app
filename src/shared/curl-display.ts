import { CurlParsed } from './types';
import { isSensitiveHeader, redactHeaders } from './redact';

export function curlDisplayUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.username) url.username = 'REDACTED';
    if (url.password) url.password = 'REDACTED';
    for (const key of new Set(url.searchParams.keys())) {
      if (isSensitiveHeader(key)) url.searchParams.set(key, 'REDACTED');
    }
    return url.toString();
  } catch {
    return '';
  }
}

/** Breakdown and history are summaries, not places to echo credentials. */
export function curlDisplayParsed(parsed: CurlParsed): CurlParsed {
  return {
    ...parsed,
    url: curlDisplayUrl(parsed.url),
    headers: redactHeaders(parsed.headers),
    flags: parsed.flags.map((flag) => {
      const option = flag.split(/\s/)[0];
      return /proxy|user|cookie|form|header/i.test(option)
        ? `${option} [REDACTED]`
        : flag;
    }),
  };
}
