// Use as Home Screen (ui/home.js, Android only): the switch's state comes from Android, the Apps
// page's order, Now Playing after the Home button, and that nothing of it shows on a PC or while off.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const home = fs.readFileSync(path.join(__dirname, '../ui/home.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const plain = (x) => JSON.parse(JSON.stringify(x));
const tick = () => new Promise((r) => setImmediate(r));

// home.js with a stand-in for Android: `answers` per HomePlugin command, every call kept in `calls`.
function homeContext(os, answers = {}, pageOs) {
  const calls = [];
  const timers = [];
  const c = {
    S: { os, settings: { ui: {} } },
    calls,
    t: (s) => s,
    toast: () => {},
    byId: (id) => ({ id, android_package: 'com.dev.' + id }),
    saveUi: async (patch) => { c.S.settings.ui = Object.assign({}, c.S.settings.ui, patch); },
    invoke: async (cmd, args) => {
      calls.push([cmd, args.action, args.args]);
      const a = answers[args.action];
      return typeof a === 'function' ? a(args.args) : a;
    },
    navigator: { onLine: true, connection: { type: 'wifi' } },
    document: { hidden: false, body: { classList: { contains: () => true } }, addEventListener: () => {}, querySelector: () => null },
    addEventListener: () => {},
    timers,
    setTimeout: (f, ms) => { timers.push(ms); return 0; },
    setInterval: () => 0,
  };
  if (pageOs) c.__RL_OS__ = pageOs;
  c.window = c;
  vm.createContext(c);
  vm.runInContext(home, c);
  return c;
}

const APPS = [
  { pkg: 'org.zed', name: 'Zed', icon: '' },
  { pkg: 'com.alpha', name: 'Alpha', icon: '' },
  { pkg: 'net.mid', name: 'Middle', icon: '' },
];
const ON = { state: { supported: true, on: true, isDefault: true }, status: { battery: 80 }, apps: { apps: APPS } };

test('On a PC nothing asks Android and nothing is on', async () => {
  const c = homeContext('windows');
  await tick();
  assert.equal(c.homeMode.supported(), false);
  assert.equal(c.homeMode.on(), false);
  assert.equal(c.calls.length, 0);
});

// The core's answer (S.os) can come after home.js has loaded, most often on a phone's first start.
// The system the core put on the page before any script still counts: the state is asked, and the
// page says it's up for Safe Start.
test('On Android it starts even when the core has not answered yet', async () => {
  const c = homeContext('windows', ON, 'android');
  await tick();
  assert.ok(c.calls.some((x) => x[1] === 'state'));
  assert.ok(c.timers.includes(4000));
  assert.equal(c.homeMode.on(), true);
  const pc = homeContext('windows', ON, 'windows');
  await tick();
  assert.equal(pc.calls.length, 0);
});

test('On Android the switch shows what Android says', async () => {
  const off = homeContext('android', { state: { supported: true, on: false } });
  await tick();
  assert.equal(off.homeMode.supported(), true);
  assert.equal(off.homeMode.on(), false);
  const tvBox = homeContext('android', { state: { supported: false, on: true } });
  await tick();
  assert.equal(tvBox.homeMode.on(), false, 'a TV box never counts as on');
});

test('Turning it on goes through Android and takes its answer', async () => {
  const c = homeContext('android', { state: { supported: true, on: false }, set: (a) => ({ supported: true, on: a.on, isDefault: false }) });
  await tick();
  await c.homeMode.set(true);
  assert.deepEqual(plain(c.calls.find((x) => x[1] === 'set')[2]), { on: true });
  assert.equal(c.homeMode.on(), true);
});

test('The Apps page lists A to Z, with pinned apps in the order they were pinned', async () => {
  const c = homeContext('android', ON);
  await tick();
  await c.homeMode.loadApps();
  c.S.settings.ui.home_pins = ['net.mid', 'org.zed', 'gone.app'];
  const v = c.homeMode.apps();
  assert.deepEqual(v.all.map((a) => a.name), ['Alpha', 'Middle', 'Zed']);
  assert.deepEqual(v.pinned.map((a) => a.pkg), ['net.mid', 'org.zed'], 'an app no longer installed drops out');
});

test('Most Used puts the apps opened most first', async () => {
  const c = homeContext('android', ON);
  await tick();
  await c.homeMode.loadApps();
  await c.homeMode.openApp('org.zed');
  await c.homeMode.openApp('org.zed');
  await c.homeMode.openApp('net.mid');
  await c.homeMode.toggleSort();
  assert.equal(c.homeMode.sortBy(), 'used');
  assert.deepEqual(c.homeMode.apps().all.map((a) => a.name), ['Zed', 'Middle', 'Alpha']);
});

