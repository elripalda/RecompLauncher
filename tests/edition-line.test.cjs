// A recomp that is one game in several editions says so on its console line (#1578's line, games.js
// editionConsoles): before the player picks one, every edition's dot with none marked and "2
// editions"; after, the console played and "+1", its dot in front with a ring, and its list marks
// "Your edition" with where to change it. The game page and Big Picture say the same.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), games = read('games.js'), tv = read('tv.js');

function fn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n}', start) + 2);
}
const constLine = (name) => app.match(new RegExp(`^const ${name} = .*`, 'm'))[0];
function fnTv(name) {
  const start = tv.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, name);
  return tv.slice(start, tv.indexOf('\n  }', start) + 4);
}

const ORIGINS = [['n64', 'Nintendo 64'], ['switch', 'Nintendo Switch'], ['ps4', 'PlayStation 4']];
// Its release's list: the Switch edition first, the PS4 one an edition of it.
const EDS = [
  { id: 'sw', name: 'Eternal Collection', console: 'switch' },
  { id: 'ps', name: 'Reaper of Souls', console: 'ps4', edition_of: 'sw' },
];
// The catalog's entry, as the window has it with Show Game Names on: the game's name shown, the
// recomp's kept in _name.
const d3 = () => ({ id: 'd3', name: 'Reaper of Souls', _name: 'D3 Eternal Recomp', game: 'Reaper of Souls', origin: 'ps4', genre: 'rpg', cover: '/d3.jpg', logo: '/d3-logo.png' });
// A game on two consoles that isn't one game in editions: #1578's line as it is.
const duo = { id: 'duo', name: 'Duo Recomp', game: 'Duo', origin: 'switch', _consoles: ['switch', 'ps4'] };

// games.js as it is, with app.js's tile and game page and the rest reduced to stand-ins.
function ctx(ui = {}) {
  const tf = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
  const c = vm.createContext({
    S: { settings: { ui }, gameSets: {}, library: {}, jobs: {}, running: new Set(), mods: {}, setup: {}, cat: { origins: ORIGINS.map(([id, name]) => ({ id, name })) } },
    window: { dropIcon: () => '<drop>' }, invoke: async () => ({}), N_: (v) => v,
    t: (v) => v, tf, tn: (n, one, many) => tf(n === 1 ? one : many, { n }), listOf: (w) => w.join(' and '),
    verGroup: () => null, ownName: () => '', gameTileLine: () => '',
    media: (v) => v, thumbOf: (v) => v, cssUrl: (v) => v, devOf: () => null, stateBadge: () => '', isMissing: () => false, status: () => '', isSaved: () => false,
    poster: () => '<poster>', plugIcon: () => '', shortName: (v) => v, osMarks: () => '', shownName: (a) => a.name,
    TICK: () => '', PLAY: '', DOWN: '', PLUS: '', LAYERS: '', DISC_S: '', CHEV_L: '',
    wantCounts: () => {}, loadMods: () => {}, loadSetup: () => {}, packWall: () => [], pageWall: () => '', packFour: () => '', pic: () => '', tileThumb: () => 0, wallTiles: () => '',
    gameTitle: () => '', actions: () => '', soonNote: () => '', pageNote: () => '',
    includesBox: () => '', gameTabs: () => [], gameBody: () => '',
  });
  c.byId = (id) => c.apps[id];
  for (const name of ['esc', 'originName', 'recompName', 'ART_KINDS', 'GENRES']) vm.runInContext(constLine(name), c);
  vm.runInContext(app.slice(app.indexOf('const CONSOLES = '), app.indexOf('\n// A console\'s name', app.indexOf('const CONSOLES = '))), c);
  vm.runInContext(fn(app, 'gameArt'), c);
  vm.runInContext(games, c);
  for (const name of ['isPackPage', 'tileBasedOn', 'tile', 'edKick', 'pageGame']) vm.runInContext(fn(app, name), c);
  return c;
}
// The game, worn as the window wears it (wearEdition), before a pick or with the Switch one played.
function setUp({ picked = false, ui = {} } = {}) {
  const c = ctx(ui);
  c.S.gameSets.d3 = { games: EDS, editions: picked ? { sw: 'sw' } : {} };
  c.a = d3();
  c.duo = duo;
  c.apps = { d3: c.a, duo };
  vm.runInContext('wearEdition(a)', c);
  return c;
}
const run = (c, code) => vm.runInContext(code, c);
// The line itself, without its list: what the tile shows under the name.
const lineOnly = (html, cls) => {
  const at = html.lastIndexOf("<", html.indexOf(`class="${cls}`));
  const end = html.indexOf('<span class="con-tip', at);
  return html.slice(at, end < 0 ? undefined : end);
};
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const dots = (html) => [...html.matchAll(/<i class="con-dot( played)?" style="--c:([^"]+)"/g)].map((m) => (m[1] ? 'played ' : '') + m[2]);
const rows = (html) => [...html.matchAll(/<span class="con-row">[^]*?<b>([^<]+)<\/b>(?:<small>([^<]+)<\/small>)?/g)].map((m) => `${m[1]} / ${m[2] || ''}`);

