const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ADDED = require('./added-games.cjs');

const { scanCode } = require('./scan-context.cjs');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const constLine = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0].replace(/^const /, 'globalThis.');

// Mario Kart World with v0.1.11 installed. The window read its releases while v0.1.11 was the
// newest; then the core learns of v0.1.12 (a newer games list, or the update check) and its list
// on disk has it, with its notes.
const repo = 'adriadam10/mkw-recomp';
const id = 'mkw-recomp';
const older = [{ tag_name: 'v0.1.11', body: 'First race.' }];
const newer = [{ tag_name: 'v0.1.12', body: 'Faster loading.' }, ...older];
const listing = (tag) => ({ id, repo, tag, version: tag.slice(1) });

// The production Updates tab, with the core's answers given by the test: get_releases reads
// `disk.list` (or fails with `disk.error`), update_info answers with what's offered.
function updatesTab(info, showTab = () => {}) {
  const disk = { list: older, error: null };
  const S = {
    rels: {}, updInfo: {}, jobs: {}, running: new Set(), view: 'game', arg: id, tab: 'updates', settings: {},
    cat: { apps: [listing('v0.1.11')] }, library: { [id]: { id, repo, tag: 'v0.1.11' } }, updates: {},
  };
  const c = vm.createContext({
    S, updateOf: (g) => S.updates[g], parentId: (x) => x, t: (x) => x, md: (x) => x, date: (x) => x || '',
    refreshGame: () => {}, showTab, tf: (x) => x, window: {}, CSS: { escape: String },
    document: { body: { classList: { contains: () => false } }, querySelectorAll: () => [] },
    invoke: async (cmd) => {
      if (cmd === 'update_info' && info) return info();
      if (cmd === 'update_info') return { offered: S.updates[id] || null, checked: S.cat.apps[0].tag, builds: disk.list.map((x) => x.tag_name) };
      if (disk.error) throw disk.error;
      return { data: disk.list };
    },
  });
  vm.runInContext(['esc', 'relKey', 'viaPx', 'CHEV_D', 'relBusy'].map(constLine).join('\n'), c);
  vm.runInContext(scanCode, c);
  const names = ['updatesTab', 'relsFor', 'relsKey', 'loadRels', 'askUpdInfo', 'relOffer', 'relState', 'latestRel', 'storeTag', 'relPickOn', 'stableOnly', 'relChipsNeeded', 'relChips', 'shownRels', 'relDrawer', 'pinnedCard', 'newestForBuild'];
  for (const name of names) vm.runInContext(fn(name), c);
  const tab = async () => {
    c.updatesTab(S.cat.apps[0], S.library[id]);
    await (S.rels[repo] || {}).wait;
    await new Promise((resolve) => setImmediate(resolve));
    return c.updatesTab(S.cat.apps[0], S.library[id]);
  };
  return { S, disk, tab };
}
// The drawer of one release in the tab's HTML.
const drawer = (html, tag) => html.split(/<div class="rel(?: open)?" data-key=/).find((x) => x.includes(`title="${tag}"`)) || '';

test('the Updates tab waits for this build before offering another version', async () => {
  let answer, calls = 0;
  const info = () => { calls++; return new Promise((resolve) => { answer = resolve; }); };
  const { S, disk, tab } = updatesTab(info);
  disk.list = newer;
  S.cat.apps = [listing('v0.1.12')];
  S.library[id].pinned = true;
  const waiting = await tab();
  assert.match(waiting, /Faster loading\./);
  assert.match(waiting, />Installed</);
  assert.doesNotMatch(waiting, /data-act="version"|data-act="to-update"|card pinned/);
  assert.equal(calls, 1);
  answer({ offered: null, checked: 'v0.1.12', builds: ['v0.1.11'], no_build: true });
  const ready = await tab();
  assert.match(drawer(ready, 'v0.1.12'), /No build for your system/);
  assert.doesNotMatch(ready, /data-act="version"|card pinned/);
});

test('only the installed release is visible but the pinned shortcut still waits', async () => {
  let answer;
  const { S, tab } = updatesTab(() => new Promise((resolve) => { answer = resolve; }));
  S.cat.apps = [listing('v0.1.12')];
  S.library[id].pinned = true;
  assert.doesNotMatch(await tab(), /card pinned/);
  answer({ offered: null, checked: 'v0.1.12', builds: ['v0.1.11'], no_build: true });
  assert.doesNotMatch(await tab(), /card pinned/);
});

test('a failed build lookup redraws the ordinary version choices', async () => {
  let redraws = 0;
  const { disk, tab } = updatesTab(async () => { throw new Error('offline'); }, () => { redraws++; });
  disk.list = newer;
  await tab();
  const ready = await tab();
  assert.equal(redraws, 1);
  assert.match(drawer(ready, 'v0.1.12'), /data-act="version"/);
});

test('a newer games list with a newer release shows that release and its notes', async () => {
  const { S, disk, tab } = updatesTab();
  await tab();
  disk.list = newer;
  S.cat = { apps: [listing('v0.1.12')] };
  const html = await tab();
  assert.match(drawer(html, 'v0.1.12'), /Faster loading\./);
});

test('an update the update check found shows in the tab with its notes', async () => {
  const { S, disk, tab } = updatesTab();
  await tab();
  disk.list = newer;
  S.updates[id] = 'v0.1.12';
  const html = await tab();
  assert.match(drawer(html, 'v0.1.12'), /Faster loading\./);
});

