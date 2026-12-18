const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Mods that update by themselves: the two switches, what goes in on its own, and when it waits.
// The real functions from app.js and tv.js run against small stand-ins.
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const rules = [line('modsAutoAll'), line('modsAutoSkipped'), fn(app, 'modsAuto'), fn(app, 'modsAutoSub')].join('\n');
const runner = [
  fn(app, 'modsBlocked'), fn(app, 'modsBusyHere'), line('modWorkStart'), line('modWorkEnd'),
  line('modAutoRuns'), line('modAutoTried'), line('autoModKey'), app.match(/^const MOD_REFUSALS = \[[^]*?\];$/m)[0],
  ...['autoUpdateMods', 'modsFreeAgain', 'autoModRun', 'autoModPicks', 'autoModOne', 'autoModLine'].map((n) => fn(app, n)),
].join('\n');

const cool = { full: 'A-Cool', name: 'Cool', version: '1.0.0' };
const lib = { full: 'B-Lib', name: 'Lib', version: '2.0.0', needed: true };

function state(over = {}) {
  return {
    settings: { mods_auto_all: false, ui: {} },
    library: { g: { id: 'g', name: 'G', mods_auto: true } },
    mods: { g: { installed: [cool, lib] } },
    modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 }, 'B-Lib': { version: '2.1.0', file: 0 } } },
    running: new Set(), jobs: {}, setupJobs: {}, uninstalling: new Set(), view: 'home',
    ...over,
  };
}

// The automatic run with what it calls written down. `install(cmd, args)`: what the core answers.
function autoRun(S = state(), install) {
  const did = { invoked: [], toasts: [], reloads: 0 };
  const modWork = {};
  const answer = install || (async (cmd, args) => [{ full: args.full, name: args.full === 'A-Cool' ? 'Cool' : 'Lib', version: S.modUpd.g[args.full].version }]);
  const stubs = {
    S, modWork, modBusy: {}, modProg: {}, window: {}, t: (s) => s, tf, parentId: (id) => id, refreshGame() {},
    loadMods: async () => {}, loadModUpdates: async () => { did.reloads++; },
    invoke: async (cmd, args) => { did.invoked.push([cmd, args]); return answer(cmd, args); },
    toast: (s) => did.toasts.push(s),
  };
  const api = new Function(...Object.keys(stubs), `${rules}; ${runner}; return { autoUpdateMods, modsFreeAgain, modAutoTried, modWork: () => modWork };`)(...Object.values(stubs));
  return { ...api, did };
}

// modsAuto for one game, with these settings and this game record.
function autoFor(settings, g) {
  const S = { settings, library: g ? { g } : {} };
  return new Function('S', 't', `${rules}; return modsAuto('g');`)(S, (s) => s);
}

test('a game whose own switch is on updates its mods', () => {
  assert.equal(autoFor({ ui: {} }, { mods_auto: true }), true);
});

test('Settings turns it on for a game with its own switch off', () => {
  assert.equal(autoFor({ mods_auto_all: true, ui: {} }, {}), true);
});

test('a game on the skip list waits while Settings has it on', () => {
  assert.equal(autoFor({ mods_auto_all: true, ui: { mods_auto_skip: ['g'] } }, {}), false);
});

test('with both switches off, mods wait', () => {
  assert.equal(autoFor({ ui: {} }, {}), false);
});

test('a game that is not installed never updates its mods by itself', () => {
  assert.equal(autoFor({ mods_auto_all: true, ui: {} }, null), false);
});

// toggleModsAuto with what it saves written down.
async function toggle(S) {
  const did = { options: [], ui: [] };
  const stubs = {
    S, window: {}, t: (s) => s, render() {}, fail: (e) => { throw e; }, autoUpdateMods() {},
    invoke: async (cmd, args) => { did.options.push(args); return { ...S.library.g, mods_auto: args.modsAuto }; },
    saveUi: async (patch) => { did.ui.push(patch); },
  };
  const run = new Function(...Object.keys(stubs), `${rules}; ${fn(app, 'toggleModsAuto')}; return toggleModsAuto;`)(...Object.values(stubs));
  await run('g');
  return did;
}

test('turning a game on with Settings off sets its own switch', async () => {
  const did = await toggle(state({ library: { g: { id: 'g', name: 'G' } } }));
  assert.deepEqual(did.options, [{ id: 'g', args: null, modsAuto: true }]);
  assert.deepEqual(did.ui, []);
});

