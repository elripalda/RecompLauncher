// Easy Setup's button and Launcher Support go by one answer from the core (game_support), read
// again for a game whenever its installed copy changes. The window's own code runs here, over a
// stand-in for the core that keeps a Library and what each installed release's file says.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), games = read('games.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const installHandler = app.match(/^onInstall\(\(\{ payload: p \}\) => \{[^]*?^\}\);/m)[0];
// Big Picture's main button, and the same thing in its Options sheet.
const tvMain = tv.match(/^ {2}function mainButton\([^]*?^ {2}\}/m)[0];
const tvActs = tv.match(/^ {2}function mainActs\([^]*?^ {2}\}/m)[0] + '\n' + ['playButton', 'actItem'].map((n) => tv.match(new RegExp(`^  const ${n} = .*$`, 'm'))[0]).join('\n');
const tvItem = tv.match(/^ {2}function mainItem\([^]*?^ {2}\}/m)[0];

const EASY = { from: 'folder', easy: true, tag: true };
const NEEDS_COPY = { needs: 'Your copy', status: { ready: false, reason: 'copy' } };
const SET_UP = { needs: 'Your copy', copy: 'D:/game.iso', status: { ready: true } };
const COPY = { path: 'C:/Recomps/odyssey', tag: 'v1.2.0', updated_at: 10 };
const settle = () => new Promise((ok) => setTimeout(ok, 5));

