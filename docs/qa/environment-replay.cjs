/** Desktop regression check. Uses a throwaway profile and fake file dialogs.
 * Build first, then run node docs/qa/environment-replay.cjs.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const prefix = 'restbro-environments-';
if (!process.versions.electron) {
  const profile = fs.mkdtempDisposableSync(path.join(os.tmpdir(), prefix));
  try {
    const result = spawnSync(
      require('electron'),
      [__filename, '--user-data-dir=' + profile.path],
      {
        cwd: root,
        stdio: 'inherit',
        timeout: 70000,
        env: { ...process.env, RESTBRO_QA_PROFILE: profile.path },
      }
    );
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 2;
  } finally {
    profile.remove();
  }
} else {
  const { app, dialog } = require('electron');
  const dir = process.env.RESTBRO_QA_PROFILE;
  assert(
    dir &&
      path.basename(dir).startsWith(prefix) &&
      process.argv.includes('--user-data-dir=' + dir)
  );
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
  process.argv = process.argv.filter((arg) => arg !== __filename);
  setTimeout(() => app.exit(2), 60000);
  run(app, dialog, dir)
    .then(() => app.exit(0))
    .catch((err) => {
      console.error(err);
      app.exit(1);
    });
}
async function run(app, dialog, dir) {
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));
  const say = (label) => process.stdout.write(label + '\n');
  const tmp = (file) => path.join(dir, file);
  const req = {
    name: 'Check',
    id: 'r',
    method: 'GET',
    url: '{{host}}/v1/{{id}}',
    headers: {},
    collectionId: 'item',
  };
  const fixture = {
    hasSeededDefaults: true,
    hasCompletedThemeOnboarding: true,
    activeEnvironmentId: 'qa',
    environments: [
      {
        name: 'Base',
        id: 'base',
        variables: { id: '1', host: 'https://example.test' },
      },
      {
        name: 'QA',
        id: 'qa',
        variables: { region: 'west', timeout: '50' },
        parentId: 'base',
        protection: 'confirm',
      },
    ],
    globals: { variables: { demo: 'test' } },
    collections: [
      { id: 'folder', type: 'folder', name: 'Example' },
      {
        id: 'item',
        parentId: 'folder',
        name: 'Check',
        type: 'request',
        request: req,
      },
    ],
    openTabs: [
      {
        id: 't',
        name: 'Check',
        request: req,
        collectionId: 'item',
        isModified: false,
      },
    ],
    activeTabId: 't',
    history: [],
  };
  fs.writeFileSync(tmp('database.json'), JSON.stringify(fixture));
  fs.writeFileSync(tmp('sample.env'), 'extra="sample"\n');
  dialog.showOpenDialog = async () => ({
    canceled: false,
    filePaths: [tmp('sample.env')],
  });
  dialog.showSaveDialog = async () => ({
    canceled: false,
    filePath: tmp('public.env'),
  });
  dialog.showMessageBox = async () => ({ response: 0 });
  dialog.showErrorBox = () => {
    throw Error('Startup failed');
  };
  const created = once(app, 'browser-window-created');
  require(path.join(root, 'dist/main/main/index.js'));
  const [, win] = await created;
  const web = win.webContents;
  await once(web, 'did-finish-load');
  const js = (s) => web.executeJavaScript(s);
  const wait = async (expr) => {
    for (let i = 0; i < 120; i++) {
      if (await js(expr)) return;
      await pause(50);
    }
    throw Error('Timeout ' + expr);
  };
  await wait("!!document.querySelector('.environment-switcher')");
  await pause(800);
  await js(`window.q=s=>document.querySelector(s);
 window.button=(label,area='.env-manager')=>[...q(area).querySelectorAll('button')].find(b=>b.textContent===label);
 window.fill=(el,v,type='input')=>{el.value=v;el.dispatchEvent(new Event(type,{bubbles:true}))};
 window.showManager=()=>q('button[title="Manage Environments"]').click();
 window.dismiss=()=>button('Close','.env-panel').click();
 showManager()`);
  await wait("!!q('.env-manager')");
  await pause(400);
  assert.equal(
    await js("q('.env-inherited summary').textContent"),
    '2 inherited from Base'
  );
  const badge = await js("q('.env-target').textContent");
  assert.equal(badge, 'Protected · QA');
  say('PASS restored protection badge');
  for (const theme of ['teal', 'sky', 'emerald', 'amber', 'coral', 'magenta']) {
    await js(
      "q('#theme-button').click();q('.theme-onboarding-swatch[title=" +
        theme +
        "]').click()"
    );
    await wait("!q('.theme-onboarding-overlay')");
    assert.equal(await js("document.body.getAttribute('data-theme')"), theme);
    assert(
      await js(
        "q('.env-manager').getBoundingClientRect().width>500 && q('.env-row input').getBoundingClientRect().height>0 && getComputedStyle(q('.env-filter')).color!==getComputedStyle(q('.env-filter')).backgroundColor"
      )
    );
  }
  say('PASS six theme layouts');
  for (const [width, height] of [
    [1400, 900],
    [800, 600],
  ]) {
    win.setSize(width, height);
    await pause(100);
    const stats = await js(
      `(()=>{const box=q('.env-manager'),row=q('.env-row'),add=button('+ Add Variable');return [innerWidth,box.clientWidth,box.scrollWidth, row.getBoundingClientRect().height,add.getBoundingClientRect().bottom,box.getBoundingClientRect().bottom, row.parentElement.parentElement.clientHeight]})()`
    );
    say('Layout ' + JSON.stringify(stats));
    assert(
      stats[1] + 2 >= stats[2] &&
        stats[3] > 0 &&
        stats[4] <= stats[5] &&
        stats[6] > 62
    );
  }
  win.setSize(1280, 800);
  await js("fill(q('.env-manager .env-filter'),'time')");
  assert.equal(
    await js("document.querySelectorAll('.env-row:not([hidden])').length"),
    1
  );
  await js(
    "button('JSON').click();fill(q('.env-bulk'),JSON.stringify({count:100}));button('Apply changes','.env-panel').click()"
  );
  await js("button('Compare').click()");
  assert.equal(await js("q('.env-grid').tBodies[0].rows.length"), 5);
  await js("dismiss();button('Find usages').click()");
  assert(await js("!!q('.env-grid')"));
  await js(
    "dismiss();button('Defaults').click();fill(q('.env-default select'),'qa','change');dismiss();button('Import / Export').click();button('Import .env file','.env-panel').click()"
  );
  await wait("!!q('.env-panel input[type=checkbox]')");
  await js(
    "q('.env-panel input[type=checkbox]').click();button('Import','.env-panel').click();button('Import / Export').click();button('Export .env without secrets','.env-panel').click()"
  );
  await wait("!q('.env-panel')");
  assert(fs.readFileSync(tmp('public.env'), 'utf8').includes('extra="sample"'));
  await js("button('Close').click()");
  await pause(900);
  const stored = JSON.parse(fs.readFileSync(tmp('database.json'), 'utf8'));
  assert.equal(stored.environments[1].variables.count, '100');
  assert.deepEqual(stored.environments[1].defaultFor, ['folder']);
  await js('q(\'[title="Inspect variables in current request"]\').click()');
  await wait("!!q('.env-grid')");
  assert.equal(await js("q('.env-grid').tBodies[0].rows.length"), 2);
  await js('dismiss()');
  await js('showManager()');
  await wait("!!q('.env-manager')");
  await js(
    "q('.env-row input[type=checkbox]').click();button('Close').click()"
  );
  await pause(900);
  assert.equal(
    await js(
      "window.restbro.store.getVariableContext('item').then(c=>c.activeEnvironment.variables.region===undefined)"
    ),
    true
  );
  assert(
    await js(
      "window.restbro.request.send({id:'test',url:'http://127.0.0.1:1/',method:'POST',headers:{}}).then(()=>false,e=>e.message.includes('cancelled'))"
    )
  );
  const reloaded = once(web, 'did-finish-load');
  web.reload();
  await reloaded;
  await wait(
    "document.querySelector('.env-target')?.textContent==='Protected · QA'"
  );
  assert.equal(
    await js(
      "window.restbro.store.getVariableContext('item').then(c=>c.activeEnvironment.variables.extra)"
    ),
    'sample'
  );
  say(
    'PASS environment UI, persistence, .env round-trip, inspector and protected cancellation'
  );
}
