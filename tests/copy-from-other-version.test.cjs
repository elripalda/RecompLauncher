const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { stepsContext, read } = require('./steps-context.cjs');

const app = read('app.js');
const tv = read('tv.js');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];

// Longshot, installed just now, wants a ROM and an optional update. Hookshot, another version of
// the same game, was set up with both.
const su = () => ({ needs: 'Your ROM', kind: 'iso', copy: null, inputs: [{ id: 'update', label: 'Its update', role: 'update', active: true, optional: true, path: null, file: true }], prepare_options: [] });
const kin = { path: '/games/oot.z64', update: '/games/oot-update.bin', from: 'hookshot' };

function context(extra = {}) {
  const calls = [];
  const c = stepsContext({}, Object.assign({
    invoke: async (cmd, args) => { calls.push([cmd, args]); return null; },
  }, extra));
  c.S.kin = { longshot: kin };
  c.S.library = { hookshot: { id: 'hookshot', name: 'Hookshot' }, longshot: { id: 'longshot', name: 'Longshot' } };
  c.S.setup = { longshot: su() };
  return { c, calls };
}

test("another version's copy fills the empty copy box, tagged with that version's name", () => {
  const { c } = context();
  const rows = c.stepsRows('longshot', su(), {});
  const game = rows.find((r) => r.id === 'game');
  assert.equal(game.path, '/games/oot.z64');
  assert.equal(game.how, 'kin');
  assert.equal(vm.runInContext('ssTag', c)(game), '<span class="ss-src prev">Used for Hookshot</span>');
});

test('its update comes along into the empty update row', () => {
  const { c } = context();
  const update = c.stepsRows('longshot', su(), {}).find((r) => r.id === 'update');
  assert.equal(update.path, '/games/oot-update.bin');
  assert.equal(update.how, 'kin');
});

test("a copy found in the player's folders still comes first", () => {
  const { c } = context();
  c.S.owned = { longshot: { path: '/roms/longshot.z64' } };
  const rows = c.stepsRows('longshot', su(), {});
  assert.equal(rows.find((r) => r.id === 'game').how, 'found');
  assert.equal(rows.find((r) => r.id === 'update').path, null);
});

test('a copy the player picks here takes its place, and the update stays empty', () => {
  const { c } = context();
  const rows = c.stepsRows('longshot', su(), { copy: '/roms/mine.z64' });
  assert.equal(rows.find((r) => r.id === 'game').path, '/roms/mine.z64');
  assert.equal(rows.find((r) => r.id === 'update').path, null);
});

test('Remove on the update that came along only takes it off this screen', async () => {
  const { c, calls } = context();
  const ns = {};
  await c.stepsAction('longshot', 'clear', 'update', ns);
  assert.equal(c.stepsRows('longshot', su(), ns).find((r) => r.id === 'update').path, null);
  assert.deepEqual(calls, []);
});

test('Set Up keeps the update that came along, then starts with the copy', async () => {
  const { c, calls } = context();
  const go = await c.stepsRun('longshot', {}, Promise.resolve());
  assert.deepEqual(JSON.parse(JSON.stringify(go)), { copy: '/games/oot.z64' });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['setup_input_set', { id: 'longshot', input: 'update', path: '/games/oot-update.bin', pending: true }]]);
});

test('nothing comes along without another installed version that has a copy', () => {
  const { c } = context();
  c.S.kin = {};
  assert.equal(c.stepsRows('longshot', su(), {}).find((r) => r.id === 'game').path, null);
});

function kinContext(setup, others) {
  const calls = [];
  const c = vm.createContext({
    S: { setup: { longshot: setup }, kin: {} },
    byId: (id) => ({ id }),
    otherInstalled: () => others,
    invoke: async (cmd, args) => { calls.push([cmd, args]); return kin; },
  });
  vm.runInContext(fn(app, 'loadKin'), c);
  return { c, calls };
}

test("the launcher asks for another version's copy only for a game that wants one and has none", async () => {
  const wants = kinContext(su(), [{ id: 'hookshot' }]);
  await wants.c.loadKin('longshot');
  assert.deepEqual(JSON.parse(JSON.stringify(wants.calls)), [['kin_copy', { id: 'longshot' }]]);
  assert.equal(wants.c.S.kin.longshot, kin);
  const has = kinContext(Object.assign(su(), { copy: '/roms/mine.z64' }), [{ id: 'hookshot' }]);
  await has.c.loadKin('longshot');
  assert.equal(has.calls.length, 0);
  const alone = kinContext(su(), []);
  await alone.c.loadKin('longshot');
  assert.equal(alone.calls.length, 0);
});

test('the desktop and Big Picture setup windows both look for it when they open', () => {
  assert.match(fn(app, 'setupModal'), /await loadKin\(id\);/);
  assert.match(fn(tv, 'tvSetup', '  '), /await loadKin\(id\);/);
});

test('every language has the tag', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const lang = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(lang['Used for {name}'] && lang['Used for {name}'].includes('{name}'), f);
  }
});
