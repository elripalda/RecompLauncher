// Locate Installed on the page of one game of a recomp with several: the folder holds the whole
// recomp, so the recomp is what's added, and every one of its games is in the Library with it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), games = read('games.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const invokeLine = app.match(/^const invoke = .*$/m)[0];

const PACK = { id: 'pack', name: 'Pack', games: [{ id: 'one', name: 'Game One' }, { id: 'two', name: 'Game Two' }] };
const SOLO = { id: 'solo', name: 'Solo' };

// `where`: what the player answers to where it plays from ('here' or 'move').
function load(where) {
  const sent = [], toasts = [];
  const ids = new Map([PACK, SOLO].map((a) => [a.id, structuredClone(a)]));
  const answers = { adopt_check: { path: '/games/pack', exe: 'pack.exe', fits: true }, adopt_add: [{ id: 'pack' }] };
  const T = { core: { invoke: async (cmd, args) => { sent.push([cmd, args]); return answers[cmd]; } } };
  const c = vm.createContext({
    T, S: { library: {}, gameSets: {}, settings: { ui: {}, library_dir: '/recomps' } }, ids, byId: (id) => ids.get(id),
    t: (x) => x, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)), esc: (x) => x, listOf: (l) => l.join(', '),
    toast: (x) => toasts.push(x), fail: (e) => { throw e; }, ask: async () => where, pickFile: async () => '/games/pack', modsFreeAgain: () => {},
    refreshState: async () => {}, checkUpdates: async () => {}, render: () => {}, document: { body: { classList: { contains: () => false } } },
  });
  c.window = c;
  vm.runInContext(`${games}\n${invokeLine}\n${fn(app, 'moveGame')}\n${fn(app, 'haveIt')}\naddGameApps(ids);`, c);
  const args = (cmd) => sent.filter(([x]) => x === cmd).map(([, a]) => a);
  return { haveIt: c.haveIt, args, toasts };
}

test('the recomp is added, not a game the catalog doesn\'t know', async () => {
  const c = load('here');
  await c.haveIt('pack--one');
  assert.equal(c.args('adopt_check')[0].id, 'pack');
  assert.equal(c.args('adopt_add')[0].items[0].id, 'pack');
  assert.deepEqual(c.toasts, ['Pack is in your Library. Press Play.']);
});

test('moved into the Recomp Library, the recomp is what moves', async () => {
  const c = load('move');
  await c.haveIt('pack--two');
  assert.equal(c.args('adopt_add')[0].items[0].id, 'pack');
  assert.equal(c.args('move_game')[0].id, 'pack');
});

test('a recomp that is one game is added as before', async () => {
  const c = load('here');
  await c.haveIt('solo');
  assert.equal(c.args('adopt_add')[0].items[0].id, 'solo');
});
