// How the phone layout is sized on an iPhone or iPad (phone.js fit). Android zooms the layout itself;
// iOS scales the whole page instead (one locked scale in the viewport, droid.js), so the layout is
// never zoomed there, nothing can zoom the page, and what iOS gives in points (the safe area, its tab
// bar's height) is turned into the page's pixels in one place. The real functions run in a sandbox
// against a stand-in for the web engine: it lays the page out screen / scale wide, in whole pixels.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const fn = (n) => phone.match(new RegExp(`^ {2}function ${n}\\(.*\\) \\{[^]*?^ {2}\\}`, 'm'))[0];
const line = (n) => phone.match(new RegExp(`^ {2}(?:const|let) ${n} = .*$`, 'm'))[0];
const SRC = [...['SIZES', 'edges', 'PAGE', 'pt', 'safeBox', 'FRAME_ICON', 'iosBar', 'frameCall', 'BAR_PT', 'barRoom', 'RAIL_FROM', 'railFits', 'foldFits'].map(line),
  ...['paneCount', 'layout', 'screenSize', 'points', 'iosZoom', 'fit', 'iosInsets', 'barIs', 'barAsk', 'barDrop', 'accentHex', 'frameTabs', 'frameSync'].map(fn)].join('\n');
const STAGE = phone.match(/^ {2}if \(IOS\) window\.iosStage = [^]*?^ {2}\};/m)[0];

// A device: its window and screen in points, its safe area, and how its web engine rounds the page's
// width (WebKit to the nearest pixel, Chromium down).
function device({ w, h, screen = [Math.min(w, h), Math.max(w, h)], safe = {}, round = Math.round, ios = true, size = 'm', bp = null, name = Math.min(w, h) < 600 ? 'iPhone' : 'iPad' }) {
  const dev = { w, h, k: 1, writes: 0, safe: Object.assign({ top: 0, right: 0, bottom: 0, left: 0 }, safe), vars: {}, cls: new Set(), calls: [], answer: null, size };
  const style = { setProperty: (k, v) => { dev.vars[k] = v; } };
  const c = vm.createContext({
    IOS: ios, DEVICE: ios ? name : '', bp, innerWidth: w, innerHeight: h,
    P: { on: true, tab: 'home', panes: 1, short: false, flex: false, booted: true, stack: [], subs: [], sheet: false, search: false },
    pref: { size: () => dev.size, bpSize: () => dev.size, tabs: () => ['home', 'catalog', 'library'] },
    TABS: { home: 'Home', catalog: 'Catalog', library: 'Library' }, TAB_SHORT: {}, t: (x) => x,
    root: { style, classList: { toggle: (n, on) => (on ? dev.cls.add(n) : dev.cls.delete(n)) } },
    el: { boot: { hidden: true, classList: { contains: () => false } } },
    screen: { width: screen[0], height: screen[1] },
    document: { querySelector: () => null, documentElement: { get clientWidth() { return round(dev.w / dev.k); }, get clientHeight() { return round(dev.h / dev.k); } }, body: { style, classList: { contains: () => false } } },
    // env(safe-area-inset-*) reads in points whatever the page's scale.
    safeWatch: () => ({}), getComputedStyle: () => ({ paddingTop: dev.safe.top + 'px', paddingRight: dev.safe.right + 'px', paddingBottom: dev.safe.bottom + 'px', paddingLeft: dev.safe.left + 'px' }),
    invoke: (cmd, a) => { dev.calls.push(a.cmd + (a.cmd === 'show' ? ':' + a.args.visible : '')); return { catch: () => ({ then: (f) => { if (dev.answer) f(dev.answer); } }) }; },
    setPager() {}, drawNav() {}, relayout() {},
  });
  c.window = c;
  c.iosScale = (k) => { dev.k = k; dev.writes++; };
  vm.runInContext(SRC, c);
  vm.runInContext(STAGE, c);
  if (!ios) vm.runInContext(`edges = Object.assign(edges, ${JSON.stringify(dev.safe)})`, c);
  dev.run = (code) => vm.runInContext(code, c);
  dev.fit = () => { c.innerWidth = dev.w; c.innerHeight = dev.h; dev.run('fit()'); return dev; };
  dev.page = () => JSON.parse(dev.run('JSON.stringify({ k: PAGE.k, w: PAGE.w, h: PAGE.h, cw: document.documentElement.clientWidth, z: P.z, panes: P.panes, land: P.land })'));
  dev.resize = (nw, nh, nsafe) => { dev.w = nw; dev.h = nh; if (nsafe) dev.safe = Object.assign({ top: 0, right: 0, bottom: 0, left: 0 }, nsafe); return dev.fit(); };
  return dev.fit();
}
const ROUNDS = [['to the nearest pixel', Math.round], ['down', Math.floor]];
const UPRIGHT = { top: 59, bottom: 34 }, SIDEWAYS = { left: 59, right: 59, bottom: 21 };

