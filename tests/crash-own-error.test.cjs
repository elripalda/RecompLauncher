// The game's own last error in the crash window, when the window has nothing else to say about the
// crash: what the game printed as an error, or its very last line when that says what went wrong.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const GUESS = 'That usually means it couldn\'t find your game files';

// The crash window for one exit, with the game's log: its html, and the line it shows as the last error.
async function crashWindow(code, secs, log, os = 'windows') {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os, version: '1.0.0' },
    OS_NAME: { windows: 'Windows', linux: 'Linux', macos: 'macOS' },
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
  const m = /<p class="fatal-line"><b>[^<]*<\/b><code>([^]*?)<\/code><\/p>/.exec(html);
  return { html, error: m ? m[1] : '' };
}

// How games mark an error: the shapes in the logs of the crash reports. What they say here is
// nothing the window explains in words of its own.
for (const line of [
  '[ERROR] The runtime ended before its first frame',
  '2026-12-08 14:21:33.523 ERROR: Bad number in line 12.',
  '[2026-12-15 01:14:39.675] [error] [core] [t59493] Unknown opcode 1f at 82004a10',
  '[   0.273318] Core <Critical> core/core.cpp:Load:412: Failed to obtain loader',
  'ninja: error: loading \'build.ninja\': The system cannot find the file specified.',
  'STOP: this CPU lacks instruction sets the game\'s code uses: AVX',
  '11:43:20 [crash] Game stopped because of an error (exefs/main is missing or unreadable',
]) {
  test(`its error line is shown: ${line.slice(0, 48)}`, async () => {
    const { error } = await crashWindow(1, 0, ['starting', line, 'Press Enter to close this window.']);
    assert.equal(error, line);
  });
}

test('its very last line is shown when it says what went wrong', async () => {
  const { error } = await crashWindow(1, 1, ['build: release', 'Cannot open disc: Operation not permitted (os error 1)']);
  assert.equal(error, 'Cannot open disc: Operation not permitted (os error 1)');
});

test('with its own error shown, a stop at start isn\'t blamed on missing game files too', async () => {
  assert.ok(!(await crashWindow(2, 0, ['No dump filename provided.'])).html.includes(GUESS));
});

test('a stop at start with nothing said still says it usually means missing game files', async () => {
  const { html, error } = await crashWindow(2, 0, ['starting', 'vsync = true']);
  assert.ok(html.includes(GUESS));
  assert.equal(error, '');
});

for (const line of [
  '[prep] left out: 0 already there, 4296 without their shaders, 0 failed to build',
  'game copy: 0 of 745 files missing, 2 with another size',
  '[2026-12-07 16:53:40.538] [warning] [krnl] [NtCreateFile] FAILED: path=\'d:\\main.gfx\'',
  'shader cache not found, starting fresh',
  'Proton: Error: unable to use parent for game drive, path',
  '0024:err:winediag:nodrv_CreateWindow Application tried to create a window, but no driver could be loaded.',
  '[crash] The game crashed',
  '[ERROR] The game crashed',
  '10:32:01 ERROR game crashed',
  '[    3.92] Core <Critical> core/core.cpp:Run:41: The game crashed',
  'ERROR: game: the game has crashed',
  '[crash] Longshot stopped because of an error',
  '<Critical> Application has stopped unexpectedly.',
  '[warning] Error: Failed to load optional font',
  '[info] ERROR: 0 files missing',
  '[error] cannot open shader_cache.bin, starting fresh',
  '[ 113.267914] Render <Warning> textures.cpp:Load:293: Unable to find a replacement',
  '[    82.672] [WARN]  scene.cpp:2441 >> Failed to load a shader',
  '[   3.1568] [WARN ] cannot open the second gamepad',
  'game: warning: the intro movie was not found',
  '[  34.239433] Core <Info> core.cpp:Menu:12: panel missing',
  '[INFO ] optional texture pack not found',
  'copied in 0.050 ms, 751 bindings from the copy, 0.0 dropped, 0.0 refused (not imported)',
  'mirrors made: 4096 (live 10, peak 12, retired 28484, refused 0)',
  'pipelines: ready 218, compiled 12, failed 0; frames 600',
  'pipelines: 200 cached 579 built 0 failed 524 waiting',
  'worker 0: 0 failed',
  'shader build finished with 0 failed',
  '12 textures loaded 0 missing',
  'shaders cached 0 failed',
  'Shaders 0 failed',
  'ok 12,0 failed',
  'built 12 new 0 failed',
  '[error] the clock was not initialised. Using default',
  'game.toml not found, using defaults.',
  '[error] the menu font is missing, using the fallback font',
  '[error] the menu font is missing, falling back to Arial',
  '[error] the menu font is missing; fallback font active',
  '[error] texture hd.dds missing, loading fallback',
  '[error] Vulkan init failed, trying fallback',
  '[error] No Vulkan device, switching to fallback renderer',
  '[error] shader missing; fallback shader loaded',
  '[error] font missing, using its fallback',
  '[error] audio.wav not found (fallback)',
  '[error] using fallback for missing texture hd.dds',
  '[error] hd.dds not found, using fallback texture missing.png',
  '[error] failed to load the fallback font, using fallback to Arial',
  '[error] fallback failed, falling back to D3D11',
]) {
  test(`not taken for its last error: ${line.slice(0, 48)}`, async () => {
    assert.equal((await crashWindow(1, 90, ['starting', line], 'linux')).error, '');
  });
}

