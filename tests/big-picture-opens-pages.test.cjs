// A button of a window both modes share (Troubleshoot, the crash window, a notice) opens a page. While
// Big Picture is on, it opens there: the desktop's page would be drawn behind it, where nobody sees it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), plugins = read('plugins.js');
const appFn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const goTo = tv.slice(tv.indexOf('  const TAB_PAGES = '), tv.indexOf('\n  };\n', tv.indexOf('  window.tvGoto = ')) + 6);

// Big Picture on its Home page, with the launcher's own go() and openSettings(). -> what was opened.
function bigPicture() {
  const did = [];
  const c = vm.createContext({
    S: { view: 'library', back: [], shotsGame: '' },
    TV: { on: true, booting: false, view: 'home', arg: null },
    VIEWS: { home: 1, library: 1, discover: 1, settings: 1, plugins: 1 },
    GAMEVIEWS: ['game', 'shots', 'mods', 'gsettings', 'gsaves'],
    inTV: () => true, window: {}, t: String, loadAllShots: async () => {},
    toast: (text) => did.push(['toast', text]), draw: () => did.push(['draw']),
    versionsSheet: (id) => did.push(['older releases', id]),
  });
  vm.runInContext(appFn('go') + appFn('openSettings'), c);
  c.desktopGo = c.go;
  vm.runInContext(`{ const go = (view, arg) => { opened(view, arg); }; ${goTo} }`, Object.assign(c, { opened: (view, arg) => did.push([view, arg]) }));
  return { c, did };
}

for (const [name, tab, want] of [
  ['its page', null, [['game', 'hopper']]],
  ['its settings', 'settings', [['gsettings', 'hopper']]],
  ['its saves', 'saves', [['gsaves', 'hopper']]],
  ['its older releases', 'updates', [['game', 'hopper'], ['older releases', 'hopper']]],
  ['its files, which Big Picture has no page for', 'installed', [['game', 'hopper']]],
]) {
  test(`a game opens at ${name}`, async () => {
    const { c, did } = bigPicture();
    c.S.nextTab = tab;
    await c.desktopGo('game', 'hopper');
    assert.deepEqual(did, want);
    assert.equal(c.S.nextTab, null);
  });
}

test('the desktop\'s own page stays what it was', async () => {
  const { c } = bigPicture();
  await c.desktopGo('game', 'hopper');
  assert.equal(c.S.view, 'library');
  assert.deepEqual([...c.S.back], []);
});

test('a page Big Picture doesn\'t have is said', async () => {
  const { c, did } = bigPicture();
  await c.openSettings('report');
  await c.desktopGo('support');
  assert.deepEqual(did, [['toast', 'That page is in the desktop view.'], ['toast', 'That page is in the desktop view.']]);
});

test('the page it is on already isn\'t opened again', async () => {
  const { c, did } = bigPicture();
  Object.assign(c.TV, { view: 'game', arg: 'hopper' });
  await c.desktopGo('game', 'hopper');
  assert.deepEqual(did, [['draw']]);
});

test('while Big Picture starts up, the page waits', async () => {
  const { c, did } = bigPicture();
  c.TV.booting = true;
  c.S.nextTab = 'saves';
  await c.desktopGo('game', 'hopper');
  assert.deepEqual(did, []);
  assert.deepEqual([...c.TV.pendingGo], ['game', 'hopper', 'saves']);
});

// ---------- the desktop's own page, hidden behind Big Picture, moves nobody ----------
// Big Picture on a page the player chose, with the desktop on hopper's page behind it. go() says what
// it would open.
function onAPage(names, more = {}) {
  const did = [];
  const c = vm.createContext(Object.assign({
    S: { view: 'game', arg: 'hopper', tab: 'settings', back: [] },
    inTV: () => true, window: { tvRefresh() {} }, press: (name) => did.push(['press', name]),
    go: (view, arg) => did.push([view, arg]), byId: () => null, $: () => ({}), render() {}, setTimeout() {},
    invoke: async () => {}, forgetSetup() {}, loadSetup: async () => {}, t: String, plugCan: () => true,
  }, more));
  c.S.library = {};
  vm.runInContext(`${tv.match(/^  window\.tvBack = .*$/m)[0]}\n${names.map(appFn).join('\n')}`, c);
  return { c, did };
}

test('the mouse\'s back button does what B does, with nothing to go back to on the desktop', () => {
  const { c, did } = onAPage(['back']);
  c.back();
  assert.deepEqual(did, [['press', 'b']]);
});

