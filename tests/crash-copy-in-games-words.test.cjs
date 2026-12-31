// The crash window on a game that says, in its own words, that it has no copy, the wrong disc or
// another version of it. The lines are the shapes in the logs of the crash reports, names changed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const NO_COPY = 'It started without your game files.';
const WRONG_DISC = 'The disc image it was given isn\'t this game\'s';
const WRONG_COPY = 'Your copy of the game isn\'t the version this recomp is made for.';
const OTHER_BUILD = 'the one it started isn\'t for your copy.';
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
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  return html;
}

for (const line of [
  'Put your decrypted game dump (.3ds, .cci or .cia) in the games folder:',
  '[port] ERROR: Place your US Harbor Squadron ISO beside Harbor.exe.',
  'ROM required: copy your own HARBOR dump beside harbor.exe',
  'Run HarborSetup.exe to finish building this PC copy first.',
  '     The game\'s data comes from your own disc image; run the setup (harbor-setup) to unpack it.',
  'Open Harbor Hub (the installer) to set the game up again.',
  'Harbor: ROM not found. Put your harbor.zip next to the executable, in roms/, or pass it as an argument.',
]) {
  test(`asks for the copy it has none of: ${line.trim().slice(0, 50)}`, async () => {
    const html = await crashWindow([line]);
    assert.ok(html.includes(NO_COPY));
    assert.ok(html.includes(SET_UP));
  });
}

for (const line of [
  'Put your music files next to the ISO',
  'Place your ROM hacks in the mods folder',
  'Please place your crash dump in the bug report',
  'Copy your log and the memory dump to the report',
  'Run setup again to choose another language.',
  'Setup finished: 3 game files, no need to run setup again.',
]) {
  test(`doesn't ask for the copy: ${line.slice(0, 50)}`, async () => {
    assert.ok(!(await crashWindow([line])).includes(NO_COPY));
  });
}

test('a file of the copy it couldn\'t read is named', async () => {
  const html = await crashWindow(['[error] [core] Cannot read rom/default.xex']);
  assert.ok(html.includes('It couldn\'t find default.xex, part of your copy of the game.'));
  assert.ok(html.includes(SET_UP));
});

test('a file of the copy that isn\'t in the folder it looked in is named', async () => {
  const html = await crashWindow(['Online: offline mode', 'No eboot.bin in ../HARBOR01 (set HARBOR_GAME_DIR).'], 1, 0);
  assert.ok(html.includes('It couldn\'t find eboot.bin, part of your copy of the game.'));
  assert.ok(html.includes(SET_UP));
});

for (const line of [
  'ERROR: This is not a GameCube disc image (.iso).',
  'harbor_pc: error: D:\\Harbor (USA) (DVD).iso is not a disc image this port plays.',
]) {
  test(`another game's disc: ${line.slice(0, 50)}`, async () => {
    assert.ok((await crashWindow([line])).includes(WRONG_DISC));
  });
}

test('a file it goes on with as something else isn\'t the wrong disc', async () => {
  assert.ok(!(await crashWindow(['harbor is not a disc image, trying it as a folder'])).includes(WRONG_DISC));
});

for (const line of [
  'game data: This disc is not the version this port is built for.',
  'The game files in the data folder next to harbor.exe are not version 1.4.0 of Harbor.',
  'harbor-app: the build failed: unsupported harbor.exe (SHA-256 mismatch); it needs a supported build',
  '[    0.101] Game: default.xbe in C:\\Games\\harbor\\assets, sha1 3458a4142e76f59d4be448d2d0d81606f5472b65, rejected',
]) {
  test(`another version of the copy: ${line.slice(0, 50)}`, async () => {
    assert.ok((await crashWindow([line])).includes(WRONG_COPY));
  });
}

test('a shader it rejected isn\'t another version of the copy', async () => {
  assert.ok(!(await crashWindow(['[host] vk: rejected compute 3de6d86ec7e6720e (control 0x7ffd96b390)'])).includes(WRONG_COPY));
});

for (const [log, said] of [
  [['Invalid ROM.', 'Place your US ROM in the games folder.'], WRONG_COPY],
  [['ERROR: This is not a GameCube disc image (.iso).', 'Put your ISO in the games folder.'], WRONG_DISC],
  [['Use the build that matches your copy.', 'Run setup again and pick your disc.'], OTHER_BUILD],
]) {
  test(`what's wrong with the copy comes before asking for one: ${log[0]}`, async () => {
    const html = await crashWindow(log);
    assert.ok(html.includes(said));
    assert.ok(!html.includes(NO_COPY));
  });
}

test('a game that asked for its copy and then ran for minutes stopped for another reason', async () => {
  assert.ok(!(await crashWindow(['Put your disc image in the games folder', 'frame 9000'], 1, 300)).includes(NO_COPY));
});
