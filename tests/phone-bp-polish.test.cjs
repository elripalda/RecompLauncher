// The phone's own Big Picture, tidied for an iPhone: what it draws again and when, what it says where
// the launcher can't see a game being played, and what keeps clear of the screen's edges.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js'), css = read('ui/phone.css');
const fn = (name) => phone.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => phone.split('\n').find((l) => l.trimStart().startsWith(start));
const tf = (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => values[k]);

// ---------- Cover Flow ----------
// phone.js's own flowPaint over a row of `n` covers; every cover it places is counted.
function flow(n) {
  const placed = [];
  const kids = Array.from({ length: n }, (_, i) => ({ setAttribute: (k, v) => placed.push([i, v]) }));
  const c = vm.createContext({ el: { bpin: {} }, $: () => ({ children: kids }), flowPose: (d) => `d=${d}` });
  const start = phone.indexOf('  const PF = {'), end = phone.indexOf('  function flowStop()');
  vm.runInContext(phone.slice(start, end) + '\nthis.PF = PF; this.flowPaint = flowPaint; this.REACH = FLOW_REACH;', c);
  return { c, placed };
}

test('a step of Cover Flow places only the covers in sight, not the whole Library', () => {
  const { c, placed } = flow(200);
  Object.assign(c.PF, { pos: 100, drawn: 100 });
  c.PF.pos = 100.4;
  assert.equal(c.flowPaint(), true);
  const touched = placed.map(([i]) => i);
  assert.equal(Math.min(...touched), 100 - c.REACH);
  assert.equal(Math.max(...touched), 101 + c.REACH);
  assert.deepEqual(placed.find(([i]) => i === 101), [101, `d=${101 - 100.4}`]);
  assert.equal(c.PF.drawn, 100.4);
});

test('every cover that could be in sight is hidden past the reach, in each layout', () => {
  const start = phone.indexOf('  const FLOW_LAY = {'), end = phone.indexOf('  // The row moves under a frame-by-frame step');
  for (const lay of ['', 'flat', 'arc']) {
    const c = vm.createContext({ ui: () => ({ tv_flow: lay }), N_: (s) => s });
    vm.runInContext(phone.slice(start, end) + ';this.flowPose = flowPose;', c);
    assert.match(c.flowPose(flow(1).c.REACH), /visibility:hidden/, lay || 'open');
    assert.match(c.flowPose(-flow(1).c.REACH), /visibility:hidden/, lay || 'open');
  }
});

test('a jump (Reduce Motion) places the covers it left and the ones it came to', () => {
  const { c, placed } = flow(200);
  Object.assign(c.PF, { pos: 150, drawn: 10 });
  c.flowPaint();
  const touched = new Set(placed.map(([i]) => i));
  for (const i of [3, 10, 17, 143, 150, 157]) assert.ok(touched.has(i), String(i));
  assert.ok(!touched.has(190));
});

test('a short Library is placed whole, and a row that has gone stops the step', () => {
  const { c, placed } = flow(3);
  c.flowPaint();
  assert.deepEqual(placed.map(([i]) => i), [0, 1, 2]);
  const gone = vm.createContext({ el: { bpin: null }, $: () => null, flowPose: () => '' });
  const start = phone.indexOf('  const PF = {'), end = phone.indexOf('  function flowStop()');
  vm.runInContext(phone.slice(start, end) + '\nthis.flowPaint = flowPaint;', gone);
  assert.equal(gone.flowPaint(), false);
});

// ---------- drawing ----------
// phone.js's own bpDraw on Home; `seen.dim` is what the art's dimming was set to on each draw.
function draw(bp) {
  const seen = { dim: [], art: [] };
  const classes = { toggle: (k, on) => { if (k === 'dim') seen.dim.push(on); } };
  const c = vm.createContext({
    bp, el: { bpin: {}, bp: { classList: classes } }, root: { classList: { toggle: () => {} } },
    wantCounts: () => {}, bpTabKey: () => 'home', flowOn: () => false, bpView: () => '', bpHTML: () => '',
    // Home picks its game in focus as it's drawn (bpHome).
    paint: () => { if (!bp.focus) bp.focus = 'first'; },
    appOf: (id) => (id ? { id } : null), bpBg: (a) => seen.art.push(a && a.id), bpThumb: () => {}, bpLight: () => {},
  });
  vm.runInContext(fn('bpDraw'), c);
  return { c, seen };
}

