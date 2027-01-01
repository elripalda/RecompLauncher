// Games the player adds to a program (ui/player-games.js): chosen from their ROM folders, picked by
// hand, picked again when the file moved, and taken out. The desktop and Big Picture run the same code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ADDED = require('./added-games.cjs');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), code = read('player-games.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// Every call from the page goes through this: it decides if the core gets the game's id or the program's.
const games = read('games.js');
const cmds = ['GAME_CMDS', 'NAMED_GAME', 'SAVE_CMDS', 'ART_CMDS'].map((name) => games.match(new RegExp(`^const ${name} = .*$`, 'm'))[0]).join('\n');
const gameArgs = new Function('subOf', 'editionsOf', `${cmds}\n${games.match(/^function gameArgs\([^]*?^}/m)[0]}\nreturn gameArgs;`)(
  (id) => (id === 'emu--one' ? { rid: 'emu', game: { id: 'one' } } : null), () => []);

const ONE = { file: 'D:/g/one.iso', place: 'one.iso', name: 'One', console: 'x360', have: false, discs: [] };
const TWO = { file: 'D:/g/two.iso', place: 'two.iso', name: 'Two', console: '', have: false, discs: [] };
const HAD = { file: 'D:/g/had.iso', place: 'had.iso', name: 'Had', console: 'x360', have: true, discs: [] };
const SET = { file: 'D:/g/koi (Disc 1).iso', place: 'koi (Disc 1).iso', name: 'Koi', console: 'x360', have: false, discs: ['koi (Disc 1).iso', 'koi (Disc 2).iso'] };

// The page with one program, "emu", and one game added to it. `answer`: what the player says to a
// question; `found`: what the last scan of their ROM folders left, and `after` what a new one does;
// `press`: what they do with the list, and the button they press; `folders`: their ROM folders.
function page({ answer = null, found = [], after = found, press = () => null, path: picked = 'D:/g/one.iso', folders = ['D:/g'] } = {}) {
  const c = { calls: [], toasts: [], played: 0 };
  const window = { tvGameList: async (title, list) => { await settled(); return press(list); } };
  const env = vm.createContext({
    window, S: {
      library: { emu: { id: 'emu', name: 'Emu' }, 'emu--one': { id: 'emu--one', name: 'One', parent: 'emu', playerFile: 'D:/old/one.iso' } },
      gameSets: { emu: { takes: ['iso'], games: [{ id: 'one', name: 'One', file: 'D:/old/one.iso' }] } }, running: new Set(), uninstalling: new Set(), setupJobs: {}, view: 'library', settings: { rom_dirs: folders },
    },
    FILE_GONE: 'Couldn\'t find {file}.',
    t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), esc: (s) => s,
    originName: (id) => id, parentId: (id) => id.split('--')[0],
    takesGames: (id) => id === 'emu', gamesOf: () => env.S.gameSets.emu.games,
    document: { body: { classList: { contains: () => true } } },
    ask: async () => answer, pickFile: async (o) => { c.asked = o; return picked; },
    invoke: async (cmd, args) => {
      c.calls.push([cmd, gameArgs(cmd, args)]);
      if (cmd === 'scan_roms') { c.scanned = true; return []; }
      if (cmd !== 'player_games_look') return 1;
      return args.path ? [{ ...ONE, file: args.path }] : c.scanned ? after : found;
    },
    loadOwned: async () => ({}), addOwned: () => {}, pickRomFolder: async () => { env.S.settings.rom_dirs = ['D:/new']; return true; },
    toast: (s) => c.toasts.push(s), fail: (e) => { throw e; },
    refreshState: async () => {}, loadGameSets: async () => {}, render: () => {}, go: (...to) => { c.went = to; }, inTV: () => !!c.bigPicture,
  });
  vm.runInContext(`${fn('leavePage')}\n${code}`, env);
  return Object.assign(c, { env, window });
}
// Every answer the list waits for has come.
const settled = () => new Promise((ready) => { setTimeout(ready, 5); });

// Pickers know a file by its type only: "eboot.bin" never matched there.
test('a whole file name is picked by its type', async () => {
  const c = page({ press: () => 'file' });
  c.env.S.gameSets.emu.takes = ['iso', 'bin', 'eboot.bin'];
  await c.window.addPlayerGames('emu');
  assert.deepEqual([...c.asked.filters[0].extensions], ['iso', 'bin']);
});

