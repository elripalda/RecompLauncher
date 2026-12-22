// The iPhone app next to the Android one: what iOS can't do isn't offered, and what it says is true
// there. Games go inside the launcher (ui/ios.js) and are installed, played and taken off like on
// Android. A player can have AltStore or SideStore install them instead ('store' here): the launcher
// can't see those, so nothing downloads, nothing is played, nothing is stored where it can look.
// Every difference is behind IOS, so Android keeps its own words.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const phone = read('ui/phone.js'), app = read('ui/app.js'), account = read('ui/account.js'), announce = read('ui/announce.js');
// The code between two marks of phone.js.
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a + from.length); assert.ok(a > 0 && b > a, from); return src.slice(a, b); };
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]);
const t = (s) => s;

// The two questions phone.js asks of a system: does a store install the games (`hands`), and is this
// game inside the launcher (`inside`)? how: 'store', 'inside', or '' for Android.
const asks = (how) => ({ IOS: !!how, hands: () => how === 'store', inside: () => how === 'inside' });

// ---------- Home ----------
// The banner's games, from app.js: the phone's Home and Big Picture's first row both show these.
function banner(os, banners) {
  const game = (id, dl, hero = true) => ({ id, downloads: dl, hero });
  const all = [game('a', 9), game('b', 8), game('c', 7), game('d', 6), game('e', 5), game('f', 4), game('g', 3)];
  const by = Object.fromEntries(all.map((a) => [a.id, a])), window = {};
  const src = cut(app, 'function bannerIds(cat, os) {', "// Ruben's own tag and line for a game on the banner");
  new Function('window', 'S', 'visible', 'forOS', 'byId', 'uniq', 'oneEach', 'byDl', src)(window, { os, cat: { banner: ['pc-only', 'e'], banners } },
    () => [...all], () => true, (id) => by[id], (l) => [...new Set(l)], (l) => l, (x, y) => y.downloads - x.downloads);
  const list = window.bannerApps();
  return list && list.map((a) => a.id);
}

test('iOS without picks of its own fills the banner up, the website\'s picks first', () => {
  assert.deepEqual(banner('ios', { windows: ['b'] }), ['e', 'a', 'b', 'c', 'd', 'f']);
  assert.deepEqual(banner('ios', undefined), ['e', 'a', 'b', 'c', 'd', 'f']);
});

test('iOS with picks of its own shows just those, and every other system shows its picks as before', () => {
  assert.deepEqual(banner('ios', { ios: ['e', 'g'] }), ['e', 'g']);
  assert.deepEqual(banner('android', { windows: ['b'] }), ['e']);
  assert.deepEqual(banner('windows', { windows: ['b'] }), ['b']);
});

test('the phone\'s Home shows the banner\'s games, and the best known when there are none', () => {
  const featured = (picked) => new Function('pool', 'window', 'byDl', 'uniq', 'byId', `${cut(phone, '  function featured() {', '  function avatarBtn() {')}\nreturn featured();`)(
    () => [{ id: 'a', downloads: 1, hero: 1 }, { id: 'b', downloads: 2, hero: 1 }], { bannerApps: () => picked }, (x, y) => y.downloads - x.downloads, (l) => [...new Set(l)], (id) => id);
  assert.deepEqual(featured(['x', 'y']), ['x', 'y']);
  assert.deepEqual(featured(null), ['b', 'a']);
});

function rows(how) {
  const src = cut(phone, '  const ROWS = {', '  // The list of rows, each with a switch');
  const f = new Function('ui', 'N_', 'IOS', 'hands', `${src}\nreturn { ROWS, ROW_TITLE, shownRows };`);
  return f(() => ({}), t, asks(how).IOS, asks(how).hands);
}

test('iOS has the same rows, named for what they are there', () => {
  const inside = rows('inside'), store = rows('store');
  assert.deepEqual(inside.shownRows('home'), rows('').shownRows('home'));
  assert.equal(inside.ROW_TITLE.continue, 'Continue Playing');
  // A game on the Home Screen can't be seen being played.
  assert.equal(store.ROW_TITLE.continue, 'Your Games');
  for (const r of [inside, store]) assert.equal(r.ROW_TITLE.easy, 'Needs Your Own Copy');
});

