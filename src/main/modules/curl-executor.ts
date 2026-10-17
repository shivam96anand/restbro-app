import { curlDisplayParsed } from '../../shared/curl-display';
import { spawn, ChildProcess } from 'child_process';
import { mkdtemp, readFile, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  CurlExecuteRequest,
  CurlExecuteResponse,
  CurlParsed,
} from '../../shared/types';
import { readCurlCommand, validateCurlCommand } from './curl/options';
import { parseCurlCommand } from './curl/parse';
import { curlExitMessage, parseResponseHeaders } from './curl/response';

export { parseCurlCommand, validateCurlCommand };
export type { CurlValidation } from './curl/options';

interface ActiveCurl {
  child?: ChildProcess;
  cancelled: boolean;
  finished: Promise<void>;
  finish: () => void;
}
const activeRequests = new Map<string, ActiveCurl>();
const MAX_RESPONSE_BYTES = 50 * 1024 * 1024;
const MAX_HEADERS_BYTES = 1024 * 1024;

export function systemCurlPath(): string {
  // Never resolve a renderer-provided program or an executable from the cwd.
  return process.platform === 'win32'
    ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe')
    : '/usr/bin/curl';
}

/** Native HTTP(S) curl, with argv isolation and no shell or user curlrc. */
export async function executeCurl(
  request: CurlExecuteRequest
): Promise<CurlExecuteResponse> {
  const start = Date.now();
  const { id, rawCommand } = request;
  let parsed: CurlParsed = { method: 'GET', url: '', headers: {}, flags: [] };
  const failure = (
    error: string,
    statusText = 'Error'
  ): CurlExecuteResponse => ({
    id,
    status: 0,
    statusText,
    headers: {},
    body: '',
    time: Date.now() - start,
    size: 0,
    parsed,
    error,
  });
  const validation = validateCurlCommand(rawCommand);
  if (!validation.ok) return failure(validation.reason, 'Blocked');
  const command = readCurlCommand(rawCommand);
  parsed = curlDisplayParsed(parseCurlCommand(rawCommand));
  if (!command.url) return failure('No URL found in curl command');
  if (activeRequests.has(id))
    return failure('This request is already running.');
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const active: ActiveCurl = { cancelled: false, finished, finish };
  activeRequests.set(id, active);
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'restbro-curl-'));
    if (active.cancelled) return failure('Request cancelled.', 'Cancelled');
    const headerPath = join(directory, 'headers');
    // UI owns stdout/headers. -i/-v are represented by the response panels;
    // they must not mix diagnostics into the body or leak authentication.
    const args = [
      '--disable',
      ...command.args,
      '--proto',
      '=http,https',
      '--proto-redir',
      '=http,https',
      '--silent',
      '--show-error',
      '--no-verbose',
      '--no-include',
      '--output',
      '-',
      '--dump-header',
      headerPath,
      '--write-out',
      '%{stderr}\nRESTBRO_METRICS:%{http_code}:%{time_total}\n',
    ];
    const chunks: Buffer[] = [];
    let bytes = 0;
    let stderr = '';
    let tooLarge = false;
    const result = await new Promise<{
      code: number | null;
      missing?: boolean;
    }>((resolve, reject) => {
      const child = spawn(systemCurlPath(), args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        // Avoid side-effect files enabled by ambient TLS debugging settings.
        env: { ...process.env, SSLKEYLOGFILE: '' },
      });
      active.child = child;
      child.stdout!.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_RESPONSE_BYTES) {
          tooLarge = true;
          child.kill();
        } else chunks.push(Buffer.from(chunk));
      });
      child.stderr!.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-16384);
      });
      child.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') resolve({ code: null, missing: true });
        else
          reject(
            new Error(
              'Could not start cURL. Check that the system cURL executable is available.'
            )
          );
      });
      child.once('close', (code) => resolve({ code }));
      if (active.cancelled) child.kill();
    });
    if (active.cancelled) return failure('Request cancelled.', 'Cancelled');
    if (tooLarge)
      return failure('Response exceeded the cURL tab’s 50 MB display limit.');
    if (result.missing)
      return failure(
        'System cURL was not found. Install cURL at the system location and restart Restbro.'
      );
    const metrics = stderr.match(/RESTBRO_METRICS:(\d{3}):([\d.]+)\s*$/);
    if (!metrics && result.code === 0) {
      return failure(
        'The installed cURL could not report response metadata. Update system cURL and retry.'
      );
    }
    const status = Number(metrics?.[1] || 0);
    let rawHeaders = '';
    try {
      if ((await stat(headerPath)).size > MAX_HEADERS_BYTES)
        return failure('Response headers exceeded the 1 MB display limit.');
      rawHeaders = await readFile(headerPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const body = Buffer.concat(chunks);
    const response = parseResponseHeaders(rawHeaders, status);
    return {
      id,
      status,
      statusText: response.statusText || 'Error',
      headers: response.headers,
      body: body.toString('utf8'),
      size: body.length,
      time: Date.now() - start,
      parsed,
      exitCode: result.code ?? undefined,
      ...(result.code !== 0
        ? { error: curlExitMessage(result.code ?? 2) }
        : {}),
    };
  } catch {
    // Do not include exception text: native errors can contain the complete argv.
    return failure(
      'Could not execute cURL. Check the system executable and temporary-file permissions.'
    );
  } finally {
    if (directory)
      await rm(directory, { recursive: true, force: true }).catch(
        () => undefined
      );
    if (activeRequests.get(id) === active) activeRequests.delete(id);
    active.finish();
  }
}

export function cancelCurl(requestId: string): boolean {
  const active = activeRequests.get(requestId);
  if (!active) return false;
  active.cancelled = true;
  active.child?.kill();
  return true;
}

/** Wait for child exit and temporary-file cleanup before the app shuts down. */
export async function cancelAllCurl(): Promise<void> {
  const pending = [...activeRequests.entries()];
  for (const [id] of pending) cancelCurl(id);
  await Promise.all(pending.map(([, request]) => request.finished));
}
