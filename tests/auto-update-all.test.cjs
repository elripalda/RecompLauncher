const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const signSrc = [/^const aloneLine = .*$/m, /^const TS_ICON = .*$/m].map((re) => app.match(re)[0]).join('\n');
const helpersSrc = [/^const autoInstall = .*$/m, /^const autoUpdateAll = .*$/m, /^const autoUpSkipped = .*$/m, /^const modsAutoAll = .*$/m, /^const rebuildAll = .*$/m, /^const rebuildSkipped = .*$/m, /^const updateOf = .*$/m, /^const isHeld = .*$/m]
  .map((re) => app.match(re)[0]).join('\n') + '\n' + fn(app, 'autoUpdates') + '\n' + fn(app, 'buildsAloneNote') + '\n' + signSrc + '\n' + fn(app, 'toggleAutoUpdate') + '\n' + fn(app, 'buildsAfterUpdate') + '\n' + fn(app, 'toggleRebuildAfterUpdate');

function settingsContext(settings) {
  const c = vm.createContext({ sponsAccountOff: () => false, onThis: (pc) => pc, shares: () => false, usageText: () => '', statsText: () => '',
    S: {
      os: 'windows', settings, libs: [], library: {}, owned: {},
      ids: { usage: 'usage-id', stats: 'stats-id' }, setTab: 'updates', view: 'settings',
    },
    t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    LANGS: [['en', 'English']], systemLang: () => 'en',
    SET_SECTIONS: [['updates', 'Updates']], SET_ICONS: {}, DL_LIMITS: [0],
    okMark: () => '', portableRow: () => '', geRow: () => '', networkGroup: () => '', selfUpdatesGroup: () => '',
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s) => s,
    homePinned: () => false, ownedGames: () => [], bgMode: () => '', ownBg: () => '', langName: () => 'English',
    svg: () => '', hints: () => '', HEART: '', setClock: () => {},
    parentId: (id) => id, updateIdOf: (id) => id,
  });
  c.window = c;
  c.clockRow = () => ''; c.hideNameItem = () => ''; c.monitorPicked = () => ''; c.monitorName = () => '';
  vm.runInContext(helpersSrc, c);
  return c;
}

// Arrays made inside the sandbox aren't this file's arrays, so they're compared as plain data.
const plain = (x) => JSON.parse(JSON.stringify(x));

// A library of the given games, and a record of what a game's own switch saves.
function switchContext(settings, library) {
  const c = settingsContext(settings);
  c.S.library = library;
  c.calls = [];
  c.invoke = async (command, args) => { c.calls.push({ command, autoUpdate: args.autoUpdate }); return { ...library[args.id], auto_update: args.autoUpdate }; };
  c.saveUi = async (patch) => { c.calls.push({ ui: patch }); c.S.settings.ui = { ...(c.S.settings.ui || {}), ...patch }; };
  c.toast = () => {}; c.render = () => {};
  c.fail = (error) => { throw error; };
  return c;
}

test('Update All Games Automatically is off for settings saved before the switch existed', () => {
  const c = settingsContext({});
  vm.runInContext(fn(app, 'pageSettings'), c);
  assert.match(c.pageSettings(), /aria-checked="false" aria-label="Update All Games Automatically" data-act="toggle" data-k="auto_update_all"/);
});

test('Update All Games Automatically shows as on once the player turns it on', () => {
  const c = settingsContext({ auto_update_all: true });
  vm.runInContext(fn(app, 'pageSettings'), c);
  assert.match(c.pageSettings(), /aria-checked="true" aria-label="Update All Games Automatically" data-act="toggle" data-k="auto_update_all"/);
});

