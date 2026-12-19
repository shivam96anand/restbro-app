/** Shell-style argument splitting without evaluating shell code. */
export function tokenizeCurl(raw: string, stopAtOperator = false): string[] {
  const input = raw
    .trim()
    .replace(/^```(?:bash|sh|shell|zsh)?\s*\n([\s\S]*?)\n```$/i, '$1');
  const tokens: string[] = [];
  let token = '';
  let started = false;
  let quote = '';
  const flush = (): void => {
    if (started) tokens.push(token);
    token = '';
    started = false;
  };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote === "'") {
      if (ch === "'") quote = '';
      else token += ch;
      continue;
    }
    if (quote === 'ansi') {
      if (ch === "'") quote = '';
      else if (ch === '\\') {
        const rest = input.slice(++i);
        const escapes: Record<string, string> = {
          n: '\n',
          r: '\r',
          t: '\t',
          a: '\x07',
          b: '\b',
          f: '\f',
          v: '\v',
          e: '\x1b',
          '\\': '\\',
          "'": "'",
          '"': '"',
        };
        const numeric = rest.match(
          /^(?:x([\da-f]{1,2})|u([\da-f]{1,4})|U([\da-f]{1,8})|([0-7]{1,3}))/i
        );
        if (numeric) {
          const value = parseInt(
            numeric[1] || numeric[2] || numeric[3] || numeric[4],
            numeric[4] ? 8 : 16
          );
          if (value > 0x10ffff)
            throw new Error('Invalid character escape in cURL command.');
          token += String.fromCodePoint(value);
          i += numeric[0].length - 1;
        } else token += escapes[input[i]] ?? `\\${input[i]}`;
      } else token += ch;
      continue;
    }
    if (ch === '\\') {
      if (input[i + 1] === '\r' && input[i + 2] === '\n') {
        i += 2;
        continue;
      }
      if (input[i + 1] === '\n') {
        i++;
        continue;
      }
      if (i + 1 === input.length)
        throw new Error('The command ends with an unfinished escape.');
      if (quote === '"' && !['$', '`', '"', '\\'].includes(input[i + 1]))
        token += '\\';
      else {
        token += input[++i];
        started = true;
        continue;
      }
      continue;
    }
    if (ch === '`' || (ch === '$' && input[i + 1] === '(')) {
      if (stopAtOperator) {
        flush();
        return stripProgram(tokens);
      }
      throw new Error(
        'Command substitution is not supported. Paste the resolved cURL command.'
      );
    }
    if (quote === '"') {
      if (ch === '"') quote = '';
      else {
        if (ch === '$' && /[A-Za-z_{]/.test(input[i + 1] || ''))
          throw new Error(
            'Shell variables are not expanded. Replace them with their values before running.'
          );
        token += ch;
      }
      continue;
    }
    if (ch === '$' && input[i + 1] === "'") {
      quote = 'ansi';
      started = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    if (ch === '$' && /[A-Za-z_{]/.test(input[i + 1] || ''))
      throw new Error(
        'Shell variables are not expanded. Replace them with their values before running.'
      );
    if (
      '|;<>'.includes(ch) ||
      (ch === '&' && (!started || input[i + 1] === '&'))
    ) {
      if (stopAtOperator) {
        flush();
        return stripProgram(tokens);
      }
      throw new Error(
        'Only a single cURL request can run here; shell pipelines and redirects are not supported. JSON is formatted automatically, so jq is not needed.'
      );
    }
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    token += ch;
    started = true;
  }
  if (quote)
    throw new Error(
      'Unclosed quote in cURL command. Check the pasted command.'
    );
  flush();
  if (tokens.some((t) => t.includes('\0')))
    throw new Error('NUL characters are not supported in command arguments.');
  return stripProgram(tokens);
}

function stripProgram(tokens: string[]): string[] {
  if (tokens[0] === '$' || tokens[0] === '#') tokens.shift();
  if (/^curl(?:\.exe)?$/i.test(tokens[0] || '')) tokens.shift();
  return tokens;
}