test('before an edition is picked, a tile shows every edition\'s dot, none marked, and "2 editions"', () => {
  const c = setUp();
  const line = lineOnly(run(c, 'tile(a, {})'), 'con-line');
  assert.deepEqual(dots(line), [run(c, 'consoleColor("switch")'), run(c, 'consoleColor("ps4")')]);
  assert.equal(text(line), '2 editions');
});

test('before an edition is picked, a tile\'s list names each edition, none as yours', () => {
  const html = run(setUp(), 'tile(a, {})');
  assert.match(html, /<span class="con-tip eds" role="tooltip"><span class="con-head">Editions<\/span>/);
  assert.deepEqual(rows(html), ['Nintendo Switch / Eternal Collection', 'PlayStation 4 / Reaper of Souls']);
  assert.doesNotMatch(html, /Your edition|con-hint|played/);
});

test('after an edition is picked, a tile shows its console and +1, its dot last (in front) and ringed', () => {
  const c = setUp({ picked: true });
  const line = lineOnly(run(c, 'tile(a, {})'), 'con-line');
  assert.deepEqual(dots(line), [run(c, 'consoleColor("ps4")'), `played ${run(c, 'consoleColor("switch")')}`]);
  assert.equal(text(line), 'Nintendo Switch +1');
});

test('after an edition is picked, the list puts it first as your edition and says where to change it', () => {
  const html = run(setUp({ picked: true }), 'tile(a, {})');
  assert.deepEqual(rows(html), ['Nintendo Switch / Your edition', 'PlayStation 4 / Reaper of Souls']);
  const tip = html.slice(html.indexOf('<span class="con-tip'));
  assert.equal(dots(tip)[0].startsWith('played '), true);
  assert.match(tip, /<span class="con-row con-hint">To play another, use &quot;…&quot; → Change Edition…<\/span>/);
});

test('a list of editions that is cut keeps the one played, wherever it comes in the release', () => {
  const c = setUp();
  const games = Array.from({ length: 6 }, (_, i) => ({ id: 'e' + i, name: 'Edition ' + i, console: i === 5 ? 'switch' : 'ps4', ...(i ? { edition_of: 'e0' } : {}) }));
  c.S.gameSets.d3 = { games, editions: { e0: 'e5' } };
  const html = run(c, 'tile(a, {})');
  assert.deepEqual(rows(html), ['Nintendo Switch / Your edition', 'PlayStation 4 / Edition 0', 'PlayStation 4 / Edition 1', 'PlayStation 4 / Edition 2']);
  assert.match(html, /<span class="con-row con-rest">\+2<\/span>/);
});

test('before an edition is picked, a tile names both games, then only the one played', () => {
  const under = (c) => text(run(c, 'tileBasedOn(a, true)'));
  assert.equal(under(setUp()), 'Eternal Collection or Reaper of Souls');
  assert.equal(under(setUp({ picked: true })), 'Eternal Collection');
});

test('a game on two consoles that isn\'t one game in editions keeps #1578\'s line', () => {
  const html = run(setUp({ picked: true }), 'tile(duo, {})');
  assert.equal(text(lineOnly(html, 'con-line')), 'Nintendo Switch +1');
  assert.deepEqual(rows(html), ['Nintendo Switch / ', 'PlayStation 4 / ']);
  assert.doesNotMatch(html, /played|con-tip eds|Editions|con-hint/);
});

