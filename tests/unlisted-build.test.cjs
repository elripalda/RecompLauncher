// A build for this system the list doesn't name yet: the game's page asks the core about it, and
// offers it like any other.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '../ui', file), 'utf8');
const app = read('app.js'), tv = read('tv.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const constLine = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0].replace(/^const /, 'globalThis.');
const soon = () => new Promise((ok) => setImmediate(ok));

// The window with one game listed for Windows only (or `game`), and the core's answer (`has`).
function open({ os = 'linux', has = true, game = {}, library = {} } = {}) {
  const a = { id: 'hopper', name: 'Hopper', repo: 'someone/hopper', systems: ['windows'], ...game };
  const calls = [], drawn = [];
  const S = {
    os, view: 'game', settings: {}, library, builds: {}, rels: {}, updates: {}, jobs: {}, running: new Set(), uninstalling: new Set(),
    subs: { 'hopper/two': { rid: 'hopper' } }, cat: { apps: [a, { id: 'other', repo: 'someone/other', systems: ['windows'] }] },
  };
  const c = vm.createContext({
    S, window: {}, parentId: (id) => (S.subs[id] ? S.subs[id].rid : id),
    document: { body: { classList: { contains: () => false } } },
    refreshGame: () => drawn.push(c.status(a)), render: () => drawn.push('all'),
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === 'build_check') return Object.fromEntries(args.ids.map((id) => [id, has]));
      return { data: [{ tag_name: 'v2' }] };
    },
  });
  for (const name of ['forOS', 'viaProton', 'runsOn']) vm.runInContext(constLine(name), c);
  for (const name of ['status', 'relsKey', 'relsFor', 'loadRels']) vm.runInContext(fn(name), c);
  vm.runInContext(read('unlisted.js'), c);
  const asked = () => calls.filter(([cmd]) => cmd === 'build_check').map(([, args]) => [...args.ids]);
  const page = async () => { c.window.readUnlisted(a); await soon(); await soon(); };
  return { a, c, S, calls, drawn, asked, page };
}

test('a build the list does not name is offered once its page has read the releases', async () => {
  const w = open();
  assert.equal(w.c.status(w.a), 'nobuild');
  await w.page();
  assert.equal(w.c.status(w.a), 'get');
  assert.deepEqual(w.asked(), [['hopper']]);
  assert.equal(w.drawn.at(-1), 'get', 'the page is drawn again with the answer');
  assert.deepEqual([...w.c.runsOn(w.a)], ['windows', 'linux']);
});

test('each game of a recomp with several is offered with it', async () => {
  const w = open();
  await w.page();
  assert.equal(w.c.status({ ...w.a, id: 'hopper/two' }), 'get');
});

test('a release with nothing for this system stays without a version', async () => {
  const w = open({ has: false });
  await w.page();
  assert.equal(w.c.status(w.a), 'nobuild');
});

test('the page is not read and asked again and again', async () => {
  const w = open();
  await w.page();
  await w.page();
  assert.equal(w.calls.filter(([cmd]) => cmd === 'get_releases').length, 1);
  assert.equal(w.asked().length, 1);
});

test('a build that is gone from the releases is not offered anymore', async () => {
  const w = open({ has: false });
  w.S.builds = { hopper: true };
  await w.page();
  assert.equal(w.c.status(w.a), 'nobuild');
});

test('a game the list has for this system is not asked about', async () => {
  const w = open({ game: { systems: ['windows', 'linux'] } });
  await w.page();
  assert.deepEqual(w.calls, []);
});

test('a game listed as coming soon, and any on Android, is not asked about', async () => {
  for (const w of [open({ game: { soon: true } }), open({ os: 'android' })]) {
    await w.page();
    assert.deepEqual(w.calls, []);
  }
});

test('with no answer from the core, the page stays as it was', async () => {
  const w = open();
  const invoke = w.c.invoke;
  w.c.invoke = async (cmd, args) => { if (cmd === 'build_check') throw new Error('offline'); return invoke(cmd, args); };
  await w.page();
  assert.equal(w.c.status(w.a), 'nobuild');
});

// Runs a page's own code up to where it starts to draw, and says which games it asked about.
function opened(source, library = {}) {
  const read = [];
  const any = () => new Proxy(function () {}, { get: () => { throw new Error('drawn'); }, apply: () => { throw new Error('drawn'); } });
  const a = { id: 'hopper', name: 'Hopper' };
  const c = vm.createContext({
    S: { library, shots: {}, mods: {}, setup: {} }, wantCounts: () => {}, byId: () => a, libApp: () => a, pageHome: any(),
    loadMods: any(), loadShots: any(), window: { readUnlisted: (x) => read.push(x.id) },
  });
  vm.runInContext(source, c);
  assert.throws(() => c.pageGame('hopper'), /drawn/);
  return read;
}
const tvPage = tv.match(/^  function pageGame\([^]*?^  }/m)[0];

test('the desktop page and the Big Picture page both ask, for a game that is not installed', () => {
  assert.deepEqual(opened(fn('pageGame')), ['hopper']);
  assert.deepEqual(opened(tvPage), ['hopper']);
  assert.deepEqual(opened(fn('pageGame'), { hopper: {} }), []);
  assert.deepEqual(opened(tvPage, { hopper: {} }), []);
});
