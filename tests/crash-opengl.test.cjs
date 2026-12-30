const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');

// The crash window's "your graphics driver couldn't start OpenGL" check, as app.js has it.
function openGlFailed() {
  const line = app.split('\n').find((l) => l.includes('const NO_GL = '));
  assert.ok(line);
  const literal = line.match(/const NO_GL = (\/.*\/[a-z]*);/)[1];
  return new Function(`return ${literal};`)();
}

test('X refusing the OpenGL context a game asked for is an OpenGL failure', () => {
  assert.ok(openGlFailed().test('X Error of failed request:  GLXBadFBConfig'));
});

test('a context that could not be made is still an OpenGL failure', () => {
  assert.ok(openGlFailed().test('Failed to create OpenGL context'));
});

test('another X error is not an OpenGL failure', () => {
  assert.ok(!openGlFailed().test('X Error of failed request:  BadWindow (invalid Window parameter)'));
});

// The crash window for one exit on Linux, with the game's log, as crash-gpu-reset-window.test.cjs
// runs it: what it says. setup is what game_setup gives for the game.
const vm = require('node:vm');
const { setupReads } = require('./steps-context.cjs');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const OPENGL = 'couldn\'t start OpenGL';
const NO_FILES = 'couldn\'t find your game files';
const NO_WRITE = 'can\'t write to its own folder';

async function crashWindow(code, secs, log, setup = null) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'linux', version: '1.0.0' },
    OS_NAME: { linux: 'Linux' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : cmd === 'game_setup' ? setup : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => null, isServer: () => false, toast() {}, fail() {},
    window: {}, refreshGame() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}\n${setupReads()}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  return html;
}

// #1067: X refused the OpenGL context right at start.
const badFbConfig = [
  'X Error of failed request:  GLXBadFBConfig',
  '  Major opcode of failed request:  150 (GLX)',
  '  Minor opcode of failed request:  34 ()',
];

test('the crash window reads GLXBadFBConfig as OpenGL, not missing game files', async () => {
  const html = await crashWindow(1, 0, badFbConfig);
  assert.ok(html.includes(OPENGL));
  assert.ok(!html.includes(NO_FILES));
});

test('GLXBadFBConfig in a game that can draw another way offers its Game settings', async () => {
  const setup = { settings: [{ label: 'Renderer', choices: [{ value: 'gl' }, { value: 'vk' }] }] };
  const html = await crashWindow(1, 0, badFbConfig, setup);
  assert.ok(html.includes(OPENGL));
  assert.ok(html.includes('data-x="gset"'));
});

test('a graphics device it could not open is OpenGL, not a folder it could not write to', async () => {
  const html = await crashWindow(1, 0, [
    'libGL error: failed to open drm device: Permission denied',
    'libGL error: failed to load driver: iris',
    'X Error of failed request:  GLXBadFBConfig',
  ]);
  assert.ok(html.includes(OPENGL));
  assert.ok(!html.includes(NO_WRITE));
});

test('another X error in the crash window is not OpenGL', async () => {
  const html = await crashWindow(1, 0, ['X Error of failed request:  BadWindow (invalid Window parameter)']);
  assert.ok(!html.includes(OPENGL));
});

// #1710: SDL couldn't make its window for OpenGL, and the game crashed on the way out.
test('a GL context that could not be initialised is OpenGL, not missing game files', async () => {
  const html = await crashWindow(139, 1, ['[Renderer] Failed to initialise SDL window!', '[Renderer] Failed to Initialise GL Context!']);
  assert.ok(html.includes(OPENGL));
  assert.ok(!html.includes(NO_FILES));
});

for (const log of [
  ['Failed to Initialise GL Context! Falling back to Vulkan'],
  ['Could not create an OpenGL context', 'Now using the software renderer'],
]) {
  test(`a game that drew another way after all didn't stop for OpenGL: ${log[0].slice(0, 40)}`, async () => {
    assert.ok(!(await crashWindow(1, 90, [...log, 'std::bad_alloc'])).includes(OPENGL));
  });
}
