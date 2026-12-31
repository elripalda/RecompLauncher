// What a pack (a release that carries several games) shows as its picture: a collage of its games'
// covers, unless it has a picture of its own. The one rule is app.js packWall(); here the real tile,
// page, Big Picture and phone pieces run on it.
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

// A pack of `n` games, each with a cover (c0, c1, …), and the catalog's cover and background on it.
const pack = (n = 4, more = {}) => ({
  id: 'p', name: 'Pack', cover: 'one-game.jpg', hero: 'one-game-hero.jpg', grid: 'one-game-grid.jpg', logo: 'one-game-logo.png',
  games: Array.from({ length: n }, (_, i) => ({ id: 'g' + i, name: 'Game ' + i, cover: `c${i}.jpg` })), ...more,
});

// The app's own picture rules and drawing, over a catalog of the entries given.
function load(apps, { ui = {}, library = {}, arts = {} } = {}) {
  const ids = new Map(apps.map((a) => [a.id, a]));
  const quiet = ['wantCounts', 'gameTitle', 'actions', 'pageNote', 'soonNote', 'includesBox', 'gameBody',
    'coverLabel', 'coverLabelPush', 'consoleLine', 'newConId', 'svg', 'easyDot', 'favMark'];
  const c = vm.createContext({
    S: { settings: { ui }, library, arts, gameSets: {}, mods: {}, setup: {}, owned: {}, jobs: {}, running: new Set(), missing: new Set(), site: 'https://recomplauncher.com', thumbs: '' },
    T: { core: {} }, TV: { view: 'home' }, window: { devicePixelRatio: 1 }, devicePixelRatio: 1, LOADED: new Set(), GENRES: {}, OS_NAME: {}, CHEV_L: '', TICK: none,
    t: (x) => x, tf: (x) => x, tn: (n, one, many) => many, fmtNum: String, index: () => ({ ids }), verGroup: () => null, fileSrc: (p) => 'file:' + p,
    stateBadge: () => '', isMissing: () => false, status: () => 'get', updateOf: () => '', isSaved: () => false, easyTag: () => false, devOf: () => null,
    android: () => false, gameTabs: () => [], bgMode: () => 'art', loadMods: none, loadSetup: none, setUpByYou: none, savedSoon: () => false, originName: none, ...Object.fromEntries(quiet.map((k) => [k, none])),
  });
  const run = (src) => vm.runInContext(src, c);
  for (const name of ['esc', 'webUrl', 'THUMB_RE', 'THUMB_W', 'thumbW', 'thumbOf', 'sharpOf', 'tileThumb', 'media', 'cssUrl', 'pic']) run(line(app, name));
  run(games);
  run(app.slice(app.indexOf('// The pictures Customize changes'), app.indexOf('const byId = ')) + line(app, 'byId'));
  run(app.slice(app.indexOf('function isPackPage('), app.indexOf('const PICK_ICON')));
  for (const name of ['wallKey', 'WALL_W']) run(line(app, name));
  for (const name of ['poster', 'wallReady', 'pageWall', 'pageGame']) run(fn(app, name));
  run('addGameApps(index().ids);');
  // Big Picture and the phone keep theirs apart: both have a poster of their own.
  run(`const bp = (() => { ${['heroOf', 'wideArt', 'gridArt', 'wallOf'].map((k) => line(tv, k)).join('\n')}
    ${tv.slice(tv.indexOf('  const backdrop = '), tv.indexOf('  // A pack with no background of its own'))} ${fn(tv, 'poster')} return { poster, backdrop, heroOf }; })();`);
  run(`const ph = (() => { const ui = () => S.settings.ui, img = (u) => (u ? '<img src="' + u + '">' : ''), screenW = () => 400;
    ${line(phone, 'coverUrl')} ${line(phone, 'heroUrl')} ${line(phone, 'pageArt')} ${phone.slice(phone.indexOf('  const gridUrl = '), phone.indexOf('  // The green disc in a cover'))}
    return { coverBox, wideBox, pageArt }; })();`);
  return c;
}
// Every picture a piece of a page asks for, without the site's address.
const pics = (html) => [...html.matchAll(/<img [^>]*?src="([^"]*)"|url\('([^']*)'\)/g)].map((m) => (m[1] || m[2]).replace('https://recomplauncher.com/', ''));
const FOUR = ['c0.jpg', 'c1.jpg', 'c2.jpg', 'c3.jpg'];
const draw = (c, id = 'p') => {
  c.a = vm.runInContext(`byId('${id}')`, c);
  const page = c.pageGame(id);
  return {
    wall: [...c.packWall(c.a)], tile: pics(c.poster(c.a)), wide: pics(c.poster(c.a, false, 0, true)),
    cover: pics(page.match(/<div class="gp-cover">([^]*?)<\/div>/)[1]), back: pics(page.match(/<div class="gp-hero">([^]*?)<\/div>\s*<div class="gp-top">/)[1]),
    tv: pics(vm.runInContext("bp.poster(a, 'k')", c)).slice(1), tvWide: pics(vm.runInContext("bp.poster(a, 'k', '', 0, '', true)", c)).slice(1),
    tvBack: pics(vm.runInContext("bp.backdrop(a, 'game')", c)),
    phone: pics(vm.runInContext('ph.coverBox(a)', c)), phoneWide: pics(vm.runInContext('ph.wideBox(a)', c)),
    phoneBack: vm.runInContext('ph.pageArt(a)', c),
  };
};

