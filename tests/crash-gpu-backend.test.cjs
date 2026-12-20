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

// #1623: a runtime that found no Vulkan device says so without a version number.
test('no Vulkan device, without a version, means the graphics card or its driver can\'t run it', () => {
  assert.ok(gpu().test('FATAL: no Vulkan device'));
});

test('no Vulkan 1.3 device still means the graphics card or its driver can\'t run it', () => {
  assert.ok(gpu().test('FATAL: no Vulkan 1.3 device found'));
});
