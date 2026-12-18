// An update or DLC the player's .nup already holds (Row::included, decided by the core): Easy Setup
// shows it as in, doesn't wait for it, and still lets the player choose a file instead. One drawing
// for the desktop and Big Picture (setup-steps.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stepsContext: context } = require('./steps-context.cjs');

const nupGame = (x) => Object.assign({ needs: 'Your game', kind: 'iso', copy: '/roms/Game.nup', copy_extensions: ['nup', 'nsp'], inputs: [], prepare_options: [] }, x);
const update = (x) => Object.assign({ id: 'update', label: 'Game update (.nsp)', role: 'update', file: true, active: true, path: null, extensions: ['nsp'] }, x);
const dlc = (x) => Object.assign({ id: 'dlc', label: 'DLC (.nsp)', role: 'dlc', optional: true, file: true, active: true, path: null, extensions: ['nsp'] }, x);
const game = { name: 'Recomp', game: 'Game' };

test('an update and DLC in the .nup show as included, with no version number', () => {
  const c = context();
  const su = nupGame({ inputs: [update({ optional: true, included: true }), dlc({ included: true })] });
  const html = c.stepsView('g', su, { at: 1 }, game);
  assert.match(html, /Update included in your \.nup/);
  assert.doesNotMatch(html, /v\d+ included/, 'no table version number');
  assert.match(html, /DLC included in your \.nup/);
  assert.match(html, /<span>Add-ons<\/span><b>2 of 2 added<\/b>/);
  // Still a file to choose, to use another one instead; nothing to remove.
  assert.match(html, /data-ss="file" data-input="update"/);
  assert.match(html, /data-ss="clear" data-input="dlc"[^>]*disabled/);
});

test('a required update in the .nup doesn\'t hold Set Up back', () => {
  const c = context();
  const held = c.stepsModel('g', nupGame({ inputs: [update({ included: true })] }), {});
  assert.equal(held.missing.length, 0);
  assert.ok(!held.blocked);
  const html = c.stepsView('g', nupGame({ inputs: [update({ included: true })] }), {}, game);
  assert.match(html, /Update included in your \.nup/);
  const asked = c.stepsModel('g', nupGame({ inputs: [update()] }), {});
  assert.equal(asked.missing.length, 1);
});

test('a copy picked in the window uses the core\'s answer for that copy, not the kept one', () => {
  const c = context();
  const su = nupGame({ inputs: [update({ included: true })] });
  // An .nsp picked over the kept .nup: its rows not back from the core yet, so nothing is held.
  const ns = { copy: '/roms/Game.nsp' };
  assert.equal(c.stepsModel('g', su, ns).missing.length, 1);
  // game_setup's rows for that copy arrive (stepsCopySync): the update isn't in an .nsp.
  ns.rowsCopy = '/roms/Game.nsp';
  assert.equal(c.stepsModel('g', nupGame({ inputs: [update({ included: false })] }), ns).missing.length, 1);
  // Another .nup that holds it: the last copy's answer doesn't count for it.
  ns.copy = '/roms/Other.nup';
  assert.equal(c.stepsModel('g', su, ns).missing.length, 1);
  ns.rowsCopy = '/roms/Other.nup';
  assert.equal(c.stepsModel('g', su, ns).missing.length, 0);
  assert.match(c.stepsView('g', su, ns, game), /Update included in your \.nup/);
});

test('the copy in the box is sent once, and game_setup\'s rows for it say what it holds', async () => {
  const calls = [];
  const invoke = async (cmd, args) => { calls.push([cmd, args]); return cmd === 'game_setup' ? nupGame({ copy: null, inputs: [update({ included: true })] }) : null; };
  const c = context({}, { invoke });
  c.S.setup.g = nupGame({ copy: null, inputs: [update()] });
  const ns = { copy: '/roms/New.nup' };
  let drawn = 0;
  await c.stepsCopySync('g', ns, () => drawn++);
  await c.stepsCopySync('g', ns, () => drawn++);
  assert.equal(JSON.stringify(calls), JSON.stringify([['setup_window_copy', { id: 'g', path: '/roms/New.nup' }], ['game_setup', { id: 'g' }]]));
  assert.equal(drawn, 1);
  assert.equal(c.stepsModel('g', c.S.setup.g, ns).missing.length, 0);
});

