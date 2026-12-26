// Android: its installer asks about one game at a time. The next one says it's waiting, and an
// install can be cancelled while Android's question is open or was lost (ask_turn.rs has the turns).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const rs = read('src-tauri/src/android.rs');
const kt = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');

test("Android's installer is only asked in turn", () => {
  assert.equal(rs.split('call_async("install",').length, 2);
  const fn = rs.match(/async fn ask_to_install\([^]*?\n}\n/)[0];
  assert.match(fn, /call_async\("install", json!\(\{ "path": path \}\)\)/);
  assert.match(fn, /crate::ask_turn::ask\(&TURN, cancel, waiting, ask, call_off\)/);
  assert.match(rs, /let r = ask_to_install\(id, &path, &cancel, &report\)\.await;/);
});

test('a waiting install says so', () => {
  assert.match(rs, /step: Some\("turn"\), \.\.Progress::new\(id, "installing", 0, 0\)/);
  const app = read('ui/app.js');
  const turn = app.indexOf("if (j.phase === 'installing' && j.step === 'turn')");
  assert.ok(turn > 0 && turn < app.indexOf("if (j.phase === 'installing') return"));
});

test("cancelling calls Android's question off, and ends it when Android says nothing", () => {
  assert.match(rs, /call_async::<Value>\("cancelInstall", json!\(\{\}\)\)/);
  const fn = kt.match(/fun cancelInstall\([^]*?\n {2}\}\n/)[0];
  assert.match(fn, /installer\.abandonSession\(a\.session\)/);
  // Never while Android still has the install.
  assert.match(fn, /if \(installer\.getSessionInfo\(a\.session\) == null\) a\.end\(\)/);
  assert.match(kt, /fun calledOff\(\) = finish \{ invoke\.reject\("CANCELLED"\) \}/);
});

test("an install that ends late leaves the next one's cancel alone", () => {
  assert.match(kt, /if \(asking\?\.session == id\) asking = null/);
});

test('what an earlier launcher left with Android is let go of before a new install', () => {
  const at = kt.indexOf('dropLeftovers()\n');
  assert.ok(at > 0 && at < kt.indexOf('installFile(invoke, File(args.path))'));
});
