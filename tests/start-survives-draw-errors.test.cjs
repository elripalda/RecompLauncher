// A page that can't be drawn while the launcher starts (Beta 70: Home's layout replaced by this
// PC's home folders, #708/#743) must not stop the start halfway: the window still opens
// (ui_ready), the update check runs, Big Picture still starts, and the error is still reported.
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
function line(head) {
  const start = app.indexOf(head);
  assert.ok(start >= 0, head);
  return app.slice(start, app.indexOf('\n', start) + 1);
}
// start() as app.js has it, as a function to call instead of one that runs as the file loads.
function startSource() {
  const head = '(async function start() {';
  const at = app.indexOf(head);
  assert.ok(at >= 0, head);
  const end = app.indexOf('\n})();', at);
  return 'async function start() {' + app.slice(at + head.length, end) + '\n}';
}

const LAYOUT = { v: 1, items: [{ k: 'row', id: 'trend' }], hide: [] };
const FOLDERS = { forms: ['/home/someone'], names: ['someone'] };
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'await', 'new', 'async']);

// The launcher's start, with everything it calls stubbed except the drawing of Home: `render`
// draws Home the way pageHome does (through homeLayout and homePlan), unless a test replaces it.
function launcher({ home, render, tv = false } = {}) {
  const calls = [];
  const errors = [];
  const said = (name) => (...a) => { calls.push(name); return Promise.resolve(null); };
  const c = {
    S: { home, view: 'home', settings: { setup_done: true, ui: {} }, library: {}, lib: {}, cat: { apps: [] }, os: 'linux' },
    console: { error: (...a) => errors.push(a), log: () => {}, warn: () => {} },
    document: { readyState: 'complete', body: { classList: { toggle() {}, contains: () => false, add() {}, remove() {} } } },
    window: { startTV: () => calls.push('startTV'), firstRun: () => calls.push('firstRun') },
    setTimeout: (f) => { Promise.resolve().then(f); return 0; },
    requestAnimationFrame: (f) => { Promise.resolve().then(f); return 0; },
    addEventListener: () => {},
    invoke: (cmd, args) => { calls.push(cmd === 'ui_note' ? `ui_note:${args.text}` : cmd); return Promise.resolve(cmd === 'get_state' ? {} : null); },
    startsInTV: () => tv,
    systemLang: () => 'en',
    askData: () => calls.push('askData'),
    afterCatalog: said('afterCatalog'),
    catGen: 0,
    sponsBand: () => '', homeBanner: () => '', homeBox: () => '',
  };
  // Whatever else start() calls does nothing and answers at once.
  const body = startSource();
  for (const m of body.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (!KEYWORDS.has(m[1]) && !(m[1] in c) && !(m[1] in globalThis)) c[m[1]] = said(m[1]);
  }
  c.refreshState = async () => {};
  vm.createContext(c);
  vm.runInContext(line('const HOME_ROWS ='), c);
  for (const head of ['function homePlan(', 'function homeLayout(', 'function startDraw(', 'function pageError(']) vm.runInContext(fn(head), c);
  vm.runInContext(body, c);
  c.render = render || (() => { vm.runInContext("homeLayout({ trend: () => 'trend' })", c); calls.push('drawn'); });
  return { c, calls, errors };
}

async function run(l) {
  await vm.runInContext('start()', l.c);
  // ui_ready comes from a frame or a timer just after start() returns.
  for (let i = 0; i < 5; i++) await new Promise((ok) => setImmediate(ok));
}

test('Home falls back to its built-in order when the layout is not a list', () => {
  const c = vm.createContext({});
  vm.runInContext(line('const HOME_ROWS ='), c);
  vm.runInContext(fn('function homePlan('), c);
  const builtIn = JSON.stringify(vm.runInContext('homePlan(null)', c));
  for (const bad of [FOLDERS, {}, { items: 'rows' }, { v: 1, items: null }]) {
    assert.equal(JSON.stringify(vm.runInContext(`homePlan(${JSON.stringify(bad)})`, c)), builtIn, JSON.stringify(bad));
  }
  assert.notEqual(JSON.stringify(vm.runInContext(`homePlan(${JSON.stringify(LAYOUT)})`, c)), '[]');
});

test("with this PC's home folders where Home's layout goes, Home still draws and the window opens", async () => {
  const l = launcher({ home: FOLDERS });
  await run(l);
  assert.ok(l.calls.includes('drawn'), 'Home drew');
  assert.ok(l.calls.includes('ui_ready'), 'the window opened');
  assert.ok(l.calls.includes('afterCatalog'), 'the update check ran');
  assert.deepEqual(l.errors, []);
});

test('a page that throws while the launcher starts: the start still finishes, and the error is reported', async () => {
  const l = launcher({ home: LAYOUT, render: () => { throw new TypeError("undefined is not an object (evaluating 'home.items.filter')"); } });
  await run(l);
  for (const step of ['ui_ready', 'afterCatalog', 'loadNews', 'take_link', 'take_options_asked']) assert.ok(l.calls.includes(step), step);
  assert.ok(l.errors.length >= 1, 'the error went to the console');
  assert.match(String(l.errors[0][1]), /home\.items\.filter/);
  const note = l.calls.find((x) => x.startsWith('ui_note:'));
  assert.ok(note, 'the error went to the trail');
  assert.match(note, /Drawing the page at start failed: TypeError: undefined is not an object/);
});

test('a page that throws at start still leaves Big Picture mode to start when that is how the player plays', async () => {
  const l = launcher({ home: LAYOUT, tv: true, render: () => { throw new Error('boom'); } });
  await run(l);
  assert.ok(l.calls.includes('startTV'), 'Big Picture started');
  assert.ok(l.calls.includes('ui_ready'), 'the window opened');
});
