const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { assertOpensQuickly } = require('./crash-speed.cjs');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const SET_UP = 'data-x="copysetup"';
const NOT_SET_UP = 'It started without your game files.';

// The crash window on Windows for one exit of a game Easy Setup sets up, with its log: its html, what
// its buttons do, and the games they opened the setup of. `needs` is what each game's setup asks for.
async function openWindow(code, secs, log, more = {}, needs = {}) {
  let html = '', click = null;
  const setUp = [], setup = {};
  const c = vm.createContext({
    S: { library: { g: { name: 'Longshot', tag: 'v1' } }, settings: { ui: {} }, setup, os: 'windows', version: '1.0.0', easy: new Set(['g']) },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h, onClick) => { html = h; click = onClick; return {}; },
    troubleshootModal() {}, forgetSetup() {}, loadSetup: async (id) => { setup[id] = needs[id] ? { needs: needs[id] } : null; }, setupModal: (id) => setUp.push(id),
    byId: () => null, isServer: () => false, toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0, ...more });
  return { html, click, setUp };
}
const crashWindow = async (...args) => (await openWindow(...args)).html;

for (const line of [
  'game: cannot start: The game code isn\'t built yet.',
  'Game isn\'t set up yet: the profile names no game files.',
  'error: no built game to start',
  'The game files were not found',
  'No ROM was given',
  'missing ROM file',
]) {
  test(`"${line}" is a game not set up, and Easy Setup is offered`, async () => {
    const html = await crashWindow(1, 2, [line]);
    assert.ok(html.includes(NOT_SET_UP));
    assert.ok(html.includes(SET_UP));
  });
}

// #681, #870, #1031: the game itself, started with nothing, said how it wants to be started.
test('a game that printed how it\'s used is one not set up, and Easy Setup is offered', async () => {
  const html = await crashWindow(2, 0, ['error: \'harbor\' requires a subcommand but one was not provided', 'Usage: harbor [OPTIONS] <COMMAND>']);
  assert.ok(html.includes(NOT_SET_UP));
  assert.ok(html.includes(SET_UP));
});

// #1855: its build step needs a program this PC doesn't have, and its usage line comes after.
test('a command PowerShell couldn\'t find says so, also with a usage line after it', async () => {
  const html = await crashWindow(2, 40, ['& : The term \'ninja.exe\' is not recognized as the name of a cmdlet, function, script file, or operable', 'usage: harbor [--disc PATH]']);
  assert.ok(html.includes('It runs a command that isn\'t installed on this PC.'));
  assert.ok(!html.includes(SET_UP));
  assert.ok(!html.includes('data-x="opts"'));
});

// #633: its own script is missing.
test('a script PowerShell couldn\'t find isn\'t a command to install', async () => {
  const html = await crashWindow(1, 40, ['. : The term \'C:\\Games\\harbor\\update.ps1\' is not recognized as the name of a cmdlet, function']);
  assert.ok(!html.includes('It runs a command that isn\'t installed on this PC.'));
});

test('a file of the copy it couldn\'t open offers Easy Setup when it sets the game up', async () => {
  const html = await crashWindow(1, 0, ['cannot open the disc image disc/game.iso (use --iso <file>)']);
  assert.ok(html.includes(SET_UP));
});

// Some print their setup status early in a run that then ends for another reason.
test('a setup status early in the log isn\'t taken for the reason it stopped', async () => {
  const log = ['launcher: shown (setup; The game code isn\'t built yet.; kit)', ...Array.from({ length: 10 }, (_, i) => `frame ${i}`), 'CRASH: exception c0000005 at driver.dll+acbf30'];
  const html = await crashWindow(1, 120, log);
  assert.ok(!html.includes(NOT_SET_UP));
  assert.ok(!html.includes(SET_UP));
});

const LONGSHOT = 'longshot: Longshot isn\'t set up yet: the profile C:\\Recomp Library\\longshot\\profile names no game files. Set it up with your launcher (RecompLauncher\'s Easy Setup), which builds it from your copy of the game, or build it once with longshot-builder build --profile <this profile> --game <your .nup file or dump folder>.';
const TOURLINE = [
  '[settings] C:\\Recomp Library\\project-tourline-5\\gt5p_settings.toml: resolution=720p msaa=4 vsync=1 shader_cache=1 sdl_controllers=1 keyboard=1',
  '[settings] game.player_name must be 1 to 16 letters, digits, spaces or . - _ \' characters; keeping "User"',
  '[GT5P] ERROR: The game files were not found.', '',
  'Run tourline5.exe to select your storage and game files.',
  'It is beside this engine in a source build, or one folder above',
  'the runtime folder in a player package.', '',
  'Developer launches can still use the project layout: a folder holding',
  'input\\EMAIN.ELF (the decrypted executable) and input\\pkg\\',
  '(PARAM.SFO and USRDIR). It looks in the current folder and in the',
  'folders above the exe. Set GT5P_ROOT to that folder to name it.',
];
const SHILOH = [
  'xf:   game files from D:\\Recomp ISOs\\X-Files The Game PC\\XFiles-TheGame_CD7of7.iso [XFILES7]/',
  'xf: warning: NAV1.NMV not found: the movies of disc(s) 1 are missing (those scenes stay black) — give every disc\'s image, e.g. --data CD1.iso … --data CD7.iso',
  'xf: XFiles.hdb (the game database) not found in the game data — on a CD set it is on the first disc (in MININST): give the image of disc 1 too',
];
for (const [issue, code, secs, log] of [['#843', 120, 28, [LONGSHOT]], ['#658', 1, 0, TOURLINE], ['#741', 2, 13, SHILOH], ['#741, the disc line alone', 2, 13, SHILOH.slice(1, 2)], ['#741, the game data line alone', 2, 13, SHILOH.slice(2)]]) {
  test(`${issue}: its real log is a game not set up`, async () => {
    const html = await crashWindow(code, secs, log);
    assert.ok(html.includes(NOT_SET_UP));
    assert.ok(html.includes(SET_UP));
  });
}

