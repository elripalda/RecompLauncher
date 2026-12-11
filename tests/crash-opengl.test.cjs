const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The crash window's "your graphics driver couldn't start OpenGL" check, as app.js has it.
function openGlFailed() {
  const line = app.split('\n').find((l) => l.includes('const gl = '));
  assert.ok(line);
  const literal = line.match(/const gl = (\/.*\/[a-z]*)\.test\(said\)/)[1];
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
