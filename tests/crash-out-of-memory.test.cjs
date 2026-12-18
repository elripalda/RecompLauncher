const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The crash window's "your PC ran out of memory" log check, as app.js has it.
function outOfMemory() {
  const line = app.split('\n').find((l) => l.includes('const oom = '));
  assert.ok(line);
  const literal = line.match(/\|\| (\/.*\/[a-z]*)\.test\(said\)/)[1];
  return new Function(`return ${literal};`)();
}

test('a runtime\'s memory status line after another fatal error is not running out of memory', () => {
  assert.ok(!outOfMemory().test('[host] fatal: memory commit: this process 944 MB, the system 2000 of 16000 MB'));
});

test('a failed allocation is running out of memory', () => {
  assert.ok(outOfMemory().test('terminate called after throwing an instance of \'std::bad_alloc\''));
});

test('the system\'s commit limit reached is running out of memory', () => {
  assert.ok(outOfMemory().test('The paging file is too small: commit limit reached'));
});