test('Big Picture shows the same Update All Games Automatically switch', () => {
  const c = settingsContext({});
  vm.runInContext(fn(tv, 'pageSettings', '  '), c);
  assert.match(c.pageSettings(), /data-toggle="auto_update_all" data-sw="0"><span class="k">Update All Games Automatically/);
  c.S.settings.auto_update_all = true;
  assert.match(c.pageSettings(), /data-toggle="auto_update_all" data-sw="1"><span class="k">Update All Games Automatically/);
});

test('Update Every Game\'s Mods Automatically is off for settings saved before the switch existed', () => {
  const c = settingsContext({});
  vm.runInContext(fn(app, 'pageSettings'), c);
  assert.match(c.pageSettings(), /aria-checked="false" aria-label="Update Every Game's Mods Automatically" data-act="toggle" data-k="mods_auto_all"/);
});

test('Update Every Game\'s Mods Automatically shows as on once the player turns it on', () => {
  const c = settingsContext({ mods_auto_all: true });
  vm.runInContext(fn(app, 'pageSettings'), c);
  assert.match(c.pageSettings(), /aria-checked="true" aria-label="Update Every Game's Mods Automatically" data-act="toggle" data-k="mods_auto_all"/);
});

test('Big Picture shows the same Update Every Game\'s Mods Automatically switch', () => {
  const c = settingsContext({});
  vm.runInContext(fn(tv, 'pageSettings', '  '), c);
  assert.match(c.pageSettings(), /data-toggle="mods_auto_all" data-sw="0"><span class="k">Update Every Game's Mods Automatically/);
  c.S.settings.mods_auto_all = true;
  assert.match(c.pageSettings(), /data-toggle="mods_auto_all" data-sw="1"><span class="k">Update Every Game's Mods Automatically/);
});

test('a game updates by itself with only its own switch on', () => {
  const c = switchContext({}, { a: { auto_update: true }, b: { auto_update: false } });
  assert.equal(c.autoUpdates('a'), true);
  assert.equal(c.autoUpdates('b'), false);
});

test('every game updates by itself with the Settings switch on', () => {
  const c = switchContext({ auto_update_all: true }, { b: { auto_update: false } });
  assert.equal(c.autoUpdates('b'), true);
});

test('a game turned off in its Manage tab waits, even with the Settings switch on', () => {
  const c = switchContext({ auto_update_all: true, ui: { auto_update_skip: ['b'] } }, { b: { auto_update: false } });
  assert.equal(c.autoUpdates('b'), false);
});

// The Updates card of a game's Manage tab, for a game with neither its own switch nor Pause on.
function manageUpdates(settings, setup) {
  const c = switchContext(settings, { g: { repo: 'dev/hydro', tag: 'v1', auto_update: false } });
  Object.assign(c, { hostName: () => 'GitHub', fmtB: String, heldIds: () => new Set(), twoBuilds: () => null });
  Object.assign(c.S, { easy: new Set(setup ? ['g'] : []), setup: setup ? { g: setup } : {} });
  vm.runInContext(fn(app, 'manageUpdateRows'), c);
  return c.manageUpdateRows('g', c.S.library.g).join('');
}

test('a game whose new release builds again has its own Build Again After Updates switch', () => {
  assert.match(manageUpdates({}, { rebuilds: true }), /aria-checked="false" aria-label="Build Again After Updates" data-act="rebuild-up"/);
  // One without a setup step plays a new release as it comes: no switch.
  assert.doesNotMatch(manageUpdates({}, { rebuilds: false }), /rebuild-up/);
  assert.doesNotMatch(manageUpdates({}), /rebuild-up/);
});

test('with the Settings switch on, the Manage tab shows the game\'s switch on and says why', () => {
  const html = manageUpdates({ auto_update_all: true });
  assert.match(html, /Settings → Updates turns this on for every game\. Off here: this game waits for you\./);
  assert.match(html, /aria-checked="true" aria-label="Update automatically" data-act="auto-up"/);
});

test('with the Settings switch off, the Manage tab shows the game\'s own setting', () => {
  const html = manageUpdates({});
  assert.match(html, /Installs new releases as soon as the launcher finds them\./);
  assert.match(html, /aria-checked="false" aria-label="Update automatically" data-act="auto-up"/);
});

test('a local build never updates by itself, even with the Settings switch on', () => {
  const c = switchContext({ auto_update_all: true }, { l: { local: true, auto_update: true } });
  assert.equal(c.autoUpdates('l'), false);
});

test('with the Settings switch on, a game\'s own switch goes on the skip list and off it again', async () => {
  const c = switchContext({ auto_update_all: true }, { b: { name: 'B', auto_update: false } });
  await c.toggleAutoUpdate('b');
  assert.equal(c.autoUpdates('b'), false);
  await c.toggleAutoUpdate('b');
  assert.equal(c.autoUpdates('b'), true);
  assert.deepEqual(plain(c.calls), [{ ui: { auto_update_skip: ['b'] } }, { ui: { auto_update_skip: [] } }]);
});

test('with the Settings switch on, turning off a game that had its own switch on clears that too', async () => {
  const c = switchContext({ auto_update_all: true }, { a: { name: 'A', auto_update: true } });
  await c.toggleAutoUpdate('a');
  assert.equal(c.autoUpdates('a'), false);
  assert.deepEqual(plain(c.calls), [{ command: 'set_game_options', autoUpdate: false }, { ui: { auto_update_skip: ['a'] } }]);
});

test('with the Settings switch off, a game\'s own switch saves only the game', async () => {
  const c = switchContext({}, { b: { name: 'B', auto_update: false } });
  await c.toggleAutoUpdate('b');
  assert.equal(c.autoUpdates('b'), true);
  assert.deepEqual(plain(c.calls), [{ command: 'set_game_options', autoUpdate: true }]);
});

test('Big Picture\'s game options carry the same switch', () => {
  assert.match(tv, /window\.autoUpdates\(id\); return \{ label: on \? t\('Turn off automatic updates'\) : t\('Update automatically'\)/);
  assert.match(tv, /run: async \(\) => \{ await window\.toggleAutoUpdate\(id\); draw\(true\); \}/);
});

test('the update check starts the updates of games that update by themselves', () => {
  assert.match(fn(app, 'checkUpdates'), /\.filter\(\(id\) => S\.updates\[id\] && autoUpdates\(id\) && !S\.running\.has\(id\)/);
});

test('turning the Settings switch on starts the updates already waiting', async () => {
  const c = settingsContext({});
  const saved = [];
  let checks = 0;
  c.invoke = async (command, args) => saved.push(args.settings.auto_update_all);
  c.render = () => {};
  c.fail = (error) => { throw error; };
  c.checkUpdates = () => { checks += 1; };
  vm.runInContext('let settingsSaving = Promise.resolve(); const renewSupport = () => {};' + fn(app, 'applyEasySkip') + fn(app, 'saveSettings') + fn(app, 'act'), c);
  const toggle = { dataset: { act: 'toggle', k: 'auto_update_all' } };
  await c.act(toggle);
  await c.act(toggle);
  assert.deepEqual(saved, [true, false]);
  assert.equal(checks, 1);
});

test('Big Picture\'s Turn off automatic updates reads in Title Case in English', () => {
  const src = fs.readFileSync(path.join(__dirname, '../ui/titlecase.js'), 'utf8');
  const c = vm.createContext({ sponsAccountOff: () => false, onThis: (pc) => pc, shares: () => false, usageText: () => '', statsText: () => '',
    document: { body: null, documentElement: { lang: 'en' }, addEventListener: () => {} },
    MutationObserver: class { observe() {} },
  });
  c.window = c;
  vm.runInContext(src, c);
  assert.equal(c.titleCase('Turn off automatic updates'), 'Turn Off Automatic Updates');
});

// The update check, with a library of games that all update by themselves. What it started.
function updateCheckContext(uninstalling, needs_files = []) {
  const c = settingsContext({ auto_update_all: true });
  c.S.library = { a: { id: 'a' }, b: { id: 'b' } };
  c.S.running = new Set(); c.S.jobs = {}; c.S.uninstalling = new Set(uninstalling);
  c.S.view = 'downloads'; c.updateCheckRevision = 0;
  c.invoke = async () => ({ updates: { a: 'v2', b: 'v2' }, needs_files });
  c.holdUpdates = () => {}; c.badVersion = () => false; c.redUpdates = async () => new Set(); c.byId = () => ({});
  c.renderSide = () => {}; c.checkModUpdates = () => {}; c.render = () => {}; c.toast = () => {};
  c.updatingLine = () => ''; c.readyLine = () => '';
  c.started = [];
  c.startInstall = async (id) => { c.started.push(id); };
  c.buildsAfterUpdate = () => false;
  vm.runInContext(fn(app, 'checkUpdates') + '\n' + fn(app, 'settingUp') + '\n' + fn(app, 'stillChecked') + '\n' + fn(app, 'updateGame'), c);
  return c;
}

test('a rebuild missing its files waits for a manual update while other games update automatically', async () => {
  const c = updateCheckContext([], ['a']);
  await c.checkUpdates();
  assert.deepEqual(plain(c.started), ['b']);
  assert.equal(c.S.updates.a, 'v2');
  await c.updateGame('a');
  assert.deepEqual(plain(c.started), ['b', 'a']);
});

test('an older check cannot start an update that a newer check held back', async () => {
  const c = updateCheckContext([]);
  c.loadCatalog = async () => {
    c.invoke = async () => ({ updates: { a: 'v2' }, needs_files: ['a'] });
    await c.checkUpdates();
  };
  c.anotherList = () => false;
  assert.equal(await c.checkUpdates(true), 'stale');
  assert.deepEqual(plain(c.started), []);
});

test('the update check leaves a game that\'s being uninstalled alone', async () => {
  const c = updateCheckContext(['b']);
  await c.checkUpdates();
  assert.deepEqual(plain(c.started), ['a']);
});

// Recomp b carries the games b--one and b--two.
const recompOf = (id) => id.split('--')[0];

test('the update check leaves a recomp alone while one of its games is being set up', async () => {
  const c = updateCheckContext([]);
  c.parentId = c.updateIdOf = recompOf;
  c.S.setupJobs = { 'b--two': { step: 'extras' } };
  await c.checkUpdates();
  assert.deepEqual(plain(c.started), ['a']);
});

test('an update waiting its turn doesn\'t start for a game that\'s being uninstalled', async () => {
  const c = updateCheckContext(['a']);
  await c.updateGame('a');
  assert.deepEqual(plain(c.started), []);
});

// Build All Games Again After Updates: a library of games Easy Setup sets up, and what a game's
// own switch saves.
function buildContext(settings, library) {
  const c = switchContext(settings, library);
  c.S.easy = new Set(Object.keys(library));
  c.invoke = async (command, args) => { c.calls.push({ command, rebuild: args.rebuildAfterUpdate }); return { ...library[args.id], rebuild_after_update: args.rebuildAfterUpdate }; };
  return c;
}

test('Settings shows Build All Games Again After Updates, off until the player turns it on', () => {
  const c = settingsContext({});
  vm.runInContext(fn(app, 'pageSettings'), c);
  assert.match(c.pageSettings(), /aria-checked="false" aria-label="Build All Games Again After Updates" data-act="toggle" data-k="rebuild_after_update_all"/);
  c.S.settings.rebuild_after_update_all = true;
  assert.match(c.pageSettings(), /aria-checked="true" aria-label="Build All Games Again After Updates"/);
});

test('Big Picture shows the same Build All Games Again After Updates switch', () => {
  const c = settingsContext({ rebuild_after_update_all: true });
  vm.runInContext(fn(tv, 'pageSettings', '  '), c);
  assert.match(c.pageSettings(), /data-toggle="rebuild_after_update_all" data-sw="1"><span class="k">Build All Games Again After Updates/);
});

test('with both build switches off, a game builds on Play', () => {
  assert.equal(buildContext({}, { a: {} }).buildsAfterUpdate('a'), false);
});

test('a game builds after its update with only its own switch on', () => {
  assert.equal(buildContext({}, { a: { rebuild_after_update: true } }).buildsAfterUpdate('a'), true);
});

test('every game builds after its update with the Settings switch on', () => {
  assert.equal(buildContext({ rebuild_after_update_all: true }, { a: {} }).buildsAfterUpdate('a'), true);
});

test('a game turned off in its Manage tab builds on Play, even with the Settings switch on', () => {
  const c = buildContext({ rebuild_after_update_all: true, ui: { rebuild_after_update_skip: ['a'] } }, { a: {} });
  assert.equal(c.buildsAfterUpdate('a'), false);
});

test('the Settings switch leaves a game Easy Setup doesn\'t set up alone', () => {
  const c = buildContext({ rebuild_after_update_all: true }, { a: {} });
  c.S.easy = new Set();
  assert.equal(c.buildsAfterUpdate('a'), false);
});

test('with the Settings switch on, a game\'s own build switch goes on the skip list and off it again', async () => {
  const c = buildContext({ rebuild_after_update_all: true }, { a: {} });
  await c.toggleRebuildAfterUpdate('a');
  assert.equal(c.buildsAfterUpdate('a'), false);
  await c.toggleRebuildAfterUpdate('a');
  assert.equal(c.buildsAfterUpdate('a'), true);
  assert.deepEqual(plain(c.calls), [{ ui: { rebuild_after_update_skip: ['a'] } }, { ui: { rebuild_after_update_skip: [] } }]);
});

test('with the Settings switch on, turning off a game that had its own build switch on clears that too', async () => {
  const c = buildContext({ rebuild_after_update_all: true }, { a: { rebuild_after_update: true } });
  await c.toggleRebuildAfterUpdate('a');
  assert.equal(c.buildsAfterUpdate('a'), false);
});

test('with the Settings switch off, a game\'s own build switch saves only the game', async () => {
  const c = buildContext({}, { a: {} });
  await c.toggleRebuildAfterUpdate('a');
  assert.deepEqual(plain(c.calls), [{ command: 'set_game_options', rebuild: true }]);
});

test('with the Settings switch on, the Manage tab shows the game\'s build switch on and says why', () => {
  const html = manageUpdates({ rebuild_after_update_all: true }, { rebuilds: true });
  assert.match(html, /On for every game in Settings\. Off here: this game builds when you press Play\./);
  assert.match(html, /aria-checked="true" aria-label="Build Again After Updates" data-act="rebuild-up"/);
});

// Build Again After Updates in a game's Options in Big Picture, for one game that builds.
function buildAgain(settings, rebuilds) {
  const c = buildContext(settings, { a: {} });
  c.S.setup = { a: { rebuilds } };
  c.draw = () => {};
  vm.runInContext(fn(tv, 'buildAgainItem', '  '), c);
  return c;
}

test('Big Picture\'s game options have Build Again After Updates for a game that builds', () => {
  const [item] = buildAgain({}, true).buildAgainItem('a');
  assert.equal(item.label, 'Build Again After Updates');
  assert.equal(item.sub, 'Builds in the background after an update');
});

test('Big Picture\'s game options leave it out for a game that never builds', () => {
  assert.equal(buildAgain({}, false).buildAgainItem('a').length, 0);
});

test('Big Picture\'s game options turn it off for one game while Settings has it on', async () => {
  const c = buildAgain({ rebuild_after_update_all: true }, true);
  assert.equal(c.buildAgainItem('a')[0].label, 'Turn Off Building After Updates');
  await c.buildAgainItem('a')[0].run();
  assert.equal(c.buildAgainItem('a')[0].label, 'Build Again After Updates');
});

test('two games\' build switches turned off at once both stay off', async () => {
  const c = buildContext({ rebuild_after_update_all: true }, { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } });
  let saveA;
  c.invoke = (command, args) => (args.id === 'a' ? new Promise((done) => { saveA = () => done({}); }) : Promise.resolve({}));
  const first = c.toggleRebuildAfterUpdate('a');
  await c.toggleRebuildAfterUpdate('b');
  saveA();
  await first;
  assert.equal(c.buildsAfterUpdate('a'), false);
  assert.equal(c.buildsAfterUpdate('b'), false);
});

// The line at the Settings switch while both are on. How the desktop and Big Picture draw it.
const ALONE = 'Update All Games Automatically is on too, so a big build can start by itself while you\'re doing something else.';
const DESKTOP_LINE = `</svg>${ALONE}</p>`;
const TV_LINE = `data-note="${ALONE}"`;
// On the updates switch it names the build one.
const TV_UPDATES_LINE = TV_LINE.replace('Update All Games Automatically', 'Build All Games Again After Updates');
const FOUR = [[false, false], [true, false], [false, true], [true, true]];

test('Settings says a build can start by itself only with both switches on', () => {
  for (const [updates, builds] of FOUR) {
    const c = settingsContext({ auto_update_all: updates, rebuild_after_update_all: builds });
    vm.runInContext(fn(app, 'pageSettings'), c);
    assert.equal(c.pageSettings().includes(DESKTOP_LINE), updates && builds, `updates ${updates}, builds ${builds}`);
  }
});

test('Big Picture says a build can start by itself only with both switches on', () => {
  for (const [updates, builds] of FOUR) {
    const c = settingsContext({ auto_update_all: updates, rebuild_after_update_all: builds });
    vm.runInContext(fn(tv, 'pageSettings', '  '), c);
    assert.equal(c.pageSettings().includes(TV_LINE), updates && builds, `updates ${updates}, builds ${builds}`);
    assert.equal(c.pageSettings().includes(TV_UPDATES_LINE), updates && builds, `updates ${updates}, builds ${builds}`);
  }
});

test('the line stands at the build switch, right after the updates one', () => {
  const c = settingsContext({ auto_update_all: true, rebuild_after_update_all: true });
  vm.runInContext(fn(app, 'pageSettings'), c);
  const order = (html, marks) => marks.map((m) => html.indexOf(m));
  const desktop = order(c.pageSettings(), ['data-k="auto_update_all"', DESKTOP_LINE, 'data-k="rebuild_after_update_all"', 'data-k="mods_auto_all"']);
  assert.deepEqual(desktop, [...desktop].sort((a, b) => a - b));
  vm.runInContext(fn(tv, 'pageSettings', '  '), c);
  const big = order(c.pageSettings(), ['data-toggle="auto_update_all"', TV_UPDATES_LINE, 'data-toggle="rebuild_after_update_all"', TV_LINE, 'data-toggle="mods_auto_all"']);
  assert.deepEqual(big, [...big].sort((a, b) => a - b));
});

// The panel beside Big Picture's settings, for the switch the focus is on.
function panelFor(note) {
  const panel = { dataset: {}, classList: { remove() {}, add() {}, toggle() {} }, querySelector: () => null };
  const label = { firstChild: { textContent: 'Build All Games Again After Updates' } };
  const el = { dataset: { key: 's:rebuild_after_update_all', sw: '1', ...(note ? { note } : {}) }, closest: () => true };
  const parts = { '#tv-setpanel': panel, '.k': label, small: { textContent: 'What it does' } };
  const c = vm.createContext({ $: (sel) => parts[sel] || null, $$: () => [], root: {}, TV: {}, S: { setup: {} }, t: (s) => s, esc: String, svg: () => '', setView: () => true, window: {} });
  vm.runInContext(signSrc, c);
  vm.runInContext(fn(tv, 'setPanel', '  '), c);
  c.setPanel(el);
  return panel.innerHTML;
}

test('Big Picture\'s panel shows the line in full after what the switch does', () => {
  assert.match(panelFor(ALONE), /<p>What it does<\/p><p class="set-note sign-line"><svg/);
  assert.ok(panelFor(ALONE).endsWith(`</svg>${ALONE}</p>`));
});

test('the warning sign in front of the line is decoration for screen readers, on the desktop and in Big Picture', () => {
  const c = settingsContext({ auto_update_all: true, rebuild_after_update_all: true });
  vm.runInContext(fn(app, 'pageSettings'), c);
  const sign = /sign-line"><svg [^>]*aria-hidden="true">/;
  assert.match(c.pageSettings(), sign);
  assert.match(panelFor(ALONE), sign);
});

test('Big Picture\'s panel adds nothing to a switch without the line', () => {
  assert.ok(panelFor('').endsWith('<p>What it does</p>'));
});

test('Big Picture on Android has no build switch: nothing is built there', () => {
  const c = settingsContext({ auto_update_all: true, rebuild_after_update_all: true });
  c.S.os = 'android';
  c.touchHere = () => false;
  vm.runInContext(fn(tv, 'pageSettings', '  '), c);
  const html = c.pageSettings();
  assert.ok(html.includes('data-toggle="auto_update_all"'));
  assert.ok(!html.includes('data-toggle="rebuild_after_update_all"'));
  assert.ok(!html.includes('data-note'));
});

// The page as drawn after each press, through the real handler that takes the press.
function pressContext() {
  const c = settingsContext({});
  c.invoke = async () => {};
  c.fail = (error) => { throw error; };
  c.checkUpdates = () => {}; c.sfx = () => {}; c.TV = {};
  c.pages = [];
  c.render = c.draw = () => {};
  vm.runInContext('let settingsSaving = Promise.resolve(); const renewSupport = () => {};' + fn(app, 'applyEasySkip') + fn(app, 'saveSettings'), c);
  return c;
}
const BOTH_ORDERS = [['auto_update_all', 'rebuild_after_update_all'], ['rebuild_after_update_all', 'auto_update_all']];

test('on the desktop the line comes with the second switch and goes with either, in both orders', async () => {
  for (const [first, second] of BOTH_ORDERS) {
    const c = pressContext();
    vm.runInContext(fn(app, 'pageSettings') + fn(app, 'act'), c);
    c.render = () => c.pages.push(c.pageSettings().includes(DESKTOP_LINE));
    for (const k of [first, second, first, first, second]) await c.act({ dataset: { act: 'toggle', k } });
    assert.deepEqual(c.pages, [false, true, false, true, false], `${first} first`);
  }
});

test('in Big Picture the line comes with the second switch and goes with either, in both orders', async () => {
  for (const [first, second] of BOTH_ORDERS) {
    const c = pressContext();
    vm.runInContext(fn(tv, 'pageSettings', '  ') + fn(tv, 'activate', '  '), c);
    c.draw = () => c.pages.push(c.pageSettings().includes(TV_LINE));
    for (const toggle of [first, second, first, first, second]) await c.activate({ dataset: { toggle }, closest: () => null, matches: () => false });
    assert.deepEqual(c.pages, [false, true, false, true, false], `${first} first`);
  }
});

test('with both Settings switches on, the update check leaves a game being set up alone', async () => {
  const c = updateCheckContext([]);
  c.S.settings.rebuild_after_update_all = true;
  c.S.easy = new Set(['a', 'b']);
  c.S.setupJobs = { b: { step: 'extras' } };
  await c.checkUpdates();
  assert.deepEqual(plain(c.started), ['a']);
});
