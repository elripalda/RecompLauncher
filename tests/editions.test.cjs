// One game in several editions (games.js): the developer's list names the first entry in
// edition_of. A release that is only that game is one game; inside a release of several games it
// is one of them. Before the player picks an edition, every edition's console and game shows;
// after, the edition played: its art, console and game.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const games = fs.readFileSync(path.join(__dirname, '../ui/games.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// A release that is one game for two consoles, and one that carries such a game and another.
const EDS = [
  { id: 'sw', name: 'Game (Switch)', console: 'switch', cover: '/sw.jpg' },
  { id: 'ps', name: 'Game (PS4)', console: 'ps4', edition_of: 'sw', cover: '/ps.jpg' },
];
const DUO = { id: 'duo', name: 'Duo', cover: '/duo.jpg', origin: 'ps4', games: [
  { id: 'one', name: 'One', console: 'switch' },
  { id: 'onep', name: 'One (PS4)', console: 'ps4', edition_of: 'one' },
  { id: 'two', name: 'Two' },
] };

function ctx() {
  const c = vm.createContext({
    S: { library: {}, gameSets: {}, os: 'windows', running: new Set(), settings: { ui: {} } },
    window: {}, invoke: async () => ({}), t: (s) => s, esc: (s) => String(s),
    forgetSetup: (id) => { if (c.S.setup) delete c.S.setup[id]; },
  });
  vm.runInContext(`${app.match(/^const ART_KINDS = .*$/m)[0]}\n${fn(app, 'gameArt')}`, c);
  vm.runInContext('const htmlFill = (s, v) => s.replace(/\\{(\\w+)\\}/g, (m, k) => v[k]);', c);
  vm.runInContext(fn(app, 'isPackPage'), c);
  vm.runInContext(games, c);
  return c;
}

test('a release that is one game in several editions is that game, not a release of games', () => {
  const c = ctx();
  c.S.gameSets.solo = { games: EDS, editions: {} };
  assert.equal(vm.runInContext("gamesOf('solo', null).length", c), 0);
  assert.equal(vm.runInContext("editionsOf('solo', null).map((g) => g.id).join()", c), 'sw,ps');
  assert.equal(vm.runInContext("shownEdition('solo', null)", c), null, 'none picked yet');
  c.S.gameSets.solo.editions = { sw: 'ps' };
  assert.equal(vm.runInContext("shownEdition('solo', null).id", c), 'ps');
});

test('before a pick it shows every edition, after it wears the one played and goes back on a switch', () => {
  const c = ctx();
  c.S.gameSets.solo = { games: EDS, editions: {} };
  c.a = { id: 'solo', name: 'Solo', cover: '/solo.jpg', origin: 'switch', game: 'Game' };
  vm.runInContext('wearEdition(a)', c);
  assert.deepEqual([...c.a._consoles], ['switch', 'ps4']);
  assert.equal(c.a._edition, undefined);
  assert.equal(c.a.cover, '/solo.jpg');
  assert.equal(vm.runInContext('basedGame(a)', c), '<b>Game (Switch)</b> or <b>Game (PS4)</b>');
  assert.deepEqual([...vm.runInContext('consolesOf(a)', c)], ['switch', 'ps4']);
  assert.ok(vm.runInContext("onConsole(a, 'ps4') && onConsole(a, 'switch')", c), 'found under either console');

  c.S.gameSets.solo.editions = { sw: 'ps' };
  vm.runInContext('wearEdition(a)', c);
  assert.equal(c.a._edition, 'ps');
  assert.equal(c.a.cover, '/ps.jpg');
  assert.equal(c.a.origin, 'ps4');
  assert.equal(c.a.game, 'Game (PS4)');
  assert.equal(c.a.name, 'Solo', 'the page keeps the release\'s own name');
  assert.equal(vm.runInContext('basedGame(a)', c), '<b>Game (PS4)</b>');
  assert.deepEqual([...vm.runInContext('consolesOf(a)', c)], ['ps4']);
  assert.ok(vm.runInContext("onConsole(a, 'switch')", c), 'still found under the other console');

  c.S.gameSets.solo.editions = { sw: 'sw' };
  vm.runInContext('wearEdition(a)', c);
  assert.equal(c.a.cover, '/sw.jpg');
  assert.equal(c.a.origin, 'switch');
  assert.equal(c.a.game, 'Game (Switch)');
});

