// Games the player adds to a program (ui/player-games.js): picked, chosen from a folder, picked
// again when the file moved, and taken out. The desktop and Big Picture run the same code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), code = read('player-games.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// Every call from the page goes through this: it decides if the core gets the game's id or the program's.
const games = read('games.js');
const cmds = ['GAME_CMDS', 'NAMED_GAME', 'SAVE_CMDS', 'ART_CMDS'].map((name) => games.match(new RegExp(`^const ${name} = .*$`, 'm'))[0]).join('\n');
const gameArgs = new Function('subOf', 'editionsOf', `${cmds}\n${games.match(/^function gameArgs\([^]*?^}/m)[0]}\nreturn gameArgs;`)(
  (id) => (id === 'emu--one' ? { rid: 'emu', game: { id: 'one' } } : null), () => []);

const ONE = { file: 'D:/g/one.iso', place: 'one.iso', name: 'One', console: '', have: false };
const TWO = { file: 'D:/g/two.iso', place: 'two.iso', name: 'Two', console: '', have: false };
const HAD = { file: 'D:/g/had.iso', place: 'had.iso', name: 'Had', console: '', have: true };

// The page with one program, "emu", and one game added to it. `answer`: what the player says to a
// question; `found`: what the core finds; `ticks`: what they do with a folder's list.
function page({ answer = null, found = [], ticks = () => true, path: picked = 'D:/g/one.iso' } = {}) {
  const c = { calls: [], toasts: [], played: 0 };
  const window = { tvTicks: async (title, rows) => ticks(rows) };
  const env = vm.createContext({
    window, S: {
      library: { emu: { id: 'emu', name: 'Emu' }, 'emu--one': { id: 'emu--one', name: 'One', parent: 'emu', added: 'D:/old/one.iso' } },
      gameSets: { emu: { takes: ['iso'], games: [{ id: 'one', name: 'One', file: 'D:/old/one.iso' }] } }, running: new Set(), uninstalling: new Set(), setupJobs: {}, view: 'library',
    },
    FILE_GONE: 'Couldn\'t find {file}.',
    t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), esc: (s) => s,
    originName: (id) => id, parentId: (id) => id.split('--')[0],
    takesGames: (id) => id === 'emu', gamesOf: () => env.S.gameSets.emu.games,
    document: { body: { classList: { contains: () => true } } },
    ask: async () => answer, pickFile: async (o) => { c.asked = o; return picked; },
    invoke: async (cmd, args) => { c.calls.push([cmd, gameArgs(cmd, args)]); return cmd === 'player_games_look' ? found : 1; },
    toast: (s) => c.toasts.push(s), fail: (e) => { throw e; },
    refreshState: async () => {}, loadGameSets: async () => {}, render: () => {}, go: (...to) => { c.went = to; }, inTV: () => !!c.bigPicture,
  });
  vm.runInContext(`${fn('leavePage')}\n${code}`, env);
  return Object.assign(c, { env, window });
}
// Pickers know a file by its type only: "eboot.bin" never matched there.
test('a whole file name is picked by its type', async () => {
  const c = page({ answer: 'file' });
  c.env.S.gameSets.emu.takes = ['iso', 'bin', 'eboot.bin'];
  await c.window.addPlayerGames('emu');
  assert.deepEqual([...c.asked.filters[0].extensions], ['iso', 'bin']);
});

test('a folder\'s list shows a game that is a folder by the folder', () => {
  const c = page();
  assert.equal(c.env.foundLine({ file: 'D:/g/Marble/eboot.bin', place: 'Marble', console: 'ps4' }), 'ps4 · Marble');
});

const sent = (c, cmd) => c.calls.filter(([x]) => x === cmd).map(([, args]) => JSON.parse(JSON.stringify(args)));

test('one picked file is added without a list to go through', async () => {
  const c = page({ answer: 'file', found: [ONE], ticks: () => assert.fail('no list for one file') });
  await c.window.addPlayerGames('emu');
  assert.deepEqual(sent(c, 'player_games_add'), [{ id: 'emu', games: [{ file: ONE.file }] }]);
});

test('the file picker offers the types the program opens', async () => {
  const c = page({ answer: 'file', found: [ONE] });
  await c.window.addPlayerGames('emu');
  assert.deepEqual([...c.asked.filters[0].extensions], ['iso']);
});

test('from a folder only the ticked games are added', async () => {
  const c = page({ answer: 'folder', found: [ONE, TWO], ticks: (rows) => { rows[0].on = false; return true; } });
  await c.window.addPlayerGames('emu');
  assert.deepEqual(sent(c, 'player_games_add')[0].games, [{ file: TWO.file }]);
});

test('a game that is in the Library is never added again', async () => {
  const c = page({ answer: 'folder', found: [HAD, ONE] });
  await c.window.addPlayerGames('emu');
  assert.deepEqual(sent(c, 'player_games_add')[0].games, [{ file: ONE.file }]);
});

test('a closed list adds nothing', async () => {
  const c = page({ answer: 'folder', found: [ONE], ticks: () => false });
  await c.window.addPlayerGames('emu');
  assert.deepEqual(sent(c, 'player_games_add'), []);
});

test('a folder with nothing for the program says so', async () => {
  const c = page({ answer: 'folder', found: [] });
  await c.window.addPlayerGames('emu');
  assert.equal(c.toasts.at(-1), 'Emu can\'t open any of the files in that folder.');
});

test('a folder whose games are all there says so', async () => {
  const c = page({ answer: 'folder', found: [HAD] });
  await c.window.addPlayerGames('emu');
  assert.equal(c.toasts.at(-1), 'Every game in that folder is in your Library already.');
});

