// A file the game's setup step refused (`wrong-input <id> <reason>`) is never a box's file: the box
// shows the reason, the footer asks for a file and Next and Set Up wait, whether the file was picked,
// found in the player's folders or kept from before, and for every kind of box.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stepsContext: context } = require('./steps-context.cjs');

const UPDATE_DIR = 'D:\\Emulation\\ROMS\\PS4\\Diablo 3 Reaper of Souls Ultimate Evil Edition\\CUSA00242';
const REASON = `${UPDATE_DIR} is the update (version 01.47), not the game. Choose the game folder (CUSA00242 or CUSA00433) as the game, and the update as its update.`;
const refusal = (id) => `WRONG_INPUT|${id}|${REASON}\nIts setup step stopped with code 1.`;
const update = (x) => Object.assign({ id: 'update', label: 'The game\'s update', role: 'update', optional: true, file: false, folder: true, active: true, path: null, extensions: [] }, x);
const disc = (n, x) => Object.assign({ id: 'disc' + n, label: 'Disc ' + n, role: 'disc', file: true, active: true, path: null }, x);
const keys = (x) => Object.assign({ id: 'keys', label: 'prod.keys', role: 'key', file: true, active: true, path: null, extensions: ['keys'] }, x);
const ps4 = (x) => Object.assign({ needs: 'Your game\'s folder', kind: 'folder', copy: null, inputs: [update()], prepare_options: [] }, x);
const game = { name: 'Diablo III Recomp', game: 'Diablo III: Reaper of Souls - Ultimate Evil Edition' };

test('a refused copy leaves its box empty: the footer asks for a file and Next waits', () => {
  const c = context();
  const su = ps4();
  c.S.setup.g = su;
  const ns = { copy: UPDATE_DIR };
  assert.ok(c.stepsMarkWrong('g', ns, refusal('game')));
  const m = c.stepsModel('g', su, ns);
  assert.deepEqual(m.missing.map((r) => r.id), ['game']);
  assert.ok(m.blocked);
  const html = c.stepsView('g', su, ns, game);
  assert.doesNotMatch(html, /Everything it needs is here/);
  assert.match(html, /<p class="why" role="status">Choose 1 more file to go on\.<\/p>/);
  assert.match(html, /data-ss="next" disabled>/);
});

test('Set Up has nothing to start with a refused copy', async () => {
  const c = context();
  const su = ps4();
  c.S.setup.g = su;
  const ns = { copy: UPDATE_DIR };
  c.stepsMarkWrong('g', ns, refusal('game'));
  assert.equal(await c.stepsRun('g', ns), null);
});

test('a refused copy that was found in the folders stays out of its box', () => {
  const c = context({ g: { path: UPDATE_DIR } });
  const su = ps4();
  c.S.setup.g = su;
  const ns = {};
  assert.ok(c.stepsMarkWrong('g', ns, refusal('game')));
  assert.equal(c.stepsModel('g', su, ns).missing.length, 1);
});

test('a refused copy kept from before stays out of its box', () => {
  const c = context();
  const su = ps4({ copy: UPDATE_DIR });
  c.S.setup.g = su;
  const ns = {};
  assert.ok(c.stepsMarkWrong('g', ns, refusal('game')));
  assert.equal(c.stepsModel('g', su, ns).missing.length, 1);
});

test('choosing another copy fills the box again and the reason goes', () => {
  const c = context();
  const su = ps4();
  c.S.setup.g = su;
  const ns = { copy: UPDATE_DIR };
  c.stepsMarkWrong('g', ns, refusal('game'));
  ns.copy = 'D:\\Emulation\\ROMS\\PS4\\Diablo 3\\CUSA00242-app';
  assert.equal(c.stepsModel('g', su, ns).missing.length, 0);
  assert.doesNotMatch(c.stepsView('g', su, ns, game), /ss-bad/);
});

test('a refused disc the core found stays out of its box', () => {
  const c = context();
  const su = { kind: '', inputs: [disc(1, { path: '/roms/G (Disc 1).iso' }), disc(2)], found: { disc2: '/roms/Other (Disc 2).iso' }, prepare_options: [] };
  c.S.setup.g = su;
  const ns = {};
  assert.ok(c.stepsMarkWrong('g', ns, 'WRONG_INPUT|disc2|That is another game\'s disc.\nIts setup step stopped with code 1.'));
  assert.deepEqual(c.stepsModel('g', su, ns).missing.map((r) => r.id), ['disc2']);
});

test('a refused key leaves its row empty and Next waits', () => {
  const c = context();
  const su = ps4({ copy: '/roms/G', inputs: [keys({ path: '/keys/title.keys' })] });
  c.S.setup.g = su;
  const ns = {};
  assert.ok(c.stepsMarkWrong('g', ns, 'WRONG_INPUT|keys|That is title.keys, not prod.keys.\nIts setup step stopped with code 1.'));
  assert.deepEqual(c.stepsModel('g', su, ns).missing.map((r) => r.id), ['keys']);
  assert.match(c.stepsView('g', su, ns, game), /<div class="ss-row bad">/);
});

