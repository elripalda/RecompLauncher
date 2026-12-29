// A button of a window both modes share (Troubleshoot, the crash window, a notice) opens a page. While
// Big Picture is on, it opens there: the desktop's page would be drawn behind it, where nobody sees it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const appFn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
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