// `catalog`: what the catalog alone says about each game. `disk`: the installed ones, each its
// record, what its own files say (`says`) and Easy Setup's status for it (`setup`).
async function launcher({ catalog = {}, disk = {}, settings = {}, sets = {} } = {}) {
  const core = { catalog, disk, missing: [], sets, asked: [] };
  const did = { toasts: [], opened: [] };
  const answer = (id) => (core.disk[id] && !core.missing.includes(id) ? core.disk[id].says : core.catalog[id]);
  const invoke = async (cmd, args = {}) => {
    core.asked.push([cmd, args.ids || args.id || null]);
    if (cmd === 'get_state') return { os: 'windows', settings, missing: [...core.missing], library: Object.fromEntries(Object.entries(core.disk).map(([id, d]) => [id, { id, name: id, ...d.record }])) };
    if (cmd === 'game_support') {
      const ids = args.ids || [...new Set(Object.keys(core.catalog).concat(Object.keys(core.disk)))];
      return Object.fromEntries(ids.filter(answer).map((id) => [id, answer(id)]));
    }
    if (cmd === 'game_setup') { const [rid, sub] = args.id.split('--'), d = core.disk[rid]; return d ? (sub ? d.games[sub] : d.setup) || null : null; }
    if (cmd === 'game_settings_try') return { settings: core.disk[args.id].setup.settings, changes: args.changes };
    if (cmd === 'recomp_games') return core.sets;
    return null;
  };
  let installed;
  const html = (k) => (...a) => `${k}:${a[1]}`;
  const c = vm.createContext({
    S: { library: {}, settings, jobs: {}, running: new Set(), uninstalling: new Set(), setup: {}, mods: {}, updates: {}, recent: [], updStarting: new Set(), afterUpd: new Set(), updQ: [], buildQ: [], easy: new Set(), easyAll: new Set(), view: 'library', os: 'windows' },
    SU: {}, DLSPD: {}, ENDED: {}, invoke, setTimeout, console,
    window: { tvSoon: () => {} }, document: { body: { classList: { toggle: () => {}, contains: () => false } } },
    t: (s) => s, esc: String, tn: (n, one, many) => many, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    onInstall: (f) => { installed = f; }, toast: (m) => did.toasts.push(m), setupModal: (id) => { did.opened.push(id); },
    render: () => {}, renewOwned: () => {}, refreshGame: () => {}, setClock: () => {}, libraryUnsaved: () => {}, loadNews: () => {}, loadDlHist: () => {}, byId: (id) => ({ id, name: id }),
    // What actions() and Big Picture's buttons ask about the game, apart from Easy Setup.
    wantTag: () => '', wantCount: () => 0, isPackPage: () => false, isServer: () => false, playWord: () => 'Play', otherInstalled: () => [], canSetUpAgain: () => false,
    startingAttrs: () => '', playInside: (icon, word) => word, glyph: () => '',
    MORE: '', PLAY: '', DISC_S: '', btn: html('btn'), tvSetup: () => {}, playGame: () => {}, modsFreeAgain: () => {},
  });
  vm.runInContext(games, c);
  vm.runInContext(read('settings-draft.js'), c);
  vm.runInContext([line('autoInstall'), line('rebuildAll'), line('rebuildSkipped'), line('setupStatus'), line('justInstalled'), line('easyNotReady'), line('updateBuildDue'), line('supOf'), line('SETUP_READS'), line('setupShownId'), line('setupOpen'), 'let SUPPORT_READS = 0;',
    ...['applyEasySkip', 'copyKeys', 'gameSetKey', 'keepSupport', 'renewSupport', 'loadEasy', 'loadSetup', 'readSetup', 'forgetSetup', 'askSupport', 'setupJobsRead', 'refreshState', 'status', 'actions', 'settingUp', 'updateChainBusy', 'pumpUpdates', 'buildsAfterUpdate', 'afterUpdate', 'packInstalled', 'devCheck'].map(fn),
    'const buildsQuietly = () => true; const queueBuild = (id) => { S.building = id; };', tvActs, tvMain, tvItem, installHandler].join('\n'), c);
  const run = (code) => vm.runInContext(code, c);
  await run('refreshState()');
  await run('loadEasy(true)');
  core.asked.length = 0;
  return {
    c, core, did, run,
    // Opens the game's page, which reads its setup, and gives each view's main button.
    async buttons(id) {
      c.id = id;
      if (c.S.setup[id] === undefined || c.S.setup[id] === 'loading') await run('loadSetup(id)');
      const desktop = run('actions({ id }, "sm")').match(/data-act="(\w+)"/)[1];
      const big = run('mainButton({ id }, "g-main")');
      const bigPicture = (big.match(/data-tvact="(\w+)"/) || big.match(/^btn:(\w+)/))[1];
      const sheet = run('mainItem({ id })').label;
      assert.equal(sheet, bigPicture === 'setup' ? 'Easy Setup' : 'Play', 'Big Picture\'s Options sheet says the same as its button');
      return [desktop, bigPicture];
    },
    supports: (id) => !!(run('supOf')({ id }) || {}).easy,
    async change(update) { update(core); await run('refreshState()'); },
    async finishInstall(id, d) { core.disk[id] = d; installed({ payload: { id, phase: 'done' } }); await settle(); },
    supportAsked: () => core.asked.filter(([cmd]) => cmd === 'game_support').map(([, ids]) => (ids ? [...ids] : null)),
  };
}
const installedCopy = (more = {}) => ({ record: { ...COPY }, says: EASY, setup: NEEDS_COPY, ...more });
const changed = (d, record) => ({ ...d, record: { ...d.record, ...record } });

test('a first install whose release carries the only setup file opens Easy Setup, with no restart', async () => {
  const l = await launcher();
  await l.finishInstall('odyssey', installedCopy());
  assert.deepEqual(l.did.opened, ['odyssey']);
  assert.deepEqual(l.did.toasts, []);
  assert.deepEqual(await l.buttons('odyssey'), ['setup', 'setup']);
  assert.equal(l.supports('odyssey'), true);
});

// The game's main button, desktop and Big Picture, as a page drawn now would have it.
const buttonNow = (l) => [l.run('actions({ id: "odyssey" }, "sm")').match(/data-act="(\w+)"/)[1], l.run('mainItem({ id: "odyssey" })').label];

test('a first install says Easy Setup on every page drawn while its setup is still read', async () => {
  const l = await launcher();
  const held = holdCore(l, 'game_setup');
  l.c.id = 'odyssey';
  await l.finishInstall('odyssey', installedCopy());
  assert.deepEqual(buttonNow(l), ['setup', 'Easy Setup']);
  held.forEach((go) => go());
  await settle();
  assert.deepEqual(buttonNow(l), ['setup', 'Easy Setup']);
  assert.equal(held.length, 1, 'its setup is read once');
});