test('X pins an app and X again unpins it', async () => {
  const c = homeContext('android', ON);
  await tick();
  await c.homeMode.togglePin('com.alpha');
  assert.deepEqual([...c.homeMode.pins()], ['com.alpha']);
  await c.homeMode.togglePin('com.alpha');
  assert.deepEqual([...c.homeMode.pins()], []);
});

test('Home pressed during a game shows it as Now Playing', async () => {
  const c = homeContext('android', ON);
  await tick();
  c.droidPlayed('unleashed');
  c.homeBack(true);
  assert.equal(c.homeMode.playing(), 'unleashed');
});

test('Coming back any other way means the game was closed', async () => {
  const c = homeContext('android', ON);
  await tick();
  c.droidPlayed('unleashed');
  c.homeBack(true);
  c.homeBack(false);
  assert.equal(c.homeMode.playing(), null);
});

test('Home pressed with no game opened shows no Now Playing', async () => {
  const c = homeContext('android', ON);
  await tick();
  c.homeBack(true);
  assert.equal(c.homeMode.playing(), null);
});

test('Close Game opens the game\'s Android page and clears Now Playing', async () => {
  const c = homeContext('android', ON);
  await tick();
  c.droidPlayed('unleashed');
  c.homeBack(true);
  c.homeMode.closeGame('unleashed');
  assert.deepEqual(plain(c.calls.find((x) => x[1] === 'panel')[2]), { kind: 'appinfo', pkg: 'com.dev.unleashed' });
  assert.equal(c.homeMode.playing(), null);
});

test('Close Game on an app the player added uses its own package', async () => {
  const c = homeContext('android', ON);
  await tick();
  c.homeMode.closeGame('android:org.emu');
  assert.deepEqual(plain(c.calls.find((x) => x[1] === 'panel')[2]), { kind: 'appinfo', pkg: 'org.emu' });
});

// Big Picture's side: the Apps tab and the Settings section appear only with the switch.
function tabsContext(homeOn) {
  const c = vm.createContext({ S: { settings: { ui: {} } }, N_: (s) => s });
  c.window = c;
  c.homeMode = { on: () => homeOn };
  const tabs = tv.match(/^ {2}const TABS = [^\n]*\n/m)[0];
  const tvTabs = tv.match(/^ {2}const tvTabs = \(\) => \{[^]*?^ {2}\};\n {2}const homeOn = [^\n]*\n/m)[0];
  vm.runInContext(tabs + tvTabs + 'this.tvTabs = tvTabs;', c);
  return c;
}

test('Big Picture has an Apps tab before Settings only while it\'s the home screen', () => {
  assert.deepEqual(tabsContext(false).tvTabs().map((x) => x[0]).includes('apps'), false);
  const keys = tabsContext(true).tvTabs().map((x) => x[0]);
  assert.equal(keys[keys.length - 2], 'apps');
  assert.equal(keys[keys.length - 1], 'settings');
});

function rowsContext(supported, on, ui = {}) {
  const c = vm.createContext({ S: { settings: { ui } }, t: (s) => s, N_: (s) => s, esc: String });
  c.window = c;
  c.homeMode = { supported: () => supported, on: () => on };
  c.homeOn = () => on;
  vm.runInContext(fn(tv, 'homeRows', '  '), c);
  return c;
}

test('Settings shows only the switch while it\'s off', () => {
  const html = rowsContext(true, false).homeRows((n) => `<h3>${n}</h3>`);
  assert.match(html, /Use as Home Screen/);
  assert.match(html, /aria-checked="false"/);
  assert.doesNotMatch(html, /Start On/);
});

test('Settings shows Start On and Status Icons once it\'s on', () => {
  const html = rowsContext(true, true, { home_start: 'library' }).homeRows((n) => `<h3>${n}</h3>`);
  assert.match(html, /Start On/);
  assert.match(html, /<span class="on">Library<\/span>/);
  assert.match(html, /Status Icons/);
});

test('Home\'s Y hint says Close Game only on the game that\'s open behind the launcher', () => {
  const c = vm.createContext({ TV: { hero: 'unleashed' }, t: (s) => s });
  let open = null;
  c.homePlaying = () => open;
  vm.runInContext(fn(tv, 'homeHints', '  '), c);
  const y = () => c.homeHints().find((h) => h[0] === 'Y')[1];
  assert.equal(y(), 'Game page');
  open = 'unleashed';
  assert.equal(y(), 'Close Game');
  c.TV.hero = 'sm64';
  assert.equal(y(), 'Game page');
});

// ---------- the phone's own Big Picture (phone.js) ----------
const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const pline = (start) => phone.split('\n').find((l) => l.startsWith(start)) + '\n';

