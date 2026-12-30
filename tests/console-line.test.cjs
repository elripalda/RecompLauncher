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

// The games: a plain one, one in two editions on two consoles, a pack (its own tile and one of its
// games), all as the catalog sends them.
const ORIGINS = [['n64', 'Nintendo 64'], ['switch', 'Nintendo Switch'], ['ps4', 'PlayStation 4'], ['ps2', 'PlayStation 2'], ['x360', 'Xbox 360']];
const soh = { id: 'soh', name: 'Ship of Harkinian', game: 'Ocarina of Time', origin: 'n64' };
const d3 = { id: 'd3', name: 'D3 Eternal Recomp', game: 'Diablo III', origin: 'switch', _consoles: ['switch', 'ps4'] };
const pack = { id: 'gh', name: 'GHClassic', game: 'Guitar Hero', origin: 'ps2', games: [{ id: 'gh1', name: 'Guitar Hero' }, { id: 'gh2x', name: 'Guitar Hero II (Xbox 360)', origin: 'x360' }] };
const gh2x = { id: 'gh--gh2x', name: 'Guitar Hero II (Xbox 360)', game: 'Guitar Hero II (Xbox 360)', parent: 'gh', parentName: 'GHClassic', origin: 'x360' };
const gh1 = { id: 'gh--gh1', name: 'Guitar Hero', game: 'Guitar Hero', parent: 'gh', parentName: 'GHClassic', origin: 'ps2' };
// The Catalog's Games view tile for a game with three versions, on two consoles.
const zelda = { id: 'z64', name: 'Ocarina of Time', game: 'Ocarina of Time', origin: 'n64', _game: true, _versions: 3 };
const VERSIONS = [{ id: 'z64', name: 'Zelda64Recomp', origin: 'n64' }, { id: 'soh', name: 'Ship of Harkinian', origin: 'n64' }, { id: 'ootsw', name: 'OoT Switch Port', origin: 'switch' }];

// games.js as it is, and app.js's tile pieces, with the rest of the page reduced to stand-ins.
function ctx(ui = {}) {
  const apps = new Map([[gh1.id, gh1], [gh2x.id, gh2x]]);
  const tf = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
  const c = vm.createContext({
    S: { settings: { ui }, gameSets: {}, library: {}, jobs: {}, running: new Set(), cat: { origins: ORIGINS.map(([id, name]) => ({ id, name })) } },
    t: (v) => v, tf, tn: (n, one, many) => tf(n === 1 ? one : many, { n }),
    byId: (id) => apps.get(id), verGroup: (a) => (a._game ? { list: VERSIONS } : null), recompName: (a) => a.name,
    listOf: (w) => w.join(', '), gameTileLine: (a) => `<span>Part of ${a.parentName}</span>`,
    packWall: () => [], packFour: () => '', media: (v) => v, thumbOf: (v) => v, cssUrl: (v) => v, devOf: () => null, stateBadge: () => '', isMissing: () => false, status: () => '', isSaved: () => false,
    poster: () => '<poster>', shortName: (v) => v, osMarks: () => '<span class="osm"></span>', shownName: (a) => a.name,
    TICK: () => '', PLAY: '', DOWN: '', PLUS: '', LAYERS: '<layers>', DISC_S: '<disc>',
  });
  for (const name of ['esc', 'originName', 'verText', 'showVer']) vm.runInContext(constLine(name), c);
  vm.runInContext(app.slice(app.indexOf('const CONSOLES = '), app.indexOf('\n// A console\'s name', app.indexOf('const CONSOLES = '))), c);
  vm.runInContext(games, c);
  for (const name of ['isPackPage', 'tileBasedOn', 'tile', 'storeTag', 'storeVersion']) vm.runInContext(fn(app, name), c);
  const disc = app.slice(app.indexOf('const discTile = '), app.indexOf('\n};', app.indexOf('const discTile = ')) + 3);
  vm.runInContext(disc, c);
  return c;
}
// The names in a line's list, in order.
const rowsOf = (html) => [...html.matchAll(/<span class="con-row(?: game)?">[^]*?<b>([^<]+)<\/b>/g)].map((m) => m[1]);
const run = (code, vars, ui) => vm.runInContext(code, Object.assign(ctx(ui), vars));
// A tile's text in order (name, console line, its own line), tags dropped.
const lineOf = (html, cls) => {
  const m = html.match(new RegExp(`<span class="${cls}[^"]*"[^>]*>([^]*?)(?:<span class="con-tip"|<span class="s"|</span></button>|$)`));
  return m ? m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : null;
};

