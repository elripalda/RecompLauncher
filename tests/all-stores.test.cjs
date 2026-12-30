const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// All stores: both of a game's mod stores in one list. The real functions from app.js and tv.js run
// against small stand-ins; the merge and cap have their own tests in stores.test.cjs.
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const stores = [fn(app, 'modStore'), fn(app, 'modStoreChoices'), fn(app, 'modStoreNext'), line('modStoreName'), fn(app, 'allState'), fn(app, 'modsRedraw'), line('MOD_STORE_PLUGIN')].join('\n');
const page = { document: { activeElement: null }, $: () => null };
// Both store plugins on, unless a test says otherwise; their names as stores.js gives them.
const plugs = { storePlugin: () => true, storeName: (p) => (p === 'thunderstore' ? 'Thunderstore' : 'GameBanana'), storeWords: (s, e) => String(e.message || e), storesUnchecked: () => [] };
const both = { community: 'banjo-recompiled', gamebanana: 24169, installed: [] };

const tsMod = { full: 'A-Wide', name: 'Wide', owner: 'A', desc: 'Widescreen', downloads: 10, version: '1.0.0', page: 'https://ts/x', categories: [] };
const gbMod = { id: 7, name: 'Hats', author: 'B', category: 'Skins', likes: 3, image: '' };

// The store functions against a state with these picks and these answers from the core.
function storesWith(S, storesAll = async () => [], over = {}) {
  const stubs = { S, t: String, storesAll, refreshGame() {}, window: {}, ...page, ...plugs, ...over };
  return new Function(...Object.keys(stubs), `${stores}; ${fn(app, 'allLoad')}; return { modStore, modStoreChoices, modStoreNext, allState, allLoad };`)(...Object.values(stubs));
}
const fresh = (over = {}) => ({ modSrc: {}, allSt: {}, view: 'home', ...over });

test('a game with both stores starts on All stores', () => {
  assert.equal(storesWith(fresh()).modStore('g', both), 'all');
});

test('a store the player picked for the game wins over All stores', () => {
  assert.equal(storesWith(fresh({ modSrc: { g: 'gb' } })).modStore('g', both), 'gb');
});

test('a game with one store lists that store, with no switch', () => {
  const s = storesWith(fresh());
  assert.equal(s.modStore('g', { community: 'x', gamebanana: 0 }), 'ts');
  assert.deepEqual(s.modStoreChoices('g', { community: 'x', gamebanana: 0 }), []);
});

test('the switch offers All stores first', () => {
  assert.deepEqual(storesWith(fresh()).modStoreChoices('g', both), ['all', 'ts', 'gb']);
});

test('with too many GameBanana mods there is no All stores, and a pick of it falls back to the first store', () => {
  const s = storesWith(fresh({ modSrc: { g: 'all' }, allSt: { g: { tooMany: true } } }));
  assert.deepEqual(s.modStoreChoices('g', both), ['ts', 'gb']);
  assert.equal(s.modStore('g', both), 'ts');
});

test('Big Picture\'s X goes through the stores in the switch\'s order', () => {
  const S = fresh();
  const s = storesWith(S);
  const seen = [];
  for (let i = 0; i < 3; i++) { S.modSrc.g = s.modStoreNext('g', both); seen.push(S.modSrc.g); }
  assert.deepEqual(seen, ['ts', 'gb', 'all']);
});

test('no list back means too many: the switch goes without All stores', async () => {
  const s = storesWith(fresh(), async () => null);
  await s.allLoad('g');
  assert.equal(s.allState('g').tooMany, true);
});

test('the list is asked for in the sort picked', async () => {
  const asked = [];
  const S = fresh();
  const s = storesWith(S, async (id, sort) => { asked.push([id, sort]); return []; });
  s.allState('g').sort = 'new';
  await s.allLoad('g');
  assert.deepEqual(asked, [['g', 'new']]);
});

test('a sort picked while the list is on its way is asked for once it arrives', async () => {
  const asked = [];
  const S = fresh();
  let s;
  s = storesWith(S, async (id, sort) => { asked.push(sort); if (asked.length === 1) s.allState('g').sort = 'new'; return []; });
  await s.allLoad('g');
  assert.deepEqual(asked, ['popular', 'new']);
});

