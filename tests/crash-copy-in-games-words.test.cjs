// The crash window on a game that says, in its own words, that it has no copy, the wrong disc or
// another version of it. The lines are the shapes in the logs of the crash reports, names changed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const NO_COPY = 'It started without your game files.';
const WRONG_DISC = 'The disc image it was given isn\'t this game\'s';
const WRONG_COPY = 'Your copy of the game isn\'t the version this recomp is made for.';
const SET_UP = 'data-x="copysetup"';

// The crash window for one exit of a game Easy Setup sets up, with its log: its html.
async function crashWindow(log, code = 1, secs = 3) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0', easy: new Set(['g']) },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {}, loadSetup: async () => {},
    byId: () => null, isServer: () => false, bootNote: () => '', toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  return html;
}

for (const line of [
  'Put your decrypted game dump (.3ds, .cci or .cia) in the games folder:',
  '[port] ERROR: Place your US Harbor Squadron ISO beside Harbor.exe.',
  'ROM required: no .nds file is next to the executable',
  '[ERROR] Harbor can\'t find the game\'s disc files in:',
  'harbor: the game\'s program was not found: gamedata/disc/SLUS_000.00',
  '[crash] Harbor stopped because of an error (the game files\' exefs/main is missing or unreadable',
  '--play battle could not start: game or game folder missing',
  'Run HarborSetup.exe to finish building this PC copy first.',
  '     The game\'s data comes from your own disc image; run the setup (harbor-setup) to unpack it.',
  'Run the setup again and pick your disc, or set the game up in Harbor Hub.',
  'harbor2: Run setup or pass --disc <path-to-iso>.',
]) {
  test(`asks for the copy it has none of: ${line.slice(0, 50)}`, async () => {
    const html = await crashWindow([line]);
    assert.ok(html.includes(NO_COPY));
    assert.ok(html.includes(SET_UP));
  });
}

for (const [line, file] of [['[error] [core] Cannot read rom/default.xex', 'default.xex'], ['No eboot.bin in ../game (set GAME_DIR).', 'eboot.bin']]) {
  test(`a file of the copy it couldn't read or find is named: ${file}`, async () => {
    const html = await crashWindow([line]);
    assert.ok(html.includes(`It couldn't find ${file}, part of your copy of the game.`));
    assert.ok(html.includes(SET_UP));
  });
}

for (const line of [
  'ERROR: This is not a GameCube disc image (.iso).',
  'harbor_pc: error: D:\\Harbor (USA) (DVD).iso is not a disc image this port plays.',
  'FATAL: program module \'harbor\' not found on the disc (is this the right game?)',
]) {
  test(`another game's disc: ${line.slice(0, 50)}`, async () => {
    assert.ok((await crashWindow([line])).includes(WRONG_DISC));
  });
}

for (const line of [
  'game data: This disc is not the version this port is built for.',
  'The game files in the data folder next to harbor.exe are not version 1.4.0 of Harbor.',
  'harbor: ~/games/Harbor.chd: Harbor (USA) disc 1 changed from the release: its boot program has another SHA-256',
  'game: incompatible XBE in assets: This XBE revision is not supported by this port\'s game-specific code.',
]) {
  test(`another version of the copy: ${line.slice(0, 50)}`, async () => {
    assert.ok((await crashWindow([line])).includes(WRONG_COPY));
  });
}

for (const line of [
  'mods: put your mods in the mods folder',
  'hint: copy your saves to the save folder to keep them',
  'This shader cache is not the version this driver uses, making it again',
  'The launcher is not version 2.0 yet',
  'save slot 1: version is not supported',
  'No eboot.bin.bak in the folder, starting fresh',
  'texture pack: cannot read pack.txt',
  'run setup_helper later for faster loading',
  'audio: running setup of 3 buses',
  'Run the controller setup to change your buttons',
  'input: run setup again to map your buttons, skipping',
]) {
  test(`not about the copy: ${line.slice(0, 50)}`, async () => {
    const html = await crashWindow([line]);
    for (const said of [NO_COPY, WRONG_DISC, WRONG_COPY, 'part of your copy of the game']) assert.ok(!html.includes(said), said);
  });
}

test('a game that asked for its copy and then ran for minutes stopped for another reason', async () => {
  assert.ok(!(await crashWindow(['ROM required: none picked yet', 'frame 9000'], 1, 300)).includes(NO_COPY));
});

test('a very long line doesn\'t hold up the window', async () => {
  const line = `disc ${'a.b'.repeat(6000)} put your ${'x '.repeat(6000)} run ${'e'.repeat(6000)}`;
  const start = process.cpuUsage();
  await crashWindow([line]);
  assert.ok(process.cpuUsage(start).user < 1.5e6);
});
