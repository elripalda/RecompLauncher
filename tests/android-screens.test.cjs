// Foldables and tablets in the phone layout (phone.js layout): which layout each screen gets. The real
// function runs in a sandbox with the screen's size and what Android says about its folds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const fn = (n) => phone.match(new RegExp(`^ {2}function ${n}\\(.*\\) \\{[^]*?^ {2}\\}`, 'm'))[0];
const line = (n) => phone.match(new RegExp(`^ {2}const ${n} = .*$`, 'm'))[0];
const layoutSrc = [...['RAIL_FROM', 'railFits', 'foldFits'].map(line), ...['paneCount', 'layout'].map(fn)].join('\n');

function screen(w, h, folds = {}, bigPicture = false) {
  const P = { panes: 1, short: false, flex: false, rail: false, cols: false, fold: false };
  const edges = Object.assign({ top: 0, right: 0, bottom: 0, left: 0, foldTop: 0, foldBottom: 0, folds: 0 }, folds);
  const c = vm.createContext({ IOS: false, DEVICE: '', P, edges, bp: bigPicture ? {} : null, innerWidth: w, innerHeight: h });
  vm.runInContext(layoutSrc, c);
  c.layout();
  return P;
}

test('A phone keeps one page', () => {
  assert.deepEqual(screen(360, 780), { panes: 1, short: false, flex: false, rail: false, cols: false, fold: false });
});
test('A phone held sideways keeps one page', () => {
  assert.equal(screen(780, 360).panes, 1);
});
test('A Flip\'s cover screen gets the small Home (no banner under the menu)', () => {
  assert.equal(screen(361, 399).short, true);
});
test('An open Fold shows two pages side by side', () => {
  assert.equal(screen(856, 950, { folds: 1 }).panes, 2);
});
test('A tablet shows two pages, upright or sideways, never three', () => {
  assert.equal(screen(800, 1280).panes, 2);
  assert.equal(screen(1280, 800).panes, 2);
});
test('A TriFold opened all the way (two folds) shows three', () => {
  assert.equal(screen(1270, 932, { folds: 2 }).panes, 3);
});
test('A phone stood half-open splits at the fold (Flex mode)', () => {
  const P = screen(412, 1004, { folds: 1, foldTop: 500, foldBottom: 504 });
  assert.equal(P.flex, true);
  assert.equal(P.panes, 1);
});
test('Big Picture mode is one screen whatever the size', () => {
  const P = screen(1270, 932, { folds: 2 }, true);
  assert.equal(P.panes, 1);
  assert.equal(P.short, false);
});
test('A change of layout is reported, so the page beside the list comes or goes', () => {
  const P = { panes: 1, short: false, flex: false, rail: false, cols: false, fold: false };
  const edges = { foldTop: 0, foldBottom: 0, folds: 1 };
  const c = vm.createContext({ IOS: false, DEVICE: '', P, edges, bp: null, innerWidth: 856, innerHeight: 950 });
  vm.runInContext(layoutSrc, c);
  assert.equal(c.layout(), true);
  assert.equal(c.layout(), false);
});
test('Closing a Flip onto its cover screen is reported too, so Home is drawn again for it', () => {
  const P = { panes: 1, short: false, flex: false, rail: false, cols: false, fold: false };
  const edges = { foldTop: 0, foldBottom: 0, folds: 0 };
  const c = vm.createContext({ IOS: false, DEVICE: '', P, edges, bp: null, innerWidth: 393, innerHeight: 873 });
  vm.runInContext(layoutSrc, c);
  assert.equal(c.layout(), false);
  c.innerWidth = 361;
  c.innerHeight = 399;
  assert.equal(c.layout(), true);
  c.innerWidth = 393;
  c.innerHeight = 873;
  assert.equal(c.layout(), true);
});
// Unfolding a Fold while the phone's own Big Picture is up: the controller keeps going to that mode.
const devSrc = phone.match(/^ {2}let devLater = null;[^]*?^ {2}function bpDone\(\) \{[^]*?^ {2}\}/m)[0];
function device(bigPicture) {
  const c = vm.createContext({ S: { droidDev: { sw: 393 } }, bp: bigPicture ? {} : null, frameSync: () => {} });
  vm.runInContext(devSrc + '\nthis.devNow = devNow; this.bpDone = bpDone;', c);
  return c;
}
test('Unfolding in the phone layout changes what the device is at once', () => {
  const c = device(false);
  c.devNow({ sw: 673 });
  assert.equal(c.S.droidDev.sw, 673);
});
test('Unfolding in the phone\'s Big Picture waits until it closes', () => {
  const c = device(true);
  c.devNow({ sw: 673 });
  assert.equal(c.S.droidDev.sw, 393);
  c.bpDone();
  assert.equal(c.S.droidDev.sw, 673);
  assert.equal(c.bp, null);
});

