const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
// "Pick your game files", which writes the option and the folder into the game's launch options.
const PICK = 'data-x="gdr"';

// The crash window on Windows for one exit of a game started as `exe`, with its log and what its exit code means (`said`): its html.
async function crashWindow(exe, log, said = '') {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1', exe } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0' },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => null, isServer: () => false, bootNote: () => '', toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code: 1, secs: 1, started: 0, said });
  return html;
}

// #1253: the option of a script the game tells the player to run.
test('an option of a script the line says to run isn\'t the game\'s own', async () => {
  const html = await crashWindow('game.exe', ['FATAL: no shared font (needed for Chinese and Korean text); run tools/extract_fonts.py --firmware <firmware NCA dir> or set GAME_SHARED_FONTS']);
  assert.ok(!html.includes(PICK));
});

// #843: the option of another program the game names.
test('an option of another program the line names isn\'t the game\'s own', async () => {
  const html = await crashWindow('Game.exe', ['Game isn\'t set up yet. Set it up with your launcher, or build it once with game-builder build --profile <this profile> --game <your .nup file or dump folder>']);
  assert.ok(!html.includes(PICK));
});

// #1485: the game's own option, but it wants a disc image file, not a folder.
test('an option that wants a file doesn\'t get a folder picked for it', async () => {
  const html = await crashWindow('game.exe', ['game: disc image not found. Run setup or pass --disc <path-to-iso>.']);
  assert.ok(!html.includes(PICK));
});

// #1612: the game's own option for its folder.
test('the game\'s own option for its folder still gets one picked', async () => {
  const html = await crashWindow('Game.exe', ['[ERROR] Cannot find Data/default.xex near Game.exe. Keep the release folder layout, or specify --game-dir <directory>.']);
  assert.ok(html.includes(PICK));
});

test('the game\'s own usage line still gets its folder picked', async () => {
  const html = await crashWindow('C:\\Games\\g\\game.exe', ['Usage: game.exe --game <folder with code/ content/ meta/>']);
  assert.ok(html.includes(PICK));
});

// The game prints its own name in many ways; each of these is still the game.
const ownNames = [
  ['a path with spaces (#1345)', 'D:\\The Legend of Zelda Tears of the Kingdom PC\\game\\totk.exe', 'usage: D:\\The Legend of Zelda Tears of the Kingdom PC\\game\\totk.exe [--exefs <dir>] [--romfs <dir>]'],
  ['a path with spaces, no "usage:"', 'D:\\My Games\\totk.exe', 'D:\\My Games\\totk.exe --romfs <dir>'],
  ['a file name with spaces', 'C:\\g\\My Game.exe', '"C:\\g\\My Game.exe" --data <dir>'],
  ['bracketed options before it (#1600)', 'larp.exe', 'Usage: larp.exe [OPTIONS] --game-dir <dir> <COMMAND>'],
  ['no .exe (#1031)', 'fepor-recomp.exe', 'fepor-recomp [OPTIONS] --game-dir <dir>'],
  ['./', '/home/x/game', './game --data <dir>'],
  ['.x86_64', '/home/x/game.x86_64', '/home/x/game.x86_64 --data <dir>'],
  ['.x86_64 left out', '/home/x/game.x86_64', './game --data <dir>'],
  ['the program inside an AppImage', '/home/x/Game-x86_64.AppImage', 'game --data <dir>'],
  ['a start script', '/home/x/game.sh', 'game --data <dir>'],
  ['another option before it', 'game.exe', 'game.exe [--fullscreen] --seconds S --data <dir>'],
  ['brackets', 'game.exe', 'Run [game.exe] --data <dir>'],
  ['a quoted value with spaces before it', 'game.exe', 'game.exe --profile "My Profile" --data <dir>'],
  ['another name in its usage line', '/home/x/Start.AppImage', 'usage: game --data <dir>'],
];
for (const [what, exe, line] of ownNames) {
  test(`the game named with ${what} gets its folder picked`, async () => {
    const html = await crashWindow(exe, [line]);
    assert.ok(html.includes(PICK));
    assert.ok(!html.includes('Set Game Executable'));
  });
}