test('Home\'s art shows from the first draw, and a later draw leaves it as it is', () => {
  // As Big Picture opens: nothing in focus yet, nothing scrolled (no `low` at all).
  const { c, seen } = draw({ tab: 0, focus: '', game: '', menu: '', busy: '' });
  c.bpDraw();
  c.bpDraw();
  assert.deepEqual(seen.dim, [false, false]);
  assert.deepEqual(seen.art, ['first', 'first']);
});

test('the art dims under a game\'s menu and once the page is scrolled down', () => {
  const menu = draw({ tab: 0, focus: 'a', game: '', menu: 'a', busy: '' });
  menu.c.bpDraw();
  assert.deepEqual(menu.seen.dim, [true]);
  const low = draw({ tab: 0, focus: 'a', game: '', menu: '', busy: '', low: true });
  low.c.bpDraw();
  assert.deepEqual(low.seen.dim, [true]);
});

// A stand-in for Home's hero: the shelf's covers and the game above them.
function home(ids, focus) {
  const cover = (id) => { const b = { dataset: { id }, on: id === focus }; b.classList = { toggle: (k, v) => { if (k === 'f') b.on = v; } }; return b; };
  return { covers: ids.map(cover), info: { outerHTML: 'old' } };
}

test('moving along Home\'s shelf changes the game above it, not the whole page', () => {
  const hero = home(['a', 'b', 'c'], 'a');
  const seen = { draws: 0, art: [], lit: 0 };
  const bp = { focus: 'a' };
  const c = vm.createContext({
    bp, el: { bpin: {} },
    $: (sel) => (sel === '.ph-bphero' ? hero : sel === '.ph-bpshelf' ? { children: hero.covers } : hero.info),
    appOf: (id) => (['a', 'b', 'c'].includes(id) ? { id } : null), bpInfo: (a) => `info:${a.id}`,
    bpBg: (a) => seen.art.push(a.id), bpLight: () => { seen.lit++; }, bpDraw: () => { seen.draws++; }, IOS: false, still: () => false,
  });
  vm.runInContext(`${fn('bpHomeTo')}\n${fn('shelfTo')}`, c);
  c.bpHomeTo('b');
  assert.equal(bp.focus, 'b');
  assert.deepEqual(hero.covers.map((b) => b.on), [false, true, false]);
  assert.equal(hero.info.outerHTML, 'info:b');
  assert.deepEqual([seen.draws, seen.art, seen.lit], [0, ['b'], 1]);
  // Both ways onto a cover go through it: a controller's move and a tap.
  assert.match(fn('bpFocus'), /b\.dataset\.bp === 'focus' && b\.dataset\.id !== bp\.focus\) bpHomeTo\(b\.dataset\.id\);/);
  assert.match(fn('bpAct'), /case 'focus': if \(d\.id === bp\.focus\) return bpGame\(d\.id\); bp\.f = bpKey\(b\); buzz\(\); bpHomeTo\(d\.id\);/);
});

test('with Home not on screen it draws the page instead', () => {
  let draws = 0;
  const c = vm.createContext({ bp: { focus: 'a' }, el: { bpin: {} }, $: () => null, appOf: (id) => ({ id }), bpDraw: () => { draws++; } });
  vm.runInContext(fn('bpHomeTo'), c);
  c.bpHomeTo('b');
  assert.equal(draws, 1);
});

test('covers in the shelf, the rows and the grid are asked for at the size the phone layout uses', () => {
  const c = vm.createContext({});
  vm.runInContext(`${line('const BP_COVER = ')}\nthis.w = BP_COVER;`, c);
  assert.equal(c.w, 130);
  assert.match(line('const bpCover = '), /coverBox\(a, isBusy\(a\) \? 'dim' : '', '', BP_COVER\)/);
  assert.match(fn('bpHome'), /coverBox\(a, '', '', BP_COVER\)/);
});

