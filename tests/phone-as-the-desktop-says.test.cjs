// What the phone says about play time, reviews, sizes and an uninstall is what the desktop says.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), phone = read('phone.js'), tv = read('tv.js'), more = read('more.js'), account = read('account.js'), games = read('games.js');
const line = (src, start) => src.split('\n').find((l) => l.trim().startsWith(start));
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);

// ---------- play time ----------
// Two hours on this phone, ten on all the account's devices.
function played() {
  const c = vm.createContext({
    S: { library: { kart: { id: 'kart', played_secs: 7200, last_played: 100 } }, cloudPlay: { games: { kart: { secs: 36000, last: 200 } } } },
    index: () => ({ titles: new Map() }), subOf: () => null, gamesOf: () => [], stateOf: () => 'installed', window: {},
    t: (s) => s, esc: String, fmtTime: (s) => `${s / 3600} h`, fmtTimeShort: (s) => `${s / 3600} h`, fmtNum: String, PT_IC: {}, playStats: () => ({ recent: [], count: 0, longest: 0 }),
    isBusy: () => false, agoCap: (when) => `at ${when}`, sizeOf: () => '',
  });
  const src = ['localPlaytime', 'withAccount', 'recompPlaytime', 'gamePlaytime', 'playtimeRows'].map((n) => fn(games, n));
  vm.runInContext([line(app, 'const playedFor ='), line(games, 'const lastPlayed ='), ...src, ...['libLine', 'playBox', 'flowFacts'].map((n) => fn(phone, n, '  '))].join('\n'), c);
  return c;
}
const KART = { id: 'kart', name: 'Kart' };

test('the Library counts the time on every device of the account', () => {
  assert.equal(played().libLine(KART), '10 h');
});

test("a game's page counts the time on every device of the account", () => {
  assert.match(played().playBox(KART), /<b>10 h<\/b>/);
});

test("Big Picture's covers say when it was last played on any device", () => {
  assert.equal(JSON.stringify(played().flowFacts(KART)), '[["last","at 200"],["time","10 h"]]');
});

// ---------- a session on Android ----------
function backAfter(hours) {
  const done = [], now = 1e12;
  const c = vm.createContext({
    S: { os: 'android' }, document: { hidden: false }, DROID_PLAY: 'p', Date: { now: () => now },
    localStorage: { getItem: () => JSON.stringify({ id: 'kart', at: now - hours * 3600e3 }), removeItem: () => {} },
    invoke: async () => { done.push('counted'); }, refreshState: async () => {}, render: () => {}, askRun: () => done.push('asked'), setTimeout: (f) => f(),
  });
  vm.runInContext(fn(more, 'droidBack'), c);
  c.droidBack();
  return done;
}

test('a session of two hours is counted and asked about', () => {
  assert.deepEqual(backAfter(2), ['counted', 'asked']);
});

test("half a day away isn't a session: not counted and not asked about", () => {
  assert.deepEqual(backAfter(13), []);
});

test('a session of less than ten minutes is counted, but not asked about', () => {
  assert.deepEqual(backAfter(9 / 60), ['counted']);
  assert.deepEqual(backAfter(11 / 60), ['counted', 'asked']);
});

// ---------- Your Reviews ----------
function reviews(list, { library = {}, answer = true } = {}) {
  const shown = [], sent = [];
  const c = vm.createContext({
    S: { account: { signedIn: true }, myReports: { list }, library }, P: {}, window: {},
    byId: (id) => (id === 'kart' ? { id, name: 'Kart 64', _name: 'SuperKartRecomp' } : null),
    myReviewOf: (id) => c.S.myReports.list.find((x) => x.app === id), deleteReview: async (id) => { sent.push(id); }, fail: (e) => { throw e; },
    ask: async (title, text) => { sent.push(text); return answer; },
    appOf: (id) => c.byId(id), t: (s) => s, tf: fill, tn: (n) => String(n), esc: String, ic: () => '', ago: String, coverBox: () => '', rvPill: () => '', sheet: (html) => shown.push(html),
  });
  vm.runInContext([line(account, 'const reviewedName ='), line(account, 'const canEditReview ='), fn(account, 'askDeleteReview'), fn(more, 'reviewName'), fn(phone, 'myRevsSheet', '  ')].join('\n'), c);
  c.myRevsSheet();
  return { c, html: shown[0], sent };
}
const MINE = { app: 'kart', name: 'kart', verdict: 'good' };

