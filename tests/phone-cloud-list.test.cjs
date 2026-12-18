// The phone's Saves tab lists what's in the account's cloud saves, from every device: this phone's
// games and a PC's, which are only shown (labelled PC, put back on the PC). The core asks the
// website for the account's list only on Android.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js');
const lib = read('src-tauri/src/lib.rs');
const cloud = read('src-tauri/src/cloud.rs');

const body = phone.match(/^ {2}function cloudGames\(r\) \{[\s\S]*?^ {2}\}$/m)[0];
const cloudGames = new Function(`${body} return cloudGames;`)();

test('one row per game, its PC and phone copies apart, newest first', () => {
  const v = (made, size) => ({ v: 'x' + made, made, size, device: 'd' });
  const list = cloudGames({ games: [
    { game: 'sm64', name: 'SM64', versions: [v(100, 10), v(90, 10)] },
    { game: 'sm64.android', name: 'SM64 (Android)', versions: [v(300, 5)] },
    { game: 'oot', name: 'OoT', versions: [v(200, 1)] },
    { game: 'empty', name: 'Empty', versions: [] },
  ] });
  assert.deepEqual(list.map((e) => e.id), ['sm64', 'oot']);
  assert.equal(list[0].name, 'SM64');
  assert.equal(list[0].pc.length, 2);
  assert.equal(list[0].phone.length, 1);
  assert.equal(list[0].newest, 300);
  assert.equal(list[0].size, 25);
});

test('a game only a phone saved keeps its name without "(Android)"', () => {
  const [e] = cloudGames({ games: [{ game: 'g.android', name: 'Game (Android)', versions: [{ v: 'a', made: 1, size: 1 }] }] });
  assert.equal(e.name, 'Game');
  assert.equal(e.pc.length, 0);
});

test('nothing or a bad answer is an empty list', () => {
  assert.deepEqual(cloudGames(null), []);
  assert.deepEqual(cloudGames({ error: true }), []);
});

test("a PC's copies are only shown; a phone's go back with Restore when the game is here", () => {
  const sheet = phone.match(/^ {2}function cloudSheet\(id\) \{[\s\S]*?^ {2}\}$/m)[0];
  assert.match(sheet, /e\.pc\.map\(\(c\) => view\(c, 'pc'\)\)/);
  assert.match(sheet, /here \? take\(c\) : view\(c, 'phone'\)/);
  assert.doesNotMatch(sheet.match(/const view = [^\n]*/)[0], /data-act/);
});

test('the core asks for the list only on Android', () => {
  const fn = lib.match(/async fn android_cloud_saves\(app: AppHandle\) -> Res<Value> \{[\s\S]*?\n\}/)[0];
  assert.match(fn, /#\[cfg\(target_os = "android"\)\]\s*return cloud::account_saves\(&app\)\.await;/);
  assert.match(fn, /#\[cfg\(not\(target_os = "android"\)\)\][\s\S]*Ok\(json!\(\{ "games": \[\] \}\)\)/);
  assert.match(lib, /android_copies,\s*android_cloud_saves,/);
  assert.match(cloud, /pub async fn account_saves\(app: &AppHandle\) -> Res<Value> \{\s*let v = get\(app, &\[\("a", "saves"\)\]\)\.await\?;/);
});

test("a PC game the phone doesn't list shows the cover the website gives", () => {
  const [e] = cloudGames({ games: [{ game: 'pcgame', name: 'PC Game', cover: 'https://x/c.jpg', versions: [{ v: 'a', made: 1, size: 1 }] }] });
  assert.equal(e.cover, 'https://x/c.jpg');
  assert.equal(cloudGames({ games: [{ game: 'g', name: 'G', versions: [{ v: 'a', made: 1, size: 1 }] }] })[0].cover, '');
  assert.match(phone, /const cloudArt = \(e\) => \{ const a = appOf\(e\.id\) \|\| \(e\.cover \? \{ id: e\.id, name: cloudName\(e\), cover: e\.cover \} : null\);/);
  assert.equal((phone.match(/\$\{cloudArt\(e\)\}/g) || []).length, 2);
});