test('a plain game shows its console under its name, then the game it is based on', () => {
  const html = run('tile(soh, {})', { soh });
  assert.equal(lineOf(html, 'con-line'), 'Nintendo 64');
  assert.ok(html.indexOf('class="t"') < html.indexOf('class="con-line') && html.indexOf('class="con-line') < html.indexOf('class="s"'));
  assert.match(html, /<span class="s"><disc><span>Ocarina of Time<\/span>/);
});

test('a plain game has no list to open: the line already says it all', () => {
  assert.doesNotMatch(run('tile(soh, {})', { soh }), /con-tip|has-tip/);
});

test('a game on two consoles shows a dot for each, the first console and +1', () => {
  const html = run('tile(d3, {})', { d3 });
  const line = html.slice(html.indexOf('class="con-line'), html.indexOf('class="con-tip'));
  assert.equal((line.match(/<i class="con-dot"/g) || []).length, 2);
  assert.match(html, /<span class="con-name">Nintendo Switch<\/span><span class="con-more">\+1<\/span>/);
});

test('a game on two consoles lists both consoles on hover or focus', () => {
  const html = run('tile(d3, {})', { d3 });
  assert.match(html, /class="con-line has-tip"/);
  const rows = [...html.matchAll(/<span class="con-row">[^]*?<b>([^<]+)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(rows, ['Nintendo Switch', 'PlayStation 4']);
});

test('a game of a pack shows its own console, not the pack\'s', () => {
  const html = run('tile(gh2x, {})', { gh2x });
  assert.equal(lineOf(html, 'con-line'), 'Xbox 360');
  assert.match(html, /<span class="s"><span>Part of GHClassic<\/span>/);
});

test('a pack on several consoles says how many, with their dots as a game in several editions has', () => {
  const html = run('tile(pack, { sub: "By Noah" })', { pack });
  assert.match(html, /<span class="con-dots"><i class="con-dot" style="--c:#3d7dd8"><\/i><i class="con-dot" style="--c:#5dc21e"><\/i><\/span><span class="con-name">2 Consoles<\/span>/);
  assert.doesNotMatch(html, /con-more/);
  assert.match(html, /<span class="s">By Noah/);
});

test('a pack on several consoles lists its games on hover or focus, each with its console', () => {
  const html = run('tile(pack, {})', { pack });
  const rows = [...html.matchAll(/<span class="con-row game">.*?--c:([^"]+)".*?<b>([^<]+)<\/b><small>([^<]+)<\/small>/g)].map((m) => m.slice(1));
  assert.deepEqual(rows, [['#3d7dd8', 'Guitar Hero', 'PlayStation 2'], ['#5dc21e', 'Guitar Hero II (Xbox 360)', 'Xbox 360']]);
});

test('a pack whose games share one console says its name, and lists its games without repeating it', () => {
  const same = { ...pack, games: [{ id: 'gh1', name: 'Guitar Hero' }, { id: 'gh2', name: 'Guitar Hero II' }] };
  const html = run('tile(same, {})', { same });
  assert.match(html, /<span class="con-name">PlayStation 2<\/span><span class="con-tip"/);
  assert.deepEqual(rowsOf(html), ['Guitar Hero', 'Guitar Hero II']);
  assert.doesNotMatch(html, /<small>PlayStation 2/);
});

test('a pack with no known console has no console line', () => {
  const none = { ...pack, origin: '', games: [{ id: 'gh1', name: 'Guitar Hero' }, { id: 'gh2', name: 'Guitar Hero II' }] };
  assert.doesNotMatch(run('tile(none, {})', { none }), /con-line|con-dot/);
});

test('a pack\'s own tile names its games where a tile says what it is based on', () => {
  assert.match(run('tile(pack, {})', { pack }), /<span class="s"><disc><span>Guitar Hero, Guitar Hero II \(Xbox 360\)<\/span>/);
});

test('the Games view shows the game\'s name, then the console line, with no based-on line', () => {
  const html = run('discTile(zelda)', { zelda });
  assert.match(html, /<span class="s"><span class="con-line has-tip" id="con-\d+">/);
  assert.doesNotMatch(html, /<disc>|<layers>/);
  assert.equal((html.match(/class="con-line/g) || []).length, 1);
});

test('the Games view keeps the versions count and each version in the list', () => {
  const html = run('discTile(zelda)', { zelda });
  assert.match(html, /<span class="con-head">3 versions<\/span>/);
  const rows = [...html.matchAll(/<span class="con-row">[^]*?<b>([^<]+)<\/b><small>([^<]+)<\/small>/g)].map((m) => `${m[1]} / ${m[2]}`);
  assert.deepEqual(rows, ['Nintendo 64 / Zelda64Recomp', 'Nintendo 64 / Ship of Harkinian', 'Nintendo Switch / OoT Switch Port']);
});

test('with the setting off, tiles look as before', () => {
  const off = { hide_tile_consoles: true };
  assert.doesNotMatch(run('tile(d3, {})', { d3 }, off), /con-line|con-dot/);
  assert.match(run('discTile(zelda)', { zelda }, off), /<span class="s"><layers><span>3 versions<\/span>/);
  assert.match(run('tile(pack, {})', { pack }, off), /<span class="s"><disc><span>Guitar Hero<\/span>/);
});

test('Console Labels on Covers turns the line off, so the console isn\'t said twice', () => {
  assert.doesNotMatch(run('tile(soh, {})', { soh }, { cover_labels: true }), /con-line/);
});

test('a recomp with no game of its own drops the console from its line once the console line says it', () => {
  const bare = { id: 'b', name: 'Bare', origin: 'n64' };
  assert.match(run('tile(bare, {})', { bare }, { hide_tile_consoles: true }), /<span class="s"><span>Nintendo 64<\/span>/);
  assert.match(run('tile(bare, {})', { bare }), /<span class="s"><span class="osm">/);
});

// Big Picture's poster from tv.js, with the same games.js and console names.
function tvPoster(a, ui = {}) {
  const c = ctx(ui);
  const same = (x) => x;
  Object.assign(c, {
    TV: { view: 'home' }, svg: () => '', sharpOf: same, android: () => false, savedSoon: () => false, fmtNum: same, easyTag: () => false,
    coverLabelPush: () => '', coverLabel: () => '', pct: () => 0, verGroup: () => null,
  });
  vm.runInContext([tv.match(/^ {2}const wideArt = .*$/m)[0], tv.match(/^ {2}const gridArt = .*$/m)[0], fnTv('poster')].join('\n'), c);
  c.a = a;
  return vm.runInContext('poster(a, "t:" + a.id, "By Noah")', c);
}

test('Big Picture puts the console line between a cover\'s name and its own line', () => {
  const html = tvPoster(d3);
  assert.ok(html.indexOf('class="tv-name"') < html.indexOf('class="tv-con') && html.indexOf('class="tv-con') < html.indexOf('class="tv-sub"'));
  assert.match(html, /<span class="con-name">Nintendo Switch<\/span><span class="con-more">\+1<\/span>/);
});

test('Big Picture\'s focused cover opens its list: it follows the cover the focus ring is on', () => {
  const html = tvPoster(pack);
  // The list sits in the cell right after the cover's button, where the stylesheet opens it for .f.
  assert.match(html, /<\/button>\s*<span class="tv-name">GHClassic<\/span><span class="tv-con has-tip" id="con-\d+">[^]*<span class="con-tip" role="tooltip">/);
  const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
  assert.match(css, /\.tv-poster:not\(\.f\)~\.tv-con \.con-tip\{[^}]*clip-path:inset\(50%\)/);
});

// A cover as Big Picture's focus() sees it: its classes and nothing else.
function fakePoster(cls) {
  const classes = new Set(cls);
  return { dataset: {}, closest: () => null, classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } };
}

test('Big Picture\'s focus moves the class that opens the list from one cover to the next', () => {
  const was = fakePoster(['tv-poster', 'f']);
  const next = fakePoster(['tv-poster']);
  const none = () => {};
  const c = vm.createContext({ TV: { view: 'library' }, focused: () => was, growGrid: none, edBar: none, keepInView: none, conTipSide: none, setView: () => false });
  vm.runInContext(fnTv('focus'), c);
  c.next = next;
  vm.runInContext('focus(next)', c);
  assert.ok(next.classList.contains('f'));
  assert.ok(!was.classList.contains('f'));
});

// Big Picture's choice of side for a focused cover's list, with the page laid out as plain numbers:
// the list's top above its line (tipTop), the line's place in its cell, and the cell's row in the page.
function tipSide({ tipTop, rowTop, scrollY = 0, kind = 'tv-poster' }) {
  const classes = new Set();
  const sc = { contains: () => true };
  const row = { offsetTop: rowTop, offsetParent: sc };
  const con = {
    offsetTop: 230, offsetParent: row, querySelector: () => ({ offsetTop: tipTop }),
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
  };
  // A cover's line is beside it in its cell; the game page's edition chip holds its own.
  const el = { classList: { contains: (c) => c === kind }, parentElement: { querySelector: () => con }, querySelector: () => con };
  const c = vm.createContext({ TV: { scrollY }, root: {}, $: () => sc, el });
  vm.runInContext([tv.match(/^ {2}const REGION_FADE = .*$/m)[0], fnTv('tipLine'), fnTv('conTipSide')].join('\n'), c);
  vm.runInContext('conTipSide(el)', c);
  return classes.has('down') ? 'below' : 'above';
}

test('Big Picture opens a long list below a short cover in the first row, where the region would cut it', () => {
  // A Wide cover in the first row with eight games and a +N row: the list's top would sit above the page.
  assert.equal(tipSide({ tipTop: -256, rowTop: 36 }), 'below');
});

test('Big Picture keeps the list above a cover with room over it', () => {
  assert.equal(tipSide({ tipTop: -256, rowTop: 36 + 237 }), 'above');
});

test('Big Picture measures the room where the page is scrolled to', () => {
  // The same second-row cover, with the page scrolled so that row is at the top.
  assert.equal(tipSide({ tipTop: -256, rowTop: 36 + 237, scrollY: 237 }), 'below');
});

test('Big Picture opens the edition chip\'s long list below it when the page\'s top would cut it', () => {
  // The chip near the top of a game page, with a list of eight editions over it.
  assert.equal(tipSide({ tipTop: -300, rowTop: -30, kind: 'tv-edchip' }), 'below');
  // The chip's own rule puts the list above it, so the one that opens it below has to win over it.
  assert.match(read('tv.css'), /\.tv-g-chips \.tv-edchip \.tv-con\.down \.con-tip\{bottom:auto;top:/);
});

test('Big Picture keeps the edition chip\'s list above it with room over it', () => {
  assert.equal(tipSide({ tipTop: -140, rowTop: 0, kind: 'tv-edchip' }), 'above');
});

test('The list stays in the accessibility tree: it is clipped, never display:none, so aria-describedby reads it', () => {
  const css = (read('app.css') + read('tv.css')).replace(/\/\*[^]*?\*\//g, '');
  const rules = css.match(/[^{}]*\.con-tip[^{}]*\{[^}]*\}/g);
  assert.ok(rules.length >= 3);
  for (const r of rules) assert.doesNotMatch(r, /display:none/, r);
});

test('Big Picture leaves the line off with the setting off', () => {
  assert.doesNotMatch(tvPoster(d3, { hide_tile_consoles: true }), /tv-con/);
});

// The tile of a pack of `n` games on one console: how many its list names, and its last line.
function packList(n) {
  const big = { id: 'big', name: 'Big Pack', origin: 'ps2', games: Array.from({ length: n }, (_, i) => ({ id: `g${i}`, name: `Game ${i}` })) };
  const html = run('tile(big, {})', { big });
  const rest = html.match(/<span class="con-row con-rest">([^<]+)<\/span>/);
  return { names: rowsOf(html), rest: rest ? rest[1] : '' };
}

test('a pack of five games lists all five', () => {
  assert.deepEqual(packList(5), { names: ['Game 0', 'Game 1', 'Game 2', 'Game 3', 'Game 4'], rest: '' });
});

test('a pack of six games lists four, and the fifth line says two more', () => {
  assert.deepEqual(packList(6), { names: ['Game 0', 'Game 1', 'Game 2', 'Game 3'], rest: '+2' });
});

test('a pack of 44 games lists four and says forty more', () => {
  assert.deepEqual(packList(44), { names: ['Game 0', 'Game 1', 'Game 2', 'Game 3'], rest: '+40' });
});

test('a list of versions is cut by the same rule', () => {
  const many = Array.from({ length: 6 }, (_, i) => ({ id: `v${i}`, name: `Version ${i}`, origin: 'n64' }));
  const html = run('verGroup = () => ({ list: many }); discTile(zelda)', { zelda, many });
  assert.equal(rowsOf(html).length, 4);
  assert.match(html, /<span class="con-row con-rest">\+2<\/span>/);
});

test('a pack\'s game in two editions counts both consoles, each once', () => {
  const editions = [{ id: 'x', console: 'x360' }, { id: 'p', console: 'ps2' }];
  const mixed = { ...pack, games: [{ id: 'gh1', name: 'Guitar Hero' }, { id: 'gh2x', name: 'Guitar Hero II', editions }] };
  const html = run('tile(mixed, {})', { mixed });
  assert.deepEqual(rowsOf(html), ['Guitar Hero', 'Guitar Hero II']);
  assert.match(html, /<small>Xbox 360 · PlayStation 2<\/small>/);
  assert.match(html, /2 Consoles/);
});

test('a tile\'s button is described by its console line, for screen readers', () => {
  const html = run('tile(d3, {})', { d3 });
  const id = html.match(/<span class="con-line has-tip" id="([^"]+)"/)[1];
  assert.match(html, new RegExp(`class="tile-b"[^>]*aria-describedby="${id}"`));
});

test('two tiles of the same game on one page get their own ids', () => {
  const c = Object.assign(ctx(), { d3 });
  const ids = [vm.runInContext('tile(d3, {})', c), vm.runInContext('tile(d3, {})', c)].map((h) => h.match(/aria-describedby="([^"]+)"/)[1]);
  assert.notEqual(ids[0], ids[1]);
});

test('Big Picture\'s cover is described by its console line', () => {
  const html = tvPoster(d3);
  const id = html.match(/<span class="tv-con has-tip" id="([^"]+)"/)[1];
  assert.match(html, new RegExp(`class="tv-poster[^"]*"[^>]*aria-describedby="${id}"`));
});

// A list redrawn keeps the tiles that didn't change (morphList). The console line's id is new on
// every draw, so it can't be part of what "changed" means, or every tile kept from an earlier
// morph would be thrown away and brought in again, its cover blinking.
test('a tile drawn twice reads as unchanged to the list that keeps it', () => {
  const c = Object.assign(ctx(), { soh });
  vm.runInContext(constLine('tileSig'), c);
  const a = vm.runInContext('tile(soh, {})', c);
  const b = vm.runInContext('tile(soh, {})', c);
  assert.notEqual(a, b, 'the console line\'s id is new on each draw');
  assert.equal(vm.runInContext('tileSig', c)(a), vm.runInContext('tileSig', c)(b));
  assert.match(fn(app, 'morphList'), /o\.__sig === tileSig\(n\.innerHTML\)/);
  assert.match(fn(app, 'morphList'), /n\.__sig = tileSig\(n\.innerHTML\);/);
});