test("a review names the project, not the game it's shown as", () => {
  assert.match(reviews([MINE]).html, /SuperKartRecomp/);
});

test('an installed release has Edit', () => {
  assert.match(reviews([MINE], { library: { kart: {} } }).html, /data-act="rev-say"/);
});

test('a local build has no Edit, which would do nothing', () => {
  assert.doesNotMatch(reviews([MINE], { library: { kart: { local: true } } }).html, /data-act="rev-say"/);
});

test('every review has Delete, also of a game that is not installed', () => {
  assert.match(reviews([MINE]).html, /data-act="rev-del" data-id="kart"/);
});

test('Delete asks first, naming the project', async () => {
  const { c, sent } = reviews([MINE], { answer: false });
  assert.equal(await c.askDeleteReview('kart'), false);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Your review of SuperKartRecomp/);
});

test('answered yes, the review is deleted', async () => {
  const { c, sent } = reviews([MINE]);
  assert.equal(await c.askDeleteReview('kart'), true);
  assert.equal(sent[1], 'kart');
});

// ---------- the room a game takes ----------
const roomOn = (os, measured) => {
  const c = vm.createContext({ S: { os }, byId: () => ({ size: '20 MB' }) });
  return vm.runInContext(`${line(app, 'const parseSize =')}\n${line(app, 'const roomOf =')}\nroomOf('kart', ${measured})`, c);
};

test("on Android, where no folder can be measured, a game takes its download's size", () => {
  assert.equal(roomOn('android', 'undefined'), 20 * 1048576);
});

test("on Android the launcher's own folder for a game, with only its saves in it, isn't the game's size", () => {
  assert.equal(roomOn('android', 40 * 1024), 20 * 1048576);
});

test('on a PC the measured folder counts', () => {
  assert.equal(roomOn('windows', 40 * 1024), 40 * 1024);
});

test("on a PC a folder that can't be measured stays unknown", () => {
  assert.equal(roomOn('windows', 'undefined'), 0);
});

test("Big Picture's Storage shows that size too", () => {
  const c = vm.createContext({
    S: { os: 'android' }, TV: { sizes: { sizes: {}, drives: [] } }, byId: () => ({ size: '20 MB' }), installed: () => [{ a: KART, g: { id: 'kart', path: '' } }],
    fmtB: (n) => `${n / 1048576} MB`, t: (s) => s, tf: fill, esc: String, backdrop: () => '', gameBar: () => '', region: String, pageHead: (a, b) => b, hints: () => '',
  });
  vm.runInContext([line(app, 'const parseSize ='), line(app, 'const roomOf ='), fn(tv, 'pageStorage', '  ')].join('\n'), c);
  assert.match(c.pageStorage(), /Your games take 20 MB/);
});

// ---------- an uninstall ----------
async function uninstallOnPhone(id, answer) {
  const said = [];
  const c = vm.createContext({
    S: { library: { [id]: { id, name: 'Kart' } }, jobs: {}, uninstalling: new Set(), updates: {} }, window: {},
    t: (s) => s, tf: fill, toast: (s) => said.push(s), fail: (e) => said.push(e.message), render: () => {}, refresh: () => {}, refreshState: async () => {}, keepOut: async () => {},
    invoke: async () => { if (answer instanceof Error) throw answer; return answer; },
  });
  vm.runInContext([line(app, 'const ownApp ='), fn(app, 'sayUninstalled'), fn(app, 'uninstallNow'), fn(phone, 'act', '  ')].join('\n'), c);
  await c.act({ dataset: { act: 'uninstall', id } });
  return said;
}

test('the phone says when a game is uninstalled', async () => {
  assert.deepEqual(await uninstallOnPhone('kart', { left: 0 }), ['Kart is uninstalled.']);
});

test('an uninstall the player called off is not said to be done', async () => {
  assert.deepEqual(await uninstallOnPhone('kart', new Error('Still installed.')), ['Still installed.']);
});

test("the player's own app is said to leave the Library only", async () => {
  assert.deepEqual(await uninstallOnPhone('android:com.example.kart', { left: 0 }), ['Kart is out of your Library. The app itself stays.']);
});
