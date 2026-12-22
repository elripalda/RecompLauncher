const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The crash window's "your graphics card or its driver can't run it" check, as app.js has it.
function gpu() {
  const line = app.split('\n').find((l) => l.includes('const gpu = '));
  assert.ok(line);
  const literal = line.match(/const gpu = (\/.*\/[a-z]*)\.test\(said\)/)[1];
  return new Function(`return ${literal};`)();
}

test('SDL3 finding no graphics backend means the graphics card or its driver can\'t run it', () => {
  // SDL_CreateGPUDevice's own error, for every game drawing through SDL_GPU.
  assert.ok(gpu().test('could not create a GPU device: No supported SDL_GPU backend found!'));
});

test('a missing audio backend is not a graphics problem', () => {
  assert.ok(!gpu().test('No supported audio backend found'));
});

const vm = require('node:vm');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const NO_CARD = 'Your graphics card or its driver can\'t run it';
const DRIVER_RESET = 'Your graphics driver stopped responding';

// The crash window on Windows for a game that stopped with code 70, with its log: its html.
async function crashWindow(log) {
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
  const code = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code}`, c);
  await c.crashModal({ id: 'g', code: 70, secs: 1, started: 0 });
  return html;
}

const NO_CARD_LINES = [
  'FATAL: no Vulkan device', // #1623
  'FATAL: no Vulkan 1.3 device found',
  'No Vulkan devices found',
  'no suitable GPU',
  'Failed to find a suitable GPU!',
  'no Vulkan-capable device',
  'no compatible Vulkan device',
];
for (const line of NO_CARD_LINES) {
  test(`"${line}" means the graphics card or its driver can't run it`, async () => {
    assert.ok((await crashWindow([line])).includes(NO_CARD));
  });
}

const OTHER_LINES = [
  'no Vulkan device extension VK_EXT_mesh_shader, using the fallback',
  'no Vulkan device memory type for it',
  'no Vulkan device lost so far',
  'no Vulkan device layers',
  'no Vulkan device selected yet',
  'No Vulkan device, falling back to OpenGL',
  'No Vulkan device\nFalling back to OpenGL',
  'renderer: no Vulkan device; using D3D12',
  'GPU 1: no Vulkan device, skipped',
];
for (const line of OTHER_LINES) {
  test(`${JSON.stringify(line)} isn't a graphics card that can't run it`, async () => {
    assert.ok(!(await crashWindow([line])).includes(NO_CARD));
  });
}

test('a driver reset after a fallback to D3D12 keeps its own text', async () => {
  const html = await crashWindow(['No Vulkan device, falling back to D3D12', 'DXGI_ERROR_DEVICE_REMOVED']);
  assert.ok(html.includes(DRIVER_RESET));
  assert.ok(!html.includes(NO_CARD));
});

for (const line of ['No suitable GPU found using Vulkan', 'No Vulkan 1.3 device', 'No Vulkan device\nUsing Vulkan 1.3 headers', 'No Vulkan device, falling back to D3D12\nFATAL: no suitable GPU']) {
  test(`${JSON.stringify(line)} means the graphics card or its driver can't run it`, async () => {
    assert.ok((await crashWindow(line.split('\n'))).includes(NO_CARD));
  });
}

for (const line of ['No Vulkan device\nUsing D3D12', 'No Vulkan device\n[host] using D3D12', 'No Vulkan 1.3 device, falling back to D3D12', 'No Vulkan 1.3 device\nUsing D3D12']) {
  test(`a driver reset after ${JSON.stringify(line)} keeps its own text`, async () => {
    const html = await crashWindow([...line.split('\n'), 'DXGI_ERROR_DEVICE_REMOVED']);
    assert.ok(html.includes(DRIVER_RESET));
    assert.ok(!html.includes(NO_CARD));
  });
}

// The window reads the log before it opens, so a long padded line may not hold it up.
// Measured as processor time, in microseconds: a busy machine stretches the clock.
for (const line of [`no Vulkan device${' '.repeat(8000)}x`, 'no Vulkan '.repeat(800), ','.repeat(8000)]) {
  test(`a long line starting "${line.slice(0, 16).trim()}" (${line.length}) doesn't hold up the window`, async () => {
    const start = process.cpuUsage();
    await crashWindow([line, line]);
    assert.ok(process.cpuUsage(start).user < 1.5e6);
  });
}