test('inside a release of several games, a game in editions is one tile among them', () => {
  const c = ctx();
  c.S.gameSets.duo = { games: DUO.games, editions: {} };
  assert.equal(vm.runInContext("gamesOf('duo', null).map((g) => g.id).join()", c), 'one,two');
  const one = vm.runInContext("gamesOf('duo', null)[0]", c);
  assert.equal(one.lead, 'one');
  assert.deepEqual(one.editions.map((g) => g.id), ['one', 'onep']);
  assert.equal(vm.runInContext("editionsOf('duo', null).length", c), 0, 'the release is no single game');
  c.S.gameSets.duo.editions = { one: 'onep' };
  assert.equal(vm.runInContext("gamesOf('duo', null).map((g) => g.id).join()", c), 'onep,two');
});

test('a release of games with no editions keeps every game as before', () => {
  const c = ctx();
  c.S.gameSets.trio = { games: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }] };
  assert.equal(vm.runInContext("gamesOf('trio', null).map((g) => g.id).join()", c), 'a,b,c');
  assert.ok(vm.runInContext("gamesOf('trio', null).every((g) => !g.editions)", c));
  c.a = { id: 'trio', name: 'Trio', cover: '/t.jpg', origin: 'ps2' };
  vm.runInContext('wearEdition(a)', c);
  assert.equal(c.a._consoles, undefined);
  assert.equal(c.a.cover, '/t.jpg');
});

test('not installed: only the developer\'s list (launcher.games) groups the catalog\'s games', () => {
  const c = ctx();
  const entry = { id: 'solo', games: [{ id: 'sw', name: 'Game (Switch)' }, { id: 'ps', name: 'Game (PS4)', edition_of: 'sw', console: 'ps4' }] };
  // The catalog's own copy of games[] doesn't make editions.
  assert.equal(vm.runInContext('editionsOf("solo", entry).length', Object.assign(c, { entry })), 0);
  entry.launcher = { games: EDS };
  assert.equal(vm.runInContext('editionsOf("solo", entry).map((g) => g.id).join()', c), 'sw,ps');
});

test('not installed: the file for the build Install gets here groups them too', () => {
  const c = ctx();
  const entry = { id: 'solo', launcher: null, games: [{ id: 'sw', name: 'Game (Switch)' }, { id: 'ps', name: 'Game (PS4)' }] };
  c.S.sup = { solo: { file: { games: EDS } } };
  assert.equal(vm.runInContext('editionsOf("solo", entry).map((g) => g.id).join()', Object.assign(c, { entry })), 'sw,ps');
});

test('an edition_of that does not fit is left out, and that entry is a game of its own', () => {
  const c = ctx();
  const bad = (list) => vm.runInContext('settleEditions(list).map((g) => g.edition_of || "-").join()', Object.assign(c, { list }));
  assert.equal(bad([{ id: 'a', console: 'ps4' }, { id: 'b', console: 'ps4', edition_of: 'a' }]), '-,-', 'same console');
  assert.equal(bad([{ id: 'a' }, { id: 'b', console: 'ps4', edition_of: 'a' }]), '-,-', 'the first has no console');
  assert.equal(bad([{ id: 'a', console: 'x' }, { id: 'b', console: 'y', edition_of: 'a' }, { id: 'c', console: 'z', edition_of: 'b' }]), '-,a,-', 'no chains');
  assert.equal(bad([{ id: 'a', console: 'x' }, { id: 'b', console: 'y', edition_of: 'zz' }]), '-,-', 'names no entry');
});

