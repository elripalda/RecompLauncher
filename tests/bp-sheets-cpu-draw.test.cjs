// Big Picture's sheets, file browser, screenshots and wait for a key where the web view draws on the
// processor (body.cpu-draw): a layer that slides or fades in over the page paints the whole window
// again on every frame there, so they're simply there, and gone at once. With a graphics card they
// keep their motion.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const KEYFRAMES = /@keyframes [\w-]+\{(?:[^{}]*\{[^{}]*\})*\}/g;
const rules = [...css.replace(KEYFRAMES, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].trim().split(','), body: m[2] }));
const CPU = 'body.cpu-draw ';
// What comes in over the page: the layers themselves and the parts of them that move on their own.
const OVER = ['.tv-sheet', '.tv-sheet-in', '.tb-in', '.tb-menu', '.tv-viewer', '.tv-viewer img', '.tv-capture'];

// Every value tv.css gives one selector for one property, in the file's order.
function declared(sel, prop) {
  const value = new RegExp(`(?:^|;)${prop}:([^;]+)`);
  return rules.filter((r) => r.selectors.includes(sel)).map((r) => (r.body.match(value) || [])[1]).filter(Boolean);
}

test('each layer that comes in over the page has an entrance of its own', () => {
  for (const sel of OVER) assert.ok(declared(sel, 'animation').some((v) => v !== 'none'), sel);
});

test('drawn on the processor, each of them is simply there', () => {
  for (const sel of OVER) assert.deepEqual(declared(CPU + sel, 'animation'), ['none'], sel);
});

test('drawn on the processor, a sheet or a screenshot that closes is gone at once', () => {
  const leaving = rules.flatMap((r) => r.selectors).filter((sel) => sel.endsWith('.out') && OVER.includes(sel.slice(0, -4)));
  assert.deepEqual(leaving, ['.tv-sheet.out', '.tv-viewer.out']);
  for (const sel of leaving) assert.deepEqual(declared(CPU + sel, 'display'), ['none'], sel);
});

test('with a graphics card they keep their motion', () => {
  for (const sel of OVER) assert.ok(!declared(sel, 'animation').includes('none'), sel);
  for (const sel of ['.tv-sheet.out', '.tv-viewer.out']) assert.deepEqual(declared(sel, 'display'), [], sel);
});

// The screenshot viewer as tv.js has it, on a stage of its own, with timers run by hand: `tick(ms)`
// moves the clock on and runs what's due.
function viewer() {
  const vm = require('node:vm');
  const tv = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.js'), 'utf8');
  const tvFn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
  const tvLine = (name) => tv.match(new RegExp(`^  const ${name} = [^\\n]*`, 'm'))[0];
  const kids = [];
  const stage = { append: (el) => { el.parentNode = stage; kids.push(el); } };
  const el = () => {
    const cls = new Set();
    const e = {
      parentNode: null, innerHTML: '',
      set className(v) { cls.clear(); v.split(' ').filter(Boolean).forEach((c) => cls.add(c)); },
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      remove() { const i = kids.indexOf(e); if (i >= 0) kids.splice(i, 1); e.parentNode = null; },
    };
    return e;
  };
  let now = 0, next = 1;
  const timers = new Map();
  const c = vm.createContext({
    TV: { arg: null, shot: null },
    S: { allShots: [{ path: '/a.png', game: 'A', time: 1 }, { path: '/b.png', game: 'B', time: 2 }] },
    root: {},
    stage: () => stage,
    $: (sel) => (sel === '.tv-viewer' ? kids.find((k) => k.classList.contains('tv-viewer')) || null : null),
    document: { createElement: el },
    setTimeout: (cb, ms) => { timers.set(next, { cb, at: now + ms }); return next++; },
    clearTimeout: (id) => timers.delete(id),
    esc: String, fileSrc: String, t: String, tf: String, when: String, glyph: String,
  });
  vm.runInContext([tvLine('shotsOf'), tvFn('shotView'), tvLine('closeShot'), 'globalThis.closeShot = closeShot;'].join('\n'), c);
  return {
    c, kids,
    shown: () => kids.filter((k) => k.classList.contains('tv-viewer') && !k.classList.contains('out')).length,
    tick(ms) {
      now += ms;
      for (const [id, tm] of [...timers]) if (tm.at <= now) { timers.delete(id); tm.cb(); }
    },
  };
}

test('a screenshot closed goes once it has faded', () => {
  const v = viewer();
  v.c.shotView(0);
  v.c.closeShot();
  assert.equal(v.kids.length, 1);
  v.tick(200);
  assert.equal(v.kids.length, 0);
  assert.equal(v.c.TV.shot, null);
});

test('a screenshot opened again as it was closing stays on screen', () => {
  const v = viewer();
  v.c.shotView(0);
  v.c.closeShot();
  v.tick(100);
  v.c.shotView(1);
  v.tick(500);
  assert.equal(v.shown(), 1);
  assert.equal(v.c.TV.shot, 1);
});

test('closed again after that, it goes once, after its own fade', () => {
  const v = viewer();
  v.c.shotView(0);
  v.c.closeShot();
  v.tick(100);
  v.c.shotView(1);
  v.tick(50);
  v.c.closeShot();
  v.tick(150);
  assert.equal(v.kids.length, 1);
  v.tick(50);
  assert.equal(v.kids.length, 0);
});