for (const line of ['gamepad 2 is not set up yet', 'the pipeline is not built yet', 'mods: game folder not found, skipping', 'cannot open shader_cache.bin, starting fresh']) {
  test(`"${line}" isn't a game not set up`, async () => {
    const html = await crashWindow(1, 2, [line]);
    assert.ok(!html.includes(NOT_SET_UP));
    assert.ok(!html.includes(SET_UP));
  });
}

test('#1095: a patch not found in a file isn\'t a game not set up', async () => {
  const html = await crashWindow(-1073741819, 8, ['Engine frame rate: 60 FPS (the frame rate patch was not found in this eboot.bin)']);
  assert.ok(!html.includes(SET_UP));
});

test('a long session that ends isn\'t a game not set up', async () => {
  const html = await crashWindow(1, 1800, ['The game files were not found', 'cannot open main.dol']);
  assert.ok(!html.includes(NOT_SET_UP));
  assert.ok(!html.includes(SET_UP));
});

test('what its developer says its exit code means counts after a long session too', async () => {
  const html = await crashWindow(9, 1800, [], { said: 'The game files were not found.' });
  assert.ok(html.includes(NOT_SET_UP));
  assert.ok(html.includes(SET_UP));
});

// The same crash can end with its real code or with a plain one.
for (const words of ['access violation', 'Segmentation fault', 'Exception 0xC0000005']) {
  test(`"${words}" with a plain code counts as a crash, not as a game not set up`, async () => {
    const html = await crashWindow(1, 2, ['No ROM was given', words]);
    assert.ok(!html.includes(NOT_SET_UP));
    assert.ok(!html.includes(SET_UP));
  });
}

test('a missing copy it calls a fatal error still offers Easy Setup', async () => {
  const html = await crashWindow(1, 2, ['Fatal error: No ROM was given']);
  assert.ok(html.includes(NOT_SET_UP));
  assert.ok(html.includes(SET_UP));
});

// Each of these has its own message, so a missing file or a setup line may not take its button.
const OTHER_CAUSES = [
  ['.NET', 'You must install .NET to run this application.', 'data-x="dotnet"'],
  ['a folder it can\'t write to', 'permission denied', 'data-x="manage"'],
  ['a driver reset', 'DXGI_ERROR_DEVICE_REMOVED', 'Your graphics driver stopped responding'],
  ['memory running out', 'std::bad_alloc', 'Your PC ran out of memory for it.'],
];
for (const [what, line, own] of OTHER_CAUSES) {
  test(`${what} keeps its own message and button next to a missing file`, async () => {
    const html = await crashWindow(1, 2, ['cannot open main.dol', 'Game folder not found', line]);
    assert.ok(html.includes(own));
    assert.ok(!html.includes(SET_UP));
  });
}

test('the button sets up the game that ran, in a pack too', async () => {
  const one = await openWindow(1, 2, ['No ROM was given']);
  await one.click({ dataset: { x: 'copysetup' } }, () => {});
  assert.deepEqual(one.setUp, ['g']);
  const pack = await openWindow(1, 2, ['No ROM was given'], { game: 'g/second' }, { 'g/second': 'Your copy' });
  await pack.click({ dataset: { x: 'copysetup' } }, () => {});
  assert.deepEqual(pack.setUp, ['g/second']);
});

test('a game of a pack with no files of its own opens the pack\'s setup', async () => {
  const pack = await openWindow(1, 2, ['No ROM was given'], { game: 'g/second' });
  await pack.click({ dataset: { x: 'copysetup' } }, () => {});
  assert.deepEqual(pack.setUp, ['g']);
});

test('long lines of "game/" don\'t hold up the window', async () => {
  await assertOpensQuickly(() => crashWindow(1, 1, Array(10).fill('game/'.repeat(12000))));
});
