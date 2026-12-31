// A recomp that is one game in several editions: the page goes by the recomp's id, and the core by
// the edition played (games.js gameArgs sends "solo--ps"). What the core says back has to reach the
// page under its own id, or Easy Setup's window never moves and never finishes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');

const SOLO = [
  { id: 'sw', name: 'Game (Switch)', console: 'switch' },
  { id: 'ps', name: 'Game (PS4)', console: 'ps4', edition_of: 'sw', saves: ['{install}/save'] },
];
const PACK = [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }];

// games.js with a one-game release in two editions (the PS4 one played) and a release of two games.
// `heard` runs a listener the way the core calls it.
function page(extra = {}) {
  const heard = {}, calls = [];
  const say = (name) => (...args) => { calls.push([name, ...args]); };
  const c = vm.createContext(Object.assign({
    S: {
      library: { solo: { id: 'solo' }, pack: { id: 'pack' } }, subs: { 'pack--one': { rid: 'pack', game: PACK[0] } },
      gameSets: { solo: { games: SOLO, editions: { sw: 'ps' } }, pack: { games: PACK } },
      setupJobs: {}, saves: {}, savePhase: {}, settings: { ui: {} }, view: 'game', arg: 'solo', tab: 'saves',
    },
    SU: {}, TS: {}, TV: { on: false },
    T: { event: { listen: (name, f) => { heard[name] = f; } } },
    window: {}, document: { querySelector: () => null }, setTimeout: (f) => f(), clearTimeout() {}, t: (s) => s, calls,
  }, extra));
  for (const name of ['noteBuilt', 'buildLeft', 'nextInLine', 'onSetupFinished', 'paintSetupProgress', 'paintBuildRow', 'buildsChanged', 'suPump', 'loadSaveStatus', 'loadSaves', 'loadSavesAll', 'paintSaveBadges', 'refreshSavesTab', 'load', 'tsPump']) c[name] = say(name);
  c.modsFreeAgain = () => {};
  c.QUIET = new Map();
  c.setupOnScreen = () => null;
  vm.runInContext(read('games.js'), c);
  const line = (file, start) => read(file).split(/\r?\n/).find((l) => l.trim().startsWith(start));
  vm.runInContext([line('app.js', 'const setupShownId ='), line('app.js', 'const setupShows ='), line('tv.js', 'window.tvSetupId =')].join('\n'), c);
  c.hear = (file, name) => {
    const src = read(file);
    const from = src.slice(src.indexOf(`T.event.listen('${name}'`));
    const oneLine = from.slice(0, from.indexOf('\n'));
    const end = oneLine.endsWith('});') ? oneLine.length : from.indexOf('\n});') + 4;
    vm.runInContext(from.slice(0, end), c);
    return (payload) => heard[name]({ payload });
  };
  return c;
}
const said = (c, name) => c.calls.filter((x) => x[0] === name).map((x) => x[1]);

test("an edition's id from the core is its recomp's on the page; any other id stays as it is", () => {
  const c = page();
  const asked = vm.runInContext("gameArgs('setup_inputs_run', { id: 'solo' }).id", c);
  assert.equal(asked, 'solo--ps');
  assert.equal(c.idOnPage(asked), 'solo');
  assert.equal(c.idOnPage('solo--sw'), 'solo', 'the edition not played too');
  assert.equal(c.idOnPage('pack--one'), 'pack--one', 'one game of several has a page of its own');
  assert.equal(c.idOnPage('solo--zz'), 'solo--zz', 'no such edition');
  assert.equal(c.idOnPage('solo'), 'solo');
  assert.equal(c.idOnPage(undefined), undefined);
  c.S.library['solo--ps'] = { id: 'solo--ps' };
  assert.equal(c.idOnPage('solo--ps'), 'solo--ps', 'a game installed under that very id');
});

test("Easy Setup's window hears its setup start, move and finish", () => {
  const c = page({ SU: { el: {}, id: 'solo', stage: 'run', q: [] }, updateBuildDue: () => false });
  const setup = c.hear('app.js', 'setup');
  setup({ id: 'solo--ps', step: 'read', pct: .5 });
  assert.equal(c.SU.q.length, 1);
  assert.deepEqual(Object.keys(c.S.setupJobs), ['solo'], 'the game shows as setting up');
  setup({ id: 'solo--ps', step: 'done' });
  assert.equal(c.SU.q.length, 2);
  assert.deepEqual(Object.keys(c.S.setupJobs), []);
  assert.deepEqual(c.calls.find((x) => x[0] === 'onSetupFinished').slice(1), ['solo', true]);
});

