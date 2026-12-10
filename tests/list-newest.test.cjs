// At start the copy on disk is asked for straight away but put on screen a few seconds later, and a
// newer list asked for in the background can come in first. These run the real list loading from
// ui/app.js against a core whose answers come back when each test says.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');

// The real source from `from` to the first line after it that is just `}`.
function block(from) {
  const at = app.indexOf(from);
  assert.ok(at >= 0, `app.js has ${from}`);
  return app.slice(at, app.indexOf('\n}\n', at) + 3);
}

function line(from) {
  const at = app.indexOf(from);
  assert.ok(at >= 0, `app.js has ${from}`);
  return app.slice(at, app.indexOf('\n', at) + 1);
}

const OLD = '2026-12-08T09:00:00+00:00';
const NEW = '2026-12-09T21:00:00+00:00';

// A list of ten games, `soon` of them Coming Soon.
function list(updated, soon, offline = false) {
  const apps = Array.from({ length: 10 }, (_, i) => ({ id: `g${i}`, soon: i < soon }));
  const data = updated ? { updated, apps, origins: [] } : { apps, origins: [] };
  return { data, offline };
}

function windowWithCore() {
  const asks = [];
  const clock = { now: 0 };
  const ctx = vm.createContext({
    S: { library: {}, owned: {} },
    performance: { now: () => clock.now },
    invoke: (cmd, args) => new Promise((answer) => asks.push({ cmd, force: args.force, answer })),
    ownedHere: (owned) => owned,
    uniq: (a) => [...new Set(a)],
    thumbOf: (u) => u,
    catalogArt: () => '',
    tileThumb: () => 0,
    webUrl: (u) => u,
    setTimeout: () => 0,
    render: () => {},
    window: {},
  });
  const src = block('function askCatalog(force) {') + block('function listMade(data) {') + line('let catOn = ') + line('let catGen = ') + block('async function loadCatalog(force, asked) {');
  vm.runInContext(src, ctx);
  const load = (force, asked) => vm.runInContext('loadCatalog', ctx)(force, asked);
  const ask = (force) => vm.runInContext('askCatalog', ctx)(force);
  const soonShown = () => ctx.S.cat.apps.filter((a) => a.soon).length;
  return { ctx, asks, clock, load, ask, soonShown };
}

test('the copy on disk asked for at start does not replace a newer list that came in first', async () => {
  const w = windowWithCore();
  const atStart = w.ask(false);
  w.asks[0].answer(list(OLD, 0, true));
  w.clock.now = 600;
  const fresh = w.load(false);
  w.asks[1].answer(list(NEW, 6));
  await fresh;
  w.clock.now = 3200;
  await w.load(false, atStart);
  assert.equal(w.soonShown(), 6);
  assert.equal(w.ctx.S.offline, false);
});

test('a list asked for after the one on screen came in is shown, even when it is older', async () => {
  const w = windowWithCore();
  const first = w.load(false);
  w.asks[0].answer(list(NEW, 6));
  await first;
  w.clock.now = 1000;
  const later = w.load(false);
  w.asks[1].answer(list(OLD, 0));
  await later;
  assert.equal(w.soonShown(), 0);
});

test('Refresh shows its newer list when a quicker look at the copy on disk came in while it was on its way', async () => {
  const w = windowWithCore();
  const first = w.load(false);
  w.asks[0].answer(list(OLD, 0));
  await first;
  w.clock.now = 10000;
  const refresh = w.load(true);
  w.clock.now = 11000;
  const disk = w.load(false);
  w.asks[2].answer(list(OLD, 0));
  await disk;
  w.clock.now = 13000;
  w.asks[1].answer(list(NEW, 6));
  await refresh;
  assert.equal(w.asks[1].force, true);
  assert.equal(w.soonShown(), 6);
});

test('Refresh that finds the same list still takes the Offline mark off', async () => {
  const w = windowWithCore();
  const first = w.load(false);
  w.asks[0].answer(list(NEW, 6, true));
  await first;
  w.clock.now = 10000;
  const refresh = w.load(true);
  w.clock.now = 11000;
  const disk = w.load(false);
  w.asks[2].answer(list(NEW, 6, true));
  await disk;
  w.clock.now = 13000;
  w.asks[1].answer(list(NEW, 6, false));
  await refresh;
  assert.equal(w.ctx.S.offline, false);
});

test('a list that does not say when it was made is shown as before', async () => {
  const w = windowWithCore();
  const early = w.ask(false);
  w.asks[0].answer(list('', 0));
  w.clock.now = 600;
  const fresh = w.load(false);
  w.asks[1].answer(list(NEW, 6));
  await fresh;
  w.clock.now = 3200;
  await w.load(false, early);
  assert.equal(w.soonShown(), 0);
});