test('An iPhone 15: the layout is not zoomed, iOS draws the 433 px design across the 393 point screen', () => {
  const d = device({ w: 393, h: 852, safe: UPRIGHT });
  assert.deepEqual(d.page(), { k: 0.90762, w: 393, h: 852, cw: 433, z: 1, panes: 1, land: false });
  assert.equal(d.vars['--z'], '1.0000');
  assert.equal(d.writes, 1);
});

test('The safe area comes in iOS points and is laid out in the page\'s pixels', () => {
  const d = device({ w: 393, h: 852, safe: UPRIGHT });
  assert.equal(d.vars['--pt'], '65.01px');
  assert.equal(d.vars['--sb'], '37.46px');
  const side = device({ w: 852, h: 393, safe: SIDEWAYS });
  assert.deepEqual([side.vars['--pt'], side.vars['--pnl'], side.vars['--pnr'], side.vars['--sb']], ['0.00px', '65.02px', '65.02px', '23.14px']);
});

test('What iOS says of the safe area by itself is not undone by an older answer that comes after it', () => {
  const d = device({ w: 820, h: 1180, safe: { bottom: 20 } });
  d.run(`${line('SIDES')}\n${fn('iosSafe')}\n${fn('safeAsk')}\nlet late; invoke = () => ({ catch: () => ({ then: (f) => { late = f; } }) }); safeAsk()`);
  const top = () => Math.round(parseFloat(d.vars['--pt']) * d.page().k);
  d.run('iosSafe({ top: 32, right: 0, bottom: 20, left: 0 })');
  d.run('late({ top: 0, right: 0, bottom: 20, left: 0 })');
  assert.equal(top(), 32);
  d.run('safeAsk(); late({ top: 24, right: 0, bottom: 20, left: 0 })');
  assert.equal(top(), 24);
});

test('Android still zooms the layout and leaves the page\'s scale alone', () => {
  const d = device({ w: 393, h: 852, ios: false, safe: { top: 30, bottom: 16 } });
  assert.equal(d.vars['--z'], '0.9076');
  assert.equal(d.page().z, 393 / 433);
  assert.equal(d.writes, 0);
  assert.deepEqual([d.vars['--pt'], d.vars['--sb'], d.vars['--bar']], ['33.05px', '17.63px', undefined]);
  assert.equal(d.vars['--ph-toast'], String(Math.round(16 + 104 * 393 / 433)));
});

test('Every iPhone and iPad, at 90%, 100% and 110%: the page is whole pixels wide and fills the screen, however the web engine rounds', () => {
  const sizes = [[375, 667], [375, 812], [390, 844], [393, 852], [402, 874], [420, 912], [430, 932], [440, 956], [852, 393], [956, 440], [744, 1133], [1133, 744], [820, 1180], [1180, 820], [1024, 1366], [1366, 1024], [600, 840], [840, 600]];
  for (const [w, h] of sizes) for (const size of ['s', 'm', 'l']) for (const [how, round] of ROUNDS) {
    const d = device({ w, h, size, round }), p = d.page();
    assert.ok(Math.abs(p.cw * p.k - w) < 0.01, `${w}x${h} at ${size}, rounding ${how}: ${p.cw} px at ${p.k} is ${p.cw * p.k} points`);
    // One scale, set once (none where the page is already the screen's size): sized again, nothing changes.
    const writes = d.writes;
    assert.ok(writes <= 1, `${w}x${h} at ${size}: ${writes} scales`);
    assert.equal(d.fit().writes, writes, `${w}x${h} at ${size}: sized again`);
  }
});

test('A screen as wide as the page it gets is drawn as it is, at 1', () => {
  for (const [w, h] of [[440, 956], [620, 1366], [507, 1366]]) {
    const d = device({ w, h, screen: [1024, 1366] });
    assert.deepEqual([d.page().k, d.page().cw, d.writes], [1, w, 0], `${w}x${h}`);
  }
});

