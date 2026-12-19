/**
 * Run after npm run build, from the app root, with Node.
 * node docs/qa/load-testing-replay.cjs [--check]
 * Uses a fresh Electron profile and a private loopback HTTP fixture.
 * No real workspace, external target, clipboard or debug port is needed.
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
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'restbro-loadtest-replay-')
  );
  try {
    const child = spawnSync(
      require('electron'),
      [__filename, '--user-data-dir=' + dir, ...(checkMode ? ['--check'] : [])],
      {
        cwd: root,
        stdio: 'inherit',
        timeout: 95000,
        env: { ...process.env, RESTBRO_QA_PROFILE: dir },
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
    !path.basename(dir).startsWith('restbro-loadtest-replay-')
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

async function main(app, dir) {
  const seen = [];
  const fixture = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const sample = {
      url: req.url,
      method: req.method,
      media: req.headers['content-type'],
      auth: !!req.headers.authorization,
      body: '',
      tag: req.headers['x-mark'],
    };
    seen.push(sample);
    req.on('data', (part) => {
      sample.body += part.toString();
    });
    req.on('end', () => {
      if (url.pathname === '/drop') {
        req.socket.destroy();
        return;
      }
      setTimeout(
        () => {
          if (res.destroyed) return;
          res.writeHead(Number(url.searchParams.get('code')) || 200, {
            'Content-Type': 'application/json',
          });
          res.end(
            url.pathname === '/token'
              ? JSON.stringify({
                  access_token: 'dummy-only',
                  expires_in: 300,
                  token_type: 'Bearer',
                })
              : '{"ok":true}'
          );
        },
        Number(url.searchParams.get('delay')) || 0
      );
    });
  });
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const origin = 'http://127.0.0.1:' + fixture.address().port;
  const seed = {
    hasSeededDefaults: true,
    hasCompletedThemeOnboarding: true,
    history: [],
    openTabs: [],
    environments: ['east', 'west'].map((id) => ({
      id,
      name: id,
      variables: { region: id, origin },
    })),
    activeEnvironmentId: 'east',
    collections: [
      {
        id: 'local',
        type: 'request',
        name: 'Fixture',
        request: {
          id: 'saved',
          name: 'Fixture',
          url: origin + '/saved',
          method: 'GET',
          headers: {},
        },
      },
    ],
  };
  fs.writeFileSync(path.join(dir, 'database.json'), JSON.stringify(seed), {
    flag: 'wx',
  });
  const created = once(app, 'browser-window-created');
  require(entry);
  const [, win] = await created;
  const web = win.webContents;
  await once(web, 'did-finish-load');
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const js = (source) => web.executeJavaScript(source);
  const wait = async (condition, timeout = 5000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await js(condition)) return;
      await pause(40);
    }
    throw Error('Timed out waiting for ' + condition);
  };
  await js('(' + install.toString() + ')(' + JSON.stringify(origin) + ')');
  await wait("!!q('#start-test-btn') && !!q('.loadtest-history')");
  await js("clickQA('.nav-tab[data-tab=load-testing]')");
  let failures = 0;
  const check = (title, ok, evidence) => {
    if (!ok) failures++;
    process.stdout.write(
      (ok ? 'PASS ' : 'FAIL ') + title + ' ' + JSON.stringify(evidence) + '\n'
    );
  };
  const back = async () => {
    if (await js("!!q('#loadtest-back-btn')"))
      await js("clickQA('#loadtest-back-btn')");
    await wait("!!q('.loadtest-history') && !!q('#start-test-btn')");
    await pause(90);
  };
  async function run(options, delay = 0, midway) {
    const index = seen.length;
    const count = await js('resultsQA.length');
    await js('launchQA(' + JSON.stringify(options) + ')');
    if (midway) {
      await pause(delay);
      await midway();
    }
    await wait(
      'resultsQA.length>' + count + " || !!q('#validation-errors .error-item')"
    );
    const summary = await js('resultsQA[' + count + '] ?? null');
    await pause(90);
    return { summary, calls: seen.slice(index) };
  }
  // A real server error is a control for the local failures below.
  let r = await run({ url: '/real?code=429' });
  check(
    'real HTTP response',
    r.calls.length === 1 && r.summary?.codeCounts['429'] === 1,
    r.summary?.codeCounts
  );
  await back();
  let draining;
  r = await run({ url: '/slow?delay=800' }, 1300, async () => {
    draining = await js(
      "[q('#stat-sent')?.textContent,q('#stat-inflight')?.textContent,q('#eta-time')?.textContent,!!q('#cancel-test-btn')]"
    );
  });
  check(
    'progress during drain',
    draining[0] === '1' &&
      draining[1] === '1' &&
      /waiting/i.test(draining[2]) &&
      draining[3],
    draining
  );

  const s = r.summary;
  check(
    'actual elapsed time includes pending responses',
    s && Math.abs(s.observed - s.finishedAt) < 150,
    s && { reported: s.wallTimeMs, observed: s.observed - s.startedAt }
  );
  await back();
  r = await run({ url: '/bad/{{absent}}', rpm: 120 });
  check(
    'local rejection contributes no HTTP statuses',
    r.calls.length === 0 &&
      (!r.summary || (!r.summary.sent && !r.summary.codeCounts['400'])),
    { received: r.calls.length, reported: r.summary?.codeCounts }
  );
  await back();
  r = await run({ url: '/switch/{{region}}', rpm: 180, seconds: 2 }, 850, () =>
    js("putQA('#environment-dropdown','west')")
  );
  check(
    'one environment per run',
    r.calls.length > 0 && r.calls.every((x) => x.url === '/switch/east'),
    r.calls.map((x) => x.url)
  );
  await back();
  await js("putQA('#environment-dropdown','east')");
  await pause(150);
  r = await run({ url: '/cancel?delay=1600', rpm: 300, seconds: 3 }, 650, () =>
    js("clickQA('#cancel-test-btn')")
  );
  check(
    'cancelled requests excluded from service errors',
    r.calls.length > 0 &&
      r.summary?.error === 0 &&
      r.summary?.cancelled === r.calls.length &&
      r.summary.outcome === 'cancelled' &&
      !r.summary.responses &&
      !r.summary.p95,
    { received: r.calls.length, errors: r.summary?.error }
  );
  await back();
  await js(
    "putQA('#target-url',originQA+'/draft');putQA('#rpm-input','720');clickQA('.loadtest-history-view')"
  );
  await back();
  const draft = await js("[q('#target-url').value,q('#rpm-input').value]");
  check(
    'View and Back retain draft',
    draft[0] === origin + '/draft' && draft[1] === '720',
    draft
  );
  await js(
    "clickQA('input.target-radio[value=collection]');clickQA('.loadtest-collection-item[data-request-id=saved]')"
  );
  const editable = await js(
    "!q('#target-url').readOnly && !q('#target-url').disabled"
  );
  if (editable) {
    await js(
      "putQA('#target-url',originQA+'/edited');putQA('#target-method','POST')"
    );
    r = await run({});
    check(
      'edited collection target matches actual dispatch',
      r.calls.length === 1 &&
        r.calls.every((x) => x.method === 'POST' && x.url === '/edited'),
      r.calls.map((x) => [x.method, x.url])
    );
    await back();
  }
  await js("clickQA('input.target-radio[value=adhoc]');fillPairsQA()");
  r = await run({ url: '/params' });
  const params = new URL(r.calls[0]?.url ?? '/', origin).searchParams;
  check(
    'repeated and empty parameters survive',
    params.getAll('tag').join(',') === 'red,blue' && params.has('flag'),
    r.calls[0]?.url
  );
  await back();
  const url = await js('prepareHandoffQA()');
  if (url !== origin + '/second')
    throw Error('Unexpected handoff URL. No request sent.');
  r = await run({});
  const call = r.calls[0];
  check(
    'new request cannot inherit the previous body or authorization',
    call &&
      call.url === '/second?tag=second' &&
      !call.auth &&
      !call.tag &&
      !call.body,
    {
      auth: call?.auth,
      oldHeader: !!call?.tag,
      oldBody: call?.body === 'first-body',
    }
  );
  await back();
  // A handoff during a run must not strand the original job.
  const prior = await js('resultsQA.length');
  await js(
    "openQA({id:'a',method:'GET',url:originQA+'/first',headers:{}});launchQA({rpm:180,seconds:2})"
  );
  await wait("!!q('#cancel-test-btn')");
  await pause(490);
  await js("openQA({id:'b',method:'GET',url:originQA+'/next',headers:{}})");
  await pause(200);
  const canCancel = await js("!!q('#cancel-test-btn')");
  const active = seen.filter((x) => x.url === '/first').length;
  await wait('resultsQA.length>' + prior);
  const final = seen.filter((x) => x.url === '/first').length;
  check(
    'active run keeps cancellation control',
    canCancel || active === final,
    { canCancel, subsequentCalls: final - active }
  );
  await back();

  // A second click during asynchronous setup must not start a second job.
  const beforeAuth = await js('resultsQA.length');
  await js(
    "openQA({id:'auth',url:originQA+'/duplicate',method:'GET',headers:{},auth:{type:'oauth2',config:{grantType:'client_credentials',tokenUrl:originQA+'/token?delay=850',clientId:'fixture',clientSecret:'fixture'}}});launchQA({rpm:120,seconds:1})"
  );
  await pause(250);
  await js("q('#start-test-btn')?.click()");
  await wait('resultsQA.length>' + beforeAuth);
  await pause(650);
  const count = seen.filter((x) => x.url === '/duplicate').length;
  const summaries = await js('resultsQA.length-' + beforeAuth);
  check(
    'repeated Start during OAuth launches one run',
    count === 2 && summaries === 1,
    { planned: 2, received: count, summaries }
  );

  await back();
  const reset = async (request = {}) =>
    js(
      'openQA(' +
        JSON.stringify({
          id: 'fixture',
          method: 'GET',
          url: origin + '/validation',
          headers: {},
          ...request,
        }) +
        ')'
    );
  await reset();
  const authStart = await js('resultsQA.length');
  await js(
    "openQA({id:'auth',url:originQA+'/never',method:'GET',headers:{},auth:{type:'oauth2',config:{grantType:'client_credentials',tokenUrl:originQA+'/token?delay=900',clientId:'fixture',clientSecret:'fixture'}}});launchQA({rpm:60})"
  );
  await wait("!!q('#cancel-test-btn')");
  await pause(190);
  await js("clickQA('#cancel-test-btn')");
  await wait('resultsQA.length>' + authStart);
  await pause(1800);
  const cancelled = await js('resultsQA[' + authStart + ']');
  check(
    'cancel during OAuth never starts traffic',
    cancelled.outcome === 'cancelled' &&
      !cancelled.sent &&
      !seen.some((s) => s.url === '/never'),
    cancelled.outcome
  );
  await back();
  await reset();
  r = await run({ rpm: 119.9, seconds: 1.9, timeout: 1500.5 });
  check(
    'fractional settings rejected',
    !r.summary &&
      !r.calls.length &&
      (await js(
        "document.querySelectorAll('#validation-errors .error-item').length===3"
      )),
    r.calls.length
  );
  await reset({ url: '{{origin}}/preview/{{region}}' });
  await js("putQA('#loadtest-environment','west')");
  r = await run({ rpm: '6e1' });
  check(
    'templated origin and full numeric input',
    r.calls.length === 1 &&
      r.calls[0].url === '/preview/west' &&
      r.summary.report.environmentName === 'west',
    r.calls[0]?.url
  );
  await back();
  await reset({ url: 'ftp://127.0.0.1/blocked' });
  const protocolRejected = await js(
    "clickQA('#start-test-btn'); !!q('#validation-errors .error-item')"
  );
  check(
    'unsupported scheme rejected before start',
    protocolRejected,
    protocolRejected
  );
  if (!protocolRejected) throw Error('Unsupported protocol accepted');
  await reset({
    url: origin + '/json',
    method: 'POST',
    body: { type: 'json', content: '{"draft":42}' },
  });
  await js(`clickQA('input[name="target-body-type"][value="none"]')`);
  r = await run({});
  const suppressed = r.calls[0]?.body === '';
  await back();
  await js(`clickQA('input[name="target-body-type"][value="json"]')`);
  r = await run({});
  check(
    'None suppresses the JSON body without losing the draft',
    suppressed && r.calls[0]?.body === '{"draft":42}',
    r.calls[0]?.body
  );
  await back();
  const attachment = path.join(dir, 'attachment.txt');
  fs.writeFileSync(attachment, 'synthetic-attachment');
  await reset({
    url: origin + '/multipart',
    method: 'POST',
    body: {
      type: 'form-data',
      content: '',
      formDataFields: [
        { key: 'city', value: '{{region}}', enabled: true, type: 'text' },
        {
          key: 'sample',
          value: attachment,
          enabled: true,
          type: 'file',
          fileName: 'attachment.txt',
        },
      ],
    },
  });
  r = await run({});
  check(
    'multipart text and temporary file',
    r.calls[0]?.media?.startsWith('multipart/form-data; boundary=') &&
      r.calls[0]?.body.includes('west') &&
      r.calls[0]?.body.includes('synthetic-attachment'),
    r.calls[0]?.media
  );
  await back();
  await reset({
    url: origin + '/xml',
    method: 'POST',
    body: {
      type: 'raw',
      format: 'xml',
      contentType: 'application/xml',
      content: '<test/>',
    },
  });
  r = await run({});
  check(
    'XML content type preserved',
    r.calls[0]?.media === 'application/xml' && r.calls[0]?.body === '<test/>',
    r.calls[0]?.media
  );
  await back();
  await reset();
  r = await run({ url: '/overload?delay=1250', rpm: 3600, timeout: 3000 });
  check(
    'saturated plan reports under-delivery',
    r.summary?.outcome === 'incomplete' &&
      r.summary.sent === 32 &&
      r.summary.unsent === 28 &&
      r.summary.responses === r.calls.length &&
      r.summary.success === 32,
    { sent: r.summary?.sent, missed: r.summary?.unsent }
  );
  await back();
  for (const [url, failure] of [
    ['/drop', 'network'],
    ['/late?delay=1800', 'timeout'],
    ['/real?code=408', null],
  ]) {
    r = await run({ url, timeout: 1000 });
    const result = r.summary;
    check(
      'client vs HTTP ' + url,
      result &&
        r.calls.length === 1 &&
        (failure
          ? result.failures[failure] === 1 &&
            !result.responses &&
            !Object.keys(result.codeCounts).length &&
            result.throughputRps === 0
          : result.codeCounts['408'] === 1 && result.responses === 1),
      { failures: result?.failures, codes: result?.codeCounts }
    );
    await back();
  }
  const leaks = await js('(' + countListeners.toString() + ')()');
  check(
    '50 variable edits release window and document listeners',
    leaks === 0,
    leaks
  );
  await js(
    "clickQA('input.target-radio[value=collection]');clickQA('.loadtest-collection-item[data-request-id=saved]');putQA('#target-url',originQA+'/exports/{{region}}?access_token=TEST_PRIVATE_VALUE');putQA('#target-params-editor .key-input','color');putQA('#target-params-editor .value-input','blue')"
  );
  r = await run({});
  const report = r.summary?.report;
  const display = await js("q('#load-testing-tab').textContent");
  const safeUrl = origin + '/exports/west?access_token=[redacted]&color=blue';
  check(
    'redacted saved target matches transport',
    r.calls[0]?.url ===
      '/exports/west?access_token=TEST_PRIVATE_VALUE&color=blue' &&
      report?.url === safeUrl &&
      report.kind === 'collection' &&
      report.environmentName === 'west' &&
      !display.includes('TEST_PRIVATE_VALUE'),
    report?.url
  );
  await back();
  await pause(750);
  const db = JSON.parse(
    fs.readFileSync(path.join(dir, 'database.json'), 'utf8')
  );
  const stored = db.loadTestHistory?.find(
    (item) => item.id === r.summary.runId
  );
  check(
    'only sanitized target reaches persistent history',
    stored?.summary?.report?.url === safeUrl &&
      !JSON.stringify(db.loadTestHistory).includes('TEST_PRIVATE_VALUE'),
    stored?.targetLabel
  );
  await js("clickQA('.loadtest-history-view')");
  const { dialog } = require('electron');
  const save = dialog.showSaveDialog;
  const csvPath = path.join(dir, 'qa.csv');
  const pdfPath = path.join(dir, 'qa.pdf');
  try {
    dialog.showSaveDialog = async ({ defaultPath }) => ({
      canceled: false,
      filePath: defaultPath.endsWith('.csv') ? csvPath : pdfPath,
    });
    await js("clickQA('#export-csv-btn')");
    await waitFile(csvPath);
    const csv = fs.readFileSync(csvPath, 'utf8');
    check(
      'CSV shows resolved method, URL and environment',
      csv.includes(',GET,' + safeUrl + ',200,') &&
        csv.includes(',west') &&
        !csv.includes('TEST_PRIVATE_VALUE'),
      csv.length
    );
    await js("clickQA('#export-pdf-btn')");
    await waitFile(pdfPath);
    const pdf = fs.readFileSync(pdfPath);
    check(
      'historical PDF generated',
      pdf.toString('ascii', 0, 4) === '%PDF',
      pdf.length
    );
    if (process.platform === 'darwin') {
      const extracted = spawnSync(
        '/usr/bin/swift',
        [
          '-e',
          'import Foundation; import PDFKit; print(PDFDocument(url:URL(fileURLWithPath:CommandLine.arguments[1]))?.string ?? "")',
          pdfPath,
        ],
        { encoding: 'utf8', timeout: 20000 }
      );
      const content = extracted.stdout?.replace(/\s+/g, '') ?? '';
      check(
        'PDF shows resolved, redacted destination and environment',
        content.includes('GET' + safeUrl) &&
          content.includes('Environmentwest') &&
          !content.includes('TEST_PRIVATE_VALUE'),
        content.length
      );
    }
    // A fresh renderer has no in-memory sample handle. Reopen persisted history.
    const reloaded = once(web, 'did-finish-load');
    web.reload();
    await reloaded;
    await js('(' + install.toString() + ')(' + JSON.stringify(origin) + ')');
    await wait("!!q('.loadtest-history-view')");
    await js(
      "clickQA('.nav-tab[data-tab=load-testing]');clickQA('.loadtest-history-view')"
    );
    const historical = await js(
      "[q('#export-csv-btn').disabled,!q('#export-pdf-btn').disabled,q('#load-testing-tab').textContent.includes('TEST_PRIVATE_VALUE')]"
    );
    check(
      'after reload history keeps PDF and disables unavailable samples',
      historical[0] && historical[1] && !historical[2],
      historical
    );
  } finally {
    dialog.showSaveDialog = save;
  }
  async function waitFile(filename) {
    for (let i = 0; i < 150; i++) {
      if (fs.existsSync(filename) && fs.statSync(filename).size) return;
      await pause(50);
    }
    throw Error('Export failed for ' + path.basename(filename));
  }
  await back();
  await js(
    `document.dispatchEvent(new CustomEvent('loadtest-prefill-request',{detail:{collectionId:'local',request:{id:'saved',url:originQA+'/unsaved',method:'POST',headers:{'X-Mark':'unsaved'}}}}))`
  );
  const preview = await js(
    "[q('#target-method').value,q('#target-url').value,q('#target-headers-editor .value-input').value]"
  );
  r = await run({});
  check(
    'API handoff previews and sends unsaved saved-request edits',
    preview.join(' ') === 'POST ' + origin + '/unsaved unsaved' &&
      r.calls.length === 1 &&
      r.calls[0].method === 'POST' &&
      r.calls[0].url === '/unsaved' &&
      r.calls[0].tag === 'unsaved',
    preview
  );
  await back();
  await reset();
  r = await run({ url: '/fast', rpm: 10000, seconds: 2 });
  check(
    'maximum rate control',
    r.calls.length === 333 &&
      r.summary?.responses === 333 &&
      r.summary?.outcome === 'completed',
    r.calls.length
  );
  await back();
  await js("launchQA({url:'/owner',rpm:300,seconds:5})");
  await wait("!!q('#cancel-test-btn')");
  await pause(500);
  const ownerReload = once(web, 'did-finish-load');
  web.reload();
  await ownerReload;
  await js('(' + install.toString() + ')(' + JSON.stringify(origin) + ')');
  await wait("!!q('.loadtest-history-view')");
  const latest = await js(
    'window.restbro.loadtest.history().then(items=>items[0]?.summary)'
  );
  const arrivals = seen.filter((item) => item.url === '/owner').length;
  await pause(750);
  check(
    'reloading the owner stops traffic and saves the cancelled run',
    latest?.report?.url === origin + '/owner' &&
      latest?.outcome === 'cancelled' &&
      arrivals > 0 &&
      arrivals === seen.filter((item) => item.url === '/owner').length,
    { arrivals, outcome: latest?.outcome }
  );
  fixture.close();
  process.stdout.write(failures + ' regression checks failed.\n');
  return checkMode && failures ? 1 : 0;
}

// Only use the public renderer bridge, DOM events and synthetic request data.
function install(origin) {
  window.originQA = origin;
  window.q = (selector) => document.querySelector(selector);
  window.clickQA = (selector) => q(selector).click();
  window.putQA = (selector, value) => {
    const el = q(selector);
    el.value = value;
    for (const event of ['input', 'change'])
      el.dispatchEvent(new Event(event, { bubbles: true }));
  };
  window.resultsQA = [];
  window.restbro.loadtest.onSummary((s) =>
    resultsQA.push({ ...s, observed: Date.now() })
  );
  window.launchQA = ({ url, rpm = 60, seconds = 1, timeout = 2500 }) => {
    if (url) putQA('#target-url', origin + url);
    if (
      !q('#target-url')
        .value.replace(/^\{\{origin\}\}/, origin)
        .startsWith(origin + '/')
    )
      throw Error('Expected local target');
    putQA('#rpm-input', rpm);
    putQA('#duration-value', seconds);
    putQA('#duration-unit', 'seconds');
    putQA('#timeout-input', timeout);
    clickQA('#start-test-btn');
  };
  window.fillPairsQA = () => {
    for (const [i, key, value] of [
      [0, 'tag', 'red'],
      [1, 'tag', 'blue'],
      [2, 'flag', ''],
    ]) {
      if (i) clickQA('#adhoc-editor .add-param-btn');
      putQA('#target-params-editor .kv-row:last-child .key-input', key);
      putQA('#target-params-editor .kv-row:last-child .value-input', value);
    }
  };
  window.openQA = (request) =>
    document.dispatchEvent(
      new CustomEvent('loadtest-prefill-request', { detail: { request } })
    );
  window.prepareHandoffQA = () => {
    openQA({
      id: 'first',
      method: 'POST',
      url: origin + '/first',
      headers: { 'X-Mark': 'first' },
      auth: { type: 'bearer', config: { token: 'dummy-only' } },
      body: { type: 'raw', content: 'first-body' },
    });
    q('#target-params-editor .remove-btn')?.click();
    q('#target-headers-editor .remove-btn')?.click();
    openQA({
      id: 'second',
      method: 'POST',
      url: origin + '/second',
      params: { tag: 'second' },
      headers: {},
    });
    return q('#target-url').value;
  };
}

function countListeners() {
  const counts = [];
  const originals = [];
  for (const [node, name] of [
    [window, 'resize'],
    [document, 'click'],
  ]) {
    const listeners = new Set();
    counts.push(listeners);
    const add = node.addEventListener,
      remove = node.removeEventListener;
    originals.push(() => {
      node.addEventListener = add;
      node.removeEventListener = remove;
    });
    node.addEventListener = function (type, handler, ...args) {
      if (type === name) listeners.add(handler);
      return add.call(this, type, handler, ...args);
    };
    node.removeEventListener = function (type, handler, ...args) {
      if (type === name) listeners.delete(handler);
      return remove.call(this, type, handler, ...args);
    };
  }
  try {
    for (let i = 0; i < 50; i++) {
      putQA('#target-url', originQA + '/{{region}}');
      putQA('#target-url', originQA + '/plain');
    }
    return counts.reduce((n, list) => n + list.size, 0);
  } finally {
    originals.forEach((fn) => fn());
  }
}
