// A pack has no console of its own, only its games have one: what it says, and where the console
// filters find it, is worked out from them (games.js shownConsoles).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), games = read('games.js'), tv = read('tv.js'), phone = read('phone.js');
const line = (src, name) => src.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0];
const fn = (src, name) => src.match(new RegExp(`^( *)function ${name}\\([^]*?^\\1}`, 'm'))[0];
const none = () => '';
const yes = () => true;

const NAMES = { ps2: 'PlayStation 2', x360: 'Xbox 360', switch: 'Nintendo Switch', ps4: 'PlayStation 4', n64: 'Nintendo 64' };
const pack = (id, origin, consoles) => ({ id, name: id, origin, games: consoles.map((con, i) => ({ id: 'g' + i, name: `Game ${i}`, ...(con ? { origin: con } : {}) })) });

// As the catalog has them: Guitar Dream Engine names every game's console, GHClassic one of its four,
// Gen2Recomped none.
const GDE = pack('gde', 'ps2', ['ps2', 'x360', 'ps2', 'x360']);
const GHC = pack('ghc', 'ps2', ['', '', 'x360', '']);
const GEN2 = pack('gen2', 'gbc', ['', '', '']);
const UNKNOWN = pack('unknown', '', ['', '']);
const SOLO = { id: 'solo', name: 'Solo', origin: 'n64' };
const DUO = { id: 'duo', name: 'Duo', origin: 'ps4', games: [{ id: 'sw', name: 'Duo', console: 'switch' }, { id: 'ps', name: 'Duo: Complete', console: 'ps4', edition_of: 'sw' }] };
const EDITIONS = { duo: { games: DUO.games, editions: {} } };

function load(apps, { gameSets = {}, library = {}, ui = {} } = {}) {
  const ids = new Map(structuredClone(apps).map((a) => [a.id, a]));
  const c = vm.createContext({
    S: { jobs: {}, settings: { ui }, gameSets, library, updates: {}, find: {}, lib: { filter: 'all', sort: 'az', origin: '' }, q: '', lq: '', cat: { origins: Object.entries(NAMES).map(([id, name]) => ({ id, name })), labels: { ps2: { src: 'ps2.png' }, x360: { src: 'x360.png' } } } },
    GENRES: {}, CHEV_L: '', DISC_S: '', TICK: none, ids, byId: (id) => ids.get(id), libApp: (g) => ids.get(g.id), t: (x) => x, tf: (x) => x,
    tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n), listOf: (l) => l.join(', '), media: (x) => x, verGroup: () => null, gameArt: () => '', isHidden: () => false,
  });
  c.window = c;
  c.index = () => ({ ids });
  const run = (src) => vm.runInContext(src, c);
  for (const name of ['esc', 'originName', 'originsAZ', 'ART_KINDS']) run(line(app, name));
  run(app.slice(app.indexOf('const CONSOLES = '), app.indexOf('\n// A console\'s name')));
  run(fn(app, 'isPackPage'));
  run(fn(app, 'sortLib'));
  run(games);
  run('addGameApps(ids); for (const a of [...ids.values()]) wearEdition(a);');
  return c;
}
const words = (apps, id, options) => vm.runInContext(`consoleWords(byId('${id}'))`, load(apps, options));
const html = (apps, id, options) => vm.runInContext(`consoleHTML(byId('${id}'))`, load(apps, options));

test('a pack whose games are all on one console says that console, not the listing\'s', () => {
  assert.equal(words([pack('p', 'ps2', ['x360', 'x360'])], 'p'), 'Xbox 360');
});

test('a pack on several consoles says how many, each counted once', () => {
  assert.equal(words([GDE], 'gde'), '2 Consoles');
});

test('the count names every console when pointed at and to a screen reader', () => {
  assert.equal(html([GDE], 'gde'), '<abbr class="con-count" title="PlayStation 2, Xbox 360">2 Consoles<small class="sr">: PlayStation 2, Xbox 360</small></abbr>');
});

test('a game without a console counts under the listing\'s', () => {
  assert.equal(words([GHC], 'ghc'), '2 Consoles');
  assert.deepEqual([...vm.runInContext("shownConsoles(byId('ghc'))", load([GHC]))], ['ps2', 'x360']);
});

test('a pack whose games name none says the listing\'s', () => {
  assert.equal(words([pack('p', 'n64', ['', ''])], 'p'), 'Nintendo 64');
});

test('a pack with no console known anywhere says nothing', () => {
  assert.equal(html([UNKNOWN], 'unknown'), '');
});

