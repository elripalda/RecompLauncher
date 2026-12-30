const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

function fn(head) {
  const start = app.indexOf(head);
  assert.ok(start >= 0, head);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}

const LAYOUT = { v: 1, items: [{ k: 'row', id: 'trend' }], hide: [] };
const FOLDERS = { forms: ['/home/someone'], names: ['someone'] };

// refreshState as app.js has it, with what it calls stubbed out, and S starting with the website's
// Home layout in place.
function launcher() {
  const S = { home: JSON.parse(JSON.stringify(LAYOUT)), settings: {}, jobs: {}, library: {} };
  const toggle = () => {};
  const c = vm.createContext({
    S, ENDED: {}, setTimeout: () => {}, document: { body: { classList: { toggle } } },
    invoke: async (cmd) => (cmd === 'get_state' ? { os: 'linux', library: {}, settings: {}, home: FOLDERS } : null),
    setClock: () => {}, applyEasySkip: () => {}, updateFailedModal: () => {}, libraryUnsaved: () => {}, loadGameSets: async () => {}, gameSetKey: () => '', expandLib: () => {}, renewSupport: async () => {}, byId: () => null,
  });
  vm.runInContext(fn('function setupJobsRead('), c);
  vm.runInContext(fn('async function refreshState('), c);
  return c;
}

// What the crash window hands ghCrashUrl as this PC's home folders.
function reportHome(c) {
  const at = app.indexOf("if (x.dataset.x === 'ghreport')");
  const expr = app.slice(at).match(/\bhome: (S\.\w+) \}\)/)[1];
  return vm.runInContext(expr, c);
}

test('a state refresh keeps the website\'s Home layout', async () => {
  const c = launcher();
  await vm.runInContext('refreshState()', c);
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('S.home', c))), LAYOUT);
});

test('a crash report gets this PC\'s home folders, whatever Home last loaded', async () => {
  const c = launcher();
  await vm.runInContext('refreshState()', c);
  vm.runInContext(`S.home = ${JSON.stringify(LAYOUT)}`, c);
  assert.deepEqual(JSON.parse(JSON.stringify(reportHome(c))), FOLDERS);
});