test('The design keeps its width on a phone and has more room on an iPad', () => {
  const wide = (w, h, size = 'm') => device({ w, h, size }).page().cw;
  assert.deepEqual([wide(375, 667), wide(393, 852), wide(430, 932), wide(440, 956)], [433, 433, 433, 440]);
  assert.deepEqual([wide(393, 852, 's'), wide(393, 852, 'l')], [481, 394]);
  // One page over the whole screen, at most a quarter bigger than life.
  assert.deepEqual([device({ w: 820, h: 1180 }).page().panes, wide(744, 1133), wide(820, 1180), wide(1366, 1024)], [1, 620, 656, 1093]);
});

test('An Android tablet keeps its two pages, each as wide as a phone', () => {
  const p = device({ w: 820, h: 1180, ios: false }).page();
  assert.deepEqual([p.panes, p.z], [2, 410 / 433]);
});

test('Turning the phone settles in one step, on the same numbers a fresh start gives', () => {
  for (const [how, round] of ROUNDS) {
    const fresh = { up: device({ w: 393, h: 852, safe: UPRIGHT, round }), side: device({ w: 852, h: 393, safe: SIDEWAYS, round }) };
    const d = device({ w: 393, h: 852, safe: UPRIGHT, round });
    for (let i = 0; i < 3; i++) {
      for (const [w, h, safe, want] of [[852, 393, SIDEWAYS, fresh.side], [393, 852, UPRIGHT, fresh.up]]) {
        const before = d.writes;
        d.resize(w, h, safe);
        assert.equal(d.writes, before + 1, `rounding ${how}: one new scale`);
        // The new scale changes the page's size, which comes back as another resize: nothing moves.
        d.fit();
        d.fit();
        assert.equal(d.writes, before + 1, `rounding ${how}: no second scale`);
        assert.deepEqual(d.page(), want.page());
        assert.deepEqual(d.vars, want.vars);
      }
    }
  }
});

test('An iPad window that changes width settles in one step, within a point of its real size', () => {
  for (const [how, round] of ROUNDS) {
    const d = device({ w: 1024, h: 1366, safe: { top: 24, bottom: 20 }, round });
    for (const [w, h] of [[694, 1366], [507, 1366], [320, 1366], [1024, 1366], [1366, 1024], [981, 1024], [678, 1024], [375, 1024], [1366, 1024]]) {
      const before = d.writes;
      d.resize(w, h);
      const wrote = d.writes - before;
      d.fit();
      d.fit();
      const p = d.page();
      assert.ok(wrote <= 1 && d.writes === before + wrote, `${w}x${h}, rounding ${how}: at most one new scale`);
      assert.ok(Math.abs(p.w - w) <= 1 && Math.abs(p.h - h) <= 2, `${w}x${h}, rounding ${how}: measured ${p.w}x${p.h}`);
      assert.ok(Math.abs(p.cw * p.k - w) < p.k, `${w}x${h}, rounding ${how}: the page ends within a pixel of the window's edge`);
    }
    assert.deepEqual(d.page(), device({ w: 1366, h: 1024, safe: { top: 24, bottom: 20 }, round }).page());
  }
});

test('The tab bar\'s room: 49 points above the Home indicator until iOS says, then what iOS says', () => {
  const d = device({ w: 393, h: 852, safe: UPRIGHT });
  // 49 / 0.90762 + 37.46
  assert.equal(d.vars['--bar'], '91.45px');
  d.run('barIs({ height: 90 })');
  assert.equal(d.vars['--bar'], '99.16px');
  // Short messages sit just above it.
  assert.equal(d.vars['--ph-toast'], '111');
  // A hidden bar answers 0, and a build without the bar answers nothing: the room stays.
  for (const none of ['{ height: 0 }', 'null', '{}']) d.run(`barIs(${none})`);
  assert.equal(d.vars['--bar'], '99.16px');
});

test('An iPad has no tab bar to make room for, only the Home indicator', () => {
  const pad = device({ w: 1366, h: 1024, safe: { top: 24, bottom: 20 } });
  assert.equal(pad.vars['--bar'], '16.00px');
});

test('Big Picture on an iPhone keeps clear of the clock, the camera and the Home bar; on Android it runs to the edges', () => {
  const ios = device({ w: 393, h: 852, safe: UPRIGHT, bp: {} });
  assert.deepEqual([ios.vars['--pt'], ios.vars['--sb']], ['65.01px', '37.46px']);
  const droid = device({ w: 393, h: 852, ios: false, safe: { top: 30, bottom: 16 }, bp: {} });
  assert.deepEqual([droid.vars['--pt'], droid.vars['--sb']], ['0.00px', '0.00px']);
});

