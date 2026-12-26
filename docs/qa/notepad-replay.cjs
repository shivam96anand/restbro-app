/**
 * Run npm run build then node docs/qa/notepad-replay.cjs [--check].
 * Every file and dialog target is inside the temporary user-data directory.
 * Report mode returns 0 after completion. --check exits 1 on a failed
 * expectation. Harness errors return 2.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const entry = path.join(root, 'dist/main/main/index.js');
const checkMode = process.argv.includes('--check');

if (!process.versions.electron) {
  if (!fs.existsSync(entry)) throw Error('Run npm run build first.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restbro-notepad-replay-'));
  try {
    const child = spawnSync(
      require('electron'),
      [__filename, '--user-data-dir=' + dir, ...(checkMode ? ['--check'] : [])],
      {
        cwd: root,
        stdio: 'inherit',
        timeout: 135000,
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
    !path.basename(dir).startsWith('restbro-notepad-replay-')
  )
    throw Error('Launch through node to create the temporary profile.');
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
  // The desktop entry treats absolute arguments as files to open.
  process.argv = process.argv.filter((arg) => arg !== __filename);
  const watchdog = setTimeout(() => app.exit(2), 125000);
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

async function main(app, dir) {
  const { dialog } = require('electron');
  const temp = (name) => path.join(dir, name);
  let opening,
    saving,
    dialogs = 0,
    releaseSave;
  const write = (name, text) => {
    const f = temp(name);
    fs.writeFileSync(f, text);
    return f;
  };
  const read = (name) => fs.readFileSync(temp(name), 'utf8');
  dialog.showOpenDialog = async () =>
    opening
      ? { canceled: false, filePaths: [opening] }
      : { canceled: true, filePaths: [] };
  dialog.showSaveDialog = async () => {
    dialogs++;
    const choice = saving;
    if (choice === 'pause') {
      return await new Promise((resolve) => {
        releaseSave = (name) =>
          resolve({ canceled: false, filePath: temp(name) });
      });
    }
    return choice
      ? { canceled: false, filePath: temp(choice) }
      : { canceled: true };
  };
  dialog.showMessageBox = async () => ({ response: 0 });
  const db = {
    hasSeededDefaults: true,
    hasCompletedThemeOnboarding: true,
    collections: [],
    history: [],
    openTabs: [],
    notepad: { tabs: [], untitledCounter: 1, settings: { askBeforeQuit: true } },
  };
  write('database.json', JSON.stringify(db));
  const created = once(app, 'browser-window-created');
  require(entry);
  const [, win] = await created;
  const web = win.webContents;
  const { notepadIpc } = require(
    path.join(root, 'dist/main/main/modules/notepad-ipc.js')
  );
  const js = (src) => web.executeJavaScript(src);
  await once(web, 'did-finish-load');
  const until = async (test, label, ms = 6000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await test()) return true;
      await pause(25);
    }
    throw Error('Timed out: ' + label);
  };
  const wait = (expr, ms) => until(() => js(expr), expr, ms);
  let passes = 0,
    failures = 0;
  const check = (name, ok, detail) => {
    if (ok) passes++;
    else failures++;
    log((ok ? 'PASS ' : 'FAIL ') + name, detail);
  };
  const click = (s) => js('click(' + JSON.stringify(s) + ')');
  const key = async (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp'])
      web.sendInputEvent({ type, keyCode, modifiers });
    await pause(65);
  };
  const meta = process.platform === 'darwin' ? 'meta' : 'control';
  const edit = async (value) => {
    await js("q('.notepad-pane.focused textarea.inputarea').focus()");
    await web.insertText(value);
  };
  const fresh = async () => {
    await click('.notepad-pane.focused [data-role=add-tab]');
    await pause(75);
  };
  const state = () => js('window.restbro.store.get().then(s=>s.notepad)');
  const active = async () => {
    const s = await state();
    return s.tabs.find((t) => t.id === s.activeTabId);
  };
  const incoming = async (text, title, language) => {
    await js(
      "document.dispatchEvent(new CustomEvent('open-in-notepad',{detail:" +
        JSON.stringify({ title, text, language }) +
        '}))'
    );
    await pause(115);
  };
  const setup = async () => {
    await wait("!document.getElementById('app-loading-overlay')");
    await js('(' + install.toString() + ')()');
    await click('.nav-tab[data-tab=notepad]');
    await wait("!!q('.notepad-pane.focused textarea.inputarea') && !!tab()");
    await pause(150);
  };
  const open = async (name, body) => {
    opening = body === undefined ? temp(name) : write(name, body);
    await click('#np-open-file');
    await wait('title()===' + JSON.stringify(name));
    await pause(80);
  };
  const setSetting = async (key, on) => {
    await click('#np-settings');
    await pause(25);
    await js(
      "(()=>{const c=q('[data-key=" +
        key +
        "]'); if(c.checked!==" +
        on +
        ")c.click();q('#np-status-file').click()})()"
    );
  };
  const saveAs = async (dest) => {
    saving = dest;
    await js("context(tab(),'saveAs')");
    await pause(190);
    saving = undefined;
  };
  const modal = () => js('shown("#notepad-dirty-modal")');
  const dismiss = async () => {
    if (await modal()) await click('#notepad-dirty-modal [data-action=cancel]');
  };
  const result = () => js('snapshot()');
  log('Runtime', {
    platform: process.platform,
    electron: process.versions.electron,
    version: require(path.join(root, 'package.json')).version,
  });
  await wait("!document.getElementById('app-loading-overlay')");
  const probe = async (ms = 800) => {
    const start = Date.now();
    const ok = await notepadIpc.requestQuitDecision(ms);
    return { ok, elapsed: Date.now() - start };
  };
  const idle = await probe(550);
  check(
    'N01 quit without ever opening Notepad answers before the timeout',
    idle.ok && idle.elapsed < 500,
    idle
  );
  await setup();
  const first = await result();
  check(
    'N02 a new empty note does not claim it was saved to disk',
    first.status !== 'Saved',
    first
  );
  await fresh();
  const names = await js(
    "tabs().map(t=>t.querySelector('.tab-title').textContent)"
  );
  check(
    'N02 new tabs have distinguishable names',
    new Set(names).size === names.length,
    names
  );
  await edit('must survive');
  await js("tab().querySelector('.tab-close').click()");
  await pause(40);
  check(
    'N03 closing immediately after typing prompts before losing the buffer',
    await modal(),
    await result()
  );
  await dismiss();
  if (await js("!!q('#notepad-rename-input')")) {
    await click('.nav-tab[data-tab=api]');
    win.close();
    await until(modal, 'close from another workspace');
    const promptVisible = await js(
      "q('#notepad-tab').classList.contains('active')&&shown('#notepad-dirty-modal')"
    );
    await key('Escape');
    check(
      'Cancel on a real window close from API keeps the draft',
      promptVisible && !win.isDestroyed() && (await result()).dirty,
      await result()
    );
    const keeping = probe(300);
    await until(modal, 'keep draft');
    await pause(350);
    await click('#notepad-dirty-modal [data-action=discard]');
    const kept = await keeping;
    check(
      'Keep draft waits for a choice past the timeout and persists changes',
      kept.ok &&
        kept.elapsed > 300 &&
        (await active()).content === 'must survive',
      kept
    );
    await setSetting('askBeforeQuit', false);
    const silent = await probe(500);
    check(
      'disabling quit prompts still keeps drafts',
      silent.ok && !(await modal()) && (await active()).isDirty,
      silent
    );
    await setSetting('askBeforeQuit', true);
  }
  await fresh();
  await edit('ordinary changes');
  await pause(370);
  await js("tab().querySelector('.tab-close').click()");
  check('ordinary dirty close prompts', await modal(), await result());
  const modalName = await js(
    "q('#notepad-dirty-modal').textContent.includes(title())"
  );
  check('N04 the save prompt names the affected note', modalName, modalName);
  const before = await js('tabs().length');
  await key('N', [meta]);
  check(
    'N04 shortcuts cannot create a note behind a save prompt',
    (await js('tabs().length')) === before,
    await result()
  );
  await dismiss();
  await fresh();
  await edit('abc');
  await pause(400);
  const undoId = await js('tab().dataset.tabId');
  await fresh();
  await js('byId(' + JSON.stringify(undoId) + ').click()');
  await pause(70);
  await key('Z', [meta]);
  await pause(380);
  check(
    'N05 undo survives switching tabs',
    await js("q('#np-status-chars').textContent==='0 chars'"),
    await result()
  );
  await fresh();
  await js("tab().dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
  await pause(40);
  const rename = await js(
    "!!q('#notepad-rename-input')&&shown('#notepad-rename-input')"
  );
  if (rename) {
    await js("q('#notepad-rename-input').value='scratch.md'");
    await key('Enter');
  }
  check(
    'N06 Rename works in the Electron renderer',
    rename && (await js("title()==='scratch.md'")),
    await result()
  );
  await js('context(tab(),null,innerWidth-8,innerHeight-8)');
  const menu = await js(
    "(()=>{const r=q('#notepad-context-menu').getBoundingClientRect();return {right:r.right,bottom:r.bottom,w:innerWidth,h:innerHeight}})()"
  );
  check(
    'N07 context menu fits in the window',
    menu.right <= menu.w && menu.bottom <= menu.h,
    menu
  );
  await key('Escape');
  check(
    'N07 Escape dismisses the tab context menu',
    !(await js("shown('#notepad-context-menu')")),
    await js("shown('#notepad-context-menu')")
  );
  await click('#np-status-state');
  const json =
    '{"id":9007199254740993,"tag":"first","tag":"second","number":1e-10}';
  await incoming(json, 'reply.json', 'json');
  const received = await result();
  check(
    'N08 an unsaved response is treated as a draft',
    received.status === 'Unsaved',
    received
  );
  await saveAs('received.json');
  const exact = (text) =>
    text.includes('9007199254740993') &&
    text.includes('"first"') &&
    text.includes('1e-10');
  check(
    'N09 response handoff and Save As preserve numeric tokens and duplicate keys',
    exact(read('received.json')),
    read('received.json')
  );
  await open('source.json', json);
  await saveAs('copy.json');
  check(
    'N09 a file round trip retains JSON values',
    exact(read('copy.json')),
    read('copy.json')
  );
  await click('#np-format');
  await pause(100);
  await saveAs('manual-format.json');
  check(
    'explicit JSON Format preserves the tokens and adds indentation',
    exact(read('manual-format.json')) &&
      read('manual-format.json').includes('\n  "id"'),
    read('manual-format.json')
  );
  await open('mixed.xml', '<p> Hello <b>wide</b> world! </p>');
  await click('#np-format');
  await saveAs('formatted.xml');
  check(
    'N10 XML formatting preserves mixed text and meaningful whitespace',
    read('formatted.xml').includes(' Hello <b>wide</b> world! '),
    read('formatted.xml')
  );
  await open('bad.xml', '<root><A>text</a></root>');
  await click('#np-format');
  await saveAs('bad-copy.xml');
  check(
    'N10 invalid XML stays unchanged',
    read('bad-copy.xml') === read('bad.xml'),
    read('bad-copy.xml')
  );
  for (const [name, bytes] of [
    ['utf8bom', Buffer.from('\ufeffcafé\r\n')],
    ['le', Buffer.from('\ufeffनोट\r\n', 'utf16le')],
    ['be', Buffer.from('\ufeff日本語\r\n', 'utf16le').swap16()],
  ]) {
    await open(name + '.txt', bytes);
    await saveAs(name + '-copy.txt');
    const saved = fs.readFileSync(temp(name + '-copy.txt'));
    check(
      'N11 preserves ' + name + ' encoding and BOM on Save As',
      saved.equals(bytes),
      [bytes.length, saved.length]
    );
  }
  for (const [name, bytes] of [
    ['invalid', Buffer.from([0x61, 0xff, 0x62])],
    ['truncated', Buffer.from([255, 254, 0x61])],
    ['binary', Buffer.from([0, 1, 2, 3])],
  ]) {
    const file = write(name + '.txt', bytes);
    const { approvedPaths } = require(
      path.join(root, 'dist/main/main/modules/approved-paths.js')
    );
    approvedPaths.approveFile(file);
    const response = await js(
      'window.restbro.notepad.openPath(' + JSON.stringify(file) + ')'
    );
    check(
      (name === 'binary' ? '' : 'N12 ') +
        name +
        ' input is rejected before a destructive save',
      !!response.error,
      !!response.error
    );
  }

  await open('conflict.txt', 'from disk');
  await edit('edit-');
  await pause(365);
  write('conflict.txt', 'changed externally');
  await click('#np-save');
  await pause(200);
  check(
    'N13 Save detects changes made by another editor',
    read('conflict.txt') === 'changed externally' && (await js('dirty()')),
    { disk: read('conflict.txt'), ui: await result() }
  );
  await open('one.txt', 'first file');
  await open('two.txt', 'second file');
  await saveAs('one.txt');
  check(
    'N14 Save As refuses to overwrite a different open tab',
    read('one.txt') === 'first file' && (await js("title()==='two.txt'")),
    { disk: read('one.txt'), ui: await result() }
  );
  await fresh();
  await edit('snapshot');
  await pause(390);
  saving = 'pause';
  await js("context(tab(),'saveAs')");
  await until(() => releaseSave, 'delayed save');
  await edit(' newer');
  await pause(410);
  releaseSave('async.txt');
  saving = undefined;
  await pause(480);
  const later = await active();
  check(
    'N15 edits made during a save remain dirty and recoverable',
    later.isDirty &&
      later.savedContent === read('async.txt') &&
      later.content.includes('newer'),
    {
      disk: read('async.txt'),
      buffer: later.content,
      saved: later.savedContent,
      dirty: later.isDirty,
    }
  );
  await click('#np-save');
  await pause(185);
  check(
    'N15 the following Save actually writes later edits',
    read('async.txt').includes('newer'),
    read('async.txt')
  );
  await fresh();
  await edit('single save');
  const dialogCount = dialogs;
  saving = 'pause';
  releaseSave = undefined;
  await js("q('#np-save').click();q('#np-save').click()");
  await until(() => releaseSave, 'double save');
  await pause(60);
  check(
    'N16 rapid Save opens one dialog',
    dialogs - dialogCount === 1,
    dialogs - dialogCount
  );
  releaseSave('double.txt');
  saving = undefined;
  await pause(190);
  await setSetting('trimTrailingWhitespace', true);
  await setSetting('insertFinalNewline', true);
  await open('trailing.txt', 'x  \r\ny  ');
  const orig = await js("q('#np-status-chars').textContent");
  await saveAs(undefined);
  const after = await js("q('#np-status-chars').textContent");
  check('N17 cancelled Save As leaves the buffer untouched', orig === after, {
    orig,
    after,
  });
  await saveAs('trimmed.txt');
  check(
    'N18 final newline and trimming preserve CRLF',
    read('trimmed.txt') === 'x\r\ny\r\n',
    read('trimmed.txt')
  );
  await setSetting('trimTrailingWhitespace', false);
  await setSetting('insertFinalNewline', false);
  await setSetting('formatOnSave', true);
  await open('autosave.json', json);
  await saveAs('formatted-on-save.json');
  await pause(450);
  const formatted = await active();
  check(
    'format-on-save leaves the editor and disk in sync',
    formatted.content === read('formatted-on-save.json') &&
      exact(formatted.content) &&
      !formatted.isDirty,
    await result()
  );
  await setSetting('formatOnSave', false);
  await open('rename.txt', 'hello');
  await saveAs('renamed.py');
  check(
    'N19 Save As detects the new extension for an automatic language',
    await js("q('#np-status-language-picker').value==='python'"),
    await result()
  );
  await js("language('xml')");
  await saveAs('manual.txt');
  check(
    'manual language survives Save As',
    await js("q('#np-status-language-picker').value==='xml'"),
    await result()
  );
  await open('markdown.md', '# Page one\n\nBody');
  await pause(170);
  const showPreview = () =>
    js("shown('.notepad-pane.focused .notepad-preview')");
  check('Markdown opens with preview', await showPreview(), await result());
  await click('.nav-tab[data-tab=api]');
  await key('Escape');
  await click('.nav-tab[data-tab=notepad]');
  await pause(80);
  check(
    'N20 Escape in another workspace leaves Notepad preview alone',
    await showPreview(),
    await showPreview()
  );
  if (!(await showPreview())) await click('#np-toggle-preview');
  await js("language('json')");
  check(
    'N21 changing from Markdown to JSON leaves no disabled active preview',
    !(await showPreview()) || !(await js("q('#np-toggle-preview').disabled")),
    await result()
  );
  await js("language('markdown')");
  if (!(await showPreview())) await click('#np-toggle-preview');
  await edit('old preview');
  await open('different.md', '# Page two');
  await pause(330);
  const preview = await js(
    "q('.notepad-pane.focused .notepad-preview-body').textContent.trim()"
  );
  check(
    'N22 delayed preview cannot replace the next document',
    preview.includes('Page two') && !preview.includes('old preview'),
    preview.slice(0, 65)
  );
  await click('#np-split');
  await pause(120);
  check(
    'Split opens two panes',
    await js("qa('.notepad-pane:not(.hidden)').length===2"),
    await result()
  );
  const left = await js(
    'q(\'[data-pane-root="0"] .notepad-tab.active\').dataset.tabId'
  );
  await js(
    'byId(' +
      JSON.stringify(left) +
      ").dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))"
  );
  await pause(80);
  check(
    'split pane selection follows focus',
    await js('tab().dataset.tabId===' + JSON.stringify(left)),
    await result()
  );
  await click('#np-split');
  await pause(140);

  await open(
    'first.yaml',
    'openapi: 3.0.1\ninfo:\n  title: First\n  version: v1\npaths: {}'
  );
  await open(
    'second.yaml',
    'openapi: 3.0.1\ninfo:\n  title: Second\n  version: v1\npaths: {}'
  );
  await click('#np-split');
  await pause(700);
  const swagger = await js(
    "qa('.notepad-pane:not(.hidden) .notepad-preview:not(.hidden) .notepad-swagger-iframe').length"
  );
  check(
    'split panes render two independent OpenAPI previews',
    swagger === 2,
    swagger
  );
  await click('#np-split');
  await pause(130);
  await open('hidden.md', '# Previous note');
  await fresh();
  const hidden = await js(
    "qa('.notepad-preview.hidden .notepad-preview-body').some(n=>n.childNodes.length>0)"
  );
  check(
    'N27 closing a preview releases hidden contents and iframes',
    !hidden,
    hidden
  );
  await open('ended.txt', 'a\r\nb\r\n');
  await saveAs('ended-copy.txt');
  check(
    'ordinary CRLF file round trips unchanged',
    read('ended-copy.txt') === 'a\r\nb\r\n',
    read('ended-copy.txt')
  );
  await open('unchanged.json', json);
  await saveAs('unchanged-copy.json');
  check(
    'N28 Save As of untouched JSON preserves its exact source bytes',
    read('unchanged-copy.json') === json,
    read('unchanged-copy.json').length
  );
  await fresh();
  await edit('abc');
  await pause(380);
  await key('Z', [meta]);
  await pause(380);
  check(
    'undo works before switching tabs',
    await js("q('#np-status-chars').textContent==='0 chars'"),
    await result()
  );
  const drop = write('dropped.txt', 'Trusted drop');
  await web.debugger.attach('1.3');
  const pos = await js(
    "(()=>{const r=q('.notepad-pane.focused .notepad-editor-area').getBoundingClientRect();return {x:Math.round(r.left+12),y:Math.round(r.top+18)}})()"
  );
  for (const type of ['dragEnter', 'dragOver', 'drop'])
    await web.debugger.sendCommand('Input.dispatchDragEvent', {
      type,
      ...pos,
      data: { items: [], files: [drop], dragOperationsMask: 1 },
    });
  await pause(300);
  web.debugger.detach();
  check(
    'N23 dropping a real local file opens its contents',
    await js("title()==='dropped.txt'"),
    await result()
  );
  await fresh();
  await edit('quit me');
  await pause(380);
  let quit = probe(1250);
  await pause(140);
  const guard = await modal();
  await dismiss();
  const decision = await quit;
  check('N24 askBeforeQuit gives a dirty note a veto', guard && !decision.ok, {
    guard,
    decision,
  });
  const todo = async (action) => {
    await fresh();
    await edit('keep me');
    await pause(355);
    const id = await js('tab().dataset.tabId');
    await fresh();
    if (action === 'closeRight')
      await js(
        'byId(' +
          JSON.stringify(id) +
          ').previousElementSibling && context(byId(' +
          JSON.stringify(id) +
          ").previousElementSibling,'closeRight')"
      );
    else await js("context(tab(),'" + action + "')");
    await pause(90);
    const offered = await modal();
    await dismiss();
    await pause(60);
    const kept = await js('!!byId(' + JSON.stringify(id) + ')');
    check('N25 ' + action + ' protects unsaved notes', offered && kept, {
      offered,
      kept,
    });
  };
  for (const a of ['closeRight', 'closeLeft', 'closeOthers']) await todo(a);
  await fresh();
  await edit('do not close');
  await pause(350);
  await fresh();
  const tail = await js('tab().dataset.tabId');
  await js("context(tab(),'closeAll')");
  await pause(80);
  await dismiss();
  await pause(120);
  const stopped =
    !(await modal()) && (await js('!!byId(' + JSON.stringify(tail) + ')'));
  check(
    'N26 Cancel stops the entire Close All operation',
    stopped,
    await result()
  );
  for (let i = 0; i < 40 && (await modal()); i++) {
    await dismiss();
    await pause(20);
  }
  await fresh();
  await edit('session restore');
  await pause(850);
  await web.reload();
  await once(web, 'did-finish-load');
  await setup();
  const restored = await active();
  check(
    'unsaved draft restores from the session',
    restored.content === 'session restore' && restored.isDirty,
    await result()
  );

  const perf = await js('(' + latency.toString() + ')()');
  check(
    'N29 large response handoff avoids a prolonged UI stall',
    perf.opened && perf.gap < 100,
    perf
  );
  await js("tab().querySelector('.tab-close').click()");
  await pause(80);
  if (await modal()) await click('#notepad-dirty-modal [data-action=discard]');
  await pause(180);
  check(
    'closing large response restores the previous editable draft',
    await js("title()!=='large.json'&&dirty()"),
    await result()
  );
  win.unmaximize();
  win.setSize(800, 600);
  await pause(360);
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
      await js('context(tab(),null,innerWidth-4,innerHeight-4)');
      const layout = await js(
        "(()=>{const fits=s=>{const r=q(s).getBoundingClientRect();return r.width>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight};return {vertical:q('.workspace-area').classList.contains('layout-vertical'),menu:fits('#notepad-context-menu'),toolbar:['#np-save','#np-settings','#np-find'].every(fits)}})()"
      );
      variants.push({ theme, ...layout });
      await click('#np-status-state');
    }
    await click('#layout-toggle-btn');
  }
  check(
    'menu and toolbar fit a narrow window across six themes and both layouts',
    variants.every((v) => v.menu && v.toolbar) &&
      new Set(variants.map((v) => v.vertical)).size === 2,
    variants.filter((v) => !v.menu || !v.toolbar)
  );
  if (
    process.platform === 'darwin' &&
    (await js("!!q('#notepad-rename-input')"))
  ) {
    app.quit();
    await until(modal, 'app quit veto');
    await dismiss();
    await pause(120);
    check(
      'Cancel on application quit leaves the session open',
      !win.isDestroyed() && !(await modal()),
      await result()
    );
    await setSetting('askBeforeQuit', false);
    await fresh();
    await edit('last keystroke before closing');
    const closed = once(win, 'closed');
    win.close();
    await closed;
    await pause(250);
    const persisted = JSON.parse(read('store/notepad.json'));
    const draft = persisted.tabs.find((t) => t.id === persisted.activeTabId);
    check(
      'a real window close immediately persists the draft to disk',
      draft?.content === 'last keystroke before closing' && draft?.isDirty,
      draft?.content
    );
  }
  log('Totals', { passes, failures });
  return checkMode && failures ? 1 : 0;
}
function install() {
  const q = (s) => document.querySelector(s);
  const qa = (s) => Array.from(document.querySelectorAll(s));
  const tabs = () => qa('.notepad-tab[data-tab-id]');
  const byId = (id) => tabs().find((t) => t.dataset.tabId === id);
  const tab = () => q('.notepad-pane.focused .notepad-tab.active');
  const title = () => tab()?.querySelector('.tab-title').textContent;
  const dirty = () => !!tab()?.querySelector('.tab-dirty.visible');
  const click = (s) => q(s).click();
  const shown = (s) =>
    !!q(s)?.getClientRects().length &&
    getComputedStyle(q(s)).visibility !== 'hidden';
  const context = (t, a, x = 55, y = 95) => {
    t.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: x, clientY: y })
    );
    if (a) click('#notepad-context-menu [data-action="' + a + '"]');
  };
  const language = (value) => {
    const el = q('#np-status-language-picker');
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const snapshot = () => ({
    title: title(),
    status: q('#np-status-state').textContent,
    chars: q('#np-status-chars').textContent,
    dirty: dirty(),
    lang: q('#np-status-language-picker').value,
    tabs: tabs().length,
  });
  Object.assign(window, {
    q,
    qa,
    tabs,
    tab,
    title,
    click,
    dirty,
    shown,
    context,
    byId,
    language,
    snapshot,
  });
}

async function latency() {
  const text = JSON.stringify(
    Array.from({ length: 28000 }, (_, id) => ({
      id,
      active: true,
      label: 'test record ' + id,
    }))
  );
  let previous = performance.now(),
    gap = 0;
  const clock = setInterval(() => {
    const now = performance.now();
    gap = Math.max(gap, now - previous);
    previous = now;
  }, 12);
  document.dispatchEvent(
    new CustomEvent('open-in-notepad', {
      detail: { title: 'large.json', text, language: 'json' },
    })
  );
  await new Promise((r) => setTimeout(r, 1150));
  clearInterval(clock);
  return {
    bytes: text.length,
    gap: Math.round(gap),
    opened: title() === 'large.json',
  };
}
