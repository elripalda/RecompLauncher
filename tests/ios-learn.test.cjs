// What the iPhone launcher teaches (ui/ios-learn.js): the Learn page's lessons, the cards at the end of
// first-time setup and the tips on a game's page. The real file runs in a sandbox with the settings it
// keeps its place in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../ui/ios-learn.js'), 'utf8');

function learn({ os = 'ios', ui = {}, hands = false, device = 'iPhone' } = {}) {
  const S = { settings: { ui } };
  const c = vm.createContext({
    S, t: (s) => s, N_: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    saveUi: (patch) => { S.settings.ui = JSON.parse(JSON.stringify(Object.assign({}, S.settings.ui, patch))); return Promise.resolve(); },
  });
  c.window = c;
  c.__RL_OS__ = os;
  c.iosDevice = device;
  c.iosGames = { hands: () => hands };
  vm.runInContext(src, c);
  return { L: c.iosLearn, kept: () => S.settings.ui.ios_learn };
}

test('Nothing of it runs on another system', () => {
  for (const os of ['android', 'windows', 'linux', 'macos']) assert.equal(learn({ os }).L, undefined, os);
});

test('Every lesson has a title, a line and steps to follow', () => {
  const all = learn().L.lessons();
  assert.ok(all.length >= 6);
  for (const x of all) assert.ok(x.title && x.line && x.steps.length >= 3 && x.steps.every(Boolean), x.k);
});

test('A lesson that was read stays read', async () => {
  const { L } = learn();
  assert.equal(L.lessons().find((x) => x.k === 'copy').read, false);
  await L.read('copy');
  await L.read('pad');
  assert.deepEqual(Array.from(L.lessons().filter((x) => x.read), (x) => x.k), ['copy', 'pad']);
});

test('The words name the device', () => {
  const text = (device) => learn({ device }).L.lessons()[0].steps.join(' ');
  assert.match(text('iPad'), /your iPad has room for/);
  assert.doesNotMatch(text('iPad'), /iPhone/);
});

test('Home offers Learn until it has been opened or put away', async () => {
  const { L } = learn();
  assert.equal(L.offer(), true);
  await L.seen();
  assert.equal(L.offer(), false);
});

test('A tip shows until it has been closed once, and only that one', async () => {
  const { L } = learn();
  assert.equal(L.tip('copy').title, 'This Game Needs Your Own Copy');
  await L.got('copy');
  assert.equal(L.tip('copy'), null);
  assert.ok(L.tip('back'));
});

test('Tips turned off stay off, and start over when they are turned on again', async () => {
  const { L } = learn();
  await L.got('copy');
  await L.setTips(false);
  assert.equal(L.tip('back'), null);
  await L.setTips(true);
  assert.ok(L.tip('copy') && L.tip('back'));
});

test('Turning tips off keeps what was already read', async () => {
  const { L, kept } = learn();
  await L.read('first');
  await L.setTips(false);
  assert.deepEqual(kept().read, ['first']);
});

test('With AltStore or SideStore installing the games there is nothing to teach here', () => {
  const { L } = learn({ hands: true });
  assert.deepEqual([L.on(), L.offer(), L.tip('copy')], [false, false, null]);
});

test('Setup ends on three cards, each with a picture', () => {
  const { L } = learn();
  assert.deepEqual(Array.from(L.cards, (k) => L.card(k).art), ['get', 'copy', 'back']);
});

// ---------- the tip on a game's page (phone.js) ----------
const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const fn = (n) => phone.match(new RegExp(`^ {2}function ${n}\\(.*\\) \\{[^]*?^ {2}\\}`, 'm'))[0];
function tipFor({ inside = false, busy = false, copy = false, state = 'get' }) {
  const asked = [];
  const LEARN = { tip: (k) => { asked.push(k); return { title: k, text: '' }; } };
  vm.runInNewContext(`${fn('tipBox')}\ntipBox({ id: 'a' })`, { LEARN, inside: () => inside, isBusy: () => busy, needsCopy: () => copy, stateOf: () => state, esc: (x) => x, t: (x) => x });
  return asked;
}

test('A game that needs the player\'s copy has its tip while it is still to get', () => {
  assert.deepEqual(tipFor({ copy: true }), ['copy']);
  assert.deepEqual(tipFor({ copy: true, state: 'busy', busy: true }), []);
});

test('A game that can be played has the tip about coming back', () => {
  assert.deepEqual(tipFor({ inside: true, copy: true, state: 'installed' }), ['back']);
});

test('Any other game has none', () => {
  assert.deepEqual(tipFor({}), []);
});
