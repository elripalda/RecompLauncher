// The big-screen Big Picture mode on an iPhone or iPad (the one PCs and tablets have, drawn sideways):
// it draws for a phone's graphics chip the way Android's does, Cover Flow fills an iPad's taller
// screen, and a long fact in a game's About box goes onto a second line instead of out of the box.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';
const OS = line('const android =') + line('const ios =') + line('const mobile =');

// tv.js's own stageSize and fit on a screen of w x h points, as the system named.
function fitOn(os, w, h, dpr, edges = { left: 0, right: 0 }) {
  const props = {}, style = { setProperty: (k, v) => { props[k] = v; } };
  const st = { style, classList: { toggle() {} } };
  const c = vm.createContext({
    S: { os, settings: {} },
    TV: { on: true }, CUT: { side: 0 },
    screen: { width: w, height: h }, devicePixelRatio: dpr, iosPoints: () => ({ w, h }),
    iosStage: (sw, sh) => ({ k: Math.min(w / sw, h / sh) }), iosEdges: () => edges,
    innerWidth: w, innerHeight: h,
    root: { clientWidth: w, clientHeight: h, style: { setProperty() {} } },
    zoomed: () => false, stage: () => st,
    setTimeout, clearTimeout,
  });
  c.window = c;
  vm.runInContext(OS + line('const SIZES =') + line('const PHONE =') + line('const PHONE_SIZES =') + line('const smallScreen =') + line('const PAD =') + fn('padSize') + fn('stageSize') + fn('iosPage') + fn('fit'), c);
  c.fit();
  return { fk: Number(props['--fk']), H: c.TV.h, W: c.TV.w, left: props['--cut-left'], right: props['--cut-right'] };
}

test('an iPad draws Cover Flow up to fill its taller screen', () => {
  const pad = fitOn('ios', 1194, 834, 2);
  assert.deepEqual([pad.W, pad.H], [1920, 1341]);
  assert.ok(pad.fk > 1.2 && pad.fk < 1.3, String(pad.fk));
  // The row (738 at full size) and the bar and hints (216) still fit the stage's height.
  assert.ok(738 * pad.fk + 216 < pad.H);
});

test('an iPad held upright and an open Duo draw it bigger than a TV would, so its words can be read', () => {
  assert.equal(fitOn('ios', 834, 1194, 2).W, 1480);
  assert.equal(fitOn('ios', 669, 951, 3).W, 1480);
  assert.equal(fitOn('ios', 951, 669, 3).W, 1617);
});

test('a Duo keeps its camera\'s side clear, and only that one', () => {
  const at = fitOn('ios', 678, 466, 3, { left: 0, right: 84 });
  assert.deepEqual([at.left, at.right], ['0px', '199px']);
});

test('an iPhone held sideways keeps Cover Flow drawn down to fit, as before', () => {
  for (const [w, h] of [[932, 430], [852, 393], [844, 390], [667, 375]]) {
    const phone = fitOn('ios', w, h, 3);
    assert.ok(phone.fk > 0.79 && phone.fk < 0.82, `${w}x${h}: ${phone.fk}`);
  }
});

test('an Android tablet and a 16:10 monitor keep Cover Flow at its own size', () => {
  assert.equal(fitOn('android', 1194, 834, 2).fk, 1);
  assert.equal(fitOn('windows', 1920, 1200, 1).fk, 1);
  assert.equal(fitOn('linux', 2560, 1600, 1).fk, 1);
});

// What a line of tv.js picks on each system: the line is run as written, with S.os set.
function pick(lineStart, os, more) {
  const c = vm.createContext(Object.assign({ S: { os }, TV: { shown: 0.5 } }, more));
  vm.runInContext(OS + line(lineStart), c);
  return c;
}

test('a wide picture is sized for the screen on an iPhone, as on Android', () => {
  const more = { media: (u) => u, sharpOf: (u, css) => `sharp:${u}:${css}`, thumbOf: (u, w) => `thumb:${u}:${w}` };
  const art = (os) => vm.runInContext("wideArt({ hero: 'h.jpg' })", pick('const wideArt =', os, more));
  assert.equal(art('ios'), 'sharp:h.jpg:230');
  assert.equal(art('android'), 'sharp:h.jpg:230');
  assert.equal(art('windows'), 'thumb:h.jpg:960');
});

test('an iPhone keeps as few full-size backdrops ready as an Android phone', () => {
  const kept = (os) => {
    const c = vm.createContext({ S: { os }, Image: function Image() {} });
    vm.runInContext(OS + line('const PRE =') + fn('preload') + "for (let i = 0; i < 100; i++) preload('p' + i); this.n = PRE.size;", c);
    return c.n;
  };
  assert.equal(kept('ios'), 16);
  assert.equal(kept('android'), 16);
  assert.equal(kept('windows'), 60);
});

test('what only Android can answer is still asked of Android alone', () => {
  // The web engine's version (Chrome), Android's own insets and orientation, its Back button and
  // its doubled controller keys.
  assert.match(tv, /const zoomed = \(\) => android\(\) && engine >= 128;/);
  assert.match(tv, /if \(android\(\)\) invoke\('android_orientation'/);
  assert.match(tv, /if \(backHooked \|\| !android\(\) \|\| !app \|\| !app\.onBackButtonPress\) return;/);
  assert.match(tv, /const keyTwin = \(e, b\) => android\(\) && padHere\(\)/);
});

test('a long fact in the About box wraps inside its half of the box', () => {
  const dd = css.match(/^\.tv-igdb dd\{[^}]*\}/m)[0];
  assert.match(dd, /white-space:normal/);
  assert.match(dd, /overflow:visible/);
  assert.match(dd, /text-align:start/);
  // Its cell is as wide as its column, so the fact has a width to wrap at.
  assert.match(css, /^\.tv-panel\.tv-igdb dl div\{[^}]*align-items:stretch/m);
  assert.match(css, /^\.tv-igdb dl\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/m);
  // It comes after the side panel's one-line rule it overrides.
  assert.ok(css.indexOf('.tv-igdb dd{') > css.indexOf('.tv-panel dd{'));
});

test('an iPhone draws lighter only while the big-screen Big Picture is up', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8');
  const body = appJs.match(/^function applyLighter\(\) \{[\s\S]*?^\}/m)[0];
  const lighterOn = (os, tvOn, lighter) => {
    const on = new Set(tvOn ? ['tv-on'] : []);
    const classList = { contains: (k) => on.has(k), toggle: (k, v) => { if (v) on.add(k); else on.delete(k); } };
    const c = vm.createContext({ S: { os, settings: lighter === undefined ? {} : { lighter } }, document: { body: { classList } }, matchMedia: () => ({ matches: false }), window: {} });
    vm.runInContext(body + '\napplyLighter();', c);
    return on.has('lighter');
  };
  assert.equal(lighterOn('ios', false), false, 'the phone layout keeps its full look');
  assert.equal(lighterOn('ios', true), true);
  assert.equal(lighterOn('ios', true, false), false, 'a player who turned Lighter off keeps it off');
  assert.equal(lighterOn('android', false), true);
  assert.equal(lighterOn('windows', true), false);
  const tvJs = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.js'), 'utf8');
  assert.equal((tvJs.match(/if \(ios\(\)\) applyLighter\(\);/g) || []).length, 3, 'asked again as Big Picture opens and each way it closes');
});