test('the catalog\'s cover on a pack is one game\'s art: the pack shows four of its games\' covers', () => {
  const d = draw(load([pack()]));
  for (const place of ['tile', 'wide', 'cover', 'tv', 'tvWide', 'phone', 'phoneWide']) assert.deepEqual(d[place], FOUR, place);
  assert.deepEqual([...new Set(d.back)].sort(), FOUR, 'the wall behind its page');
  assert.deepEqual([...new Set(d.tvBack)].sort(), FOUR, 'and behind its page in Big Picture');
});

test('project art wins, everywhere', () => {
  const d = draw(load([pack(4, { project_cover: 'mine.jpg', project_hero: 'mine-hero.jpg', project_grid: 'mine-grid.jpg' })]));
  assert.deepEqual([d.tile, d.cover, d.tv, d.phone], Array(4).fill(['mine.jpg']));
  assert.deepEqual([d.back, d.tvBack], Array(2).fill(['mine-hero.jpg']));
  assert.deepEqual([d.wide, d.tvWide, d.phoneWide], Array(3).fill(['mine-grid.jpg']));
});

test('art the player set wins, set for this pack or kept for one not installed', () => {
  for (const where of ['library', 'arts']) {
    const d = draw(load([pack()], { [where]: { p: { cover_file: 'my.png' } } }));
    assert.deepEqual([d.tile, d.cover, d.tv, d.phone], Array(4).fill(['file:my.png']), where);
  }
});

test('a pack Big Picture hands over straight from the catalog still shows its own picture', () => {
  const p = pack(4, { project_cover: 'mine.jpg' });
  const c = load([p]);
  c.raw = p;
  assert.deepEqual(pics(vm.runInContext("bp.poster(raw, 'k')", c)).slice(1), ['mine.jpg']);
});

const NAMES = { ui: { game_names: true } };
const PROJECT = { project_cover: 'mine.jpg', project_hero: 'mine-hero.jpg', project_grid: 'mine-grid.jpg' };

test('a pack keeps its project art with Show Game Names on, everywhere', () => {
  const d = draw(load([pack(4, PROJECT)], NAMES));
  assert.deepEqual([d.tile, d.cover, d.tv, d.phone], Array(4).fill(['mine.jpg']));
  assert.deepEqual([d.back, d.tvBack], Array(2).fill(['mine-hero.jpg']));
  assert.deepEqual([d.wide, d.tvWide, d.phoneWide], Array(3).fill(['mine-grid.jpg']));
});

