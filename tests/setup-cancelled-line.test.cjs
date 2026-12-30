// Cancel Setup while a line of the setup is on its way: the line comes after the page let go of the
// setup, and before the core has answered. The page's own cancelSetup and `setup` listener.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const from = (start) => app.slice(app.indexOf(start), app.indexOf('\n});\n', app.indexOf(start)) + 4);
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// Game g is being set up. line(): a progress line of it. answer(): the core has cancelled it.
function page() {
  const c = vm.createContext({
    S: { setupJobs: { g: { id: 'g', step: 'setup' } }, building: null, view: 'library' }, SU: {}, QUIET: new Map(), setupOnScreen: () => null, quietCancelled() {}, drawn: 0, lists: [], waiting: [], reads: [],
    idOnPage: (id) => id, paintSetupProgress() {}, paintBuildRow() {}, forgetSetup() {}, setTimeout,
  });
  c.render = () => { c.drawn++; };
  c.buildsChanged = () => c.lists.push(Object.keys(c.S.setupJobs).length);
  c.loadSetup = (id) => c.reads.push(id);
  c.nextInLine = () => c.waiting.push(Object.keys(c.S.setupJobs).length);
  c.invoke = () => new Promise((done) => { c.answered = done; });
  c.T = { event: { listen: (name, f) => { c.line = () => f({ payload: { id: 'g', step: 'setup', pct: 0.5 } }); } } };
  vm.runInContext(`${from("T.event.listen('setup',")}\n${fn('buildLeft')}\n${fn('cancelSetup')}`, c);
  c.answer = () => { c.answered(); return new Promise((done) => setTimeout(done, 0)); };
  return c;
}

test('a line on its way doesn\'t bring a cancelled setup back', async () => {
  const c = page();
  c.cancelSetup('g');
  c.line();
  await c.answer();
  assert.deepEqual(Object.keys(c.S.setupJobs), []);
  assert.equal(c.drawn, 2);
});

// The line put it on Downloads and in the sidebar's count, in Big Picture too.
test('the lists of builds are drawn without the cancelled setup', async () => {
  const c = page();
  c.cancelSetup('g');
  c.line();
  await c.answer();
  assert.deepEqual(c.lists, [0, 1, 0]);
});

test('what waited behind a cancelled setup goes on once no setup is left', async () => {
  const c = page();
  c.cancelSetup('g');
  c.line();
  await c.answer();
  assert.deepEqual(c.waiting, [0]);
});

test('with no line on its way the page is drawn once, at once', async () => {
  const c = page();
  c.cancelSetup('g');
  assert.equal(c.drawn, 1);
  await c.answer();
  assert.equal(c.drawn, 1);
});

test('what the game has now is read once the core stopped the setup, not before', async () => {
  const c = page();
  c.cancelSetup('g');
  assert.deepEqual(c.reads, []);
  await c.answer();
  assert.deepEqual(c.reads, ['g']);
});
