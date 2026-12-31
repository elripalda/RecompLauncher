// The row over the Library's games: tabs once an emulator is in it (a program the player adds games
// to), then the filters. On the desktop and in Big Picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const line = (src, name) => src.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0];
const fn = (src, name) => src.match(new RegExp(`^( *)function ${name}\\([^]*?^\\1}`, 'm'))[0];

const BY = { plugin: 'dolphin', name: 'Dolphin', icon: 'icon.svg' };
const HOPPER = { id: 'hopper' }, TUNDRA = { id: 'tundra' };
const EMU = { id: 'own-emu', added_by: BY }, EMBER = { id: 'own-emu--ember', added_by: BY };
const ALL = [HOPPER, TUNDRA, EMU, EMBER];

function launcher(games = ALL, { tab = 'all', filter = 'all', updates = [], favs = [], saved = [], coming = [], paused = {} } = {}) {
  const S = { view: 'library', lq: '', lib: { tab, filter, sort: 'az', origin: '' }, library: Object.fromEntries(games.map((g) => [g.id, g])),
    gameSets: { 'own-emu': { takes: ['iso'] } }, subs: { 'own-emu--ember': { rid: 'own-emu', game: { file: 'ember.iso' } } }, updates: Object.fromEntries(updates.map((id) => [id, 'v2'])), settings: { ui: {} }, jobs: {}, paused, running: new Set(), uninstalling: new Set() };
  const c = vm.createContext({ S, TV: { view: 'library' }, N_: (s) => s, t: (s) => s, esc: String, fmtNum: String, STAR: '', PLUS: '',
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n),
    parentId: (id) => id.split('--')[0], libRecs: () => Object.values(S.library), libApp: (g) => ({ id: g.id, name: g.id }),
    savedItems: () => [...coming, ...saved].map((id) => ({ g: { id }, a: { id, name: id }, saved: true, coming: coming.includes(id) })), favs: () => favs, libConsoles: () => [],
    needsCopySetup: (g) => !!g.setup, readyToPlay: (g) => !g.setup, index: () => ({ titles: new Map() }), updateLibrary: () => {},
    media: (u) => u, backdrop: () => '', bar: () => '', hints: () => '', region: String, libView: (list) => list.map((a) => `<i data-game="${a.id}"></i>`).join('') });
  vm.runInContext([require('./play-order.cjs'), require('./added-games.cjs'), require('./library-tabs.cjs'), line(app, 'PUZZLE'), line(app, 'plugMarkSay'),
    ...['plugMark', 'gameCount', 'readyGames', 'plugRecs', 'libFilterOk', 'sortLib', 'libList', 'libCountLine', 'libChips'].map((n) => fn(app, n)),
    line(tv, 'installed'), line(tv, 'plugIcon'), fn(tv, 'libTabRow'), fn(tv, 'pageLibrary')].join('\n'), c);
  c.libFilterOk();
  return c;
}
const tabs = (c) => [...c.libChips().matchAll(/data-tab="(\w+)">(\w+) <span class="tab-n">(\d+)/g)].map((m) => `${m[2]} ${m[3]}`);
const filters = (c) => [...c.libChips().matchAll(/data-f="\w+">([^<]+) <b>(\d+)/g)].map((m) => `${m[1]} ${m[2]}`);
const shown = (c) => [...c.libList().map((x) => x.a.id)];

test('without an emulator there are no tabs, and the filters start with All', () => {
  const c = launcher([HOPPER, TUNDRA]);
  assert.deepEqual(tabs(c), []);
  assert.deepEqual(filters(c), ['All 2']);
});

test('with an emulator the tabs stand first, and their All is the only one', () => {
  const c = launcher();
  assert.deepEqual(tabs(c), ['All 4', 'Games 3', 'Emulators 1']);
  assert.deepEqual(filters(c), ['From Plugins 2']);
});

test('a tab with nothing in it is not there', () => {
  assert.deepEqual(tabs(launcher([EMU])), ['All 1', 'Emulators 1']);
});

test('Games leaves the emulator out and keeps the games added to it', () => {
  assert.deepEqual(shown(launcher(ALL, { tab: 'games' })), ['hopper', 'own-emu--ember', 'tundra']);
});

test('Emulators has only the emulator', () => {
  assert.deepEqual(shown(launcher(ALL, { tab: 'emus' })), ['own-emu']);
});

test('the line under the title counts games on All and on Games', () => {
  assert.match(launcher().libCountLine(), /^3 games\./);
  assert.match(launcher(ALL, { tab: 'games' }).libCountLine(), /^3 games\./);
});