test('a pack with no project art shows the collage with Show Game Names on too', () => {
  assert.deepEqual(draw(load([pack()], NAMES)).tile, FOUR);
});

test('a single game still shows its game\'s art with Show Game Names on', () => {
  const solo = { id: 's', name: 'Port', game: 'Game', cover: 'game.jpg', hero: 'game-hero.jpg', grid: 'game-grid.jpg', ...PROJECT };
  const d = draw(load([solo], NAMES), 's');
  assert.deepEqual([d.tile, d.back, d.wide], [['game.jpg'], ['game-hero.jpg'], ['game-grid.jpg']]);
});

test('a pack\'s games keep their own art with Show Game Names on', () => {
  const p = pack(2, PROJECT);
  p.games[0].project_cover = 'g0-project.jpg';
  assert.deepEqual(draw(load([p], NAMES), 'p--g0').tile, ['c0.jpg']);
});

test('project art for another spot doesn\'t bring one game\'s cover back on the tile', () => {
  const d = draw(load([pack(4, { project_hero: 'mine-hero.jpg' })]));
  assert.deepEqual(d.tile, FOUR);
  assert.deepEqual(d.back, ['mine-hero.jpg']);
});

test('a logo the player set keeps the wide tile as it was: their logo over the background', () => {
  const d = draw(load([pack()], { arts: { p: { logo_file: 'my-logo.png' } } }));
  assert.deepEqual(d.wide, ['one-game-hero.jpg', 'file:my-logo.png']);
  assert.deepEqual([d.tvWide, d.phoneWide], Array(2).fill(['one-game-hero.jpg']));
  assert.deepEqual(d.tile, FOUR, 'the tall tile has no logo on it');
});

test('a cover of its own alone leaves the wide tile and the background to the games\' covers', () => {
  const own = [[{ project_cover: 'mine.jpg' }, {}, 'mine.jpg'], [{}, { arts: { p: { cover_file: 'my.png' } } }, 'file:my.png']];
  for (const [art, options, cover] of own) {
    const d = draw(load([pack(4, art)], options));
    for (const place of ['tile', 'cover', 'tv', 'phone']) assert.deepEqual(d[place], [cover], place);
    for (const place of ['wide', 'tvWide', 'phoneWide']) assert.deepEqual(d[place], FOUR, place);
    for (const place of ['back', 'tvBack']) assert.deepEqual([...new Set(d[place])].sort(), FOUR, place);
    assert.equal(d.phoneBack, '', 'the phone\'s page shows the wall');
  }
});

test('a wide tile is made from the pack\'s own background, not the catalog\'s wide picture', () => {
  const d = draw(load([pack(4, { project_hero: 'mine-hero.jpg' })]));
  for (const place of ['wide', 'tvWide', 'phoneWide']) assert.deepEqual(d[place], ['mine-hero.jpg'], place);
  assert.match(d.phoneBack, /mine-hero\.jpg$/);
});

test('a wide tile puts the pack\'s own logo over its own background', () => {
  const d = draw(load([pack(4, { project_hero: 'mine-hero.jpg', project_logo: 'mine-logo.png' })]));
  assert.deepEqual(d.wide, ['mine-hero.jpg', 'mine-logo.png']);
});

test('a background the player set makes the wide tile, over the project\'s wide picture too', () => {
  const d = draw(load([pack(4, PROJECT)], { arts: { p: { hero_file: 'my-hero.png' } } }));
  for (const place of ['wide', 'tvWide', 'phoneWide', 'back', 'tvBack']) assert.deepEqual(d[place], ['file:my-hero.png'], place);
});

