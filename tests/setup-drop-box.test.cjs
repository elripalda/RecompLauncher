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
  assert.equal(ns.error, undefined);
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