test('turning a game off while Settings has it on puts it on the skip list', async () => {
  const did = await toggle(state({ settings: { mods_auto_all: true, ui: {} }, library: { g: { id: 'g', name: 'G' } } }));
  assert.deepEqual(did.options, []);
  assert.deepEqual(did.ui, [{ mods_auto_skip: ['g'] }]);
});

test('the newer versions go in one at a time, the way Update puts them in', async () => {
  const run = autoRun();
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, [
    ['mod_install', { id: 'g', full: 'A-Cool', update: true }],
    ['mod_install', { id: 'g', full: 'B-Lib', update: true }],
  ]);
});

test('the mods updated are told in one note for the game', async () => {
  const run = autoRun();
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.toasts, ['Updated 2 mods of G.']);
});

test('a single mod updated is named with its new version', async () => {
  const run = autoRun(state({ modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } }));
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.toasts, ['Updated Cool to 1.1.0.']);
});

test('after the run, the mods and their updates are looked at again', async () => {
  const run = autoRun();
  await run.autoUpdateMods('g');
  assert.equal(run.did.reloads, 1);
});

test('a GameBanana mod with one newer file installs that file', async () => {
  const gb = { full: 'gb:7', name: 'Skin', version: '1' };
  const S = state({ mods: { g: { installed: [gb] } }, modUpd: { g: { 'gb:7': { version: 'v2', file: 42 } } } });
  const run = autoRun(S, async () => ({ ...gb, version: 'v2' }));
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, [['gb_install', { id: 'g', modId: 7, fileId: 42, variant: null }]]);
});

test('a GameBanana mod with several newer files waits for the player to pick', async () => {
  const gb = { full: 'gb:7', name: 'Skin', version: '1' };
  const S = state({ mods: { g: { installed: [gb] } }, modUpd: { g: { 'gb:7': { version: 'v3', file: 0 } } } });
  const run = autoRun(S);
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, []);
});

test('nothing goes in while the game runs', async () => {
  const run = autoRun(state({ running: new Set(['g']) }));
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, []);
});

test('nothing goes in while the game sets up', async () => {
  const run = autoRun(state({ setupJobs: { g: {} } }));
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, []);
});

test('nothing goes in while another mod of the game is busy', async () => {
  const run = autoRun();
  run.modWork().g = 1;
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, []);
});

test('nothing goes in with the switch off', async () => {
  const run = autoRun(state({ library: { g: { id: 'g', name: 'G' } } }));
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, []);
});