// The desktop's Browse tab for a game with both stores, with the core's rows already in.
function browse(st, modQ = '', over = {}) {
  const S = fresh({ modQ, allSt: { g: { sort: 'popular', rows: null, loading: false, error: '', tooMany: false, ...st } } });
  const stubs = {
    S, t: String, tf, esc, storesAll: async () => [], refreshGame() {}, window: {}, modBusy: {}, MI: { web: '', file: '' }, ...plugs,
    sMatch: (hay, q) => hay.toLowerCase().includes(q.toLowerCase()), fmtN: String, media: String,
    modIcon: () => '', modPic: () => '', tsList: () => 'TS', gbList: () => 'GB', storePlugTab: () => 'get', ...page, ...over,
  };
  const src = `${stores}; ${['allLoad', 'allList', 'tsRow', 'gbRow', 'modsBrowse', 'modsNoPlugin'].map((n) => fn(app, n)).join('\n')}; ${line('allWords')}; return modsBrowse({ id: 'g' }, ${JSON.stringify(both)}, (p) => 'BTN:' + p.full);`;
  return new Function(...Object.keys(stubs), src)(...Object.values(stubs));
}
const rows = [{ ts: tsMod }, { gb: gbMod }];

test('each row of All stores says which store it is on', () => {
  const html = browse({ rows });
  assert.match(html, /on Thunderstore/);
  assert.match(html, /on GameBanana/);
});

test('a GameBanana row in All stores opens its window to pick a file', () => {
  assert.match(browse({ rows }), /data-act="gb-open" data-id="g" data-mod="7"/);
});

test('one search looks through both stores', () => {
  const html = browse({ rows }, 'skins');
  assert.match(html, /Hats/);
  assert.doesNotMatch(html, /Wide/);
});

test('a list that could not be read says why, with Try again', () => {
  assert.match(browse({ error: 'GameBanana answered 500' }), /GameBanana answered 500[^]*data-act="all-retry"/);
});

test('with too many GameBanana mods the switch has no All stores', () => {
  const html = browse({ tooMany: true });
  assert.doesNotMatch(html, /data-v="all"/);
  assert.match(html, /data-v="ts"/);
});

test('a sort clicked while the list is loading redraws at once with that sort picked', () => {
  const S = fresh({ view: 'game', arg: 'g', tab: 'mods', modQ: '', allSt: { g: { sort: 'popular', rows: rows, loading: true, error: '', tooMany: false } } });
  const drawn = [];
  let api;
  const stubs = {
    S, t: String, tf, esc, storesAll: () => new Promise(() => {}), window: {}, modBusy: {}, MI: { web: '', file: '' }, ...page, ...plugs,
    sMatch: () => true, fmtN: String, media: String, modIcon: () => '', modPic: () => '',
    refreshGame: () => drawn.push(api.allList({ id: 'g' }, both, () => '')),
  };
  api = new Function(...Object.keys(stubs), `${stores}; ${['allLoad', 'allList', 'tsRow', 'gbRow'].map((n) => fn(app, n)).join('\n')}; ${line('allWords')}; return { allState, allLoad, allList };`)(...Object.values(stubs));
  const click = app.match(/^ +case 'all-sort': .*$/m)[0];
  new Function('allState', 'allLoad', 'el', 'id', `switch ('all-sort') { ${click} }`)(api.allState, api.allLoad, { dataset: { v: 'new' } }, 'g');
  assert.equal(drawn.length, 1);
  assert.match(drawn[0], /aria-checked="true" data-act="all-sort" data-id="g" data-v="new"/);
});

// Big Picture's Mods page for a game with both stores.
function tvPage(st, over = {}, sOver = {}) {
  const S = fresh({ ...sOver, mods: { g: both }, library: { g: {} }, modUpd: {}, allSt: { g: { sort: 'popular', rows: null, loading: false, error: '', tooMany: false, ...st } } });
  const shared = ['modsInOrder', 'modLine', 'modBusyWord', 'allLoad'].map((n) => fn(app, n)).concat(line('modNewer')).join('\n');
  const stubs = {
    S, parentId: String, MI: { file: '' }, modBusy: {}, modProg: {}, t: String, tf, esc, byId: () => ({ id: 'g', name: 'G' }), storesAll: async () => [], refreshGame() {}, window: {}, ...plugs,
    loadMods() {}, loadModList() {}, gbLoad() {}, gbState: () => ({ sort: 'popular', q: '', mods: [], tried: true }), backdrop: () => '', gameBar: () => '', region: String, pageHead: (a, b) => b, hints: (h) => h.map((x) => x.join(':')).join(' '), media: String, fmtN: String,
    tvModsAutoRow: () => '', ...page, svg: () => '', ...over,
  };
  const src = `${stores}; ${shared}; ${fn(tv, 'pageMods', '  ')}; return pageMods('g');`;
  return new Function(...Object.keys(stubs), src)(...Object.values(stubs));
}

test('Big Picture: All stores lists both stores, and A on a GameBanana row opens its file picker', () => {
  const html = tvPage({ rows });
  assert.match(html, /data-mod="A-Wide"/);
  assert.match(html, /data-gbmod="7"/);
  assert.match(html, /on GameBanana/);
});

test('Big Picture: X names the next store', () => {
  assert.match(tvPage({ rows }), /X:Thunderstore/);
});

test('a new sort shows the loading line, not the old order, until its list is in', () => {
  const html = browse({ rows, loading: true });
  assert.match(html, /Loading the mods…/);
  assert.doesNotMatch(html, /Wide/);
});

