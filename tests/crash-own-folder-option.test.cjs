const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
// "Pick your game files", which writes the option and the folder into the game's launch options.
const PICK = 'data-x="gdr"';

// The crash window on Windows for one exit of a game started as `exe`, with its log: its html.
async function crashWindow(exe, log) {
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
  await c.crashModal({ id: 'g', code: 1, secs: 1, started: 0 });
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
