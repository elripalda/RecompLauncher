// #1048: a game's versions list says when each version last came out, on the desktop, in Big Picture
// and on a phone. The lists run as they are, over two made-up versions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), phone = read('phone.js');
const VER_ROW = app.match(/^function verRow\([^]*?^}/m)[0];
const DATE = app.match(/^const DAY_ONLY = .*\nconst date = [^]*?^};/m)[0];
const PICK_VERSION = tv.match(/^ {2}function pickVersion\([^]*?^ {2}}/m)[0];
const VERS_SHEET = phone.match(/^ {2}function versSheet\([^]*?^ {2}}/m)[0];

const DATED = { id: 'dated', name: 'Dated', author: 'Ann', released: '2026-03-04' };
const UNDATED = { id: 'undated', name: 'Undated', author: 'Bo' };

// The three lists over these versions. pickVersion and versSheet both hand their list to `sheet`.
function load(list) {
  const g = { id: 'g', name: 'Game', pick: 'none', list };
  const none = () => '';
  const shown = [];
  const c = vm.createContext({
    S: { library: {}, running: new Set() }, TV: { sheet: {} }, g, curLocale: () => 'en-US', byId: (id) => list.find((v) => v.id === id),
    appOf: (id) => list.find((v) => v.id === id), verGroup: () => g, pickWhy: none, recompName: (v) => v.name, recompPlaytime: () => null, devOf: () => null,
    devName: (v) => v.author, packTag: none, packLine: none, runScore: none, OS_SHORT: () => [], OS_NAME: {}, osIcon: none, verIcon: none, pic: none, ic: none,
    coverBox: none, fmtN: String, playedFor: none, TICK: none, $: () => null, root: null, esc: (s) => String(s ?? ''), t: (s) => s, tn: (n, one, many) => many,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), sheet: (a, b) => shown.push(b || a),
  });
  vm.runInContext([DATE, VER_ROW, PICK_VERSION, VERS_SHEET].join('\n'), c);
  const run = (code) => vm.runInContext(code, c);
  return {
    desktop: () => run(`verRow(g.list[0], '', g)`),
    bigPicture: () => { run(`pickVersion('${list[0].id}')`); return shown.pop()[0].sub; },
    phone: () => { run(`versSheet('${list[0].id}')`); return shown.pop(); },
  };
}

test('the desktop list says when a version last came out', () => {
  assert.match(load([DATED]).desktop(), /<small>Latest release Mar 4, 2026<\/small>/);
});

test('Big Picture\'s list says when a version last came out', () => {
  assert.equal(load([DATED]).bigPicture(), 'Ann · Latest release Mar 4, 2026');
});

test('the phone\'s list says when a version last came out', () => {
  assert.match(load([DATED]).phone(), /<span class="ph-gsub">Latest release Mar 4, 2026<\/span>/);
});

test('a version with no release date has no such line anywhere', () => {
  const l = load([UNDATED]);
  for (const list of [l.desktop(), l.bigPicture(), l.phone()]) assert.doesNotMatch(list, /Latest release/);
});