test('with Consoles Under Names off, the tile has no line, as before', () => {
  for (const picked of [false, true]) {
    assert.doesNotMatch(run(setUp({ picked, ui: { hide_tile_consoles: true } }), 'tile(a, {})'), /con-line|con-dot/);
  }
});

test('the game page names the edition played, with +1, and its list opens from the keyboard too', () => {
  const html = run(setUp({ picked: true }), 'pageGame("d3")');
  const kick = html.slice(html.indexOf('<span class="kick ed-kick">'), html.indexOf('<h1'));
  assert.match(kick, /<span class="con-line has-tip" tabindex="0">/);
  assert.equal(text(lineOnly(kick, 'con-line')), 'Nintendo Switch edition +1');
  assert.match(kick, /<span class="kick-sep">·<\/span><span>RPG<\/span>/);
  assert.match(kick, /To play another, use &quot;…&quot; → Change Edition…/);
});

test('before an edition is picked, the game page says "2 editions" and has the recomp\'s own name as its title', () => {
  const html = run(setUp(), 'pageGame("d3")');
  assert.equal(text(lineOnly(html, 'con-line')), '2 editions');
  assert.match(html, /<h1 class="">D3 Eternal Recomp<\/h1>/);
});

test('after an edition is picked, the game page\'s title is the name it shows everywhere', () => {
  const c = setUp({ picked: true });
  // The name the window gives it once it wears the edition (applyCover, Show Game Names on).
  c.a.name = c.a.game;
  const html = run(c, 'pageGame("d3")');
  assert.match(html, /<h1 class="">Eternal Collection<\/h1>/);
});

test('the game page keeps its edition line with Consoles Under Names off: it isn\'t a tile\'s line', () => {
  const html = run(setUp({ ui: { hide_tile_consoles: true } }), 'pageGame("d3")');
  assert.match(html, /<span class="kick ed-kick">/);
});

test('a game on two consoles that isn\'t one game in editions keeps its game page kick', () => {
  const html = run(setUp(), 'pageGame("duo")');
  assert.match(html, /<span class="kick"><drop>Nintendo Switch · PlayStation 4<\/span>/);
  assert.doesNotMatch(html, /ed-kick|con-line/);
});

// Big Picture's cover, game page chip and title from tv.js, with the same games.js.
function tvCtx(opts) {
  const c = setUp(opts);
  const same = (x) => x;
  Object.assign(c, {
    TV: { view: 'library' }, svg: () => '', sharpOf: same, android: () => false, savedSoon: () => false, fmtNum: same, easyTag: () => false,
    coverLabelPush: () => '', coverLabel: () => '', pct: () => 0, libApp: (g) => g,
  });
  const lines = ['wideArt', 'gridArt', 'libAppOf'].map((n) => tv.match(new RegExp(`^ {2}const ${n} = .*$`, 'm'))[0]);
  const titleOf = tv.slice(tv.indexOf('  const titleOf = '), tv.indexOf('\n  };', tv.indexOf('  const titleOf = ')) + 5);
  vm.runInContext([...lines, titleOf, fnTv('poster'), fnTv('conChip'), fnTv('edBar'), fnTv('focus')].join('\n'), c);
  return c;
}

test('Big Picture\'s cover says "2 editions" and opens no list over the covers next to it', () => {
  const html = run(tvCtx(), 'poster(a, "t:d3", "")');
  assert.equal(text(lineOnly(html, 'tv-con')), '2 editions');
  assert.doesNotMatch(html, /con-tip|has-tip|played/);
});

test('Big Picture\'s cover rings the edition played, in front', () => {
  const c = tvCtx({ picked: true });
  const html = run(c, 'poster(a, "t:d3", "")');
  assert.deepEqual(dots(lineOnly(html, 'tv-con')), [run(c, 'consoleColor("ps4")'), `played ${run(c, 'consoleColor("switch")')}`]);
  assert.equal(text(lineOnly(html, 'tv-con')), 'Nintendo Switch +1');
});

