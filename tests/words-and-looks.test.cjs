// Small things the desktop and Big Picture say or show the same way.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js'), tv = read('ui/tv.js'), ach = read('ui/achievements.js');
const fn = (src, name, pad = '') => src.match(new RegExp(`^${pad}function ${name}\\([^]*?^${pad}}`, 'm'))[0];
const line = (src, name, pad = '') => src.match(new RegExp(`^${pad}const ${name} = .*$`, 'm'))[0];
const say = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);
const words = { t: (s) => s, tf: say, esc: String, N_: (s) => s };

// A setting the player changed inside the game to a value that isn't one of its choices.
const OWN = { id: 'fps', label: 'Frame Rate', help: 'How many a second.', applies: true, choices: ['30', '60'], current: 0, own: '144' };

function bigPictureSettings(option) {
  const panel = { dataset: {}, classList: { remove() {}, add() {}, toggle() {} }, querySelector: () => null };
  const el = { dataset: { gset: option.id, key: 'gs:' + option.id }, closest: () => true };
  const c = vm.createContext({
    ...words, S: { setup: { hopper: { settings: [option] } } }, TV: { arg: 'hopper' }, root: {}, window: {}, svg: () => '', advOpen: () => false,
    $: (sel) => (sel === '#tv-setpanel' ? panel : null), $$: () => [], setView: () => true, el, changeDot: () => '',
  });
  vm.runInContext([line(app, 'optionValue'), line(app, 'optionHelp'), line(tv, 'settingName', '  '), fn(tv, 'tvSettingRows', '  '), fn(tv, 'setPanel', '  ')].join('\n'), c);
  c.setPanel(el);
  return { row: c.tvSettingRows('hopper', { settings: [option] })[0], panel: panel.innerHTML };
}

test('the panel shows the value set in the game, as its row does', () => {
  const { row, panel } = bigPictureSettings(OWN);
  assert.match(row, /<b>144<\/b>/);
  assert.match(panel, /<b>144<\/b>/);
});

test('the panel lights no choice and says where the value was set', () => {
  const { panel } = bigPictureSettings(OWN);
  assert.doesNotMatch(panel, /class="on"/);
  assert.match(panel, /How many a second\. Set in the game to 144\./);
});

test('a value that is one of the choices still lights its dot', () => {
  const { panel } = bigPictureSettings({ ...OWN, own: null, current: 1 });
  assert.match(panel, /<i class="on" title="60">/);
});

test('a plugin\'s download on Downloads doesn\'t offer to open a page', () => {
  const c = vm.createContext({ ...words, selfGo: () => 'Update' });
  vm.runInContext(fn(tv, 'dlHints', '  '), c);
  const keys = (dataset) => [...c.dlHints({ dataset }).map(([key]) => key)];
  assert.deepEqual(keys({ plug: '1' }), ['Y', 'B', 'LB+RB']);
  assert.deepEqual(keys({ goGame: 'hopper' }), ['A', 'X', 'Y', 'B', 'LB+RB']);
});

function uninstallable(S) {
  const c = vm.createContext({ S: { jobs: {}, uninstalling: new Set(), running: new Set(), ...S }, parentId: (id) => id.split('--')[0] });
  vm.runInContext(fn(app, 'canUninstall'), c);
  return c.canUninstall;
}

test('a recomp can\'t be uninstalled while one of its games runs', () => {
  const can = uninstallable({ running: new Set(['pack--one']) });
  assert.equal(can('pack'), false);
  assert.equal(can('pack--two'), false);
  assert.equal(can('hopper'), true);
});

test('a recomp can\'t be uninstalled while something is installed for it', () => {
  assert.equal(uninstallable({ jobs: { hopper: {} } })('hopper'), false);
});

function bestOn(kept, web, user = 'Ada') {
  const c = vm.createContext({ S: { account: user ? { user: { username: user } } : null } });
  vm.runInContext([line(ach, 'topOf', '  '), line(ach, 'nameIn', '  '), fn(ach, 'myBest', '  ')].join('\n'), c);
  return JSON.parse(JSON.stringify(c.myBest(kept, web)));
}
const BOARD = { top: [{ username: 'Bo', value: 90, rank: 1 }, { username: 'Ada', value: 70, rank: 2 }] };