test('a game that is a folder is shown by the folder', () => {
  assert.equal(page().env.foundLine({ ...ONE, file: 'D:/g/Marble/eboot.bin', place: 'Marble', console: 'ps4' }), 'ps4 · Marble');
});

test('a game on several discs says how many, and one of an unknown console says that', () => {
  const { foundLine } = page().env;
  assert.equal(foundLine(SET), '2 discs · x360 · koi (Disc 1).iso');
  assert.equal(foundLine(TWO), 'Console unknown · two.iso');
});

const sent = (c, cmd) => c.calls.filter(([x]) => x === cmd).map(([, args]) => JSON.parse(JSON.stringify(args)));

test('a file picked by hand is added right away, under its own name', async () => {
  const c = page({ press: () => 'file', path: 'D:/g/koi (Disc 2).iso' });
  await c.window.addPlayerGames('emu');
  assert.deepEqual(sent(c, 'player_games_add'), [{ id: 'emu', games: [{ file: 'D:/g/koi (Disc 2).iso', name: 'One' }] }]);
});

test('the file picker offers the types the program opens', async () => {
  const c = page({ press: () => 'file' });
  await c.window.addPlayerGames('emu');
  assert.deepEqual([...c.asked.filters[0].extensions], ['iso']);
});

test('only the ticked games are added, and nothing is ticked at first', async () => {
  const c = page({ found: [ONE, SET], press: (list) => { assert.deepEqual(list.rows.map((f) => f.on), [false, false]); list.rows[1].on = true; return 'add'; } });
  await c.window.addPlayerGames('emu');
  assert.deepEqual(sent(c, 'player_games_add')[0].games, [{ file: SET.file, name: 'Koi' }]);
});

test('a game that is in the Library is never added again', async () => {
  const c = page({ found: [HAD, ONE], press: (list) => { c.env.tickAll(list.rows, true); return 'add'; } });
  vm.runInContext('globalThis.tickAll = tickAll', c.env);
  await c.window.addPlayerGames('emu');
  assert.deepEqual(sent(c, 'player_games_add')[0].games, [{ file: ONE.file, name: 'One' }]);
});

test('a closed list adds nothing', async () => {
  const c = page({ found: [ONE], press: (list) => { list.rows[0].on = true; return null; } });
  await c.window.addPlayerGames('emu');
  assert.deepEqual(sent(c, 'player_games_add'), []);
});

test('the last scan\'s games are there while the folders are looked through, and a tick stays', async () => {
  const c = page({ found: [ONE], after: [TWO, ONE] });
  const list = { id: 'emu', rows: [], looking: true, draw: () => { drawn.push([list.looking, list.rows.map((f) => f.name).join()]); if (drawn.length === 1) list.rows[0].on = true; } }, drawn = [];
  await c.env.lookForGames(list);
  assert.deepEqual(drawn, [[true, 'One'], [false, 'Two,One']]);
  assert.deepEqual(list.rows.map((f) => f.on), [false, true]);
});

test('without a ROM folder nothing is looked through, and the list opens again with the one they add', async () => {
  const seen = [];
  const c = page({ folders: [], found: [ONE], press: (list) => { seen.push(list.rows.length); return seen.length === 1 ? 'folder' : null; } });
  await c.window.addPlayerGames('emu');
  assert.deepEqual(seen, [0, 1]);
  assert.equal(c.calls.filter(([cmd]) => cmd === 'scan_roms').length, 1);
});

