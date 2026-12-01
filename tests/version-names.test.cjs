const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js');
const tv = read('tv.js');
const phone = read('phone.js');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (src, start) => src.slice(src.indexOf(start), src.indexOf('\n', src.indexOf(start)));

// Two recomps of one game. With Show Game Names on, applyCover calls each of them after the game.
function versions() {
  return {
    hookshot: { id: 'hookshot', name: 'Hookshot', game: 'Ocarina of Time', title: 'oot' },
    longshot: { id: 'longshot', name: 'Longshot', game: 'Ocarina of Time', title: 'oot' },
  };
}

function context(names = {}) {
  const ids = versions();
  const c = vm.createContext({
    S: { settings: { ui: { game_names: true, names } }, library: { hookshot: {}, longshot: {} }, running: new Set() },
    ART_KINDS: [],
    esc: String,
    t: (s) => s,
    tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n),
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    fmtN: String,
  });
  vm.runInContext(fn(app, 'applyCover'), c);
  vm.runInContext(line(app, 'const gameKey').replace('const ', 'var '), c);
  vm.runInContext(line(app, 'const ownName').replace('const ', 'var '), c);
  c.byId = (id) => c.applyCover(ids[id], id);
  const g = { id: 'oot', name: 'Ocarina of Time', pick: 'longshot', list: [ids.hookshot, ids.longshot], every: [ids.hookshot, ids.longshot] };
  c.verGroup = () => g;
  for (const id of Object.keys(ids)) c.byId(id);
  return { c, ids, g };
}

test('with Show Game Names on, a version still goes by its own name', () => {
  const { c, ids } = context();
  assert.equal(ids.hookshot.name, 'Ocarina of Time');
  assert.equal(c.ownName(ids.hookshot), 'Hookshot');
  assert.equal(c.ownName(ids.longshot), 'Longshot');
});

test("a name the player gave one version stays that version's name", () => {
  const { c, ids } = context({ hookshot: 'My Zelda' });
  assert.equal(c.ownName(ids.hookshot), 'My Zelda');
  assert.equal(c.ownName(ids.longshot), 'Longshot');
});

test('a version nobody renamed is called by its own name before and after Show Game Names', () => {
  const { c, ids } = context();
  c.S.settings.ui.game_names = false;
  c.byId('hookshot');
  assert.equal(ids.hookshot.name, 'Hookshot');
  assert.equal(c.ownName(ids.hookshot), 'Hookshot');
});

test("the desktop's versions menu lists each version by its own name", () => {
  const { c, ids, g } = context();
  Object.assign(c, {
    recompPlaytime: () => null, devOf: () => null, packTag: () => '', runScore: () => '', OS_SHORT: () => [],
    verIcon: () => '', pic: () => '', osIcon: () => '', OS_NAME: {}, playedFor: () => '', TICK: () => '',
  });
  vm.runInContext(fn(app, 'verRow'), c);
  const html = g.list.map((v) => c.verRow(v, 'hookshot', g)).join('');
  assert.match(html, /<b>Hookshot<\/b>/);
  assert.match(html, /<b>Longshot<\/b>/);
  assert.doesNotMatch(html, /<b>Ocarina of Time<\/b>/);
  assert.equal(ids.hookshot.name, 'Ocarina of Time');
});

test("the Play button's menu names each installed version by its own name", () => {
  const { c } = context();
  c.index = () => ({ titles: new Map([['oot', c.verGroup()]]) });
  vm.runInContext(line(app, 'const otherInstalled').replace('const ', 'var '), c);
  vm.runInContext(line(app, 'const playPicks').replace('const ', 'var '), c);
  const labels = c.playPicks(c.byId('hookshot')).map((x) => x.label);
  assert.deepEqual(Array.from(labels), ['Play Hookshot', 'Play Longshot']);
});

test('A Better Version Is Out names the better version by its own name', () => {
  const { c, ids } = context();
  c.betterOf = () => ids.longshot;
  vm.runInContext(fn(app, 'betterNote'), c);
  const html = c.betterNote(ids.hookshot);
  assert.match(html, /Longshot is the version of Ocarina of Time most players should use now\./);
  assert.match(html, />Switch to Longshot</);
});

test('the switch question names both versions by their own names', async () => {
  const { c } = context();
  let asked = '';
  const account = read('account.js');
  Object.assign(c, { ask: async (title, body) => { asked = title + body; return null; }, otherInstalled: () => [c.byId('hookshot')], notSupportedNote: () => '', NOT_SUPPORTED: '', NOT_SUPPORTED_TEXT: '' });
  vm.runInContext(fn(account, 'askSwitch'), c);
  await c.askSwitch('longshot');
  assert.match(asked, /^Switch from Hookshot to Longshot\?/);
  assert.match(asked, /your saves from Hookshot come along/);
});

test("Big Picture's versions sheet lists each version by its own name", () => {
  const { c } = context();
  let items = [];
  Object.assign(c, { TV: { sheet: {} }, sheet: (title, list) => { items = Array.from(list); }, packLine: () => '', $: () => null, root: null });
  vm.runInContext(fn(tv, 'pickVersion', '  '), c);
  c.pickVersion('hookshot');
  assert.deepEqual(items.map((x) => x.label), ['Hookshot', 'Longshot']);
});

test("the phone's versions sheet lists each version by its own name", () => {
  const { c } = context();
  let html = '';
  Object.assign(c, { sheet: (h) => { html = h; }, devName: () => '', coverBox: () => '', ic: () => '' });
  c.appOf = c.byId;
  vm.runInContext(fn(phone, 'versSheet', '  '), c);
  c.versSheet('hookshot');
  assert.match(html, /<span class="ph-gname">Hookshot<\/span>/);
  assert.match(html, /<span class="ph-gname">Longshot<\/span>/);
});

test('the versions pill counts the installed versions as the Library has them now', () => {
  const { c, ids } = context();
  vm.runInContext('var LAYERS = "";', c);
  vm.runInContext(fn(app, 'verPill'), c);
  assert.match(c.verPill(ids.longshot), /<em>2 installed<\/em>/);
  delete c.S.library.hookshot;
  assert.doesNotMatch(c.verPill(ids.longshot), /installed/);
  // The game page draws its title (with the pill) again whenever the Library changes.
  assert.match(fn(app, 'refreshGame'), /if \(title\) morph\(title, gameTitle\(a, id\)\);/);
  assert.match(fn(app, 'gameTitle'), /\$\{verPill\(a\)\}/);
});