test('the player\'s best comes from the website\'s list when this PC has none', () => {
  assert.deepEqual(bestOn(undefined, BOARD), { rank: 2, value: 70 });
});

test('what this PC kept is the player\'s best', () => {
  assert.equal(bestOn({ value: 95 }, BOARD).value, 95);
});

test('without an entry there is no best', () => {
  assert.equal(bestOn(undefined, BOARD, ''), null);
});

test('Big Picture takes the best from there too', () => {
  const board = { id: 7, title: 'Fastest Lap' };
  const top = BOARD.top.map((r) => (r.username === 'Bo' ? { ...r, recomp: 'hopper-pc', version: '1.2' } : r));
  const parts = { shown: [1], main: [1], bonus: [], has: () => true, got: 1, canHide: false, hideGot: false, need: [], of: 1 };
  const d = { list: { leaderboards: [board] } }, web = { leaderboards: [{ id: 7, ...BOARD, top }] };
  const c = vm.createContext({ ...words, S: { account: { user: { username: 'Ada' } } }, achBar: () => '', android: () => false, byId: () => ({ name: 'Hopper PC' }), recompName: (a) => a.name, verText: (v) => 'v' + v });
  vm.runInContext([line(ach, 'topOf', '  '), line(ach, 'nameIn', '  '), fn(ach, 'myBest', '  '), fn(ach, 'madeIn', '  '), fn(tv, 'achGameTV', '  ')].join('\n'), c);
  c.window = { achTV: { game: () => d, partsOf: () => parts, standing: () => ({}), topOf: vm.runInContext('topOf', c), nameIn: vm.runInContext('nameIn', c), myBest: c.myBest, madeIn: c.madeIn, sharedLine: () => '', fmtValue: String, A: { web: { hopper: web } } } };
  assert.match(c.achGameTV('hopper'), /Your Best<\/span><em>70<\/em>/);
  assert.match(c.achGameTV('hopper'), /<b>Bo<\/b><em>90<\/em><small>Hopper PC v1\.2<\/small>/, 'and says where each result was made');
});

// Big Picture's question about sharing: what it asks, and what Save sends.
function askSharing() {
  const saved = [], turned = {};
  const c = vm.createContext({
    ...words, S: { settings: {}, os: 'windows' }, TV: { on: true }, window: {}, saveSettings: async (x) => { saved.push({ ...x }); }, closeSheet() {},
    usageText: () => '', statsText: () => '', stage: () => ({}), $: (sel) => ({ setAttribute: (_, v) => { turned[sel] = v; } }), setTimeout() {},
  });
  c.sheet = (title, items) => { c.TV.sheet = { items }; };
  vm.runInContext(tv.match(/^  window\.tvAskData = [^]*?^  };/m)[0], c);
  c.window.tvAskData();
  return { sheet: c.TV.sheet, saved, turned };
}

test('Big Picture asks about each kind of sharing by itself, as the desktop does', () => {
  const { sheet } = askSharing();
  assert.deepEqual([...sheet.items.map((x) => x.label)], ['Share usage and diagnostics', 'Share anonymous usage stats', 'Save']);
});

test('Save alone shares nothing', async () => {
  const { sheet, saved } = askSharing();
  await sheet.items[2].run();
  assert.deepEqual(saved, [{ data_asked: true, share_usage: false, share_stats: false }]);
});

test('only the kind that was turned on is shared', async () => {
  const { sheet, saved, turned } = askSharing();
  assert.equal(sheet.keep, true, 'the sheet stays while its switches are turned');
  sheet.items[0].run();
  assert.equal(turned['[data-share="share_usage"]'], 'true');
  await sheet.items[2].run();
  assert.deepEqual(saved, [{ data_asked: true, share_usage: true, share_stats: false }]);
});

function heroLine(secs) {
  const c = vm.createContext({
    ...words, gamePlaytime: () => ({ last_played: 1, played_secs: secs }), fmtTime: (s) => `${Math.max(1, Math.round(s / 60))} min`, heroKick: () => 'Played today', mainItem: () => null, mainWords: () => '',
    consoleHTML: () => '', glyph: () => '', titleOf: () => '', basedLine: () => '', DISC_S: '',
  });
  vm.runInContext([line(app, 'playedFor'), fn(tv, 'heroText', '  ')].join('\n'), c);
  return c.heroText({ id: 'hopper' }, {}, true).match(/<span class="tv-kick">(.*?)<\/span>/)[1];
}