// The desktop's own window on a page made of what its code asks for. `looked`: when the new scan is done.
async function desktopList(found, folders = ['D:/g'], looked = null) {
  const c = page({ found, folders }), { invoke } = c.env, w = { c, rows: [], focused: '' };
  const el = (dataset, name) => ({ dataset, classList: { add: () => {} }, focus: () => { w.focused = name; c.env.document.activeElement = { dataset }; }, matches: (sel) => sel === '[data-all]' && 'all' in dataset });
  const parts = { '.modal': el({}), '.found-says': el({}), '[data-all]': el({ all: '' }, 'all'), '[data-x="add"]': el({ x: 'add' }, 'add'), '[data-x="folder"]': el({ x: 'folder' }, 'folder') };
  parts['.found-games'] = { set innerHTML(html) { w.rows = [...html.matchAll(/<input [^>]*data-i="(\d+)"([^>]*)>/g)].map(([, i, rest]) => Object.assign(el({ i }, 'game ' + i), { checked: / checked/.test(rest), off: / disabled/.test(rest) })); w.html = html; } };
  parts['.found-main'] = { set innerHTML(html) { w.main = html.match(/data-x="(\w+)"/)[1]; } };
  const there = (sel) => !sel.startsWith('[data-x=') || sel === `[data-x="${w.main}"]`;
  c.env.$ = (sel) => (/^\[data-i/.test(sel) ? w.rows[Number(sel.match(/"(-?\d+)"/)[1])] : there(sel) ? parts[sel] : null);
  c.env.document.body.classList.contains = () => false;
  c.env.MutationObserver = class { constructor(seen) { w.gone = () => seen([], { disconnect: () => {} }); } observe() {} };
  c.env.modal = (html, pressed) => {
    w.press = (x) => pressed(el({ x }), () => { w.box.isConnected = false; w.gone(); });
    w.box = { isConnected: true, querySelectorAll: () => w.rows, addEventListener: (type, f) => { w.onChange = f; } };
    return w.box;
  };
  w.tick = (target, on) => { target.checked = on; w.onChange({ target }); };
  Object.assign(w, { add: parts['[data-x="add"]'], all: parts['[data-all]'], says: parts['.found-says'] });
  c.env.invoke = async (cmd, args) => {
    if (cmd === 'scan_roms') await looked;
    return invoke(cmd, args);
  };
  w.done = c.window.addPlayerGames('emu');
  await settled();
  return w;
}
// What has the focus once the new scan is done, for a player who was on `at`.
async function focusAfterScan(at) {
  let scanned;
  const w = await desktopList([ONE, TWO], ['D:/g'], new Promise((ready) => { scanned = ready; }));
  w.tick(w.rows[0], true);
  at(w).focus();
  w.focused = '';
  scanned();
  await settled();
  return w.focused;
}

test('Select All on the desktop keeps the focus when the list is drawn anew', async () => {
  assert.equal(await focusAfterScan((w) => w.all), 'all');
});

test('Add on the desktop keeps the focus when the list is drawn anew', async () => {
  assert.equal(await focusAfterScan((w) => w.add), 'add');
});

test('a game on the desktop keeps the focus when the list is drawn anew', async () => {
  assert.equal(await focusAfterScan((w) => w.rows[1]), 'game 1');
});

test('the desktop\'s list opens with nothing ticked, on the first game that can be', async () => {
  const w = await desktopList([HAD, ONE, SET]);
  assert.deepEqual(w.rows.map((x) => [x.checked, x.off]), [[false, true], [false, false], [false, false]]);
  assert.deepEqual([w.focused, w.add.textContent, w.add.disabled], ['game 1', 'Add', true]);
  assert.match(w.html, /title="koi \(Disc 1\)\.iso\nkoi \(Disc 2\)\.iso"/);
});

test('the desktop\'s Add says how many are ticked and adds them', async () => {
  const w = await desktopList([ONE, TWO, SET]);
  w.tick(w.rows[0], true);
  w.tick(w.rows[2], true);
  assert.deepEqual([w.add.textContent, w.all.checked], ['Add 2 games', false]);
  w.press('add');
  await w.done;
  assert.deepEqual(sent(w.c, 'player_games_add')[0].games, [{ file: ONE.file, name: 'One' }, { file: SET.file, name: 'Koi' }]);
});

test('the desktop\'s Select All ticks every game that isn\'t in the Library', async () => {
  const w = await desktopList([HAD, ONE, TWO]);
  w.tick(w.all, true);
  assert.deepEqual([w.rows.map((x) => x.checked), w.add.textContent], [[false, true, true], 'Add 2 games']);
});

test('without a ROM folder the desktop\'s window offers to add one', async () => {
  const w = await desktopList([], []);
  assert.deepEqual([w.rows.length, w.main, w.focused], [0, 'folder', 'folder']);
  assert.match(w.says.textContent, /^You have no ROM folder yet\./);
});

test('with nothing for the program in the ROM folders the window says so', async () => {
  const w = await desktopList([]);
  assert.deepEqual([w.main, w.focused], ['folder', 'folder']);
  assert.match(w.says.textContent, /^Nothing for Emu found in your ROM folders\./);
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
    parentId: () => 'emu', subOf: () => true, isMissing: () => false, updateBuildDue: () => false, askNewOpts: async () => false, saveEveryChange: async () => true,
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
  assert.equal(picks({ parent: 'emu', playerFile: 'D:/g/one.iso' }), false);
  assert.equal(picks({ parent: 'emu', added: '2026-10-26' }), true);
});

// A program, a game added to it and a plain game, for code of the page that is run on its own here.
// What it asks beside `known` is about other things: that answers with nothing.
const three = () => ({
  library: { emu: { id: 'emu', name: 'Emu' }, 'emu--one': { id: 'emu--one', name: 'One', parent: 'emu', playerFile: 'D:/g/one.iso' }, plain: { id: 'plain', name: 'Plain' } },
  gameSets: { emu: { takes: ['iso'], games: [] } }, mods: {}, setup: {}, settings: { ui: {} }, updates: {}, jobs: {}, running: new Set(), uninstalling: new Set(), view: 'library',
});
function run(src, name, known) {
  const all = { t: (s) => s, tf: (s) => s, esc: (s) => s, parentId: (id) => id.split('--')[0], TV: { back: [] }, ...known, window: known.window || {} };
  all.window.hasOwnPlaytime = () => false;
  const nothing = () => '';
  const env = new Proxy(all, { has: (o, k) => k in o || !(k in globalThis), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : nothing) });
  return new Function('env', `with (env) { ${src}\nreturn ${name}; }`)(env);
}
const tvFn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const tvSet = (name) => tv.match(new RegExp(`^  window\\.${name} = [^]*?^  }\\)?;`, 'm'))[0];
const lists = { pins: () => [], favs: () => [], newPrepOpts: () => [], mainActs: () => [], ownGroup: (rows) => rows };
const rules = `${ADDED}${fn('canUninstall')}`;
const menuOf = (id, S = three()) => run(`${rules}\n${fn('gameMenu')}`, 'gameMenu', { S, byId: (x) => ({ id: x }), ...lists })(id).map((x) => x.act);
const sheetOf = (id, S = three()) => run(`${rules}\n${tvFn('gameSheetParts')}`, 'gameSheetParts', { S, libAppOf: (x) => ({ id: x, name: x }), GAMEVIEWS: ['game'], ...lists })(id).items;
const labels = (id, S) => sheetOf(id, S).map((x) => x.label);

