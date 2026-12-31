// Big Picture's start scene (the logo, the name, the loading bar): it ends once the game list is in
// and the scene has been seen whole, any button, key or click ends it sooner, and with animations off
// there's none. What ends it presses nothing on the page that comes up behind it.
//
// Runs tv.js's own enter(), boot(), press() and its key and click handlers on a small fake page, with
// a clock the test moves on.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { withKeyboard } = require('./osk-context.cjs');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const tv = read('tv.js');
const fn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const between = (from, to) => { const at = tv.indexOf(from); return tv.slice(at, tv.indexOf(to, at)); };
const code = [
  'const wait = (ms) => new Promise((r) => setTimeout(r, ms));',
  fn('enter'),
  between('  window.enterTV = enter;', '  // ---------- pieces ----------'),
  fn('dialogTook'),
  fn('press'),
  between('  const TEXT_FIELD = ', '\n'),
  between('  // Typing on a PC\'s keyboard in a field', '  root.addEventListener(\'mousemove\''),
  between('  root.addEventListener(\'click\', (e) => {', '  // Touch screens (Android)'),
  between('  // The click a browser sends at the end of a drag', '  // Android\'s Back (the gesture or the button)'),
].join('\n');

const LOGO = 400; // the scene starts this long after Big Picture was asked for (enter)

async function bigPicture({ still = false, list = true, newsAfter = 0 } = {}) {
  let now = 0, timers = [];
  const log = { up: null, gone: null, pressed: 0, moves: 0, redraws: [], went: [] };
  const listeners = [];
  const listen = (type, f, capture) => listeners.push({ type, f, capture: !!capture });
  let scene = null, page = false;
  const main = { dataset: {}, classList: { contains: () => true }, matches: () => false, closest: (sel) => (sel === '[data-f]' ? main : null) };
  const root = {
    classList: { add() {}, remove() {}, contains: () => false }, addEventListener: listen, hidden: true,
    set innerHTML(html) {
      if (scene) scene.isConnected = false;
      const names = new Set();
      scene = html.includes('class="tv-boot"')
        ? { isConnected: true, closest: () => null, classList: { add: (n) => { names.add(n); if (n === 'out') log.gone = now; }, contains: (n) => names.has(n) } }
        : null;
    },
  };
  const c = vm.createContext({
    TV: { on: false, back: [] }, S: { settings: { data_asked: true }, library: {}, news: null, cat: list ? { apps: [] } : null, mods: {} },
    root, window: {}, document: { body: { classList: { add() {}, contains: () => false } }, addEventListener: listen, querySelectorAll: () => [], querySelector: () => null },
    W: {}, performance: { now: () => now }, touch: { dragEnd: -1000 },
    setTimeout: (f, ms = 0) => { timers.push({ f, at: now + ms }); }, clearTimeout: () => {},
    $: (sel) => (sel === '.tv-boot' ? scene : null), $$: () => [], esc: String, t: String, sfx: () => {}, fit: () => {},
    phoneBp: () => null, hookAndroidBack: () => {}, android: () => false, readCut: () => {}, keyTwin: () => false, still: () => still,
    invoke: () => Promise.resolve(), leave: () => {}, saverClose: () => false, focused: () => (page ? main : null), focus: () => {},
    loadNews: () => new Promise((done) => { c.setTimeout(done, newsAfter); }),
    soon: () => { if (!c.TV.booting) log.redraws.push(now); },
    activate: (el) => { if (el) log.pressed++; }, back: () => { log.pressed++; }, move: () => { log.moves++; },
    draw: () => { root.innerHTML = ''; page = true; log.up = now; },
  });
  withKeyboard(c);
  vm.runInContext(code, c);
  c.window.tvGoto = (view, id) => log.went.push([view, id]);
  // Moves the clock on, running each timer at its time.
  const later = async (ms) => {
    const end = now + ms;
    for (;;) {
      await new Promise(setImmediate);
      const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((x) => x !== next);
      now = Math.max(now, next.at);
      next.f();
    }
    now = end;
  };
  const send = (type, more) => {
    let stopped = false;
    const e = { target: scene || main, preventDefault() {}, stopPropagation: () => { stopped = true; }, ...more };
    for (const l of listeners.filter((x) => x.type === type).sort((a, b) => b.capture - a.capture)) if (!stopped) l.f(e);
  };
  const pageUp = async () => { while (log.up === null && now < 20000) await later(10); };
  return { c, log, later, pageUp, enter: () => c.window.enterTV(), button: (b) => c.press(b), key: (key, repeat = false) => send('keydown', { key, repeat }), click: () => send('click') };
}
// Asked for, with the scene on screen for `ms`.
async function started(ms, options) {
  const bp = await bigPicture(options);
  bp.enter();
  await bp.later(LOGO + ms);
  return bp;
}

