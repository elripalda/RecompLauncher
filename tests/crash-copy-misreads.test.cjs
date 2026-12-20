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
