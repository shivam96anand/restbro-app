import { tokenizeCurl } from './tokenize';

// Deliberately explicit: native curl also supports local file reads/writes,
// config loading and other protocols, which this IPC must never authorize.
const valueOptions = new Set(
  `url request header proxy-header data data-ascii data-raw data-binary data-urlencode json url-query form form-string user oauth2-bearer user-agent cookie referer connect-timeout max-time max-redirs retry retry-delay retry-max-time proxy proxy-user noproxy resolve connect-to range request-target limit-rate speed-limit speed-time tls-max ciphers tls13-ciphers expect100-timeout aws-sigv4`.split(
    ' '
  )
);
const booleanOptions = new Set(
  `get head insecure location compressed verbose silent show-error include show-headers fail fail-with-body globoff basic digest ntlm anyauth http1.0 http1.1 http2 http2-prior-knowledge http3 http3-only ipv4 ipv6 path-as-is post301 post302 post303 retry-connrefused retry-all-errors tcp-nodelay no-buffer no-keepalive no-sessionid no-alpn tlsv1 tlsv1.0 tlsv1.1 tlsv1.2 tlsv1.3 proxy-insecure proxy-basic proxy-digest proxy-ntlm proxy-anyauth proxytunnel disable`.split(
    ' '
  )
);
const aliases: Record<string, string> = {
  X: 'request',
  H: 'header',
  d: 'data',
  F: 'form',
  u: 'user',
  A: 'user-agent',
  b: 'cookie',
  e: 'referer',
  m: 'max-time',
  x: 'proxy',
  U: 'proxy-user',
  r: 'range',
  Y: 'speed-limit',
  y: 'speed-time',
  G: 'get',
  I: 'head',
  k: 'insecure',
  L: 'location',
  v: 'verbose',
  s: 'silent',
  S: 'show-error',
  i: 'include',
  f: 'fail',
  g: 'globoff',
  '0': 'http1.0',
  '4': 'ipv4',
  '6': 'ipv6',
  '1': 'tlsv1',
  N: 'no-buffer',
  p: 'proxytunnel',
  q: 'disable',
};
export interface CurlOption {
  name: string;
  value?: string;
  spelling: string;
}
export interface CurlCommand {
  options: CurlOption[];
  url: string;
  args: string[];
}

function checkValue(name: string, value: string): void {
  const fileData =
    [
      'data',
      'data-ascii',
      'data-binary',
      'json',
      'header',
      'proxy-header',
    ].includes(name) && value.startsWith('@');
  const encodedFile =
    ['data-urlencode', 'url-query'].includes(name) &&
    !(name === 'url-query' && value.startsWith('+')) &&
    value.indexOf('=') < 0 &&
    value.includes('@');
  const fileForm =
    name === 'form' &&
    (/^[^=]*=\s*["']?[@<]/.test(value) || /;\s*headers\s*=/i.test(value));
  if (
    fileData ||
    encodedFile ||
    fileForm ||
    (name === 'cookie' && value && !value.includes('='))
  ) {
    throw new Error(
      `--${name} reads a local file in this form. Use inline data here, or attach the file in an API request.`
    );
  }
  if ((name === 'user' || name === 'proxy-user') && !value.includes(':')) {
    throw new Error(
      `--${name} needs username:password here; interactive password prompts are not available.`
    );
  }
}

export function readCurlCommand(raw: string, preview = false): CurlCommand {
  const tokens = tokenizeCurl(raw, preview);
  const options: CurlOption[] = [];
  const urls: string[] = [];
  let positional = false;
  const add = (
    name: string,
    value: string | undefined,
    spelling: string
  ): void => {
    if (
      !valueOptions.has(name) &&
      !booleanOptions.has(name) &&
      !(name.startsWith('no-') && booleanOptions.has(name.slice(3)))
    ) {
      // Never echo an unknown token: it can contain a secret after '='.
      throw new Error(
        'This cURL option is not supported in the HTTP tab. File/config/output options and multiple transfers must be run in a terminal.'
      );
    }
    if (valueOptions.has(name) && value === undefined)
      throw new Error(`Missing value for --${name}.`);
    if (value !== undefined) checkValue(name, value);
    if (name === 'url') urls.push(value!);
    options.push({ name, value, spelling });
  };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '--' && !positional) {
      positional = true;
      continue;
    }
    if (positional || !token.startsWith('-') || token === '-') {
      add('url', token, '--url');
      continue;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      const name = token.slice(2, eq < 0 ? undefined : eq);
      if (eq >= 0 && !valueOptions.has(name))
        throw new Error('This cURL option does not accept an inline value.');
      add(
        name,
        eq >= 0
          ? token.slice(eq + 1)
          : valueOptions.has(name)
            ? tokens[++i]
            : undefined,
        `--${name}`
      );
    } else {
      for (let j = 1; j < token.length; j++) {
        const name = aliases[token[j]];
        if (!name)
          throw new Error(
            'Unsupported short cURL option. File, config and output options must be run in a terminal.'
          );
        if (valueOptions.has(name)) {
          add(name, token.slice(j + 1) || tokens[++i], `-${token[j]}`);
          break;
        }
        add(name, undefined, `-${token[j]}`);
      }
    }
  }
  if (urls.length > 1)
    throw new Error('Run one URL at a time in the cURL tab.');
  const url = urls[0] || '';
  if (url && /^[a-z][a-z\d+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url))
    throw new Error('Only HTTP and HTTPS URLs are supported in the cURL tab.');
  if (
    url &&
    (/\s/.test(url) || Array.from(url).some((ch) => ch.charCodeAt(0) < 32))
  )
    throw new Error(
      'The URL contains whitespace. Paste the plain URL rather than a formatted link.'
    );
  let globoff = false;
  for (const o of options)
    if (o.name === 'globoff' || o.name === 'no-globoff')
      globoff = o.name === 'globoff';
  // One response panel cannot represent glob expansion into multiple transfers.
  const withoutIpv6 = url.replace(/\/\/\[[\da-f:.%]+\]/i, '//ipv6');
  if (!globoff && /[{}[\]]/.test(withoutIpv6))
    throw new Error(
      'URL globbing is not supported here. Use --globoff for literal brackets, or run each URL separately.'
    );
  const args = options.flatMap((o) =>
    o.value === undefined ? [`--${o.name}`] : [`--${o.name}`, o.value]
  );
  return { options, url, args };
}

export type CurlValidation = { ok: true } | { ok: false; reason: string };
export function checkedCurlCommand(
  raw: string
): { ok: true; command: CurlCommand } | { ok: false; reason: string } {
  try {
    const cleaned = raw.trim().replace(/^```(?:bash|sh|shell|zsh)?\s*\n/, '');
    if (!cleaned) throw new Error('Enter a cURL command to run.');
    if (!/^(?:[$#]\s+)?curl(?:\.exe)?\b/i.test(cleaned))
      throw new Error(
        'Only curl commands can be run here. The command must start with "curl".'
      );
    return { ok: true, command: readCurlCommand(raw) };
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
}

export function validateCurlCommand(raw: string): CurlValidation {
  const result = checkedCurlCommand(raw);
  return result.ok ? { ok: true } : result;
}
