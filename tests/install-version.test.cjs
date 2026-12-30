// #393: an install with no version goes to the one the store let out. Longshot's store version
// is v3.0.0 while its newest releases are nightlies, so every install that means "this version"
// or "the update on offer" names it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

function context(extra) {
  const c = vm.createContext(Object.assign({
    S: { library: {}, updates: {}, jobs: {}, dlArgs: {}, uninstalling: new Set() },
    t: (x) => x,
    tf: (x, v) => x.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    esc: (x) => String(x),
    parentId: (id) => id,
    updateOf: (id) => c.S.updates[id],
    window: {},
  }, extra));
  vm.runInContext(app.match(/^const relKey = .*$/m)[0].replace(/^const /, 'globalThis.'), c);
  return c;
}

const nightlies = [{ tag_name: 'nightly-681' }, { tag_name: 'nightly-680' }, { tag_name: 'v3.0.0' }];

test('an update installs the version on offer by name', () => {
  const asked = [];
  // (A game that builds on Play: its update starts at once, without waiting its turn.)
  const c = context({ startInstall: (...args) => { asked.push(args); return Promise.resolve(); }, buildsAfterUpdate: () => false });
  vm.runInContext(fn('updateGame'), c);
  c.S.updates.longshot = 'nightly-681';
  c.updateGame('longshot');
  assert.deepEqual(asked[0], ['longshot', undefined, 'nightly-681']);
});

test('automatic updates, Update All and the Update buttons all go through updateGame', () => {
  assert.match(app, /for \(const id of auto\) updateGame\(id\);/);
  assert.match(app, /for \(const id of ids\) updateGame\(id\);/);
  assert.match(tv, /run: \(\) => updateGame\(id\)/);
});

test('the Update button updates, and Install installs', async () => {
  const did = [];
  const c = context({ updateGame: (id) => did.push('update ' + id), startInstall: (id) => did.push('install ' + id) });
  Object.assign(c.S, { library: { a: {}, b: {} }, updates: { a: 'v2' } });
  vm.runInContext(fn('act'), c);
  for (const id of ['a', 'b', 'c']) await c.act({ dataset: { act: 'install', id } });
  assert.deepEqual(did, ['update a', 'install b', 'install c']);
});

test('a version picked in Big Picture is installed by name, the newest too', () => {
  assert.doesNotMatch(tv, /v\.newest \? null : v\.tag/);
  assert.match(tv, /startInstall\(id, undefined, v\.tag\)/);
});

test('a picked nightly says it goes back to the store version', () => {
  const c = context();
  vm.runInContext(fn('pinnedCard') + '\n' + fn('newestForBuild'), c);
  const card = c.pinnedCard('longshot', { tag: 'nightly-680' }, nightlies, 'v3.0.0');
  assert.match(card, /Go Back to v3\.0\.0/);
  assert.match(card, /data-act="version" data-tag="v3\.0\.0"/);
});

test('a picked older version goes to the newest', () => {
  const c = context();
  vm.runInContext(fn('pinnedCard') + '\n' + fn('newestForBuild'), c);
  const card = c.pinnedCard('mkw', { tag: 'v0.1.10' }, [{ tag_name: 'v0.1.12' }, { tag_name: 'v0.1.10' }], 'v0.1.12');
  assert.match(card, /Go to the newest/);
  assert.match(card, /data-tag="v0\.1\.12"/);
});

// Bloodborne PC played as its Linux build: the store's version (windows-v1.9.8.6) is Windows
// only, the Linux beta is a pre-release, and windows-v1.9.8.4 and windows-v1.9.8.2 carry a Linux
// AppImage too. update_info said which have a build for it.
const bloodborne = [
  { tag_name: 'windows-v1.9.8.6' },
  { tag_name: 'linux-beta.1', prerelease: true },
  { tag_name: 'windows-v1.9.8.4' },
  { tag_name: 'windows-v1.9.8.2' },
];
function linuxBuildCard(tag, builds) {
  const c = context();
  c.S.updInfo = { bb: { builds } };
  vm.runInContext(fn('pinnedCard') + '\n' + fn('newestForBuild'), c);
  return c.pinnedCard('bb', { tag }, bloodborne, 'windows-v1.9.8.6');
}

test('Go to the newest skips a store version with no build for the installed one', () => {
  const card = linuxBuildCard('windows-v1.9.8.2', ['linux-beta.1', 'windows-v1.9.8.4', 'windows-v1.9.8.2']);
  assert.match(card, /data-tag="windows-v1\.9\.8\.4"/);
});

