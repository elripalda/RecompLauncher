const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const games = fs.readFileSync(path.join(__dirname, '../ui/games.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// "added" as the catalog gives it: the day a recomp joined the store. Not a game the player added.
const COG = { id: 'cogbox', name: 'COGBox', added: '2026-10-26', cover: '/cog.jpg', hero: '/cogh.jpg', origin: 'x360', title: 'gears', games: [
  { id: 'gow1', name: 'Gears of War', args: ['--game=gow1'], cover: '/g1.jpg' },
  { id: 'gow2', name: 'Gears of War 2', args: ['--game=gow2'], inputs: ['disc2'], saves: ['{install}/gow2'] },
  { id: 'gow3', name: 'Gears of War 3', args: ['--game=gow3'] },
  { id: 'gowj', name: 'Gears of War: Judgment' },
] };

function ctx(extra = {}) {
  const c = vm.createContext(Object.assign({
    S: { library: {}, gameSets: {}, os: 'windows', running: new Set(), settings: { ui: {} } },
    window: {}, invoke: async () => ({}), t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), esc: (s) => String(s),
  }, extra));
  // The game's own picture of a kind, as app.js reads it (whatever shows over it).
  vm.runInContext(`${app.match(/^const ART_KINDS = .*$/m)[0]}\n${fn(app, 'gameArt')}`, c);
  vm.runInContext(games, c);
  return c;
}
const install = (c) => {
  c.S.library.cogbox = { id: 'cogbox', name: 'COGBox', tag: 'v1', path: '/g/cogbox', size: 900, played_secs: 100, games: { gow2: { played_secs: 60, last_played: 50 } } };
  c.S.library.other = { id: 'other', name: 'Other', tag: 'v2', size: 10 };
  c.S.gameSets = { cogbox: { games: COG.games, ready: { gow1: true, gow2: false, gow3: true, gowj: true } } };
};

// The same cases as the core's (games.rs).
for (const { about, list, kept } of JSON.parse(fs.readFileSync(path.join(__dirname, '../src-tauri/src/games_list_cases.json'), 'utf8'))) {
  test(`a games list with ${about} is read as the core reads it`, () => {
    const c = ctx();
    c.list = list;
    assert.equal(vm.runInContext('gameList(list).map((g) => g.id).join()', c), kept.join());
  });
}

test('a list with bad or repeated ids keeps the rest, and one game is none', () => {
  const c = ctx();
  c.list = [{ id: 'a', name: 'A' }, { id: 'a', name: 'Again' }, { id: 'B!', name: 'Bad' }, { id: 'c', name: 'C' }, { id: 'd' }];
  assert.equal(vm.runInContext('gameList(list).map((g) => g.id).join()', c), 'a,c');
  assert.equal(vm.runInContext("gameList([{ id: 'a', name: 'A' }]).length", c), 0);
  assert.equal(vm.runInContext('gameList(undefined).length', c), 0);
});

test('a program the player adds games to keeps its own tile beside them, from the first game on', () => {
  const c = ctx();
  c.S.library.emu = { id: 'emu', name: 'Emu', tag: 'v1', path: '/g/emu', size: 900 };
  c.S.gameSets = { emu: { games: [{ id: 'gabc01', name: 'My Disc', args: ['-e', '{game}'], file: '/d/my.iso' }], ready: { gabc01: true }, takes: ['iso'] } };
  vm.runInContext('expandLib()', c);
  assert.equal(vm.runInContext("libRecs().map((g) => g.id).join()", c), 'emu,emu--gabc01');
  assert.equal(c.S.library['emu--gabc01'].menuPick, false);
});

test('only a game the player added has a playerFile, on its page and in the Library', () => {
  const c = ctx();
  install(c);
  c.S.library.emu = { id: 'emu', name: 'Emu', tag: 'v1' };
  c.S.gameSets.emu = { games: [{ id: 'gabc01', name: 'My Disc', file: '/d/my.iso' }], ready: {}, takes: ['iso'] };
  c.ids = new Map([['cogbox', COG], ['emu', { id: 'emu', name: 'Emu', added: '2026-10-26' }]]);
  vm.runInContext('addGameApps(ids); expandLib()', c);
  const files = (id) => [c.ids.get(id).playerFile, c.S.library[id].playerFile];
  assert.deepEqual(files('emu--gabc01'), ['/d/my.iso', '/d/my.iso']);
  assert.deepEqual(files('cogbox--gow1'), [undefined, undefined]);
  assert.equal(c.ids.get('emu--gabc01').added, '2026-10-26');
});

test('a program with no game added yet is one tile', () => {
  const c = ctx();
  c.S.library.emu = { id: 'emu', name: 'Emu', tag: 'v1' };
  c.S.gameSets = { emu: { games: [], ready: {}, takes: ['iso'] } };
  vm.runInContext('expandLib()', c);
  assert.equal(vm.runInContext("libRecs().map((g) => g.id).join()", c), 'emu');
});

test('a program the player adds games to has its own page, not a pack\'s', () => {
  const c = ctx();
  vm.runInContext(app.match(/^function isPackPage\(a\) .*$/m)[0], c);
  const games = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  c.S.gameSets = { emu: { games, takes: ['iso'] }, pack: { games, takes: [] } };
  assert.equal(vm.runInContext("isPackPage({ id: 'emu' })", c), false);
  assert.equal(vm.runInContext("isPackPage({ id: 'pack' })", c), true);
});

test('each game is its own app with its own art, never the recomp\'s', () => {
  const c = ctx();
  c.ids = new Map([['cogbox', COG], ['solo', { id: 'solo', name: 'Solo' }]]);
  vm.runInContext('addGameApps(ids)', c);
  assert.equal(c.ids.size, 6);
  const g1 = c.ids.get('cogbox--gow1'), j = c.ids.get('cogbox--gowj');
  assert.equal(g1.name, 'Gears of War');
  assert.equal(g1.cover, '/g1.jpg');
  assert.equal(g1.hero, '', 'the recomp\'s background is another game\'s');
  assert.equal(j.cover, '', 'no cover of its own: its name shows');
  assert.equal(g1.parent, 'cogbox');
  assert.equal(g1.title, undefined, 'not grouped with the recomp as one of its versions');
  assert.equal(g1.menuPick, false);
  assert.equal(j.menuPick, true, 'no options of its own: picked in the recomp\'s menu');
  assert.equal(vm.runInContext("subOf('cogbox--gow3').rid", c), 'cogbox');
  assert.equal(vm.runInContext("subOf('solo')", c), null);
});

test('a game from another console than its release shows its own', () => {
  const c = ctx();
  const d3 = { id: 'nsd3recomp', name: 'D3', origin: 'ps4', games: [
    { id: 'switch', name: 'Switch copy', origin: 'switch' },
    { id: 'ps4', name: 'PS4 copy' },
  ] };
  c.ids = new Map([['nsd3recomp', d3]]);
  vm.runInContext('addGameApps(ids)', c);
  assert.equal(c.ids.get('nsd3recomp--switch').origin, 'switch');
  assert.equal(c.ids.get('nsd3recomp--ps4').origin, 'ps4', 'none of its own: the release\'s');
  // Installed: the core's list (the developer's file) carries it as "console".
  const c2 = ctx();
  c2.d3 = Object.assign({}, d3, { games: undefined });
  assert.equal(vm.runInContext("childApp(d3, { id: 'switch', name: 'Switch copy', console: 'switch' }).origin", c2), 'switch');
});

test('a game with its own cover doesn\'t take the recomp\'s project cover', () => {
  const c = ctx();
  c.ids = new Map([['cogbox', Object.assign({}, COG, { project_cover: '/cog-p.jpg', project_hero: '/cogh-p.jpg' })]]);
  vm.runInContext('addGameApps(ids)', c);
  const g1 = c.ids.get('cogbox--gow1'), g3 = c.ids.get('cogbox--gow3');
  assert.equal(g1.cover, '/g1.jpg');
  assert.equal(g1.project_cover, '', 'every game of the series would show the same cover');
  assert.equal(g1.project_hero, '/cogh-p.jpg', 'no hero of its own: the recomp\'s look');
  assert.equal(g3.project_cover, '/cog-p.jpg', 'no cover of its own: the recomp\'s look');
});

test('a game\'s own project picture comes with it', () => {
  const c = ctx();
  const box = Object.assign({}, COG, { games: COG.games.map((g) => (g.id === 'gow1' ? Object.assign({}, g, { project_cover: '/g1-p.jpg' }) : g)) });
  c.ids = new Map([['cogbox', box]]);
  vm.runInContext('addGameApps(ids)', c);
  assert.equal(c.ids.get('cogbox--gow1').project_cover, '/g1-p.jpg');
});

test('an installed series shows the art the catalog has now, not the art it had at start', () => {
  // The core's list of an installed recomp's games is read as the window opens; covers added on the
  // website later come with the catalog, and showed as the recomp's cover for every game until a restart.
  const c = ctx();
  install(c);
  c.S.gameSets.cogbox.games = COG.games.map((g) => ({ id: g.id, name: g.name, args: g.args }));
  const now = Object.assign({}, COG, { games: COG.games.map((g) => Object.assign({}, g, { cover: '/' + g.id + '.jpg' })) });
  c.ids = new Map([['cogbox', now]]);
  vm.runInContext('addGameApps(ids)', c);
  assert.equal(c.ids.get('cogbox--gow3').cover, '/gow3.jpg');
  assert.equal(c.ids.get('cogbox--gow3').project_cover, '');
  assert.equal(c.ids.get('cogbox--gow1').menuPick, false, 'what plays is still the core\'s list');
});

test('a game takes no picture the player set for the recomp', () => {
  const c = ctx();
  c.ids = new Map([['cogbox', Object.assign({}, COG, { hero: 'local:C:/c/mine.jpg', _hero: '/cogh.jpg' })]]);
  vm.runInContext('addGameApps(ids)', c);
  assert.equal(c.ids.get('cogbox--gow1').hero, '');
});

test('a game doesn\'t take the 4K copy of the recomp\'s background either', () => {
  const c = ctx();
  c.ids = new Map([['cogbox', Object.assign({}, COG, { hero_4k: '/4k.jpg', project_hero: '/p.jpg', project_hero_4k: '/p4k.jpg', games: [{ id: 'own', name: 'Own', hero: '/own.jpg' }, { id: 'none', name: 'None' }] })]]);
  vm.runInContext('addGameApps(ids)', c);
  const own = c.ids.get('cogbox--own'), none = c.ids.get('cogbox--none');
  assert.equal(own.hero_4k, undefined);
  assert.equal(own.project_hero_4k, undefined);
  assert.equal(none.project_hero_4k, '/p4k.jpg', 'with the project\'s background goes its 4K copy');
});

test('one install shows as a tile for each game, with its own play time', () => {
  const c = ctx();
  install(c);
  vm.runInContext('expandLib()', c);
  const recs = vm.runInContext('libRecs().map((g) => g.id).sort().join()', c);
  assert.equal(recs, 'cogbox--gow1,cogbox--gow2,cogbox--gow3,cogbox--gowj,other');
  assert.equal(c.S.library['cogbox--gow2'].played_secs, 60);
  assert.equal(c.S.library['cogbox--gow1'].played_secs, 0);
  assert.equal(c.S.library['cogbox--gow2'].ready, false, 'its own disc isn\'t set up');
  assert.equal(c.S.library['cogbox--gow1'].ready, true);
  // Sizes and installs count the one install.
  assert.equal(vm.runInContext('libInstalls().reduce((n, g) => n + (g.size || 0), 0)', c), 910);
  // Expanding again doesn't pile up, and a recomp's answer stored under a game's id goes back.
  c.S.library['cogbox--gow3'] = Object.assign({}, c.S.library.cogbox, { tag: 'v2' });
  vm.runInContext('expandLib(); expandLib()', c);
  assert.equal(c.S.library.cogbox.tag, 'v2');
  assert.equal(Object.keys(c.S.library).length, 6);
  assert.equal(c.S.library['cogbox--gow3'].tag, 'v2');
});

test('original game playtime includes removed recomps and keeps each version visible', () => {
  const first = { id: 'hookshot', title: 'ocarina' };
  const second = { id: 'longshot', title: 'ocarina' };
  const bundle = { ...COG, title: 'ocarina' };
  const c = ctx({
    first, second, bundle,
    index: () => ({ titles: new Map([['ocarina', { every: [first, second, bundle] }]]) }),
    playedFor: (play) => play?.played_secs || 0,
  });
  install(c);
  c.S.library.hookshot = { played_secs: 3600, last_played: 100 };
  c.S.removedPlayHistory = { longshot: { played_secs: 3600, last_played: 200 } };
  assert.equal(vm.runInContext('gamePlaytime(first).played_secs', c), 7200);
  assert.equal(vm.runInContext('gamePlaytime(second).last_played', c), 200);
  assert.equal(vm.runInContext('gamePlaytime(bundle).played_secs', c), 100);
  assert.equal(vm.runInContext('JSON.stringify(playtimeRows(second, gamePlaytime(second)))', c),
    JSON.stringify([['Total game playtime', 7200], ['This recomp', 3600]]));
  c.S.library.longshot = { played_secs: 3900, last_played: 300 };
  assert.equal(vm.runInContext('gamePlaytime(first).played_secs', c), 7500);
});

function ocarina() {
  const first = { id: 'hookshot', title: 'ocarina' };
  const second = { id: 'longshot', title: 'ocarina' };
  const c = ctx({
    first, second,
    index: () => ({ titles: new Map([['ocarina', { every: [first, second] }]]) }),
    playedFor: (play) => play?.played_secs || 0,
  });
  c.S.library.hookshot = { played_secs: 600, last_played: 100 };
  return c;
}

test('signed in, the original game shows the account total over all its PCs', () => {
  const c = ocarina();
  c.S.cloudPlay = { games: { hookshot: { secs: 900, last: 300 } }, titles: { ocarina: { secs: 1500, last: 300 } } };
  assert.equal(vm.runInContext('gamePlaytime(first).played_secs', c), 1500);
  assert.equal(vm.runInContext('gamePlaytime(first).last_played', c), 300);
});

test('signed in, a recomp shows its own total over all PCs', () => {
  const c = ocarina();
  c.S.cloudPlay = { games: { hookshot: { secs: 900, last: 300 } }, titles: {} };
  assert.equal(vm.runInContext('recompPlaytime("hookshot").played_secs', c), 900);
});

test('one game of a pack played on another PC is in Jump back in', () => {
  const c = ctx();
  install(c);
  c.ids = new Map([['cogbox', COG]]);
  vm.runInContext('addGameApps(ids); expandLib()', c);
  c.S.library['cogbox--gow2'].last_played = 0;
  c.S.cloudPlay = { games: { 'cogbox--gow3': { secs: 60, last: 300 } }, titles: {} };
  assert.equal(vm.runInContext("jumpRecs().filter((g) => g.parent === 'cogbox').map((g) => g.id).join()", c), 'cogbox--gow3');
});

test('a session the account has not heard about yet still counts', () => {
  const c = ocarina();
  c.S.cloudPlay = { games: { hookshot: { secs: 300, last: 50 } }, titles: { ocarina: { secs: 300, last: 50 } } };
  assert.equal(vm.runInContext('gamePlaytime(first).played_secs', c), 600);
  assert.equal(vm.runInContext('recompPlaytime("hookshot").last_played', c), 100);
});

test('signed out, playtime is this PC\'s own', () => {
  const c = ocarina();
  c.S.cloudPlay = null;
  assert.equal(vm.runInContext('gamePlaytime(first).played_secs', c), 600);
});

// A session start this many days ago.
const daysAgo = (days) => Math.floor(Date.now() / 1000) - days * 86400;
const stats = (c, own) => {
  c.own = own;
  return vm.runInContext('playStats("hookshot", own)', c);
};

test('signed in, the play time card has every PC\'s recent sessions, each once', () => {
  const c = ctx();
  const mine = [daysAgo(2), 60], other = [daysAgo(1), 90];
  c.S.cloudPlay = { games: { hookshot: { count: 2, longest: 90, recent: [mine, other] } }, titles: {} };
  assert.deepEqual(JSON.parse(JSON.stringify(stats(c, [mine]).recent)), [mine, other]);
});

test('signed in, sessions and longest are the account\'s, older sessions included', () => {
  const c = ctx();
  c.S.cloudPlay = { games: { hookshot: { count: 40, longest: 7200, recent: [[daysAgo(1), 90]] } }, titles: {} };
  const s = stats(c, [[daysAgo(1), 90]]);
  assert.equal(s.count, 40);
  assert.equal(s.longest, 7200);
});

test('a session the account has not heard about yet is still on the card', () => {
  const c = ctx();
  const old = [daysAgo(3), 60], fresh = [daysAgo(0), 3000];
  c.S.cloudPlay = { games: { hookshot: { count: 1, longest: 60, recent: [old] } }, titles: {} };
  const s = stats(c, [old, fresh]);
  assert.equal(s.count, 2);
  assert.equal(s.longest, 3000);
  assert.equal(s.recent.length, 2);
});

test('signed out, the card is this PC\'s own: every session counted, the last month drawn', () => {
  const c = ctx();
  c.S.cloudPlay = null;
  const s = stats(c, [[daysAgo(90), 5000], [daysAgo(1), 60]]);
  assert.equal(s.count, 2);
  assert.equal(s.longest, 5000);
  assert.equal(s.recent.length, 1);
});

test('bad sessions and numbers from the website are left off the card', () => {
  const c = ctx();
  const good = [daysAgo(1), 60];
  c.S.cloudPlay = { games: { hookshot: { count: 'lots', longest: -5, recent: [good, ['x', 5], [50], [0, 30], [daysAgo(1), -1], 'no'] } }, titles: {} };
  const s = stats(c, []);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), { recent: [good], count: 1, longest: 60 });
});