test('a single game with a background of its own keeps the catalog\'s wide picture', () => {
  const solo = { id: 's', name: 'Port', cover: 'game.jpg', hero: 'game-hero.jpg', grid: 'game-grid.jpg', project_hero: 'mine-hero.jpg' };
  const d = draw(load([solo]), 's');
  assert.deepEqual([d.wide, d.tvWide, d.phoneWide], Array(3).fill(['game-grid.jpg']));
});

test('project art for the logo alone doesn\'t stop the collage', () => {
  assert.deepEqual(draw(load([pack(4, { project_logo: 'mine-logo.png' })])).wide, FOUR);
});

// What stands for the name in every place that draws a logo: the logo, or null where the name is written.
function logos(more, options, id = 'p') {
  const c = load([pack(4, more), { id: 's', name: 'Solo', cover: 'solo.jpg', logo: 'solo-logo.png' }], options);
  c.a = vm.runInContext(`byId('${id}')`, c);
  Object.assign(c, { BAD_LOGOS: new Set(), heroKick: none, timeLine: none, storeVersion: none, gamePlaytime: none, verText: none });
  vm.runInContext(fn(app, 'slideTitle'), c);
  const tvAt = vm.runInContext(`(() => { ${line(app, 'shownTag')} ${line(tv, 'wideArt')} ${line(tv, 'htmlIn')} ${fn(tv, 'basedLine')} ${tv.slice(tv.indexOf('  const titleOf = '), tv.indexOf('  // Pinned games'))} ${fn(tv, 'listPane')} return { titleOf, listPane }; })()`, c);
  const ph = vm.runInContext(`(() => { const cardW = () => 300, screenW = () => 400, conMark = none, sizeOf = none, stateOf = none, devName = none, heroWord = none, versionOf = none, scoreNow = none, ctaHTML = none;
    function none() { return ''; }
    const img = (u) => '<img src="' + u + '">'; ${line(phone, 'heroUrl')} ${line(phone, 'coverUrl')} ${line(phone, 'fourBox')}
    ${fn(phone, 'heroSlide')} ${fn(phone, 'bpListPanel')} ${fn(phone, 'bpInfo')} return { heroSlide, bpListPanel, bpInfo }; })()`, c);
  const drawn = {
    'Home banner': c.slideTitle(c.a), 'Big Picture title': tvAt.titleOf(c.a), 'Big Picture list': tvAt.listPane(c.a),
    'phone banner': ph.heroSlide(c.a), 'phone list': ph.bpListPanel(c.a), 'phone Big Picture': ph.bpInfo(c.a),
  };
  return Object.entries(drawn).map(([place, html]) => {
    assert.ok(html.includes(c.a.name), place + ' has the name');
    return [place, pics(html).find((u) => /logo/.test(u)) || null];
  });
}
const everyLogo = (found, logo) => { for (const [place, shown] of found) assert.equal(shown, logo, place); };

test('a pack\'s name is written where the catalog only has one game\'s logo', () => {
  everyLogo(logos(), null);
});

test('a pack shows its project logo, with Show Game Names on too', () => {
  everyLogo(logos({ project_logo: 'mine-logo.png' }), 'mine-logo.png');
  everyLogo(logos({ project_logo: 'mine-logo.png' }, NAMES), 'mine-logo.png');
});

test('a pack shows the logo the player set', () => {
  everyLogo(logos({}, { arts: { p: { logo_file: 'my-logo.png' } } }), 'file:my-logo.png');
});

test('a single game keeps its logo', () => {
  everyLogo(logos({}, {}, 's'), 'solo-logo.png');
});

test('a wide tile with no logo of its own writes the pack\'s name over its own background', () => {
  const c = load([pack(4, { project_hero: 'mine-hero.jpg' })]);
  const html = c.poster(vm.runInContext("byId('p')", c), false, 0, true);
  assert.deepEqual(pics(html), ['mine-hero.jpg']);
  assert.match(html, /<span class="wname">Pack<\/span>/);
});