test('Android keeps every row and its names', () => {
  const r = rows('');
  assert.deepEqual(r.shownRows('home'), ['continue', 'trend', 'popular', 'easy', 'updated', 'new', 'played', 'genres']);
  assert.equal(r.ROW_TITLE.continue, 'Continue Playing');
  assert.equal(r.ROW_TITLE.easy, 'Easy Setup');
});

// ---------- a game on its way, and in the Library ----------
function jobText(how, job) {
  const src = cut(phone, '  function jobText(id) {', '  const ring = ');
  const f = new Function('jobOf', 'hands', 'tf', 'iosStoreName', 'progLabel', `${src}\nreturn jobText;`);
  return f(() => job, asks(how).hands, tf, () => 'SideStore', () => ['Getting ready', ''])('g');
}

test('with a store installing the games it says one is being sent there, whatever the step', () => {
  assert.equal(jobText('store', { phase: 'prepare' }), 'Sending to SideStore…');
  assert.equal(jobText('store', { phase: 'installing' }), 'Sending to SideStore…');
  assert.equal(jobText('store', null), '');
  for (const how of ['inside', '']) assert.equal(jobText(how, { phase: 'prepare' }), 'Getting ready');
});

function words(how) {
  const src = [
    cut(phone, '  const mineLine = ', '  function mineList() {'),
    cut(phone, '  const getWord = ', '  // The main button for a game'),
    cut(phone, '  const haveTag = ', '  const verPillPh = '),
    cut(phone, '  const langAuto = ', '\n\n'),
    cut(phone, '  const usageLine = ', '  function viewSettings() {'),
  ].join('\n');
  const f = new Function('IOS', 'inside', 'DEVICE', 't', 'tf', 'esc', 'verText', 'playedFor', `${src}\nreturn { mineLine, getWord, haveTag, langAuto, usageLine, statsLine };`);
  return f(!!how, asks(how).inside, how ? 'iPad' : '', t, tf, (s) => s, (v) => 'v' + v, (g) => (g.last_played ? 'played' : 'Not played yet'));
}

test('iOS never says Install, nor Installed or how long a game was played for one it can\'t see', () => {
  const w = words('store');
  assert.equal(w.getWord(), 'Get');
  assert.match(w.haveTag(), />In Your Library</);
  assert.equal(w.mineLine({ version: '1.2', last_played: 0 }), 'Version v1.2');
  assert.equal(w.mineLine({}), '');
  assert.equal(w.langAuto(), 'Same as Your iPad');
  assert.doesNotMatch(w.usageLine() + w.statsLine(), /phone|play/);
});

test('a game inside the launcher is installed, and says how long it was played', () => {
  const w = words('inside');
  assert.equal(w.getWord(), 'Get');
  assert.match(w.haveTag('g'), />Installed</);
  assert.equal(w.mineLine({ version: '1.2', last_played: 5, inside: true }), 'played');
  assert.equal(w.mineLine({ version: '1.2', last_played: 0, inside: true }), 'Not played yet');
});

