const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

// A top-level function of app.js, or one inside tv.js (two spaces in), as its source.
function fnApp(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
function fnTv(name) {
  const plain = tv.indexOf(`  function ${name}(`);
  const start = plain >= 0 ? plain : tv.indexOf(`  async function ${name}(`);
  assert.ok(start >= 0, name);
  return tv.slice(start, tv.indexOf('\n  }', start) + 4);
}
function line(src, start) {
  const i = src.indexOf(start);
  assert.ok(i >= 0, start);
  return src.slice(i, src.indexOf('\n', i));
}

// Big Picture's Home under the dock, with every row drawn as [its name], info boxes and banners as
// their HTML, so a test reads the page as a list. Every row has games to show.
function ctx(S) {
  const same = (x) => x;
  const games = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const c = vm.createContext({
    S: Object.assign({ settings: { ui: {} }, easy: new Set(['a', 'b', 'c', 'd']), news: [{ id: 'a', name: 'A', tag: 'v1', title: 'A v1', date: '' }], library: {} }, S),
    esc: same, t: same, tf: same, curLang: () => c.lang || 'en', accountId: () => '', byId: (id) => (id === 'game' || id === 'a' ? { id } : null), media: same, SITE: 'https://site',
    DISC_L: '[disc]', svg: () => '[x]',
    httpsOnly: (u) => (/^https:\/\/\S+$/i.test(String(u || '')) ? String(u) : ''),
    row: (name) => `[${name}]`, poster: () => '', card: () => '', timeLine: () => '', date: () => '', ago: () => '',
    recent: () => games.map((a) => ({ a })), foundInFolders: () => games, oneEach: same, turnkey: () => true, easyTag: () => true, byNew: () => 0,
    haveAny: () => false, recentlyUpdated: same, turnkeyFirst: same, trendList: () => [], topRated: () => [], pool: () => games, notPC: () => true, byDl: () => 0,
    HOME_ROW: 14, favs: () => c._favs || [], follows: () => c._follows || [], libApp: (g) => ({ id: g.id, dev: 'dev1' }), devOf: () => ({ name: 'Dev' }), devName: () => 'Dev',
  });
  vm.runInContext(line(app, 'const HOME_ROWS') + line(app, 'const HOME_GO') + line(app, 'const homeClosed') + line(app, 'const HOME_ICONS = {').replace('{', '{};'), c);
  vm.runInContext(line(app, 'const homeIcon') + line(app, 'const HOME_TR_BASE') + '\n' + line(app, 'const sponsLocalOff') + line(app, 'const sponsAccountOff') + line(app, 'const sponsOff'), c);
  vm.runInContext(fnApp('homePlan') + fnApp('homeBoxShows') + fnApp('homeWord') + fnApp('homeBoxAct'), c);
  vm.runInContext(line(tv, 'const TV_HOME_ROWS') + line(tv, 'const sitePlan') + fnTv('myRows') + fnTv('rowOrder') + fnTv('homePlanMine') + fnTv('tvHomeRows') + fnTv('tvFoundBox') + fnTv('tvHomeBox') + fnTv('tvHomeBanner'), c);
  return c;
}
function page(home, kind = 'mine', S = {}) {
  const c = ctx(Object.assign({ home }, S));
  c.dock = { kind };
  return vm.runInContext('tvHomeRows(dock, pool()).join("")', c);
}
const ALL = ['played', 'favs', 'ready', 'updated', 'follow', 'found', 'trend', 'rated', 'new', 'easy', 'news'];

test('Without the website\'s list, Big Picture\'s Home keeps its own order', () => {
  assert.equal(page(null), '[own][ready][disc][news][upd][new][top]');
});

test('With your pinned games in the dock, Continue Playing is the row of the games you played', () => {
  assert.equal(page(null, 'pinned'), '[cont][own][ready][disc][news][upd][new][top]');
});

test('The website\'s list sets Big Picture\'s order too', () => {
  const items = ['trend', 'played', 'favs', 'ready', 'updated', 'follow', 'found', 'new', 'easy', 'news'].map((id) => ({ k: 'row', id }));
  assert.equal(page({ v: 1, items, hide: [] }), '[top][ready][upd][own][new][disc][news]');
});

test('A row hidden on the website stays out of Big Picture', () => {
  const items = ALL.filter((id) => id !== 'news').map((id) => ({ k: 'row', id }));
  assert.doesNotMatch(page({ v: 1, items, hide: ['news'] }), /\[news\]/);
});

function pageWith(home, set) {
  const c = ctx(Object.assign({ home, library: { a: { id: 'a' } } }, set.S || {}));
  const { S: _, ...rest } = set;
  Object.assign(c, rest, { dock: { kind: 'mine' } });
  if (set.games) c.pool = () => set.games;
  return vm.runInContext('tvHomeRows(dock, pool()).join("")', c);
}

test('Favorites and From developers you follow show in Big Picture, as on the desktop', () => {
  const items = [{ k: 'row', id: 'favs' }, { k: 'row', id: 'follow' }];
  const home = { v: 1, items, hide: ALL.filter((id) => id !== 'favs' && id !== 'follow') };
  assert.equal(pageWith(home, { _favs: ['a'], _follows: ['dev1'], games: [{ id: 'x', dev: 'dev1' }, { id: 'y', dev: 'other' }] }), '[favs][follow]');
});

test('Favorites and followed developers stay out while there are none', () => {
  const items = [{ k: 'row', id: 'favs' }, { k: 'row', id: 'follow' }];
  const home = { v: 1, items, hide: ALL.filter((id) => id !== 'favs' && id !== 'follow') };
  assert.equal(pageWith(home, {}), '');
  assert.equal(pageWith(home, { _follows: ['dev1'], games: [{ id: 'y', dev: 'other' }] }), '');
});

test('Without the website\'s list, Favorites and followed developers have their place in Big Picture\'s order', () => {
  assert.equal(pageWith(null, { _favs: ['a'], _follows: ['dev1'], games: [{ id: 'x', dev: 'dev1' }] }), '[favs][own][news][upd][follow][new][top]');
});

test('With nothing found and no folder picked, Home shows the box to add a folder', () => {
  const home = { v: 1, items: [{ k: 'row', id: 'found' }], hide: ALL.filter((id) => id !== 'found') };
  const html = pageWith(home, { foundInFolders: () => [], S: { settings: { ui: {}, rom_dirs: [] } } });
  assert.match(html, /It finds the games you already have/);
  assert.match(html, /data-f data-key="found:add" data-tvact="romadd"/);
  assert.equal(pageWith(home, { foundInFolders: () => [], S: { settings: { ui: {}, rom_dirs: ['D:/roms'] } } }), '');
});

test('An info box shows in Big Picture with a button the controller can reach', () => {
  const html = page({ v: 1, items: [{ k: 'box', id: 4, title: 'Join us', text: 'Words', icon: 'heart', btn: 'Join', act: 'link', arg: 'https://discord.gg/x' }], hide: ALL });
  assert.match(html, /<b dir="auto">Join us<\/b><p dir="auto">Words<\/p>/);
  assert.match(html, /data-f data-key="hb:4:go" data-tvact="hbgo" data-id="4"><span>Join</);
  assert.doesNotMatch(html, /still/);
});

test('An info box\'s button with a link that isn\'t https is left out, and the box shows with the row under it', () => {
  const html = page({ v: 1, items: [{ k: 'box', id: 4, title: 'Join us', btn: 'Join', act: 'link', arg: 'javascript:alert(1)' }], hide: ALL });
  assert.doesNotMatch(html, /<button/);
  assert.match(html, /class="tv-sec tv-hbox still"/);
});

test('An info box that can be closed has a close button', () => {
  const html = page({ v: 1, items: [{ k: 'box', id: 4, title: 'Hi', close: true }], hide: ALL });
  assert.match(html, /data-key="hb:4:x" data-tvact="hbclose" data-id="4"/);
});

test('A closed info box stays closed in Big Picture', () => {
  const home = { v: 1, items: [{ k: 'box', id: 4, title: 'Hi', close: true }], hide: ALL };
  assert.equal(page(home, 'mine', { settings: { ui: { home_closed: [4] } } }), '');
});

test('An info box for players with no ROM folder hides once one is added', () => {
  const home = { v: 1, items: [{ k: 'box', id: 4, title: 'Find your games', when: 'no_folders' }], hide: ALL };
  assert.match(page(home, 'mine', { settings: { ui: {}, rom_dirs: [] } }), /Find your games/);
  assert.equal(page(home, 'mine', { settings: { ui: {}, rom_dirs: ['D:/roms'] } }), '');
});

test('A banner from the list is a tile A opens, counted like the desktop\'s', () => {
  const html = page({ v: 1, items: [{ k: 'banner', id: 1, slot: 'app_home', sp: { id: 9, img: '/media/sponsors/a.png', alt: 'Ad', house: false } }], hide: ALL });
  assert.match(html, /data-f data-key="hbn:9" data-tvact="spgo" data-id="9" data-sp="9"/);
  assert.match(html, /src="https:\/\/site\/media\/sponsors\/a.png"/);
});

test('A banner with nothing booked in it isn\'t drawn', () => {
  assert.equal(page({ v: 1, items: [{ k: 'banner', id: 1, slot: 'hb1' }], hide: ALL }), '');
});

test('Show sponsored content off: a booked banner isn\'t drawn in Big Picture either', () => {
  const home = { v: 1, items: [{ k: 'banner', id: 1, slot: 'app_home', sp: { id: 9, img: '/a.png' } }], hide: ALL };
  assert.equal(page(home, 'mine', { settings: { ui: { hide_buy: true } } }), '');
});

test('A box\'s button does the same thing in Big Picture and on the desktop', () => {
  const c = ctx({});
  assert.deepEqual({ ...vm.runInContext('homeBoxAct({ btn: "Go", act: "go:library" })', c) }, { act: 'go', view: 'library' });
  assert.deepEqual({ ...vm.runInContext('homeBoxAct({ btn: "Go", act: "game", arg: "a" })', c) }, { act: 'game', id: 'a' });
  assert.equal(vm.runInContext('homeBoxAct({ btn: "Go", act: "game", arg: "nope" })', c), null);
  assert.equal(vm.runInContext('homeBoxAct({ act: "rom-add" })', c), null);
});

test('Big Picture\'s Home asks for the list again when it opens, and views of its banners count', () => {
  assert.match(tv, /if \(view === 'home'\) homeMaybe\(\);/);
  assert.match(tv, /if \(v === 'home'\) sponsWatch\(\);/);
  assert.match(app, /for \(const el of \$\$\('\[data-sp\]'\)\) spObs\.observe\(el\);/);
});

test('An info box in Big Picture shows the player\'s language, as on the desktop', () => {
  const box = { k: 'box', id: 4, title: 'Join us', text: 'Words', btn: 'Join', act: 'link', arg: 'https://discord.gg/x', tr: { es: { title: 'Únete', text: 'Palabras', btn: 'Entrar' } } };
  const c = ctx({ home: { v: 1, items: [box], hide: ALL } });
  c.dock = { kind: 'mine' };
  c.lang = 'es-419';
  const html = vm.runInContext('tvHomeRows(dock, pool()).join("")', c);
  assert.match(html, /<b dir="auto">Únete<\/b><p dir="auto">Palabras<\/p>/);
  assert.match(html, /<span>Entrar<\/span>/);
});

test('A box whose only button label is a translation still gets its button', () => {
  const c = ctx({});
  c.lang = 'fr';
  assert.deepEqual({ ...vm.runInContext('homeBoxAct({ act: "go:library", tr: { fr: { btn: "Bibliothèque" } } })', c) }, { act: 'go', view: 'library' });
});

// Settings > Home Rows: the player's own order and hidden rows, over the website's list.
const mine = (tvRows) => ({ settings: { ui: { tv_rows: tvRows } } });

test('A row the player hid stays out of Home', () => {
  assert.equal(page(null, 'mine', mine({ hide: ['ready', 'news'] })), '[own][disc][upd][new][top]');
});

test('The rows the player moved come first, the rest in their usual order', () => {
  assert.equal(page(null, 'mine', mine({ order: ['trend', 'news'] })), '[top][news][own][ready][disc][upd][new]');
});

test('The website\'s info boxes keep their places while the rows around them change places', () => {
  const home = { v: 1, items: [{ k: 'row', id: 'ready' }, { k: 'box', id: 4, title: 'Hi' }, { k: 'row', id: 'new' }], hide: ALL.filter((x) => x !== 'ready' && x !== 'new') };
  const html = page(home, 'mine', mine({ order: ['new', 'ready'] }));
  assert.match(html, /^\[new\]<section class="tv-sec tv-hbox[^]*\[ready\]$/);
});

test('A row hidden on the website stays out, even where the player placed it', () => {
  const home = { v: 1, items: [{ k: 'row', id: 'new' }], hide: ALL.filter((x) => x !== 'new') };
  assert.equal(page(home, 'mine', mine({ order: ['trend', 'new'] })), '[new]');
});

test('Settings that aren\'t a list of rows are passed over', () => {
  assert.equal(page(null, 'mine', mine({ order: 'trend', hide: 5 })), page(null));
});

// The Home Rows sheets, with sheet() keeping its items and saveUi keeping what's saved.
function rowSheets(tvRows) {
  const c = ctx(mine(tvRows));
  c.N_ = (s) => s;
  c.sheets = []; c.saved = [];
  c.sheet = (title, items) => c.sheets.push({ title, items });
  c.saveUi = async (p) => { c.saved.push(p); c.S.settings.ui = Object.assign({}, c.S.settings.ui, p); };
  c.draw = () => {}; c.setTimeout = () => {}; c.focus = () => {}; c.stage = () => null; c.$ = () => null;
  vm.runInContext(line(tv, 'const ROW_NAMES') + line(tv, 'const rowName') + fnTv('tvRowsSheet') + fnTv('tvRowSheet') + fnTv('saveRows'), c);
  return c;
}
const pick = (c, label) => c.sheets.at(-1).items.find((x) => x.label === label);

test('The Home Rows list has every row, in the player\'s order, the hidden ones marked', () => {
  const c = rowSheets({ order: ['news'], hide: ['ready'] });
  c.tvRowsSheet();
  const items = c.sheets[0].items;
  assert.deepEqual([...items.slice(0, 3).map((x) => x.label)], ['What\'s new for your games', 'Continue Playing', 'Favorites']);
  assert.equal(items.find((x) => x.label === 'Ready to Play').sub, 'Hidden');
  assert.equal(items.at(-1).label, 'Reset to Default');
});

test('Move Up puts the row before the one above it', async () => {
  const c = rowSheets({});
  c.tvRowSheet('news');
  await pick(c, 'Move Up').run();
  assert.deepEqual([...c.saved[0].tv_rows.order.slice(4, 7)], ['news', 'easy', 'updated']);
});

test('Move to Top puts the row first', async () => {
  const c = rowSheets({});
  c.tvRowSheet('trend');
  await pick(c, 'Move to Top').run();
  assert.equal(c.saved[0].tv_rows.order[0], 'trend');
});

test('Hide from Home and Show on Home change only whether the row shows', async () => {
  const c = rowSheets({});
  c.tvRowSheet('ready');
  await pick(c, 'Hide from Home').run();
  assert.deepEqual([...c.saved[0].tv_rows.hide], ['ready']);
  c.tvRowSheet('ready');
  await pick(c, 'Show on Home').run();
  assert.equal(c.saved[1].tv_rows, null, 'nothing of the player\'s left: back to the usual');
});

test('The first row can\'t move up and the last can\'t move down', () => {
  const c = rowSheets({});
  c.tvRowSheet('played');
  assert.equal(pick(c, 'Move Up'), undefined);
  c.tvRowSheet('rated');
  assert.equal(pick(c, 'Move Down'), undefined);
});

test('Reset to Default clears the player\'s rows', async () => {
  const c = rowSheets({ hide: ['ready'] });
  c.tvRowsSheet();
  await pick(c, 'Reset to Default').run();
  assert.equal(c.saved[0].tv_rows, null);
});

test('Hiding a row doesn\'t fix the order of rows the player never moved', async () => {
  const c = rowSheets({});
  c.tvRowSheet('ready');
  await pick(c, 'Hide from Home').run();
  assert.equal(c.saved[0].tv_rows.order.length, 0);
});