// The places that show a game's background in a box: a wide picture of its own doesn't belong there.
function backgrounds(more) {
  const c = load([pack(4, more)], { library: { p: { id: 'p', last_played: 1 } } });
  c.a = vm.runInContext("byId('p')", c);
  Object.assign(c, { heroKick: none, timeLine: none, storeVersion: none, gamePlaytime: none, ago: none, verText: none });
  const tvBox = vm.runInContext(`(() => { ${line(app, 'shownTag')} ${line(tv, 'wideArt')} ${line(tv, 'htmlIn')} ${fn(tv, 'basedLine')} ${fn(tv, 'card')} ${fn(tv, 'listPane')} return { card, listPane }; })()`, c);
  const ph = vm.runInContext(`(() => { const last = a, S2 = S, cardW = () => 300, screenW = () => 400, ic = () => '', secHead = () => '', playedFor = () => '', sizeOf = () => '', versionOf = () => '', libApp = () => a;
    const img = (u) => '<img src="' + u + '">'; ${line(phone, 'heroUrl')} ${line(phone, 'coverUrl')} ${line(phone, 'fourBox')}
    ${fn(phone, 'continueRow')} ${fn(phone, 'bpListPanel')} ${line(phone, 'jump')} return { row: continueRow(), jump, panel: bpListPanel(a) }; })()`, c);
  const covers = (html) => pics(html).filter((u) => !/logo/.test(u));
  return { card: covers(tvBox.card(c.a, 'k')), pane: covers(tvBox.listPane(c.a)), row: covers(ph.row), jump: covers(ph.jump), panel: covers(ph.panel) };
}

test('a pack with only a wide picture of its own shows the collage where a background goes', () => {
  for (const [place, shown] of Object.entries(backgrounds({ project_grid: 'mine-grid.jpg' }))) assert.deepEqual(shown, FOUR, place);
});

test('a pack with a background of its own shows it there', () => {
  for (const [place, shown] of Object.entries(backgrounds({ project_hero: 'mine-hero.jpg' }))) assert.deepEqual(shown, ['mine-hero.jpg'], place);
});

// Pictures that come in only when the test says so.
function slowPictures(c) {
  const asked = [];
  c.Image = class { constructor() { asked.push(this); } decode() { return new Promise((ok, no) => Object.assign(this, { ok, no })); } };
  return asked;
}
const settled = () => new Promise((r) => setImmediate(r));

