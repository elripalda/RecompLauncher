// Big Picture mode on an iPhone and an iPad: when it opens, how a controller is read there, how the
// screen turns and the iPhone's own tab bar steps aside, what its pages leave out, and its sounds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('ui/app.js'), tv = read('ui/tv.js'), phone = read('ui/phone.js'), css = read('ui/tv.css');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (src, start) => src.split('\n').find((l) => l.trimStart().startsWith(start));
const tick = () => new Promise((r) => setImmediate(r));

// ---------- when it opens ----------
function startContext(os, { pads = [], touch = 5, settings = {}, from = { id: '', big: false } } = {}) {
  const c = vm.createContext({ window: { iosGames: { from } }, S: { os, settings, desktopArg: false }, navigator: { getGamepads: () => pads, maxTouchPoints: touch } });
  for (const name of ['startsInTV', 'padHere', 'touchHere']) vm.runInContext(fn(app, name), c);
  return c;
}

test('an iPhone starts in the phone layout, and in Big Picture with a controller or when Settings says so', () => {
  assert.equal(startContext('ios').startsInTV(), false);
  assert.equal(startContext('ios', { pads: [null, { id: 'Xbox Wireless Controller Extended Gamepad' }] }).startsInTV(), true);
  assert.equal(startContext('ios', { settings: { start_in_tv: true } }).startsInTV(), true);
  // Back from a game that was started there.
  assert.equal(startContext('ios', { from: { id: 'zelda', big: true } }).startsInTV(), true);
  assert.equal(startContext('ios', { from: { id: 'zelda', big: false } }).startsInTV(), false);
  // Never for what an iPhone isn't: a TV box (no touch screen) or a handheld with its own controller.
  assert.equal(startContext('ios', { touch: 0 }).startsInTV(), false);
});

// ---------- the controller ----------
function kinds(os) {
  const c = vm.createContext({ S: { deck: false }, ios: () => os === 'ios' });
  vm.runInContext(`${fn(tv, 'padKindOf', '  ')}\n${fn(tv, 'iosPadKind', '  ')}`, c);
  return (id) => c.padKindOf(id);
}

test('an iPhone tells controllers apart by the names it gives them', () => {
  const kind = kinds('ios');
  assert.equal(kind('Xbox Wireless Controller Extended Gamepad'), 'xbox');
  assert.equal(kind('DualSense Wireless Controller Extended Gamepad'), 'ps');
  assert.equal(kind('DUALSHOCK 4 Wireless Controller Extended Gamepad'), 'ps');
  assert.equal(kind('Pro Controller Extended Gamepad'), 'nintendo');
  assert.equal(kind('Joy-Con (L/R) Extended Gamepad'), 'nintendo');
  assert.equal(kind('Backbone One Extended Gamepad'), 'xbox');
});