test('a game played for half a minute says so over its title too', () => {
  assert.equal(heroLine(30), 'Played today · Under a minute');
  assert.equal(heroLine(120), 'Played today · 2 min');
});

test('the achievement popup takes over a language picked between two cards', async () => {
  const shown = [], heard = {};
  let now = 'en';
  const c = vm.createContext({
    busy: false, queue: [1, 2], lang: async () => { now = shown.length ? 'nl' : 'en'; }, invoke: async () => [],
    T: { event: { listen: (name, run) => { heard[name] = run; } } }, show: async () => { shown.push(now); heard.language(); },
  });
  const toast = read('ui/toast.js');
  const start = toast.match(/^let ready = [^]*?^T\.event\.listen\('language', .*$/m)[0];
  vm.runInContext(start + '\n' + toast.match(/^async function pump\(\) \{[^]*?^}/m)[0], c);
  await c.pump();
  assert.deepEqual(shown, ['en', 'nl']);
});

test('picking a language tells the other windows, once it is saved', async () => {
  const did = [];
  const c = vm.createContext({
    S: { settings: {} }, invoke: async (name) => { did.push(name); }, T: { event: { emit: async (name) => { did.push(name); } } }, window: {},
    loadLang: async () => {}, systemLang: () => 'en', tDom() {}, render() {}, trayWords() {}, fail() {},
  });
  vm.runInContext(app.match(/^async function setLanguage\(code\) \{[^]*?^}/m)[0], c);
  await c.setLanguage('nl');
  assert.deepEqual(did, ['save_settings', 'language']);
});

// The words the window sends to the core once its language is loaded, each with its translation.
function wordsSent() {
  let sent = null;
  const c = vm.createContext({ N_: String, t: (s) => `${s} (nl)`, invoke: async (_, args) => { sent = args.words; } });
  vm.runInContext(app.match(/^const TRAY_WORDS = \[[^]*?^const trayWords = .*$/m)[0] + '\ntrayWords();', c);
  return sent;
}

test('the window sends the words of every notification the core shows', () => {
  const sent = wordsSent();
  // Read from the Rust files: a test can't show every notification, and a forgotten word shows in English without an error.
  const src = path.join(__dirname, '../src-tauri/src');
  const core = fs.readdirSync(src).filter((f) => f.endsWith('.rs') && f !== 'notice.rs').map((f) => fs.readFileSync(path.join(src, f), 'utf8')).join('\n');
  const said = [...core.matchAll(/notice::(?:word|fill)\("([^"]+)"/g)].map((m) => m[1]);
  assert.ok(said.length > 10);
  assert.deepEqual(said.filter((s) => sent[s] !== `${s} (nl)`), []);
});

test('no notification of the core is written in English only', () => {
  // Read from the Rust files: showing one needs the running app, and this is about all of them, also ones added later.
  const src = path.join(__dirname, '../src-tauri/src');
  const core = fs.readdirSync(src).filter((f) => f.endsWith('.rs')).map((f) => fs.readFileSync(path.join(src, f), 'utf8')).join('\n');
  const calls = [...core.matchAll(/ingame::notify\((.*)\);/g)].map((m) => m[1]).filter((args) => /^&?app2?, "|format!|, "[^"]*"$/.test(args));
  // The shader's notice comes from a start by a shortcut, with no window to send the words.
  assert.deepEqual(calls.filter((args) => !args.startsWith('&app2, m, ')), []);
});

test('the scores and the save state are dark enough to read in the light theme, in Big Picture too', () => {
  // Read from the style sheets: these tests have no browser that works out the colour an element gets.
  const css = read('ui/app.css'), big = read('ui/tv.css');
  assert.match(css, /body\.light\{--vt-runs:#127a45;--vt-issues:#9a6200;--vt-broken:#c53030\}/);
  assert.match(css, /body\.light \.sbadge,body\.light \.svs,body\.light \.tv-sbadge,body\.light \.tv-svs\{--sb-ok:#127a45;/);
  assert.match(big, /\.tv-runs-l b\.mid\{color:var\(--vt-issues\)\}/);
  assert.match(big, /\.tv-sbadge\.sb-ok,\.tv-svs\.sb-ok\{--c:var\(--sb-ok\)\}/);
});