const otherPrograms = [
  ['a tool in a path', './tools/extract --data <dir>'],
  ['a tool whose name starts with the game\'s', 'game-builder --data <dir>'],
  ['a tool whose name ends with the game\'s', 'build-game --data <dir>'],
  ['a script run "with" the option', 'run tools/extract.py with --firmware <dir>'],
  ['a program run "with" the option', 'run builder with --data <dir>'],
  ['a script with a quoted value', 'run tools/extract.py --name "My Game" --in <dir>'],
  ['a script\'s second option', 'run tools/extract.py --in <dir> and --out <dir>'],
  ['a tool named after the game\'s own option', 'specify --lang <code>, or run tools/extract.py --in <dir>'],
];
for (const [what, line] of otherPrograms) {
  test(`${what} doesn't get a folder picked`, async () => {
    const html = await crashWindow('game.exe', [line]);
    assert.ok(!html.includes(PICK));
  });
}

// These lines, as the games print them, name no folder in <…>: nothing to pick one for.
const noFolder = [
  ['#1345', 'totk.exe', 'usage: D:\\The Legend of Zelda Tears of the Kingdom PC\\game\\totk.exe [--exefs DIR] [--romfs DIR] [--profile DIR]'],
  ['#1600, #1376', 'larp.exe', 'Usage: larp.exe [OPTIONS] <COMMAND>'],
  ['#1031', 'fepor-recomp', 'Usage: fepor-recomp [OPTIONS] <COMMAND>'],
];
for (const [issue, exe, line] of noFolder) {
  test(`${issue}: a usage line without a folder option gets none picked`, async () => {
    const html = await crashWindow(exe, [line]);
    assert.ok(!html.includes(PICK));
  });
}

test('a line with a tool\'s option and the game\'s picks the folder for the game\'s', async () => {
  const html = await crashWindow('game.exe', ['Run tools/x.py --in <dir>, or specify --game-dir <directory>.']);
  assert.ok(html.includes(PICK));
});

test('starting the game "with" an option is the game\'s own', async () => {
  const html = await crashWindow('game.exe', ['Start game.exe with --game-dir <directory>.']);
  assert.ok(html.includes(PICK));
});

test('clap\'s <GAME_DIR> is a folder', async () => {
  const html = await crashWindow('game.exe', ['Options:', '  -g, --game-dir <GAME_DIR>  Where your game files are']);
  assert.ok(html.includes(PICK));
});

test('clap\'s <LOG_DIR> isn\'t the game files\' folder', async () => {
  const html = await crashWindow('game.exe', ['Options:', '      --logs <LOG_DIR>  Where logs go']);
  assert.ok(!html.includes(PICK));
});

for (const what of ['file in GAME_DIR', 'file in game directory']) {
  test(`<${what}> is a file, not a folder`, async () => {
    assert.ok(!(await crashWindow('game.exe', [`specify --disc <${what}>`])).includes(PICK));
  });
}

for (const what of ['GAME_DIR', 'directory', 'folder']) {
  test(`<${what}> is a folder`, async () => {
    assert.ok((await crashWindow('game.exe', [`specify --data <${what}>`])).includes(PICK));
  });
}

test('starting "it" with an option is the game\'s own', async () => {
  assert.ok((await crashWindow('game.exe', ['Start it with --game-dir <directory>.'])).includes(PICK));
});

// The window reads these lines before it opens, so a long odd one may not hold it up.
// Measured as processor time, in microseconds: a busy machine stretches the clock.
for (const [what, line] of [['open brackets', '['.repeat(60000)], ['open placeholders', '<'.repeat(60000)], ['options without an end', '--a=<'.repeat(10000)]]) {
  test(`a long line of ${what} doesn't hold up the window`, async () => {
    const start = process.cpuUsage();
    await crashWindow('game.exe', [], `${line} game.exe --data`);
    assert.ok(process.cpuUsage(start).user < 1.5e6);
  });
}