// ---------- what an iPhone can't see or do ----------
const played = (g) => (!g || !g.last_played ? 'Not played yet' : `${g.played_secs} s`);
const having = (how) => Object.fromEntries(Object.entries(lib).map(([k, g]) => [k, Object.assign({ inside: how === 'inside' }, g)]));
const lib = { a: { id: 'a', version: '1.2', tag: 'v1.2', last_played: 0 }, b: { id: 'b', version: '2.0', last_played: 50, played_secs: 90 } };

function facts(ios) {
  const c = vm.createContext({ IOS: ios, S: { library: lib }, isBusy: () => false, agoCap: () => 'Today', t: String, tf, playedFor: played, window: {}, fmtN: String, sizeOf: () => '20 MB' });
  vm.runInContext(fn('flowFacts'), c);
  return (id) => Array.from(c.flowFacts({ id }), ([k, v]) => `${k}:${v}`);
}

test('Cover Flow never says Not played yet on an iPhone, which can\'t see a game being played', () => {
  assert.deepEqual(facts(true)('a'), ['size:20 MB']);
  assert.deepEqual(facts(false)('a'), ['last:Not played yet', 'size:20 MB']);
  assert.deepEqual(facts(false)('b'), ['last:Today', 'time:90 s', 'size:20 MB']);
});

// Home's rows as phone.js's bpRows draws them, each as "key|title|game:line ...".
// how: 'store' (AltStore or SideStore installs the games), 'inside' (the launcher does), '' on Android.
function rows(how) {
  const apps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const c = vm.createContext({
    IOS: !!how, hands: () => how === 'store', S: { library: having(how) }, N_: (s) => s, t: String, tf, esc: String, playedFor: played, verText: (v) => 'v' + v,
    pool: () => apps, mineList: () => apps.slice(0, 2), savedItems: () => [], forOS: () => true, ranked: () => [], recentlyUpdated: () => [],
    byNew: () => 0, byDl: () => 0, shownRows: () => ['cont'], bpDockWide: () => false, listLine: () => '',
    bpCover: (a, key, sub) => `${a.id}:${sub}`,
  });
  vm.runInContext(`${line('const lately = ')}\n${line('const ROW_TITLE = ')}\n${line('const mineLine = ')}\n${fn('bpRows')}`, c);
  const html = c.bpRows();
  return [(html.match(/<h3>(.*?)<\/h3>/) || [])[1], (html.match(/data-key="line:cont">(.*?)<\/div>/) || [])[1]];
}

test('Home\'s first row is the games played, with how long', () => {
  for (const how of ['inside', '']) assert.deepEqual(rows(how), ['Continue Playing', 'b:90 s']);
});

test('with a store installing the games it\'s every one of them, with its version', () => {
  assert.deepEqual(rows('store'), ['Your Games', 'a:Version v1.2b:Version v2.0']);
});

// A game's menu as phone.js's bpMenuHTML draws it: the words on its rows.
function menu(how, state, own = false) {
  const c = vm.createContext({
    IOS: !!how, inside: () => how === 'inside' && state !== 'get', isBusy: () => false,
    S: { library: state === 'get' ? {} : having(how), reports: {} }, bp: { game: '' }, t: String, esc: String, ic: () => '',
    stateOf: () => state, reviewable: () => false, myReviewOf: () => null, isSaved: () => false, ownApp: () => own, revLoad: () => {},
    coverBox: () => '', verText: String, sizeOf: () => '',
  });
  vm.runInContext(`${line('const getWord = ')}\n${fn('bpMenuHTML')}`, c);
  return [...c.bpMenuHTML({ id: 'a', name: 'A', repo: '' }).matchAll(/<span>(.*?)<\/span><\/button>/g)].map((m) => m[1]);
}

test('a game\'s menu says what the phone layout\'s says on an iPhone', () => {
  for (const how of ['inside', 'store']) assert.deepEqual(menu(how, 'get'), ['Get', 'Details', 'Save for Later']);
  assert.deepEqual(menu('', 'get'), ['Install', 'Details', 'Save for Later']);
  assert.deepEqual(menu('inside', 'installed'), ['Play', 'Details', 'Add Game Files', 'Uninstall']);
  // One a store installed is only taken out of the Library, and can be sent to the store again.
  assert.deepEqual(menu('store', 'installed'), ['Play', 'Get Again', 'Details', 'Remove From Library']);
  assert.deepEqual(menu('', 'installed'), ['Play', 'Details', 'Uninstall']);
  assert.deepEqual(menu('', 'installed', true), ['Play', 'Details', 'Remove From Library']);
  assert.match(phone, /case 'ios-again':/);
});

