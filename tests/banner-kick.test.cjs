// The line above a Home banner slide (bannerKick in app.js): why the game is there and one fact, the same
// text on the desktop, Big Picture and the phone. Runs the real functions with a fixed clock, in Athens
// (UTC+2), on Dec 1 2026 at 9:00 in the morning: still Nov 30 a few hours earlier in UTC.
process.env.TZ = 'Europe/Athens';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// From the line that starts with `start` to the first line after it that is just `end`.
function code(start, end) {
  const i = app.indexOf(start);
  assert.ok(i >= 0, start);
  return end ? app.slice(i, app.indexOf(`\n${end}\n`, i) + end.length + 2) : app.slice(i, app.indexOf('\n', i) + 1);
}

const NOW = new Date(2026, 11, 1, 9, 0, 0).getTime();
class FixedDate extends Date {
  constructor(...a) { super(...(a.length ? a : [NOW])); }
  static now() { return NOW; }
}

function kick(info) {
  const c = vm.createContext({
    Date: FixedDate, window: {},
    S: { cat: info === undefined ? {} : { bannerInfo: { game: info } } },
    t: (s) => s, N_: (s) => s, curLocale: () => 'en-US',
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)),
  });
  vm.runInContext([
    code('const ago = (ts) => {', '};'), code('const DAY_ONLY ='), code('const date = (s) => {', '};'),
    code('window.bannerInfo = (id) =>'), code('const BANNER_KINDS = {'),
    code('const bannerWhen = (at) => {', '};'), code('window.bannerKick = (id) => {', '};'),
  ].join('\n').replace(/^window\.(\w+) =/gm, 'var $1 = window.$1 ='), c);
  return { ...vm.runInContext('bannerKick("game")', c) };
}

test('each kind of pick has its own label', () => {
  const labels = { rising: 'Trending', playing: 'Playing Now', updated: 'Just Updated', playtime: 'Most Played', new: 'New Arrival', gem: 'Hidden Gem', popular: 'Most Popular' };
  for (const [kind, label] of Object.entries(labels)) assert.deepEqual(kick({ kind, tag: 'Typed' }), { kind, label, fact: '' }, kind);
});

test('a kind the launcher does not know shows the tag typed on the site', () => {
  assert.deepEqual(kick({ kind: 'spooky', tag: 'Halloween Pick' }), { kind: '', label: 'Halloween Pick', fact: '' });
  assert.deepEqual(kick({ kind: 'toString' }), { kind: '', label: '', fact: '' });
});

test('a place on the chart is the fact', () => {
  assert.deepEqual(kick({ kind: 'rising', rank: 3 }), { kind: 'rising', label: 'Trending', fact: 'No. 3 This Week' });
  assert.equal(kick({ kind: 'updated', rank: 1, at: '2026-12-01' }).fact, 'No. 1 This Week');
});

test('a date with no time counts days on the player\'s calendar', () => {
  assert.equal(kick({ kind: 'updated', at: '2026-12-01' }).fact, 'Updated today');
  // In UTC it's still Nov 30 this morning, and that date is still yesterday here.
  assert.equal(kick({ kind: 'updated', at: '2026-11-30' }).fact, 'Updated yesterday');
  assert.equal(kick({ kind: 'new', at: '2026-11-30' }).fact, 'Released yesterday');
  assert.equal(kick({ kind: 'new', at: '2026-11-28' }).fact, 'Released this week');
  assert.equal(kick({ kind: 'updated', at: '2026-11-20' }).fact, 'Updated last week');
  assert.equal(kick({ kind: 'new', at: '2026-10-01' }).fact, 'Released Oct 1, 2026');
});

test('a full date and time is taken as it is', () => {
  assert.equal(kick({ kind: 'updated', at: '2026-12-01T05:00:00Z' }).fact, 'Updated today');
  assert.equal(kick({ kind: 'updated', at: '2026-11-29T20:00:00+02:00' }).fact, 'Updated yesterday');
  assert.equal(kick({ kind: 'new', at: '2026-11-25T10:00:00Z' }).fact, 'Released this week');
});

test('a date that can\'t be read shows no date', () => {
  for (const at of ['soon', '2026-02-31', '2026-13-01', 42, null, ''])
    assert.deepEqual(kick({ kind: 'updated', at }), { kind: 'updated', label: 'Just Updated', fact: '' }, String(at));
});

test('only Just Updated and New Arrival say when', () => {
  assert.equal(kick({ kind: 'playing', at: '2026-11-30' }).fact, '');
});

test('a game the site said nothing about has nothing to say', () => {
  assert.deepEqual(kick(undefined), { kind: '', label: '', fact: '' });
  assert.deepEqual(kick({}), { kind: '', label: '', fact: '' });
});