test('a game played only on another PC shows the account time', () => {
  const c = ocarina();
  c.S.cloudPlay = { games: { longshot: { secs: 120, last: 400 } }, titles: {} };
  assert.equal(vm.runInContext('recompPlaytime("longshot").played_secs', c), 120);
});

test('updates and removal go to the one install; playing, setup and achievements go by the game', () => {
  const c = ctx();
  install(c);
  c.ids = new Map([['cogbox', COG]]);
  vm.runInContext('addGameApps(ids); expandLib()', c);
  const ask = (cmd, id) => vm.runInContext(`gameArgs(${JSON.stringify(cmd)}, { id: ${JSON.stringify(id)} }).id`, c);
  for (const cmd of ['install', 'uninstall', 'check_updates', 'open_folder', 'set_game_options', 'stop', 'mods_state']) assert.equal(ask(cmd, 'cogbox--gow1'), 'cogbox', cmd);
  for (const cmd of ['play', 'game_info', 'game_setup', 'troubleshoot', 'setup_copy', 'setup_inputs_run', 'setup_cancel', 'desktop_shortcut', 'add_to_steam', 'ach_game']) assert.equal(ask(cmd, 'cogbox--gow1'), 'cogbox--gow1', cmd);
  // Saves: the game's own when it declares them, else the recomp's shared ones.
  assert.equal(ask('saves_info', 'cogbox--gow2'), 'cogbox--gow2');
  assert.equal(ask('saves_info', 'cogbox--gow1'), 'cogbox');
  assert.equal(ask('install', 'solo'), 'solo');
  assert.equal(vm.runInContext("gameArgs('get_state', undefined)", c), undefined);
});

