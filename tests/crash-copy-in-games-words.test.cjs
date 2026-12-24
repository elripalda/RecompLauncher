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
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  return html;
}

for (const line of [
  'Put your decrypted game dump (.3ds, .cci or .cia) in the games folder:',
  '[port] ERROR: Place your US Harbor Squadron ISO beside Harbor.exe.',
  'Run HarborSetup.exe to finish building this PC copy first.',
  '     The game\'s data comes from your own disc image; run the setup (harbor-setup) to unpack it.',
  'Run the setup again and pick your disc, or set the game up in Harbor Hub.',
  'harbor2: Run setup or pass --disc <path-to-iso>.',
  'Harbor has no game data yet. Run setup again, then start it.',
]) {
  test(`asks for the copy it has none of: ${line.slice(0, 50)}`, async () => {
    const html = await crashWindow([line]);
    assert.ok(html.includes(NO_COPY));
    assert.ok(html.includes(SET_UP));
  });
}

test('a file of the copy in a folder of the player\'s saves is still named', async () => {
  assert.ok((await crashWindow(['Cannot read "D:\\Save Games\\Harbor\\rom\\harbor.iso"'])).includes('It couldn\'t find harbor.iso, part of your copy of the game.'));
});

test('a file of the copy it couldn\'t read is named', async () => {
  const html = await crashWindow(['[error] [core] Cannot read rom/default.xex']);
  assert.ok(html.includes('It couldn\'t find default.xex, part of your copy of the game.'));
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

for (const line of [
  'game data: This disc is not the version this port is built for.',
  'The game files in the data folder next to harbor.exe are not version 1.4.0 of Harbor.',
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
  'texture pack: cannot read pack.txt',
  'run setup_helper later for faster loading',
  'audio: running setup of 3 buses',
  'Run the controller setup to change your buttons',
  'input: run setup again to map your buttons, skipping',
  'input: run setup again to map your buttons',
  'input: Run setup to pick your controller.',
  'save: Place your save dump in the saves folder',
  'mods: bonus.iso is not a GameCube disc image, skipping',
  'mods: this disc is not the version this port is built for, ignoring it',
  'ROM loaded, shader cache is not the version this driver uses, making it again',
  'Cannot read shader_cache.bin',
  'Cannot read saves/slot1.bin',
  'Failed to open C:\\Games\\Harbor\\cache\\pipelines.bin',
]) {
  test(`not about the copy: ${line.slice(0, 50)}`, async () => {
    const html = await crashWindow([line]);
    for (const said of [NO_COPY, WRONG_DISC, WRONG_COPY, 'part of your copy of the game']) assert.ok(!html.includes(said), said);
  });
}

test('only the copy itself can be another version, not a shader cache on the same line', async () => {
  for (const line of [
    'ROM loaded but shader cache is not the version this driver uses',
    'ROM shader cache is not the version this driver uses',
    'ROM in slot 1 loaded but shader cache is not the version this driver uses',
  ]) assert.ok(!(await crashWindow([line])).includes(WRONG_COPY), line);
  for (const line of [
    'This disc is not the version this port is built for',
    'The game files in the data folder are not version 1.4.0',
    'Your copy of Harbor Squadron is not the version this port needs',
    '"D:\\Games\\harbor.iso" is not the version this port is built for',
  ]) assert.ok((await crashWindow([line])).includes(WRONG_COPY), line);
});

test('a save or a cache any number of folders down isn\'t part of the copy', async () => {
  for (const line of [
    'Cannot read saves/nested/slot1.bin',
    'Cannot read "D:\\Games\\Harbor\\saves\\Slot 1\\slot1.bin"',
    'Failed to open C:\\Games\\Harbor\\shader_cache\\gpu\\v2\\pipelines.bin',
  ]) assert.ok(!(await crashWindow([line])).includes('part of your copy of the game'), line);
  for (const line of [
    'Cannot read rom/disc1/harbor.iso',
    'Failed to open D:\\Save Games\\Harbor\\rom\\harbor.iso',
  ]) assert.ok((await crashWindow([line])).includes('It couldn\'t find harbor.iso, part of your copy of the game.'), line);
});

test('a missing file goes by the folder in front of its name', async () => {
  for (const line of [
    'saves/slot1.bin missing',
    '"saves/nested/slot1.bin" not found',
    'C:\\Recomp Library\\harbor\\saves\\My Slot\\slot1.bin is missing',
  ]) assert.ok(!(await crashWindow([line])).includes('part of your copy of the game'), line);
  for (const line of [
    'default.xex not found',
    'rom/default.xex missing',
    'C:\\Recomp Library\\harbor\\rom\\default.xex is missing',
    '/a/rom/default.xex missing, /a/saves/slot1.bin missing',
    '/src/cache/loader.cpp:42: rom/default.xex missing',
  ]) assert.ok((await crashWindow([line])).includes('It couldn\'t find default.xex, part of your copy of the game.'), line);
});

test('what\'s wrong with the copy it has comes before the line that asks for another', async () => {
  for (const [log, said] of [
    [['Invalid ROM.', 'Place your US ROM in the games folder.'], WRONG_COPY],
    [['The game files are not version 1.4.0 of Harbor.', 'Run setup again and pick your disc.'], WRONG_COPY],
    [['Wrong disc. Run setup again and pick your disc.'], WRONG_DISC],
    [['ERROR: This is not a GameCube disc image (.iso).', 'Put your ISO in the games folder.'], WRONG_DISC],
    [['The title update is missing. Run setup again and pick your disc and its update.'], 'It needs the game\'s title update'],
  ]) {
    const html = await crashWindow(log);
    assert.ok(html.includes(said), log[0]);
    assert.ok(!html.includes(NO_COPY), log[0]);
  }
});

test('the wrong program for the copy comes before the line that asks for the copy', async () => {
  const html = await crashWindow(['Use the build that matches your copy.', 'Run setup again and pick your disc.']);
  assert.ok(html.includes(OTHER_BUILD));
  assert.ok(!html.includes(NO_COPY));
  assert.ok(html.includes('class="btn main" data-x="pickexe"'));
});

test('it asks for the copy only when the copy is what goes in the folder', async () => {
  for (const line of [
    'Put your texture pack next to the ROM',
    'Put your music files next to the ISO',
    'Place your ROM hacks in the mods folder',
    'Please place your crash dump in the bug report',
    'Copy your log and the memory dump to the report',
    'Place your BIOS dump in the bios folder',
    'Could not copy your ISO to the data folder: the drive is full',
  ]) assert.ok(!(await crashWindow([line])).includes(NO_COPY), line);
  for (const line of [
    'Put your ISO in the folder you picked in Settings',
    'You will need to copy your ISO to the data folder',
    'Place your ROM in data/, or set rom_path in config.toml',
  ]) assert.ok((await crashWindow([line])).includes(NO_COPY), line);
});

test('a setup counts only when the line says it\'s for the copy, and asks for it', async () => {
  for (const line of [
    'To install DirectX, run Redist\\dxsetup.exe.',
    'Run setup to install the Vulkan runtime',
    'Run setup again to choose another language.',
    'Run setup to build the shader cache for this disc',
    'First-run setup (reading your disc image)',
    'Setup finished: 3 game files, no need to run setup again.',
    'Set the game up to use a controller',
  ]) assert.ok(!(await crashWindow([line])).includes(NO_COPY), line);
  for (const line of [
    'The game is not set up. Run setup again and pick your disc.',
    'Run HarborSetup.exe to unpack the game files.',
    'Open Harbor Hub (the installer) to set the game up again.',
  ]) assert.ok((await crashWindow([line])).includes(NO_COPY), line);
});

test('something on the disk or made for the disc isn\'t the copy itself', async () => {
  for (const line of [
    'The pipeline cache on disk is not the version this driver uses',
    'The file on disk is not the version it wrote',
    'The patch for this disc is not the version this port needs',
    'The copy of SDL2 on this PC is not the version this port needs',
  ]) assert.ok(!(await crashWindow([line])).includes(WRONG_COPY), line);
  for (const line of [
    'The game files on disk are not version 1.4.0',
    'Your copy of the ROM is not the version this port needs',
    'The game files in /home/sam/.config/harbor/data are not version 1.4.0',
  ]) assert.ok((await crashWindow([line])).includes(WRONG_COPY), line);
});

test('a file that isn\'t a disc image counts only when the disc was what it wanted', async () => {
  for (const line of [
    'mods: bonus.zip is not a disc image',
    'memory card slot 1: card.raw is not a disc image',
    'default.xex is not a disc image, loading it directly',
    'harbor is not a disc image, trying it as a folder',
  ]) assert.ok(!(await crashWindow([line])).includes(WRONG_DISC), line);
});

test('a file it couldn\'t open to read it as something is still named', async () => {
  for (const line of [
    'Cannot open game.iso for reading as a disc image',
    'Cannot open "D:\\Games - USA\\game.iso" while loading it as a disc image',
    'Failed loading as a disc image: rom/game.iso not found',
    'Cannot open game.iso for reading directly from the drive',
  ]) {
    const html = await crashWindow([line]);
    assert.ok(html.includes('It couldn\'t find game.iso, part of your copy of the game.'), line);
    assert.ok(html.includes(SET_UP), line);
  }
});

test('a file it goes on with as something else isn\'t why it stopped', async () => {
  for (const line of [
    'Cannot open game.iso, trying it as a folder',
    'Could not read rom/data.bin; now treating it as empty',
    'harbor.bin is not a disc image — loading directly',
    'harbor.bin is not a disc image, will try opening it as a folder',
    'harbor.bin is not a disc image so loading it directly',
    'harbor.bin is not a disc image, loading it directly in failsafe mode',
    'Loading harbor.bin failed, trying it as a folder (last error: 2)',
    'This disc is not the version this port is built for (loading it as is)',
    'Cannot open game.iso (loading as is)',
    'harbor.bin is not a disc image (loading as raw)',
    'Cannot open game.iso (trying as a folder)',
  ]) {
    const html = await crashWindow([line]);
    for (const said of [WRONG_DISC, WRONG_COPY, 'part of your copy of the game']) assert.ok(!html.includes(said), line);
  }
});

test('a file is still named when reading it as something is what failed after a dash', async () => {
  for (const line of [
    'Cannot open game.iso - loading as a disc image failed',
    'ERROR - Reading as disc image failed: game.iso not found',
    'Cannot open game.iso - failed loading as a disc image',
    'Cannot open game.iso, error reading as a disc image',
    'Cannot open game.iso, unexpected error reading as a disc image',
    'Cannot open game.iso (reading as a disc image)',
  ]) assert.ok((await crashWindow([line])).includes('It couldn\'t find game.iso, part of your copy of the game.'), line);
});

test('a game that goes on with the wrong disc and then stops has the wrong disc', async () => {
  for (const line of [
    'Wrong disc, continuing anyway',
    'This is not the right disc. Carrying on without it',
    'No game archives in D:\\Game, continuing without them',
  ]) assert.ok((await crashWindow([line])).includes(WRONG_DISC), line);
});

test('a wrong disc the game says it skips isn\'t why it stopped', async () => {
  for (const line of [
    'mods/extra.pak: wrong disc, skipping',
    'D:\\Roms\\other.iso: not the right disc, ignoring it',
  ]) assert.ok(!(await crashWindow([line])).includes(WRONG_DISC), line);
  assert.ok((await crashWindow(['other.iso: wrong disc, skipping', 'harbor.iso: wrong disc'])).includes(WRONG_DISC));
});

test('a folder named Ignored or Skipped doesn\'t hide the wrong disc in it', async () => {
  for (const line of [
    'D:\\Roms\\Ignored\\game.iso: wrong disc',
    'skipped/game.iso: not the right disc',
  ]) assert.ok((await crashWindow([line])).includes(WRONG_DISC), line);
});

test('a mod, a shader, a setting, a save by any name or a file it writes isn\'t part of the copy', async () => {
  for (const line of [
    'Failed to read mods/hd/pack.pak',
    'Could not read shaders/basic.bin',
    'Cannot read settings.bin',
    'Could not read autosave.bin',
    'Could not read SaveData/slot1.bin',
    'Could not open unpacked.bin for writing',
  ]) assert.ok(!(await crashWindow([line])).includes('part of your copy of the game'), line);
  assert.ok((await crashWindow(['Cannot read /home/sam/.config/harbor/rom/default.xex'])).includes('It couldn\'t find default.xex, part of your copy of the game.'));
});

test('a copy in a folder with a common name is still named', async () => {
  for (const [path, file] of [
    ['"D:\\PS1\\Driver\\disc1.bin"', 'disc1.bin'],
    ['C:\\Roms\\.hack_Infection.iso', '.hack_Infection.iso'],
    ['C:\\ROM Hacks\\base.z64', 'base.z64'],
    ['D:\\BIOS\\game.iso', 'game.iso'],
    ['C:\\Users\\Mod\\game.iso', 'game.iso'],
  ]) assert.ok((await crashWindow([`Failed to open ${path}`])).includes(`It couldn't find ${file}, part of your copy of the game.`), path);
});

test('a game that asked for its copy and then ran for minutes stopped for another reason', async () => {
  assert.ok(!(await crashWindow(['Put your disc image in the games folder', 'frame 9000'], 1, 300)).includes(NO_COPY));
});

test('a very long line doesn\'t hold up the window', async () => {
  const line = `disc ${'a.b'.repeat(6000)} put your ${'x '.repeat(6000)} run ${'e'.repeat(6000)}`;
  const start = process.cpuUsage();
  await crashWindow([line]);
  assert.ok(process.cpuUsage(start).user < 1.5e6);
});