// A number that isn't a count of none, "info:" in a sentence, a reason before "game crashed", and a
// fallback that failed itself.
for (const line of [
  '[error] audio runtime 3.0 is missing',
  '[error] worker #0 failed to start',
  '[error] worker 0 failed to start',
  '10:32:01 ERROR worker 0 failed to start',
  '[error] GPU 0 not found',
  '[error] device 0 failed',
  '[error] slot 0 missing',
  '[error] thread-0 failed to start',
  '[error] process 0 failed to start',
  'Cannot start the renderer. More info: see the readme',
  '[ERROR] Audio device disconnected; game crashed',
  '[ERROR] Audio device lost: the game crashed',
  '[crash] Audio device lost, the game crashed',
  '[error] Failed to load fallback texture',
  '[error] fallback renderer failed to start',
  '[error] fallback.png is missing',
  '[error] no fallback font found',
  '[error] fallback format missing',
]) {
  test(`still taken for its last error: ${line.slice(0, 48)}`, async () => {
    assert.equal((await crashWindow(1, 90, ['starting', line])).error, line);
  });
}

for (const next of ['10:32:01 using fallback font', 'loading fallback']) {
  test(`an error it used a fallback after isn't its last one: ${next}`, async () => {
    assert.equal((await crashWindow(1, 90, ['starting', '[error] the menu font is missing', next])).error, '');
  });
}

for (const line of ['Cannot open the shader cache', '[error] cannot open the shader cache']) {
  test(`an error the game carried on after isn't its last one: ${line}`, async () => {
    const { html, error } = await crashWindow(2, 0, ['starting', line, 'starting fresh']);
    assert.equal(error, '');
    assert.ok(html.includes(GUESS), 'the guess stays');
  });
}

test('a last line that only says it crashed doesn\'t hide the line that says why', async () => {
  const line = 'Cannot open disc: Operation not permitted (os error 1)';
  assert.equal((await crashWindow(1, 1, [line, '10:32:01 game: the game crashed'])).error, line);
});

test('a stop at start that says it crashed and no more still says what it usually means', async () => {
  assert.ok((await crashWindow(2, 0, ['starting', '[ERROR] The game crashed'])).html.includes(GUESS));
});

test('an error line that says why it crashed is shown', async () => {
  const line = '[ERROR] The game crashed: the audio device is gone';
  assert.equal((await crashWindow(1, 90, ['starting', line])).error, line);
});

test('with a FATAL line shown, a stop at start isn\'t blamed on missing game files too', async () => {
  const { html, error } = await crashWindow(70, 0, ['FATAL: gpu: unsupported logic op 1', ...Array.from({ length: 9 }, (_, i) => `register r${i} = 0`)]);
  assert.equal(error, 'FATAL: gpu: unsupported logic op 1');
  assert.ok(!html.includes(GUESS));
});

test('an error long before the end isn\'t its last one', async () => {
  const log = ['[error] no gamepad', ...Array.from({ length: 12 }, (_, i) => `frame ${i} drawn`)];
  assert.equal((await crashWindow(1, 90, log)).error, '');
});

test('a crash the window explains doesn\'t get another error line', async () => {
  const { html, error } = await crashWindow(1, 90, ['VK_ERROR_DEVICE_LOST', '[error] no upload buffer']);
  assert.ok(html.includes('Your graphics driver stopped responding'));
  assert.equal(error, '');
});

test('a runtime\'s FATAL line still comes first', async () => {
  const { error } = await crashWindow(70, 90, ['FATAL: gpu: unsupported logic op 1', '[error] audio stream closed']);
  assert.equal(error, 'FATAL: gpu: unsupported logic op 1');
});
