// One file per system: the launcher never lists a release's files. The only question left is on
// Linux with Proton, for a release with a Linux build and a Windows one, and it has two choices.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0].replace(/^const /, 'globalThis.');
const block = (name) => app.match(new RegExp(`^const ${name} = [^]*?^};`, 'm'))[0].replace(/^const /, 'globalThis.');
const BOTH = { linux: 'Game-linux.tar.gz', windows: 'Game-windows.zip' };

// The page on Linux with Proton on and one game installed; the core answers release_builds with `both`.
function page({ os = 'linux', proton = true, game = {}, both = BOTH } = {}) {
  const c = vm.createContext({
    S: { os, settings: { proton }, library: { g: Object.assign({ id: 'g', name: 'Game', repo: 'dev/game', tag: 'v1' }, game) }, updInfo: {}, easy: new Set(), setup: {}, jobs: {} },
    shown: [], asked: [], sent: [], modals: [], window: {},
    t: (x) => x, tf: (x, v) => x.replace(/\{(\w+)\}/g, (_, k) => v[k]), esc: String,
    byId: () => null, buildPill: () => '', buildFile: () => null, readyFirst: (id, look) => look(() => true), redAgreed: async () => true, render: () => {}, dlArgs: () => {}, showTab: (k) => { c.shown.push(k); },
    hostName: () => 'GitHub', fmtB: String, isHeld: () => false, autoUpdateAll: () => false, autoUpdates: () => false, rebuildAll: () => false,
    modal: (html, onClick) => { c.modals.push({ html, onClick }); },
  });
  c.invoke = (cmd, args) => {
    c.asked.push(cmd);
    if (cmd === 'install') c.sent.push(args);
    return Promise.resolve(cmd === 'release_builds' ? both : null);
  };
  const code = ['TWO_BUILDS', 'buildsOf', 'canSwitchSystem', 'askedBuilds'].map(line);
  vm.runInContext([...code, block('twoBuilds'), ...['loadBuilds', 'pickBuild', 'changeBuild', 'manageUpdateRows'].map(fn)].join('\n'), c);
  c.rows = () => c.manageUpdateRows('g', c.S.library.g).join('');
  return c;
}
const systems = (html) => [...html.matchAll(/data-system="(\w+)"/g)].map((m) => m[1]);
const lit = (html) => html.match(/bld main" data-x="b" data-system="(\w+)"/)[1];

test('Change Build is there on Linux when the release has both builds', async () => {
  const c = page();
  await c.loadBuilds('g');
  assert.match(c.rows(), /data-act="build"/);
});

test('the open Manage tab is drawn again when the answer comes', async () => {
  const manage = app.match(/\['(\w+)', t\('Manage'\)/)[1];
  const c = page();
  Object.assign(c.S, { view: 'game', arg: 'g', tab: manage });
  await c.loadBuilds('g');
  assert.deepEqual([...c.shown], [manage]);
});

test('Change Build is gone when the release has a build for one system', async () => {
  const c = page({ both: null });
  await c.loadBuilds('g');
  assert.doesNotMatch(c.rows(), /data-act="build"/);
});

for (const [what, set] of [['on Windows', { os: 'windows' }], ['on a Mac', { os: 'macos' }], ['with Proton off', { proton: false }], ['for a local build', { game: { local: true } }]]) {
  test(`Change Build is gone ${what}, and nothing is asked`, async () => {
    const c = page(set);
    await c.loadBuilds('g');
    assert.doesNotMatch(c.rows(), /data-act="build"/);
    assert.deepEqual(c.asked, []);
  });
}

test('the builds are asked for once per version', async () => {
  const c = page();
  await c.loadBuilds('g');
  await c.loadBuilds('g');
  assert.equal(c.asked.length, 1);
});

test('an answer that did not come is asked for again', async () => {
  const c = page();
  const answers = c.invoke;
  c.invoke = () => Promise.reject(new Error('offline'));
  await c.loadBuilds('g');
  c.invoke = answers;
  await c.loadBuilds('g');
  assert.match(c.rows(), /data-act="build"/);
});

test('the labels on the choices are for the release the files are from', () => {
  const c = page();
  c.S.library = {};
  c.buildPill = (id, tag, file) => `[${tag} ${file}]`;
  c.pickBuild('g', c.askedBuilds('PICK_BUILD|v0|Game-linux.tar.gz|Game-windows.zip'));
  assert.match(c.modals[0].html, /\[v0 Game-linux\.tar\.gz\]/);
});

test('after an update the builds of the new version are asked for', async () => {
  const c = page();
  await c.loadBuilds('g');
  c.S.library.g.tag = 'v2';
  assert.equal(c.twoBuilds('g'), null);
  await c.loadBuilds('g');
  assert.equal(c.asked.length, 2);
});

test('Change Build has two choices, the build the game has lit', async () => {
  const c = page({ game: { proton: true } });
  await c.loadBuilds('g');
  c.changeBuild('g');
  assert.deepEqual(systems(c.modals[0].html), ['linux', 'windows']);
  assert.equal(lit(c.modals[0].html), 'windows');
});

test('the first install asks with two choices, the Linux one lit', () => {
  const c = page();
  c.S.library = {};
  c.pickBuild('g', c.askedBuilds('PICK_BUILD|v1|Game-linux.tar.gz|Game-windows.zip'));
  assert.deepEqual(systems(c.modals[0].html), ['linux', 'windows']);
  assert.equal(lit(c.modals[0].html), 'linux');
});

test('Change Build says saves may not come along', () => {
  const c = page();
  c.pickBuild('g', BOTH);
  assert.match(c.modals[0].html, /saves may not come along/);
});

test('the first install says nothing about saves, there are none yet', () => {
  const c = page();
  c.S.library = {};
  c.pickBuild('g', BOTH);
  assert.doesNotMatch(c.modals[0].html, /saves/);
});

test('the question names no files', () => {
  const c = page();
  c.pickBuild('g', BOTH);
  assert.doesNotMatch(c.modals[0].html, /Game-linux|Game-windows/);
});

test('the choice installs that system\'s build of the same version', async () => {
  const c = page();
  c.pickBuild('g', BOTH);
  c.modals[0].onClick({ dataset: { x: 'b', system: 'windows' } }, () => {});
  await new Promise(setImmediate);
  assert.deepEqual({ ...c.sent[0] }, { id: 'g', dir: null, tag: 'v1', system: 'windows' });
});
