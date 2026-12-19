import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
vi.mock('child_process', () => ({ spawn: vi.fn() }));
vi.mock('fs/promises', () => ({
  mkdtemp: vi.fn(),
  readFile: vi.fn(),
  stat: vi.fn(),
  rm: vi.fn(),
}));
import { spawn } from 'child_process';
import { mkdtemp, readFile, stat, rm } from 'fs/promises';
import { executeCurl, cancelCurl, cancelAllCurl } from '../curl-executor';

function childProcess() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  });
  vi.mocked(spawn).mockReturnValue(
    child as unknown as ReturnType<typeof spawn>
  );
  child.kill.mockImplementation(() => {
    queueMicrotask(() => child.emit('close', null));
    return true;
  });
  return child;
}
async function untilStarted() {
  await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
}
describe('native cURL execution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(mkdtemp).mockResolvedValue('/tmp/restbro-curl-test');
    vi.mocked(readFile).mockResolvedValue(
      'HTTP/2 200\r\nContent-Type: text/plain\r\n\r\n'
    );
    vi.mocked(stat).mockResolvedValue({ size: 100 } as Awaited<
      ReturnType<typeof stat>
    >);
    vi.mocked(rm).mockResolvedValue(undefined);
  });
  it('uses an explicit executable and argument array, disables curlrc and restricts protocols', async () => {
    const child = childProcess();
    const pending = executeCurl({
      id: 'native',
      rawCommand: "curl -sS --url='https://example.test' --data-raw 'a  b\nc'",
    });
    await untilStarted();
    const [executable, args, options] = vi.mocked(spawn).mock.calls[0];
    expect(executable).toMatch(/curl(?:\.exe)?$/);
    expect(args?.[0]).toBe('--disable');
    expect(args).toContain('a  b\nc');
    expect(args).toContain('=http,https');
    expect(options).toMatchObject({
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.emit('data', Buffer.from('response'));
    child.stderr.emit('data', Buffer.from('RESTBRO_METRICS:200:0.1\n'));
    child.emit('close', 0);
    expect(await pending).toMatchObject({
      status: 200,
      statusText: 'OK',
      body: 'response',
      exitCode: 0,
    });
    expect(rm).toHaveBeenCalledWith('/tmp/restbro-curl-test', {
      recursive: true,
      force: true,
    });
    expect(cancelCurl('native')).toBe(false);
  });
  it('explains native argument size limits without disclosing an argument', async () => {
    const child = childProcess();
    const pending = executeCurl({
      id: 'too-long',
      rawCommand: "curl 'https://example.test' -d private",
    });
    await untilStarted();
    child.emit(
      'error',
      Object.assign(new Error('E2BIG private'), { code: 'E2BIG' })
    );
    const result = await pending;
    expect(result.error).toMatch(/size limit/);
    expect(result.error).not.toContain('private');
    expect(rm).toHaveBeenCalled();
  });
  it('omits inferred metadata for malformed commands', async () => {
    const result = await executeCurl({
      id: 'invalid',
      rawCommand: "curl 'unclosed",
    });
    expect(result.parsed).toBeUndefined();
    expect(result.statusText).toBe('Blocked');
    expect(spawn).not.toHaveBeenCalled();
  });
  it('returns a helpful missing-curl error without leaking argv', async () => {
    const child = childProcess();
    const pending = executeCurl({
      id: 'missing',
      rawCommand: 'curl https://example.test',
    });
    await untilStarted();
    child.emit(
      'error',
      Object.assign(new Error('secret argv'), { code: 'ENOENT' })
    );
    expect(await pending).toMatchObject({
      status: 0,
      error: expect.stringContaining('not found'),
    });
    expect(rm).toHaveBeenCalled();
  });
  it('keeps an HTTP error body alongside curl’s exit status and hides raw stderr', async () => {
    const child = childProcess();
    vi.mocked(readFile).mockResolvedValue(
      'HTTP/1.1 422\r\nContent-Type: application/json\r\n\r\n'
    );
    const pending = executeCurl({
      id: 'fail-body',
      rawCommand: 'curl --fail-with-body https://example.test',
    });
    await untilStarted();
    child.stdout.emit('data', Buffer.from('{"error":"validation"}'));
    child.stderr.emit(
      'data',
      Buffer.from('secret-token\nRESTBRO_METRICS:422:0.1\n')
    );
    child.emit('close', 22);
    const result = await pending;
    expect(result).toMatchObject({
      status: 422,
      body: '{"error":"validation"}',
      exitCode: 22,
    });
    expect(result.error).not.toContain('secret-token');
  });
  it('cancels an active process and settles the promise', async () => {
    const child = childProcess();
    const pending = executeCurl({
      id: 'cancel',
      rawCommand: 'curl https://example.test',
    });
    await untilStarted();
    expect(cancelCurl('cancel')).toBe(true);
    expect(await pending).toMatchObject({ status: 0, statusText: 'Cancelled' });
    expect(child.kill).toHaveBeenCalled();
  });
  it('cancels while preparing without starting a process', async () => {
    let prepare!: (value: string) => void;
    vi.mocked(mkdtemp).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          prepare = resolve;
        })
    );
    const pending = executeCurl({
      id: 'prepare',
      rawCommand: 'curl https://example.test',
    });
    expect(cancelCurl('prepare')).toBe(true);
    prepare('/tmp/restbro-curl-test');
    expect(await pending).toMatchObject({ statusText: 'Cancelled' });
    expect(spawn).not.toHaveBeenCalled();
    expect(rm).toHaveBeenCalled();
  });
  it('rejects unsupported options and missing URLs before spawning', async () => {
    expect(
      await executeCurl({ id: 'bad', rawCommand: 'curl --config /tmp/config' })
    ).toMatchObject({ status: 0, statusText: 'Blocked' });
    expect(
      await executeCurl({ id: 'no-url', rawCommand: 'curl -X GET' })
    ).toMatchObject({ error: 'No URL found in curl command' });
    expect(spawn).not.toHaveBeenCalled();
  });
  it('awaits cancellation and temporary-file cleanup on shutdown', async () => {
    const child = childProcess();
    const pending = executeCurl({
      id: 'shutdown',
      rawCommand: 'curl https://example.test',
    });
    await untilStarted();
    await cancelAllCurl();
    expect(child.kill).toHaveBeenCalledOnce();
    expect(rm).toHaveBeenCalled();
    expect(await pending).toMatchObject({ statusText: 'Cancelled' });
  });
  it('does not report successful HTTP execution without native metadata', async () => {
    const child = childProcess();
    const pending = executeCurl({
      id: 'old-curl',
      rawCommand: 'curl https://example.test',
    });
    await untilStarted();
    child.emit('close', 0);
    expect(await pending).toMatchObject({
      status: 0,
      error: expect.stringContaining('metadata'),
    });
  });
  it('stops oversized responses and cleans up the process', async () => {
    const child = childProcess();
    const pending = executeCurl({
      id: 'oversize',
      rawCommand: 'curl https://example.test',
    });
    await untilStarted();
    child.stdout.emit('data', Buffer.alloc(50 * 1024 * 1024 + 1));
    expect(await pending).toMatchObject({
      status: 0,
      error: expect.stringContaining('50 MB'),
    });
    expect(child.kill).toHaveBeenCalledOnce();
    expect(rm).toHaveBeenCalled();
  });
});