test('nothing is added while the program runs', async () => {
  const c = page({ answer: 'file', found: [ONE] });
  c.env.S.running.add('emu');
  await c.window.addPlayerGames('emu');
  assert.deepEqual(c.calls, []);
});

test('a moved file is picked again and the game starts', async () => {
  const c = page({ answer: 'pick', path: 'E:/one.iso' });
  await c.env.fileGone('emu--one', 'D:/old/one.iso', () => { c.played += 1; });
  assert.deepEqual(sent(c, 'player_game_file'), [{ id: 'emu--one', file: 'E:/one.iso' }]);
  assert.equal(c.played, 1);
});

// The real Play: the press that found no file is still on its way when the new one is picked.
test('Play starts the game once its file is picked again', async () => {
  const starts = [];
  const env = {
    S: { uninstalling: new Set(), running: new Set(), library: {}, os: 'windows' },
    STARTING: new Map(), STARTING_SHOWS_MS: 1000, paintStarting: () => {},
    parentId: () => 'emu', subOf: () => true, updateBuildDue: () => false, askNewOpts: async () => false,
    document: { body: { classList: { contains: () => false } } }, window: {},
    invoke: async (cmd) => { starts.push(cmd); if (starts.length === 1) throw new Error('NEED_FILE|D:/old/one.iso'); },
    fileGone: async (id, file, play) => play(),
  };
  const code = `${fn('whileStarting')} ${fn('playGame')} ${fn('playGame2')} return playGame;`;
  const playGame = new Function(...Object.keys(env), code)(...Object.values(env));
  await playGame('emu--one');
  assert.deepEqual(starts, ['play', 'play']);
});

test('the game doesn\'t start when no new file is picked', async () => {
  const c = page({ answer: 'pick', path: null });
  await c.env.fileGone('emu--one', 'D:/old/one.iso', () => { c.played += 1; });
  assert.equal(c.played, 0);
});

test('a game taken out while its page is open gives way to the program\'s page', async () => {
  const c = page();
  Object.assign(c.env.S, { view: 'game', arg: 'emu--one' });
  await c.window.removePlayerGame('emu--one');
  assert.deepEqual(sent(c, 'player_game_remove'), [{ id: 'emu--one' }]);
  assert.deepEqual(c.went, ['game', 'emu']);
});

// Its page can be open on the desktop, behind Big Picture.
test('a game taken out in Big Picture opens no page there', async () => {
  const c = Object.assign(page(), { bigPicture: true });
  Object.assign(c.env.S, { view: 'game', arg: 'emu--one' });
  await c.window.removePlayerGame('emu--one');
  assert.equal(c.went, undefined);
  assert.equal(c.env.S.arg, 'emu');
});

test('uninstalling the program says how many added games go with it', () => {
  assert.match(page().window.addedLeave('emu'), /^The game you added leaves your Library/);
});

test('uninstalling any other game says nothing about added games', () => {
  assert.equal(page().window.addedLeave('other'), '');
});

test('Play asks for the file when it is gone, and a shortcut says it', () => {
  assert.match(fn('playGame2'), /\^NEED_FILE\\\|\(\.\*\)\$\/\);\n\s+if \(file\) return fileGone\(id, file\[1\]/);
  assert.match(fn('startSaid'), /tf\(FILE_GONE, \{ file: file\[1\] \}\)/);
});

test('an added game is never picked in the program\'s menu', () => {
  const picks = new Function('S', `${fn('picksInMenu')} return picksInMenu;`)({ gameSets: { emu: { own: true } } });
  assert.equal(picks({ parent: 'emu', added: 'D:/g/one.iso' }), false);
  assert.equal(picks({ parent: 'emu' }), true);
});

test('Big Picture has the same three things as the desktop\'s menu', () => {
  for (const what of ['addPlayerGames', 'movePlayerGame', 'removePlayerGame']) assert.match(tv, new RegExp(`window\\.${what}\\(id\\)`));
  for (const act of ['add-games', 'game-file', 'game-out']) assert.match(fn('gameMenu'), new RegExp(`act: '${act}'`));
});

test('an added game has no Launcher Support box', () => {
  const card = new Function(`${fn('supportCard')} return supportCard;`)();
  assert.equal(card({ id: 'emu--one', parent: 'emu', added: 'D:/g/one.iso' }), '');
});

test('an added game\'s page has no Updates tab, though its program has releases', () => {
  const env = { S: { library: {}, setup: {}, easy: new Set(), mods: {}, tab: 'overview' }, t: (s) => s, hasSettings: () => false, looksHere: () => false, BETA_MARK: () => '', window: {} };
  const tabs = new Function(...Object.keys(env), `${fn('gameTabs')} return gameTabs;`)(...Object.values(env));
  const keys = (a) => tabs(a).map(([k]) => k);
  assert.ok(keys({ id: 'emu', repo: 'o/emu' }).includes('updates'));
  assert.ok(!keys({ id: 'emu--one', repo: 'o/emu', added: 'D:/g/one.iso' }).includes('updates'));
});

test('Manage and Big Picture\'s Options leave the releases to the program', () => {
  assert.match(fn('manageTab'), /inst\.added_by \|\| inst\.added \? '' : card\(t\('Updates'\)/);
  assert.match(tv, /g\.added \? \[\] : \[\{ label: t\('Older releases'\)/);
});

test('a game that is in the Library has no tick in Big Picture\'s list, as on the desktop', () => {
  assert.match(tv, /icon: mark\(f\.on\), off: f\.have/);
});