test('a failed update says nothing and is not tried again on the next answer', async () => {
  const S = state({ modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
  const run = autoRun(S, async () => { throw new Error('Thunderstore answered 500'); });
  await run.autoUpdateMods('g');
  await run.autoUpdateMods('g');
  assert.equal(run.did.invoked.length, 1);
  assert.deepEqual(run.did.toasts, []);
});

test('a failed update gets another go once the tried list is cleared by the update check', async () => {
  const S = state({ modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
  const run = autoRun(S, async () => { throw new Error('Thunderstore answered 500'); });
  await run.autoUpdateMods('g');
  run.modAutoTried.clear();
  await run.autoUpdateMods('g');
  assert.equal(run.did.invoked.length, 2);
});

test('a second answer while a run is under way starts no second run', async () => {
  const run = autoRun();
  await Promise.all([run.autoUpdateMods('g'), run.autoUpdateMods('g')]);
  assert.equal(run.did.invoked.length, 2);
});

test('the check for updates clears the failed ones first', () => {
  assert.match(fn(app, 'checkModUpdates'), /modAutoTried\.clear\(\)[^]*loadModUpdates/);
});

test('a fresh answer about a game\'s mods starts its automatic run', () => {
  assert.match(fn(app, 'loadModUpdates'), /autoUpdateMods\(id\);\n}$/);
});

// The game's own switch row on the desktop Mods tab.
function desktopRow(S) {
  const stubs = { S, t: (s) => s, esc };
  return new Function(...Object.keys(stubs), `${rules}; ${fn(app, 'modsAutoRow')}; return modsAutoRow('g');`)(...Object.values(stubs));
}

test('desktop: the switch shows the game is on and says what it does', () => {
  const html = desktopRow(state());
  assert.match(html, /aria-checked="true"[^>]*data-act="mods-auto" data-id="g"/);
  assert.match(html, /New versions of this game&#39;s mods|New versions of this game's mods/);
});

test('desktop: with Settings on, the switch says Settings covers every game', () => {
  const html = desktopRow(state({ settings: { mods_auto_all: true, ui: {} }, library: { g: { id: 'g' } } }));
  assert.match(html, /On for every game in Settings/);
});

// The same switch as the last row of Big Picture's Mods page.
function tvRow(S) {
  const stubs = { S, t: (s) => s, esc };
  return new Function(...Object.keys(stubs), `${rules}; ${fn(tv, 'tvModsAutoRow', '  ')}; return tvModsAutoRow('g');`)(...Object.values(stubs));
}

test('Big Picture: the switch is a row A presses, showing the game is on', () => {
  const html = tvRow(state());
  assert.match(html, /data-mods-auto="g"/);
  assert.match(html, /class="switch" aria-checked="true"/);
});

test('Big Picture: the page puts the switch last when the game takes mods from a store', () => {
  assert.match(fn(tv, 'pageMods', '  '), /<div class="tv-list">\$\{list\}<\/div>\$\{src && S\.library\[id\] \? tvModsAutoRow\(id\) : ''\}/);
});

test('both Settings pages have Update Every Game\'s Mods Automatically', () => {
  assert.match(app, /sw\('mods_auto_all', modsAutoAll\(\)/);
  assert.match(tv, /sw\('mods_auto_all', t\('Update Every Game\\'s Mods Automatically'\)/);
});

// Lets the runs started without being waited for (by the game listener) finish.
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

// The window's real listener for a game starting and closing, with the automatic run behind it.
function gameListener(S, run) {
  let heard = null;
  const stubs = {
    S, T: { event: { listen: (name, f) => { heard = f; } } },
    document: { body: { classList: { add() {}, remove() {}, toggle() {} } } },
    crashModal() {}, enjoyAsk() {}, setTimeout() {}, forgetLooks() {}, forgetSetup() {}, loadSetup() {},
    refreshState: async () => {}, render() {}, accountId: () => null, playSync: async () => false,
    modsFreeAgain: run.modsFreeAgain,
  };
  new Function(...Object.keys(stubs), app.match(/^T\.event\.listen\('game', [^]*?^\}\);$/m)[0])(...Object.values(stubs));
  return heard;
}

test('a game that closes starts a run for the updates found while it was running', async () => {
  const S = state({ running: new Set(['g']), shots: {}, setup: {} });
  const run = autoRun(S);
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, []);
  gameListener(S, run)({ payload: { id: 'g', state: 'stopped', code: 0 } });
  await settle();
  assert.equal(run.did.invoked.length, 2);
});

test('a mod refused because the game started is not on the tried list, and goes in once the game closes', async () => {
  const S = state({ modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
  let first = true;
  const run = autoRun(S, async () => {
    if (!first) return [{ ...cool, version: '1.1.0' }];
    first = false;
    S.running.add('g');
    throw 'Close the game first.';
  });
  await run.autoUpdateMods('g');
  assert.equal(run.modAutoTried.size, 0);
  S.running.delete('g');
  run.modsFreeAgain('g');
  await settle();
  assert.equal(run.did.invoked.length, 2);
  assert.deepEqual(run.did.toasts, ['Updated Cool to 1.1.0.']);
});

test('a refusal the core gives before the window knows the game is busy is not a failure either', async () => {
  const S = state({ modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
  const run = autoRun(S, async () => { throw 'Wait until the mod finishes going in or coming out, then try again.'; });
  await run.autoUpdateMods('g');
  assert.equal(run.modAutoTried.size, 0);
});

// The window tells a refusal from a failure by the core's own words: reworded in lib.rs, a refusal
// would quietly count as a failure again.
test('every refusal the window knows is said in those words by the core', () => {
  const core = fs.readFileSync(path.join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
  const refusals = new Function(`${app.match(/^const MOD_REFUSALS = \[[^]*?\];$/m)[0]}; return MOD_REFUSALS;`)();
  for (const text of refusals) assert.ok(core.includes(JSON.stringify(text)), `lib.rs doesn't say ${text}`);
});