test('a first install whose setup can\'t be read says Play', async () => {
  const l = await launcher();
  const { invoke } = l.c;
  l.c.invoke = async (cmd, args) => { if (cmd === 'game_setup') throw new Error('unreadable'); return invoke(cmd, args); };
  await l.finishInstall('odyssey', installedCopy());
  assert.deepEqual(buttonNow(l), ['play', 'Play']);
});

test('a first install that turns out set up says Play, also when it\'s read again later', async () => {
  const l = await launcher();
  await l.finishInstall('odyssey', installedCopy({ setup: SET_UP }));
  assert.deepEqual(buttonNow(l), ['play', 'Play']);
  holdCore(l, 'game_setup');
  l.run('forgetSetup("odyssey"); loadSetup("odyssey")');
  assert.deepEqual(buttonNow(l), ['play', 'Play']);
});

test('with Auto-Install off it says to set it up from its page, and opens nothing', async () => {
  const l = await launcher({ settings: { auto_install: false } });
  await l.finishInstall('odyssey', installedCopy());
  assert.deepEqual(l.did.opened, []);
  assert.deepEqual(l.did.toasts, ['odyssey is installed. Set it up from its page.']);
  assert.deepEqual(await l.buttons('odyssey'), ['setup', 'setup']);
});

test('the setup opens though the game\'s page was already reading it', async () => {
  const l = await launcher();
  l.c.render = () => { if (l.c.S.library.odyssey && l.c.S.setup.odyssey === undefined) l.run('loadSetup("odyssey")'); };
  await l.finishInstall('odyssey', installedCopy());
  assert.deepEqual(l.did.opened, ['odyssey']);
});

test('a first install the player sets up their own way is ready to play', async () => {
  const l = await launcher();
  await l.finishInstall('odyssey', installedCopy({ record: { ...COPY, mode: 'own' } }));
  assert.deepEqual(l.did.opened, []);
  assert.deepEqual(l.did.toasts, ['odyssey is ready to play.']);
  assert.deepEqual(await l.buttons('odyssey'), ['play', 'play']);
});

test('a first install that finds its copy set up already is ready to play', async () => {
  const l = await launcher();
  await l.finishInstall('odyssey', installedCopy({ setup: SET_UP }));
  assert.deepEqual(l.did.opened, []);
  assert.deepEqual(l.did.toasts, ['odyssey is ready to play.']);
  assert.deepEqual(await l.buttons('odyssey'), ['play', 'play']);
});

test('an update that needs a new build keeps Play', async () => {
  const l = await launcher({ disk: { odyssey: installedCopy({ setup: { needs: 'Your copy', status: { ready: false, changed: true } } }) } });
  assert.deepEqual(await l.buttons('odyssey'), ['play', 'play']);
});

test('an uninstalled game goes back to what the catalog says', async () => {
  const l = await launcher({ disk: { odyssey: installedCopy() } });
  assert.equal(l.c.S.easy.has('odyssey'), true);
  await l.change((core) => { delete core.disk.odyssey; });
  assert.equal(l.c.S.easy.has('odyssey'), false);
  assert.equal(l.supports('odyssey'), false);
});

test('an uninstalled game the catalog has a setup file for keeps Easy Setup', async () => {
  const l = await launcher({ catalog: { odyssey: EASY }, disk: { odyssey: installedCopy({ says: undefined }) } });
  assert.equal(l.c.S.easy.has('odyssey'), false);
  await l.change((core) => { delete core.disk.odyssey; });
  assert.equal(l.c.S.easy.has('odyssey'), true);
});

