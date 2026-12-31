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
const part = (name) => (app.match(new RegExp(`^const ${name} = .*$`, 'm')) || [fn(name)])[0];
const CODE = ['storeTag', 'installFile', 'startInstall', 'updateGame', 'readyUpdates', 'updatesForAll', 'updateAllGames', 'pickBuild', 'dlArgs', 'resumeDl', 'cancelDownload', 'leaveLine', 'holdUpdate', 'pumpUpdates', 'updateChainBusy', 'canPause', 'canCancel', 'canUninstall'].map(part).join('\n');

const RED = { check: 'bad', link: '', file: 'game.zip' };

// The real install, with what the core says about a file (`scan`) and what the player answers.
function world({ scan = () => RED, picks = null, library = {}, updates = {} } = {}) {
  const installs = [], asked = [], scans = [];
  const S = {
    library: { ...library }, updates: { ...updates }, jobs: {}, updQ: [], running: new Set(), uninstalling: new Set(), updStarting: new Set(), afterUpd: new Set(), buildQ: [], os: 'windows',
    settings: { ui: {}, asked_location: true, library_dirs: [] },
  };
  const c = vm.createContext({
    S, window: {}, setTimeout, CSS: { escape: String }, document: { body: { classList: { contains: () => false } }, querySelectorAll: () => [] },
    t: (x) => x, tf: (x) => x, esc: String, byId: (id) => ({ id, name: 'Game ' + id, tag: 'v1' }), libApp: (g) => g, viaPx: () => false,
    gamesOf: () => [], hasGames: () => false, askSwitch: async () => true, clearNewerApk: async () => true, badVersion: () => null,
    updateOf: (id) => updates[id], buildsAfterUpdate: () => false, settingUp: () => false,
    render() {}, toast() {}, fail: (e) => { throw e; }, modal: (html, press) => { c.press = press; },
    ask: async (title, text, buttons) => { asked.push({ title, text, buttons }); return typeof picks === 'function' ? picks(text) : picks; },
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

// The site answers when the test says so (`answer`), as on a slow line.
function slowly(options) {
  let answer;
  const w = world({ ...options, scan: () => new Promise((done) => { answer = done; }) });
  return { ...w, answer: (check) => answer({ check, link: '', file: 'game.zip' }) };
}
const updating = { library: { a: { id: 'a', name: 'A', tag: 'v1' } }, updates: { a: 'v2' } };

test('Getting ready shows from the press on, while the site still thinks', async () => {
  const w = slowly();
  const install = w.c.startInstall('a');
  await settle();
  assert.equal(w.c.S.jobs.a.phase, 'prepare');
  assert.deepEqual(w.installs, []);
  w.answer('ok');
  await install;
  assert.deepEqual(w.installs, ['a']);
  assert.ok(!w.c.S.jobs.a.held, 'from here on it is the core\'s job');
});

test('meanwhile it can be cancelled, but not paused, and its game not uninstalled', async () => {
  const w = slowly(updating);
  w.c.updateGame('a');
  await settle();
  const can = vm.runInContext("[canCancel('a'), canPause('a'), canUninstall('a')]", w.c);
  assert.deepEqual([...can], [true, false, false]);
});

test('Cancel on it takes it back at once, and the late answer installs nothing', async () => {
  const w = slowly();
  const install = w.c.startInstall('a');
  await settle();
  await w.c.cancelDownload('a');
  assert.equal(w.c.S.jobs.a, undefined);
  w.answer('ok');
  await install;
  assert.deepEqual(w.installs, []);
});

test('cancelled meanwhile, a red file is not asked about anymore', async () => {
  const w = slowly();
  const install = w.c.startInstall('a');
  await settle();
  await w.c.cancelDownload('a');
  w.answer('bad');
  await install;
  assert.deepEqual([w.asked, w.installs], [[], []]);
});

test('pressed again after a Cancel, it installs once', async () => {
  const answers = [];
  const w = world({ scan: () => new Promise((done) => answers.push(done)) });
  const presses = [w.c.startInstall('a')];
  await settle();
  await w.c.cancelDownload('a');
  presses.push(w.c.startInstall('a'));
  await settle();
  for (const answer of answers) answer({ check: 'ok', link: '', file: 'game.zip' });
  await Promise.all(presses);
  assert.equal(answers.length, 2);
  assert.deepEqual(w.installs, ['a']);
});

test('an uninstall ends an update the core does not have yet, or the game would be back', async () => {
  const w = slowly(updating);
  Object.assign(w.c, { refreshState: async () => {}, keepOut: async () => {}, sayUninstalled() {} });
  vm.runInContext(fn('uninstallNow'), w.c);
  const update = w.c.updateGame('a');
  await settle();
  await w.c.uninstallNow('a', true, false);
  w.answer('ok');
  await update;
  assert.deepEqual(w.installs, []);
});

test('Cancel on the question takes Getting ready back', async () => {
  const w = world();
  await w.c.startInstall('a');
  assert.deepEqual(Object.keys(w.c.S.jobs), []);
});

test('an install that stops for another reason takes it back too', async () => {
  const w = world({ scan: () => ({ check: 'ok', link: '', file: 'game.zip' }) });
  w.c.clearNewerApk = async () => false;
  await w.c.startInstall('a');
  assert.deepEqual([Object.keys(w.c.S.jobs), w.installs], [[], []]);
});

test('a build picked from the two says Getting ready while the site still thinks', async () => {
  const w = slowly();
  await pick(w, 'windows');
  assert.equal(w.c.S.jobs.a.phase, 'prepare');
  assert.deepEqual(w.installs, []);
});

test('a No to another version leaves the update that was waiting its turn in the line', async () => {
  const w = world(updating);
  w.c.holdUpdate('a');
  await w.c.startInstall('a', undefined, 'v0.9');
  assert.equal(w.asked.length, 1);
  assert.deepEqual([...w.c.S.updQ], ['a']);
  assert.equal(w.c.S.jobs.a.phase, 'queued');
  assert.deepEqual(w.installs, []);
});

test('its turn comes while the question is up: it waits for the answer, then goes', async () => {
  let answer;
  const w = world({ ...updating, picks: () => new Promise((done) => { answer = done; }), scan: ({ tag }) => (tag === 'v0.9' ? RED : { check: 'ok', link: '', file: 'x.zip' }) });
  w.c.holdUpdate('a');
  const install = w.c.startInstall('a', undefined, 'v0.9');
  await settle();
  w.c.pumpUpdates();
  await settle();
  assert.deepEqual(w.installs, []);
  answer(null);
  await install;
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(w.installs, ['a v2']);
});

test('Cancel on Getting ready leaves the update that was waiting its turn in the line too', async () => {
  const w = slowly(updating);
  w.c.holdUpdate('a');
  const install = w.c.startInstall('a', undefined, 'v0.9');
  await settle();
  await w.c.cancelDownload('a');
  assert.deepEqual([...w.c.S.updQ], ['a']);
  assert.equal(w.c.S.jobs.a.phase, 'queued');
  w.answer('ok');
  await install;
  assert.deepEqual(w.installs, []);
});

test('an uninstall takes the waiting update out of the line as well', async () => {
  const w = slowly(updating);
  Object.assign(w.c, { refreshState: async () => {}, keepOut: async () => {}, sayUninstalled() {} });
  vm.runInContext(fn('uninstallNow'), w.c);
  w.c.holdUpdate('a');
  w.c.startInstall('a', undefined, 'v0.9');
  await settle();
  await w.c.uninstallNow('a', true, false);
  assert.deepEqual([[...w.c.S.updQ], Object.keys(w.c.S.jobs)], [[], []]);
});

test('an answer that was not final is asked for again, and a red one now asks', async () => {
  for (const kept of ['wait', 'minor']) {
    const w = world({ scan: ({ force }) => (force ? RED : { check: kept, link: '', file: 'game.zip' }) });
    await w.c.startInstall('a');
    assert.deepEqual([w.asked.length, w.installs.length], [1, 0], kept);
  }
});

test('updates that install by themselves go by the newest answer too', async () => {
  const w = world({ updates: { a: 'v2' }, scan: ({ force }) => (force ? RED : { check: 'wait', link: '', file: 'x.zip' }) });
  assert.deepEqual([...await w.c.redUpdates(['a'])], ['a']);
});

test('when it can\'t be asked for again, the kept answer counts', async () => {
  const w = world({ scan: ({ force }) => { if (force) throw new Error('offline'); return { check: 'minor', link: '', file: 'game.zip' }; } });
  await w.c.startInstall('a');
  assert.deepEqual([w.asked.length, w.installs.length], [0, 1]);
});

// Started while the file was fine, then paused, and the file is red by now.
async function pausedThenRed(picks) {
  let red = false;
  const w = world({ picks, scan: () => (red ? RED : { check: 'ok', link: '', file: 'game.zip' }) });
  await w.c.startInstall('a', undefined, 'v0.9');
  w.c.S.jobs = {};
  w.c.S.paused = { a: { id: 'a' } };
  w.installs.length = 0;
  red = true;
  return w;
}

test('Resume asks about a file that turned red, and a No leaves it paused', async () => {
  const w = await pausedThenRed(null);
  await w.c.resumeDl('a');
  assert.deepEqual([w.asked.length, w.installs.length], [1, 0]);
  assert.deepEqual([Object.keys(w.c.S.jobs), Object.keys(w.c.S.paused)], [[], ['a']]);
});

test('Install Anyway goes on with the version it was, and the next Resume asks nothing', async () => {
  const w = await pausedThenRed('go');
  await w.c.resumeDl('a');
  await w.c.resumeDl('a');
  assert.equal(w.asked.length, 1);
  assert.deepEqual(w.installs, ['a v0.9', 'a v0.9']);
  assert.deepEqual(Object.keys(w.c.S.paused), []);
});

test('Resume asks about the build that was picked', async () => {
  const w = world({ scan: ({ file }) => ({ check: 'ok', link: '', file }) });
  await pick(w, 'windows');
  w.c.S.jobs = {};
  w.scans.length = 0;
  await w.c.resumeDl('a');
  assert.equal(w.scans[0].file, 'game.exe');
  assert.equal(w.installs.at(-1), 'a windows');
});

test('a version picked over the waiting update takes its place', async () => {
  const w = world({ ...updating, picks: 'go' });
  w.c.holdUpdate('a');
  await w.c.startInstall('a', undefined, 'v0.9');
  assert.deepEqual([...w.c.S.updQ], []);
  assert.deepEqual(w.installs, ['a v0.9']);
});

const TWO = { library: { a: { id: 'a', name: 'A', tag: 'v1' }, b: { id: 'b', name: 'B', tag: 'v1' } }, updates: { a: 'v2', b: 'v2' } };

// Big Picture's own question (tv.js) over a sheet that only knows its choices.
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8').replace(/\r\n/g, '\n');
const account = fs.readFileSync(path.join(__dirname, '../ui/account.js'), 'utf8').replace(/\r\n/g, '\n');
function bigPicture(w) {
  const TV = { on: true };
  Object.assign(w.c, { TV, $: () => null, topSheet: () => null, packStop() {}, inTV: () => true, setTimeout: (run) => setTimeout(run, 0) });
  w.c.sheet = (title, items, cls, head) => { TV.sheet = { items, head }; };
  vm.runInContext(tv.match(/^ {2}window\.tvAsk = [^]*?^ {2}\}\);/m)[0] + '\n' + account.match(/^async function ask\([^]*?^}/m)[0], w.c);
  const press = async (label) => {
    const item = TV.sheet.items.find((x) => x.label === label);
    TV.sheet = null;
    item.run();
    await new Promise((done) => setTimeout(done, 20));
  };
  return { TV, press };
}

test('Big Picture, two red ones in Update All: one question after the other, a yes and a no', async () => {
  const w = world(TWO);
  const { TV, press } = bigPicture(w);
  w.c.updateAllGames();
  await settle();
  assert.match(TV.sheet.head, /Game a/);
  await press('Install Anyway');
  assert.match(TV.sheet.head, /Game b/);
  await press('Cancel');
  assert.equal(TV.sheet, null);
  assert.deepEqual(w.installs, ['a v2']);
  assert.deepEqual(Object.keys(w.c.S.jobs), ['a']);
});

test('the one that got a no can be started again', async () => {
  const answers = ['no', 'go'];
  const w = world({ ...TWO, picks: () => answers.shift() });
  await w.c.updateGame('b');
  await w.c.updateGame('b');
  assert.equal(w.asked.length, 2);
  assert.deepEqual(w.installs, ['b v2']);
});
