// The iPad and the iPhone Duo opened (phone.js railFits): one page over the whole screen with the menu
// standing down the left side, never the phone's tab bar and never two pages at once. The real
// functions run in a sandbox with a screen's size in points.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const fn = (n) => phone.match(new RegExp(`^ {2}function ${n}\\(.*\\) \\{[^]*?^ {2}\\}`, 'm'))[0];
const line = (n) => phone.match(new RegExp(`^ {2}const ${n} = .*$`, 'm'))[0];

function screen(device, w, h, bp = null) {
  const c = vm.createContext({ IOS: true, DEVICE: device, bp, P: {}, edges: { foldTop: 0, foldBottom: 0, folds: 0 }, innerWidth: w, innerHeight: h });
  vm.runInContext([...['RAIL_FROM', 'railFits', 'foldFits'].map(line), ...['paneCount', 'layout'].map(fn), 'layout()'].join('\n'), c);
  return c.P;
}

test('An iPad has the menu down the side, whichever way it is held, and one page', () => {
  for (const [w, h] of [[744, 1133], [1133, 744], [820, 1180], [1180, 820], [1024, 1366], [1366, 1024]]) {
    const P = screen('iPad', w, h);
    assert.deepEqual([P.rail, P.panes, P.fold], [true, 1, false], `${w}x${h}`);
  }
});

test('The Duo opened has it too, and knows where it folds when held sideways', () => {
  assert.deepEqual([screen('iPhone', 951, 669)].map((P) => [P.rail, P.cols, P.fold, P.panes])[0], [true, true, true, 1]);
  assert.deepEqual([screen('iPhone', 669, 951)].map((P) => [P.rail, P.cols, P.fold, P.panes])[0], [true, false, false, 1]);
});

test('An iPhone keeps its tab bar, sideways too', () => {
  for (const [w, h] of [[375, 667], [402, 874], [440, 956], [956, 440]]) assert.equal(screen('iPhone', w, h).rail, false, `${w}x${h}`);
});

test('A narrow window on an iPad is a phone\'s', () => {
  assert.equal(screen('iPad', 375, 1180).rail, false);
  assert.equal(screen('iPad', 590, 820).rail, false);
});

test('Big Picture has no menu down the side', () => {
  assert.equal(screen('iPad', 1180, 820, {}).rail, false);
});

test('A game\'s page has its reading beside it only where there is room', () => {
  assert.equal(screen('iPad', 1180, 820).cols, true);
  assert.equal(screen('iPad', 820, 1180).cols, false);
});

// ---------- what the menu does ----------
function menu(P) {
  const did = [];
  const c = vm.createContext({ P: Object.assign({ search: false, stack: [], subs: [] }, P), closeSearch: () => did.push('search'), closeGame: (slide) => did.push('game:' + slide) });
  const over = vm.runInContext(`${fn('railClear')}\nrailClear()`, c);
  return { over, did };
}

test('Picking something in the menu closes the search and the game over the tabs', () => {
  assert.deepEqual(menu({ search: true, stack: ['dusklight'] }), { over: true, did: ['search', 'game:true'] });
});

test('With nothing over the tabs there is nothing to close', () => {
  assert.equal(menu({}).over, false);
});

test('A page inside a tab counts as over it', () => {
  assert.equal(menu({ subs: [{ t: 'account' }] }).over, true);
});

test('The end of the menu names the player once they are signed in', () => {
  const end = (account) => vm.runInNewContext(`${fn('railEnd')}\nrailEnd()`, { S: { account }, ic: (k) => `<${k}>`, img: (u) => `<img ${u}>`, esc: (x) => x, t: (x) => x });
  assert.match(end(null), /data-sub="account" aria-label="Sign In"><user>/);
  assert.match(end({ signedIn: true, user: { username: 'Ripa', avatar: 'a.png' } }), /aria-label="Ripa"><span class="ph-railme"><img a\.png>/);
  assert.match(end(null), /data-act="tv" aria-label="Big Picture"/);
});
