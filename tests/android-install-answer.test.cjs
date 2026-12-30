// Android's answer to an install (asked, done, refused) never closes the launcher: it's handled in
// a safety net, on the app's own context so a rebuilt screen doesn't lose it, and let go of once.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const kt = fs.readFileSync(path.join(__dirname, '..', 'src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt'), 'utf8');
const body = kt.slice(kt.indexOf('private fun installFile('), kt.indexOf('session.commit(pending.intentSender)'));

test('the answer is handled in a safety net', () => {
  const on = body.slice(body.indexOf('override fun onReceive('));
  assert.ok(on.indexOf('try {') < on.indexOf('when (val status'));
  assert.match(on, /catch \(e: Exception\) \{\s*finish \{ invoke\.reject\("Android couldn't install it\.\\n\$\{e\.message\}"\) \}/);
});

test("it's heard on the app's own context and let go of once", () => {
  assert.match(body, /val app = activity\.applicationContext/);
  assert.match(body, /app\.registerReceiver\(receiver, filter, Context\.RECEIVER_NOT_EXPORTED\)/);
  assert.doesNotMatch(body, /activity\.(un)?registerReceiver/);
  assert.match(body, /if \(over\) return\s*over = true\s*try \{ app\.unregisterReceiver\(this\) \} catch \(e: IllegalArgumentException\)/);
  assert.match(body, /PackageInstaller\.STATUS_SUCCESS -> finish \{ invoke\.resolve\(\) \}/);
});

test("Android's question opens even if the screen was rebuilt", () => {
  assert.match(body, /\(if \(activity\.isDestroyed\) app else activity\)\.startActivity\(confirm\)/);
});