test('everywhere else controllers are told apart as before', () => {
  const kind = kinds('android');
  assert.equal(kind('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), 'ps');
  assert.equal(kind('Pro Controller (Vendor: 057e Product: 2009)'), 'nintendo');
  assert.equal(kind('Steam Deck Controller (Vendor: 28de)'), 'steam');
  assert.equal(kind('Xbox 360 Controller (XInput STANDARD GAMEPAD)'), 'xbox');
});

// The page's own reading of controllers (pollPads), with one controller named `id`.
async function reader(os, id, { plugged = true } = {}) {
  let time = 0, here = plugged;
  const timers = [], presses = [], waits = [];
  const gp = { index: 0, id, axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  const c = vm.createContext({
    S: { settings: {}, running: new Set() }, TV: { on: false }, padsWindowOff: false, padsSaid: null, padsAnswer: Promise.resolve(false),
    android: () => os === 'android', ios: () => os === 'ios',
    invoke: async () => false,
    T: { event: { listen: () => Promise.resolve(() => {}) } },
    window: { addEventListener: () => {} },
    navigator: { getGamepads: () => (here ? [gp] : []) }, document: { hasFocus: () => true },
    performance: { now: () => time }, setTimeout: (f, ms) => { waits.push(ms); return timers.push(f); }, clearTimeout: () => timers.pop(),
    padHere: () => here,
    pad: (b, kind) => presses.push(`${b}:${kind}`),
  });
  vm.runInContext(tv.slice(tv.indexOf('  const STD = '), tv.indexOf('  // F11 switches')), c);
  for (let i = 0; i < 5; i++) await tick();
  return { gp, presses, waits, timers, tick() { time += 33; timers.shift()(); }, plug() { here = true; }, now: () => c.padsNow() };
}

test('a Nintendo controller\'s A is A on an iPhone, which already goes by what is printed on the buttons', async () => {
  const ios = await reader('ios', 'Pro Controller Extended Gamepad');
  ios.tick();
  ios.gp.buttons[0].pressed = true;
  ios.tick();
  assert.deepEqual(ios.presses, ['a:nintendo']);
  // Android hands them over by where they sit, so there they are swapped to what's printed.
  const droid = await reader('android', 'Pro Controller (Vendor: 057e Product: 2009)');
  droid.gp.buttons[0].pressed = true;
  droid.tick();
  assert.deepEqual(droid.presses, ['b:nintendo']);
});

test('on an iPhone the press that shows a controller to the page only says it is here', async () => {
  const c = await reader('ios', 'Xbox Wireless Controller Extended Gamepad', { plugged: false });
  c.tick();
  // Its first press is what makes the web view tell the page about it: A is already down.
  c.gp.buttons[0].pressed = true;
  c.plug();
  c.tick();
  assert.deepEqual(c.presses, []);
  // Let go and pressed again, it's a press like any other.
  c.gp.buttons[0].pressed = false;
  c.tick();
  c.gp.buttons[0].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['a:xbox']);
});

test('an iPhone with no controller looks for one twice a second, and reads one as soon as it connects', async () => {
  const c = await reader('ios', 'Xbox Wireless Controller', { plugged: false });
  c.tick();
  assert.deepEqual(c.waits, [500, 500]);
  c.plug();
  c.now();
  assert.equal(c.waits.at(-1), 33);
  assert.equal(c.timers.length, 1, 'one look waiting, not two');
  // Android reads at the same pace with one or without, as before.
  assert.deepEqual((await reader('android', 'Pad', { plugged: false })).waits, [33]);
});

test('on Android that press counts, as before', async () => {
  const c = await reader('android', 'Xbox Wireless Controller', { plugged: false });
  c.tick();
  c.gp.buttons[1].pressed = true;
  c.plug();
  c.tick();
  assert.equal(c.presses.length, 1);
  assert.match(c.presses[0], /^b:/);
});

// ---------- the screen and the iPhone's own tab bar ----------
// phone.js's frame code, on `os`, with every call to the frame noted.
function frame(os) {
  const calls = [];
  const c = vm.createContext({
    IOS: os === 'ios', P: { on: true, booted: true, panes: 1, sheet: false, search: false, stack: [], subs: [] }, bp: null,
    invoke: (cmd, a) => { calls.push(JSON.parse(JSON.stringify([a.cmd, a.args]))); return Promise.resolve(null); },
    window: {},
    // The start-up screen is gone, no window is over the page, and the bar's answer isn't this test's.
    el: { boot: { hidden: true, classList: { contains: () => false } } },
    document: { querySelector: () => null },
    barIs: () => {},
  });
  const src = [line(phone, 'const iosBar = '), line(phone, 'const frameCall = '), fn(phone, 'frameSync', '  '), line(phone, 'const iosTurn = '), 'this.iosBar = iosBar; this.frameSync = frameSync; this.iosTurn = iosTurn;'].join('\n');
  vm.runInContext(src, c);
  return { c, calls, set(o) { vm.runInContext(`bp = ${JSON.stringify(o.bp === undefined ? null : o.bp)}`, c); } };
}

test('Big Picture turns an iPhone sideways through its frame, and lets it turn freely after', () => {
  const f = frame('ios');
  f.c.iosTurn(true);
  f.c.iosTurn(false);
  // bars: iOS's clock and Home bar, which Big Picture does without.
  assert.deepEqual(f.calls, [['orient', { mode: 'landscape', bars: false }], ['orient', { mode: 'any', bars: true }]]);
  // Nothing is asked of a frame that isn't there.
  const a = frame('android');
  a.c.iosTurn(true);
  a.c.frameSync();
  assert.deepEqual(a.calls, []);
});

test('the turn is asked for where Android\'s is: into Big Picture, out of it, and as the phone layout opens', () => {
  const enter = phone.slice(phone.indexOf('async function bpEnter('), phone.indexOf('async function bpLeave('));
  assert.ok(enter.indexOf('iosTurn(true);') > enter.indexOf("android_orientation', { landscape: true }"));
  assert.ok(enter.indexOf('await settle(true, 220);') > enter.indexOf('iosTurn(true);'));
  const leave = phone.slice(phone.indexOf('async function bpLeave('), phone.indexOf('async function bpStyleSwap('));
  assert.ok(leave.indexOf('iosTurn(false);') > leave.indexOf("android_orientation', { landscape: false }"));
  const open = phone.slice(phone.indexOf('  function enter() {'), phone.indexOf('  function leave() {'));
  assert.match(open, /android_orientation', \{ landscape: false \}\)\.catch\(\(\) => \{\}\);\n\s+iosTurn\(false\);/);
  // The big-screen one turns it too, and waits for the turn as on Android.
  const tvEnter = tv.slice(tv.indexOf('  async function enter() {'), tv.indexOf('  async function leave() {'));
  assert.match(tvEnter, /if \(ios\(\) && window\.iosTurn\) window\.iosTurn\(true\);\n\s+if \(window\.screenSettle\) await window\.screenSettle\(true, 160\);/);
});

test('the iPhone\'s own tab bar steps aside for Big Picture, of either style, and comes back after', () => {
  const f = frame('ios');
  f.c.frameSync();
  assert.deepEqual(f.calls.pop(), ['show', { visible: true }]);
  // The phone's own Big Picture is up.
  f.set({ bp: {} });
  f.c.frameSync();
  assert.deepEqual(f.calls.pop(), ['show', { visible: false }]);
  f.set({ bp: null });
  f.c.frameSync();
  assert.deepEqual(f.calls.pop(), ['show', { visible: true }]);
  // The big-screen one took the phone layout's place.
  f.c.P.on = false;
  f.c.frameSync();
  assert.deepEqual(f.calls.pop(), ['show', { visible: false }]);
  f.c.P.on = true;
  f.c.frameSync();
  assert.deepEqual(f.calls.pop(), ['show', { visible: true }]);
  // On its way in or out, the bar waits.
  f.c.iosBar.hold = true;
  f.c.frameSync();
  assert.deepEqual(f.calls.pop(), ['show', { visible: false }]);
  // Told only when it changes.
  const n = f.calls.length;
  f.c.frameSync();
  assert.equal(f.calls.length, n);
});

test('leaving the phone layout for the big-screen Big Picture hides the bar, and coming back shows it', () => {
  const leave = fn(phone, 'leave', '  ');
  assert.match(leave, /P\.on = false;\n\s+iosBar\.hold = false;\n\s+bpDone\(\);/);
  assert.match(fn(phone, 'bpDone', '  '), /bp = null;\n\s+frameSync\(\);/);
  const open = phone.slice(phone.indexOf('  function enter() {'), phone.indexOf('  function leave() {'));
  assert.match(open, /drawNav\(\);\n[^\n]*\n\s+iosBar\.hold = false;\n\s+frameSync\(\);/);
});

test('the bar stays away from the moment the controller prompt is answered with Big Picture', () => {
  // The prompt closing would show the bar: the wait is set first, and toTV keeps it for a remembered choice.
  assert.match(phone, /if \(d\.act === 'pad-bp'\) iosBar\.hold = true;\n\s+if \(d\.close\) closeSheet\(\);/);
  assert.match(phone, /const toTV = \(\) => \{ iosBar\.hold = true; frameSync\(\); return window\.startTV && window\.startTV\(\); \};/);
});

test('the phone\'s Big Picture keeps clear of an iPhone\'s Home bar, and the big-screen one fills the screen', () => {
  assert.match(phone, /const insets = bp \? \{ top: 0, right: edges\.right, bottom: 0, left: edges\.left \} : edges;\n(?:\s*\/\/[^\n]*\n)*\s+if \(bp && IOS\) Object\.assign\(insets, \{ top: edges\.top, bottom: edges\.bottom \}\);/);
  // The big-screen one hides the clock and the Home bar, so nothing is kept clear above or below:
  // only the camera's side, as on Android. A strip kept at the bottom showed as a dark band.
  assert.doesNotMatch(css, /html\.ios #tv\{border/);
  const c = bigStage('ios');
  c.fit(c.st);
  assert.equal(c.CUT.side, 59 / c.page.k);
  assert.equal(c.set['--cut'], Math.ceil(59 / c.page.k) + 'px');
});

// The stage's sizing (tv.js fit) on `os`, on an iPhone 15 Pro Max held sideways. There iosStage makes
// the page as big as the stage; anywhere else the page is the screen's size.
function bigStage(os, { moved = false, bar = 0 } = {}) {
  const set = {}, later = [];
  const page = os === 'ios' ? { k: 0.477703, moved } : { k: 1, moved: false };
  const w = os === 'ios' ? 1951 : 932, h = os === 'ios' ? 901 : 430;
  const st = { style: { setProperty: (k, v) => { set[k] = v; } }, classList: { toggle() {} } };
  const c = vm.createContext({
    st, set, later, page, asked: [], TV: { on: true }, CUT: { side: 0 }, S: { settings: {} }, innerWidth: w, innerHeight: h,
    root: { clientWidth: w, clientHeight: h - bar, style: { setProperty() {} } },
    ios: () => os === 'ios', android: () => os === 'android', zoomed: () => os === 'android', stageSize: () => [1600, 900], stage: () => null,
    requestAnimationFrame: (f) => later.push(f), setTimeout() {}, clearTimeout() {},
  });
  c.window = c;
  c.iosStage = (...size) => { c.asked.push(size); return page; };
  c.iosEdges = () => ({ top: 0, right: 59 / page.k, bottom: 21 / page.k, left: 59 / page.k });
  vm.runInContext(`${fn(tv, 'iosPage', '  ')}\n${fn(tv, 'fit', '  ')}`, c);
  return c;
}

test('an iPhone paints the big-screen Big Picture at the screen\'s own size: the page is as big as the stage, which isn\'t scaled', () => {
  const c = bigStage('ios');
  c.fit(c.st);
  assert.deepEqual(JSON.parse(JSON.stringify(c.asked)), [[1600, 900]]);
  assert.equal(c.st.style.transform, 'none');
  assert.deepEqual([c.st.style.width, c.st.style.height, c.st.style.left, c.st.style.top], ['1951px', '901px', '0', '0']);
  // A press lands where it's drawn, and pictures are asked for by the size they show at.
  assert.equal(c.TV.k, 1);
  assert.equal(c.TV.shown, c.page.k);
});

test('sized again in the next frame when the page has just changed size', () => {
  const still = bigStage('ios'), moved = bigStage('ios', { moved: true });
  still.fit(still.st);
  moved.fit(moved.st);
  assert.deepEqual([still.later.length, moved.later.length], [0, 1]);
});

test('under the announcement bar the stage is scaled into the space that\'s left', () => {
  const c = bigStage('ios', { bar: 92 });
  c.fit(c.st);
  assert.match(c.st.style.transform, /^translate\(-50%, -50%\) scale\(0\.8988/);
  assert.equal(c.st.style.left, '');
});

test('everywhere else the stage is sized as before', () => {
  const pc = bigStage('windows'), droid = bigStage('android');
  pc.fit(pc.st);
  assert.equal(pc.st.style.transform, `translate(-50%, -50%) scale(${430 / 900})`);
  assert.equal(pc.TV.shown, 430 / 900);
  assert.equal(pc.asked.length, 0);
  droid.fit(droid.st);
  assert.deepEqual([droid.st.style.transform, droid.st.style.zoom], ['none', String(430 / 900)]);
});

test('the page keeps its scale when the big-screen Big Picture takes over', () => {
  // Changed in the moment the screen turns, the old scale stayed drawn over the new page's size and
  // Big Picture stopped short of the right and bottom edges.
  assert.doesNotMatch(fn(phone, 'leave', '  '), /iosZoom|iosScale/);
});

// ---------- what its pages leave out ----------
test('Settings has the Big Picture Mode group on an iPhone too', () => {
  assert.match(phone, /const SET_SPLIT = \[\['look', 'covers', 'bp'\], \['cat', 'stor'\], \['ease', 'help', 'about'\]\];/);
});

// how: 'store' (AltStore or SideStore installs the games), 'inside' (the launcher does), '' on Android.
function bpTabs(how) {
  const c = vm.createContext({ IOS: !!how, hands: () => how === 'store', N_: (s) => s, t: String });
  vm.runInContext([line(phone, 'const BP_TABS = '), line(phone, 'const bpTabOf = '), line(phone, 'if (IOS) BP_TABS.splice('), line(phone, 'const bpTabName = '), 'this.tabs = BP_TABS.map(([k, n]) => [k, bpTabName(k, n)]);'].join('\n'), c);
  return [...c.tabs].map(([k, n]) => `${k}:${n}`);
}

test('an iPhone\'s Big Picture has no Saves, and its Downloads is the updates when a store installs the games', () => {
  assert.deepEqual(bpTabs('inside'), ['home:Home', 'library:Library', 'catalog:Catalog', 'downloads:Downloads', 'ach:Achievements', 'settings:Settings']);
  assert.deepEqual(bpTabs('store'), ['home:Home', 'library:Library', 'catalog:Catalog', 'downloads:Updates', 'ach:Achievements', 'settings:Settings']);
  assert.deepEqual(bpTabs(''), ['home:Home', 'library:Library', 'catalog:Catalog', 'downloads:Downloads', 'saves:Saves', 'ach:Achievements', 'settings:Settings']);
});

// What the Settings rows ask of ios.js. `part` false: an app built without the games part.
const iosGames = (how, part = true) => ({ noPart: () => !part, hands: () => how === 'store', store: () => (how === 'store' ? 'sidestore' : ''), line: () => 'Ready until March 1, 2027' });

// phone.js's Big Picture Settings, with the games installed as `how` says.
function bpSettings(how, device = 'iPhone', part = true) {
  const ios = !!how;
  const start = phone.indexOf('  function bpSettings(');
  const pref = new Proxy({}, { get: () => () => '' });
  const c = vm.createContext({
    S: { account: {}, settings: {} }, esc: String, t: String, tf: String, tn: () => '', ic: () => '',
    GLYPHS: [['', 'Automatic']], LANGS: [], ui: () => ({}), updatesList: () => [], pref,
    SIZE_LABELS: [''], SIZE_KEYS: [''], PAD_NAMES: {}, flowOn: () => false, liteLine: () => '', engine: () => '',
    IOS: ios, hands: () => how === 'store', iosStore: () => (how === 'store' ? 'sidestore' : ''), iosStoreName: () => 'SideStore',
    DEVICE: ios ? device : '',
    window: { iosGames: iosGames(how, part) },
  });
  c.tf = (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => values[k]);
  // The words the phone layout's Settings use, so both say the same on each system.
  for (const name of ['langAuto', 'usageLine', 'statsLine', 'resetLine']) vm.runInContext(line(phone, `const ${name} = `), c);
  vm.runInContext(`${phone.match(/^ {2}const sw = .*$/m)[0]}\n${fn(phone, 'iosRows', '  ')}\n${phone.slice(start, phone.indexOf('\n  }\n', start) + 4)}`, c);
  return c.bpSettings();
}

test('its Settings leave out what an iPhone can\'t do, and say what installs the games', () => {
  const ios = bpSettings('inside');
  assert.doesNotMatch(ios, /data-act="self-upd"/);
  assert.doesNotMatch(ios, /data-act="find-recomps"/);
  assert.match(ios, /data-act="ios-with"[^>]*>.*Install With.*RecompLauncher/);
  assert.match(ios, /data-act="ios-setup"[^>]*>.*Game Signing.*Ready until March 1, 2027/);
  // A store signs its games itself. Without the games part there's nothing to pick.
  const store = bpSettings('store');
  assert.match(store, /data-act="ios-with"[^>]*>.*Install With.*SideStore/);
  assert.doesNotMatch(store, /Game Signing/);
  assert.doesNotMatch(bpSettings('store', 'iPhone', false), /Install With|Game Signing/);
  for (const k of ['bpstyle-roll', 'padmode-roll']) assert.match(ios, new RegExp(`data-act="${k}"`), k);
  const droid = bpSettings('');
  assert.match(droid, /data-act="self-upd"/);
  assert.match(droid, /data-act="find-recomps"/);
  assert.doesNotMatch(droid, /Install With|Game Signing/);
});

test('its Settings say what the phone layout\'s say on an iPhone and an iPad', () => {
  const ios = bpSettings('inside'), store = bpSettings('store');
  assert.match(bpSettings('inside', 'iPad'), /<b class="val">Same as Your iPad<\/b>/);
  for (const page of [ios, store]) assert.doesNotMatch(page, /Your phone's model|being played|Same as Your Phone/);
  assert.match(ios, /data-sw="revask"/);
  assert.match(ios, /Every setting goes back to how it started\. Your games and saves stay\./);
  // Nothing the launcher can't see: a game on the Home Screen being played, and its saves.
  assert.doesNotMatch(store, /data-sw="revask"/);
  assert.match(store, /Every setting goes back to how it started\. Your games stay\./);
  const droid = bpSettings('');
  assert.match(droid, /data-sw="revask"/);
  assert.match(droid, /Your phone's model, which games you play/);
  assert.match(droid, /<b class="val">Same as Your Phone<\/b>/);
  assert.match(droid, /Your games and saves stay\./);
});

// tv.js's Settings page (the big-screen Big Picture), as drawn on `os`, with the games installed as
// `how` says on an iPhone.
function tvSettings(os, how = '', part = true) {
  const c = vm.createContext({
    sponsAccountOff: () => false,
    S: { os, settings: { ui: {} }, libs: [], library: {}, owned: {}, steam: false },
    t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s, sub) => `${s}|${sub}`,
    homePinned: () => false, bgMode: () => '', ownBg: () => '', langName: () => 'English',
    svg: () => '', hints: () => '', HEART: '', clockRow: () => '', hideNameItem: () => '', startAtLoginNote: () => '',
    touchHere: () => true,
  });
  c.window = c;
  c.iosGames = iosGames(how, part);
  c.monitorPicked = () => ''; c.monitorName = () => '';
  vm.runInContext([line(tv, 'const IOS_STORES = '), line(tv, 'const iosWith = '), line(tv, 'const iosWithNow = '), tv.match(/^ {2}const iosRows = \(\) => \{[^]*?^ {2}\};/m)[0], fn(tv, 'pageSettings', '  ')].join('\n'), c);
  return c.pageSettings();
}

test('the big-screen Big Picture\'s Settings on an iPad: no PC settings, nothing an iPhone can\'t do, and what installs the games', () => {
  const html = tvSettings('ios', 'inside');
  for (const gone of ['Start in Big Picture mode', 'Close to tray', 'Discord status', 'Controller as a Mouse', 'Monitor', 'Auto-Install', 'Back up saves before updates', 'data-tvact="storage"', 'data-tvact="saves"']) {
    assert.ok(!html.includes(gone), gone);
  }
  assert.match(html, /data-tvact="ioswith"[^>]*data-val="RecompLauncher"/);
  assert.match(html, /<span class="on">RecompLauncher<\/span><span class="">AltStore<\/span><span class="">SideStore<\/span>/);
  assert.match(html, /data-tvact="iossign">.*Ready until March 1, 2027/);
  const store = tvSettings('ios', 'store');
  assert.match(store, /<span class="on">SideStore<\/span>/);
  assert.ok(!store.includes('Game Signing'));
  // The launcher updates the games it holds. A store asks the player each time.
  assert.ok(html.includes('Update All Games Automatically'));
  assert.ok(!store.includes('Update All Games Automatically'));
  // Without the games part it's only which store.
  assert.ok(!tvSettings('ios', 'store', false).includes('>RecompLauncher</span>'));
  for (const kept of ['Controller Test', 'data-tvact="bpstyle"', 'Leave Big Picture mode', 'The phone layout, for playing with your fingers', 'Notifications', 'Ask After Playing']) {
    assert.ok(html.includes(kept), kept);
  }
});

test('an Android tablet\'s Settings there are as before', () => {
  const html = tvSettings('android');
  for (const kept of ['Auto-Install', 'Update All Games Automatically', 'Back up saves before updates', 'data-tvact="storage"', 'data-tvact="saves"', 'Controller Test']) assert.ok(html.includes(kept), kept);
  assert.ok(!html.includes('Install With'));
});

test('a controller connecting while Big Picture is already up asks nothing on an iPhone', () => {
  const run = (ios, bp, want) => {
    const did = [];
    const c = vm.createContext({ IOS: ios, bp, P: { on: true, asking: false }, padWant: () => want, toTV: () => did.push('big picture'), padAsk: () => did.push('ask') });
    vm.runInContext(fn(phone, 'phonePadHello', '  '), c);
    c.phonePadHello();
    return did;
  };
  assert.deepEqual(run(true, {}, 'ask'), []);
  assert.deepEqual(run(true, null, 'ask'), ['ask']);
  assert.deepEqual(run(true, null, 'bp'), ['big picture']);
  assert.deepEqual(run(true, null, 'phone'), []);
  // Android as before.
  assert.deepEqual(run(false, {}, 'ask'), ['ask']);
});

// ---------- Play and Get ----------
// Play on an iPhone (app.js iosPlay), with the core's `play` answering as `opens` says.
function iosPlayer(opens) {
  const did = [];
  const invoke = (cmd, args) => {
    did.push(`${cmd}:${args.id}`);
    return opens() ? Promise.resolve() : Promise.reject(new Error('not opened'));
  };
  const c = vm.createContext({ S: { library: { inside: { inside: true } } }, window: { iosGames: { play: (id) => did.push(`inside:${id}`) } }, STARTING: new Set(), invoke, home: (id) => did.push(`home:${id}`) });
  vm.runInContext(fn(app, 'iosPlay'), c);
  return { did, play: (id) => c.iosPlay(id, c.home) };
}

test('Play on an iPhone opens the game, and says nothing more when it opened', async () => {
  const p = iosPlayer(() => true);
  await p.play('zelda');
  assert.deepEqual(p.did, ['play:zelda']);
});

test('Play on a game inside the launcher starts it there, and never looks on the Home Screen', async () => {
  const p = iosPlayer(() => false);
  await p.play('inside');
  assert.deepEqual(p.did, ['inside:inside']);
});

test('Play on an iPhone says where the game is when it didn\'t open', async () => {
  const p = iosPlayer(() => false);
  await p.play('zelda');
  assert.deepEqual(p.did, ['play:zelda', 'home:zelda']);
});

test('a second press of Play while the iPhone is still being asked does nothing', async () => {
  const p = iosPlayer(() => false);
  await Promise.all([p.play('zelda'), p.play('zelda')]);
  assert.deepEqual(p.did, ['play:zelda', 'home:zelda']);
  // Once it has answered, Play asks again.
  await p.play('zelda');
  assert.equal(p.did.filter((x) => x === 'play:zelda').length, 2);
});

test('Play in the big-screen Big Picture opens the game on an iPhone, and starts it everywhere else', () => {
  const run = (os) => {
    const did = [];
    const iosPlay = (id, home) => { did.push(`open:${id}`); home(id); };
    const c = vm.createContext({ ios: () => os === 'ios', iosPlay, iosHome: (id) => did.push(`home:${id}`), playGame: (id) => did.push(`play:${id}`) });
    vm.runInContext(`${line(tv, 'const play = (id) =>')}\nplay('zelda')`, c);
    return did;
  };
  // The sheet that says where the game is, is what it falls back to.
  assert.deepEqual(run('ios'), ['open:zelda', 'home:zelda']);
  assert.deepEqual(run('android'), ['play:zelda']);
  assert.deepEqual(run('windows'), ['play:zelda']);
  // No Play there goes around it.
  assert.equal(tv.match(/playGame\(/g).length, 1);
  assert.equal(tv.match(/iosPlay\(/g).length, 1);
});

test('Play in the phone layout and its Big Picture opens the game on an iPhone, and starts it everywhere else', () => {
  const run = (IOS) => {
    const did = [];
    const iosPlay = (id, home) => { did.push(`open:${id}`); home(id); };
    const c = vm.createContext({ IOS, id: 'zelda', buzz: () => {}, iosPlay, iosHomeSheet: (id) => did.push(`home:${id}`), playGame: (id) => did.push(`play:${id}`) });
    vm.runInContext(`(() => { switch ('play') { ${line(phone, "case 'play':")} } })()`, c);
    return did;
  };
  assert.deepEqual(run(true), ['open:zelda', 'home:zelda']);
  assert.deepEqual(run(false), ['play:zelda']);
  // Every Play button of the layout is that one action.
  assert.equal(phone.match(/iosPlay\(/g).length, 1);
});

// ---------- sounds ----------
// tv.js's sounds on an iPhone whose web view holds sound back until `letGo()`.
function sounds(os = 'ios') {
  const seen = { started: [], resumes: 0, listened: [] };
  let waiting = [], rest = null;
  let now = 1000;
  class Ctx {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = {}; }
    resume() { seen.resumes++; return new Promise((ok) => waiting.push(ok)); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createBufferSource() { const src = { connect() {}, start() { seen.started.push(src.buffer.name); }, stop() {} }; return src; }
    decodeAudioData(b, ok) { ok({ name: b.name }); }
  }
  const c = vm.createContext({
    S: { settings: {}, noSound: false }, ios: () => os === 'ios',
    Date: { now: () => now },
    // The long one is the rest sound takes once nothing has played for a while.
    setTimeout: (f, ms) => { if (ms > 5000) rest = f; else f(); return 0; }, clearTimeout: () => { rest = null; },
    window: { AudioContext: Ctx, __RL_OS__: os },
    addEventListener: (type) => seen.listened.push(type),
    document: { hidden: false, addEventListener: (type) => seen.listened.push(type) },
    fetch: (url) => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve({ name: url.match(/sfx\/(\w+)\./)[1] }) }),
  });
  vm.runInContext(`${tv.slice(tv.indexOf('  // ---------- sounds ----------'), tv.indexOf('  // ---------- the stage ----------'))}; this.sfx = sfx; this.ctx = () => ctx;`, c);
  return {
    sfx: c.sfx, seen,
    later(ms) { now += ms; },
    quiet() { if (rest) rest(); return c.ctx().state; },
    letGo() { c.ctx().state = 'running'; const w = waiting; waiting = []; w.forEach((ok) => ok()); },
  };
}
const settled = async () => { for (let i = 0; i < 8; i++) await tick(); };

test('on an iPhone a sound held back for a moment plays once sound runs', async () => {
  const p = sounds();
  p.sfx('boot');
  await settled();
  assert.deepEqual(p.seen.started, []);
  p.later(120);
  p.letGo();
  await settled();
  assert.deepEqual(p.seen.started, ['boot']);
});

test('sounds asked for while it is held longer are left out, not played all at once later', async () => {
  const p = sounds();
  p.sfx('boot');
  await settled();
  for (let i = 0; i < 6; i++) { p.later(200); p.sfx('move'); await settled(); }
  assert.deepEqual(p.seen.started, []);
  // The first touch lets sound go: nothing that was pressed before then is heard.
  p.later(3000);
  p.letGo();
  await settled();
  assert.deepEqual(p.seen.started, []);
  // And from then on they play as they're asked for.
  p.sfx('move');
  await settled();
  assert.deepEqual(p.seen.started, ['move']);
});

test('an iPhone\'s sound rests a while after the last press, and the next press plays all the same', async () => {
  const p = sounds();
  p.sfx('move');
  await settled();
  p.letGo();
  await settled();
  assert.equal(p.quiet(), 'suspended');
  p.sfx('back');
  await settled();
  p.later(60);
  p.letGo();
  await settled();
  assert.deepEqual(p.seen.started, ['move', 'back']);
  // Elsewhere sound is left running, as before.
  const pc = sounds('windows');
  pc.sfx('move');
  await settled();
  pc.letGo();
  assert.equal(pc.quiet(), 'running');
});

test('a touch, a key and coming back to the launcher ask an iPhone for sound again, and only there', () => {
  assert.deepEqual(sounds('ios').seen.listened.sort(), ['keydown', 'touchend', 'visibilitychange']);
  assert.deepEqual(sounds('android').seen.listened, []);
  assert.deepEqual(sounds('windows').seen.listened, []);
});

test('a setting that finishes saving after the phone layout has closed draws nothing', () => {
  // Picking Full and opening Big Picture straight after: the save came back to a layout that was gone.
  let drawn = 0;
  const c = vm.createContext({ P: { on: false, subs: [{ t: 'set' }] }, el: {}, drawView: () => { drawn++; }, paint: () => { drawn++; }, subHTML: () => '' });
  vm.runInContext(fn(phone, 'drawSettings', '  '), c);
  assert.doesNotThrow(() => c.drawSettings());
  assert.equal(drawn, 0);
});

// ---------- how much the phone-style Big Picture keeps on screen ----------
const classes = (...names) => { const on = new Set(names); return { on, add: (k) => on.add(k), remove: (k) => on.delete(k), contains: (k) => on.has(k), toggle: (k, v) => { if (v) on.add(k); else on.delete(k); } }; };

test('on an iPhone the phone layout is off the page while its Big Picture is up, and back where it was after', () => {
  for (const ios of [true, false]) {
    const views = [{ scrollTop: 300 }, { scrollTop: 0 }], root = { classList: classes() };
    const c = vm.createContext({ IOS: ios, root, el: { ui: {}, pager: {} }, $: () => null, $$: () => views, hideUnder: () => {} });
    vm.runInContext(`const underAt = new Map();\n${fn(phone, 'under', '  ')}`, c);
    c.under(true);
    assert.equal(root.classList.contains('ph-under'), ios);
    // Off the page, a list forgets where it was scrolled to.
    if (ios) views[0].scrollTop = 0;
    c.under(false);
    assert.equal(root.classList.contains('ph-under'), false);
    assert.equal(views[0].scrollTop, 300);
  }
});

test('on an iPhone the shelf is laid out once per move, and its covers slide from where they were', () => {
  for (const ios of [true, false]) {
    let laid = 0;
    const cover = (id, i) => {
      const b = { dataset: { id }, classList: classes(...(id === 'a' ? ['f'] : [])), moves: [], getAnimations: () => [], animate: (frames) => b.moves.push(frames[0].transform) };
      b.getBoundingClientRect = () => { laid++; return { left: i * 100 + (shelf.children.findIndex((x) => x.classList.contains('f')) < i ? 20 : 0), width: b.classList.contains('f') ? 120 : 100 }; };
      return b;
    };
    const shelf = { children: [], animate: () => {} };
    shelf.children = ['a', 'b', 'c'].map(cover);
    const c = vm.createContext({ IOS: ios, still: () => false });
    vm.runInContext(fn(phone, 'shelfTo', '  '), c);
    c.shelfTo(shelf, 'b');
    assert.deepEqual(shelf.children.map((b) => b.classList.contains('f')), [false, true, false]);
    // The two that change size move; the third stands where it stood.
    assert.deepEqual(shelf.children.map((b) => b.moves.length), ios ? [1, 1, 0] : [0, 0, 0]);
    assert.equal(laid, ios ? 6 : 0);
  }
});

test('on an iPhone the page that goes is the page itself, not a copy of it, and it is gone when it has faded', () => {
  const box = (name) => ({ name, children: [], classList: classes(), style: {}, append(...kids) { for (const k of kids) { if (k.box) k.box.children = k.box.children.filter((x) => x !== k); k.box = this; this.children.push(k); } } });
  const old = box('old'), page = { name: 'page' }, bar = { name: 'bar' };
  old.append(page, bar);
  const seen = [];
  old.before = (b) => seen.push(b);
  old.animate = () => { const a = {}; old.fade = a; return a; };
  old.remove = () => { old.removed = true; };
  const el = { bpin: old }, fresh = { name: 'fresh', animate: () => { fresh.came = true; } };
  const c = vm.createContext({
    IOS: true, el, BP_IN: {}, BP_OUT: {}, still: () => false, document: { createElement: () => box('new') },
    $: (sel, at) => (sel === '.ph-bptabs .th' ? null : at === old ? page : fresh),
  });
  page.animate = () => {};
  vm.runInContext(['bpTurn', 'bpCross', 'bpSwap'].map((f) => fn(phone, f, '  ')).join('\n'), c);
  let drawnIn = null;
  c.bpTurn('deep', () => { drawnIn = el.bpin; });
  assert.equal(drawnIn, seen[0]);
  assert.notEqual(drawnIn, old);
  // The bar over the pages moves along; the page that goes stays where it is.
  assert.deepEqual(drawnIn.children, [bar]);
  assert.deepEqual(old.children, [page]);
  assert.ok(old.classList.contains('ph-bpgone') && fresh.came && !old.removed);
  old.fade.onfinish();
  assert.ok(old.removed);
});
