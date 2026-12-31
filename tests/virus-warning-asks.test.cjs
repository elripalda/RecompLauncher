// A file with a Virus Warning is asked about before it installs: once per file, on every way in, and
// from the core's answer, as its label may not have been drawn yet.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { scanCode } = require('./scan-context.cjs');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const CODE = ['storeTag', 'installFile', 'startInstall', 'updateGame', 'readyUpdates', 'updatesForAll', 'updateAllGames', 'pickBuild'].map(fn).join('\n');

const RED = { check: 'bad', link: '', file: 'game.zip' };

// The real install, with what the core says about a file (`scan`) and what the player answers.
function world({ scan = () => RED, picks = null, library = {}, updates = {} } = {}) {
  const installs = [], asked = [], scans = [];
  const S = {
    library, updates, jobs: {}, running: new Set(), uninstalling: new Set(), updStarting: new Set(), os: 'windows',
    settings: { ui: {}, asked_location: true, library_dirs: [] },
  };
  const c = vm.createContext({
    S, window: {}, CSS: { escape: String }, document: { body: { classList: { contains: () => false } }, querySelectorAll: () => [] },
    t: (x) => x, tf: (x) => x, esc: String, byId: (id) => ({ id, name: 'Game ' + id, tag: 'v1' }), libApp: (g) => g, viaPx: () => false,
    gamesOf: () => [], hasGames: () => false, askSwitch: async () => true, clearNewerApk: async () => true, badVersion: () => null,
    updateOf: (id) => updates[id], buildsAfterUpdate: () => false, settingUp: () => false,
    render() {}, dlArgs() {}, toast() {}, fail: (e) => { throw e; }, modal: (html, press) => { c.press = press; },
    ask: async (title, text, buttons) => { asked.push({ title, text, buttons }); return picks; },
    invoke: async (cmd, args) => {
      if (cmd === 'install') installs.push([args.id, args.tag, args.system].filter(Boolean).join(' '));
      if (cmd !== 'scan_info') return null;
      scans.push(args);
      return scan(args);
    },
  });
  vm.runInContext(scanCode + CODE, c);
  return { c, installs, asked, scans };
}
const settle = () => new Promise(setImmediate);

test('a red file asks, and Cancel installs nothing', async () => {
  const w = world();
  await w.c.startInstall('a');
  assert.equal(w.asked[0].title, 'This File Has a Virus Warning');
  assert.match(w.asked[0].text, /Game a/);
  assert.deepEqual(w.installs, []);
});

test('Cancel is the main button, Install Anyway beside it', async () => {
  const w = world();
  await w.c.startInstall('a');
  assert.deepEqual(JSON.parse(JSON.stringify(w.asked[0].buttons)).map((b) => [b.label, !!b.main]), [['Cancel', true], ['Install Anyway', false]]);
});

test('Install Anyway installs it, and the same file isn\'t asked about again', async () => {
  const w = world({ picks: 'go' });
  await w.c.startInstall('a', undefined, 'v2');
  await w.c.startInstall('a', undefined, 'v2');
  assert.equal(w.asked.length, 1);
  assert.deepEqual(w.installs, ['a v2', 'a v2']);
});

test('the file asked about is the one of the version that was picked', async () => {
  const w = world();
  await w.c.startInstall('a', undefined, 'v0.9');
  assert.deepEqual([w.scans[0].id, w.scans[0].tag, w.scans[0].next], ['a', 'v0.9', true]);
});

test('an install with no version named asks about the one the store let out', async () => {
  const w = world();
  await w.c.startInstall('a');
  assert.equal(w.scans[0].tag, 'v1');
});

test('every other answer installs with one press', async () => {
  for (const check of ['ok', 'minor', 'wait', 'none']) {
    const w = world({ scan: () => ({ check, link: '', file: 'game.zip' }) });
    await w.c.startInstall('a');
    assert.deepEqual([w.asked.length, w.installs.length], [0, 1], check);
  }
});

test('a site that can\'t be reached doesn\'t stop an install', async () => {
  const w = world({ scan: () => { throw new Error('offline'); } });
  await w.c.startInstall('a');
  assert.deepEqual([w.asked.length, w.installs.length], [0, 1]);
});

test('a second press while the first is still looked into starts nothing more', async () => {
  const w = world({ scan: () => ({ check: 'ok', link: '', file: 'game.zip' }) });
  await Promise.all([w.c.startInstall('a'), w.c.startInstall('a')]);
  assert.equal(w.installs.length, 1);
});

test('Update All asks once, for the red one, and the others update', async () => {
  const library = { a: { id: 'a', name: 'A', tag: 'v1' }, b: { id: 'b', name: 'B', tag: 'v1' }, c: { id: 'c', name: 'C', tag: 'v1' } };
  const w = world({ library, updates: { a: 'v2', b: 'v2', c: 'v2' }, scan: ({ id }) => (id === 'b' ? RED : { check: 'ok', link: '', file: 'x.zip' }) });
  w.c.updateAllGames();
  await settle();
  assert.equal(w.asked.length, 1);
  assert.match(w.asked[0].text, /Game b/);
  assert.deepEqual(w.installs, ['a v2', 'c v2']);
});

test('updates that install by themselves leave a red one to the player', async () => {
  const w = world({ updates: { a: 'v2', b: 'v2' }, scan: ({ id }) => (id === 'b' ? RED : { check: 'minor', link: '', file: 'x.zip' }) });
  assert.deepEqual([...await w.c.redUpdates(['a', 'b'])], ['b']);
});

const BUILDS = { tag: 'v1', linux: 'game.zip', windows: 'game.exe' };
const pick = async (w, system) => { w.c.pickBuild('a', BUILDS); w.c.press({ dataset: { x: 'b', system } }, () => {}); await settle(); };

test('a red build picked from the two asks too', async () => {
  const w = world({ scan: ({ file }) => ({ check: 'bad', link: '', file }) });
  await pick(w, 'windows');
  assert.equal(w.scans.at(-1).file, 'game.exe');
  assert.deepEqual([w.asked.length, w.installs.length], [1, 0]);
});

test('the build the install asked about already isn\'t asked about twice', async () => {
  const w = world({ picks: 'go' });
  await w.c.startInstall('a');
  await pick(w, 'linux');
  assert.equal(w.asked.length, 1);
  assert.deepEqual(w.installs, ['a', 'a linux']);
});
