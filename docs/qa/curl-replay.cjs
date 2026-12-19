/**
 * Run after npm run build, from the app root, with Node.
 * node docs/qa/curl-replay.cjs [--check]
 * Uses a fresh Electron profile and a private loopback HTTP fixture.
 * All requests use synthetic data and a local HTTP listener. Clipboard writes
 * are recorded in memory. Report mode returns zero after a completed run.
 * With --check, any failed expectation returns 1. Harness errors return 2.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const entry = path.join(root, 'dist/main/main/index.js');
const checkMode = process.argv.includes('--check');

if (!process.versions.electron) {
  if (!fs.existsSync(entry)) throw Error('Run npm run build first.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restbro-curl-replay-'));
  try {
    const child = spawnSync(
      require('electron'),
      [__filename, '--user-data-dir=' + dir, ...(checkMode ? ['--check'] : [])],
      {
        cwd: root,
        stdio: 'inherit',
        timeout: 95000,
        env: {
          ...process.env,
          RESTBRO_QA_PROFILE: dir,
          NO_PROXY: '127.0.0.1,localhost',
          no_proxy: '127.0.0.1,localhost',
        },
      }
    );
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 2;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
} else {
  const { app } = require('electron');
  const dir = process.env.RESTBRO_QA_PROFILE;
  if (
    !dir ||
    !process.argv.includes('--user-data-dir=' + dir) ||
    !path.basename(dir).startsWith('restbro-curl-replay-')
  )
    throw Error('Launch through node to create the temporary profile.');
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
  // The desktop entry treats absolute arguments as files to open.
  process.argv = process.argv.filter((arg) => arg !== __filename);
  const watchdog = setTimeout(() => app.exit(2), 85000);
  main(app, dir)
    .then((code) => {
      clearTimeout(watchdog);
      app.exit(code);
    })
    .catch((error) => {
      console.error(error);
      app.exit(2);
    });
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (text, data) =>
  process.stdout.write(text + ' ' + JSON.stringify(data) + '\n');
const bigId = '9007199254740993';
const exact = '{"number":' + bigId + ',"name":"fixture"}';
const xml =
  '<?xml version="1.0"?><r a="a&amp;b"><x>1 &amp; 2</x><y><![CDATA[keep <tag>]]></y></r>';
const large = JSON.stringify(
  Array.from({ length: 18000 }, (_, i) => ({
    id: i,
    label: 'test-record-' + i,
    active: true,
    meta: { group: 'QA', code: i % 25 },
  }))
);
function startFixture(seen) {
  return http.createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const hit = {
      path,
      method: req.method,
      url: req.url,
      headers: req.headers,
      rawHeaders: req.rawHeaders,
      body: '',
      started: Date.now(),
    };
    seen.push(hit);
    res.once('close', () => {
      hit.closed = Date.now();
      hit.aborted = !res.writableFinished;
    });
    req.setEncoding('utf8');
    req.on('data', (s) => (hit.body += s));
    req.on('end', () => {
      const reply = (type, value, code = 200) => {
        if (res.destroyed) return;
        res.writeHead(code, {
          'Content-Type': type,
          'X-Run': path,
          'Set-Cookie': 'demo=COOKIE_SAMPLE',
        });
        res.end(value);
      };
      if (path === '/api-head') {
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Content-Length': '12',
          Connection: 'close',
        });
        return res.end();
      }
      if (path === '/redirect') {
        res.writeHead(302, { Location: '/final' });
        return res.end();
      }
      if (path === '/retry' || path === '/native-retry' || path === '/owner') {
        const n = seen.filter((h) => h.path === path).length;
        if (n === 1) return reply('text/plain', 'failure-one', 503);
        return reply('text/plain', 'final-success');
      }
      if (path === '/slow' || path === '/handoff')
        return setTimeout(() => reply('text/plain', 'SLOW RESPONSE'), 1000);
      if (path === '/cut') {
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Content-Length': '100',
        });
        res.write('partial');
        return setTimeout(() => res.destroy(), 110);
      }
      if (path === '/number') return reply('application/json', exact);
      if (path === '/duplicate')
        return reply('application/json', '{"key":1,"key":2}');
      if (path === '/xml') return reply('application/xml', xml);
      if (path === '/latin')
        return reply(
          'text/plain; charset=iso-8859-1',
          Buffer.from('café', 'latin1')
        );
      if (path === '/binary')
        return reply(
          'application/octet-stream',
          Buffer.from([65, 255, 254, 66])
        );
      if (path === '/big')
        return setTimeout(() => reply('application/json', large), 350);
      if (path === '/length') return reply('text/plain', 'END-MARKER-RESPONSE');
      if (path === '/huge')
        return setTimeout(
          () =>
            reply(
              'application/json',
              '[' + large + ',' + large + ',' + large + ']'
            ),
          350
        );
      if (path === '/empty') return reply('text/plain', '', 204);
      if (path === '/failure')
        return reply('text/plain', 'known service error', 429);
      if (path === '/html') return reply('text/html', '<h1>Local example</h1>');
      if (path === '/json') return reply('application/json', '{"ok":true}');
      return reply('text/plain', 'Reply for ' + path);
    });
  });
}
function install() {
  const q = (s) => document.querySelector(s);
  const qa = (s) => Array.from(document.querySelectorAll(s));
  const visible = (s) =>
    !!q(s)?.getClientRects().length &&
    getComputedStyle(q(s)).visibility !== 'hidden';
  const click = (s) => q(s).click();
  const input = q('#curl-tool-input');
  const value = (s) => {
    input.value = s;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const historyRows = () =>
    qa('.curl-tool__history-item').map((n) => ({
      id: n.dataset.historyId,
      active: n.classList.contains('active'),
      pinned: n.classList.contains('pinned'),
      url: n.querySelector('.curl-tool__history-url').title,
      method: n.querySelector('.curl-tool__method-badge').textContent.trim(),
      status: n.querySelector('.curl-tool__history-status')?.textContent || '',
    }));
  const put = (command) => {
    value(command);
    click('#curl-execute-btn');
  };
  const reset = () => {
    click('#curl-clear-btn');
    click('#curl-clear-history');
  };
  const row = (index) => qa('.curl-tool__history-item')[index].click();
  const text = (s) => (visible(s) ? q(s).textContent.trim() : '');
  const facts = () => ({
    error: text('#curl-error-content'),
    url: text('#curl-parsed-url'),
    method: text('#curl-parsed-method'),
    headers: text('#curl-parsed-headers'),
    requestBody: text('#curl-parsed-body-content'),
    flags: text('#curl-parsed-flags'),
    status: text('#curl-meta-status'),
    size: text('#curl-meta-size'),
    body: text('#curl-response-body-content').slice(0, 240),
    history: historyRows().slice(0, 3),
    busy: visible('#curl-cancel-btn'),
  });
  const clipboard = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (value) => {
        clipboard.push(value);
      },
    },
  });
  const copy = () => {
    const n = clipboard.length;
    click('#curl-copy-response');
    return clipboard.length > n ? clipboard.at(-1) : null;
  };
  const tasks = [];
  const observer = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) tasks.push(Math.round(e.duration));
  });
  observer.observe({ entryTypes: ['longtask'] });
  Object.assign(window, {
    q,
    qa,
    visible,
    click,
    input,
    value,
    historyRows,
    put,
    reset,
    row,
    text,
    facts,
    clipboard,
    copy,
    tasks,
  });
}
async function main(app, dir) {
  const seen = [];
  const fixture = startFixture(seen);
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const base = 'http://127.0.0.1:' + fixture.address().port;
  const request = {
    id: 'api-test',
    name: 'Local multipart',
    method: 'POST',
    url: base + '/from-api',
    params: [{ key: 'color', value: 'blue', enabled: true }],
    headers: [
      { key: 'X-Empty', value: '', enabled: true },
      { key: 'X-Control', value: 'fixture', enabled: true },
      {
        key: 'Authorization',
        value: 'Bearer DISPOSABLE_HEADER',
        enabled: true,
      },
    ],
    auth: {
      type: 'api-key',
      config: { key: 'api_key', value: 'DISPOSABLE_QUERY', location: 'query' },
    },
    body: {
      type: 'form-data',
      content: '',
      format: 'form-data',
      formDataFields: [
        { key: 'city', type: 'text', value: 'Delhi', enabled: true },
      ],
    },
  };
  const headReq = {
    id: 'test-head',
    name: 'Metadata',
    method: 'HEAD',
    url: base + '/api-head',
    headers: [],
    auth: request.auth,
  };
  const seed = {
    hasSeededDefaults: true,
    hasCompletedThemeOnboarding: true,
    history: [],
    openTabs: [
      {
        id: 'qa-tab',
        request,
        name: request.name,
        isModified: false,
        activeDetailsTab: 'params',
      },
      {
        id: 'qa-head',
        request: headReq,
        name: headReq.name,
        isModified: false,
        activeDetailsTab: 'params',
      },
    ],
    activeTabId: 'qa-tab',
    collections: [],
    environments: [],
  };
  fs.writeFileSync(path.join(dir, 'database.json'), JSON.stringify(seed), {
    flag: 'wx',
  });
  const created = once(app, 'browser-window-created');
  require(entry);
  const [, win] = await created;
  const web = win.webContents;
  await once(web, 'did-finish-load');
  const js = (src) => web.executeJavaScript(src);
  async function waitFor(test, message, timeout = 8500) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await test()) return;
      await pause(25);
    }
    throw Error('Timed out waiting for ' + message);
  }
  const wait = (condition) => waitFor(() => js(condition), condition);
  const setup = async () => {
    await wait("!!document.querySelector('#curl-tool-input')");
    await js('(' + install.toString() + ')()');
    await wait(
      "!document.querySelector('#app-loading-overlay')||!visible('#app-loading-overlay')"
    );
  };
  await setup();
  let failures = 0,
    passes = 0;
  const check = (label, ok, evidence) => {
    if (ok) passes++;
    else failures++;
    log((ok ? 'PASS ' : 'FAIL ') + label, evidence);
  };
  const call = (fn, ...args) => js(fn + '(...' + JSON.stringify(args) + ')');
  const click = (selector) => call('click', selector);
  const ready = async () => {
    await wait("visible('#curl-execute-btn')&&!visible('#curl-cancel-btn')");
  };
  const reset = () => js('reset()');
  const cmd = (path, options = '') =>
    'curl ' + options + " '" + base + path + "'";
  const run = async (command) => {
    const before = seen.length;
    await call('put', command);
    await ready();
    const ui = await js('facts()');
    return { ui, calls: seen.slice(before), hit: seen[before] };
  };
  const copy = () => js('copy()');
  const active = () => js('historyRows().find(r=>r.active)');
  const openCurl = () => click('.nav-tab[data-tab=curl-tool]');
  const native = require('node:util').promisify(
    require('node:child_process').execFile
  );
  const exe =
    process.platform === 'win32'
      ? path.join(process.env.SystemRoot, 'System32', 'curl.exe')
      : '/usr/bin/curl';
  const terminal = (args) =>
    native(exe, [
      '--disable',
      '--noproxy',
      '127.0.0.1',
      '--silent',
      '--max-time',
      '5',
      ...args,
    ]);
  const runTag = {
    electron: process.versions.electron,
    platform: process.platform,
    version: require(path.join(root, 'package.json')).version,
  };
  log('Runtime', {
    ...runTag,
    native: (await terminal(['--version'])).stdout.split('\n')[0],
  });
  win.setSize(1250, 850);
  await pause(300);

  // Compare API Send with Open in cURL using exactly the same seeded request.
  await wait(
    "q('#request-url')?.value?.startsWith(" + JSON.stringify(base + '/') + ')'
  );
  await click('#send-request');
  await waitFor(
    () => seen.some((h) => h.path === '/from-api' && h.closed),
    'API baseline'
  );
  const baseline = seen.find((h) => h.path === '/from-api');
  await pause(180);
  await click('#api-tab .tab[data-section=curl]');
  await wait("q('#curl-command-output')?.value?.includes('/from-api')");
  await wait(
    "visible('#copy-curl-redacted')&&visible('#curl-credential-warning')"
  );
  await click('#copy-curl-redacted');
  await pause(50);
  const redacted = await js('clipboard.at(-1)');
  check(
    'redacted API command masks authorization header',
    !!redacted &&
      !redacted.includes('DISPOSABLE_HEADER') &&
      redacted.includes('REDACTED'),
    { copied: !!redacted }
  );
  check(
    'C01 redacted API command removes API key from query',
    !!redacted && !redacted.includes('DISPOSABLE_QUERY'),
    {
      copied: !!redacted,
      includesQueryKey: redacted?.includes('DISPOSABLE_QUERY'),
    }
  );
  await click('#open-in-curl-tool');
  await wait("visible('#curl-tool-input')&&input.value.includes('/from-api')");
  const generated = await js('input.value');
  if (
    !generated.includes(base + '/from-api') ||
    /https?:\/\/(?!127\.0\.0\.1:)/.test(generated)
  )
    throw Error('Expected the local handoff only');
  const hand = await run(generated);
  check(
    'C01 redacting a copy leaves live authentication unchanged',
    [baseline, hand.hit].every(
      (hit) =>
        hit?.headers.authorization === 'Bearer DISPOSABLE_HEADER' &&
        new URL(hit.url, base).searchParams.get('api_key') ===
          'DISPOSABLE_QUERY'
    ),
    { requests: hand.calls.length }
  );
  const describeForm = (h) => ({
    method: h?.method,
    contentType: h?.headers['content-type']?.split(';')[0],
    hasBoundary: h?.headers['content-type']?.includes('boundary=') || false,
    city: h?.body.includes('Delhi'),
    emptyHeader: h?.headers['x-empty'] === '',
    control: h?.headers['x-control'],
  });
  log('API comparison', {
    direct: describeForm(baseline),
    tool: describeForm(hand.hit),
  });
  check(
    'C03 Open in cURL preserves multipart text and boundary',
    baseline.body.includes('Delhi') &&
      hand.hit?.body.includes('Delhi') &&
      hand.hit.headers['content-type']?.includes('boundary='),
    { apiBytes: baseline.body.length, toolBytes: hand.hit?.body.length }
  );
  check(
    'C03 Open in cURL preserves enabled empty request headers',
    baseline.headers['x-empty'] === '' && hand.hit?.headers['x-empty'] === '',
    {
      apiHasEmpty: baseline.headers['x-empty'] === '',
      toolHasEmpty: hand.hit?.headers['x-empty'] === '',
    }
  );
  await reset();
  let r = await run(
    cmd(
      '/control',
      "-sS -H 'X-Control: fixture' -H 'X-Empty;' --data-raw 'a=1&b=2'"
    )
  );
  check(
    'native inline POST and empty header',
    r.hit?.method === 'POST' &&
      r.hit.body === 'a=1&b=2' &&
      r.hit.headers['x-empty'] === '' &&
      r.ui.status.includes('200'),
    [r.ui.method, r.ui.status]
  );
  await click('[data-resp-tab=headers]');
  const displayedHeaders = await js("text('#curl-response-headers-content')");
  check(
    'cookie redacted in response headers',
    displayedHeaders.includes('REDACTED') &&
      !displayedHeaders.includes('COOKIE_SAMPLE'),
    displayedHeaders.includes('REDACTED')
  );
  const copiedHeaders = await copy();
  check(
    'C14 Copy while Headers is active copies the visible headers',
    copiedHeaders?.toLowerCase().includes('x-run') &&
      !copiedHeaders.includes('COOKIE_SAMPLE'),
    { copied: copiedHeaders?.slice(0, 50) }
  );
  r = await run(cmd('/failure', '--fail-with-body'));
  check(
    'HTTP 429 and exit 22 retain body',
    r.ui.status.includes('429') &&
      r.ui.error.includes('22') &&
      (await copy()) === 'known service error',
    [r.ui.status, r.ui.error]
  );
  await run(cmd('/other'));
  await js('row(1)');
  check(
    'history restores failed response and error',
    await js(
      "facts().error.includes('22')&&facts().status.includes('429')&&copy()==='known service error'"
    ),
    await js('facts().status')
  );
  r = await run(cmd('/slow', '--max-time 0.2'));
  check(
    'client timeout without a server status',
    r.ui.error.includes('28') && !r.ui.status && r.hit?.aborted,
    r.ui.error
  );
  r = await run(cmd('/cut'));
  check(
    'C12 truncated 200 visible as a failure in history',
    r.ui.error.includes('18') &&
      (await js(
        "!!q('.curl-tool__history-item.active [class*=error]')||/error|partial|failed|incomplete/i.test(text('.curl-tool__history-item.active'))"
      )),
    {
      error: r.ui.error,
      status: r.ui.status,
      history: await js("text('.curl-tool__history-item.active')"),
    }
  );
  r = await run(cmd('/retry', '--retry 1 --retry-delay 1'));
  const retryBody = await copy();
  check(
    'C05 retry final body matches successful attempt only',
    r.calls.length === 2 &&
      r.ui.status.includes('200') &&
      retryBody === 'final-success',
    {
      attempts: r.calls.length,
      status: r.ui.status,
      body: retryBody,
      size: r.ui.size,
    }
  );
  const retryControl = await terminal([
    '--retry',
    '1',
    '--retry-delay',
    '1',
    base + '/native-retry',
  ]);
  log('Native retry to stdout', {
    combined: retryControl.stdout === 'failure-onefinal-success',
    sameAsCopy: retryControl.stdout === retryBody,
  });
  r = await run(cmd('/redirect', '-L'));
  check(
    'follow redirect yields final body and metadata',
    r.calls.length === 2 &&
      r.ui.status.includes('200') &&
      (await copy()) === 'Reply for /final',
    r.calls.map((h) => h.path)
  );
  r = await run(cmd('/head', '-I'));
  check(
    'HEAD and empty body',
    r.hit?.method === 'HEAD' && r.ui.size === '0 B' && !r.ui.error,
    [r.ui.size, r.ui.status]
  );
  r = await run(cmd('/number', "--json '" + exact + "'"));
  const numberCopy = await copy();
  check(
    'C06 64-bit integer in parsed request matches the POST',
    r.hit?.body.includes(bigId) && r.ui.requestBody.includes(bigId),
    { wire: r.hit?.body, breakdown: r.ui.requestBody }
  );
  check(
    'C06 64-bit integer survives response viewer and Copy',
    numberCopy?.includes(bigId),
    { wire: exact, copied: numberCopy }
  );
  r = await run(cmd('/duplicate'));
  const dup = await copy();
  check(
    'C06 duplicate JSON members remain inspectable',
    dup?.match(/"key"/g)?.length === 2 || /duplicate/i.test(r.ui.error),
    dup
  );
  r = await run(cmd('/xml'));
  const resultXml = await copy();
  const validXml = await js(
    "!new DOMParser().parseFromString(clipboard.at(-1),'application/xml').querySelector('parsererror')"
  );
  check(
    'C07 XML entities and CDATA survive Copy',
    validXml && resultXml.includes('keep') && resultXml.includes('&amp;'),
    { validXml, copied: resultXml }
  );
  r = await run(cmd('/latin'));
  const latin = await copy();
  check('C13 declared ISO-8859-1 charset', latin === 'café', latin);
  r = await run(cmd('/binary'));
  const binary = await copy();
  check(
    'C13 binary response is identified before copying lossy text',
    /binary|octet-stream|unsupported/i.test(r.ui.body + r.ui.error) ||
      !binary?.includes('\ufffd'),
    { copied: binary, wireBytes: r.ui.size }
  );
  r = await run(cmd('/html'));
  await click('[data-html-tab=source]');
  check(
    'HTML Source and Copy agree',
    (await copy()) === '<h1>Local example</h1>' &&
      (await js(
        "text('[data-html-content=source]')==='<h1>Local example</h1>'"
      )),
    r.ui.status
  );
  await reset();

  // Compare Parsed Breakdown with receiver-side HTTP fields. Only use synthetic placeholders.
  r = await run(
    cmd(
      '/labels',
      "-H 'X-Tag: red' -H 'X-Tag: blue' -H 'Accept:' -H 'X-Empty;'"
    )
  );
  check(
    'C16 duplicate headers in breakdown',
    r.hit?.headers['x-tag'] === 'red, blue' &&
      /red/.test(r.ui.headers) &&
      /blue/.test(r.ui.headers),
    { wire: r.hit?.headers['x-tag'], shown: r.ui.headers }
  );
  check(
    'C16 removed vs intentionally empty header',
    r.hit?.headers['x-empty'] === '' &&
      !('accept' in r.hit.headers) &&
      (!r.ui.headers.includes('Accept') || /removed/i.test(r.ui.headers)),
    r.ui.headers
  );
  r = await run(cmd('/flags', "-F 'client_secret=FORM_SAMPLE'"));
  check(
    'C08 short form flag redacted like long form',
    !r.ui.flags.includes('FORM_SAMPLE'),
    { markerVisible: r.ui.flags.includes('FORM_SAMPLE') }
  );
  r = await run(cmd('/flags', "--form 'client_secret=FORM_SAMPLE'"));
  check(
    'long form flag redaction control',
    r.hit?.body.includes('FORM_SAMPLE') &&
      r.ui.flags.includes('REDACTED') &&
      !r.ui.flags.includes('FORM_SAMPLE'),
    r.ui.flags
  );
  r = await run(
    cmd(
      '/labels?access_token=TOKEN_SAMPLE&key=KEY_SAMPLE&signature=SIGN_SAMPLE',
      '-H \'Authorization: Bearer HEADER_SAMPLE\' -H \'X-Company-Auth: CUSTOM_SAMPLE\' --json \'{"client_secret":"SECRET_SAMPLE","user":"qa"}\''
    )
  );
  check(
    'access token and standard authorization stay out of summaries',
    !JSON.stringify(r.ui).includes('TOKEN_SAMPLE') &&
      !r.ui.headers.includes('HEADER_SAMPLE'),
    r.ui.headers.includes('REDACTED')
  );
  check(
    'C08 key and signature masked in Parsed Breakdown and History',
    !JSON.stringify(r.ui).match(/KEY_SAMPLE|SIGN_SAMPLE/),
    {
      parsed: r.ui.url.includes('KEY_SAMPLE'),
      history: r.ui.history[0].url.includes('SIGN_SAMPLE'),
      subtitle: await js(
        "text('.curl-tool__history-item.active .curl-tool__history-url')"
      ),
    }
  );
  check(
    'C08 custom auth header masked in Parsed Breakdown',
    !r.ui.headers.includes('CUSTOM_SAMPLE'),
    { visible: r.ui.headers.includes('CUSTOM_SAMPLE') }
  );
  check(
    'C08 client_secret masked in Parsed Breakdown',
    !r.ui.requestBody.includes('SECRET_SAMPLE'),
    { visible: r.ui.requestBody.includes('SECRET_SAMPLE') }
  );
  r = await run(
    cmd(
      '/labels?tag=1',
      "-G --data-urlencode 'q=a b' --url-query 'region=west'"
    )
  );
  check(
    'C15 combined -G and --url-query agree with received parameters',
    r.hit?.url &&
      JSON.stringify([...new URL(r.ui.url).searchParams].sort()) ===
        JSON.stringify([...new URL(r.hit.url, base).searchParams].sort()),
    { wire: r.hit?.url, parsed: r.ui.url }
  );
  const nativeIndex = seen.length;
  await terminal([
    '-G',
    '--data-urlencode',
    'q=a b',
    '--url-query',
    'region=west',
    base + '/labels?tag=1',
  ]);
  log('Native -G control', {
    path: seen[nativeIndex]?.url,
    sameAsTab: seen[nativeIndex]?.url === r.hit?.url,
  });
  r = await run(
    cmd(
      '/custom',
      "-H 'Authorization: Bearer HEADER_SAMPLE' -b 'mode=one' -b 'detail=two'"
    )
  );
  check(
    'cookie summary masks values',
    r.hit?.headers.cookie?.includes('detail=two') &&
      !r.ui.headers.includes('detail=two'),
    r.ui.headers
  );
  r = await run(cmd('/docs/../about', '--path-as-is'));
  check(
    'C15 literal path preserved in summaries for --path-as-is',
    r.hit &&
      [r.ui.url, r.ui.history[0]?.url].every((u) => u === base + r.hit.url),
    { wire: r.hit?.url, parsed: r.ui.url, history: r.ui.history[0]?.url }
  );
  r = await run(cmd('/malformed') + " -H 'unclosed");
  check(
    'unmatched quote is blocked before sending',
    !r.calls.length && !!r.ui.error,
    r.ui.error
  );
  check(
    'C17 blocked command has no invented GET breakdown or GET result',
    !!r.ui.error && !r.ui.method && r.ui.history[0].method !== 'GET',
    { method: r.ui.method, history: r.ui.history[0] }
  );
  await reset();
  const commandA = cmd('/alpha');
  const commandB = cmd('/beta');
  await run(commandA);
  await call('value', commandB);
  await click('#curl-pin-btn');
  const editedPinned = await js('historyRows()');
  check(
    'C19 Pin targets the current edited command',
    editedPinned.some((n) => n.pinned && n.url.endsWith('/beta')),
    editedPinned
  );
  await reset();
  await run(commandA);
  await click('#curl-clear-btn');
  const selected = await active();
  await call('value', commandB);
  await click('#curl-pin-btn');
  const afterClear = await js('historyRows()');
  check(
    'C19 Clear releases the previous history selection',
    !selected && afterClear.some((n) => n.pinned && n.url.endsWith('/beta')),
    {
      stillSelected: selected?.url,
      pinned: afterClear.filter((n) => n.pinned).map((n) => n.url),
    }
  );
  await reset();
  await call('value', cmd('/pin', "-H 'X-Test: demo' --json '{}'"));
  await click('#curl-pin-btn');
  const pinnedPreview = await active();
  r = await run(await js('input.value'));
  check(
    'C20 pin preview matches inferred POST and URL',
    pinnedPreview.method === r.hit?.method &&
      pinnedPreview.url === base + '/pin',
    { pinned: pinnedPreview, actual: r.hit?.method }
  );
  await reset();
  await run(commandA);
  await call('value', commandB);
  await js('row(0)');
  const draftLost = await js(
    "input.value.includes('/alpha')&&historyRows().length===1"
  );
  check(
    'C11 history navigation keeps unsent edits or asks before replacing',
    !draftLost && (await js("historyRows().some(r=>r.method==='Draft')")),
    { rows: await js('historyRows().length'), draftLost }
  );
  await js("row(historyRows().findIndex(r=>r.method==='Draft'))");
  check(
    'C11 preserved draft can be reopened',
    await js("input.value.includes('/beta')"),
    true
  );
  await reset();
  await call('value', commandB);
  await click('#curl-new-btn');
  const draftRow = await js('historyRows().findIndex(r=>r.method==="Draft")');
  if (draftRow !== -1) await call('row', draftRow);
  check(
    'New retains unsent draft',
    draftRow >= 0 && (await js("input.value.includes('/beta')")),
    draftRow
  );
  await reset();
  await run(commandA);
  await run(commandB);
  await js('row(1)');
  await run(commandA);
  const order = await js('historyRows().map(n=>n.url)');
  check(
    'C25 most recently rerun command comes first',
    order[0]?.endsWith('/alpha'),
    order
  );
  await reset();
  await js(
    "value('curl '+ " +
      JSON.stringify(base + '/keep') +
      ");click('#curl-pin-btn');click('#curl-new-btn')"
  );
  await js(
    "for(let i=0;i<50;i++){value('curl '+" +
      JSON.stringify(base + '/draft-') +
      "+i);click('#curl-new-btn')}"
  );
  const held = await js('historyRows().filter(r=>r.pinned).length');
  check('C21 pinned entry survives 50 later drafts', held === 1, {
    pinned: held,
    total: await js('historyRows().length'),
  });
  await reset();
  await js(
    "for(let i=0;i<52;i++){value('curl '+" +
      JSON.stringify(base + '/pin-') +
      "+i);click('#curl-pin-btn');click('#curl-new-btn')}"
  );
  const count = await js('historyRows().length');
  check(
    'C21 pinning also observes the history bound',
    count === 50 &&
      (await js(
        "historyRows().every(r=>r.pinned) && input.value.endsWith('/pin-51')"
      )),
    count
  );
  await reset();
  await run(commandA);
  await call('put', cmd('/slow'));
  await wait("visible('#curl-cancel-btn')");
  const whilstRunning = await js('facts().url');
  check(
    'C18 old breakdown removed while next transfer runs',
    !whilstRunning.endsWith('/alpha'),
    whilstRunning
  );
  await call('value', commandB);
  await ready();
  const mismatch = await js(
    '({input:input.value,breakdown:facts().url,body:copy(),selection:historyRows().find(h=>h.active)?.url})'
  );
  check(
    'C18 edits during execution do not pair new input with an old response without notice',
    !mismatch.input.includes('/beta') ||
      !mismatch.body?.includes('SLOW RESPONSE') ||
      (await js(
        "/edited|previous|changed/i.test(text('.curl-tool__input-header'))"
      )),
    mismatch
  );
  await reset();
  const start = seen.length;
  await call('put', cmd('/slow'));
  await waitFor(() => seen.length > start, 'slow request arrival');
  await click('#curl-cancel-btn');
  r = await run(commandB);
  await pause(120);
  check(
    'cancel closes transport and late result stays detached',
    seen[start].aborted &&
      r.ui.url.endsWith('/beta') &&
      (await js('historyRows().length===1')),
    { aborted: seen[start].aborted, history: await js('historyRows().length') }
  );
  await reset();
  const keyboard = seen.length;
  await call('value', cmd('/slow'));
  await js('input.focus()');
  const key = (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp'])
      web.sendInputEvent({ type, keyCode, modifiers });
  };
  key('Enter', [process.platform === 'darwin' ? 'meta' : 'control']);
  await pause(220);
  key('Enter', [process.platform === 'darwin' ? 'meta' : 'control']);
  await pause(180);
  key('Escape');
  await pause(180);
  const keyCalls = seen.slice(keyboard);
  check(
    'keyboard execution and Escape cancellation',
    keyCalls.length === 1 &&
      keyCalls[0]?.path === '/slow' &&
      keyCalls[0].aborted &&
      (await js('!facts().busy')),
    keyCalls.map((h) => [h.path, h.aborted])
  );
  await reset();
  const h0 = seen.length;
  await call('put', cmd('/handoff'));
  await waitFor(() => seen.length > h0, 'active transfer');
  await click('.nav-tab[data-tab=api]');
  await wait("visible('#open-in-curl-tool')");
  await click('#open-in-curl-tool');
  await wait("input.value.includes('/from-api')");
  await pause(150);
  const owned = await js(
    "facts().busy && /previous/i.test(text('#curl-edit-state'))"
  );
  await ready();
  const handedOff = await js(
    "({preserved:input.value.includes('/from-api'),saved:historyRows().some(r=>r.url.endsWith('/handoff')&&r.status==='200'),body:facts().body})"
  );
  check(
    'C10 API handoff does not silently abort active request',
    owned &&
      seen[h0].aborted === false &&
      handedOff.saved &&
      handedOff.preserved &&
      !handedOff.body,
    { owned, aborted: seen[h0].aborted, ...handedOff }
  );
  await reset();

  const beforeClear = await run(
    cmd('/length', "-H 'X-Detail: marker-request' -d 'old-data'")
  );
  check(
    'C22 cleanup fixture was displayed before clearing',
    beforeClear.ui.requestBody === 'old-data' &&
      beforeClear.ui.headers.includes('marker-request') &&
      beforeClear.ui.body.includes('END-MARKER-RESPONSE'),
    beforeClear.ui.status
  );
  await reset();
  const retained = await js(
    "({request:q('#curl-parsed-body-content').textContent==='old-data',response:q('#curl-response-body-content').textContent.includes('END-MARKER-RESPONSE'),header:q('#curl-parsed-headers').textContent.includes('marker-request'),rows:historyRows().length})"
  );
  check(
    'C22 clearing input and history releases cached DOM data',
    !retained.request && !retained.response && !retained.header,
    retained
  );
  const commandSize = 1100 * 1024;
  const marker = seen.length;
  await js(
    'put(' +
      JSON.stringify(cmd('/paste')) +
      "+' --data-raw '+ 'a'.repeat(" +
      commandSize +
      '))'
  );
  await ready();
  const bigPost = await js(
    "({status:text('#curl-meta-status'),error:text('#curl-error-content')})"
  );
  check(
    'C24 large pasted command runs or explains native argument size limit',
    seen[marker]?.body.length === commandSize ||
      /too (large|long)|size|length|bytes|limit/i.test(bigPost.error),
    { bytes: commandSize, arrivals: seen.length - marker, ...bigPost }
  );
  await reset();
  try {
    await terminal(['--data-raw', 'a'.repeat(commandSize), '--version']);
    log('Native argv control', 'accepted');
  } catch (error) {
    log('Native argv control', error.code);
  }
  const manyHeaders = Array.from(
    { length: 28 },
    (_, i) => "-H 'X-Example-" + i + ': example-' + i + "'"
  ).join(' ');
  await run(cmd('/tall', manyHeaders));
  const layout = () => js('(' + geometry.toString() + ')()');
  await pause(160);
  const regular = await layout();
  win.unmaximize();
  win.setSize(800, 600);
  await pause(360);
  const narrow = await layout();
  const variants = [];
  for (let i = 0; i < 2; i++) {
    for (const theme of [
      'sky',
      'emerald',
      'amber',
      'coral',
      'magenta',
      'teal',
    ]) {
      web.send('menu:action', { action: 'set-theme', theme });
      await wait('document.body.dataset.theme===' + JSON.stringify(theme));
      const geometry = await layout();
      variants.push({
        theme,
        vertical: await js(
          "q('.workspace-area').classList.contains('layout-vertical')"
        ),
        reachable: geometry.readable,
      });
    }
    await click('#layout-toggle-btn');
  }
  check(
    'C23 the last header is reachable in all six themes and both layouts',
    variants.every((v) => v.reachable) &&
      new Set(variants.map((v) => v.vertical)).size === 2,
    variants.length
  );
  check(
    'C23 all request headers remain reachable at normal and minimum size',
    regular.readable && narrow.readable,
    { regular, narrow }
  );
  await click('#curl-toggle-parsed');
  await pause(60);
  const toggle = await js(
    "!visible('#curl-parsed-body')&&text('#curl-toggle-parsed')==='Show'"
  );
  await click('#curl-toggle-parsed');
  check(
    'toggle restores parsed view',
    toggle && (await js("visible('#curl-parsed-body')")),
    toggle
  );
  win.setSize(1250, 850);
  await pause(250);
  await reset();
  await run(cmd('/json'));
  await click('.nav-tab[data-tab=notepad]');
  await pause(500);
  await openCurl();
  await pause(300);
  // One UI-thread timer and a browser long-task observer, no reads of editor contents.
  const beginProbe = () => js('(' + startProbe.toString() + ')()');
  const finishProbe = () => js('(' + endProbe.toString() + ')()');
  const probe = async (route) => {
    await call('put', cmd(route));
    await click('.nav-tab[data-tab=notepad]');
    await pause(120);
    await beginProbe();
    await wait("q('#curl-loading').style.display==='none'");
    await pause(400);
    const stats = await finishProbe();
    stats.whileInNotepad = await js(
      "q('#notepad-tab').classList.contains('active')"
    );
    stats.bytes =
      route === '/big'
        ? Buffer.byteLength(large)
        : route === '/huge'
          ? Buffer.byteLength(large) * 3 + 4
          : 13;
    stats.editorMounted = await js(
      "!!q('#curl-response-body-content :is(.monaco-editor,.cm-editor)')"
    );
    await beginProbe();
    await openCurl();
    await wait(
      "!!q('#curl-response-body-content .pretty-json-editor .cm-content .cm-line')"
    );
    await pause(120);
    const visible = await finishProbe();
    const fullCopy = await js('copy()?.length');
    check(
      'C09 opening ' +
        route +
        ' renders the document and copies the full response',
      fullCopy === stats.bytes && visible.maxGap < 100 && visible.longest < 50,
      { fullCopy, ...visible }
    );
    return stats;
  };
  await beginProbe();
  await pause(500);
  log('Idle timer control', await finishProbe());
  await click('.nav-tab[data-tab=notepad]');
  await pause(200);
  await beginProbe();
  const ipcStats = await js(
    "window.restbro.curl.execute({id:'curl-qa-wire',rawCommand:" +
      JSON.stringify(cmd('/huge')) +
      '}).then(r=>({bytes:r.size,status:r.status}))'
  );
  await pause(350);
  log('Same native request and IPC without UI rendering', {
    ...ipcStats,
    ...(await finishProbe()),
  });
  await openCurl();
  await pause(250);
  const perf = await probe('/big');
  log('Hidden cURL medium response', perf);
  const huge = await probe('/huge');
  check(
    'C09 processing a large response in hidden cURL leaves Notepad responsive',
    huge.whileInNotepad &&
      !huge.editorMounted &&
      huge.maxGap < 100 &&
      huge.longest < 50,
    huge
  );
  await run(commandA);
  await pause(250);
  await beginProbe();
  await js('row(1)');
  await wait(
    "!!q('#curl-response-body-content .pretty-json-editor .cm-content .cm-line')"
  );
  await pause(420);
  const redraw = await finishProbe();
  check(
    'C09 reopening large history avoids long UI stalls',
    redraw.maxGap < 100 &&
      redraw.longest < 50 &&
      (await js('copy()?.length')) === huge.bytes,
    redraw
  );
  await reset();
  await pause(200);
  await click('.nav-tab[data-tab=api]');
  await click('.request-tab[data-tab-id="qa-head"]');
  await wait(
    "q('#request-url').value.includes('/api-head')&&q('#request-method').value==='HEAD'"
  );
  if (
    !(await js(
      "q('#request-url').value.startsWith(" + JSON.stringify(base + '/') + ')'
    ))
  )
    throw Error('Expected a local HEAD request');
  const headIndex = seen.length;
  await click('#send-request');
  await waitFor(
    () => seen.length > headIndex && seen[headIndex].closed,
    'normal HEAD control'
  );
  await pause(200);
  await click('#api-tab .tab[data-section=curl]');
  await wait("q('#curl-command-output').value.includes('/api-head')");
  await pause(150);
  const warning = await js(
    "({query:q('#curl-command-output').value.includes('DISPOSABLE_QUERY'),warning:visible('#curl-credential-warning'),redaction:visible('#copy-curl-redacted')})"
  );
  check(
    'C01 query-only API key triggers sharing warning',
    warning.query && warning.warning && warning.redaction,
    warning
  );
  await click('#open-in-curl-tool');
  await wait("visible('#curl-tool-input')&&input.value.includes('/api-head')");
  const generatedHead = await js('input.value');
  if (
    !generatedHead.includes(base + '/api-head') ||
    /https?:\/\/(?!127\.0\.0\.1:)/.test(generatedHead)
  )
    throw Error('Expected local HEAD only');
  r = await run(generatedHead);
  check(
    'C04 API HEAD round-trip with a nonzero Content-Length',
    r.hit?.method === 'HEAD' && r.ui.status.includes('200') && !r.ui.error,
    {
      wire: r.hit?.method,
      usesXHead: generatedHead.includes('-X HEAD'),
      error: r.ui.error,
      status: r.ui.status,
    }
  );
  r = await run(cmd('/api-head', '-I'));
  check(
    'native -I control with a nonzero Content-Length',
    r.hit?.method === 'HEAD' && !r.ui.error,
    r.ui.status
  );
  await reset();
  // Force a renderer reload, e.g. a state restore. Ordinary tab switches never reload.
  await call('put', cmd('/owner', '--retry 1 --retry-delay 3'));
  await waitFor(
    () => seen.some((h) => h.path === '/owner' && h.closed),
    'first retryable reply'
  );
  await pause(120);
  const reloading = once(web, 'did-finish-load');
  web.reload();
  await reloading;
  await setup();
  await openCurl();
  const tReady = Date.now();
  await pause(3200);
  const owner = seen.filter((h) => h.path === '/owner');
  const state = await js(
    '({cancel:visible("#curl-cancel-btn"),history:historyRows().length,command:input.value.length})'
  );
  check(
    'C02 a renderer reload leaves no unowned retry',
    owner.length === 1 || state.cancel,
    {
      attempts: owner.length,
      secondAfterReadyMs: owner[1] ? owner[1].started - tReady : null,
      ...state,
    }
  );

  fixture.close();
  log('Totals', { passes, failures });
  return checkMode && failures ? 1 : 0;
}

function geometry() {
  const p = q('#curl-parsed-section');
  const h = q('#curl-parsed-headers');
  const tail = h.lastElementChild;
  const canScroll = (el) =>
    ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) &&
    el.scrollHeight > el.clientHeight;
  const hiddenBy = Math.round(
    tail.getBoundingClientRect().bottom - p.getBoundingClientRect().bottom
  );
  const scroller = [p, h, q('#curl-parsed-body')].find(canScroll);
  const scroll = !!scroller;
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
  const reachable =
    tail.getBoundingClientRect().bottom <=
      p.getBoundingClientRect().bottom + 1 &&
    tail.getBoundingClientRect().top >= p.getBoundingClientRect().top - 1;
  if (scroller) scroller.scrollTop = 0;
  return {
    w: innerWidth,
    h: innerHeight,
    rows: h.childElementCount,
    box: p.clientHeight,
    needed: p.scrollHeight,
    hiddenBy,
    scroll,
    readable: reachable,
  };
}
function startProbe() {
  window.tasks.length = 0;
  window.gaps = [];
  let previous = performance.now();
  window.clock = setInterval(() => {
    const t = performance.now();
    gaps.push(t - previous);
    previous = t;
  }, 12);
}
function endProbe() {
  clearInterval(clock);
  return {
    maxGap: Math.round(Math.max(0, ...gaps)),
    longest: Math.max(0, ...tasks),
    tasks: tasks.length,
  };
}
