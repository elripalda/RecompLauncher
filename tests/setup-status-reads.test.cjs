// Easy Setup's status (game_setup) is read in one place, readSetup behind loadSetup, so a read an
// update made out of date never overwrites the newer one, whichever screen started it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stepsContext, read, setupReads } = require('./steps-context.cjs');

const OLD = { needs: 'Your game', kind: 'iso', copy: null, inputs: [], prepare_options: [], which: 'old' };
const NEW = { ...OLD, which: 'new' };
const settle = () => new Promise((ok) => setTimeout(ok, 5));

// A core whose game_setup answers wait until the test gives each one, in the order asked.
function heldCore() {
  const held = [];
  const invoke = (cmd) => (cmd === 'game_setup' ? new Promise((ok) => held.push(ok)) : Promise.resolve(null));
  return { held, invoke };
}

// What an update does once its copy is in (keepSupport, the install handler): it forgets the
// status and reads it for the new copy.
async function updateCameIn(c, core) {
  c.forgetSetup('g');
  const read = c.loadSetup('g');
  core.held.at(-1)(NEW);
  await read;
}

test('only readSetup asks the core for Easy Setup\'s status', () => {
  const asking = /invoke\(\s*['"`]game_setup['"`]/;
  const found = [];
  for (const f of fs.readdirSync(path.join(__dirname, '../ui')).filter((x) => x.endsWith('.js'))) {
    let src = read(f).replace(/\r\n/g, '\n');
    if (f === 'app.js') src = src.replace(/^async function readSetup\([^]*?^}/m, '');
    if (asking.test(src)) found.push(f);
  }
  assert.deepEqual(found, []);
});

test('a copy sent from the setup steps while an update came in keeps the new copy\'s status', async () => {
  const core = heldCore();
  const c = stepsContext({}, { invoke: core.invoke });
  c.S.setup.g = OLD;
  const sent = c.stepsCopySync('g', { copy: '/roms/G.iso' }, () => {});
  await settle();
  await updateCameIn(c, core);
  core.held[0](OLD);
  await sent;
  assert.equal(c.S.setup.g.which, 'new');
});

test('Big Picture\'s update build goes by the new copy\'s status, not one read before the update', async () => {
  const tvUpdateBuild = read('tv.js').replace(/\r\n/g, '\n').match(/^ {2}async function tvUpdateBuild\([^]*?^ {2}\}/m)[0];
  const core = heldCore();
  const seen = [];
  const c = vm.createContext({
    S: { setup: {}, library: {} }, TS: {}, window: { tvAsk: async () => null }, invoke: core.invoke, refreshGame() {},
    parentId: (id) => id, byId: () => ({ name: 'Game' }), newPrepOpts: (su) => { seen.push(su.which); return []; },
    t: (s) => s, tf: (s) => s, esc: String, updLead: () => '', buildsAfterUpdate: () => false, toast() {}, fail: (e) => { throw e; },
  });
  vm.runInContext(`${setupReads()}\n${tvUpdateBuild}`, c);
  const opened = c.tvUpdateBuild('g');
  await settle();
  await updateCameIn(c, core);
  core.held[0](OLD);
  await opened;
  assert.deepEqual(seen, ['new']);
  assert.equal(c.S.setup.g.which, 'new');
});