// Each way an installed copy changes, from one without a setup file to one with it: what of its
// record the change touches.
for (const [what, record] of [
  ['an update or a version switch', { tag: 'v1.3.0', updated_at: 20 }],
  ['Change Build at the same version', { updated_at: 20 }],
  ['a move, or its folder found somewhere else', { path: 'D:/Games/odyssey' }],
]) {
  test(`${what} has Easy Setup and its status read again`, async () => {
    const l = await launcher({ disk: { odyssey: installedCopy({ says: undefined, setup: null }) } });
    assert.deepEqual(await l.buttons('odyssey'), ['play', 'play']);
    await l.change((core) => { core.disk.odyssey = changed(installedCopy(), record); });
    assert.deepEqual(await l.buttons('odyssey'), ['setup', 'setup']);
    assert.equal(l.supports('odyssey'), true);
  });
}

test('a game whose drive is connected again has its own file back', async () => {
  const l = await launcher();
  await l.change((core) => { core.disk.odyssey = installedCopy(); core.missing = ['odyssey']; });
  assert.equal(l.supports('odyssey'), false);
  await l.change((core) => { core.missing = []; });
  assert.deepEqual(await l.buttons('odyssey'), ['setup', 'setup']);
});

test('a game added from a folder, in the catalog or not, gets Easy Setup', async () => {
  const l = await launcher();
  await l.change((core) => { core.disk['own-mine'] = installedCopy(); });
  assert.deepEqual(await l.buttons('own-mine'), ['setup', 'setup']);
});

test('a local build\'s edited file is read again by its check, though its record is the same', async () => {
  const l = await launcher({ disk: { 'local-mine': installedCopy({ says: undefined, setup: null }) } });
  l.core.disk['local-mine'] = installedCopy();
  l.c.S.dev = {};
  await l.run('devCheck("local-mine")');
  assert.deepEqual(await l.buttons('local-mine'), ['setup', 'setup']);
});

const PACK = { games: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }], ready: { one: false, two: true } };

test('each game of a pack has its recomp\'s Easy Setup, with its own status', async () => {
  const l = await launcher({ sets: { pack: PACK } });
  l.run('S.subs = { "pack--one": { rid: "pack" }, "pack--two": { rid: "pack" } }');
  await l.change((core) => { core.disk.pack = installedCopy({ games: { one: NEEDS_COPY, two: SET_UP } }); });
  assert.deepEqual(await l.buttons('pack--one'), ['setup', 'setup']);
  assert.deepEqual(await l.buttons('pack--two'), ['play', 'play']);
});

test('a pack the player sets up their own way keeps Play on each of its games', async () => {
  const l = await launcher({ sets: { pack: PACK } });
  l.run('S.subs = { "pack--one": { rid: "pack" } }');
  await l.change((core) => { core.disk.pack = installedCopy({ record: { ...COPY, mode: 'own' }, games: { one: NEEDS_COPY } }); });
  assert.deepEqual(await l.buttons('pack--one'), ['play', 'play']);
});

test('with no copy changed, the core isn\'t asked about any game', async () => {
  const l = await launcher({ disk: { odyssey: installedCopy(), other: installedCopy() } });
  await l.change(() => {});
  assert.deepEqual(l.supportAsked(), []);
});

test('only the game whose copy changed is asked about', async () => {
  const l = await launcher({ catalog: { listed: EASY }, disk: { odyssey: installedCopy(), other: installedCopy() } });
  await l.change((core) => { core.disk.odyssey = changed(core.disk.odyssey, { tag: 'v2' }); });
  assert.deepEqual(l.supportAsked(), [['odyssey']]);
  assert.deepEqual([...l.c.S.easy].sort(), ['listed', 'odyssey', 'other']);
});

test('an answer for a copy that changed again meanwhile is dropped', async () => {
  const l = await launcher({ disk: { odyssey: installedCopy() } });
  const waiting = [];
  const { invoke } = l.c;
  l.c.invoke = (cmd, args) => (cmd === 'game_support' ? new Promise((ok) => waiting.push(ok)) : invoke(cmd, args));
  const first = l.change((core) => { core.disk.odyssey = changed(core.disk.odyssey, { tag: 'v2' }); });
  await settle();
  const second = l.change((core) => { core.disk.odyssey = changed(core.disk.odyssey, { tag: 'v3' }); });
  await settle();
  waiting[1]({});
  await second;
  waiting[0]({ odyssey: EASY });
  await first;
  assert.equal(l.supports('odyssey'), false);
});

