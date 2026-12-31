// Which box a file dropped on Easy Setup's window goes into (stepsDrop), run on the real steps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stepsContext } = require('./steps-context.cjs');
const disc = (n, path = null) => ({ id: 'disc' + n, label: 'Disc ' + n, role: 'disc', file: true, active: true, path });
const dlc = { id: 'dlc', label: 'DLC', role: 'dlc', optional: true, file: true, active: true, path: null };

// Drops /new.iso on a game whose copy is `copy` and whose other files are `inputs`: the box it went into.
async function dropped(copy, inputs) {
  const su = { needs: 'Disc 1', kind: 'iso', copy, inputs, prepare_options: [] };
  const sent = [];
  const c = stepsContext({}, { invoke: async (name, args) => { if (name === 'setup_input_set') sent.push(args.input); return su; } });
  c.S.setup.g = su;
  const ns = {};
  await c.stepsDrop('g', '/new.iso', ns);
  if (ns.copy) sent.push('game');
  assert.equal(ns.error, '');
  return sent.join();
}

test('the first file dropped is the game\'s copy', async () => {
  assert.equal(await dropped(null, [disc(2), dlc]), 'game');
});

test('with disc 1 in, the next one dropped is disc 2', async () => {
  assert.equal(await dropped('/1.iso', [disc(2), disc(3)]), 'disc2');
  assert.equal(await dropped('/1.iso', [disc(2, '/2.iso'), disc(3)]), 'disc3');
});

test('a game on one disc takes a better copy, never an add-on', async () => {
  assert.equal(await dropped('/1.iso', [dlc]), 'game');
});

test('with every disc in, a dropped file is the copy again', async () => {
  assert.equal(await dropped('/1.iso', [disc(2, '/2.iso'), dlc]), 'game');
});

test('with the copy in, a required key is asked for before the copy again', async () => {
  const key = { id: 'keys', label: 'prod.keys', role: 'key', file: true, active: true, path: null };
  assert.equal(await dropped('/1.nsp', [key]), 'keys');
  assert.equal(await dropped('/1.nsp', [{ ...key, path: '/prod.keys' }]), 'game');
});

// A game with disc 1 in and discs 2 and 3 empty, over a core that keeps the picks and refuses /bad.iso.
function threeDiscs() {
  const got = {};
  const su = () => ({ needs: 'Disc 1', kind: 'iso', copy: '/1.iso', inputs: [disc(2, got.disc2), disc(3, got.disc3)], prepare_options: [] });
  const invoke = async (name, args) => {
    await new Promise((ok) => setTimeout(ok, 1));
    if (args.path === '/bad.iso') throw new Error('Not this game');
    if (name === 'setup_input_set') got[args.input] = args.path;
    return su();
  };
  const c = stepsContext({}, { invoke });
  c.S.setup.g = su();
  return { c, got };
}

test('two files dropped right after each other each get their own box', async () => {
  const { c, got } = threeDiscs();
  const ns = {};
  await Promise.all([c.stepsDrop('g', '/2.iso', ns), c.stepsDrop('g', '/3.iso', ns)]);
  assert.deepEqual(got, { disc2: '/2.iso', disc3: '/3.iso' });
});

test('a drop that stops with an error doesn\'t stop the next one', async () => {
  const { c, got } = threeDiscs();
  const ns = {};
  const { stepsModel } = c;
  c.stepsModel = () => { c.stepsModel = stepsModel; throw new Error('stopped'); };
  await assert.rejects(c.stepsDrop('g', '/1.iso', ns), /stopped/);
  await c.stepsDrop('g', '/2.iso', ns);
  assert.deepEqual(got, { disc2: '/2.iso' });
});

test('a good file dropped after a refused one takes the refusal away', async () => {
  const { c, got } = threeDiscs();
  const ns = {};
  await c.stepsDrop('g', '/bad.iso', ns);
  assert.equal(ns.error, 'Not this game');
  await c.stepsDrop('g', '/2.iso', ns);
  assert.equal(ns.error, '');
  assert.deepEqual(got, { disc2: '/2.iso' });
});

test('an update the copy already holds isn\'t an empty box', async () => {
  const update = { id: 'update', label: 'Update', role: 'update', file: true, active: true, path: null, included: true };
  assert.equal(await dropped('/1.nup', [update]), 'game');
});

test('the drop area asks for a folder when that is all the box a drop fills takes', () => {
  const c = stepsContext();
  const su = { needs: 'Folder', kind: 'folder', copy: null, inputs: [disc(2)], prepare_options: [] };
  c.gameMediaHtml = () => '';
  assert.match(c.stepsShell('g', su, {}, { name: 'G' }), /Drop your game&#39;s folder here/);
});