test('the mouse\'s back button leaves the desktop\'s hidden page as it is', () => {
  const { c, did } = onAPage(['back']);
  c.S.back = [{ view: 'library' }];
  c.back();
  assert.deepEqual(did, [['press', 'b']]);
  assert.equal(c.S.view, 'game');
  assert.equal(c.S.back.length, 1);
});

test('a game setting changed in Big Picture leaves the player on its page', async () => {
  const { c, did } = onAPage(['showTab', 'setGameSetting']);
  await c.setGameSetting('hopper', 'fps', 1);
  assert.deepEqual(did, []);
});

test('a button for a tab opens it, also when the hidden page is that game\'s', () => {
  const { c, did } = onAPage(['showTab', 'openGameTab']);
  c.openGameTab('hopper', 'mods');
  assert.deepEqual(did, [['game', 'hopper']]);
  assert.equal(c.S.nextTab, 'mods');
});

test('the keys for the desktop\'s search open nothing', () => {
  const { c, did } = onAPage(['focusSearch']);
  c.focusSearch();
  assert.deepEqual(did, []);
});

test('a plugin\'s hidden page can\'t open a game', () => {
  const { c, did } = onAPage([]);
  const call = plugins.match(/^  'game\.open': (\([^]*?^  }),$/m)[1];
  vm.runInContext(`(${call})`, c)({}, { id: 'hopper' });
  assert.deepEqual(did, []);
});

// The desktop's page is a game added by hand, which has no page once it's uninstalled.
async function uninstallBehind(bigPictureOn) {
  const opened = [];
  const c = vm.createContext({
    S: { view: 'game', arg: 'mine', library: { mine: { id: 'mine', added_by: 'me' } }, uninstalling: new Set(), updates: {} },
    window: {}, ownApp: () => false, inTV: () => bigPictureOn, go: (view) => opened.push(view), render: () => {}, invoke: async () => ({}),
    keepOut: async () => {}, refreshState: async () => {}, sayUninstalled: () => {},
  });
  vm.runInContext(appFn('leavePage') + appFn('uninstallNow'), c);
  await c.uninstallNow('mine', true, true);
  return { opened, view: c.S.view, arg: c.S.arg };
}

test('an uninstall that ends while Big Picture is on opens no page there', async () => {
  assert.deepEqual(await uninstallBehind(true), { opened: [], view: 'library', arg: null });
});

test('on the desktop the Library takes the page of an uninstalled game', async () => {
  assert.deepEqual((await uninstallBehind(false)).opened, ['library']);
});

// Older Releases, asked for on the page `from`. -> what it showed once the list was in, with the player on `to` by then.
async function olderReleases(from, to, answer) {
  const shown = [];
  const c = vm.createContext({
    S: { library: {} }, TV: { on: true, ...from }, t: String, date: String, scanTag: () => '', nextFile: () => null, startInstall: () => {},
    invoke: async () => { Object.assign(c.TV, to); if (answer instanceof Error) throw answer; return answer; },
    sheet: (title) => shown.push(title), toast: (text) => shown.push(text), fail: (e) => shown.push(e.message),
  });
  vm.runInContext(tv.match(/^ {2}async function versionsSheet\([^]*?^ {2}}/m)[0], c);
  await c.versionsSheet('hopper');
  return shown;
}
const PAGE = { view: 'game', arg: 'hopper' }, HOME = { view: 'home', arg: null };
const LIST = [{ tag: 'v1' }];

test('the older releases don\'t open over a page the player went to meanwhile', async () => {
  assert.deepEqual(await olderReleases(PAGE, HOME, LIST), []);
  assert.deepEqual(await olderReleases(PAGE, { arg: 'other' }, LIST), []);
  assert.deepEqual(await olderReleases(PAGE, { on: false }, LIST), []);
});

test('their messages stay away then too', async () => {
  assert.deepEqual(await olderReleases(PAGE, HOME, []), []);
  assert.deepEqual(await olderReleases(PAGE, HOME, new Error('No answer')), []);
});

for (const page of [PAGE, HOME, { view: 'library', arg: null }]) {
  test(`the older releases open on ${page.view}, where they were asked for`, async () => {
    assert.deepEqual(await olderReleases(page, {}, LIST), ['Other versions']);
    assert.deepEqual(await olderReleases(page, {}, new Error('No answer')), ['No answer']);
  });
}