function bpTabsCtx(home) {
  const c = vm.createContext({ N_: (s) => s, bp: { tab: 0 } });
  c.homeScreen = () => home;
  vm.runInContext(pline('  const BP_TABS = ') + pline('  const bpTabs = ') + pline('  const bpTabKey = ') + pline('  const bpTabOf = ') + 'this.bpTabs = bpTabs; this.bpTabKey = bpTabKey; this.bpTabOf = bpTabOf;', c);
  return c;
}

test('the phone\'s Big Picture gets Apps before Settings only while it\'s the home screen', () => {
  assert.equal(bpTabsCtx(false).bpTabs().some((x) => x[0] === 'apps'), false);
  const keys = bpTabsCtx(true).bpTabs().map((x) => x[0]);
  assert.deepEqual(plain(keys.slice(-2)), ['apps', 'settings']);
  // A section kept from before the switch went off falls back to Home.
  const c = bpTabsCtx(false);
  c.bp.tab = 99;
  assert.equal(c.bpTabKey(), 'home');
});

function statusCtx(stat, show = true, home = true) {
  const c = vm.createContext({ esc: String, t: (s) => s, tf: (s, o) => s.replace('{pct}', o.pct), ic: (n) => `[${n}]`, glyph: (n) => `<${n}>`, bp: { pad: false }, curLocale: () => 'en', timeOpts: (o) => o });
  c.homeScreen = () => home;
  c.window = { homeMode: { stat: () => stat, showStatus: () => show } };
  vm.runInContext(fn(phone, 'hmStatus', '  ') + fn(phone, 'batIcon', '  '), c);
  return c.hmStatus();
}

test('its top bar shows Wi-Fi, battery and the time, and opens the Quick Menu', () => {
  const html = statusCtx({ wifi: true, battery: 82 });
  assert.match(html, /data-bp="hmquick"/);
  assert.match(html, /\[wifi\]/);
  assert.match(html, /82%/);
  assert.match(html, /<span class="t">/);
  assert.match(statusCtx({ offline: true, battery: 5 }), /\[wifiOff\]/);
  // Status Icons off: the time alone. Not the home screen: nothing.
  assert.doesNotMatch(statusCtx({ wifi: true, battery: 82 }, false), /82%/);
  assert.equal(statusCtx({ wifi: true }, true, false), '');
});

test('Home opens the phone\'s Big Picture from the phone layout, and goes to its Home in it', () => {
  const src = phone.slice(phone.indexOf('  window.phoneHomeGo = () => {'), phone.indexOf('  window.phoneOn = '));
  const run = (bp, sheet = false) => {
    const did = [];
    const c = vm.createContext({ window: {}, P: { on: true, sheet }, bp, bpEnter: (p) => did.push('enter:' + p), closeSheet: () => did.push('sheet'), bpBack: () => did.push('back'), bpTab: (i) => did.push('tab:' + i) });
    vm.runInContext(src, c);
    c.window.phoneHomeGo();
    return did;
  };
  assert.deepEqual(run(null), ['enter:false']);
  assert.deepEqual(run({ tab: 2 }, true), ['sheet']);
  assert.deepEqual(run({ tab: 2, game: 'sonic' }), ['back']);
  assert.deepEqual(run({ tab: 3 }), ['tab:0']);
  assert.deepEqual(run({ tab: 0 }), []);
});

test('phone Big Picture Home shows the game left open behind the launcher with Resume and Close Game', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.js'), 'utf8');
  assert.match(src, /const now = !full && homeScreen\(\) && window\.homeMode\.playing\(\) === a\.id/);
  assert.match(src, /data-bp="hmresume"[^`]*Resume/);
  assert.match(src, /data-bp="hmclose"[^`]*Close Game/);
  assert.match(src, /phoneHomeRedraw[\s\S]{0,400}bp\.focus = id/);
});

// Coming back to the window asks Android again; the same answer leaves the page alone, so a page
// still sliding in isn't drawn over halfway.
test('The same answer from Android does not draw the page again', async () => {
  const st = { supported: true, on: true, isDefault: true };
  const c = homeContext('android', { state: () => Object.assign({}, st), status: {}, apps: () => ({ apps: APPS.slice() }) });
  await tick();
  let draws = 0;
  c.tvHomeRedraw = () => { draws++; };
  await c.homeMode.refresh();
  assert.equal(draws, 0);
  await c.homeMode.loadApps(true);
  assert.equal(draws, 1);
  await c.homeMode.loadApps(true);
  assert.equal(draws, 1);
  st.isDefault = false;
  await c.homeMode.refresh();
  assert.equal(draws, 2);
});