test('no card when the version picked is the newest with a build for the installed one', () => {
  assert.equal(linuxBuildCard('windows-v1.9.8.4', ['linux-beta.1', 'windows-v1.9.8.4', 'windows-v1.9.8.2']), '');
});

test('Go to the newest leaves out a pre-release for a game not on one', () => {
  assert.equal(linuxBuildCard('windows-v1.9.8.2', ['linux-beta.1', 'windows-v1.9.8.2']), '');
});

test('Go to the newest can go to a newer pre-release for a game on one', () => {
  const c = context();
  c.S.updInfo = { bb: { builds: ['linux-beta.2', 'linux-beta.1'] } };
  vm.runInContext(fn('pinnedCard') + '\n' + fn('newestForBuild'), c);
  const list = [{ tag_name: 'windows-v1.9.8.6' }, { tag_name: 'linux-beta.2', prerelease: true }, { tag_name: 'linux-beta.1', prerelease: true }];
  assert.match(c.pinnedCard('bb', { tag: 'linux-beta.1' }, list, 'windows-v1.9.8.6'), /data-tag="linux-beta\.2"/);
});

// The same card for a game the store names a release for (`checked`): never another release.
function storeCard(info, list, store) {
  const c = context();
  c.S.updInfo = { bb: Object.assign({ checked: 'v2.1.0' }, info) };
  vm.runInContext(fn('pinnedCard') + '\n' + fn('newestForBuild'), c);
  return c.pinnedCard('bb', { tag: 'v2.0.0' }, list, store);
}

test('Go to the newest never goes past a store version with no build here', () => {
  const list = [{ tag_name: 'v2.2.0' }, { tag_name: 'v2.1.0' }, { tag_name: 'v2.0.0' }];
  assert.equal(storeCard({ builds: ['v2.2.0', 'v2.0.0'], no_build: true }, list, 'v2.1.0'), '');
});

test('Go to the newest names no other version when the store\'s is gone', () => {
  const list = [{ tag_name: 'v2.2.0' }, { tag_name: 'v2.0.0' }];
  const card = storeCard({ builds: ['v2.2.0', 'v2.0.0'], no_build: false }, list, '');
  // With no version named the core looks the store's up, and says when it isn't available.
  assert.match(card, /data-act="install"/);
  assert.doesNotMatch(card, /v2\.2\.0/);
});

// pickBuild's own install, through Big Picture's picker (which calls back with the system).
function pickedInstall(setup) {
  const sent = [];
  const c = context({
    render: () => {},
    dlArgs: (id, args) => { c.S.dlArgs[id] = args; },
    invoke: (cmd, args) => { sent.push([cmd, args]); return Promise.resolve(); },
    byId: () => null,
  });
  c.buildPill = () => '';
  c.window.tvPickBuild = (title, say, choices, go) => { go('windows'); return true; };
  setup(c.S);
  vm.runInContext(fn('pickBuild'), c);
  c.pickBuild('longshot', { linux: 'Longshot.AppImage', windows: 'Longshot.zip' });
  assert.deepEqual(c.S.dlArgs.longshot, sent[0][1], 'Resume carries on with the same build');
  return sent[0][1];
}

test('changing the build keeps the version installed', () => {
  const args = pickedInstall((S) => { S.library.longshot = { tag: 'nightly-680' }; });
  assert.equal(args.tag, 'nightly-680');
  assert.equal(args.dir, null);
  assert.equal(args.system, 'windows');
});

test('picking the build of a first install keeps its version and folder', () => {
  const args = pickedInstall((S) => { S.dlArgs.longshot = { id: 'longshot', dir: 'D:/Games', tag: 'nightly-681' }; });
  assert.equal(args.tag, 'nightly-681');
  assert.equal(args.dir, 'D:/Games');
});

test('the question about a crashing update names its game above the text, also with a note of the store', async () => {
  const asked = [];
  const c = context({
    subOf: () => '', gamesOf: () => [], hasGames: () => false, byId: () => null, libApp: (g) => g,
    badVersion: () => ({ note: 'It stops at the title screen.' }),
    ask: async (title, text, buttons, cards, tvHead) => { asked.push(text, tvHead); return null; },
  });
  c.S.library.longshot = { id: 'longshot', name: 'Longshot' };
  c.S.updates.longshot = 'v2';
  c.S.running = new Set();
  vm.runInContext(fn('startInstall'), c);
  await c.startInstall('longshot', undefined, 'v2');
  assert.equal(asked.length, 2);
  for (const text of asked) assert.match(text, /<b>Longshot<\/b><\/p><p[^>]*>It stops at the title screen\.</);
});
