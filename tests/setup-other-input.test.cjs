// An input with role other: one file or folder only its project needs (a console's firmware
// folder for an NSP), with the project's help line, passed to its setup unchecked. Its setup
// step says when it's wrong (`wrong-input <id> <reason>`), and Easy Setup marks that row.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stepsContext: context, read } = require('./steps-context.cjs');

const firmware = (x) => Object.assign({ id: 'firmware', label: 'Your console\'s firmware folder', help: 'The folder of .nca files dumped from your Switch.', role: 'other', file: false, folder: true, active: true, path: null, extensions: [] }, x);
const font = (x) => Object.assign({ id: 'font', label: 'A menu font', role: 'other', optional: true, file: true, active: true, path: null, extensions: ['ttf'] }, x);
const game = (x) => Object.assign({ needs: 'Your game (.xci, .nsp or .nup)', kind: 'iso', copy: null, inputs: [], prepare_options: [] }, x);
// The window's two sides (stepsShell) draw the game's media too.
const withMedia = () => context({}, { MediaArt: require('../ui/media-art.js') });

test('its row shows its label and its project\'s help line, on the desktop and in Big Picture', () => {
  const c = withMedia();
  const su = game({ copy: '/roms/G.nsp', inputs: [firmware()] });
  for (const tv of [false, true]) {
    const html = c.stepsShell('g', su, { copy: '/roms/G.nsp' }, { name: 'PokiNative', game: 'Game' }, tv);
    assert.match(html, /<b>Your console&#39;s firmware folder<\/b><span class="ss-help">The folder of \.nca files dumped from your Switch\.<\/span>/, tv ? 'Big Picture' : 'desktop');
    assert.match(html, /data-ss="folder" data-input="firmware"/);
  }
});

test('its row shows only while the core says the picked format asks for it', () => {
  const c = context();
  const asked = game({ inputs: [firmware()] });
  assert.match(c.stepsView('g', asked, { copy: '/roms/G.nsp' }, { name: 'R' }), /firmware folder/);
  const notAsked = game({ inputs: [firmware({ active: false })] });
  const html = c.stepsView('g', notAsked, { copy: '/roms/G.xci' }, { name: 'R' });
  assert.doesNotMatch(html, /firmware/);
  assert.equal(c.stepsModel('g', notAsked, { copy: '/roms/G.xci' }).missing.length, 0, 'an XCI never waits for it');
});

test('a required one holds Set Up until it is chosen', () => {
  const c = context();
  const su = game({ inputs: [firmware()] });
  const m = c.stepsModel('g', su, { copy: '/roms/G.nsp' });
  assert.deepEqual(m.missing.map((r) => r.id), ['firmware']);
  assert.ok(m.blocked);
  su.inputs[0].path = '/fw';
  assert.equal(c.stepsModel('g', su, { copy: '/roms/G.nsp' }).blocked, false);
});

test('an optional one sits in Add-ons, which then names no updates or DLC', () => {
  const c = context();
  const su = game({ inputs: [font()] });
  const m = c.stepsModel('g', su, { copy: '/roms/G.xci' });
  assert.deepEqual(m.addons.map((r) => r.id), ['font']);
  const html = c.stepsView('g', su, { copy: '/roms/G.xci', at: 1 }, { name: 'R' });
  assert.match(html, /<h2>Add-ons<\/h2><p>Files you have for it\. All optional, and you can add them later\.<\/p>/);
});

test('Before you play lists it with its help line until it is chosen', () => {
  const app = read('app.js');
  assert.match(app, /d: r\.path \? tf\('Set up with \{file\}', \{ file: baseName\(r\.path\) \}\) : r\.included \? ssIncluded\(r\) : r\.help \|\| t\('Not set up yet'\),/);
});

test('the copy in the box is sent to the core once, and the rows come back for it', async () => {
  const calls = [];
  const invoke = async (cmd, args) => { calls.push([cmd, args && args.path]); return cmd === 'game_setup' ? game({ inputs: [firmware()] }) : null; };
  const c = context({}, { invoke });
  c.S.setup.g = game();
  const ns = { copy: '/roms/G.nsp' };
  let drawn = 0;
  await c.stepsCopySync('g', ns, () => { drawn += 1; });
  assert.deepEqual(calls, [['setup_window_copy', '/roms/G.nsp'], ['game_setup', undefined]]);
  assert.equal(drawn, 1);
  assert.equal(c.S.setup.g.inputs[0].id, 'firmware');
  await c.stepsCopySync('g', ns, () => { drawn += 1; });
  assert.equal(calls.length, 2, 'the same copy isn\'t sent again');
  // A copy found in the folders counts the same; a copy kept from before is the core's already.
  const found = context({ g: { path: '/roms/Found.nup' } }, { invoke });
  found.S.setup.g = game();
  await found.stepsCopySync('g', {}, () => {});
  assert.deepEqual(calls[2], ['setup_window_copy', '/roms/Found.nup']);
  const kept = context({}, { invoke });
  kept.S.setup.g = game({ copy: '/roms/Before.nsp' });
  await kept.stepsCopySync('g', {}, () => {});
  assert.equal(calls.length, 4, 'nothing sent for a copy kept from before');
});

test('both screens send the copy in the box when they draw the steps', () => {
  assert.match(read('app.js'), /stepsCopySync\(id, SU\.named, \(\) => \{ if \(SU\.stage === 'steps' && SU\.id === id\) ssDraw\(\); \}\);/);
  assert.match(read('tv.js'), /stepsCopySync\(id, TS\.named, \(\) => \{ if \(TS\.id === id && TS\.stage === 'steps'\) tsDraw\(\); \}\)/);
});

test('the step\'s wrong-input line is read: its id, its reason and the failure after it', () => {
  const c = context();
  const w = c.stepsWrong('WRONG_INPUT|firmware|No .nca files in that folder.\nIts setup step stopped with code 2.\nReading the firmware');
  assert.deepEqual({ ...w }, { id: 'firmware', reason: 'No .nca files in that folder.', rest: 'Its setup step stopped with code 2.\nReading the firmware' });
  assert.equal(c.stepsWrong('Its setup step stopped with code 2.'), null);
});

test('a wrong file marks its row with the reason, keeps the other picks, and goes when another is chosen', () => {
  const c = withMedia();
  const su = game({ inputs: [firmware({ path: '/fw-empty' }), font({ path: '/menu.ttf' })] });
  c.S.setup.g = su;
  const ns = { copy: '/roms/G.nsp', at: 1, busy: true };
  assert.ok(c.stepsMarkWrong('g', ns, 'WRONG_INPUT|firmware|No .nca files in that folder.\nIts setup step stopped with code 2.'));
  assert.equal(ns.at, 0, 'back on the step with that row');
  assert.equal(ns.busy, false);
  assert.equal(ns.copy, '/roms/G.nsp', 'the copy stays');
  for (const tv of [false, true]) {
    const html = c.stepsShell('g', su, ns, { name: 'R', game: 'G' }, tv);
    assert.match(html, /<div class="ss-row bad">/, 'shown as not given');
    assert.match(html, /<span title="\/fw-empty">fw-empty<\/span>/, 'the refused folder is still named');
    assert.match(html, /<span class="ss-bad" role="alert">No \.nca files in that folder\.<\/span>/);
  }
  assert.match(c.stepsView('g', su, ns, { name: 'R' }), /data-ss="folder" data-input="firmware"/, 'it can be chosen again');
  su.inputs[0].path = '/fw';
  assert.doesNotMatch(c.stepsView('g', su, ns, { name: 'R' }), /ss-bad/, 'another folder clears it');
});

test('a wrong file in Add-ons goes back to Add-ons', () => {
  const c = context();
  const su = game({ inputs: [font({ path: '/menu.png' })] });
  c.S.setup.g = su;
  const ns = { copy: '/roms/G.xci', at: 0 };
  assert.ok(c.stepsMarkWrong('g', ns, 'WRONG_INPUT|font|Not a font.\nIts setup step stopped with code 1.'));
  assert.equal(ns.at, 1);
});

test('a wrong copy marks the copy box; one without a reason gets a plain one', () => {
  const c = context();
  const su = game();
  c.S.setup.g = su;
  const ns = { copy: '/roms/G.nsp' };
  assert.ok(c.stepsMarkWrong('g', ns, 'WRONG_INPUT|game|\nIts setup step stopped with code 1.'));
  const html = c.stepsView('g', su, ns, { name: 'R', game: 'G' });
  assert.match(html, /<div class="ss-box bad">/);
  assert.match(html, /<p class="ss-bad" role="alert">Its setup says this isn&#39;t the right one\.<\/p>/);
});

test('a wrong-input naming no row of the window fails as any setup does', () => {
  const c = context();
  c.S.setup.g = game({ inputs: [firmware({ path: '/fw' })] });
  const ns = {};
  assert.equal(c.stepsMarkWrong('g', ns, 'WRONG_INPUT|dlc9|x\nIts setup step stopped with code 1.'), false);
  assert.equal(c.stepsMarkWrong('g', ns, 'Its setup step stopped with code 1.'), false);
  assert.equal(ns.wrong, undefined);
});

test('both screens go back to the steps for a wrong file, and a toast leads with its reason', () => {
  const app = read('app.js'), tv = read('tv.js');
  assert.match(app, /if \(SU\.named && stepsMarkWrong\(SU\.id, SU\.named, ev\.text\)\) \{ SU\.stage = 'steps'; SU\.err = ''; return suDraw\(\); \}/);
  assert.match(tv, /if \(TS\.named && stepsMarkWrong\(TS\.id, TS\.named, ev\.text\)\) \{ TS\.stage = 'steps'; TS\.err = ''; return tsDraw\(\); \}/);
  assert.match(app, /if \(wrong\) return Object\.assign\(setupFail\(wrong\.rest\), wrong\.reason \? \{ head: wrong\.reason \} : \{\}\);/);
});