test('the update found goes to the page\'s own Update button', async () => {
  const { S, disk, tab } = updatesTab();
  disk.list = newer;
  S.updates[id] = 'v0.1.12';
  await tab();
  const html = await tab();
  assert.match(drawer(html, 'v0.1.12'), /data-act="to-update"/);
});

test('a list that changed on disk is read again', async () => {
  const { S, disk, tab } = updatesTab();
  await tab();
  disk.list = newer;
  S.relsFresh = { [repo]: 1 };
  const html = await tab();
  assert.match(drawer(html, 'v0.1.12'), /Faster loading\./);
});

test('once the update is installed, its release is marked installed and latest', async () => {
  const { S, disk, tab } = updatesTab();
  disk.list = newer;
  S.cat = { apps: [listing('v0.1.12')] };
  S.updates[id] = 'v0.1.12';
  await tab();
  S.library[id] = { ...S.library[id], tag: 'v0.1.12' };
  delete S.updates[id];
  const row = drawer(await tab(), 'v0.1.12');
  assert.match(row, />Installed</);
  assert.match(row, />Latest version</);
});

test('a list that can\'t be read keeps the releases it had and says so', async () => {
  const { S, disk, tab } = updatesTab();
  await tab();
  disk.error = 'Can\'t reach GitHub right now.';
  S.cat = { apps: [listing('v0.1.12')] };
  const html = await tab();
  assert.match(html, /Can&#39;t reach GitHub right now\./);
  assert.match(drawer(html, 'v0.1.11'), /First race\./);
});

// The production update check, with the core's answer and the window's helpers given by the test.
// It records each time the window reads the games list.
function updateCheck() {
  const read = [];
  const c = vm.createContext({
    S: { library: {}, settings: {}, updates: {}, running: new Set(), jobs: {}, uninstalling: new Set(), view: 'downloads' },
    invoke: async () => ({ updates: {}, needs_files: [] }), window: {}, document: { body: { classList: { contains: () => false } } },
    redUpdates: async () => new Set(), stillChecked: () => true, holdUpdates: () => {}, renderSide: () => {}, checkModUpdates: () => {}, render: () => {}, fail: () => {}, toast: () => {},
    loadCatalog: async (force) => { read.push(force); }, anotherList: () => false, loadEasy: async () => {},
  });
  vm.runInContext(`let updateCheckRevision = 0;\n${fn('checkUpdates')}`, c);
  return { c, read };
}

test('a check the player asked for reads the games list it fetched', async () => {
  const { c, read } = updateCheck();
  await c.checkUpdates(true, true);
  assert.deepEqual(read, [false]);
});

test('a check on its own leaves the games list to its own news', async () => {
  const { c, read } = updateCheck();
  await c.checkUpdates(false);
  assert.deepEqual(read, []);
});

// The production jump to the page's Update button, with the page given by the test: `pad` says
// whether a controller is moving around the window.
function jumpToUpdate(pad) {
  const seen = { padFocus: null, focus: 0 };
  const button = { scrollIntoView() {}, classList: { add() {}, remove() {} }, offsetWidth: 0, focus() { seen.focus++; } };
  const c = vm.createContext({
    $: () => button, matchMedia: () => ({ matches: false }),
    document: { body: { classList: { contains: (k) => pad && k === 'pad-nav' } } },
    padFocus: (el) => { seen.padFocus = el; },
  });
  vm.runInContext(fn('toPageUpdate'), c);
  c.toPageUpdate();
  return { seen, button };
}

test('with a controller, its selection moves to the page\'s Update button', () => {
  const { seen, button } = jumpToUpdate(true);
  assert.equal(seen.padFocus, button);
});

test('with a mouse or keyboard, the page\'s Update button takes the focus', () => {
  const { seen } = jumpToUpdate(false);
  assert.equal(seen.focus, 1);
});

// The buttons the game's page draws in a state (the production actions()), and which one of them the
// Updates tab's Update takes the player to.
function updateTakesTo(state, S = {}) {
  let html = '', took = null;
  const buttons = () => [...html.matchAll(/<button[^>]*data-act="([^"]+)"/g)].map((m) => m[1]);
  const button = (act) => ({ scrollIntoView() {}, classList: { add() {}, remove() {} }, focus() { took = act; } });
  const same = (x) => x;
  const c = vm.createContext({
    S: { library: { [id]: {} }, setup: {}, ...S }, status: () => state, parentId: same, isPackPage: () => false,
    canSetUpAgain: () => false, canPause: () => true, setupProg: () => ({ label: 'Building the game', pct: 42 }),
    progress: () => '<div class="prog"></div>', esc: same, t: same, DOWN: '', PLAY: '', XS: '', MORE: '',
    startingAttrs: () => '', playInside: (icon, word) => word,
    matchMedia: () => ({ matches: false }), document: { body: { classList: { contains: () => false } } },
    $: (sel) => { const act = buttons().find((b) => sel === '.gp-acts button' || sel === `.gp-acts [data-act="${b}"]`); return act ? button(act) : null; },
  });
  vm.runInContext(ADDED + fn('actions') + fn('toPageUpdate'), c);
  html = c.actions({ id });
  c.toPageUpdate();
  return took;
}

test('the Updates tab\'s Update goes to the page\'s Update button', () => {
  assert.equal(updateTakesTo('update'), 'install');
});

test('while the update\'s download is paused, it goes to Resume', () => {
  assert.equal(updateTakesTo('paused'), 'dl-resume');
});

test('while the game is being set up, it goes to the setup that\'s running', () => {
  assert.equal(updateTakesTo('settingup', { setupJobs: { [id]: { step: 'extras' } } }), 'reopen-setup');
});