test('a build after an update leaves the line when it ends, so the next one starts', () => {
  const c = page({ SU: {}, updateBuildDue: () => false });
  c.S.building = 'solo';
  c.hear('app.js', 'setup')({ id: 'solo--ps', step: 'done' });
  assert.deepEqual(said(c, 'noteBuilt'), ['solo']);
  assert.deepEqual(said(c, 'buildLeft'), ['solo']);
});

test("Big Picture's setup hears it too", () => {
  const c = page({ TV: { on: true }, TS: { id: 'solo', stage: 'run', q: [] } });
  c.hear('tv.js', 'setup')({ id: 'solo--ps', step: 'read' });
  assert.equal(c.TS.q.length, 1);
});

// A setup open on its own screen says itself that it finished or failed. id: as the core names it.
for (const [what, id, open] of [['one game of a pack', 'pack--one', 'pack--one'], ['a whole pack', 'pack', 'pack'], ['an edition', 'solo--ps', 'solo']]) {
  for (const view of ['the desktop', 'Big Picture']) {
    const page2 = () => page({
      SU: view === 'the desktop' ? { el: {}, id: open, stage: 'run', q: [] } : {},
      TV: { on: view === 'Big Picture' }, TS: { id: view === 'Big Picture' ? open : null },
      updateBuildDue: () => false, toasts: [], setupFailShort: String, render() {}, refreshGame() {},
    });
    test(`${what} set up on ${view}: its screen says it finished`, () => {
      const c = page2();
      c.hear('app.js', 'setup')({ id, step: 'done' });
      assert.deepEqual(c.calls.find((x) => x[0] === 'onSetupFinished').slice(1), [open, true]);
    });
    test(`${what} set up on ${view}: its screen says it failed, with no message over it`, () => {
      const c = page2();
      c.toast = (text) => c.toasts.push(text);
      c.hear('app.js', 'setup')({ id, step: 'error', text: 'The drive is full.' });
      assert.deepEqual(c.toasts, []);
    });
  }
}

test('one game of a pack failing behind another game of it is said', () => {
  const c = page({ SU: {}, TV: { on: true }, TS: { id: 'pack--two' }, updateBuildDue: () => false, setupFailShort: String, render() {}, refreshGame() {} });
  const toasts = [];
  c.toast = (text) => toasts.push(text);
  c.hear('app.js', 'setup')({ id: 'pack--one', step: 'error', text: 'The drive is full.' });
  assert.deepEqual(toasts, ['The drive is full.']);
});

test('a setup still running when the page reads the state again stays with its game', () => {
  const c = page();
  vm.runInContext(read('app.js').match(/^function setupJobsRead\([^]*?^}/m)[0], c);
  const jobs = c.setupJobsRead({ 'solo--ps': { step: 'extras' }, 'pack--one': { step: 'read' } });
  assert.deepEqual(Object.keys(jobs), ['solo', 'pack--one']);
});

test("an edition's own saves: their sync and their new copies show on the game's page", () => {
  const c = page({ upProgress: {} });
  c.S.saves.solo = { copies: [] };
  c.hear('account.js', 'save-sync')({ id: 'solo--ps', phase: 'up' });
  assert.equal(c.S.savePhase.solo, 'up');
  c.hear('account.js', 'saves')({ id: 'solo--ps' });
  assert.equal(c.S.saves.solo, undefined, 'read again');
  assert.deepEqual(said(c, 'loadSaves'), ['solo']);
});

test("an edition's achievements are read again when they change", () => {
  const c = page({ A: { games: { solo: {} } }, onTab: () => false, uniq: (a) => [...new Set(a)] });
  vm.runInContext(read('achievements.js').match(/^  function pagesFor\([^]*?^  \}/m)[0], c);
  c.hear('achievements.js', 'ach-changed')({ game: 'solo--ps' });
  assert.deepEqual(said(c, 'load'), ['solo']);
});
