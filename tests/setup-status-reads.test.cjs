// Easy Setup's status (game_setup) is read in one place, readSetup behind loadSetup, so a read an
// update made out of date never overwrites the newer one, whichever screen started it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stepsContext, read } = require('./steps-context.cjs');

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

test('Play after an update goes by the new copy\'s status, not one read before the update', async () => {
  const core = heldCore();
  const seen = [];
  const c = stepsContext({}, { invoke: core.invoke, inTV: () => false, SU: {}, setupRunOf: (id) => id, updateNext: (id) => { seen.push(c.S.setup[id].which); return ''; } });
  const app = read('app.js').replace(/\r\n/g, '\n');
  vm.runInContext(`${app.match(/^function rereadSetup\([^]*?^}/m)[0]}\n${read('update-build.js')}`, c);
  const pressed = c.finishUpdate('g');
  await settle();
  await updateCameIn(c, core);
  core.held[0](OLD);
  assert.equal(await pressed, true);
  assert.deepEqual([...new Set(seen)], ['new']);
  assert.equal(c.S.setup.g.which, 'new');
});
