const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The crash window's "your graphics driver stopped responding" check, as app.js has it.
function gpuReset() {
  const line = app.split('\n').find((l) => l.includes('const gpuReset = '));
  assert.ok(line);
  const literal = line.match(/(\/[^\n]*\/[a-z]*)\.test\(saidNoHelp\)/)[1];
  return new Function(`return ${literal};`)();
}

// The whole check, for a game that closed with `code` and left `said` in its log (no help text).
function gpuResetFor(said, code) {
  const line = app.split('\n').find((l) => l.includes('const gpuReset = '));
  const check = line.trim().replace(/^const gpuReset = /, '').replace(/;$/, '');
  return new Function('gpu', 'saidNoHelp', 'p', `return ${check};`)(false, said, { code });
}

test('Vulkan\'s own error name for a lost device is a driver reset', () => {
  assert.ok(gpuReset().test('VK_ERROR_DEVICE_LOST'));
});

test('the C++ Vulkan wrapper\'s name for a lost device is a driver reset', () => {
  assert.ok(gpuReset().test('Device lost during submit: vk::Queue::submit: ErrorDeviceLost'));
});

test('a Vulkan log line saying the device was lost is a driver reset', () => {
  assert.ok(gpuReset().test('[host] vk: device lost: heap 0 usage 512 MB'));
});

// -4 is VK_ERROR_DEVICE_LOST's number: some runtimes print only that after the call that failed (#1524, #144).
test('a Vulkan call that failed with -4 is a driver reset', () => {
  assert.ok(gpuReset().test('FATAL: vk: vkQueueSubmit2 of value 97443 failed (-4)'));
});

test('a Vulkan call that failed with -4 after a colon is a driver reset', () => {
  assert.ok(gpuReset().test('deferred vkQueueSubmit failed: -4, tick=49'));
});

test('a Vulkan call that failed with another number is not a driver reset', () => {
  assert.ok(!gpuReset().test('vkQueueSubmit failed: -2'));
});

// The -4 must belong to the Vulkan call's own failure, not a later one on the same line.
test('a Vulkan call that failed with another number before another call\'s -4 is not a driver reset', () => {
  assert.ok(!gpuReset().test('vkQueueSubmit failed: -2 (out of device memory); read failed: -4'));
});

test('a call that isn\'t Vulkan\'s failing with -4 is not a driver reset', () => {
  assert.ok(!gpuReset().test('read failed: -4'));
});

test('a lost audio device is not a driver reset', () => {
  assert.ok(!gpuReset().test('audio: device lost, reopening'));
});

test('a log line saying the graphics device was lost is a driver reset', () => {
  assert.ok(gpuReset().test('FATAL ERROR: Graphics device lost (probably due to an internal error)'));
});

// The games that close with it caused the removal themselves, so a driver update isn't the fix.
test('a game that closed with DXGI\'s device removed code and nothing in its log is not a driver reset', () => {
  assert.ok(!gpuResetFor('', -2005270523));
});

test('a game that closed with another code and nothing in its log is not a driver reset', () => {
  assert.ok(!gpuResetFor('', 1));
});

// DXGI's device removed and hung codes (0x887A0005, 0x887A0006) printed as a decimal HRESULT,
// unsigned or signed: the same driver reset as the hex form, when the log names it as an HRESULT.
test('DXGI\'s device hung code as an unsigned decimal HRESULT is a driver reset', () => {
  assert.ok(gpuReset().test('fatal device status HRESULT=2289696774'));
});

test('DXGI\'s device removed code as an unsigned decimal hr is a driver reset', () => {
  assert.ok(gpuReset().test('Present failed, hr=2289696773'));
});

test('DXGI\'s device removed code as a signed decimal hr is a driver reset', () => {
  assert.ok(gpuReset().test('CreateCommittedResource: hr = -2005270523'));
});

// Only as an HRESULT: a log's own counter or time can reach the same number.
test('the same number that isn\'t an HRESULT is not a driver reset', () => {
  assert.ok(!gpuReset().test('2289696774 settings-saved 0 201'));
});

// The Vulkan spec's own description of VK_ERROR_DEVICE_LOST, as programs built on it print it (#268).
test('the Vulkan spec\'s words for a lost device are a driver reset', () => {
  assert.ok(gpuReset().test('ERROR app: wait for flight: the logical or physical device has been lost'));
});

// #399: the runtime says the GPU hung and stops.
test('a GPU hang is a driver reset', () => {
  assert.ok(gpuReset().test('nvn/vk: GPU hang (vkQueueSubmit): stopping'));
});

test('a GPU hang detection setting is not a driver reset', () => {
  assert.ok(!gpuReset().test('settings: GPU hang detection: on'));
});

test('a GPU hang the runtime detected is a driver reset', () => {
  assert.ok(gpuReset().test('GPU hang detected, stopping'));
});

test('a GPU hang naming the queue is a driver reset', () => {
  assert.ok(gpuReset().test('GPU hang: queue 0'));
});

test('a setting that turns on GPU hang detection is not a driver reset', () => {
  assert.ok(!gpuReset().test('detect GPU hang = true'));
});

test('a GPU hang timeout setting is not a driver reset', () => {
  assert.ok(!gpuReset().test('GPU hang timeout: 5000 ms'));
});

test('a GPU hang recovery setting is not a driver reset', () => {
  assert.ok(!gpuReset().test('GPU hang recovery: enabled'));
});

test('a GPU hang watchdog starting is not a driver reset', () => {
  assert.ok(!gpuReset().test('GPU hang watchdog armed'));
});
