// The game a recomp is based on, and who made it, are the same on the desktop, in Big Picture and on a phone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), phone = read('phone.js'), games = read('games.js');
const fn = (src, name, indent = '') => {
  const start = src.indexOf(`\n${indent}function ${name}(`) + 1;
  assert.ok(start > 0, name);
  return src.slice(start, src.indexOf(`\n${indent}}`, start) + indent.length + 2) + '\n';
};
const line = (src, name) => {
  const found = src.match(new RegExp(`^ *const ${name} = .*$`, 'm'));
  assert.ok(found, name);
  return found[0] + '\n';
};
const none = () => '';
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));

// `devs`: the developer pages, by the id a recomp gives as its `dev`.
function load(devs = {}) {
  const c = vm.createContext({
    S: { library: {}, updates: {}, running: new Set() }, index: () => ({ devs: new Map(Object.entries(devs)) }),
    esc: (s) => String(s ?? ''), t: (s) => s, tf: fill, htmlFill: fill, htmlIn: fill, shownConsoles: (a) => [a.origin].filter(Boolean),
    consoleHTML: (a) => (a.origin === 'n64' ? 'Nintendo 64' : ''), logoOf: none, conMark: none, stateOf: none, sizeOf: none, scoreNow: none, ctaHTML: none, failBox: none, noticeBox: none, versionOf: none, gamePlaytime: none, playBox: none, GENRES: {}, TICK: none, followBtn: none, SITE: '',
  });
  const names = line(app, 'devOf') + line(app, 'repoOwner') + line(app, 'devPic') + line(app, 'devName');
  vm.runInContext(names + fn(app, 'devLine') + fn(app, 'byLine') + fn(games, 'basedGame') + fn(tv, 'basedLine', '  ') + fn(phone, 'bpInfo', '  ') + 'globalThis.devName = devName;', c);
  return c;
}
const OCARINA = { id: 'soh', name: 'Ship', game: 'Ocarina of Time', origin: 'n64', repo: 'team/soh' };
const PACK_GAME = { id: 'pack--one', name: 'Game One', game: 'Game One', parent: 'pack', origin: 'n64', repo: 'team/pack' };

test('Big Picture names the game a recomp is based on, and its console', () => {
  assert.equal(load().basedLine(OCARINA, ''), '<p class="tv-based"><span>Based on <b>Ocarina of Time</b> · Nintendo 64</span></p>');
});

test('Big Picture doesn\'t say one game of a pack is based on itself', () => {
  assert.equal(load().basedLine(PACK_GAME, ''), '<p class="tv-based"><span>Nintendo 64</span></p>');
});

test('the phone doesn\'t say one game of a pack is based on itself', () => {
  const c = load();
  assert.match(c.bpInfo(OCARINA, true), /Based on Ocarina of Time/);
  assert.doesNotMatch(c.bpInfo(PACK_GAME, true), /Based on/);
});

test('a game in two editions is named with both, in plain words too', () => {
  const solo = { id: 'solo', name: 'Solo', game: 'Game (Switch)', _basedOn: ['Game (Switch)', 'Game (PS4)'] };
  assert.equal(load().basedGame(solo, true), 'Game (Switch) or Game (PS4)');
});

test('without an author, a recomp is by its project\'s owner', () => {
  const c = load();
  assert.equal(c.devName(OCARINA), 'team');
  assert.equal(c.byLine(OCARINA), 'By team');
  assert.match(c.devLine(OCARINA), /By <b>team<\/b>/);
  assert.match(c.bpInfo(OCARINA, true), /by team/);
});

test('a search finds a recomp by the name it says made it', () => {
  const c = load({ harbour: { slug: 'harbour', name: 'Harbour Masters' } });
  Object.assign(c, { recompName: (a) => a.name, originName: String, tagsOf: () => [] });
  const words = vm.runInContext(line(app, 'searchText') + 'searchText;', c);
  assert.match(words(OCARINA), /\bteam\b/);
  assert.match(words({ ...OCARINA, dev: 'harbour', author: 'someone' }), /someone Harbour Masters/);
});

test('the name on their developer page wins over the author', () => {
  const c = load({ harbour: { slug: 'harbour', name: 'Harbour Masters' } });
  assert.equal(c.devName({ ...OCARINA, dev: 'harbour', author: 'someone' }), 'Harbour Masters');
});