test('a game in several editions sends its game commands to the edition played, else its first', () => {
  const c = ctx();
  c.S.gameSets.solo = { games: [EDS[0], Object.assign({ saves: ['{install}/p'] }, EDS[1])], editions: {} };
  assert.equal(vm.runInContext("gameArgs('game_setup', { id: 'solo' }).id", c), 'solo--sw');
  assert.equal(vm.runInContext("gameArgs('ach_game', { id: 'solo' }).id", c), 'solo--sw');
  assert.equal(vm.runInContext("gameArgs('ach_report', { game: 'solo' }).game", c), 'solo--sw', 'the ones that call it game too');
  assert.equal(vm.runInContext("gameArgs('edition_pick', { id: 'solo--ps' }).id", c), 'solo--ps');
  c.S.gameSets.solo.editions = { sw: 'ps' };
  assert.equal(vm.runInContext("gameArgs('game_setup', { id: 'solo' }).id", c), 'solo--ps');
  assert.equal(vm.runInContext("gameArgs('ach_report', { game: 'solo' }).game", c), 'solo--ps');
  assert.equal(vm.runInContext("gameArgs('saves_backup', { id: 'solo' }).id", c), 'solo--ps', 'its own saves');
  assert.equal(vm.runInContext("gameArgs('uninstall', { id: 'solo' }).id", c), 'solo', 'the release\'s own');
});

test('changing the edition reads its saves and achievements again, not those of the edition before', async () => {
  const c = ctx();
  const account = fs.readFileSync(path.join(__dirname, '../ui/account.js'), 'utf8');
  const own = EDS.map((g) => Object.assign({ saves: [`{install}/${g.id}`] }, g));
  c.S.gameSets.solo = { games: own, editions: { sw: 'sw' } };
  Object.assign(c.S, { view: 'game', arg: 'solo', tab: 'saves', setup: {}, saves: { solo: { local: ['of sw'] } }, saveNext: { solo: 'of sw' } });
  c.toast = () => {};
  c.loadGameSets = async () => { c.S.gameSets.solo.editions = { sw: 'ps' }; };
  c.loadSaveStatus = () => {};
  const asked = [];
  const sentTo = (cmd, id) => vm.runInContext(`gameArgs('${cmd}', { id: '${id}' }).id`, c);
  c.loadSaves = (id) => asked.push(`saves_info ${sentTo('saves_info', id)}`);
  c.window.achAgain = (id) => asked.push(`ach_game ${sentTo('ach_game', id)}`);
  vm.runInContext(`${account.match(/^const savesChanged = .*$/m)[0]}\n${fn(app, 'keepEdition')}`, c);
  assert.equal(await vm.runInContext("keepEdition('solo', { rid: 'solo', lead: 'sw' }, 'ps')", c), 'solo');
  assert.equal(c.S.saves.solo, undefined);
  assert.equal(c.S.saveNext.solo, undefined);
  assert.deepEqual(asked, ['saves_info solo--ps', 'ach_game solo--ps'], 'the edition played now');
});

test('Easy Setup asks which edition first, and Change Edition is in both menus once one is played', () => {
  const modal = fn(app, 'setupModal');
  assert.match(modal, /const ed = editionsFor\(id\);\n\s+if \(ed && !shownEditionId\(ed\.rid, ed\.lead\)\) return editionPage\(id, ed, false\);/);
  assert.match(app, /changeEditionOk\(id\) \? \[\{ act: 'edition', id, label: t\('Change Edition…'\), icon: 'swap' \}\]/);
  assert.match(tv, /if \(ed && !shownEditionId\(ed\.rid, ed\.lead\)\) return tvEdition\(id, ed, false\);/);
  assert.match(tv, /changeEditionOk\(id\) \? \[\{ label: t\('Change Edition…'\)/);
  // The switch says what it drops, on the page itself: no confirm.
  assert.match(fn(app, 'editionWarn'), /Once the new edition is set up, your \{console\} edition of \{name\} is removed/);
});