test('Big Picture\'s game page chip is a focus stop with the edition line, and its list names Options', () => {
  const html = run(tvCtx({ picked: true }), 'conChip(a)');
  assert.match(html, /^<span class="k k1 tv-edchip" data-f data-key="g-consoles"><span class="tv-con has-tip">/);
  assert.equal(text(lineOnly(html, 'tv-con')), 'Nintendo Switch edition +1');
  assert.match(html, /To play another, use Options → Change Edition…/);
});

test('Big Picture\'s game page keeps the console chip for a game that isn\'t in editions', () => {
  assert.match(run(tvCtx(), 'conChip(duo)'), /^<span class="k k1" style="--c:[^"]+">Nintendo Switch · PlayStation 4<\/span>$/);
});

test('Big Picture shows the recomp\'s own name, not one edition\'s logo, until an edition is picked', () => {
  assert.equal(run(tvCtx(), 'titleOf(a)'), '<h1 class="tv-h1">D3 Eternal Recomp</h1>');
  assert.match(run(tvCtx({ picked: true }), 'titleOf(a)'), /^<img class="tv-logo" src="[^"]+"/);
});

// A Big Picture page as focus() and edBar() see it: the focused element, its page and the bottom bar.
function fakeEl(cls, data = {}) {
  const classes = new Set(cls);
  return { dataset: data, classList: { add: (k) => classes.add(k), remove: (k) => classes.delete(k), contains: (k) => classes.has(k) } };
}
function tvPage(c) {
  const bar = { html: '', items: [] };
  bar.querySelector = (sel) => (sel === '.tv-edbar' && bar.html ? { remove: () => { bar.html = ''; } } : null);
  bar.insertAdjacentHTML = (where, html) => { bar.html = html; };
  const stage = { querySelector: (sel) => (sel === ':scope > .tv-hints' ? bar : null) };
  const none = () => {};
  Object.assign(c, { focused: () => null, growGrid: none, keepInView: none, conTipSide: none, setView: () => false, settle: none });
  const cover = (id) => Object.assign(fakeEl(['tv-poster'], { hero: id }), { closest: (sel) => (sel === '.tv-stage' ? stage : null) });
  return { bar, cover };
}

test('Big Picture\'s bottom bar names the editions while the game has focus, and lets go on the next game', () => {
  const c = tvCtx();
  const { bar, cover } = tvPage(c);
  c.el = cover('d3');
  run(c, 'focus(el)');
  assert.equal(text(bar.html), 'Nintendo Switch · PlayStation 4');
  assert.doesNotMatch(bar.html, /played/);
  c.el = cover('duo');
  run(c, 'focus(el)');
  assert.equal(bar.html, '');
});

test('after an edition is picked, the bottom bar names it and the others', () => {
  const c = tvCtx({ picked: true });
  const { bar, cover } = tvPage(c);
  c.el = cover('d3');
  run(c, 'focus(el)');
  assert.equal(text(bar.html), 'Nintendo Switch edition · Also on PlayStation 4');
  assert.deepEqual(dots(bar.html), [run(c, 'consoleColor("ps4")'), `played ${run(c, 'consoleColor("switch")')}`]);
});

test('with Consoles Under Names off, the bottom bar says nothing either', () => {
  const c = tvCtx({ ui: { hide_tile_consoles: true } });
  const { bar, cover } = tvPage(c);
  c.el = cover('d3');
  run(c, 'focus(el)');
  assert.equal(bar.html, '');
});

test('a long bottom bar text can shorten: it is one box of its own, beside the dots that never do', () => {
  const c = tvCtx({ picked: true });
  const { bar, cover } = tvPage(c);
  c.el = cover('d3');
  run(c, 'focus(el)');
  assert.match(bar.html, /^<span class="tv-edbar"><span class="con-dots">(?:<i [^>]*><\/i>)+<\/span><span class="tv-edbar-t"><b>Nintendo Switch edition<\/b><em>·<\/em>Also on PlayStation 4<\/span><\/span>$/);
  // The box gives way before the hints beside it, and ends in "…".
  const css = read('tv.css');
  assert.match(css, /\.tv-hints \.tv-edbar\{[^}]*min-width:0/);
  assert.match(css, /\.tv-hints \.tv-edbar-t\{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis\}/);
});