test('a copy that changed while every game was read is asked about again', async () => {
  const l = await launcher({ disk: { odyssey: installedCopy({ says: undefined }) } });
  const { invoke } = l.c;
  l.c.invoke = async (cmd, args) => {
    const found = await invoke(cmd, args);
    if (cmd !== 'game_support' || args) return found;
    l.core.disk.odyssey = changed(installedCopy(), { tag: 'v2' });
    l.c.S.library.odyssey = { id: 'odyssey', ...l.core.disk.odyssey.record };
    return found;
  };
  await l.run('loadEasy(true)');
  assert.equal(l.c.S.easy.has('odyssey'), true);
});

test('the next update waits for the build of the one that just came in', async () => {
  const started = [];
  const l = await launcher({ disk: { odyssey: installedCopy({ record: { ...COPY, rebuild_after_update: true } }) } });
  l.c.updateGame = (id) => started.push(id);
  l.c.S.updQ = ['next'];
  await l.finishInstall('odyssey', changed(l.core.disk.odyssey, { tag: 'v2', updated_at: 20 }));
  assert.equal(l.c.S.building, 'odyssey');
  assert.deepEqual(started, []);
});

test('an update with nothing to build lets the next one go', async () => {
  const started = [];
  const l = await launcher({ disk: { odyssey: installedCopy({ says: undefined }) } });
  l.c.updateGame = (id) => started.push(id);
  l.c.S.updQ = ['next'];
  await l.finishInstall('odyssey', changed(l.core.disk.odyssey, { tag: 'v2', updated_at: 20 }));
  assert.deepEqual(started, ['next']);
});

// Holds the core's answers to `cmd` (those `when` picks) until the test lets each go, with the
// answer given or else the stand-in's own.
function holdCore(l, cmd, when = () => true) {
  const held = [];
  const { invoke } = l.c;
  l.c.invoke = (c, args) => {
    if (c !== cmd || !when(args)) return invoke(c, args);
    return new Promise((ok) => held.push((found) => ok(found === undefined ? invoke(c, args) : found)));
  };
  return held;
}

test('an older read of every game doesn\'t undo the answer Check Again just read', async () => {
  const l = await launcher({ disk: { 'local-mine': installedCopy({ says: undefined, setup: null }) } });
  const held = holdCore(l, 'game_support', (args) => !args);
  const everyGame = l.run('loadEasy(true)');
  await settle();
  l.core.disk['local-mine'] = installedCopy();
  l.c.S.dev = {};
  await l.run('devCheck("local-mine")');
  held[0]({});
  await everyGame;
  assert.equal(l.supports('local-mine'), true);
});

test('when reading every game fails, the next look asks for each installed one', async () => {
  const l = await launcher({ disk: { odyssey: installedCopy() } });
  const { invoke } = l.c;
  l.c.invoke = async (cmd, args) => { if (cmd === 'game_support' && !args) throw new Error('busy'); return invoke(cmd, args); };
  await l.run('loadEasy(true)');
  await l.change(() => {});
  assert.deepEqual(l.supportAsked(), [['odyssey']]);
  assert.equal(l.supports('odyssey'), true);
});

test('Easy Setup\'s status read from a copy that was moved meanwhile doesn\'t count', async () => {
  const l = await launcher({ disk: { odyssey: installedCopy() } });
  const held = holdCore(l, 'game_setup');
  const oldRead = l.run('loadSetup("odyssey")');
  await settle();
  await l.change((core) => { core.disk.odyssey = changed(installedCopy({ setup: SET_UP }), { path: 'D:/Games/odyssey' }); });
  const newRead = l.run('loadSetup("odyssey")');
  await settle();
  held[1]();
  await newRead;
  held[0](NEEDS_COPY);
  await oldRead;
  assert.deepEqual(l.c.S.setup.odyssey, SET_UP);
});