test('with the game list in, the first page is up in under 2.8 seconds from the first of the logo', async () => {
  const bp = await started(0);
  await bp.pageUp();
  assert.ok(bp.log.up - LOGO < 2800, `${bp.log.up - LOGO} ms`);
});

// When each part of the scene is in, by its animation in tv.css: { selector: milliseconds }.
function partsIn() {
  const css = read('tv.css').replace(/\/\*[^]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => [sel.trim(), body]).filter(([sel]) => sel.startsWith('.tv-boot '));
  const ms = (secs) => Math.round(parseFloat(secs) * 1000);
  const parts = {};
  for (const [sel, body] of rules) {
    const m = body.match(/animation:[\w-]+ ([\d.]+s) (?:cubic-bezier\([^)]*\)|[a-z-]+)(?: ([\d.]+s))?/);
    if (!m || body.includes(' infinite')) continue; // the dots and the glow's light never stop moving
    const own = rules.filter(([s]) => s.startsWith(`${sel}:nth-child(`)).map(([, b]) => ms(b.match(/animation-delay:([\d.]+s)/)[1]));
    parts[sel] = ms(m[1]) + Math.max(ms(m[2] || '0s'), ...own);
  }
  return parts;
}

test('the scene never goes while a part of it is still coming in', async () => {
  const parts = partsIn();
  assert.deepEqual(Object.keys(parts), ['.tv-boot path', '.tv-boot .word', '.tv-boot .load', '.tv-boot .bar i', '.tv-boot .aurora']);
  const bp = await started(0);
  await bp.pageUp();
  for (const [part, at] of Object.entries(parts)) assert.ok(at < bp.log.gone - LOGO, `${part} is in after ${at} ms, the scene goes after ${bp.log.gone - LOGO} ms`);
});

test('with the list still on its way the scene waits for it, up to 3.1 seconds', async () => {
  const late = await started(2600, { list: false });
  assert.equal(late.log.gone, null);
  late.c.S.cat = { apps: [] };
  await late.later(60);
  assert.notEqual(late.log.gone, null, 'gone as the list comes in');
  const never = await started(3200, { list: false });
  assert.equal(never.log.gone - LOGO, 3100);
});

for (const [what, press] of [['a button', (bp) => bp.button('b')], ['a key', (bp) => bp.key('Enter')], ['a click', (bp) => bp.click()]]) {
  test(`${what} ends the scene and does nothing else`, async () => {
    const bp = await started(300);
    press(bp);
    await bp.later(480);
    assert.notEqual(bp.log.up, null);
    assert.equal(bp.log.pressed, 0);
  });

  test(`${what} that comes just too late to end the scene presses nothing on the page`, async () => {
    const bp = await started(0);
    await bp.pageUp();
    await bp.later(300);
    press(bp);
    assert.equal(bp.log.pressed, 0);
    await bp.later(300);
    press(bp);
    assert.equal(bp.log.pressed, 1, 'a moment later it counts');
  });
}

