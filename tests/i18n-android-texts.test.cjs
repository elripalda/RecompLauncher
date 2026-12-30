// The Android plugins answer in English, and the window translates it like the core's messages. So
// the translation check (tools/launcher-i18n.py) has to find those texts too.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PY = process.platform === 'win32' ? 'python' : 'python3';
const TOOL = path.join(__dirname, '../tools/launcher-i18n.py');
const FIND = `import json, runpy, sys
out = set()
runpy.run_path(sys.argv[1])['kotlin'](sys.stdin.read(), out)
print(json.dumps(sorted(out)))`;

test('what a plugin answers is found, without the words Android adds', (t) => {
  const kt = `invoke.reject("The app isn't there.")
    invoke.reject(e.message ?: "Android said nothing.")
    PackageInstaller.STATUS_FAILURE_STORAGE -> "The phone is full."
    else -> "Android said no.\\n$msg".trim()
    Logger.info("Only in the log.")`;
  const r = spawnSync(PY, ['-c', FIND, TOOL], { encoding: 'utf8', input: kt });
  if (r.error) return t.skip(`${PY} not found`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ['Android said no.', 'Android said nothing.', "The app isn't there.", 'The phone is full.']);
});