test('a setup the player opened while the install was being read stays open', async () => {
  const l = await launcher();
  const held = holdCore(l, 'get_state');
  await l.finishInstall('odyssey', installedCopy());
  Object.assign(l.c.SU, { el: {}, id: 'other' });
  held.forEach((go) => go());
  await settle();
  assert.deepEqual(l.did.opened, []);
  assert.deepEqual(l.did.toasts, ['odyssey is installed. Set it up from its page.']);
});

test('a first install holds up no update while the Library is read', async () => {
  const l = await launcher();
  const held = holdCore(l, 'get_state');
  await l.finishInstall('odyssey', installedCopy());
  assert.equal(l.c.S.afterUpd.size, 0);
  held.forEach((go) => go());
  await settle();
});

// A first install of a pack, started from game One's page (S.packFrom), with One's copy not set up.
async function packFromOne(l) {
  l.c.saveUi = async () => {};
  l.c.S.packFrom = { pack: 'pack--one' };
  l.run('S.subs = { "pack--one": { rid: "pack" }, "pack--two": { rid: "pack" } }');
  return l.finishInstall('pack', installedCopy({ games: { one: NEEDS_COPY, two: SET_UP } }));
}

test('a pack installed from one of its games opens that game\'s setup', async () => {
  const l = await launcher({ sets: { pack: PACK } });
  await packFromOne(l);
  assert.deepEqual(l.did.opened, ['pack--one']);
});

test('a setup the player opened while a pack\'s game was read stays open', async () => {
  const l = await launcher({ sets: { pack: PACK } });
  const held = holdCore(l, 'game_setup', (args) => args.id === 'pack--one');
  await packFromOne(l);
  Object.assign(l.c.SU, { el: {}, id: 'other' });
  held.forEach((go) => go());
  await settle();
  assert.deepEqual(l.did.opened, []);
  assert.equal(l.did.toasts.at(-1), 'pack--one is installed. Set it up from its page.');
});

test('a pack\'s game read by its open page before the install doesn\'t count', async () => {
  const l = await launcher({ sets: { pack: PACK } });
  const held = holdCore(l, 'game_setup', (args) => args.id === 'pack--one');
  const pageRead = l.run('loadSetup("pack--one")');
  await settle();
  await packFromOne(l);
  held[1]();
  await settle();
  held[0](SET_UP);
  await pageRead;
  assert.deepEqual(l.did.opened, ['pack--one']);
  assert.deepEqual(l.c.S.setup['pack--one'], NEEDS_COPY);
});

test('a status read before an update came in doesn\'t count after it', async () => {
  const l = await launcher({ disk: { odyssey: installedCopy() } });
  const held = holdCore(l, 'game_setup');
  const pageRead = l.run('loadSetup("odyssey")');
  await settle();
  await l.finishInstall('odyssey', changed(installedCopy({ setup: SET_UP }), { tag: 'v2', updated_at: 20 }));
  held[0](NEEDS_COPY);
  await settle();
  held.slice(1).forEach((go) => go());
  await pageRead;
  await settle();
  assert.deepEqual(l.c.S.setup.odyssey, SET_UP);
});

test('a setting that waits for Save still waits after an update, on the new copy\'s status', async () => {
  const settings = [{ id: 'fps', label: 'Frame Rate', choices: ['30', '60'], current: 0 }];
  const l = await launcher({ disk: { odyssey: installedCopy({ setup: { ...NEEDS_COPY, settings } }) } });
  Object.assign(l.c, { $: () => null, $$: () => [] });
  l.c.S.looks = {};
  await l.run('loadSetup("odyssey")');
  await l.run('changeSetting("odyssey", { kind: "choice", setting: "fps", choice: 1 })');
  await l.finishInstall('odyssey', changed(installedCopy({ setup: { ...SET_UP, settings } }), { tag: 'v2', updated_at: 20 }));
  await l.run('loadSetup("odyssey")');
  assert.equal(l.run('changesOf("odyssey").length'), 1);
  assert.equal(l.c.S.setup.odyssey.status.ready, true);
});