test('a pack counts every console of a game it carries in editions', () => {
  const trio = { id: 'trio', name: 'Trio', origin: 'n64', games: [...DUO.games, { id: 'two', name: 'Two' }] };
  const gameSets = { trio: { games: trio.games, editions: {} } };
  assert.equal(words([trio], 'trio', { gameSets }), '3 Consoles');
});

test('a single game says its own console', () => {
  assert.equal(html([SOLO], 'solo'), 'Nintendo 64');
});

test('a recomp that is one game in several editions is no pack: its page names each, a list its listing\'s', () => {
  const c = load([DUO], { gameSets: EDITIONS });
  assert.equal(vm.runInContext("consoleHTML(byId('duo'), consolesOf(byId('duo')))", c), 'Nintendo Switch · PlayStation 4');
  assert.equal(vm.runInContext("consoleWords(byId('duo'))", c), 'PlayStation 4');
});

test('the filters find a pack under each of its games\' consoles, and only those', () => {
  const c = load([pack('p', 'n64', ['ps2', 'x360'])]);
  const found = Object.keys(NAMES).filter((o) => c.onConsole(c.byId('p'), o));
  assert.deepEqual(found, ['ps2', 'x360']);
});

test('the filters find a game in editions under each edition\'s console', () => {
  const c = load([DUO], { gameSets: EDITIONS });
  assert.ok(c.onConsole(c.byId('duo'), 'switch') && c.onConsole(c.byId('duo'), 'ps4'));
});

test('Big Picture\'s console choices count what the Catalog finds under each', () => {
  const c = load([GDE, GHC, SOLO, DUO, pack('p', 'n64', ['switch', 'switch'])], { gameSets: EDITIONS });
  c.isHidden = (id) => id === 'ghc--g2'; // GHClassic's one Xbox 360 game
  const top = [...c.ids.values()].filter((a) => !a.parent);
  Object.assign(c, {
    visible: () => top, byGame: () => false, forOS: yes, showOk: yes, runsFits: yes, runsPick: none, tagsOf: () => [], keepEnded: yes,
    byDlConsolesFirst: () => 0, oneEach: (l) => l, sideBySide: (l) => l, turnkeyFirst: (l) => l, asRecomp: (a) => a, recompName: (a) => a.name,
  });
  vm.runInContext(line(app, 'recompCount') + '\n' + line(app, 'soonLast'), c);
  vm.runInContext(fn(app, 'discoverList'), c);
  const offered = Object.fromEntries(c.consoleChoices(top).map(([o, n]) => [o.id, n]));
  assert.deepEqual(offered, { ps2: 2, x360: 1, n64: 1, switch: 2, ps4: 1 });
  for (const [id, n] of Object.entries(offered)) {
    c.S.find = { origin: id };
    c.discoverList();
    assert.equal(c.S.findCount, n, id);
  }
});

test('every console the Library offers keeps when picked, and finds a game', () => {
  const library = { duo: { id: 'duo' }, ghc: { id: 'ghc' }, solo: { id: 'solo' } };
  const c = load([DUO, GHC, SOLO], { gameSets: EDITIONS, library });
  Object.assign(c, { savedItems: () => [], N_: (s) => s, gameCount: (l) => l.length, parentId: (id) => id.split('--')[0], needsCopySetup: () => false, favs: () => [] });
  c.expandLib();
  vm.runInContext(require('./library-tabs.cjs') + ['libFilterOk', 'libList'].map((name) => fn(app, name)).join('\n') + line(app, 'libConsoles'), c);
  const offered = [...vm.runInContext('libConsoles()', c)].sort();
  assert.deepEqual(offered, ['n64', 'ps2', 'ps4', 'switch', 'x360']);
  for (const o of offered) {
    c.S.lib.origin = o;
    assert.ok(c.libList().length, o);
    assert.equal(c.S.lib.origin, o);
  }
});

test('the Library offers the console of a game that is saved but not installed', () => {
  const c = load([DUO, SOLO], { gameSets: EDITIONS, library: { solo: { id: 'solo' } } });
  Object.assign(c, { savedItems: () => [{ g: { id: 'duo' }, a: c.byId('duo'), saved: true }], N_: (s) => s, gameCount: (l) => l.length, parentId: (id) => id.split('--')[0], needsCopySetup: () => false, favs: () => [] });
  c.expandLib();
  vm.runInContext(require('./library-tabs.cjs') + ['libFilterOk', 'libList'].map((name) => fn(app, name)).join('\n') + line(app, 'libConsoles'), c);
  assert.deepEqual([...vm.runInContext('libConsoles()', c)].sort(), ['n64', 'ps4', 'switch']);
  c.S.lib.origin = 'ps4';
  assert.deepEqual([...c.libList().map((x) => x.a.id)], ['duo']);
});