test('an added game\'s menu takes it out of the Library, and does not uninstall its program', () => {
  const acts = menuOf('emu--one');
  assert.ok(acts.includes('game-file') && acts.includes('game-out'), acts.join(' '));
  assert.ok(!acts.includes('uninstall') && !acts.includes('add-games'), acts.join(' '));
});

test('the program\'s menu adds games and uninstalls it', () => {
  const acts = menuOf('emu');
  assert.ok(acts.includes('add-games') && acts.includes('uninstall') && !acts.includes('game-out'), acts.join(' '));
});

test('any other game\'s menu only has Uninstall, and not while that runs', () => {
  const S = three();
  assert.ok(menuOf('plain', S).includes('uninstall') && !menuOf('plain', S).includes('game-out'));
  S.uninstalling.add('plain');
  assert.ok(!menuOf('plain', S).includes('uninstall'));
});

test('Big Picture\'s Options have the same for each', () => {
  const added = labels('emu--one');
  assert.ok(added.includes('Pick Its File Again') && added.includes('Remove from Library') && !added.includes('Uninstall'), added.join(', '));
  assert.ok(labels('emu').includes('Uninstall') && !labels('emu').includes('Remove from Library'));
  assert.ok(labels('plain').includes('Uninstall') && !labels('plain').includes('Remove from Library'));
});

test('Big Picture\'s Remove from Library is for the game it was opened on', () => {
  const out = [], S = three();
  const items = run(`${rules}\n${tvFn('gameSheetParts')}`, 'gameSheetParts', { S, libAppOf: () => ({ name: 'One' }), GAMEVIEWS: ['game'], ...lists, window: { removePlayerGame: (id) => out.push(id) } })('emu--one').items;
  items.find((x) => x.label === 'Remove from Library').run();
  assert.deepEqual(out, ['emu--one']);
});

test('an added game has no Launcher Support box', () => {
  const card = new Function(`${fn('supportCard')} return supportCard;`)();
  assert.equal(card({ id: 'emu--one', parent: 'emu', playerFile: 'D:/g/one.iso' }), '');
});

test('an added game has no Game Executable: it is its program\'s', () => {
  const row = new Function(`${fn('programRow')} return programRow;`)();
  assert.equal(row('emu--one', { playerFile: 'D:/g/one.iso' }), '');
});