// The page shown by itself beside the list (paneFill) asks nothing for its game until it's picked.
function quiet(id, extra = {}) {
  const c = vm.createContext(Object.assign({ P: { quiet: id } }, extra));
  vm.runInContext(fn('asked'), c);
  return c;
}
test('A game shown by itself beside the list doesn\'t ask for its reviews until it\'s picked', () => {
  const asked = [];
  const c = quiet('a', { S: { reports: {} }, reviewable: () => true, revLoad: (a) => asked.push(a.id), revSay: () => '', myReviewOf: () => null, esc: String, t: String });
  vm.runInContext(fn('revSection'), c);
  assert.equal(c.revSection({ id: 'a' }), '');
  assert.deepEqual(asked, []);
  c.P.quiet = '';
  assert.match(c.revSection({ id: 'a' }), /ph-rev/);
  assert.deepEqual(asked, ['a']);
});
test('Nor the player\'s achievements in it', () => {
  const asked = [];
  const A = { allowed: true, games: {} };
  const c = quiet('a', { achAT: () => ({ A }), achSet: () => null, achData: (id) => { asked.push(id); return null; }, esc: String, t: String });
  vm.runInContext(fn('achBox'), c);
  assert.equal(c.achBox({ id: 'a' }), '');
  assert.deepEqual(asked, []);
  c.P.quiet = '';
  assert.equal(c.achBox({ id: 'a' }), '');
  assert.deepEqual(asked, ['a']);
});
test('Another game on screen is asked for as usual, and the one sliding away stays quiet', () => {
  const c = quiet('a');
  assert.equal(c.asked({ id: 'b' }), true);
  assert.equal(c.asked({ id: 'a' }), false);
});
test('Opening the shown game is what lets it ask; another game opened leaves it quiet', () => {
  const src = fn('openGame');
  const head = src.slice(0, src.indexOf('// Side by side'));
  const c = vm.createContext({ P: { quiet: '' }, appOf: (id) => ({ id }), needsCopy: () => false, copyWant() {}, buzz() {}, toast() {} });
  vm.runInContext(head + '}', c);
  c.openGame('a', null, true);
  assert.equal(c.P.quiet, 'a');
  c.openGame('b');
  assert.equal(c.P.quiet, 'a');
  c.openGame('a');
  assert.equal(c.P.quiet, '');
});
test('LB and RB change tabs with a game\'s page beside the list, not over it', () => {
  const tabs = (P) => { const c = vm.createContext({ P: Object.assign({ sheet: false, subs: [], search: false }, P) }); vm.runInContext(fn('padTabs'), c); return c.padTabs(); };
  assert.equal(tabs({ panes: 2, stack: ['a'] }), true);
  assert.equal(tabs({ panes: 1, stack: ['a'] }), false);
  assert.equal(tabs({ panes: 1, stack: [] }), true);
  assert.equal(tabs({ panes: 2, stack: ['a'], sheet: true }), false);
});
test('The player\'s corner is one button when the account has no gamer card', () => {
  const c = vm.createContext({ S: { account: { signedIn: true, user: { username: 'ruby' } } }, window: { myCard: () => null }, esc: String, t: String, img: () => '<img>', ic: () => '<svg></svg>' });
  vm.runInContext(fn('hubWho') + '\n' + fn('hubHTML'), c);
  const html = c.hubHTML(true);
  assert.equal(html.match(/<button/g).length, 1);
  assert.match(html, /ruby/);
});
test('Opened in the phone\'s own Big Picture, the game shown by itself asks again', () => {
  const src = fn('bpGame');
  const head = src.slice(0, src.indexOf('const sc'));
  const c = vm.createContext({ P: { quiet: 'a' }, appOf: (id) => ({ id }) });
  vm.runInContext(head + '}', c);
  c.bpGame('b');
  assert.equal(c.P.quiet, 'a');
  c.bpGame('a');
  assert.equal(c.P.quiet, '');
});
test('Nor what Wikipedia says about the original game', () => {
  const asked = [];
  const c = quiet('a', { S: { info: {} }, isPackPage: () => false, notesLine: () => '', soon: () => {}, loadInfo: (id) => { asked.push(id); return Promise.resolve(); } });
  vm.runInContext(fn('gameAbout'), c);
  assert.equal(c.gameAbout({ id: 'a' }), '');
  assert.deepEqual(asked, []);
  c.P.quiet = '';
  c.gameAbout({ id: 'a' });
  assert.deepEqual(asked, ['a']);
});
test('A controller skips a button that is kept in place but hidden (Back on the page beside the list)', () => {
  const line = phone.match(/^ {2}const padSeen = .*$/m)[0];
  const look = { visibility: 'visible' };
  const c = vm.createContext({ getComputedStyle: () => look });
  vm.runInContext(line.replace('const ', 'globalThis.'), c);
  const b = { offsetParent: {}, closest: () => null, getClientRects: () => [1] };
  assert.ok(c.padSeen(b));
  look.visibility = 'hidden';
  assert.ok(!c.padSeen(b));
  assert.match(phone, /\.filter\(padSeen\)/);
});