// Big Picture's backdrop as a list of what's drawn: `gone` marks one fading away.
function tvBackdrop(c) {
  const layers = [{ src: 'old.jpg' }];
  const bg = {
    isConnected: true, classList: { contains: () => false },
    insertAdjacentHTML: (at, html) => layers.push({ html, wall: (html.match(/data-wall="([^"]*)"/) || [])[1] }),
  };
  const now = () => layers.filter((x) => !x.gone);
  const node = (x) => ({ dataset: { wall: x.wall }, getAttribute: () => x.src, classList: { add: () => { x.gone = true; } }, remove: none });
  Object.assign(c, { root: {}, setTimeout: none, preload: none, PRE: new Map(), $: (sel) => (sel === '#tv-bg' ? bg : now().map(node)[0]), $$: () => now().map(node) });
  c.swapBg = vm.runInContext(`(() => { ${line(tv, 'heroOf')} ${line(tv, 'wallOf')} ${line(tv, 'BG_NOW')} ${fn(tv, 'swapBg')} return swapBg; })()`, c);
  return now;
}

test('Big Picture keeps the old backdrop until a pack\'s covers are in', async () => {
  const c = load([pack()]), asked = slowPictures(c), now = tvBackdrop(c);
  c.swapBg(vm.runInContext("byId('p')", c));
  assert.equal(asked.length, 4);
  asked.slice(1).forEach((im) => im.ok());
  await settled();
  assert.equal(now()[0].src, 'old.jpg', 'one cover still to come');
  asked[0].no();
  await settled();
  assert.deepEqual(now().map((x) => x.wall), ['c0.jpg|c1.jpg|c2.jpg|c3.jpg'], 'a cover that can\'t be had doesn\'t hold it back');
});

test('Big Picture skips a pack\'s covers that come in after the player moved on', async () => {
  const c = load([pack(), { id: 's', name: 'Solo' }]), asked = slowPictures(c), now = tvBackdrop(c);
  c.swapBg(vm.runInContext("byId('p')", c));
  c.swapBg(vm.runInContext("byId('s')", c));
  asked.forEach((im) => im.ok());
  await settled();
  assert.deepEqual(now().map((x) => x.html), ['<div class="tv-glow"></div>']);
});

// The phone's Big Picture backdrop, with the pictures in it.
function phoneBackdrop(c) {
  const box = { dataset: {}, children: [], appendChild(x) { x.remove = () => { box.children = box.children.filter((y) => y !== x); }; box.children.push(x); } };
  Object.defineProperty(box, 'firstChild', { get: () => box.children[0] });
  Object.defineProperty(box, 'innerHTML', { set(html) { box.children = []; box.appendChild({ wall: pics(html) }); } });
  Object.assign(c, { el: { bpbg: box }, bpTone: none, document: { createElement: () => ({}) }, $$: () => box.children.filter((x) => x.src && !x.ld) });
  c.bpBg = vm.runInContext(`(() => { const screenW = () => 400; ${line(phone, 'heroUrl')} ${line(phone, 'pageArt')} ${fn(phone, 'bpBg')} return bpBg; })()`, c);
  return box;
}
const inBox = (box) => box.children.map((x) => (x.wall ? 'wall' : x.src.split('/').pop()));

test('the phone keeps the old backdrop until the new one is in, to a pack and back', async () => {
  const c = load([pack(), { id: 's', name: 'Solo', hero: 'solo.jpg' }]), asked = slowPictures(c), box = phoneBackdrop(c);
  const at = (id) => c.bpBg(vm.runInContext(`byId('${id}')`, c));
  at('s');
  box.children[0].ld = true;
  at('p');
  await settled();
  assert.deepEqual(inBox(box), ['solo.jpg']);
  asked.forEach((im) => im.ok());
  await settled();
  assert.deepEqual(inBox(box), ['wall']);
  at('s');
  assert.deepEqual(inBox(box), ['wall', 'solo.jpg'], 'the covers stay under a picture still loading');
});

test('a backdrop passed over while it loaded is dropped, not the one that\'s in', () => {
  const solo = (id) => ({ id, name: id, hero: id + '.jpg' });
  const c = load([solo('a'), solo('b'), solo('d')]), box = phoneBackdrop(c);
  const at = (id) => c.bpBg(vm.runInContext(`byId('${id}')`, c));
  at('a');
  box.children[0].ld = true;
  at('b');
  at('d');
  assert.deepEqual(inBox(box), ['a.jpg', 'd.jpg']);
});

// The pack is selected, its first game's cover changes in the catalog, and it's shown again.
async function coverChanges(c, asked, show) {
  for (const cover of ['c0.jpg', 'new.jpg']) {
    vm.runInContext(`index().ids.get('p--g0').cover = '${cover}'`, c);
    show(vm.runInContext("byId('p')", c));
    asked.splice(0).forEach((im) => im.ok());
    await settled();
  }
}

test('a new cover from the catalog changes the wall on the phone while the pack is selected', async () => {
  const c = load([pack()]), asked = slowPictures(c), box = phoneBackdrop(c);
  await coverChanges(c, asked, c.bpBg);
  assert.equal(box.children[0].wall[0], 'new.jpg');
});

test('and in Big Picture', async () => {
  const c = load([pack()]), asked = slowPictures(c), now = tvBackdrop(c);
  await coverChanges(c, asked, c.swapBg);
  assert.deepEqual(now().map((x) => x.wall), ['new.jpg|c1.jpg|c2.jpg|c3.jpg']);
  c.swapBg(vm.runInContext("byId('p')", c));
  assert.equal(asked.length, 0, 'nothing changed, so nothing is drawn again');
});

test('fewer than two covers: the pack\'s cover as before, else its name', () => {
  const one = pack(3);
  delete one.games[1].cover; delete one.games[2].cover;
  assert.deepEqual(draw(load([one])).tile, ['one-game.jpg']);
  const bare = load([Object.assign({}, one, { cover: '', hero: '', grid: '' })]);
  const html = bare.poster(vm.runInContext("byId('p')", bare));
  assert.deepEqual(pics(html), []);
  assert.match(html, /<span class="ph">Pack<\/span>/);
});

test('one game in several editions keeps its cover, and so does a single game', () => {
  const eds = pack(2);
  eds.games[1].edition_of = 'g0';
  const c = load([eds]);
  c.S.gameSets.p = { games: eds.games };
  assert.deepEqual(draw(c).tile, ['one-game.jpg']);
  assert.deepEqual(draw(load([{ id: 'p', name: 'Solo', cover: 'solo.jpg' }])).tile, ['solo.jpg']);
});

test('a pack\'s game shows its own cover, and with none its name, never the pack\'s', () => {
  const p = pack(3);
  delete p.games[2].cover;
  const c = load([p]);
  assert.deepEqual(draw(c, 'p--g0').tile, ['c0.jpg']);
  const d = draw(c, 'p--g2');
  for (const place of ['tile', 'wide', 'cover', 'back', 'tv', 'tvWide', 'tvBack', 'phone', 'phoneWide']) assert.deepEqual(d[place], [], place);
  assert.match(c.poster(c.a), /<span class="ph">Game 2<\/span>/);
});

test('an edition with no cover of its own still takes the recomp\'s: it\'s the same game', () => {
  const eds = pack(2);
  eds.games[1].edition_of = 'g0';
  delete eds.games[1].cover;
  const c = load([eds]);
  c.S.gameSets.p = { games: eds.games, editions: { g0: 'g1' } };
  c.wearEdition(eds);
  assert.equal(eds._edition, 'g1');
  assert.equal(eds.cover, 'one-game.jpg');
});

test('two or three covers fill the four places with no two alike side by side', () => {
  const c = load([]);
  assert.deepEqual([...c.wallOrder(['a', 'b'], 4, 2)], ['a', 'b', 'b', 'a']);
  assert.deepEqual([...c.wallOrder(['a', 'b', 'c'], 4, 2)], ['a', 'b', 'c', 'a']);
  assert.notEqual(c.wallOrder(FOUR, 32, 8)[8], 'c0.jpg', 'nor one cover down a whole column of the wall');
});

test('at most eight different covers, each once', () => {
  assert.equal(draw(load([pack(11)])).wall.length, 8);
  const same = pack(4);
  same.games[1].cover = 'c0.jpg';
  assert.deepEqual(draw(load([same])).wall, ['c0.jpg', 'c2.jpg', 'c3.jpg']);
});

test('the collage asks for the site\'s small copies, only when they scroll in, and is hidden from screen readers', () => {
  const p = pack();
  for (const g of p.games) g.cover = `https://recomplauncher.com/media/${g.id}.jpg`;
  const c = load([p]);
  c.S.thumbs = 'https://recomplauncher.com/api/thumb.php';
  const html = c.packFour(vm.runInContext("byId('p')", c), 160);
  assert.match(html, /^<span class="pack-four" aria-hidden="true">/);
  assert.equal((html.match(/thumb\.php\?f=g\d\.jpg&amp;w=160" alt="" loading="lazy"/g) || []).length, 4);
});

test('a tile with a collage keeps the pack\'s name for a screen reader', () => {
  const c = load([pack()]);
  c.a = vm.runInContext("byId('p')", c);
  assert.match(vm.runInContext("bp.poster(a, 'k')", c), /aria-label="Pack"/);
});