test('every command about one game\'s achievements is sent that game, by the id its achievements go by', () => {
  const c = ctx();
  install(c);
  c.ids = new Map([['cogbox', COG]]);
  vm.runInContext('addGameApps(ids); expandLib()', c);
  const rust = fs.readFileSync(path.join(__dirname, '../src-tauri/src/ach.rs'), 'utf8').replace(/\r/g, '');
  const commands = [...rust.matchAll(/#\[tauri::command[^\]]*\]\npub (?:async )?fn (ach_\w+)\(([^)]*)\)[^]*?\n}/g)];
  const aboutOne = commands.map(([body, cmd, args]) => ({ body, cmd, key: /\bgame: /.test(args) ? 'game' : /\bid: String/.test(args) ? 'id' : '' })).filter((x) => x.key);
  assert.ok(aboutOne.length >= 12);
  for (const { body, cmd, key } of aboutOne) {
    const sent = vm.runInContext(`gameArgs('${cmd}', { ${key}: 'cogbox--gow1' }).${key}`, c);
    assert.equal(sent, 'cogbox--gow1', cmd);
    assert.match(body, /achievements_id\(/, `${cmd} knows a copy of a listed game`);
  }
});

test('the tile line and the recomp\'s page: setup, menu pick, part of, and even rows', () => {
  const c = ctx();
  install(c);
  c.ids = new Map([['cogbox', COG]]);
  vm.runInContext('addGameApps(ids); expandLib()', c);
  c.byId = (id) => c.ids.get(id);
  c.tile = (a) => `[${a.id}]`;
  c.LAYERS = '';
  vm.runInContext(fn(app, 'picksInMenu') + fn(app, 'gameTileLine') + fn(app, 'partOfLine') + fn(app, 'includesBox'), c);
  assert.match(vm.runInContext("gameTileLine(byId('cogbox--gow2'))", c), /Set Up/);
  assert.match(vm.runInContext("gameTileLine(byId('cogbox--gowj'))", c), /Pick the game in its menu/);
  assert.match(vm.runInContext("gameTileLine(byId('cogbox--gow1'))", c), /Part of COGBox/);
  assert.match(vm.runInContext("partOfLine(byId('cogbox--gow1'))", c), /data-id="cogbox"/);
  assert.equal(vm.runInContext("partOfLine(byId('cogbox'))", c), '');
  const box = vm.runInContext("includesBox(byId('cogbox'))", c);
  assert.match(box, /Includes 4 Games/);
  assert.match(box, /--inc-cols:4/);
  assert.equal((box.match(/\[cogbox--/g) || []).length, 4);
  // Seven games: two rows of four and three, never one on its own.
  c.ids.set('big', { id: 'big', name: 'Big', games: Array.from({ length: 7 }, (_, i) => ({ id: 'g' + i, name: 'G' + i })) });
  vm.runInContext('addGameApps(ids)', c);
  assert.match(vm.runInContext("includesBox(byId('big'))", c), /--inc-cols:4/);
  assert.equal(vm.runInContext("includesBox(byId('cogbox--gow1'))", c), '');
});

test('with Easy Setup skipped, a game that has options of its own is picked in the recomp\'s menu', () => {
  const c = ctx();
  c.ids = new Map([['cogbox', COG]]);
  vm.runInContext('addGameApps(ids)', c);
  c.byId = (id) => c.ids.get(id);
  c.LAYERS = '';
  c.S.gameSets = { cogbox: { games: COG.games, ready: {}, own: true } };
  vm.runInContext(fn(app, 'picksInMenu') + fn(app, 'gameTileLine') + fn(app, 'partOfLine'), c);
  assert.match(vm.runInContext("gameTileLine(byId('cogbox--gow1'))", c), /Pick the game in its menu/);
  assert.match(vm.runInContext("partOfLine(byId('cogbox--gow1'))", c), /Pick the game in its menu when it starts/);
});

test('Big Picture\'s game page says the same as the tiles about the recomp\'s menu', () => {
  const c = ctx();
  c.ids = new Map([['cogbox', COG]]);
  vm.runInContext('addGameApps(ids)', c);
  c.byId = (id) => c.ids.get(id);
  const tvPartOf = tv.match(/^ {2}function tvPartOf\([^]*?^ {2}}/m)[0];
  vm.runInContext(fn(app, 'picksInMenu') + tvPartOf, c);
  c.S.gameSets = { cogbox: { games: COG.games, ready: {}, own: false } };
  const on = vm.runInContext("tvPartOf(byId('cogbox--gow1'))", c);
  assert.match(on, /Part of COGBox · 4 games/);
  assert.doesNotMatch(on, /Pick the game in its menu/);
  c.S.gameSets.cogbox.own = true;
  assert.match(vm.runInContext("tvPartOf(byId('cogbox--gow1'))", c), /Pick the game in its menu when it starts/);
  assert.equal(vm.runInContext("tvPartOf(byId('cogbox'))", c), '');
});

test('skipping Easy Setup or picking a program asks a recomp\'s games again, and only a recomp\'s with several', async () => {
  let asked = 0;
  const c = ctx({ invoke: async () => { asked++; return { cogbox: { games: COG.games, ready: {}, own: true } }; } });
  c.S.gameSets = { cogbox: { games: COG.games, ready: {}, own: false } };
  vm.runInContext(fn(app, 'packRoadChanged'), c);
  await vm.runInContext("packRoadChanged('cogbox')", c);
  assert.equal(asked, 1);
  assert.equal(c.S.gameSets.cogbox.own, true);
  await vm.runInContext("packRoadChanged('solo')", c);
  assert.equal(asked, 1, 'a recomp of one game has no list to ask for');
});

// Discover's catalog: COGBox with its four games, and a recomp of one game.
function discoverCtx(hidden = []) {
  const c = ctx({ isHidden: (id) => hidden.includes(id) });
  c.ids = new Map([['cogbox', COG], ['solo', { id: 'solo', name: 'Solo' }]]);
  vm.runInContext('addGameApps(ids)', c);
  c.byId = (id) => c.ids.get(id);
  c.list = [COG, c.ids.get('solo')];
  return c;
}

test('Discover lists a recomp that carries several games as its games', () => {
  const c = discoverCtx();
  assert.equal(vm.runInContext('withGames(list).map((a) => a.id).join()', c), 'cogbox--gow1,cogbox--gow2,cogbox--gow3,cogbox--gowj,solo');
});

test('a game hidden from Discover is left out, and the others stay', () => {
  const c = discoverCtx(['cogbox--gow2']);
  assert.equal(vm.runInContext('withGames(list).map((a) => a.id).join()', c), 'cogbox--gow1,cogbox--gow3,cogbox--gowj,solo');
});

test('Discover counts a recomp\'s games as one recomp', () => {
  const c = discoverCtx();
  assert.equal(vm.runInContext('recompsIn(withGames(list))', c), 2);
});

test('a game\'s page says which recomp it\'s part of and how many games that holds', () => {
  const c = discoverCtx();
  c.LAYERS = '';
  vm.runInContext(fn(app, 'picksInMenu') + fn(app, 'partOfLine'), c);
  const pill = vm.runInContext("partOfLine(byId('cogbox--gow1'))", c);
  assert.match(pill, /class="ver-pill part-pill"/);
  assert.match(pill, /Part of COGBox/);
  assert.match(pill, /4 games/);
});

test('Big Picture lists each game on its own and shows the recomp\'s games on its page', () => {
  assert.match(tv, /const installed = \(\) => libRecs\(\)/);
  assert.match(tv, /Includes \{n\} Games/);
  assert.match(tv, /data-go-game="\$\{esc\(a\.parent\)\}"/);
  assert.match(app, /const played = jumpRecs\(\)/);
  assert.match(app, /const tabRecs = \(\) => libRecs\(\)/);
});

test('Home\'s rows list a recomp\'s games; the banner and the weekly chart keep the recomp', () => {
  const home = fn(app, 'pageHome');
  assert.match(home, /const games = withGames\(pool\);/);
  for (const row of ['games.filter(easyTag)', 'recentlyUpdated(games)', 'games.filter((a) => a.dev', '[...games].sort(byNew)']) assert.ok(home.includes(row), row);
  assert.match(home, /trendShelf\(pool\)/);
  assert.match(tv, /const games = withGames\(pool\(\)\);/);
  assert.match(tv, /recentlyUpdated\(games\)/);
  assert.match(tv, /const trend = trendList\(pool\(\)\);/);
});

test('a game of a recomp Easy Setup does is set up as its recomp is', () => {
  const c = discoverCtx();
  c.S.easy = new Set(['cogbox']);
  vm.runInContext(`${app.match(/^const feedsCopy = .*$/m)[0]}\n${app.match(/^const turnkey = .*$/m)[0]}`, c);
  assert.equal(vm.runInContext("turnkey(byId('cogbox--gow1'))", c), true);
  assert.equal(vm.runInContext("turnkey(byId('solo'))", c), false);
});

test('a game inside a recomp of several joins its game\'s versions, by full id or by name', () => {
  const idx = fn(app, 'index');
  assert.match(idx, /const named = packGames\.filter\(\(c\) => !\(ti\.pc \|\| \[\]\)\.includes\(c\.id\) && sfold\(c\.name\) === sfold\(ti\.name\)\);/);
  assert.match(idx, /for \(const c of \[\.\.\.listed, \.\.\.named\]\) c\.title = ti\.id;/);
});

test('in the versions menu, a version from a recomp of several says which and how many games it holds', () => {
  const c = discoverCtx();
  vm.runInContext(fn(app, 'packLine'), c);
  assert.equal(vm.runInContext("packLine(byId('cogbox--gow2'))", c), 'Part of COGBox · 4 games');
  assert.equal(vm.runInContext("packLine(byId('solo'))", c), '');
  assert.match(fn(app, 'verRow'), /packTag\(v\)/);
  assert.match(tv, /sub: \[.*packLine\(v\)/);
});

test('installing a recomp of several games doesn\'t put all of them in Continue Playing', () => {
  const c = ctx();
  install(c);
  c.ids = new Map([['cogbox', COG]]);
  vm.runInContext('addGameApps(ids); expandLib()', c);
  const jump = () => vm.runInContext('jumpRecs().map((g) => g.id).sort().join()', c);
  // gow2 was played: it and the other recomp, not the unplayed games.
  assert.equal(jump(), 'cogbox--gow2,other');
  // None played yet: the one it was installed from, else its first.
  c.S.library['cogbox--gow2'].last_played = 0;
  assert.equal(jump(), 'cogbox--gow1,other');
  c.S.settings.ui.pack_from = { cogbox: 'cogbox--gow3' };
  assert.equal(jump(), 'cogbox--gow3,other');
  // The Library itself still has every game.
  assert.equal(vm.runInContext('libRecs().length', c), 5);
});

test('a recomp of several games asks before its first install, then says where its games went', () => {
  const start = fn(app, 'startInstall');
  assert.match(start, /const from = subOf\(id\) \? id : '';\n\s+id = parentId\(id\);/);
  assert.match(start, /if \(dir === undefined && !S\.library\[id\] && !tag && !anyway && pack\.length\) \{\n\s+if \(!\(await confirmPack\(id, pack\)\)\) return;/);
  // Asked before where it goes, so it's asked once.
  assert.ok(start.indexOf('confirmPack(') < start.indexOf('locationModal('));
  assert.match(fn(app, 'confirmPack'), /tf\('Install \{name\}\?', \{ name \}\)/);
  assert.match(app, /else invoke\('recomp_games'\)\.then\(\(sets\) => \{ const list = groupGames\(id, gameList\(/);
  const done = fn(app, 'packInstalled');
  assert.match(done, /Its \{n\} games are in your Library/);
  assert.match(done, /setupModal\(from\)/);
});

test('a game\'s page doesn\'t show its recomp\'s game info as its own', () => {
  const c = ctx();
  c.ids = new Map([['cogbox', Object.assign({}, COG, { about: { summary: 'Judgment' } })]]);
  vm.runInContext('addGameApps(ids)', c);
  assert.equal(c.ids.get('cogbox--gow1').about, undefined);
  assert.equal(c.ids.get('cogbox').about.summary, 'Judgment');
});

test('the install dialog shows a game\'s own cover, never its recomp\'s repeated', () => {
  const confirm = fn(app, 'confirmPack');
  assert.match(confirm, /const c = catalogArt\(g, 'cover'\); return `<li>\$\{c \? pic\(thumbOf\(c, 160\)/);
  assert.match(confirm, /: '<span class="ph"><\/span>'/);
  assert.doesNotMatch(confirm, /byId\(id \+ GAME_SEP/);
});

test('a release that carries several games: its page\'s main button chooses one of them', () => {
  const app2 = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
  const c = ctx();
  vm.runInContext(`${app2.match(/^function isPackPage\(a\) .*$/m)[0]}`, c);
  c.cog = COG;
  assert.equal(vm.runInContext('isPackPage(cog)', c), true);
  assert.equal(vm.runInContext("isPackPage(Object.assign({}, cog, { parent: 'x' }))", c), false, 'a game\'s own page keeps its buttons');
  assert.equal(vm.runInContext("isPackPage({ id: 'solo', name: 'Solo' })", c), false);
  // The button, and where it goes: the games below it.
  assert.match(app2, /b\('main', 'pick-game', esc\(has \? t\('Installed · Choose a Game'\) : t\('Choose a Game'\)\)/);
  assert.match(app2, /case 'pick-game': \{\n\s+const box = document.getElementById\('gp-includes'\)/);
});


// The handlers that change who sets a pack up, with the core stubbed: what it was asked, and the
// pack's game list it answers with (`own` on, as Play then sends no game's options).
function roadCtx(fails = '') {
  const asked = [];
  const invoke = async (cmd, args) => {
    asked.push(cmd);
    if (cmd === fails) throw new Error('no');
    if (cmd === 'recomp_games') return { cogbox: { games: COG.games, ready: {}, own: true } };
    if (cmd === 'game_setup') return null;
    return { id: args.id, name: 'COGBox', mode: cmd === 'set_setup_mode' ? args.mode : undefined };
  };
  const c = ctx({ invoke, applyEasySkip: () => {}, saveUi: async () => {}, askEasyOff: async () => true, pickFile: async () => '/g/cogbox/mine.exe', programFilters: () => [] });
  c.S.library = { cogbox: { id: 'cogbox', name: 'COGBox', path: '/g/cogbox' } };
  c.S.gameSets = { cogbox: { games: COG.games, ready: {}, own: false } };
  c.S.easy = new Set(['cogbox']);
  c.S.setup = {};
  vm.runInContext(['packRoadChanged', 'setEasySkip', 'chooseProgram', 'keepProgram', 'forgetProgram'].map((n) => fn(app, n)).join('\n'), c);
  return { c, asked };
}

test('skipping Easy Setup on a pack asks its games again, and they\'re picked in its menu', async () => {
  const { c, asked } = roadCtx();
  await vm.runInContext("setEasySkip('cogbox', true)", c);
  assert.deepEqual(asked.slice(0, 2), ['set_setup_mode', 'recomp_games']);
  assert.equal(c.S.gameSets.cogbox.own, true);
});

test('a setup that finished asks which games are ready now', async () => {
  const { c, asked } = roadCtx();
  const nothing = () => {};
  Object.assign(c, { forgetSetup: nothing, loadSetup: async () => {}, byId: () => ({ name: 'COGBox' }), saved: () => ({ cogbox: 1 }), refreshState: async () => {}, render: nothing, window: {} });
  vm.runInContext(fn(app, 'onSetupFinished'), c);
  await vm.runInContext("onSetupFinished('cogbox', true)", c);
  assert.ok(asked.includes('recomp_games'));
});

test('Set Game Executable on a pack asks its games again', async () => {
  const { c, asked } = roadCtx();
  assert.equal(await vm.runInContext("chooseProgram('cogbox')", c), true);
  assert.ok(asked.includes('set_exe'));
  assert.ok(asked.indexOf('recomp_games') > asked.indexOf('set_exe'));
  assert.equal(c.S.gameSets.cogbox.own, true);
});

test('the program picked when the launcher can\'t tell asks a pack\'s games again', async () => {
  const { c, asked } = roadCtx();
  await vm.runInContext("keepProgram('cogbox', '/g/cogbox/mine.exe')", c);
  assert.deepEqual(asked, ['set_exe', 'recomp_games']);
  assert.equal(c.S.gameSets.cogbox.own, true);
});

test('Use Default on a pack asks its games again', async () => {
  const { c, asked } = roadCtx();
  await vm.runInContext("forgetProgram('cogbox')", c);
  assert.deepEqual(asked, ['forget_program', 'recomp_games']);
  assert.equal(c.S.gameSets.cogbox.own, true);
});

test('a change the core refuses leaves a pack\'s games as they were', async () => {
  for (const [cmd, call] of [['set_setup_mode', "setEasySkip('cogbox', true)"], ['set_exe', "keepProgram('cogbox', '/g/cogbox/mine.exe')"], ['forget_program', "forgetProgram('cogbox')"]]) {
    const { c, asked } = roadCtx(cmd);
    await assert.rejects(vm.runInContext(call, c));
    assert.ok(!asked.includes('recomp_games'), cmd);
    assert.equal(c.S.gameSets.cogbox.own, false, cmd);
  }
});
