const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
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
    byId: () => null, isServer: () => false, bootNote: () => '', toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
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