test('the phone groups a pack under each of its consoles, with their dots before its count', () => {
  const c = load([GDE, SOLO]);
  c.list = [c.byId('gde'), c.byId('solo')];
  c.byDl = () => 0;
  const at = vm.runInContext(`(() => { ${['conDot', 'conMark'].map((name) => line(phone, name)).join('\n')} ${fn(phone, 'consoles')} return { groups: consoles(list), marks: list.map(conMark) }; })()`, c);
  assert.deepEqual([...at.groups].map((g) => [g.k, g.list.length]).sort(), [['n64', 1], ['ps2', 1], ['x360', 1]]);
  assert.match(at.marks[0], /^<span class="con-dots"><i class="con-dot" style="--c:#3d7dd8"><\/i><i class="con-dot" style="--c:#5dc21e"><\/i><\/span>$/);
  assert.match(at.marks[1], /--c:#e2453c/);
});

test('the Home banner, tiles and Big Picture say a pack\'s count', () => {
  const c = load([GDE]);
  c.a = c.byId('gde');
  Object.assign(c, { bannerKick: () => ({}), logoOf: none, heroKick: none, htmlIn: (s, v) => v.game, gamePlaytime: none, storeVersion: none, timeLine: none, wideArt: none, packFour: none });
  vm.runInContext(fn(app, 'slideKick') + fn(app, 'tileBasedOn'), c);
  assert.match(c.slideKick(c.a), /2 Consoles/);
  assert.match(c.tileBasedOn(c.a, false), /2 Consoles/);
  c.a.game = 'Game 0';
  assert.match(vm.runInContext(`(() => { ${fn(tv, 'listPane')} return listPane(a); })()`, c), /2 Consoles/);
});

test('on the desktop, a pack\'s page opens its console names when its line has keyboard focus', () => {
  const c = load([GDE]);
  const kick = c.consoleLine(c.byId('gde'), 'con-line', '', { page: true });
  assert.match(kick, /^<span class="con-line has-tip" tabindex="0">/);
  const pop = { classList: { toggle() {} }, style: {}, offsetWidth: 150, setAttribute() {}, remove() {} };
  const tip = { innerHTML: kick.slice(kick.indexOf('role="tooltip">')), classList: { contains: () => false } };
  const focusedLine = { querySelector: () => tip, getBoundingClientRect: () => ({ top: 300, bottom: 320, left: 40 }) };
  focusedLine.closest = (sel) => (sel === '.gp-name .con-line.has-tip' ? focusedLine : null);
  const on = {};
  const shown = [];
  c.innerHeight = 900;
  c.innerWidth = 1440;
  c.document = { activeElement: focusedLine, getElementById: () => null, createElement: () => pop, body: { append: (x) => shown.push(x) }, addEventListener: (name, f) => { on[name] = f; } };
  vm.runInContext(app.slice(app.indexOf('function conPopShow('), app.indexOf('function tile(')), c);
  on.focusin();
  assert.deepEqual(shown, [pop]);
  assert.match(pop.innerHTML, /PlayStation 2[^]*Xbox 360/);
});

// The floating list app.js opens for a line at `left`, when the pointer goes over `target`.
function pointAt(target, line, { left = 40, width = 200 } = {}) {
  const c = load([GDE]);
  const pop = { classList: { toggle() {} }, style: {}, offsetWidth: width, offsetHeight: 100, setAttribute() {}, remove() {} };
  const on = {};
  const shown = [];
  line.getBoundingClientRect = () => ({ top: 300, bottom: 320, left });
  Object.assign(c, { innerHeight: 900, innerWidth: 1000 });
  c.document = { activeElement: null, getElementById: () => null, createElement: () => pop, body: { append: (x) => shown.push(x) }, addEventListener: (name, f) => { on[name] = f; } };
  vm.runInContext(app.slice(app.indexOf('function conPopShow('), app.indexOf('function tile(')), c);
  on.mouseover({ target });
  return shown[0];
}
// What the pointer is over: a tile's line with a list, or the cover above it.
function tileParts() {
  const line = { querySelector: () => ({ innerHTML: 'the list', classList: { contains: () => false } }) };
  line.closest = (sel) => (sel.includes('.tile .con-line.has-tip') ? line : null);
  return { line, cover: { closest: () => null } };
}

test('pointing at the line under a tile\'s name opens its list', () => {
  const { line } = tileParts();
  assert.equal(pointAt(line, line).innerHTML, 'the list');
});

test('pointing at a tile\'s cover opens nothing, so the cover stays in view', () => {
  const { line, cover } = tileParts();
  assert.equal(pointAt(cover, line), undefined);
});

test('a list at the window\'s right edge stays inside it', () => {
  const { line } = tileParts();
  assert.equal(pointAt(line, line, { left: 950, width: 300 }).style.left, '692px');
});

test('on the desktop, a pack\'s page has that line above its name', () => {
  const c = load([GDE]);
  Object.assign(c, { wantCounts: none, loadMods: none, loadSetup: none, noEditionYet: () => false, pageWall: none, packFour: none, packWall: () => [], tileThumb: () => 0, pic: none, thumbOf: none });
  for (const name of ['gameTitle', 'actions', 'soonNote', 'replacedNote', 'betterNote', 'badNote', 'stateNote', 'includesBox', 'gameBody']) c[name] = none;
  Object.assign(c.S, { mods: {}, setup: {} });
  c.gameTabs = () => [];
  vm.runInContext(fn(app, 'edKick') + fn(app, 'pageGame'), c);
  assert.match(c.pageGame('gde'), /<div class="gp-name"><span class="kick ed-kick"><span class="con-line has-tip" tabindex="0"><span class="con-dots">(?:<i class="con-dot" [^>]+><\/i>){2}<\/span><span class="con-name">2 Consoles</);
});

test('in Big Picture, a controller reaches a pack\'s consoles on its page, and focus opens their names', () => {
  const c = load([GDE]);
  const chip = vm.runInContext(`(() => { ${fn(tv, 'conChip')} return conChip(byId('gde')); })()`, c);
  assert.match(chip, /^<span class="k k1 tv-edchip" data-f data-key="g-consoles"><span class="tv-con has-tip">/);
  assert.match(chip, /role="tooltip">[^]*PlayStation 2[^]*Xbox 360/);
  // focus() gives the chip the class that the stylesheet opens the list for.
  const classes = new Set(['tv-edchip']);
  c.el = { dataset: {}, closest: () => null, classList: { add: (x) => classes.add(x), remove: (x) => classes.delete(x), contains: (x) => classes.has(x) } };
  Object.assign(c, { TV: { view: 'game' }, focused: () => null, growGrid: none, edBar: none, keepInView: none, conTipSide: none, setView: () => false });
  vm.runInContext(fn(tv, 'focus') + 'focus(el);', c);
  assert.ok(classes.has('f'));
  assert.match(read('tv.css'), /\.tv-g-chips \.tv-edchip:not\(\.f\) \.con-tip\{[^}]*clip-path:inset\(50%\)/);
});

test('a pack on one console has no list on its page', () => {
  const c = load([pack('p', 'ps2', ['x360', 'x360'])]);
  assert.equal(c.consoleLine(c.byId('p'), 'con-line', '', { page: true }), '');
  assert.doesNotMatch(vm.runInContext(`(() => { ${fn(tv, 'conChip')} return conChip(byId('p')); })()`, c), /data-f|con-tip/);
});

test('a pack\'s page names every console, however many there are', () => {
  const c = load([pack('p', '', Array.from({ length: 12 }, (_, i) => 'con' + i))]);
  assert.equal(c.consoleLine(c.byId('p'), 'con-line', '', { page: true }).match(/class="con-row"/g).length, 12);
});

test('a pack on many consoles shows three dots, and its count has no "+N"', () => {
  const c = load([pack('p', '', Array.from({ length: 12 }, (_, i) => 'con' + i))]);
  const line = c.consoleLine(c.byId('p'));
  const dots = line.match(/<span class="con-dots">(.*?)<\/span>/)[1];
  assert.equal(dots.match(/class="con-dot"/g).length, 3);
  assert.match(line, /<span class="con-name">12 Consoles<\/span><span class="con-tip"/);
});

test('Console Labels on Covers: a pack on several consoles wears no one console\'s label', () => {
  const c = load([GDE, pack('p', 'ps2', ['x360', 'x360'])], { ui: { cover_labels: true } });
  vm.runInContext(fn(app, 'coverLabel'), c);
  assert.equal(c.coverLabel(c.byId('gde')), '');
  assert.match(c.coverLabel(c.byId('p')), /x360\.png/);
});