function updates(how) {
  const c = vm.createContext({
    IOS: !!how, hands: () => how === 'store', S: { jobs: {}, paused: {} }, t: String, tf, esc: String, ic: () => '', dlIds: () => [], appOf: () => null,
    updatesList: () => [{ id: 'a' }, { id: 'b' }], lrow: (a) => `<row ${a.id}>`, verText: String, sizeOf: () => '', scanOf: () => '', dlRow: () => '',
  });
  vm.runInContext(fn('bpDownloads'), c);
  return c.bpDownloads();
}

test('a store updates one game at a time: no Update All there', () => {
  assert.doesNotMatch(updates('store'), /update-all/);
  assert.match(updates('store'), /<row a>.*<row b>/s);
  for (const how of ['inside', '']) assert.match(updates(how), /data-act="update-all"/);
});

test('an empty Library says Get on an iPhone in both layouts', () => {
  const words = (ios) => { const c = vm.createContext({ IOS: ios, t: String }); vm.runInContext(`${line('const libNone = ')}\nthis.said = libNone();`, c); return c.said; };
  assert.equal(words(true), 'Your games show up here once you get one.');
  assert.equal(words(false), 'Your games show up here once you install one.');
  assert.match(fn('bpGridHTML'), /const none = lib \? libNone\(\) :/);
  assert.match(fn('paneGames'), /empty\('library', esc\(libNone\(\)\)\)/);
});

// ---------- the page's edges ----------
const rule = (sel) => { const at = css.indexOf(sel + '{'); assert.ok(at >= 0, sel); return css.slice(at, css.indexOf('}', at) + 1); };

test('a game\'s menu ends above the Home bar, with room for the controller\'s ring', () => {
  assert.match(rule('.ph-bpmenu'), /inset:calc\(var\(--pt\) \+ 68px\) var\(--or\) calc\(var\(--sb\) \+ 14px\) var\(--ol\)/);
  assert.match(rule('.ph-bpmenu .rows'), /padding:8px;margin:-4px/);
});

test('the controller hints give way before the way out leaves the screen', () => {
  const hints = rule('.ph-bphints');
  for (const part of ['flex-wrap:wrap', 'flex:0 1 auto', 'min-width:0', 'height:24px', 'overflow:hidden']) assert.ok(hints.includes(part), part);
});

test('Home\'s logo takes the room there is on an iPhone, and the tightest size keeps to one line', () => {
  assert.match(css, /html\.ios \.ph-bphero \.ph-bpinfo \.logo\{flex:0 1 auto;min-height:24px\}/);
  assert.doesNotMatch(css, /html\.ios \.ph-bphero \.ph-bpinfo \.logo\{max-height:40px\}/);
  const tight = css.slice(css.indexOf('@container ph-bp (max-height:400px){'));
  assert.match(tight.slice(0, tight.indexOf('\n}')), /html\.ios \.ph-bphero \.ph-bpinfo h1\{font-size:26px;-webkit-line-clamp:1\}/);
});

test('the shelf\'s box runs down to the Home bar so the glow under its cover isn\'t cut', () => {
  assert.match(rule('.ph-bpshelf'), /bottom:var\(--sb\);height:166px;.*padding:0 var\(--or\) 16px var\(--ol\)/);
});

test('each page\'s heading is one height, and the controller\'s ring glows in the accent color', () => {
  assert.match(css, /\.ph-bpscroll>\.ph-bphead:first-child,\.ph-bplist>\.ph-bphead:first-child\{min-height:40px\}/);
  assert.match(rule('.ph-bp.pad .ph-bpon'), /box-shadow:0 0 0 7px var\(--accg\)/);
  assert.match(rule('.ph-bp.pad [data-f].ph-bpon'), /box-shadow:0 0 0 7px var\(--accg\)/);
});
