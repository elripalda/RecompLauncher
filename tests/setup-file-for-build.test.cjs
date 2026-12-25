// A project's setup file can be for one system's build alone (the catalog's launcher_for). On Linux
// the build a game has or gets can change (the Proton switch, the Windows build picked over the
// Linux one), so the core's answers about the file are asked for again when it does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
// What the window does with the messages of an install.
const installHandler = app.slice(app.indexOf('onInstall(({ payload: p })'), app.indexOf("T.event.listen('game'"));
const settled = () => new Promise((ok) => setTimeout(ok, 5));

// The window on `os`, with a core that sets a game up for its Windows build alone: one for both
// systems ('both') and one for Windows alone ('win').
function windowOn(os) {
  const core = { library: {}, proton: false, asked: [] };
  const c = vm.createContext({
    S: { os, settings: { proton: false }, library: {}, jobs: {}, recent: [], updates: {}, mods: {}, setup: {}, afterUpd: new Set() },
    ENDED: {}, DLSPD: {}, SU: {}, setTimeout, opened: [], toasts: [],
    t: (s) => s, tf: (s) => s, fail: (e) => { throw e; }, setClock() {}, render() {}, pumpUpdates() {}, modsFreeAgain() {}, loadDlHist() {}, loadNews() {},
    byId: (id) => ({ id, name: id }), ownedHere: (o) => o, autoInstall: () => true, groupGames: () => [], gameList: () => [],
    loadSetup: async (id) => { c.S.setup[id] = { needs: 'Your disc', status: { ready: false } }; },
    parentId: (id) => id, setupModal: async (id) => { c.opened.push(id); }, toast: (s) => c.toasts.push(s),
    onInstall: (f) => { c.heard = f; }, setupOpen: () => false,
    invoke: async (cmd, args = {}) => {
      core.asked.push(cmd);
      if (cmd === 'save_settings') core.proton = args.settings.proton;
      if (cmd === 'rom_matches') return {};
      if (cmd !== 'game_support') return null;
      const windowsBuild = { both: !!(core.library.both || {}).proton, win: os === 'windows' || core.proton, every: true, later: !!core.later };
      return Object.fromEntries(Object.entries(windowsBuild).filter(([id, on]) => on && (!args.ids || args.ids.includes(id))).map(([id]) => [id, { easy: true, tag: true }]));
    },
    refreshState: async () => { c.S.library = { ...core.library }; await c.renewSupport(); },
  });
  c.window = c;
  vm.runInContext(`let settingsSaving = Promise.resolve(), SUPPORT_READS = 0; const SETUP_READS = {}, SETUP_READ_NO = {}; ${['applyEasySkip', 'copyKeys', 'gameSetKey', 'askSupport', 'forgetSetup', 'keepSupport', 'renewSupport', 'loadEasy', 'renewOwned', 'loadOwned', 'saveSettings'].map(fn).join('\n')} ${installHandler}`, c);
  return { c, core };
}
const asks = (core, cmd) => core.asked.filter((x) => x === cmd).length;

test('turning Proton on asks again what the launcher sets up, and whose copies the player has', async () => {
  const { c, core } = windowOn('linux');
  await c.loadEasy(true);
  assert.equal(c.S.easy.has('win'), false);
  await c.saveSettings({ proton: true }, true);
  assert.equal(c.S.easy.has('win'), true);
  assert.equal(asks(core, 'rom_matches'), 1);
});

test('Big Picture is drawn again with the new answers too', async () => {
  const { c } = windowOn('linux');
  let easyWhenDrawn = null;
  c.tvRefresh = () => { easyWhenDrawn = c.S.easy.has('win'); };
  await c.loadEasy(true);
  await c.saveSettings({ proton: true }, true);
  await settled();
  assert.equal(easyWhenDrawn, true);
});

