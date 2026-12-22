const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const WRONG_COPY = 'Your copy of the game isn\'t the version this recomp is made for.';
const couldntFind = (file) => `It couldn't find ${file}, part of your copy of the game.`;

// The crash window on Windows for one exit, with the game's log: its html.
async function crashWindow(code, secs, log) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0' },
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
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  return html;
}

// #1095: the game's own note about a patch it looked for in the file it read fine.
test('a name later on a line about something else isn\'t a missing file', async () => {
  const html = await crashWindow(-1073741819, 8, ['Engine frame rate: 60 FPS (the frame rate patch was not found in this eboot.bin)']);
  assert.ok(!html.includes(couldntFind('eboot.bin')));
});

test('a disc image it couldn\'t open, named after the words, is a missing file', async () => {
  const html = await crashWindow(1, 1, ['cannot open the disc image disc/game.iso (use --iso <file>)']);
  assert.ok(html.includes(couldntFind('game.iso')));
});

test('a file named right after "cannot open" is a missing file', async () => {
  const html = await crashWindow(1, 1, ['cannot open main.dol 00000000']);
  assert.ok(html.includes(couldntFind('main.dol')));
});

test('a file named right before "is missing" is a missing file', async () => {
  const html = await crashWindow(1, 1, ['eboot.bin is missing from the game folder:']);
  assert.ok(html.includes(couldntFind('eboot.bin')));
});

test('a file named with its path in quotes is a missing file', async () => {
  const html = await crashWindow(1, 1, ['failed to open \'C:\\Games\\x\\default.xex\'']);
  assert.ok(html.includes(couldntFind('default.xex')));
});

// #1112: a shader module the runtime checked, then used the original of.
test('a shader module that failed validation isn\'t a wrong copy', async () => {
  const html = await crashWindow(-1073741819, 10, ['the rewritten module failed validation, the original is used']);
  assert.ok(!html.includes(WRONG_COPY));
});

test('a copy that failed validation is a wrong copy', async () => {
  const html = await crashWindow(1, 2, ['ROM validation failed: expected CRC 1A2B3C4D']);
  assert.ok(html.includes(WRONG_COPY));
});

const FOUND_MISSING = [
  ['eboot.bin not found', 'eboot.bin'],
  ['eboot.bin was not found', 'eboot.bin'],
  ['eboot.bin is missing from the game folder:', 'eboot.bin'], // #520
  ['\'game.iso\': cannot be opened', 'game.iso'],
  ['cannot open the disc image disc/game.iso (use --iso <file>)', 'game.iso'], // #446
  ['FATAL: cannot open main.dol 00000000', 'main.dol'], // #1182, #1333
  ['failed to open "D:\\My Games\\The Game\\game.iso"', 'game.iso'],
  ['No such file or directory: game.iso', 'game.iso'],
];
for (const [line, file] of FOUND_MISSING) {
  test(`"${line}" is a missing file`, async () => {
    const html = await crashWindow(1, 1, [line]);
    assert.ok(html.includes(couldntFind(file)));
  });
}

const NOT_MISSING = [
  'eboot.bin sha256 99c7fe77; the 60 FPS patch was not found',
  'game copy F:\\Games\\g: default.xbe another version (1069056 bytes), 0 of 745 files missing, 2 with another size', // #650's format
  'the 60 FPS patch was not found\neboot.bin loaded',
];
for (const line of NOT_MISSING) {
  test(`${JSON.stringify(line)} names no missing file`, async () => {
    const html = await crashWindow(1, 1, [line]);
    assert.ok(!html.includes('part of your copy of the game.'));
  });
}

const WRONG = [
  'Module validation failed: default.xex',
  'validation failed for the disc image',
  'validation failed: C:\\My Games\\The Game\\default.xex',
  'default.xex failed validation',
  'Your game files failed validation',
  '[    5.594] Game: default.xbe in S:\\assets\\Game (USA).iso, sha1 dddcbcba664a0f0b47a361a5d18f660f02d42a3f, another release', // #1390
];
for (const line of WRONG) {
  test(`"${line}" is a wrong copy`, async () => {
    const html = await crashWindow(1, 1, [line]);
    assert.ok(html.includes(WRONG_COPY));
  });
}

const NOT_WRONG = [
  'save file validation failed',
  'config.toml failed validation',
  'texture pack validation failed',
  'texture pack validation failed, using the game files',
  'mod manifest failed validation',
  'ROM loaded, save file failed validation',
];
for (const line of NOT_WRONG) {
  test(`"${line}" isn't about the copy`, async () => {
    const html = await crashWindow(1, 1, [line]);
    assert.ok(!html.includes(WRONG_COPY));
  });
}

for (const line of ['game.z64 failed validation', 'main.dol failed validation', 'ROM header validation failed', 'disc image failed validation', 'validation failed: \'game.z64\'']) {
  test(`"${line}" is a wrong copy`, async () => {
    assert.ok((await crashWindow(1, 1, [line])).includes(WRONG_COPY));
  });
}

for (const line of ['image shader validation failed', 'save.bin failed validation', 'shader_cache.bin failed validation', 'textures.pak failed validation', 'validation failed: C:\\g\\save.bin']) {
  test(`"${line}" isn't about the copy`, async () => {
    assert.ok(!(await crashWindow(1, 1, [line])).includes(WRONG_COPY));
  });
}

for (const line of ['failed to open "My Games/game.iso"', 'failed to open file "My Games/The Game/game.iso"', 'cannot open "The game.iso"', 'cannot open C:\\game.iso']) {
  test(`${line} is a missing file`, async () => {
    assert.ok((await crashWindow(1, 1, [line])).includes(couldntFind('game.iso')));
  });
}

test('words before a name without quotes aren\'t its path', async () => {
  assert.ok(!(await crashWindow(1, 1, ['failed to open a socket for game.iso'])).includes('part of your copy of the game.'));
});

// The window reads the log before it opens, so a long padded line may not hold it up.
// Measured as processor time, in microseconds: a busy machine stretches the clock.
const PAD = ' '.repeat(8000);
const PADDED = [
  `cannot open ${PAD}unrelated`,
  `cannot open the${PAD}disc${PAD}image${PAD}unrelated`,
  `cannot open ${':'.repeat(8000)}unrelated`,
  `cannot open ${'/'.repeat(8000)}unrelated`,
  `game.iso${PAD}unrelated`,
  `game.iso file${PAD}is${PAD}unrelated`,
  `ROM${PAD}file${PAD}unrelated`,
  `validation failed: ${PAD}unrelated`,
  'validation failed: '.repeat(1000),
  'cannot open '.repeat(1000),
  'a'.repeat(60000),
];
for (const line of PADDED) {
  test(`a long line starting "${line.slice(0, 24).trim()}" (${line.length}) doesn't hold up the window`, async () => {
    const start = process.cpuUsage();
    await crashWindow(1, 1, [line]);
    assert.ok(process.cpuUsage(start).user < 1.5e6);
  });
}
