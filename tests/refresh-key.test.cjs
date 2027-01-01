// F5 (ui/refresh.js): the key handler and the refresh behind it, run as the window runs them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setupReads } = require('./steps-context.cjs');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
const refresh = read('refresh.js');
const tv = read('tv.js');
const ach = read('achievements.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

const GETTING = 'Getting the newest list…';
const UP_TO_DATE = 'The Catalog is up to date.';
const OFFLINE = 'Can\'t reach recomplauncher.com right now, so this is the list saved on your PC.';
// What a window load asks the website for, besides the list.
const SITE = ['afterCatalog', 'loadNews', 'lookForLauncher', 'loadPlugList', 'loadTrending', 'homeSync', 'loadIg', 'loadNotes', 'loadAccount', 'loadMyReports', 'loadBetas'];
// What it reads on this PC.
const DISK = ['refreshState', 'loadOwned', 'loadEasy', 'loadPlugins', 'loadLibs', 'loadPc'];

// The window with refresh.js in it. `open`: what's over the page; `boxes`: the page's text boxes.
function launcher({ open = '', boxes = [], os = 'windows', state = {} } = {}) {
  const calls = [];
  const toasts = [];
  const clock = { now: 1e9 };
  const said = (name) => async (...a) => { calls.push(a.length ? `${name}:${a.join()}` : name); };
  let onKey;
  const c = {
    S: { os, started: true, view: 'library', arg: null, library: {}, setup: {}, mods: {}, looks: {}, shots: {}, reports: {}, info: {}, modList: {}, gb: {}, allSt: {}, rels: {}, saves: {}, ...state },
    Date: { now: () => clock.now },
    BIND: null, FB: { el: null }, COUNTS: { at: 5 }, SETUP_READ_NO: {}, DRAFTS: new Map(),
    settingsSaving: Promise.resolve(),
    window: {},
    location: { reload: () => calls.push('reload') },
    document: {
      body: { classList: { contains: () => false } },
      querySelector: (s) => (open && s.split(', ').includes(open) ? {} : null),
      querySelectorAll: () => boxes,
    },
    addEventListener: (type, f, capture) => { assert.equal(type, 'keydown'); assert.equal(capture, true); onKey = f; },
    t: (s) => s, toast: (s) => toasts.push(s), byId: () => null, uniq: (l) => [...new Set(l)],
    setupOpen: () => false, forgetSetup: (id) => { delete c.S.setup[id]; },
    offNow: () => !!c.S.offline, pageError: (what, e) => calls.push(`error:${e.message}`),
    render: (keep) => calls.push(`render:${keep}`),
    fbRefresh: () => calls.push('fbRefresh'),
  };
  for (const name of [...DISK, ...SITE, 'loadCatalog', 'loadMods', 'loadShots', 'loadAllShots', 'loadReports', 'loadSaves', 'loadSavesAll', 'rereadSetup', 'rereadLooks', 'rereadInfo']) c[name] = said(name);
  vm.createContext(c);
  vm.runInContext(refresh, c);
  const page = { matches: () => false };
  const press = (e = {}) => {
    const ev = { key: 'F5', target: page, prevented: false, preventDefault() { this.prevented = true; }, ...e };
    onKey(ev);
    return ev;
  };
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
  return { c, S: c.S, calls, toasts, clock, press, settle, asked: () => calls.filter((x) => x === 'loadCatalog:true').length };
}

test('F5 gets the newest list instead of loading the window again', async () => {
  const l = launcher();
  assert.equal(l.press().prevented, true);
  await l.settle();
  assert.equal(l.asked(), 1);
  assert.ok(!l.calls.includes('reload'));
  assert.deepEqual(l.toasts, [GETTING, UP_TO_DATE]);
});

test('Ctrl+R and Cmd+R do what F5 does', async () => {
  for (const key of [{ key: 'r', ctrlKey: true }, { key: 'r', metaKey: true }, { key: 'R', ctrlKey: true }]) {
    const l = launcher();
    assert.equal(l.press(key).prevented, true);
    await l.settle();
    assert.equal(l.asked(), 1);
  }
});

test('Ctrl+R works on a keyboard that types another alphabet', async () => {
  const l = launcher();
  assert.equal(l.press({ key: 'к', keyCode: 82, ctrlKey: true }).prevented, true);
});

test('typing an r is only typing', () => {
  const l = launcher();
  assert.equal(l.press({ key: 'r' }).prevented, false);
  assert.deepEqual(l.calls, []);
});

test('Ctrl+F5 and Ctrl+Shift+R stay the web view\'s own full reload', () => {
  const l = launcher();
  assert.equal(l.press({ ctrlKey: true }).prevented, false);
  assert.equal(l.press({ key: 'R', ctrlKey: true, shiftKey: true }).prevented, false);
  assert.deepEqual(l.calls, []);
});

test('everything a window load reads is read again', async () => {
  const l = launcher();
  l.press();
  await l.settle();
  const names = l.calls.map((x) => x.split(':')[0]);
  for (const name of [...DISK, ...SITE]) assert.ok(names.includes(name), name);
});

test('the page is drawn in place once the new list is in', async () => {
  const l = launcher();
  l.press();
  await l.settle();
  assert.ok(l.calls.indexOf('render:true') > l.calls.indexOf('loadCatalog:true'));
});

test('Big Picture draws its page again too', async () => {
  const l = launcher();
  l.c.window.tvRedraw = () => l.calls.push('tvRedraw');
  l.press();
  await l.settle();
  assert.ok(l.calls.includes('tvRedraw'));
});

test('within a minute the view refreshes and the website is left alone', async () => {
  const l = launcher();
  l.press();
  await l.settle();
  l.calls.length = 0;
  l.toasts.length = 0;
  l.clock.now += 59e3;
  l.press();
  await l.settle();
  const names = l.calls.map((x) => x.split(':')[0]);
  assert.equal(l.asked(), 0);
  for (const name of SITE) assert.ok(!names.includes(name), name);
  for (const name of DISK) assert.ok(names.includes(name), name);
  assert.ok(l.calls.includes('render:true'));
  assert.deepEqual(l.toasts, [UP_TO_DATE]);
});

test('a minute later the website is asked again', async () => {
  const l = launcher();
  l.press();
  await l.settle();
  l.clock.now += 60e3;
  l.press();
  await l.settle();
  assert.equal(l.asked(), 2);
});

test('holding F5 down refreshes once', async () => {
  const l = launcher();
  l.press();
  for (let i = 0; i < 50; i++) assert.equal(l.press({ repeat: true }).prevented, true);
  await l.settle();
  assert.equal(l.calls.filter((x) => x === 'refreshState').length, 1);
  assert.equal(l.asked(), 1);
});

test('pressing F5 over and over while it runs starts no second refresh', async () => {
  const l = launcher();
  for (let i = 0; i < 10; i++) l.press();
  await l.settle();
  assert.equal(l.calls.filter((x) => x === 'refreshState').length, 1);
});

test('offline it says the list is the saved one, also within the minute', async () => {
  const l = launcher({ state: { offline: true } });
  l.press();
  await l.settle();
  l.press();
  await l.settle();
  assert.deepEqual(l.toasts, [GETTING, OFFLINE, OFFLINE]);
});

test('with text typed in a box, F5 refreshes and never reloads', async () => {
  const l = launcher({ boxes: [{ value: 'half a sen', defaultValue: '' }] });
  l.press();
  await l.settle();
  assert.equal(l.asked(), 1);
  assert.ok(!l.calls.includes('reload'));
});

test('with a setup or question open, F5 refreshes the page under it', async () => {
  const l = launcher({ open: '.scrim' });
  l.press();
  await l.settle();
  assert.equal(l.asked(), 1);
  assert.ok(!l.calls.includes('reload'));
});

test('an open setup keeps the status it works from', async () => {
  const l = launcher({ state: { setup: { game: { ready: true } } } });
  l.c.setupOpen = () => true;
  l.press();
  await l.settle();
  assert.deepEqual(l.S.setup, { game: { ready: true } });
});

test('a setting changed just now is saved before the state is read', async () => {
  const l = launcher();
  let saved;
  l.c.settingsSaving = new Promise((ok) => { saved = ok; });
  l.press();
  await l.settle();
  assert.ok(!l.calls.includes('refreshState'));
  saved();
  await l.settle();
  assert.ok(l.calls.includes('refreshState'));
});

test('the game on screen keeps what it shows; the others are read when they open', async () => {
  const l = launcher({ state: { view: 'game', arg: 'here', library: { here: {}, other: {} }, mods: { here: { installed: [] }, other: {} }, setup: { here: {}, other: {} } } });
  l.press();
  await l.settle();
  assert.deepEqual(Object.keys(l.S.mods), ['here']);
  assert.deepEqual(Object.keys(l.S.setup), ['here']);
  assert.ok(l.calls.includes('rereadSetup:here'));
  assert.ok(l.calls.includes('loadMods:here,true'));
});

test('a control waiting for its key gets F5', () => {
  const l = launcher();
  l.c.BIND = { stop() {} };
  assert.equal(l.press().prevented, false);
  assert.deepEqual(l.calls, []);
});

test('F5 with the screensaver up only wakes it', () => {
  const l = launcher();
  l.c.window.tvSaver = { up: () => true };
  l.press();
  assert.deepEqual(l.calls, []);
});

test('Android is left as it is', () => {
  const l = launcher({ os: 'android' });
  assert.equal(l.press().prevented, false);
  assert.deepEqual(l.calls, []);
});

test('F5 in the file browser is the file browser\'s', () => {
  const l = launcher();
  const row = { matches: () => false };
  l.c.FB.el = { contains: (x) => x === row };
  l.c.fbRows = () => [];
  vm.runInContext(fn('fbKeys'), l.c);
  const e = l.press({ target: row });
  assert.deepEqual(l.calls, []);
  l.c.fbKeys(e);
  assert.equal(e.prevented, true);
  assert.deepEqual(l.calls, ['fbRefresh']);
});

test('F5 with the file browser open and nothing in it in focus is its too', () => {
  const l = launcher();
  l.c.FB.el = { contains: () => false };
  assert.equal(l.press().prevented, true);
  assert.deepEqual(l.calls, ['fbRefresh']);
});

test('F5 in Big Picture\'s file browser refreshes its folder', () => {
  const l = launcher();
  l.c.window.tvBrowseRefresh = () => { l.calls.push('tvBrowse'); return true; };
  l.press();
  assert.deepEqual(l.calls, ['tvBrowse']);
});

test('a window that never finished starting is loaded again', () => {
  const l = launcher({ state: { started: false } });
  l.press();
  assert.deepEqual(l.calls, ['reload']);
});

test('a page that can\'t be drawn is loaded again', async () => {
  const l = launcher();
  l.c.render = () => { throw new Error('broken page'); };
  l.press();
  await l.settle();
  assert.ok(l.calls.includes('error:broken page'));
  assert.ok(l.calls.includes('reload'));
});

test('a page that can\'t be drawn stays while a window is open over it', async () => {
  const l = launcher({ open: '.scrim' });
  l.c.render = () => { throw new Error('broken page'); };
  l.press();
  await l.settle();
  assert.ok(!l.calls.includes('reload'));
  assert.equal(l.toasts.at(-1), 'Something went wrong. Try again in a bit.');
});

test('a refresh that never comes back is not waited for forever', async () => {
  const l = launcher();
  l.c.refreshState = () => new Promise(() => {});
  l.press();
  await l.settle();
  l.clock.now += 40e3;
  l.press();
  assert.ok(!l.calls.includes('reload'));
  l.clock.now += 10e3;
  l.press();
  assert.ok(l.calls.includes('reload'));
});

test('the right-click Refresh runs the same refresh', async () => {
  const l = launcher();
  const line = app.match(/^ {4}case 'refresh':.*$/m)[0];
  vm.runInContext(`function act(k) { switch (k) {\n${line}\n} }`, l.c);
  await l.c.act('refresh');
  assert.equal(l.asked(), 1);
});

// The game on screen's Easy Setup status, read with app.js's own functions.
function setupReader() {
  const waiting = [];
  const c = vm.createContext({
    S: { setup: { game: 'old' }, view: 'game', arg: 'game' }, window: {}, refreshGame() {},
    invoke: () => new Promise((ok) => waiting.push(ok)),
  });
  vm.runInContext([setupReads(), fn('rereadSetup')].join('\n'), c);
  return { c, waiting };
}

test('the setup status on screen stays until the new one is in', async () => {
  const { c, waiting } = setupReader();
  const done = c.rereadSetup('game');
  assert.equal(c.S.setup.game, 'old');
  waiting[0]('new');
  await done;
  assert.equal(c.S.setup.game, 'new');
});

test('a setup status read since wins over the refresh', async () => {
  const { c, waiting } = setupReader();
  const done = c.rereadSetup('game');
  c.forgetSetup('game');
  const newer = c.loadSetup('game');
  waiting[1]('newer');
  await newer;
  waiting[0]('late');
  await done;
  assert.equal(c.S.setup.game, 'newer');
});

test('the Looks tab of the game on screen is read again on every press', async () => {
  const l = launcher({ state: { view: 'game', arg: 'here', library: { here: {} }, refreshedAt: 1e9 } });
  l.press();
  await l.settle();
  assert.ok(l.calls.includes('rereadLooks:here'));
});

// One of app.js's quiet rereads, with the core's answer held until the test gives it.
function quietRead(name, kept) {
  const answer = {};
  const c = vm.createContext({
    S: { view: 'library', arg: null, library: {}, ...kept }, window: {}, refreshGame() {}, parentId: (id) => id,
    invoke: () => new Promise((ok, no) => { answer.give = ok; answer.fail = no; }),
  });
  vm.runInContext(`${read('settings-draft.js')}\n${fn(name)}`, c);
  return { c, answer };
}

test('Looks keeps its answer on screen until the new one is in', async () => {
  const { c, answer } = quietRead('rereadLooks', { looks: { g: { ok: false, why: 'no vkBasalt', look: '', amount: 50 } } });
  const done = c.rereadLooks('g');
  assert.equal(c.S.looks.g.why, 'no vkBasalt');
  answer.give({ ok: true, why: '', look: '', amount: 50 });
  await done;
  assert.equal(c.S.looks.g.ok, true);
});

test('a shader picked while Looks is read again stays picked', async () => {
  const { c, answer } = quietRead('rereadLooks', { setup: {}, looks: { g: { ok: true, look: 'old', amount: 50 } } });
  c.changeSetting('g', { kind: 'look', look: 'new' });
  const done = c.rereadLooks('g');
  answer.give({ ok: true, look: 'old', amount: 50 });
  await done;
  assert.equal(c.S.looks.g.look, 'new');
});

test('About is asked for again for the game on screen, once a minute at most', async () => {
  const l = launcher({ state: { view: 'game', arg: 'here', library: { here: {} }, info: { here: null } } });
  l.press();
  await l.settle();
  l.press();
  await l.settle();
  assert.equal(l.calls.filter((x) => x === 'rereadInfo:here').length, 1);
});

test('About that failed before shows once it comes', async () => {
  const { c, answer } = quietRead('rereadInfo', { info: { g: null } });
  const done = c.rereadInfo('g');
  answer.give({ text: 'About it' });
  await done;
  assert.deepEqual(c.S.info.g, { text: 'About it' });
});

test('About stays when asking again fails', async () => {
  const { c, answer } = quietRead('rereadInfo', { info: { g: { text: 'About it' } } });
  const done = c.rereadInfo('g');
  answer.fail(new Error('offline'));
  await done;
  assert.deepEqual(c.S.info.g, { text: 'About it' });
});

test('the Saves overview is read on every press', async () => {
  const l = launcher({ state: { view: 'saves', refreshedAt: 1e9 } });
  l.press();
  await l.settle();
  assert.equal(l.asked(), 0);
  assert.equal(l.calls.filter((x) => x === 'loadSavesAll').length, 1);
});

test('Big Picture reads its Saves overview on every press, and a game\'s cloud saves once a minute', async () => {
  const l = launcher({ state: { refreshedAt: 1e9 } });
  const TV = { on: true, view: 'saves', arg: 'g' };
  Object.assign(l.c, { TV, readSavesAll: () => l.calls.push('overview'), loadGameSaves: () => l.calls.push('cloud') });
  vm.runInContext(tv.match(/^ {2}window\.tvSavesAgain = [^]*?(?=^ {2}\/\/)/m)[0], l.c);
  l.press();
  await l.settle();
  assert.ok(l.calls.includes('overview'));
  TV.view = 'gsaves';
  l.press();
  await l.settle();
  assert.ok(!l.calls.includes('cloud'));
});

test('the players\' leaderboard on screen is asked for again', async () => {
  const asked = [];
  const A = { by: 'points', region: '', country: '', places: {}, pboards: { 'points||': { total: 1 }, 'score||': { total: 1 } } };
  const c = vm.createContext({
    A, window: {}, redraw() {}, loadStatus() {}, same: () => false,
    uniq: (l) => [...new Set(l)], gamesOnScreen: () => [], forgetGames() {}, stripAsk: new Set(),
    invoke: async (cmd) => { asked.push(cmd); return { total: 2 }; },
  });
  const indented = (name) => ach.match(new RegExp(`^  async function ${name}\\([^]*?^  }`, 'm'))[0];
  const again = ach.match(/^ {2}window\.achStatusAgain = [^]*?(?=^ {2}\/\/)/m)[0];
  vm.runInContext([ach.match(/^ {2}const pkey = .*$/m)[0], 'const pAsking = new Set();', indented('loadPlaces'), indented('loadPlayers'), again].join('\n'), c);
  c.window.achStatusAgain();
  await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(asked, ['prof_board']);
  assert.deepEqual(Object.keys(A.pboards), ['points||']);
  assert.equal(A.pboards['points||'].total, 2);
});

test('the open game\'s achievements and boards are asked for again, the others when they open', async () => {
  const asked = [];
  const A = { by: 'points', region: '', country: '', bgame: 'board', pboards: {}, games: { open: {}, board: {}, other: {} }, web: { open: {}, other: {} } };
  const stripAsk = new Set(['other']);
  const c = vm.createContext({
    A, window: {}, stripAsk, loadStatus() {}, uniq: (l) => [...new Set(l)], gamesOnScreen: () => ['open'],
    load: (id, fresh) => asked.push(`list:${id}:${fresh}`), loadWeb: (id) => asked.push(`web:${id}`),
  });
  const again = ach.match(/^ {2}window\.achStatusAgain = [^]*?(?=^ {2}\/\/)/m)[0];
  const forget = refresh.match(/^function forgetGames\([^]*?^}/m)[0];
  vm.runInContext([ach.match(/^ {2}const pkey = .*$/m)[0], forget, again].join('\n'), c);
  c.window.achStatusAgain();
  assert.deepEqual(asked, ['list:open:true', 'web:open', 'list:board:true']);
  assert.deepEqual(Object.keys(A.games), ['open', 'board']);
  assert.deepEqual(Object.keys(A.web), ['open']);
  assert.equal(stripAsk.size, 0);
});

// refreshState with the core's answer held back, to change things while it's on its way.
function stateRead() {
  const answers = [];
  const names = ['dropUninstalled', 'setClock', 'applyEasySkip', 'libraryUnsaved', 'gameSetKey', 'loadGameSets', 'expandLib', 'renewSupport'];
  const c = vm.createContext({
    S: { settings: { theme: 'old' }, settingsMissing: false, library: {}, jobs: {} }, ENDED: {},
    document: { body: { classList: { toggle() {} } } },
    invoke: () => new Promise((ok) => answers.push((theme) => ok({ settings: { theme } }))),
    ...Object.fromEntries(names.map((n) => [n, () => {}])),
  });
  vm.runInContext(fn('setupJobsRead') + fn('refreshState'), c);
  return { c, S: c.S, answers };
}

test('a setting changed while the state is read stays changed', async () => {
  const { c, S, answers } = stateRead();
  const run = c.refreshState();
  S.settings = { theme: 'new' };
  answers[0]('old');
  await run;
  assert.equal(S.settings.theme, 'new');
});

test('a setting changed during two state reads stays changed after both', async () => {
  const { c, S, answers } = stateRead();
  const runs = [c.refreshState(), c.refreshState()];
  S.settings = { theme: 'new' };
  answers.forEach((answer) => answer('old'));
  await Promise.all(runs);
  assert.equal(S.settings.theme, 'new');
});

test('of two state reads at once, the later answer still counts', async () => {
  const { c, S, answers } = stateRead();
  const runs = [c.refreshState(), c.refreshState()];
  answers[0]('first');
  await runs[0];
  answers[1]('second');
  await runs[1];
  assert.equal(S.settings.theme, 'second');
});

test('F5 while a folder opens in the file browser doesn\'t call it off', async () => {
  const opened = [];
  const c = vm.createContext({ FB: { path: 'old', sel: -1, loading: true }, fbRows: () => [], fbGo: async (p) => { opened.push(p); } });
  vm.runInContext(fn('fbRefresh'), c);
  await c.fbRefresh();
  assert.deepEqual(opened, []);
  c.FB.loading = false;
  await c.fbRefresh();
  assert.deepEqual(opened, ['old']);
});

test('F5 while a folder opens in Big Picture\'s file browser doesn\'t call it off', async () => {
  const waiting = [];
  const c = vm.createContext({
    TB: { el: {}, path: 'old', n: 0, menu: null, busy: '' }, TB_ROWS: 400, window: {}, focused: () => null, tbDraw() {},
    invoke: (cmd, { path: p }) => new Promise((ok) => waiting.push(() => ok({ path: p, entries: [] }))),
  });
  const part = tv.match(/^ {2}window\.tvBrowseRefresh = [^]*?(?=^ {2}function tbClose)/m)[0];
  const go = tv.match(/^ {2}async function tbGo\([^]*?^ {2}}/m)[0];
  vm.runInContext(`${part}\n${go}`, c);
  const opening = c.tbGo('new');
  c.window.tvBrowseRefresh();
  waiting[0]();
  await opening;
  assert.equal(c.TB.path, 'new');
  c.window.tvBrowseRefresh();
  assert.equal(waiting.length, 2);
});

test('the prompt of a control waiting for its key stays through a Big Picture redraw', () => {
  const node = (cls) => ({ cls, style: {}, kids: [], classList: { add() {}, contains: () => false }, append(k) { this.kids.push(k); } });
  const old = node('tv-stage');
  const prompt = node('tv-capture');
  old.kids.push(prompt);
  let up = old;
  old.replaceWith = (x) => { up = x; };
  const nothing = () => {};
  const c = vm.createContext({
    TV: { on: true, view: 'home' }, S: { settings: {} }, LAZY: new Map(), GAMEVIEWS: [], VIEWS: { home: () => '' }, root: {}, window: {},
    document: { createElement: () => node('tv-stage') }, performance: { now: () => 0 }, clearTimeout: nothing, requestAnimationFrame: nothing,
    stage: () => old, focused: () => null, android: () => false, entranceOf: () => '',
    $: () => null, $$: (s, el) => (el === old ? old.kids.filter((k) => s.includes(`.${k.cls}`)) : []),
    expandLib: nothing, ambient: nothing, fit: nothing, fitAll: nothing, setScroll: nothing, movePill: nothing, moveTabPill: nothing, setTone: nothing, sponsWatch: nothing, topSheet: nothing, flowFront: nothing,
  });
  vm.runInContext(tv.match(/^ {2}function draw\([^]*?^ {2}}/m)[0], c);
  c.draw(true);
  assert.notEqual(up, old);
  assert.deepEqual(up.kids, [prompt]);
});
