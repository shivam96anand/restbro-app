import { resolveStatusText } from '../../../shared/http-status';

/** Keep the final HTTP block, excluding proxy CONNECT and interim responses. */
export function parseResponseHeaders(
  raw: string,
  status: number
): { headers: Record<string, string>; statusText: string } {
  let headers: Record<string, string> = {};
  let statusText = resolveStatusText(status);
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const match = lines.shift()?.match(/^HTTP\/\S+\s+(\d{3})(?:\s+(.*))?$/);
    if (!match || Number(match[1]) !== status) continue;
    headers = {};
    statusText = resolveStatusText(status, match[2]);
    for (const line of lines) {
      const colon = line.indexOf(':');
      if (colon < 1) continue;
      const key = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      headers[key] =
        headers[key] === undefined ? value : `${headers[key]}\n${value}`;
    }
  }
  return { headers, statusText };
}

/** Native diagnostics can echo URLs and credentials; never send raw stderr to UI. */
export function curlExitMessage(code: number): string {
  const messages: Record<number, string> = {
    1: 'The installed cURL does not support this protocol.',
    2: 'The installed cURL rejected an option. Check its version and the command options.',
    3: 'The URL is malformed. Paste a plain HTTP or HTTPS URL.',
    4: 'This feature is unavailable in the installed cURL build.',
    5: 'Could not resolve the proxy hostname.',
    6: 'Could not resolve the server hostname.',
    7: 'Could not connect to the server. Check the address, port and network connection.',
    18: 'The server closed the connection before the complete response arrived.',
    22: 'The server returned an HTTP error (--fail or --fail-with-body).',
    23: 'cURL could not write the response.',
    28: 'The request timed out. Check --max-time and --connect-timeout.',
    35: 'The TLS handshake failed. Check the server and proxy configuration.',
    47: 'The redirect limit was exceeded. Check the URL or --max-redirs.',
    52: 'The server returned an empty reply.',
    56: 'Receiving the response failed. The connection may have been interrupted.',
    60: 'The server certificate could not be verified. Check its certificate and trust configuration.',
    61: 'The response could not be decompressed.',
    63: 'The response exceeds the allowed size.',
    92: 'The HTTP/2 stream failed. Try --http1.1 to diagnose the server connection.',
  };
  return `cURL error ${code}: ${messages[code] || 'The transfer failed. Check the request and connection settings.'}`;
}
