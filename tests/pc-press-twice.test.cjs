// On a PC one controller press can come twice too: the launcher reads the controller, and Steam Input
// (or another program that maps a controller) sends the same press as a key. Big Picture and the
// quick menu count it once, whichever comes first. A real keyboard works as it always has.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const tv = read('tv.js');
const between = (from, to) => tv.slice(tv.indexOf(from), tv.indexOf(to, tv.indexOf(from)) + to.length);
const el = (over) => Object.assign({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => true }, focus() {}, addEventListener() {} }, over);

// What both pages need: a clock the test moves, and the keys and presses it sends.
function world(over) {
  let now = 5000;
  const keys = [];
  const c = vm.createContext({
    performance: { now: () => now }, window: {}, S: { os: 'windows', settings: {} }, ...over,
    document: { addEventListener: (type, f) => { if (type === 'keydown') keys.push(f); }, ...over.document },
  });
  c.wait = (ms) => { now += ms; };
  c.key = (key, repeat = false) => {
    let stopped = false;
    const e = { key, repeat, timeStamp: now, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { stopped = true; } };
    for (const f of keys) if (!stopped) f(e);
  };
  return c;
}

function bigPicture() {
  const got = [];
  const c = world({
    TV: { on: true, sheet: null }, SAVER: { el: null }, root: el(), android: () => false, phoneBp: () => null, $: () => null,
    press: (b) => got.push(b), draw() {},
  });
  c.saverClose = () => { const up = !!c.SAVER.el; c.SAVER.el = null; return up; };
  vm.runInContext([
    read('pad-twins.js'),
    between('  // The controller button each key stands in for.', '  }, true);'),
    between('  let lastPad = ', ';'),
    between('  let padAt = 0;', '  window.padKeyTwin = keyTwin;'),
    tv.match(/^  function pad\([^]*?^  }/m)[0],
    between("  document.addEventListener('keydown', (e) => {\n    if (!TV.on) return;", '  }, true);'),
  ].join('\n'), c);
  c.got = got;
  return c;
}

function quickMenu() {
  const sent = [];
  const items = ['resume', 'screenshot', 'library', 'close'].map((a) => el({ dataset: { a } }));
  let heard = null;
  const c = world({
    window: { __TAURI__: {
      core: { invoke: async (cmd, args) => { if (cmd === 'overlay_action') sent.push(args.action); return null; } },
      event: { listen: (name, f) => { if (name === 'pad') heard = f; } },
    } },
    document: { getElementById: () => el(), querySelectorAll: () => items },
    addEventListener() {}, innerHeight: 1080, setClock() {}, systemLang: () => 'en', curLang: () => 'en', loadLang: async () => {}, tDom() {}, tf: (s) => s,
  });
  vm.runInContext(`${read('pad-twins.js')}\n${read('overlay.js')}\nthis.where = () => at;`, c);
  c.pad = (b) => heard({ payload: { b, kind: 'xbox' } });
  c.sent = sent;
  return c;
}

test('Big Picture: a press that also comes as a key counts once', () => {
  const c = bigPicture();
  c.pad('right');
  c.wait(20);
  c.key('ArrowRight');
  assert.deepEqual(c.got, ['right']);
});

test('Big Picture: once too when the key comes first', () => {
  const c = bigPicture();
  c.key('Enter');
  c.wait(20);
  c.pad('a');
  assert.deepEqual(c.got, ['a']);
});

test('Big Picture: the next press counts again', () => {
  const c = bigPicture();
  for (let i = 0; i < 3; i++) {
    c.pad('b');
    c.wait(10);
    c.key('Escape');
    c.wait(200);
  }
  assert.deepEqual(c.got, ['b', 'b', 'b']);
});

test('Big Picture: a direction held on the controller repeats at the controller\'s pace, not the key\'s', () => {
  const c = bigPicture();
  c.pad('down');
  c.wait(10);
  c.key('ArrowDown');
  c.wait(400);
  c.pad('down');
  for (let i = 0; i < 3; i++) { c.wait(30); c.key('ArrowDown', true); }
  assert.deepEqual(c.got, ['down', 'down']);
});

test('Big Picture: a keyboard counts every key, held or not', () => {
  const c = bigPicture();
  c.key('ArrowRight');
  c.wait(40);
  c.key('ArrowRight');
  for (let i = 0; i < 3; i++) { c.wait(30); c.key('ArrowRight', true); }
  assert.equal(c.got.length, 5);
});

test('Big Picture: a keyboard counts every key after the controller was used too', () => {
  const c = bigPicture();
  c.pad('right');
  c.key('ArrowRight');
  c.wait(1000);
  c.key('ArrowRight');
  c.wait(500);
  c.key('ArrowRight', true);
  assert.deepEqual(c.got, ['right', 'right', 'right']);
});

test('Big Picture: another button right after isn\'t the same press', () => {
  const c = bigPicture();
  c.pad('right');
  c.wait(20);
  c.key('ArrowDown');
  assert.deepEqual(c.got, ['right', 'down']);
});

test('Big Picture: letters typed into the search still all count', () => {
  const c = bigPicture();
  const typed = [];
  c.TV.sheet = { kb: { type: (k) => typed.push(k), del: () => typed.push('del') } };
  c.pad('x');
  typed.length = 0;
  c.key('x');
  c.key('x');
  c.key('Backspace');
  assert.deepEqual(typed, ['x', 'x', 'del']);
});

test('Big Picture: a press that wakes the screensaver does nothing else, even when the key wakes it first', () => {
  const c = bigPicture();
  c.SAVER.el = {};
  c.key('Enter');
  c.wait(20);
  c.pad('a');
  assert.equal(c.SAVER.el, null);
  assert.deepEqual(c.got, []);
});

test('The quick menu: a press that also comes as a key moves one place', () => {
  const c = quickMenu();
  c.pad('down');
  c.wait(20);
  c.key('ArrowDown');
  assert.equal(c.where(), 1);
  c.wait(200);
  c.key('ArrowDown');
  c.wait(20);
  c.pad('down');
  assert.equal(c.where(), 2);
});

test('The quick menu: A picks once', () => {
  const c = quickMenu();
  c.pad('a');
  c.wait(20);
  c.key('Enter');
  assert.deepEqual(c.sent, ['resume']);
});

test('The quick menu: a keyboard counts every key, held or not', () => {
  const c = quickMenu();
  c.key('ArrowDown');
  c.wait(30);
  c.key('ArrowDown', true);
  c.wait(30);
  c.key('ArrowDown', true);
  assert.equal(c.where(), 3);
});

test('Both pages load the check before what uses it', () => {
  for (const [page, script] of [['index.html', 'tv.js'], ['overlay.html', 'overlay.js']]) {
    const html = read(page);
    const at = html.indexOf('src="pad-twins.js"');
    assert.ok(at > 0 && at < html.indexOf(`src="${script}"`), page);
  }
});
