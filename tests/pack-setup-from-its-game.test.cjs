// A pack (one recomp with several games) that is set up as a whole, seen from the page of one of its
// games: its window, its progress and Cancel Setup are the pack's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ADDED = require('./added-games.cjs');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const fn = (name, src = app) => src.match(new RegExp(`^( *)(?:async )?function ${name}\\([^]*?^\\1}`, 'm'))[0];
const line = (name, src = app) => src.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0];

// The launcher while these setups run, with its own code for them and the rest left out.
function whileRunning(setupJobs) {
  const same = (x) => x;
  const none = () => '';
  const el = { addEventListener() {} };
  const c = vm.createContext({
    QUIET: new Map(), S: { setupJobs, jobs: {}, setup: {}, library: {}, updates: {}, settings: { ui: {} }, os: 'macos', running: new Set(), uninstalling: new Set() },
    TV: {}, MORE: '', XS: '',
    document: { body: { classList: { contains: () => false }, append() {} }, createElement: () => el },
    $: () => null, t: same, tf: same, esc: String, byId: (id) => ({ id, name: id }),
    parentId: (id) => id.split('--')[0],
    jobSteps: () => ({}), closeSetup() {}, setupOpened() {}, suDraw() {}, tsDraw() {}, sfx() {}, toast() {},
    canSetUpAgain: () => false, isPackPage: () => false, newPrepOpts: () => [], startWithItem: () => [], pins: () => [], favs: () => [],
    projectItem: () => [], isSaved: () => true, isHidden: () => false, wantTag: none, wantCount: none,
    // The parts of setupModal that #1862 and #1864 give a function of their own.
    setupWindow() {}, stepsFromKept: () => false, inTV: () => false, rereadSetup: async () => {},
    saved: () => ({ pack: 1 }), refreshState: async () => {}, packRoadChanged: async () => {}, render() {}, refreshGame() {}, loadSetup: async () => {},
  });
  c.window = c;
  const src = [
    line('SU'), line('TS', tv), 'const SETUP_READS = {}, SETUP_READ_NO = {};',
    ...['setupRunOf', 'setupModal', 'status', 'setupProg', 'actions', 'gameMenu', 'forgetSetup', 'onSetupFinished'].map((n) => fn(n)),
    fn('tvSetup', tv), read('update-build.js'),
  ].join('\n');
  vm.runInContext(`${ADDED}${src}\nObject.assign(this, { SU, TS });`, c);
  return c;
}
const packRuns = () => whileRunning({ pack: { step: 'extras', extras: true } });

test('opened from one of its games, the setup window is the pack\'s', async () => {
  const c = packRuns();
  await c.setupModal('pack--one');
  assert.equal(c.SU.id, 'pack');
});

test('opened from one of its games in Big Picture, the setup screen is the pack\'s', async () => {
  const c = packRuns();
  await c.tvSetup('pack--one');
  assert.equal(c.TS.id, 'pack');
});

test('a game set up on its own keeps its own window', async () => {
  const c = whileRunning({ 'pack--one': { step: 'extras' } });
  await c.setupModal('pack--one');
  assert.equal(c.SU.id, 'pack--one');
});

test('a game\'s page cancels the pack\'s setup, and its bar moves with it', () => {
  const html = packRuns().actions({ id: 'pack--one' });
  assert.match(html, /data-act="setup-cancel" data-id="pack"/);
  assert.match(html, /data-su-prog="pack"/);
});

test('Cancel Setup in a game\'s menu cancels the pack\'s setup', () => {
  const item = packRuns().gameMenu('pack--one').find((x) => x.act === 'setup-cancel');
  assert.equal(item.id, 'pack');
});

test('Play on one of its games while the pack builds after an update shows that build', async () => {
  const c = packRuns();
  assert.equal(await c.finishUpdate('pack--one'), false);
  assert.deepEqual([c.SU.id, c.SU.stage], ['pack', 'run']);
});

test('once the pack is set up, its games\' setup is read again', async () => {
  const c = packRuns();
  c.S.setup = { pack: {}, 'pack--one': {}, other: {} };
  await c.onSetupFinished('pack', true);
  assert.deepEqual(Object.keys(c.S.setup), ['other']);
});
