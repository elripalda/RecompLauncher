// What Big Picture offers for a game, in each state it can be in: the buttons on its page, what A
// does on Home, and Options. The real code of tv.js and of what it asks app.js runs here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tvFn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const tvLine = (name) => tv.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0];

// The game `a` in Big Picture and on the desktop. `S`: what the launcher knows about it.
function game(S = {}, a = {}, more = {}) {
  const did = [];
  const c = vm.createContext({
    S: { running: new Set(), uninstalling: new Set(), library: {}, updates: {}, jobs: {}, paused: {}, setup: {}, os: 'windows', ...S },
    a: { id: 'g', name: 'Game', ...a }, TV: {}, window: { haveIt: (id) => did.push(`haveIt ${id}`) },
    t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), esc: String, fmtB: (n) => `${n} B`,
    parentId: (id) => id.split('--')[0], byId: () => c.a, forOS: () => true, isSaved: () => false, turnkey: () => false,
    isPackPage: () => false, isServer: () => false, easyNotReady: () => false, updateBuildDue: () => false, noBuildText: () => 'No Linux build yet',
    otherInstalled: () => [], canSetUpAgain: () => false, withBuildLine: (x, size, html) => html, wantTag: () => '', wantCount: () => 0,
    startingAttrs: () => '', playInside: (icon, word) => word, glyph: () => '', svg: () => '', draw() {}, fail(e) { throw e; }, go: (view, id) => did.push(`${view} ${id}`),
    invoke: async (cmd, args) => { did.push(args ? `${cmd} ${args.id}` : cmd); }, useProton: async (id) => { did.push(`useProton ${id}`); }, playGame: (id) => did.push(`playGame ${id}`),
    MORE: '', PLAY: '', DOWN: '', PLUS: '', XS: '', PAUSE: '', FOLDER_OPEN: '', DISC_S: '', ...more,
  });
  vm.runInContext([
    ...['status', 'unpackStep', 'progLabel', 'progress', 'cancelDownload', 'actions'].map(fn), ...['pct', 'canPause', 'canCancel', 'canSkip', 'hasWindowsBuild', 'canProton'].map(line),
    ...['mainActs', 'mainButton', 'sideButtons', 'mainItem', 'mainWords'].map(tvFn), ...['btn', 'playButton', 'actItem'].map(tvLine), tv.match(/^  const MAIN_DO = \{[^]*?^  };/m)[0],
  ].join('\n'), c);
  const run = (code) => vm.runInContext(code, c);
  const buttons = () => [...run("mainButton(a, 'g-main', true) + sideButtons(a)").matchAll(/data-tvact="([^"]*)"/g)].map((m) => m[1]);
  const desktop = () => [...run('actions(a)').matchAll(/data-act="([^"]*)"/g)].map((m) => m[1]);
  return { c, did, run, buttons, desktop };
}
const job = (phase, id = 'g') => ({ library: { g: {} }, jobs: { [id]: { id, phase, done: 1, total: 4 } } });

test('a game with an update out can still be played as it is', () => {
  const g = game({ library: { g: {} }, updates: { g: 'v2' } });
  assert.deepEqual(g.buttons(), ['install', 'play']);
});

test('A on a moving download pauses it, and Cancel is a button of its own', async () => {
  const g = game(job('download'));
  assert.deepEqual(g.buttons(), ['dl-pause', 'cancel']);
  await g.run('mainItem(a).run()');
  assert.deepEqual(g.did, ['pause g']);
});

test('a paused download can be carried on or cancelled', () => {
  const g = game({ paused: { g: { id: 'g', phase: 'paused', done: 1, total: 4 } } });
  assert.deepEqual(g.buttons(), ['dl-resume', 'cancel']);
});

test('the backup before an update can be skipped', async () => {
  const g = game(job('backup'));
  assert.deepEqual(g.buttons(), ['skip-backup']);
  await g.run('mainItem(a).run()');
  assert.deepEqual(g.did, ['skip_backup']);
});

test('Skip is not drawn inside the button that skips', () => {
  assert.doesNotMatch(game(job('backup')).run("mainButton(a, 'g-main')"), /<button[^]*<button/);
});

test('nothing offers Cancel once it can\'t stop the install, on the desktop too', () => {
  for (const phase of ['backup', 'unpack', 'installing', 'clone']) {
    const g = game(job(phase));
    assert.ok(!g.buttons().includes('cancel'), phase);
    assert.ok(!g.desktop().includes('cancel'), phase);
  }
});

test('an install being unpacked keeps its bar, with nothing to press', () => {
  const g = game(job('unpack'));
  assert.deepEqual(g.buttons(), ['']);
  assert.equal(g.run('mainItem(a)'), null);
  assert.equal(g.run('mainWords(a)'), 'Unpacking');
});

test('one game of a pack pauses and cancels the pack\'s download', async () => {
  const g = game(job('download', 'pack'), { id: 'pack--one' });
  assert.match(g.run("mainButton(a, 'g-main')"), /data-prog="pack"[^]*1 B of 4 B/);
  assert.match(g.run('actions(a)'), /data-prog="pack"/);
  for (const m of [0, 1]) await g.run(`actItem(a, mainActs(a)[${m}]).run()`);
  assert.deepEqual(g.did, ['pause pack', 'cancel pack']);
});

test('a pack says on Home what its page says, and A opens the page', () => {
  const g = game({ library: { g: {} } }, {}, { isPackPage: () => true });
  assert.match(g.run("mainButton(a, 'g-main')"), /data-tvact="pickgame"[^]*Installed · Choose a Game/);
  assert.equal(g.run('mainWords(a)'), 'Choose a Game');
  assert.equal(g.run('mainItem(a)'), null);
});

test('a pack that isn\'t installed installs from its main button', () => {
  assert.deepEqual(game({}, {}, { isPackPage: () => true }).buttons(), ['install', 'haveit']);
});

test('on Linux a recomp with only a Windows build offers Play With Proton', async () => {
  const g = game({ os: 'linux' }, { systems: ['windows'] }, { forOS: () => false });
  assert.deepEqual(g.buttons(), ['use-proton']);
  assert.deepEqual(g.desktop(), ['use-proton', 'menu']);
  await g.run('mainItem(a).run()');
  assert.deepEqual(g.did, ['useProton g']);
});

test('a recomp with no build for this PC says so, with nothing to press', () => {
  const g = game({}, {}, { forOS: () => false });
  assert.match(g.run("mainButton(a, 'g-main')"), /disabled><span>No Linux build yet</);
});

test('Locate Installed shows before a game is installed, and not while it downloads', () => {
  assert.deepEqual(game().buttons(), ['addlib', 'haveit']);
  assert.ok(!game({ jobs: { g: { id: 'g', phase: 'download', done: 1, total: 4 } } }).buttons().includes('haveit'));
});

test('a game being uninstalled has a button that can\'t be pressed', () => {
  assert.match(game({ library: { g: {} }, uninstalling: new Set(['g']) }).run("mainButton(a, 'g-main')"), /disabled><span>Uninstalling…</);
});

test('a Coming Soon game has Save on its page, and Home only opens the page', () => {
  const g = game({}, { soon: true });
  assert.deepEqual(g.buttons(), ['addlib']);
  assert.equal(g.run('mainWords(a)'), 'Coming soon');
  assert.equal(g.run('mainItem(a)'), null);
});