test('The tab bar is up on a tab\'s page only: not under the start-up screen, a game, a settings page, search, a sheet or Big Picture', () => {
  const shown = (set) => { const d = device({ w: 393, h: 852 }); d.run(`${set}; barAsk()`); return d.calls.pop(); };
  assert.equal(shown(''), 'show:true');
  for (const set of ['P.booted = false', 'el.boot.hidden = false', 'P.stack = ["dusklight"]', 'P.subs = [{ t: "set" }]', 'P.search = true', 'P.sheet = true', 'bp = {}']) assert.equal(shown(set), 'show:false', set);
  // The start-up screen fading away.
  assert.equal(shown('el.boot = { hidden: false, classList: { contains: () => true } }'), 'show:true');
  // An iPad's menu stands down the side instead, over every page: no bar there.
  const pad = device({ w: 1024, h: 1366 });
  pad.run('barAsk()');
  assert.equal(pad.calls.pop(), 'show:false');
});

test('The bar is told whether it is wanted right after it gets its tabs, and only when that changes', () => {
  const d = device({ w: 393, h: 852 });
  d.run('P.booted = false; frameTabs()');
  assert.deepEqual(d.calls, ['tabs', 'show:false']);
  d.run('frameTabs(); frameSync(); frameSync()');
  assert.deepEqual(d.calls, ['tabs', 'show:false']);
  d.run('P.booted = true; frameSync(); frameSync()');
  assert.deepEqual(d.calls, ['tabs', 'show:false', 'show:true']);
});

test('Leaving for the big-screen Big Picture takes the bar away, and coming back sets it up again', () => {
  const d = device({ w: 393, h: 852 });
  d.run('frameTabs()');
  d.calls.length = 0;
  d.run('P.on = false; barDrop()');
  assert.deepEqual(d.calls, ['show:false']);
  d.run('P.on = true; frameTabs()');
  assert.deepEqual(d.calls, ['show:false', 'tabs', 'show:true']);
});

test('Nothing here runs on Android: no call to iOS\'s bar', () => {
  const d = device({ w: 393, h: 852, ios: false });
  d.run('frameTabs(); frameSync(); barAsk()');
  assert.deepEqual(d.calls, []);
});

// phone.css: what's only for iOS says so in every rule, so Android's layout can't pick any of it up.
test('Every rule in the iPhone part of the styles applies on iOS only', () => {
  const css = fs.readFileSync(path.join(__dirname, '../ui/phone.css'), 'utf8');
  const part = css.slice(css.indexOf('/* ---------- iPhone ---------- */')).replace(/\/\*[^]*?\*\//g, '');
  const rules = [...part.matchAll(/([^{}]+)\{[^}]*\}/g)].map((m) => m[1].trim());
  assert.ok(rules.length > 10);
  for (const sel of rules) for (const one of sel.split(',')) assert.match(one.trim(), /^html\.ios[ ,.#:]|^html\.ios$/, sel);
});

test('On iOS the page itself can\'t be zoomed, dragged or selected, and text to type still can be', () => {
  const css = fs.readFileSync(path.join(__dirname, '../ui/phone.css'), 'utf8');
  assert.match(css, /html\.ios\{[^}]*-webkit-text-size-adjust:100%[^}]*touch-action:manipulation[^}]*-webkit-tap-highlight-color:transparent/);
  assert.match(css, /html\.ios,html\.ios body\{overscroll-behavior:none\}/);
  assert.match(css, /html\.ios body\{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none\}/);
  assert.match(css, /html\.ios input,html\.ios textarea,html\.ios \[contenteditable\]\{-webkit-user-select:text;user-select:text/);
});

test('The big-screen Big Picture makes the page as big as its stage, and the phone layout takes its own size back', () => {
  const d = device({ w: 932, h: 430, safe: SIDEWAYS }), own = d.page().k;
  const first = d.run('JSON.stringify(window.iosStage(1600, 900))'), again = d.run('JSON.stringify(window.iosStage(1600, 900))');
  const k = d.page().k;
  assert.deepEqual([JSON.parse(first), JSON.parse(again)], [{ k, moved: true }, { k, moved: false }]);
  assert.equal(d.page().cw, 1951);
  assert.ok(Math.abs(430 / k - 900) < 1, 'as tall as the stage');
  assert.equal(d.vars['--ipt'], (1 / k).toFixed(5));
  assert.equal(d.fit().page().k, own);
});

test('An iPad\'s stage is as wide as its page', () => {
  const d = device({ w: 1180, h: 820 });
  d.run('window.iosStage(2133, 1200)');
  assert.equal(d.page().cw, 2133);
});
