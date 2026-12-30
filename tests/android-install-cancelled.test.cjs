// Android: a game's download is kept from before Android is asked to install it. Saying no at
// "Install this app?" says how to finish, starting it again goes straight back to that question, and an
// install Android finished while the launcher was closed is noticed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const android = read('src-tauri/src/android.rs');
const kt = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');

test("the download is kept before Android's installer is in front", () => {
  const keep = android.indexOf('kept_apk::keep(&cache, &Kept {');
  const ask = android.indexOf('call_async("install", json!({ "path": path }))');
  assert.ok(keep > 0 && ask > keep);
  // Only once it's checked to be the right app.
  assert.ok(keep > android.indexOf('catalog::apk_mismatch(&read, want_pkg, want_sig)'));
});

test('a cancelled install keeps its download and says how to finish', () => {
  const on = android.match(/if let Err\(Error::Cancelled\) = r \{[^]*?\n {4}\}/)[0];
  assert.doesNotMatch(on, /drop\(|remove_file/);
  // An install of the game later on isn't the one that was cancelled.
  assert.match(on, /kept_apk::called_off\(&cache, id\);/);
  assert.match(on, /return Err\(Error::Msg\(INSTALL_CANCELLED\.into\(\)\)\);/);
  assert.match(android, /Start it again to finish: the download is kept\./);
});

test('starting it again uses the kept download, and a finished install lets go of it', () => {
  assert.match(android, /let got = match kept_apk::find\(&cache, id, &asset, &tag\) \{/);
  // Its file whatever Android said, and its note once the Library is saved.
  assert.match(android, /remove_file\(&got\.file\);\r?\n\s*if r\.is_err\(\) \{\r?\n\s*kept_apk::drop\(&cache, id\);/);
  assert.match(android, /if st\.try_save\(\)\.is_ok\(\) \{\r?\n\s*kept_apk::drop\(&cache, id\);/);
});

test('an install finished while the launcher was closed is noticed when the Library follows the device', () => {
  const sync = android.match(/pub fn sync\(st: &App\)[^]*?\n}\n/)[0];
  assert.match(sync, /drop\(l\);\r?\n\s*let done = finish_waiting\(st\);/);
  // Its download goes only once the Library is saved.
  assert.match(sync, /if changed && st\.try_save\(\)\.is_ok\(\) \{\r?\n\s*let_go\(st, &done\);/);
  assert.match(kt, /one\.put\("updated", info\.lastUpdateTime\)/);
});

test("a copy that couldn't be handed to Android is given back", () => {
  const body = kt.slice(kt.indexOf('private fun installFile('), kt.indexOf('// Opens an installed game.'));
  assert.match(body, /session\.commit\(pending\.intentSender\)\s*mine = 0/);
  assert.match(body, /if \(mine != 0\) try \{ installer\.abandonSession\(mine\) \}/);
});