test('Big Picture: a list that could not be read has a Try again a controller can reach', () => {
  assert.match(tvPage({ error: 'GameBanana answered 500' }), /data-f data-key="all-retry" data-all-retry="g"/);
});

// Big Picture's Mods page with GameBanana picked and this in its list.
const gbPage = (g) => tvPage({}, { gbState: () => ({ sort: 'popular', q: '', mods: [], tried: true, loading: false, error: '', ...g }) }, { modSrc: { g: 'gb' } });

test('Big Picture: a store with nothing to show says so, not that it still loads', () => {
  assert.match(gbPage({}), /No other mods in this list\./);
  assert.doesNotMatch(gbPage({}), /Loading the mods…/);
  assert.match(tvPage({ rows: [] }), /No other mods in this list\./);
});

test('Big Picture: a list still on its way says it loads', () => {
  assert.match(gbPage({ loading: true }), /Loading the mods…/);
});

test('Big Picture: the desktop\'s search and order are named over the list', () => {
  assert.match(gbPage({ mods: [gbMod], q: 'hats' }), /<h3 class="tv-subh">Results for “hats”<\/h3>/);
  assert.match(gbPage({ q: 'hats' }), /Nothing matches\./);
  assert.match(gbPage({ mods: [gbMod], sort: 'liked' }), /<h3 class="tv-subh">Most liked<\/h3>/);
  assert.match(tvPage({ rows, sort: 'new' }), /<h3 class="tv-subh">Newest<\/h3>/);
});

test('Big Picture redraws as soon as a load starts, before the answer comes', () => {
  let redraws = 0;
  const stubs = { S: fresh(), t: String, storesAll: () => new Promise(() => {}), refreshGame() {}, window: { tvRefresh: () => { redraws++; } }, ...page, ...plugs };
  const s = new Function(...Object.keys(stubs), `${stores}; ${fn(app, 'allLoad')}; return { allLoad };`)(...Object.values(stubs));
  s.allLoad('g');
  assert.equal(redraws, 1);
});

const tsOnly = { storePlugin: (p) => p === 'thunderstore' };
const gbOnly = { storePlugin: (p) => p === 'gamebanana' };

test('with one store\'s plugin off, the switch has no All stores', () => {
  assert.deepEqual(storesWith(fresh(), undefined, tsOnly).modStoreChoices('g', both), ['ts', 'gb']);
});

test('with only the GameBanana plugin on, the page opens on GameBanana', () => {
  assert.equal(storesWith(fresh(), undefined, gbOnly).modStore('g', both), 'gb');
});

test('on Android the page has no store to browse', () => {
  assert.equal(storesWith(fresh({ os: 'android' })).modStore('g', both), '');
});

test('Browse for a store whose plugin is off says where its mods come from, with Open Plugins', () => {
  const html = browse({}, '', { S: fresh({ modQ: '', modSrc: { g: 'gb' }, allSt: {} }), ...tsOnly });
  assert.match(html, /GameBanana mods come from the GameBanana plugin\.[^]*data-act="open-plugins" data-tab="get"/);
  assert.doesNotMatch(html, />GB</);
});

test('Big Picture: a store whose plugin is off says so, with Open Plugins in place of its list', () => {
  const html = tvPage({}, tsOnly, { modSrc: { g: 'gb' } });
  assert.match(html, /GameBanana mods come from the GameBanana plugin\.[^]*<button type="button" class="tv-item" data-f data-key="mods-plugins" data-tvact="plugins">/);
  assert.doesNotMatch(html, /Most popular/);
});

// The Installed tab's line for stores whose plugin is off, with the real storesUnchecked.
const storesJs = fs.readFileSync(path.join(__dirname, '../ui/stores.js'), 'utf8');
function uncheckedLines(m, over) {
  const stubs = { t: String, tf, esc, storeName: plugs.storeName, storePlugin: plugs.storePlugin, storePlugTab: () => 'get', ...over };
  const src = `${fn(storesJs, 'storesUnchecked')}; ${fn(app, 'modsUnchecked')}; return modsUnchecked(${JSON.stringify(m)});`;
  return new Function(...Object.keys(stubs), src)(...Object.values(stubs));
}

test('desktop: installed mods of a store whose plugin is off say their updates aren\'t checked, with Open Plugins', () => {
  const html = uncheckedLines({ ...both, installed: [{ full: 'gb:7', added: 5 }] }, tsOnly);
  assert.match(html, /Get the GameBanana plugin to check these mods for updates\.[^]*data-act="open-plugins" data-tab="get"/);
});

test('desktop: with every store\'s plugin on, the Installed tab has no such line', () => {
  assert.equal(uncheckedLines({ ...both, installed: [{ full: 'gb:7', added: 5 }] }, {}), '');
});