test('a refused update in Add-ons holds Set Up back and the footer says what to do', () => {
  const c = context();
  const su = ps4({ copy: '/roms/G', inputs: [update({ path: '/roms/not-an-update' })] });
  c.S.setup.g = su;
  const ns = {};
  assert.ok(c.stepsMarkWrong('g', ns, 'WRONG_INPUT|update|That is the game, not its update.\nIts setup step stopped with code 1.'));
  assert.equal(ns.at, 1, 'back on Add-ons');
  assert.ok(c.stepsModel('g', su, ns).blocked);
  const html = c.stepsView('g', su, ns, game);
  assert.match(html, /<p class="why" role="status">Choose another file for The game&#39;s update, or remove it\.<\/p>/);
  assert.match(html, /<b>0 of 1 added<\/b>/);
  assert.match(html, /data-ss="run" disabled>/);
  assert.match(html, /data-ss="clear" data-input="update" aria-label="Remove: The game&#39;s update" title="Remove">/, 'Remove can be pressed');
});

test('a refused add-on on a step before Extras keeps Next from going on', () => {
  const c = context();
  const su = ps4({ copy: '/roms/G', inputs: [update({ path: '/roms/not-an-update' })], prepare_options: [{ id: 'hd', label: 'HD textures', on: false }] });
  c.S.setup.g = su;
  const ns = {};
  c.stepsMarkWrong('g', ns, 'WRONG_INPUT|update|That is the game, not its update.\nIts setup step stopped with code 1.');
  assert.match(c.stepsView('g', su, ns, game), /data-ss="next" disabled>/);
});

test('removing a refused add-on lets setup go on without it', async () => {
  const c = context();
  const su = ps4({ copy: '/roms/G', inputs: [update({ path: '/roms/not-an-update' })] });
  c.S.setup.g = su;
  c.invoke = async () => { su.inputs[0].path = null; };
  c.loadSetup = async () => {};
  c.forgetSetup = () => {};
  c.refreshState = async () => {};
  const ns = {};
  c.stepsMarkWrong('g', ns, 'WRONG_INPUT|update|That is the game, not its update.\nIts setup step stopped with code 1.');
  await c.stepsAction('g', 'clear', 'update', ns);
  assert.equal(ns.wrong, null);
  assert.equal(c.stepsModel('g', su, ns).blocked, false);
});

test('the reason stays when the core\'s answer comes back with the refused row empty', () => {
  const c = context();
  const su = ps4({ copy: '/roms/G', inputs: [keys({ path: '/keys/title.keys' })] });
  c.S.setup.g = su;
  const ns = {};
  c.stepsMarkWrong('g', ns, 'WRONG_INPUT|keys|That is title.keys, not prod.keys.\nIts setup step stopped with code 1.');
  // (the core dropped the refused file from the window's picks: forget_refused)
  su.inputs[0].path = null;
  assert.match(c.stepsView('g', su, ns, game), /<span class="ss-bad" role="alert">That is title\.keys, not prod\.keys\.<\/span>/);
});

test('a refused file\'s reason sits in the box\'s text column, under its name, with the full path on hover', () => {
  const c = context();
  const su = ps4();
  c.S.setup.g = su;
  const ns = { copy: UPDATE_DIR };
  c.stepsMarkWrong('g', ns, refusal('game'));
  const html = c.stepsView('g', su, ns, game);
  const k = html.match(/<div class="ss-box bad">.*?<div class="k">(.*?)<\/div><div class="low">/)[1];
  assert.match(k, /^<b>Diablo III: Reaper of Souls - Ultimate Evil Edition<\/b>/);
  assert.ok(k.includes(`<span title="${UPDATE_DIR}">CUSA00242</span>`), 'the refused folder, named, its whole path on hover');
  assert.match(k, /<p class="ss-bad" role="alert">D:\\Emulation.*as its update\.<\/p>$/);
});

test('a refused update the player\'s .nup holds shows as held by the .nup once the core says so', () => {
  const c = context();
  const su = ps4({ copy: '/roms/G.nup', inputs: [update({ optional: false, path: '/roms/not-an-update' })] });
  c.S.setup.g = su;
  const ns = {};
  c.stepsMarkWrong('g', ns, 'WRONG_INPUT|update|That is the game, not its update.\nIts setup step stopped with code 1.');
  // (the core dropped the refused file; the .nup's own update is what setup uses now)
  Object.assign(su.inputs[0], { path: null, included: true });
  assert.equal(c.stepsModel('g', su, ns).missing.length, 0);
  assert.doesNotMatch(c.stepsView('g', su, ns, game), /ss-bad/);
});