test('a direction still held from ending the scene moves nothing on the page until it is let go', async () => {
  const bp = await started(300);
  bp.button('down');
  await bp.later(400);
  for (let i = 0; i < 40; i++) { bp.button('down'); await bp.later(120); }
  assert.ok(bp.log.up !== null && bp.log.moves === 0, `${bp.log.moves} moves`);
  await bp.later(300);
  bp.button('down');
  assert.equal(bp.log.moves, 1, 'let go and pressed again, it counts');
});

test('a key still held from ending the scene presses nothing on the page', async () => {
  const bp = await started(300);
  bp.key('Enter');
  await bp.later(1000); // the longest Windows waits before a held key repeats
  for (let i = 0; i < 100; i++) { bp.key('Enter', true); await bp.later(33); }
  assert.ok(bp.log.up !== null && bp.log.pressed === 0, `${bp.log.pressed} presses`);
  bp.key('Enter');
  assert.equal(bp.log.pressed, 1, 'pressed again, it counts');
});

test('a key held down from just too late to end the scene presses nothing on the page', async () => {
  const bp = await started(0);
  await bp.pageUp();
  bp.key('Enter');
  await bp.later(500);
  bp.key('Enter', true);
  assert.equal(bp.log.pressed, 0);
});

test('another key tapped meanwhile lets a key still held from ending the scene press nothing', async () => {
  const bp = await started(300);
  bp.key('Enter');
  await bp.later(1500);
  bp.key('Shift');
  bp.key('Enter', true);
  assert.ok(bp.log.up !== null && bp.log.pressed === 0, `${bp.log.pressed} presses`);
});

test('an arrow key held on a page goes on moving when another key is tapped', async () => {
  const bp = await started(0);
  await bp.pageUp();
  await bp.later(1000);
  bp.key('ArrowDown');
  bp.key('Shift');
  bp.key('ArrowDown', true);
  assert.equal(bp.log.moves, 2);
});

// The on-screen keyboard, up on the first page: what reaches it.
function keyboardUp(bp) {
  const got = [];
  bp.c.window.osk = { isOpen: () => true, key: (e) => { got.push(e.key); return true; }, press: (b) => { got.push(b); return true; } };
  return got;
}

test('a key still held from the scene types nothing on the on-screen keyboard', async () => {
  const bp = await started(300);
  bp.key('x');
  await bp.pageUp();
  await bp.later(1000);
  const got = keyboardUp(bp);
  bp.key('x', true);
  assert.deepEqual(got, []);
  bp.key('x');
  bp.key('x', true);
  assert.deepEqual(got, ['x', 'x'], 'let go and pressed again, it types and repeats');
});

test('the on-screen keyboard has a controller\'s presses once the page takes them', async () => {
  const bp = await started(300);
  bp.button('a');
  await bp.pageUp();
  await bp.later(1000);
  const got = keyboardUp(bp);
  bp.button('a');
  assert.deepEqual(got, ['a']);
  assert.equal(bp.log.pressed, 0);
});

test('a page asked for during the scene opens when a button ends it', async () => {
  const bp = await started(300);
  bp.c.TV.pendingGo = ['game', 'one'];
  bp.button('a');
  await bp.later(500);
  assert.deepEqual(bp.log.went, [['game', 'one']]);
});

test('with animations off the first page is there at once', async () => {
  const bp = await bigPicture({ still: true });
  bp.enter();
  await bp.later(LOGO);
  assert.equal(bp.log.up, 160, 'the wait for the full screen, and no scene');
});

test('with animations off a double-click that opens Big Picture presses nothing on its page', async () => {
  const bp = await bigPicture({ still: true });
  bp.enter();
  await bp.later(300);
  assert.notEqual(bp.log.up, null);
  bp.click();
  assert.equal(bp.log.pressed, 0);
});

test('news that comes in after the first page is drawn on it', async () => {
  const bp = await bigPicture({ still: true, newsAfter: 500 });
  bp.enter();
  await bp.later(1000);
  assert.deepEqual(bp.log.redraws, [660]);
});
