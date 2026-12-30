const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
// The button that says this exit is how the game always closes (and hides that code from then on).
const MINE = 'data-x="mine"';

// The crash window on Windows for one exit, with the game's log: its html.
async function crashWindow(code, secs, log) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0' },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => null, isServer: () => false, toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  return html;
}

test('a plain code after a long run with nothing in the log can be how the game closes', async () => {
  const html = await crashWindow(1, 40, ['audio: device lost, reopening']);
  assert.ok(html.includes(MINE));
});

test('a runtime that stopped itself with a FATAL line isn\'t offered as closed by the player', async () => {
  const html = await crashWindow(70, 1218, ['FATAL: vk: vkQueueSubmit2 of a part of value 53161 failed (-4)']);
  assert.ok(!html.includes(MINE));
});

test('a crash the log names as an access violation isn\'t offered as closed by the player', async () => {
  const html = await crashWindow(3, 107, ['[crash] The game crashed (exception c0000005 accessing 0)']);
  assert.ok(!html.includes(MINE));
});

test('a graphics device lost in the log isn\'t offered as closed by the player', async () => {
  const html = await crashWindow(1, 300, ['FATAL ERROR: Graphics device lost (probably due to an internal error)']);
  assert.ok(!html.includes(MINE));
});

test('running out of video memory isn\'t offered as closed by the player', async () => {
  const html = await crashWindow(1, 300, ['vk: allocation failed: VK_ERROR_OUT_OF_DEVICE_MEMORY']);
  assert.ok(!html.includes(MINE));
});

// #1222: it asked for the disc in a window of its own for minutes and never got the right one.
test('a stop the window explains isn\'t offered as closed by the player', async () => {
  const html = await crashWindow(1, 156, ['ERROR: This is not a GameCube disc image (.iso).']);
  assert.ok(html.includes('The disc image it was given isn\'t this game\'s'));
  assert.ok(!html.includes(MINE));
});

const CRASHES = [
  ['#437', '12:40:01 [crash] The game stopped at one of its own checks (svcBreak(reason=0, info=722c6ae77c, size=4) at 700817018c'],
  ['#497', '[hos BaseProcExecutor1] CRASH: beside it, thread 12'],
  ['#1116', '[2026-12-06 08:54:08.911] [critical] [core] [t17108] [FATAL] Call to invalid or unregistered function at guest address 0x80000000'],
  ['#1130', '[recomp FATAL] call to 00040000: no function starts there (lr=801C0B34)'],
  ['#592', '[crash] ReTri stopped because of an error'],
  ['a fatal error', 'FATAL ERROR: Can\'t open texsheet \'mtl/global.tsh\''],
  ['a failed assertion', 'assertion failed: x > 0'],
  ['Vulkan\'s loader', '[vulkan loader] error: Invalid physicalDevice'],
];
for (const [what, line] of CRASHES) {
  test(`${what} isn't offered as closed by the player`, async () => {
    assert.ok(!(await crashWindow(3, 141, [line])).includes(MINE));
  });
}

for (const line of ['non-fatal: could not read the controller', 'NON-FATAL: no controller', 'a non-fatal error was skipped', 'memory  32690 MB of RAM; commit limit 37554 MB (RAM and page file)', '[crash] handler installed']) {
  test(`"${line}" is no crash, so it can be how the game closes`, async () => {
    assert.ok((await crashWindow(1, 40, [line])).includes(MINE));
  });
}