test('a setting that changes no build asks nothing again', async () => {
  const { c, core } = windowOn('linux');
  await c.loadEasy(true);
  await c.saveSettings({ keep_downloads: true }, true);
  assert.equal(asks(core, 'game_support'), 1);
});

test('the installed build changed at the same release is asked about again, that game alone', async () => {
  const { c, core } = windowOn('linux');
  core.library.both = { id: 'both', path: '/g', tag: 'v1', updated_at: 1, proton: false };
  await c.refreshState();
  await c.loadEasy(true);
  core.library.both = { ...core.library.both, proton: true };
  await c.refreshState();
  assert.equal(c.S.easy.has('both'), true);
  assert.equal(asks(core, 'game_support'), 2);
  assert.equal(asks(core, 'rom_matches'), 1);
});

test('the Windows build picked at the first install opens its Easy Setup', async () => {
  const { c, core } = windowOn('linux');
  await c.loadEasy(true);
  core.library.both = { id: 'both', tag: 'v1', proton: true };
  c.heard({ payload: { id: 'both', phase: 'done' } });
  await settled();
  assert.deepEqual([...c.opened], ['both']);
});

test('the Linux build picked, which has no setup file, opens none', async () => {
  const { c, core } = windowOn('linux');
  await c.loadEasy(true);
  core.library.both = { id: 'both', tag: 'v1', proton: false };
  c.heard({ payload: { id: 'both', phase: 'done' } });
  await settled();
  assert.deepEqual([...c.opened], []);
  assert.deepEqual([...c.toasts], ['{name} is ready to play.']);
});

test('changing the installed build to the Linux one takes its Easy Setup away', async () => {
  const { c, core } = windowOn('linux');
  core.library.both = { id: 'both', tag: 'v1', proton: true };
  await c.refreshState();
  await c.loadEasy(true);
  assert.equal(c.S.easy.has('both'), true);
  core.library.both = { id: 'both', tag: 'v1', proton: false };
  await c.refreshState();
  assert.equal(c.S.easy.has('both'), false);
});

test('a build changed between two with Easy Setup matches the player\'s copies again', async () => {
  const { c, core } = windowOn('linux');
  core.library.every = { id: 'every', tag: 'v1', proton: false };
  await c.refreshState();
  await c.loadEasy(true);
  core.library.every = { id: 'every', tag: 'v1', proton: true };
  await c.refreshState();
  assert.equal(asks(core, 'rom_matches'), 1);
});

test('a newer list that changes an answer matches the player\'s copies again', async () => {
  const { c, core } = windowOn('linux');
  await c.loadEasy(true);
  core.later = true;
  await c.loadEasy(true);
  assert.equal(asks(core, 'rom_matches'), 1);
});

test('a newer list whose answers are the same matches the copies again, as a file\'s disc IDs can change', async () => {
  const { c, core } = windowOn('linux');
  await c.loadEasy(true);
  await c.loadEasy(true);
  assert.equal(asks(core, 'rom_matches'), 1);
});

test('the first read at start matches nothing again', async () => {
  const { c, core } = windowOn('linux');
  await c.loadEasy(true);
  assert.equal(asks(core, 'rom_matches'), 0);
});

test('another build of the same system at the same release asks for its games again', () => {
  const { c } = windowOn('linux');
  c.S.library = { g: { id: 'g', tag: 'v1', asset: 'game-linux-x64.tar.gz' } };
  const before = c.gameSetKey();
  c.S.library = { g: { id: 'g', tag: 'v1', asset: 'game-linux-arm64.tar.gz' } };
  assert.notEqual(c.gameSetKey(), before);
});

test('the same build asks for nothing again', () => {
  const { c } = windowOn('linux');
  c.S.library = { g: { id: 'g', tag: 'v1', asset: 'game.zip' } };
  const before = c.gameSetKey();
  c.S.library = { g: { id: 'g', tag: 'v1', asset: 'game.zip' } };
  assert.equal(c.gameSetKey(), before);
});