test('the line under the title counts emulators on Emulators, and where there is nothing else', () => {
  assert.match(launcher(ALL, { tab: 'emus' }).libCountLine(), /^1 emulator\./);
  assert.match(launcher([EMU]).libCountLine(), /^1 emulator\./);
});

test('a filter counts what is in the open tab and goes when that is nothing', () => {
  const more = { updates: ['hopper', 'tundra'], favs: ['hopper', 'own-emu'] };
  assert.deepEqual(filters(launcher(ALL, more)), ['Update ready 2', 'Favorites 2', 'From Plugins 2']);
  assert.deepEqual(filters(launcher(ALL, { ...more, tab: 'games' })), ['Update ready 2', 'Favorites 1', 'From Plugins 1']);
  assert.deepEqual(filters(launcher(ALL, { ...more, tab: 'emus' })), ['Favorites 1']);
});

test('Update All means every update, whatever tab is open', () => {
  assert.match(launcher(ALL, { tab: 'emus', updates: ['hopper', 'tundra'] }).libChips(), /Update All \(2\)/);
});

test('a paused update is not ready in its tab either', () => {
  const c = launcher(ALL, { tab: 'emus', filter: 'update', updates: ['own-emu'], paused: { 'own-emu': {} } });
  assert.deepEqual(filters(c), []);
  assert.equal(c.S.lib.filter, 'all');
});

test('From Plugins comes last, also after Not Installed', () => {
  const c = launcher([HOPPER, EMBER], { favs: ['hopper'], saved: ['later'] });
  assert.deepEqual(filters(c), ['All 3', 'Installed 2', 'Favorites 1', 'Not Installed 1', 'From Plugins 1']);
});

test('a running download is shown, but is not one of Not Installed', () => {
  const c = launcher([HOPPER], { saved: ['later'], coming: ['emu'] });
  assert.ok(shown(c).includes('emu'));
  assert.ok(filters(c).includes('Not Installed 1'));
  assert.deepEqual(shown(launcher([HOPPER], { saved: ['later'], coming: ['emu'], filter: 'saved' })), ['later']);
});

test('From Plugins is left out where everything is from a plugin', () => {
  assert.deepEqual(filters(launcher(ALL, { tab: 'emus' })), []);
  assert.equal(launcher(ALL, { tab: 'emus', filter: 'plug' }).S.lib.filter, 'all');
});

test('an update of the emulator is not one of each game added to it', () => {
  assert.deepEqual(shown(launcher(ALL, { filter: 'update', updates: ['own-emu'] })), ['own-emu']);
});

test('a filter with nothing in the open tab goes back to off', () => {
  assert.equal(launcher(ALL, { tab: 'emus', filter: 'update', updates: ['hopper'] }).S.lib.filter, 'all');
});

test('Installed goes back to off in a tab where nothing is installed', () => {
  assert.equal(launcher([EMU], { tab: 'games', filter: 'inst', saved: ['later'] }).S.lib.filter, 'all');
  assert.equal(launcher([EMU, HOPPER], { tab: 'games', filter: 'inst', saved: ['later'] }).S.lib.filter, 'inst');
});

test('once the emulator is gone the open tab is All again', () => {
  assert.equal(launcher([HOPPER], { tab: 'emus' }).S.lib.tab, 'all');
});

const press = (c, f) => { c.el = { dataset: { f } }; vm.runInContext(`(() => { switch ('libf') { ${app.match(/^ *case 'libf': .*$/m)[0]} } })()`, c); return c.S.lib.filter; };

test('with tabs, pressing a filter that is on turns it off', () => {
  assert.equal(press(launcher(ALL, { filter: 'plug' }), 'plug'), 'all');
});

test('without tabs, pressing a filter that is on keeps it on', () => {
  assert.equal(press(launcher([HOPPER, EMBER], { filter: 'plug' }), 'plug'), 'plug');
});

test('Big Picture has the tabs over the covers only with an emulator', () => {
  assert.doesNotMatch(launcher([HOPPER, EMBER]).pageLibrary(), /data-libtab/);
  assert.deepEqual([...launcher().pageLibrary().matchAll(/data-libtab="(\w+)"/g)].map((m) => m[1]), ['all', 'games', 'emus']);
});

