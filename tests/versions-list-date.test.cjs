// #1048: a game's versions list says when each version was last updated, on the desktop, in Big Picture
// and on a phone. The lists run as they are, over made-up versions, on a fixed today.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), phone = read('phone.js');
const VER_ROW = app.match(/^function verRow\([^]*?^}/m)[0];
const AGO = app.match(/^const ago = [^]*?^};/m)[0];
const DATE = app.match(/^const DAY_ONLY = .*\nconst date = [^]*?^};/m)[0];
const WHEN = app.match(/^const bannerWhen = [^]*?^};/m)[0];
// Optional, so that without the change each test fails on its own words instead of the file not loading.
const UPDATED = (app.match(/^const updatedSay = [^]*?^};/m) || [''])[0];
const PICK_VERSION = tv.match(/^ {2}function pickVersion\([^]*?^ {2}}/m)[0];
const VERS_SHEET = phone.match(/^ {2}function versSheet\([^]*?^ {2}}/m)[0];

// Today is Tuesday 10 March 2026, noon on the player's clock.
const TODAY = `{ const now = new Date(2026, 2, 10, 12).getTime(); Date = class extends Date {
  constructor(...a) { super(...(a.length ? a : [now])); }
  static now() { return now; }
}; }`;

const RECENT = { id: 'recent', name: 'Recent', author: 'Ann', blurb: 'With online play', downloads: 12, released: '2026-03-08' };
const OLD = { id: 'old', name: 'Old', author: 'Cy', released: '2026-01-04' };
const UNDATED = { id: 'undated', name: 'Undated', author: 'Bo' };

// The three lists over these versions. pickVersion and versSheet both hand their list to `sheet`.
function load(list, { pick = 'none', why = '' } = {}) {
  const g = { id: 'g', name: 'Game', pick, list };
  const none = () => '';
  const shown = [];
  const c = vm.createContext({
    S: { library: {}, running: new Set() }, TV: { sheet: {} }, g, curLocale: () => 'en-US', byId: (id) => list.find((v) => v.id === id),
    appOf: (id) => list.find((v) => v.id === id), verGroup: () => g, pickWhy: () => why, recompName: (v) => v.name, recompPlaytime: () => null, devOf: () => null,
    devName: (v) => v.page || v.author, packTag: none, packLine: none, runScore: none, OS_SHORT: () => [], OS_NAME: {}, osIcon: none, verIcon: none, pic: none, ic: none,
    coverBox: none, fmtN: String, playedFor: none, TICK: none, $: () => null, root: null, esc: (s) => String(s ?? '').replace(/</g, '&lt;'), t: (s) => s, tn: (n, one, many) => many,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), sheet: (a, b) => shown.push(b || a),
  });
  vm.runInContext([TODAY, AGO, DATE, WHEN, UPDATED, VER_ROW, PICK_VERSION, VERS_SHEET].join('\n'), c);
  const run = (code) => vm.runInContext(code, c);
  return {
    desktop: () => run(`verRow(g.list[0], '', g)`),
    bigPicture: () => { run(`pickVersion('${list[0].id}')`); return shown.pop()[0].sub; },
    phone: () => { run(`versSheet('${list[0].id}')`); return shown.pop(); },
  };
}

test('the desktop list says it right behind the maker', () => {
  assert.match(load([RECENT]).desktop(), /<small><span class="v-dev">Ann<\/span> · Updated this week<\/small>/);
});

test('the phone\'s list says it right behind the maker', () => {
  assert.match(load([RECENT]).phone(), /<span class="ph-gsub"><span class="ph-verby">Ann<\/span> · Updated this week · 12 Downloads<\/span>/);
});

test('Big Picture\'s list says it right behind the maker', () => {
  assert.equal(load([RECENT]).bigPicture(), 'Ann · Updated this week · 12 downloads · With online play');
});

test('a version last updated more than a month ago shows the date', () => {
  const l = load([OLD]);
  for (const list of [l.desktop(), l.bigPicture(), l.phone()]) assert.match(list, /Updated Jan 4, 2026/);
});

test('a version with no release date says nothing about it', () => {
  const l = load([UNDATED]);
  for (const list of [l.desktop(), l.bigPicture(), l.phone()]) assert.doesNotMatch(list, /Updated /);
});

test('a version with no release date leaves no stray separator', () => {
  const l = load([UNDATED]);
  assert.match(l.desktop(), /<small><span class="v-dev">Bo<\/span><\/small>/);
  assert.match(l.phone(), /<span class="ph-gsub"><span class="ph-verby">Bo<\/span><\/span>/);
  assert.equal(l.bigPicture(), 'Bo');
});

// The line is cut after two rows, so a long reason goes behind what's short.
test('in Big Picture the date and the downloads come before the reason it is recommended', () => {
  const l = load([RECENT], { pick: 'recent', why: 'Easy Setup · Settings in the launcher' });
  assert.equal(l.bigPicture(), 'Recommended · Ann · Updated this week · 12 downloads · Easy Setup · Settings in the launcher · With online play');
});

// Each version's one-line summary tells the versions apart. Big Picture's is checked above.
test('the desktop list shows the summary on a line of its own', () => {
  assert.match(load([RECENT]).desktop(), /<small class="v-sum" title="With online play">With online play<\/small>/);
});

test('the phone\'s list shows the summary on a line of its own', () => {
  assert.match(load([RECENT]).phone(), /<span class="ph-gsub" dir="auto">With online play<\/span>/);
});

test('a version with no summary gets no empty line in the desktop list', () => {
  assert.equal(load([UNDATED]).desktop().match(/<small[ >]/g).length, 2); // the maker and the downloads
});

test('a version with no summary gets no empty line in the phone\'s list', () => {
  assert.equal(load([UNDATED]).phone().match(/class="ph-gsub"/g).length, 1);
});

test('a summary is escaped in the desktop and the phone list', () => {
  const l = load([{ ...UNDATED, blurb: '<b>' }]);
  for (const list of [l.desktop(), l.phone()]) assert.doesNotMatch(list, /<b>(<\/small|<\/span|")/);
});

test('all three name the maker as their developer page does', () => {
  const lists = load([{ ...RECENT, page: 'Ann Studios' }]);
  assert.match(lists.desktop(), /<span class="v-dev">Ann Studios<\/span>/);
  assert.match(lists.bigPicture(), /^Ann Studios · /);
  assert.match(lists.phone(), /<span class="ph-gsub">Ann Studios · /);
});
