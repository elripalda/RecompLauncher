// Recomp Achievements on Android: a game is another app, so its channel is a port on the phone
// with a key for that one start, passed in the intent that opens it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const ach = read('src-tauri/src/ach.rs');
const android = read('src-tauri/src/android.rs');
const plugin = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');

test('a phone game gets a port on this device only and a random key', () => {
  assert.match(ach, /#\[cfg\(target_os = "android"\)\]\r?\ntype Listener = tokio::net::TcpListener;/);
  assert.match(ach, /TcpListener::bind\(\("127\.0\.0\.1", 0\)\)/);
  assert.match(ach, /format!\("tcp:\{port\}:\{key\}"\)/);
  assert.match(ach, /File::open\("\/dev\/urandom"\)\?\.read_exact\(&mut b\)/);
});

test('a connection without the key is closed before anything it sends is read', () => {
  const talk = ach.match(/async fn talk<C>[^]*?\n}\n/)[0];
  const key = talk.indexOf('same_key(&buf, &key)');
  assert.ok(key > 0 && key < talk.indexOf('l.connected = true'));
  assert.ok(key < talk.indexOf('handle(app, game, &v)'));
});

test('a phone session ends when its game disconnects, or if it never connects', () => {
  assert.match(ach, /live\(\|m\| m\.get\(&game\)\.filter\(\|l\| l\.ever && !l\.connected\)[^\n]*\{\r?\n\s*end\(&app, &game, &channel\);/);
  assert.match(ach, /l\.session == sid && !l\.ever[^]*?abort\(&a, &game\)/);
});

test('opening a game passes its channel, and a running game keeps the one it has', () => {
  assert.match(android, /let session = crate::ach::channel_of\(&ach_id, id\)\.or_else\(\|\| ach_start\(app, st, id, &ach_id\)\);/);
  assert.match(android, /call::<Value>\("open", json!\(\{ "pkg": pkg, "session": session \}\)\)/);
  assert.match(plugin, /args\.session\?\.let \{ i\.putExtra\("RL_SESSION", it\) \}/);
  assert.match(plugin, /i\.putExtra\("RECOMPLAUNCHER", "1"\)/);
});

test('the log never shows the key', () => {
  assert.match(ach, /session \{session\} on \{\}\{\}", shown_channel\(&name\)/);
});