test('a tab in Big Picture shows only its own', () => {
  const c = launcher();
  c.TV.libTab = 'emus';
  assert.deepEqual([...c.pageLibrary().matchAll(/data-game="([^"]+)"/g)].map((m) => m[1]), ['own-emu']);
});

test('only a game a plugin added has the plugin on its Big Picture cover', () => {
  const c = launcher();
  const icon = (id) => vm.runInContext(`plugIcon({ id: '${id}' })`, c);
  assert.equal(icon('hopper'), '');
  assert.match(icon('own-emu--ember'), /class="tv-plug plug-mark"[^>]*><img src="local:icon.svg"/);
});

// Cover Flow's size (--fk) and the room it leaves for the tabs (--tabs) on a page this high.
function flowRoom(tabs, height = 1080) {
  const set = {}, style = { setProperty: (k, v) => { set[k] = v; } };
  const c = vm.createContext({ stage: () => ({ style, classList: { toggle: () => {} } }), stageSize: () => [1920, height], root: { clientWidth: 1920, clientHeight: height, style }, CUT: {}, TV: {}, zoomed: () => false,
    $: (q) => (q === '.flowreg .tv-chips' && tabs ? {} : null), window: { osk: { fit: () => {} } } });
  vm.runInContext(fn(tv, 'fit') + '\nfit();', c);
  return { size: Number(set['--fk']), tabs: set['--tabs'] };
}

test('Cover Flow keeps its size without tabs and makes room for them', () => {
  assert.deepEqual(flowRoom(false), { size: 1, tabs: '0px' });
  for (const height of [800, 1000, 1080]) {
    assert.equal(flowRoom(true, height).tabs, '92px');
    assert.ok(flowRoom(true, height).size < flowRoom(false, height).size);
    // At full size the row and its words are about 800 high. The bar and the hints take 256.
    assert.ok(flowRoom(true, height).size * 800 <= height - 256 - 92, `it fits a page ${height} high`);
  }
});

// Which case gets its words and colours after a redraw. `lit`: the one with focus, `last`: the one you were on.
function wordsFor(ids, { lit, last } = {}) {
  const cases = ids.map((id) => ({ dataset: { hero: id }, classList: { contains: () => id === lit } }));
  const written = [], toned = [];
  const c = vm.createContext({ TV: { flowId: last }, $$: () => cases, flowLayout: (el) => written.push(el.dataset.hero), libAppOf: (id) => ({ id }), swapBg: () => {}, setTone: (id) => toned.push(id) });
  vm.runInContext(fn(tv, 'flowFront') + '\nflowFront({});', c);
  assert.deepEqual(toned, written, 'its colours come with its words');
  return written;
}

test('Cover Flow names the case in front while focus is on the tabs', () => {
  assert.deepEqual(wordsFor(['hopper', 'tundra'], { last: 'tundra' }), ['tundra']);
  assert.deepEqual(wordsFor(['own-emu'], { last: 'tundra' }), ['own-emu']);
});

test('Cover Flow leaves the words to a case that has focus, and to a page without cases', () => {
  assert.deepEqual(wordsFor(['hopper', 'tundra'], { lit: 'hopper', last: 'hopper' }), []);
  assert.deepEqual(wordsFor([]), []);
});

// A program a plugin brings says its kind itself, before the launcher has read which games it takes.
const BROUGHT = { id: 'own-new', added_by: { ...BY, kind: 'emulator' } };

test('a program a plugin brings is under Emulators by its kind', () => {
  assert.deepEqual(shown(launcher([HOPPER, BROUGHT], { tab: 'emus' })), ['own-new']);
});

test('a game added to such a program is under Games', () => {
  const added = { id: 'own-new--ember', added_by: BROUGHT.added_by };
  assert.deepEqual(shown(launcher([HOPPER, BROUGHT, added], { tab: 'games' })), ['hopper', 'own-new--ember']);
});

test('a kind this launcher has no tab for is under Games', () => {
  const later = { id: 'own-later', added_by: { ...BY, kind: 'later' } };
  assert.deepEqual(shown(launcher([EMU, later], { tab: 'games' })), ['own-later']);
});

test('only the Emulators tab has Get More, for that kind', () => {
  assert.match(launcher(ALL, { tab: 'emus' }).libChips(), /data-act="plug-more" data-k="emulator"/);
  assert.doesNotMatch(launcher(ALL, { tab: 'games' }).libChips(), /plug-more/);
});

test('Big Picture has Get More on its Emulators tab too', () => {
  const c = launcher();
  c.TV.libTab = 'emus';
  assert.match(c.pageLibrary(), /data-tvact="getmore" data-k="emulator"/);
  c.TV.libTab = 'all';
  assert.doesNotMatch(c.pageLibrary(), /getmore/);
});
