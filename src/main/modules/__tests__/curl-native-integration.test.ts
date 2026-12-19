import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'http';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { gzipSync } from 'zlib';
import { executeCurl, systemCurlPath } from '../curl-executor';

const native = promisify(execFile);
const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
let base = '';
let other = '';
let id = 0;
let retries = 0;
const captured: http.IncomingHttpHeaders[] = [];
const servers: http.Server[] = [];
async function listen(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${(server.address() as import('net').AddressInfo).port}`;
}
function run(args: string[]) {
  return executeCurl({
    id: `integration-${++id}`,
    rawCommand: `curl ${args.map(quote).join(' ')}`,
  });
}
beforeAll(async () => {
  other = await listen((req, res) => {
    captured.push(req.headers);
    res.end('redirected');
  });
  base = await listen((req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/echo' });
      res.end();
      return;
    }
    if (req.url === '/cross-origin') {
      res.writeHead(302, { Location: `${other}/echo` });
      res.end();
      return;
    }
    if (req.url === '/loop') {
      res.writeHead(302, { Location: '/loop' });
      res.end();
      return;
    }
    if (req.url === '/retry' && retries++ === 0) {
      res.writeHead(503);
      res.end('retry');
      return;
    }
    if (req.url === '/slow') return;
    if (req.url === '/gzip') {
      res.writeHead(200, { 'Content-Encoding': 'gzip' });
      res.end(gzipSync('compressed response'));
      return;
    }
    if (req.url === '/failure') {
      res.writeHead(500);
      res.end('upstream error');
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          method: req.method,
          path: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      );
    });
  });
});
afterAll(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        })
    )
  );
});

describe('request equivalence with terminal curl', () => {
  it.each([
    [
      'GET and bearer header',
      [
        '--request',
        'GET',
        '--header',
        'Authorization: Bearer test-placeholder',
      ],
    ],
    [
      'multiline JSON and spaces',
      [
        '--data-raw',
        '{\n  "value": "a  b", "apostrophe": "it\'s"\n}',
        '-H',
        'Content-Type: application/json',
      ],
    ],
    ['explicit GET body', ['-XGET', '-d', 'hello']],
    [
      'query encoding',
      [
        '-G',
        '--data-urlencode',
        'q=two words&more',
        '--data-urlencode',
        'name=café',
      ],
    ],
    ['duplicate headers', ['-H', 'X-Test: first', '-H', 'X-Test: second']],
    ['empty and removed default headers', ['-H', 'Accept:', '-H', 'X-Empty;']],
    ['JSON defaults', ['--json', '{"name":"test"}']],
    ['empty POST', ['-d', '']],
    ['literal multipart field', ['--form-string', 'name=@literal']],
    ['basic auth', ['-u', 'test:placeholder']],
    ['cookies', ['-b', 'session=placeholder']],
  ] as Array<[string, string[]]>)('%s', async (_name, args) => {
    const url = `${base}/echo?limit=1`;
    const [actual, expected] = await Promise.all([
      run([...args, '--url', url]),
      native(systemCurlPath(), [
        '--disable',
        '--silent',
        ...args,
        '--url',
        url,
      ]),
    ]);
    expect(actual.error).toBeUndefined();
    const a = JSON.parse(actual.body);
    const b = JSON.parse(expected.stdout);
    if (args.includes('--form-string')) {
      // Curl generates a fresh multipart boundary for each invocation.
      const normalize = (v: typeof a) => {
        const boundary = v.headers['content-type'].split('boundary=')[1];
        v.body = v.body.split(boundary).join('BOUNDARY');
        v.headers['content-type'] = 'multipart/form-data';
        delete v.headers['content-length'];
      };
      normalize(a);
      normalize(b);
    }
    expect(a).toEqual(b);
  });
  it('handles HEAD and -i without mixing headers into the response body', async () => {
    const head = await run(['-I', `${base}/echo`]);
    expect(head).toMatchObject({ status: 200, body: '' });
    const included = await run(['-i', `${base}/echo`]);
    expect(JSON.parse(included.body).method).toBe('GET');
    expect(included.headers['content-type']).toBe('application/json');
  });
  it('follows POST redirects using curl’s method rules', async () => {
    const result = await run(['-L', '-d', 'value=1', `${base}/redirect`]);
    expect(JSON.parse(result.body)).toMatchObject({
      method: 'GET',
      body: '',
      path: '/echo',
    });
  });
  it('does not forward Authorization across an origin-changing redirect', async () => {
    const result = await run([
      '-L',
      '-H',
      'Authorization: Bearer test-placeholder',
      `${base}/cross-origin`,
    ]);
    expect(result.status).toBe(200);
    expect(captured.at(-1)?.authorization).toBeUndefined();
  });
  it('enforces maximum redirects and request deadlines', async () => {
    const loop = await run(['-L', '--max-redirs', '1', `${base}/loop`]);
    expect(loop.exitCode).toBe(47);
    const timeout = await run(['--max-time', '0.1', `${base}/slow`]);
    expect(timeout).toMatchObject({ status: 0, exitCode: 28 });
  });
  it('negotiates and decodes compressed responses', async () => {
    expect(await run(['--compressed', `${base}/gzip`])).toMatchObject({
      status: 200,
      body: 'compressed response',
    });
  });
  it('distinguishes upstream HTTP errors and --fail-with-body', async () => {
    expect(await run([`${base}/failure`])).toMatchObject({
      status: 500,
      body: 'upstream error',
      exitCode: 0,
    });
    expect(await run(['--fail-with-body', `${base}/failure`])).toMatchObject({
      status: 500,
      body: 'upstream error',
      exitCode: 22,
    });
  });
  it('honors retry arguments', async () => {
    const result = await run([
      '--retry',
      '1',
      '--retry-delay',
      '1',
      `${base}/retry`,
    ]);
    expect(result).toMatchObject({ status: 200, exitCode: 0 });
    expect(JSON.parse(result.body)).toMatchObject({ path: '/retry' });
    expect(result.size).toBe(Buffer.byteLength(result.body));
    expect(retries).toBe(2);
  });
});