test('an added game\'s page has no Updates tab, though its program has releases', () => {
  const env = { S: { library: {}, setup: {}, easy: new Set(), mods: {}, tab: 'overview' }, t: (s) => s, hasSettings: () => false, looksHere: () => false, BETA_MARK: () => '', window: {} };
  const tabs = new Function(...Object.keys(env), `${fn('gameTabs')} return gameTabs;`)(...Object.values(env));
  const keys = (a) => tabs(a).map(([k]) => k);
  assert.ok(keys({ id: 'emu', repo: 'o/emu', added: '2026-10-26' }).includes('updates'));
  assert.ok(!keys({ id: 'emu--one', repo: 'o/emu', playerFile: 'D:/g/one.iso' }).includes('updates'));
});

test('Manage and Big Picture\'s Options leave the releases to the program', () => {
  assert.match(fn('manageTab'), /inst\.added_by \|\| inst\.playerFile \? '' : card\(t\('Updates'\)/);
  assert.ok(labels('plain').includes('Older releases') && !labels('emu--one').includes('Older releases'));
});

// Big Picture's own list over the page's code. `at`: the row that has the focus.
async function tvList(found, folders) {
  const c = page({ found, folders }), TV = { sheet: null }, w = { c, TV };
  const el = { scrollTop: 0, get dataset() { return { sheet: w.at }; } };
  const $ = (sel) => (sel.startsWith('[data-sheet') ? { sheet: Number(sel.match(/"(-?\d+)"/)[1]) } : el);
  const shared = vm.runInContext('({ tickedOf, allTicked, tickAll, addWords, listEmpty, listSays, foundLine })', c.env);
  const sheet = (title, items) => { TV.sheet = { items }; w.at = 0; };
  run(tvSet('tvGameList'), 'window', { TV, window: c.window, ...shared, sheet, topSheet: () => el, $, focus: (x) => { w.at = x.sheet; }, sheetHTML: (items, head) => { w.head = head; return ''; }, closeSheet: () => TV.sheet.onClose(), setTimeout: (f) => f() });
  w.labels = () => TV.sheet.items.map((x) => x.label);
  w.press = (label) => { w.at = w.labels().indexOf(label); TV.sheet.items[w.at].run(); };
  w.done = c.window.addPlayerGames('emu');
  await settled();
  return w;
}

test('Big Picture\'s list opens with nothing ticked, on the first game that can be', async () => {
  const w = await tvList([HAD, ONE]);
  assert.deepEqual(w.labels(), ['Add', 'Pick a File', 'Select All', 'Had', 'One']);
  assert.deepEqual(w.TV.sheet.items.map((x) => [x.icon, !!x.off]), [['plus', true], ['page', false], ['unticked', false], ['unticked', true], ['unticked', false]]);
  assert.equal(w.at, 4);
});

test('Big Picture\'s list stays on the game that was ticked, and adds it', async () => {
  const w = await tvList([ONE, SET]);
  w.press('Koi');
  assert.deepEqual([w.labels()[0], w.at, w.TV.sheet.items[4].icon], ['Add 1 game', 4, 'ticked']);
  w.press('Add 1 game');
  await w.done;
  assert.deepEqual(sent(w.c, 'player_games_add')[0].games, [{ file: SET.file, name: 'Koi' }]);
});

test('without a ROM folder Big Picture offers to add one', async () => {
  const w = await tvList([], []);
  assert.deepEqual([w.labels(), w.at], [['Add a folder', 'Pick a File'], 0]);
  assert.match(w.head, /You have no ROM folder yet\./);
});

test('Back in Big Picture does not go to a game that was taken out', () => {
  const TV = { on: true, view: 'gsaves', arg: 'emu--one', back: [{ view: 'library', arg: null }, { view: 'game', arg: 'emu--one' }] };
  const window = {};
  run(tvSet('tvLeaveGame'), 'window', { TV, window, GAMEVIEWS: ['game', 'gsaves'] });
  window.tvLeaveGame('emu--one', 'emu');
  assert.deepEqual([TV.arg, TV.back.map((b) => b.view)], ['emu', ['library']]);
});

test('Storage lists what has a folder: the program, not the games added to it', () => {
  const S = three();
  const page = run(tvFn('pageStorage'), 'pageStorage', { S, TV: { sizes: { sizes: {}, drives: [] } }, region: (s) => s, installed: () => Object.values(S.library).map((g) => ({ g, a: { name: g.name } })) })();
  assert.deepEqual([...page.matchAll(/data-id="([^"]*)"/g)].map((m) => m[1]), ['emu', 'plain']);
});