test('Android says what it said', () => {
  const w = words('');
  assert.equal(w.getWord(), 'Install');
  assert.match(w.haveTag(), />Installed</);
  assert.equal(w.mineLine({ version: '1.2', last_played: 0 }), 'Not played yet');
  assert.equal(w.langAuto(), 'Same as Your Phone');
  assert.match(w.usageLine(), /^Your phone's model, which games you play and for how long/);
  assert.match(w.statsLine(), /which recomps are being played/);
});

// ---------- after Get ----------
function sent(first, opts = {}) {
  const out = { sheet: '', toast: '' };
  const src = cut(phone, '  function iosSent(id, first) {', '  const sheetHead = ');
  const f = new Function('appOf', 'iosStoreName', 'P', 'toast', 'tf', 't', 'esc', 'needsCopy', 'iosCopyLine', 'sheet', 'sheetHead', `${src}\nreturn iosSent;`);
  f(() => ({ id: 'g', name: 'Game' }), () => 'AltStore', { sheet: !!opts.sheetUp }, (m) => { out.toast = m; }, tf, t, (s) => s, () => !!opts.copy, () => 'COPY LINE', (h) => { out.sheet = h; }, () => '[head]')('g', first);
  return out;
}

test('the first time a game is sent, a sheet says where it went and where it turns up', () => {
  const s = sent(true);
  assert.match(s.sheet, /Sent to AltStore/);
  assert.match(s.sheet, /AltStore installs it from here\. Once it's done, the game is on your Home Screen/);
  assert.doesNotMatch(s.sheet, /COPY LINE|ready to play|data-act="play"/);
  assert.equal(s.toast, '');
  assert.match(sent(true, { copy: true }).sheet, /COPY LINE/);
});

test('sent again, or with another sheet up, a line says so and no sheet opens', () => {
  for (const s of [sent(false), sent(true, { sheetUp: true })]) {
    assert.equal(s.sheet, '');
    assert.equal(s.toast, 'Sent to AltStore. It installs the game from here.');
  }
});

function job(library) {
  const seen = [];
  const src = cut(phone, '  const iosHad = {};', '  // Keep the pages current');
  const f = new Function('S', 'buzz', 'iosSent', `${src}\nreturn iosJob;`);
  const S = { library };
  return { S, seen, run: f(S, () => {}, (id, first) => seen.push([id, first])) };
}

test('a first Get is told from an update by the Library as the job starts, not as it ends', () => {
  const j = job({ old: {} });
  j.run({ id: 'new', phase: 'prepare' });
  // The core adds the game the moment the store opens: by "done" it's in the Library either way.
  j.S.library.new = {};
  j.run({ id: 'new', phase: 'done' });
  j.run({ id: 'old', phase: 'prepare' });
  j.run({ id: 'old', phase: 'done' });
  // Sent again later: it was there before.
  j.run({ id: 'new', phase: 'prepare' });
  j.run({ id: 'new', phase: 'done' });
  assert.deepEqual(j.seen, [['new', true], ['old', false], ['new', false]]);
});

test('a Get that failed or was cancelled says nothing, and the next one starts afresh', () => {
  const j = job({});
  j.run({ id: 'g', phase: 'prepare' });
  j.run({ id: 'g', phase: 'error' });
  j.run({ id: 'g', phase: 'prepare' });
  j.run({ id: 'g', phase: 'cancelled' });
  assert.deepEqual(j.seen, []);
  j.run({ id: 'g', phase: 'prepare' });
  j.run({ id: 'g', phase: 'done' });
  assert.deepEqual(j.seen, [['g', true]]);
});

// Once a game is installed (app.js): what's said, and whether it's set up after.
function installed(os, inside) {
  const did = [];
  const src = cut(app, '      const next = () => {', '      // An update\'s turn lasts until then');
  const S = { os, afterUpd: new Set(['g']), library: { g: { inside } } };
  new Function('S', 'id', 'name', 'toast', 'tf', 'wasInstalled', 'after', `${src}\nnext();`)(S, 'g', 'Game', (m) => did.push(m), tf, true, () => did.push('after'));
  assert.equal(S.afterUpd.size, 0);
  return did;
}

test('on iOS a game is said to be ready to play when it\'s inside the launcher, and only then', () => {
  assert.deepEqual(installed('ios', true), ['Game is ready to play.']);
  assert.deepEqual(installed('ios', false), []);
  assert.deepEqual(installed('android', false), ['after']);
});

test('a game updates by itself, but never one a store installs', () => {
  const src = cut(app, 'function autoUpdates(id) {', '\n}\n') + '\n}';
  const auto = (os, how) => new Function('S', 'window', 'autoUpdateAll', 'autoUpSkipped', `${src}\nreturn autoUpdates;`)(
    { os, library: { g: { auto_update: true, inside: how === 'inside' } } }, { iosGames: asks(how) }, () => true, () => new Set())('g');
  assert.equal(auto('ios', 'inside'), true);
  assert.equal(auto('ios', 'store'), false);
  assert.equal(auto('android'), true);
  assert.equal(auto('windows'), true);
});

// ---------- the menu, Settings, the frame ----------
function menu(how, state, inLibrary) {
  let html = '';
  const src = cut(phone, '  function menuSheet(id) {', '  // The README, asked for');
  const f = new Function('appOf', 'stateOf', 'esc', 'ic', 't', 'P', 'S', 'isSaved', 'ownApp', 'canShare', 'getWord', 'IOS', 'inside', 'isBusy', 'sheet', 'sheetHead', `${src}\nreturn menuSheet;`);
  const a = { id: 'g', name: 'Game', repo: 'o/r' };
  f(() => a, () => state, (s) => s, () => '', t, { stack: [] }, { library: inLibrary ? { g: { tag: 'v1' } } : {} }, () => false, () => false, () => !!how, () => (how ? 'Get' : 'Install'), !!how, () => how === 'inside' && inLibrary, () => false, (h) => { html = h; }, () => '')('g');
  return [...html.matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]);
}

test('a game\'s menu on iOS: its files when it\'s inside the launcher, and Uninstall', () => {
  for (const how of ['inside', 'store']) assert.deepEqual(menu(how, 'get', false), ['Get', 'Details', 'Save for Later', 'Open the Project Page', 'Share']);
  assert.deepEqual(menu('inside', 'installed', true), ['Play', 'Details', 'Open the Project Page', 'Share', 'Add Game Files', 'Show in Files', 'Uninstall']);
  assert.deepEqual(menu('inside', 'update', true), ['Update', 'Play', 'Details', 'Open the Project Page', 'Share', 'Add Game Files', 'Show in Files', 'Uninstall']);
});

test('the menu of a game a store installed: Get Again, and Remove From Library for Uninstall', () => {
  assert.deepEqual(menu('store', 'installed', true), ['Play', 'Get Again', 'Details', 'Open the Project Page', 'Share', 'Remove From Library']);
  assert.deepEqual(menu('store', 'update', true), ['Update', 'Play', 'Details', 'Open the Project Page', 'Share', 'Remove From Library']);
});

test('a game\'s menu on Android is the one it had', () => {
  assert.deepEqual(menu('', 'get', false), ['Install', 'Details', 'Save for Later', 'Open the Project Page']);
  assert.deepEqual(menu('', 'installed', true), ['Play', 'Details', 'Open the Project Page', 'Uninstall']);
});

test('Settings on iOS: Storage and Ask After Playing, unless a store installs the games', () => {
  const split = (how) => new Function('hands', `${cut(phone, '  const SET_SPLIT = ', '  // What the two sharing switches')}\nreturn setSplit();`)(asks(how).hands)[1];
  assert.deepEqual(split('inside'), ['cat', 'stor']);
  assert.deepEqual(split('store'), ['cat']);
  assert.deepEqual(split(''), ['cat', 'stor']);
});

test('Storage before the first game: iOS says so, Android shows the game copies alone', () => {
  const page = (ios, mine) => new Function('IOS', 'S', 'mine', `
    const esc = (x) => x, t = (x) => x, tn = (n) => n, N_ = (x) => x, copiesLine = () => '', stor = (a) => a.id;
    const total = 0, bytes = [], empty = (icon, html) => \`none:\${html}\`, panel = (key) => \`panel:\${key} \`, link = () => '';
    ${cut(phone, '  const libNone = ', '  function libLine(')}
    ${cut(phone, '    const storNone = ', '    const stor = (a, i)')}
    return ({ ${cut(phone, '      stor: () =>', '      ease: () =>')} }).stor();`)(ios, { os: ios ? 'ios' : 'android' }, mine).trim();
  assert.equal(page(true, []), 'none:Your games show up here once you get one.');
  assert.equal(page(true, [{ id: 'a' }]), 'panel:stor');
  assert.equal(page(false, []), 'panel:ezs');
  assert.equal(page(false, [{ id: 'a' }]), 'panel:ezs panel:stor');
});

test('Settings on iOS: Copy Logs and Launcher Updates are there', () => {
  const cat = cut(phone, "      cat: () => panel('cat'", "      stor: () =>");
  assert.match(cat, /link\('phone', IOS \? t\('Launcher Updates'\) : t\('Check for Launcher Updates'\), tf\('You have \{v\}', \{ v: S\.version \|\| '' \}\), 'data-act="self-upd"'\)/);
  assert.match(cat, /\$\{hands\(\) \? '' : srow\(t\('Ask After Playing'\)/);
  assert.match(cat, /\$\{IOS \? '' : link\('box', t\('Bring Your Own Recomps'\)/);
  const help = cut(phone, "      help: () => panel('help'", "      about: () => panel('about'");
  assert.match(help, /\n\s*\$\{link\('notes', t\('Copy Logs'\)/);
  // It can't look for a new version there, so it doesn't pretend to: it says where one comes from.
  assert.match(cut(phone, '  async function selfUpd() {', "    toast(t('Checking for updates…'));"), /if \(IOS\) return iosUpdSheet\(\);/);
});

test('Copy Logs on iOS reads the log, then copies or shares on a tap of its own', () => {
  const c = cut(phone, "case 'copy-logs':", "case 'lang':");
  assert.match(c, /if \(IOS\) return logSheet\(head \+ log\);\n\s*try \{ await navigator\.clipboard\.writeText\(head \+ log\)/);
  assert.match(c, /case 'log-copy':\n\s*try \{ await navigator\.clipboard\.writeText\(P\.log \|\| ''\)/);
  assert.match(c, /case 'log-share': return iosShare\(\{ title: t\('RecompLauncher Log'\), text: P\.log \|\| '' \}\);/);
  const out = {};
  const src = cut(phone, '  function logSheet(text) {', '  // Reset settings, or first-time setup again');
  new Function('P', 'navigator', 'ic', 'esc', 't', 'sheet', `${src}\nreturn logSheet;`)(out, { share: () => {} }, () => '', (s) => s, t, (h) => { out.html = h; })('the log');
  assert.equal(out.log, 'the log');
  assert.match(out.html, /data-act="log-share"[\s\S]*data-act="log-copy"/);
});

function bar(P, settings, modal = false) {
  const calls = [];
  const src = cut(phone, '  function frameSync() {', '  if (IOS) window.iosFrameTab');
  const f = new Function('IOS', 'P', 'bp', 'S', 'iosBar', 'frameCall', 'document', 'el', 'barIs', `${src}\nreturn frameSync;`);
  const page = { querySelector: (q) => (q === 'body > .scrim' && modal ? {} : null) };
  const booted = { boot: { hidden: true, classList: { contains: () => false } } };
  f(true, Object.assign({ on: true, booted: true, panes: 1, sheet: false, search: false, stack: [], subs: [], fts: null }, P), null, { settings }, { shown: null }, (cmd, args) => { calls.push([cmd, args.visible]); return Promise.resolve(null); }, page, booted, () => {})();
  return calls;
}

test('the iPhone\'s own tab bar stays away until first-time setup is done', () => {
  assert.deepEqual(bar({}, { setup_done: true }), [['show', true]]);
  // From the moment the start-up screen lifts until the steps are open, and while they are.
  assert.deepEqual(bar({ ftsDue: true }, { setup_done: false }), [['show', false]]);
  assert.deepEqual(bar({ fts: 2 }, { setup_done: true }), [['show', false]]);
  assert.deepEqual(bar({ sheet: true }, { setup_done: true }), [['show', false]]);
});

test('and while the sign-in window is over the page', () => {
  assert.deepEqual(bar({}, { setup_done: true }, true), [['show', false]]);
  assert.match(phone, /\n  if \(IOS\) new MutationObserver\(frameSync\)\.observe\(document\.body, \{ childList: true \}\);\n/);
});

test('first-time setup on iOS: setting games up, what\'s shared, the account', () => {
  const line = phone.match(/\n  let FTS = (.*);\n/);
  assert.ok(line);
  const steps = (ios) => new Function('IOS', `return ${line[1]};`)(ios);
  assert.deepEqual(steps(true), ['hello', 'games', 'share', 'account', 'done']);
  assert.deepEqual(steps(false), ['hello', 'installs', 'saves', 'found', 'share', 'account', 'done']);
  // It opens on either phone, and the PC's own setup is no longer skipped for iOS at start.
  assert.match(phone, /if \(!S\.settings\.setup_done && !bp\) \{ P\.ftsDue = true; setTimeout\(\(\) => \{ P\.ftsDue = false; ftsOpen\(\); frameSync\(\); \}, 450\); \}/);
  assert.doesNotMatch(app, /S\.os === 'ios' && !S\.settings\.setup_done/);
  // In an app without the games part a store is picked there instead, and goes on to the next step.
  assert.match(cut(phone, "      case 'ios-store':", "      case 'share':"), /if \(P\.fts != null\) return ftsStep\(1\);\n\s*if \(id\) await startInstall/);
});

test('first-time setup on iOS doesn\'t promise cloud saves with the account', () => {
  const step = cut(phone, "    else if (k === 'account') {", "    } else if (ftsCard(k))");
  assert.match(step, /IOS \? t\('Your saved games and reviews follow you\. It opens in your browser\.'\) : t\('Your saved games and reviews follow you, and cloud saves keep your progress\. It opens in your browser\.'\)/);
});

// ---------- Check for Game Updates ----------
// The button's own code, run with a check that ends as `ok` does. Says what it said.
async function checkUpd(ios, ok, sinceLast) {
  const said = [];
  const src = cut(phone, "      case 'check-upd': {", "      case 'tv':");
  const f = new Function('IOS', 'S', 'b', 'buzz', 'loadCatalog', 'checkUpdates', 'updatesList', 'toast', 't', 'tn', 'offNow', 'refresh',
    `return (async () => { switch ('check-upd') {\n${src}\n} })();`);
  await f(ios, { updCheckedAt: Date.now() - sinceLast }, {}, () => {}, async () => {}, async () => ok, () => [], (m, bad) => said.push(bad ? `bad: ${m}` : m), t, (n, one) => one, () => false, () => {});
  return said;
}

test('a check for game updates that failed doesn\'t end on "up to date" on iOS', async () => {
  // Asked afresh: the check said why itself (checkUpdates, loud). Asked again within the minute: it didn't.
  assert.deepEqual(await checkUpd(true, false, 5 * 60e3), []);
  assert.deepEqual(await checkUpd(true, false, 5e3), ['bad: Couldn\'t check for updates right now.']);
  assert.deepEqual(await checkUpd(true, true, 5 * 60e3), ['Everything is up to date.']);
});

test('Android\'s check says what it said', async () => {
  assert.deepEqual(await checkUpd(false, false, 5 * 60e3), ['Everything is up to date.']);
  assert.deepEqual(await checkUpd(false, true, 5 * 60e3), ['Everything is up to date.']);
});

// ---------- back to the front ----------
function resumed(S, P = { on: true, fts: null }) {
  const did = [];
  const src = cut(phone, '  const IOS_LOOK_EVERY', '  if (IOS) window.iosResumed = iosResumed;');
  const note = (k, v) => (...a) => { did.push(a.length && k !== 'soon' ? `${k}(${a.join(',')})` : k); return v; };
  const f = new Function('P', 'window', 'ftsDraw', 'periodicSync', 'refreshState', 'soon', 'S', 'loadCatalog', 'checkUpdates', `${src}\nreturn iosResumed;`);
  const run = f(P, { signInAskNow: note('signin') }, note('fts'), note('sync'), note('state', Promise.resolve()), note('soon'), S, note('catalog', Promise.resolve()), note('updates', Promise.resolve(true)));
  return run().then(() => did);
}

test('back from the store: the Library is read again and painted in place', async () => {
  const S = { updLookedAt: Date.now() };
  assert.deepEqual(await resumed(S), ['signin', 'sync', 'state', 'soon']);
});

test('back after a while: the list and the updates are asked for again, quietly', async () => {
  const S = { updLookedAt: Date.now() - 11 * 60e3 };
  assert.deepEqual(await resumed(S), ['signin', 'sync', 'state', 'soon', 'catalog(false)', 'updates(false,true)', 'soon']);
  assert.ok(Date.now() - S.updLookedAt < 5000);
});

test('back during first-time setup draws its step again; with the layout closed, nothing', async () => {
  assert.equal((await resumed({ updLookedAt: Date.now() }, { on: true, fts: 3 }))[1], 'fts');
  assert.deepEqual(await resumed({}, { on: false, fts: null }), []);
});

test('only iOS is told when it\'s back in front', () => {
  assert.match(phone, /\n  if \(IOS\) window\.iosResumed = iosResumed;\n/);
});

// ---------- signing in ----------
test('a sign-in waiting on the browser is asked about as soon as the launcher is back', () => {
  const src = cut(account, 'window.signInAskNow = () => {', '\n};') + '\n};';
  const run = (SIGN) => { const cleared = []; const w = {}; new Function('window', 'SIGN', 'clearTimeout', src)(w, SIGN, (x) => cleared.push(x)); w.signInAskNow(); return cleared; };
  let asked = 0;
  assert.deepEqual(run({ timer: 7, ask: () => { asked++; } }), [7]);
  assert.equal(asked, 1);
  // Nothing waiting (or an answer already on its way): nothing is asked twice.
  assert.deepEqual(run({ timer: null, ask: () => { asked++; } }), []);
  assert.equal(asked, 1);
  assert.match(account, /\n  SIGN\.ask = tick;\n  SIGN\.timer = setTimeout\(tick, s\.interval \* 1000\);\n/);
});

test('sign-in says to come back on iOS, and signing out doesn\'t speak of saves there', () => {
  const src = cut(account, 'function signInHow() {', '\n}\n') + '\n}';
  const how = (os) => new Function('S', 't', `${src}\nreturn signInHow;`)({ os }, t)();
  assert.match(how('ios'), /then come back to RecompLauncher\.$/);
  assert.match(how('android'), /to connect this phone\.$/);
  assert.match(how('windows'), /to connect this PC\.$/);
  assert.match(account, /toast\(S\.os === 'ios' \? t\('Signed out\.'\) : t\('Signed out\. Your saves stay on this PC\.'\)\);/);
});

// ---------- the announcement bar ----------
test('iOS is its own place for announcements, like Android', () => {
  const line = announce.match(/\n  const placeOf = (.*);\n/);
  assert.ok(line);
  const place = (os, m) => new Function('S', `return ${line[1]};`)({ os })(m);
  assert.equal(place('ios', 'phone'), 'ios');
  assert.equal(place('android', 'phone'), 'android');
  assert.equal(place('windows', 'desk'), 'app');
  assert.equal(place('linux', 'tv'), 'tv');
});

// ---------- what's said in passing ----------
test('the short messages show on iOS: the island that holds them isn\'t hidden there', () => {
  const css = read('ui/phone.css');
  assert.match(read('ui/index.html'), /<div class="island" id="island"[^>]*>\s*<div class="toasts" id="toasts"><\/div>/);
  assert.match(css, /\nbody\.phone-on \.island\{display:none\}\n/);
  assert.match(css, /\nhtml\.ios body\.phone-on \.island\{display:block;position:static;transform:none\}\nhtml\.ios body\.phone-on #isl\{display:none\}\n/);
});

test('the Update mark on a Library cover keeps clear of the own-copy mark on iOS', () => {
  assert.match(read('ui/phone.css'), /\nhtml\.ios \.ph-badge\{left:auto;right:6px\}\n/);
});

// ---------- reports ----------
test('a report from an iPhone says so, and promises nothing of a game\'s log', () => {
  assert.match(phone, /area: IOS \? DEVICE : 'Android', mood: null,/);
  assert.match(cut(phone, '  function reportSheet(game) {', '  async function reportSend() {'), /IOS \? t\('It goes straight to the developer\. Pick the game if it\\'s about one\.'\) : t\('It goes straight to the developer\. Pick the game if it\\'s about one: its last log/);
});
