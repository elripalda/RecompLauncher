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
  line('modAutoRuns'), line('modAutoTried'), line('autoModKey'), line('modNeedsPlayer'), app.match(/^const MOD_REFUSALS = \[[^]*?\];$/m)[0],
  ...['autoUpdateMods', 'modsFreeAgain', 'autoModRun', 'autoModPicks', 'autoModOne', 'autoModLine', 'checkModUpdates'].map((n) => fn(app, n)),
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

// The automatic run with the installs it asks stores.js for written down. `install(cmd, args)`: what an install answers.
// `hooks.onLoad(id)`: what a fresh answer about a game's mods does (loadModUpdates), when set.
function autoRun(S = state(), install) {
  const did = { invoked: [], toasts: [], reloads: 0, redraws: 0 };
  const modWork = {}, modBusy = {}, hooks = {};
  const answer = install || (async (cmd, args) => [{ full: args.full, name: args.full === 'A-Cool' ? 'Cool' : 'Lib', version: S.modUpd.g[args.full].version }]);
  const stubs = {
    S, modWork, modBusy, modProg: {}, window: {}, t: (s) => s, tf, parentId: (id) => id, refreshGame: () => { did.redraws++; },
    loadMods: async () => {}, loadModUpdates: async (id) => { did.reloads++; if (hooks.onLoad) await hooks.onLoad(id); },
    tsInstall: async (id, full, update, ask) => { const args = { id, full, update, ask }; did.invoked.push(['tsInstall', args]); return answer('tsInstall', args); },
    gbFileOf: async (id, modId, fileId) => ({ d: { id: Number(modId) }, file: { id: fileId } }),
    gbInstall: async (id, d, file, variant, ask) => { const args = { id, modId: d.id, fileId: file.id, variant, ask }; did.invoked.push(['gbInstall', args]); return answer('gbInstall', args); },
    toast: (s) => did.toasts.push(s),
  };
  const api = new Function(...Object.keys(stubs), `${rules}; ${runner}; return { autoUpdateMods, modsFreeAgain, checkModUpdates, modAutoTried, modWork: () => modWork };`)(...Object.values(stubs));
  return { ...api, did, modBusy, hooks };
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
    ['tsInstall', { id: 'g', full: 'A-Cool', update: true, ask: false }],
    ['tsInstall', { id: 'g', full: 'B-Lib', update: true, ask: false }],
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
  assert.deepEqual(run.did.invoked, [['gbInstall', { id: 'g', modId: 7, fileId: 42, variant: null, ask: false }]]);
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

test('a failed update gets another go at the next update check', async () => {
  const S = state({ modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
  const run = autoRun(S, async () => { throw new Error('Thunderstore answered 500'); });
  await run.autoUpdateMods('g');
  run.hooks.onLoad = (id) => run.autoUpdateMods(id);
  await run.checkModUpdates();
  assert.equal(run.did.invoked.length, 2);
});

test('turning the switch off mid-run lets the mod going in finish and starts no other', async () => {
  const S = state();
  const run = autoRun(S, async (cmd, args) => { S.library.g.mods_auto = false; return [{ ...cool, version: '1.1.0' }]; });
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked.map(([, a]) => a.full), ['A-Cool']);
});

test('a row stops saying Updating once a failed update is over', async () => {
  const S = state({ view: 'game', arg: 'g', modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
  const run = autoRun(S, async () => { throw new Error('Thunderstore answered 500'); });
  await run.autoUpdateMods('g');
  assert.deepEqual(run.modBusy, {});
  assert.equal(run.did.redraws, 2, 'once as it starts, once as it ends');
});

test('a second answer while a run is under way starts no second run', async () => {
  const run = autoRun();
  await Promise.all([run.autoUpdateMods('g'), run.autoUpdateMods('g')]);
  assert.equal(run.did.invoked.length, 2);
});

test('a fresh answer about a game\'s mods starts its automatic run', async () => {
  const started = [];
  const S = { modUpd: {}, mods: { g: { installed: [cool] } }, view: 'home' };
  const stubs = { S, window: {}, refreshGame() {}, autoUpdateMods: (id) => started.push(id), storeUpdates: async () => ({ found: { 'A-Cool': { version: '1.1.0', file: 0 } }, failed: [] }) };
  const src = `${line('modUpdAsk')}; ${line('modUpdRetry')}; ${fn(app, 'stillNewer')}; ${fn(app, 'loadModUpdates')}; return loadModUpdates;`;
  const load = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  await load('g', true);
  assert.deepEqual(started, ['g']);
});

test('a store that does not answer starts no automatic run', async () => {
  const started = [];
  const S = { modUpd: {}, mods: { g: { installed: [cool] } }, view: 'home' };
  const stubs = { S, window: {}, refreshGame() {}, autoUpdateMods: (id) => started.push(id), storeUpdates: async () => { throw new Error('offline'); } };
  const src = `${line('modUpdAsk')}; ${line('modUpdRetry')}; ${fn(app, 'stillNewer')}; ${fn(app, 'loadModUpdates')}; return loadModUpdates;`;
  const load = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  await load('g', true);
  assert.deepEqual(started, []);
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

// Big Picture's whole Mods page for game `g`, drawn by the real pageMods.
function tvPage(S) {
  const shared = ['modStore', 'modStoreChoices', 'modsInOrder', 'modLine', 'modBusyWord', 'modsBlocked', 'modsBusyHere'].map((n) => fn(app, n)).concat(line('modNewer'), line('MOD_STORE_PLUGIN')).join('\n');
  const stubs = {
    S, parentId: String, MI: { file: '', bin: '' }, modWork: {}, modBusy: {}, modProg: {}, t: String, tf: String, esc, byId: () => ({ id: 'g', name: 'G' }),
    loadMods() {}, loadModList() {}, gbLoad() {}, gbState: () => ({ mods: [], tried: true }), backdrop: () => '', gameBar: () => '', region: String, pageHead: () => '', hints: () => '', media: String, fmtN: String,
    storePlugin: () => true, storeName: String, storesUnchecked: () => [],
  };
  const src = `${rules}; ${shared}; ${fn(tv, 'tvModsAutoRow', '  ')}; ${fn(tv, 'pageMods', '  ')}; return pageMods('g');`;
  return new Function(...Object.keys(stubs), src)(...Object.values(stubs));
}
const tvState = (over = {}) => state({ mods: { g: { community: 'x', gamebanana: 0, installed: [cool] } }, modSrc: {}, modList: { g: { list: [{ full: 'C-Other', name: 'Other', owner: 'o', downloads: 1, desc: '' }] } }, modUpd: {}, ...over });

test('Big Picture: the switch is the page\'s last row when the game takes mods from a store', () => {
  const html = tvPage(tvState());
  assert.ok(html.indexOf('data-mods-auto="g"') > html.indexOf('data-mod="C-Other"'));
});

test('Big Picture: a game that is not installed has no switch', () => {
  assert.doesNotMatch(tvPage(tvState({ library: {} })), /data-mods-auto/);
});

// Lets the runs started without being waited for (by the game listener) finish.
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

// The window's real listener for a game starting and closing, with the automatic run behind it.
function gameListener(S, run) {
  let heard = null;
  const stubs = {
    S, T: { event: { listen: (name, f) => { heard = f; } } },
    document: { body: { classList: { add() {}, remove() {}, toggle() {} } } },
    crashModal() {}, enjoyAsk() {}, afterStop() {}, setTimeout() {}, forgetLooks() {}, forgetSetup() {}, loadSetup() {},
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

test('a mod refused while the saves are checked is tried again later', async () => {
  const S = state({ modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
  const run = autoRun(S, async () => { throw 'The game is starting or its saves are being checked. Try again in a moment.'; });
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

// keepOut with the core's settings arriving through refreshState, and what it saves written down.
async function keepOutWith(held, core) {
  const saves = [];
  const S = { settings: { ui: held } };
  const stubs = {
    S, refreshState: async () => { S.settings = { ui: core }; }, foundOnly: () => false, saved: () => ({}),
    saveUi: async (patch) => saves.push({ ...S.settings.ui, ...patch }),
  };
  const keepOut = new Function(...Object.keys(stubs), `${fn(app, 'keepOut')}; return keepOut;`)(...Object.values(stubs));
  await keepOut('g');
  return saves;
}

test('removing a game saves the settings the core holds, so its skip mark stays gone', async () => {
  const saves = await keepOutWith({ mods_auto_skip: ['g'] }, { mods_auto_skip: [] });
  assert.deepEqual(saves[0].mods_auto_skip, []);
});

// moveGame with the core's answer to move_game and the player's answer to the question.
async function moveWith(move, answer) {
  const freed = [];
  const stubs = {
    S: { library: { g: { name: 'G', path: '/old/g' } } }, invoke: move, ask: async () => answer,
    t: (s) => s, tf, esc, toast: () => {}, modsFreeAgain: (id) => freed.push(id),
  };
  const moveGame = new Function(...Object.keys(stubs), `${fn(app, 'moveGame')}; return moveGame;`)(...Object.values(stubs));
  const moved = await moveGame('g', '/new');
  return { moved, freed };
}

test('mod updates that waited for a move start once the game has moved', async () => {
  const { freed } = await moveWith(async () => {}, null);
  assert.deepEqual(freed, ['g']);
});

test('mod updates that waited for a move start once the game plays from the files already there', async () => {
  const move = async (cmd, args) => { if (!args.useThere) throw new Error('SAME_THERE|/new/g'); };
  const { freed } = await moveWith(move, 'use');
  assert.deepEqual(freed, ['g']);
});

test('a move the player cancels starts no mod updates', async () => {
  const move = async () => { throw new Error('SAME_THERE|/new/g'); };
  const { moved, freed } = await moveWith(move, null);
  assert.equal(moved, false);
  assert.deepEqual(freed, []);
});

// #1590: a GameBanana mod whose new file comes in versions to pick from (or isn't laid out the way
// the game reads mods) can't go in by itself. Each try downloads the whole archive again, so it
// isn't tried again at the next check for that version.
for (const answer of ['variants:["Blue","Red"]', 'MOD_LAYOUT|']) {
  test(`an automatic update that answers ${answer.slice(0, 10)} isn't tried again at the next check`, async () => {
    const S = state({ mods: { g: { installed: [cool] } }, modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
    const r = autoRun(S, async () => { throw new Error(answer); });
    await r.autoUpdateMods('g');
    await r.checkModUpdates();
    await r.autoUpdateMods('g');
    assert.equal(r.did.invoked.length, 1);
  });
}

test('a mod that needed the player is tried again once a newer version is out', async () => {
  const S = state({ mods: { g: { installed: [cool] } }, modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } });
  const r = autoRun(S, async () => { throw new Error('variants:["Blue","Red"]'); });
  await r.autoUpdateMods('g');
  S.modUpd.g['A-Cool'] = { version: '1.2.0', file: 0 };
  await r.autoUpdateMods('g');
  assert.equal(r.did.invoked.length, 2);
});

test('a launcher a shortcut started with no window updates no mods by itself', async () => {
  const run = autoRun(state({ noWindow: true }));
  await run.autoUpdateMods('g');
  assert.deepEqual(run.did.invoked, []);
});
