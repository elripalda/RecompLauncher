// A recomp with several games (a pack) updates as a whole. Its games' pages show that update, and
// their switches about updates set the recomp's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ADDED = require('./added-games.cjs');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), games = read('games.js'), tv = read('tv.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (code, name) => code.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const between = (code, from, to) => code.slice(code.indexOf(from), code.indexOf(to, code.indexOf(from)));

const RECORD = { id: 'duo', name: 'Duo', repo: 'studio/duo', path: 'C:/Games/Duo', tag: 'v1', installed_at: 10, updated_at: 10 };

// An installed pack, "duo", with the games "one" and "two", and v2 of it out.
function duo({ settings = {}, more = {} } = {}) {
  const game = (sub) => ({ ...RECORD, id: `duo--${sub}`, name: sub, parent: 'duo', sub, _sub: true });
  const S = {
    library: { duo: { ...RECORD }, 'duo--one': game('one'), 'duo--two': game('two') },
    subs: { 'duo--one': { rid: 'duo', game: { id: 'one' } }, 'duo--two': { rid: 'duo', game: { id: 'two' } } },
    gameSets: { duo: {} }, settings: { ui: {}, ...settings }, updates: { duo: 'v2' }, held: {}, jobs: {}, dlArgs: {}, setup: {}, easy: new Set(['duo']),
    updBasis: { duo: { ...RECORD, download: undefined } },
  };
  const c = vm.createContext({
    S, window: {}, document: { body: { classList: { contains: () => false } } }, console,
    invoke: async (cmd, args) => ({ ...S.library[args.id], ...(args.autoUpdate == null ? {} : { auto_update: args.autoUpdate }) }),
    saveUi: async (part) => { S.settings.ui = { ...S.settings.ui, ...part }; },
    gamesOf: () => [{ id: 'one', name: 'one' }, { id: 'two', name: 'two' }],
    render: () => c.expandLib(), renderSide() {}, toast() {}, autoUpdateMods() {}, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    esc: (s) => String(s), fail: (e) => { throw e; }, GAME_SEP: '--', ...more,
  });
  const code = [
    between(app, '// One game of several (a pack): updates', "// The line under a game's own switch, on both Mods pages."),
    line(app, 'rebuildAll'), line(app, 'rebuildSkipped'),
    ...['buildsAfterUpdate', 'toggleRebuildAfterUpdate', 'heldIds', 'holdUpdates', 'holdItem', 'toggleHold', 'toggleAutoUpdate', 'toggleModsAuto', 'stillChecked', 'crashNotice', 'heldNotice'].map(fn),
    games.match(/^function subOf\([^]*?^}/m)[0], line(games, 'parentId'), ADDED, games.match(/^function expandLib\([^]*?^}/m)[0],
  ];
  vm.runInContext(code.join('\n'), c);
  return { S, c, run: (js) => vm.runInContext(js, c) };
}

test('Pause Updates on a game of a pack takes the pack\'s update away', async () => {
  const { S, c } = duo();
  await c.toggleHold('duo--one');
  assert.deepEqual({ ...S.updates }, {});
  assert.deepEqual({ ...S.held }, { duo: 'v2' });
});

test('Pause Updates on a game of a pack stays after the next update check', async () => {
  const { S, c } = duo();
  await c.toggleHold('duo--one');
  S.updates = { duo: 'v2' };
  c.holdUpdates();
  assert.deepEqual({ ...S.updates }, {});
});

test('Pause Updates shows as on for every game of the pack', async () => {
  const { c } = duo();
  await c.toggleHold('duo--one');
  assert.equal(c.holdItem('duo--two')[0].check, true);
});

test('Resume Updates on another game of the pack brings its update back', async () => {
  const { S, c } = duo();
  await c.toggleHold('duo--one');
  await c.toggleHold('duo--two');
  assert.deepEqual({ ...S.updates }, { duo: 'v2' });
});

test('Update automatically turned off for a game of a pack keeps the pack from updating by itself', async () => {
  const { c } = duo({ settings: { auto_update_all: true } });
  await c.toggleAutoUpdate('duo--one');
  assert.equal(c.autoUpdates('duo'), false);
});

test('Update automatically turned on for one game of a pack is on for the others at once', async () => {
  const { S, c } = duo();
  await c.toggleAutoUpdate('duo--one');
  assert.equal(c.autoUpdates('duo--two'), true);
  assert.equal(S.library['duo--one'].name, 'one', 'the game keeps its own record');
});

test('Build Again After Updates turned off for a game of a pack is off for the pack', async () => {
  const { c } = duo({ settings: { rebuild_after_update_all: true } });
  assert.equal(c.buildsAfterUpdate('duo'), true);
  await c.toggleRebuildAfterUpdate('duo--one');
  assert.equal(c.buildsAfterUpdate('duo'), false);
});

test('automatic mod updates turned off for a game of a pack are off for the pack', async () => {
  const { c } = duo({ settings: { mods_auto_all: true } });
  await c.toggleModsAuto('duo--one');
  assert.equal(c.modsAuto('duo'), false);
});

test('a game of a pack warns about the pack\'s update that crashes a lot', () => {
  const { c } = duo({ more: { badVersion: (a, tag) => (tag === 'v2' ? {} : null) } });
  const note = c.crashNotice({ id: 'duo--one' });
  assert.equal(note.title, 'The Update Is Crashing a Lot');
  assert.match(note.text, /^v2 is crashing/);
});

test('a game of a pack says its updates are paused', async () => {
  const { c } = duo({ more: { badVersion: () => null } });
  await c.toggleHold('duo--one');
  const note = c.heldNotice({ id: 'duo--two' });
  assert.equal(note.title, 'Updates Paused');
  assert.match(note.text, /^v2 is out/);
});

test('Big Picture\'s line over a game of a pack says its update is ready', () => {
  const { run } = duo();
  run(`S.running = new Set(); ${between(tv, '  const heroKick = ', '\n')}\nglobalThis.kick = heroKick({ id: 'duo--one' }, S.library['duo--one']);`);
  assert.equal(run('kick'), 'Update ready');
});

// The same program with its game "one" added by the player, and "two" its own.
function added(options) {
  const game = duo(options);
  game.S.gameSets.duo = { takes: ['iso'] };
  game.S.subs['duo--one'].game.file = 'E:/Games/one.iso';
  return game;
}

test('a game the player added shows no update of its program', () => {
  const { run } = added();
  assert.equal(run("updateOf('duo--one')"), '');
  assert.equal(run("updateOf('duo')"), 'v2');
});

test('a program\'s own game shows its update beside games the player added', () => {
  const { run } = added();
  assert.equal(run("updateOf('duo--two')"), 'v2');
});

test('a game the player added says nothing of its program\'s paused updates', async () => {
  const { c, run } = added();
  await c.toggleHold('duo');
  assert.equal(run("heldOf('duo--one')"), '');
  assert.equal(run("isHeld('duo--one')"), false);
  assert.equal(run("isHeld('duo')"), true);
});

test('Play stays the main button of a game the player added when its program has an update', () => {
  const { S, c, run } = added({ more: { parkedNow: () => false } });
  Object.assign(S, { running: new Set(), uninstalling: new Set() });
  vm.runInContext(fn('status'), c);
  assert.equal(run("status({ id: 'duo--one' })"), 'installed');
  assert.equal(run("status({ id: 'duo' })"), 'update');
});
