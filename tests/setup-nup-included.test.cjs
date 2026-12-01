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

test('an update and DLC in the .nup show as included, with the update\'s version', () => {
  const c = context();
  const su = nupGame({ inputs: [update({ optional: true, included: true, included_version: 393216 }), dlc({ included: true })] });
  const html = c.stepsView('g', su, { at: 1 }, game);
  assert.match(html, /Update v393216 included in your \.nup/);
  assert.match(html, /DLC included in your \.nup/);
  assert.match(html, /<span>Add-ons<\/span><b>2 of 2 added<\/b>/);
  // Still a file to choose, to use another one instead; nothing to remove.
  assert.match(html, /data-ss="file" data-input="update"/);
  assert.match(html, /data-ss="clear" data-input="dlc"[^>]*disabled/);
});

test('a required update in the .nup doesn\'t hold Set Up back', () => {
  const c = context();
  const held = c.stepsModel('g', nupGame({ inputs: [update({ included: true, included_version: 65536 })] }), {});
  assert.equal(held.missing.length, 0);
  assert.ok(!held.blocked);
  const html = c.stepsView('g', nupGame({ inputs: [update({ included: true, included_version: 65536 })] }), {}, game);
  assert.match(html, /Update v65536 included in your \.nup/);
  const asked = c.stepsModel('g', nupGame({ inputs: [update()] }), {});
  assert.equal(asked.missing.length, 1);
});

test('a copy picked in the window uses the core\'s answer for that copy, not the kept one', () => {
  const c = context();
  const su = nupGame({ inputs: [update({ included: true, included_version: 65536 })] });
  // An .nsp picked over the kept .nup: not asked yet, so nothing is held, and the update is asked for.
  const ns = { copy: '/roms/Game.nsp' };
  assert.equal(c.stepsModel('g', su, ns).missing.length, 1);
  // The core's answer for that copy arrives.
  ns.holds = { copy: '/roms/Game.nsp', rows: [{ id: 'update', included: false, included_version: null }] };
  assert.equal(c.stepsModel('g', su, ns).missing.length, 1);
  // Another .nup that holds it.
  ns.copy = '/roms/Other.nup';
  ns.holds = { copy: '/roms/Other.nup', rows: [{ id: 'update', included: true, included_version: 131072 }] };
  assert.equal(c.stepsModel('g', su, ns).missing.length, 0);
  assert.match(c.stepsView('g', su, ns, game), /Update v131072 included in your \.nup/);
});

test('stepsHolds asks the core once per copy, and draws again', async () => {
  const calls = [];
  const c = context({}, { invoke: async (cmd, args) => { calls.push([cmd, args]); return [{ id: 'update', included: true, included_version: 7 }]; } });
  c.S.setup.g = nupGame({ copy: null, inputs: [update()] });
  const ns = { copy: '/roms/New.nup' };
  let drawn = 0;
  await c.stepsHolds('g', ns, () => drawn++);
  await c.stepsHolds('g', ns, () => drawn++);
  assert.equal(calls.length, 1);
  assert.equal(JSON.stringify(calls[0]), JSON.stringify(['setup_rows_with_copy', { id: 'g', copy: '/roms/New.nup' }]));
  assert.equal(drawn, 1);
  assert.equal(c.stepsModel('g', c.S.setup.g, ns).missing.length, 0);
});
