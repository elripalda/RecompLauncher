// Cloud saves on Android: games that keep their saves in the phone's shared storage, once the player
// allows All files access. Checks the pieces the phone needs and that the PC keeps working as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const manifest = read('src-tauri/gen/android/app/src/main/AndroidManifest.xml');
const plugin = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');
const android = read('src-tauri/src/android.rs');
const lib = read('src-tauri/src/lib.rs');
const cloud = read('src-tauri/src/cloud.rs');
const app = read('ui/app.js');
const account = read('ui/account.js');
const phone = read('ui/phone.js');

test('the app asks for All files access, and storage access on older Android', () => {
  assert.match(manifest, /android\.permission\.MANAGE_EXTERNAL_STORAGE/);
  assert.match(manifest, /READ_EXTERNAL_STORAGE" android:maxSdkVersion="32"/);
  assert.match(manifest, /WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29"/);
  assert.match(plugin, /fun filesAccess\(invoke: Invoke\)/);
  assert.match(plugin, /fun askFilesAccess\(invoke: Invoke\)/);
  assert.match(plugin, /ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION/);
});

test('the commands are registered, and do nothing on a PC', () => {
  for (const c of ['android_files_access', 'android_ask_files_access', 'android_back']) assert.match(lib, new RegExp(`generate_handler!\\[[^\\]]*\\b${c}\\b`), c);
  const back = lib.match(/async fn android_back[^]*?\n}\n/)[0];
  assert.match(back, /#\[cfg\(target_os = "android"\)\]\s*\{[^}]*finish_open_sessions/);
});

test('Play on Android starts a session for a game with save places, finished when the launcher is back', () => {
  const open = android.match(/pub fn open\([^]*?\n}\n/)[0];
  assert.match(open, /spots_of\(st, id, &g\)/);
  assert.match(open, /set_after_play\(&st\.dir, id, true\)/);
  assert.match(app, /invoke\('android_back'\)/);
});

test('a phone uses only its Android save places, and keeps its cloud copies apart', () => {
  // spots_of reads the catalog and hands it to spots_in, which the Saves page calls with one copy.
  assert.match(cloud, /pub fn spots_of\(st: &App, id: &str, g: &Installed\) -> Vec<Spot> \{\s*spots_in\(st, &crate::cached_catalog\(st\), id, g\)/);
  const spots = cloud.match(/fn spots_in\([^]*?\n}\n/)[0];
  assert.match(spots, /if cfg!\(target_os = "android"\) \{[^}]*catalog_saves\(entry, true\)/);
  for (const a of ['save-put', 'save-get']) assert.match(cloud, new RegExp(`"${a}"\\), \\("game", &cloud_id\\(`), a);
  assert.match(cloud, /\("a", "saves"\), \("game", &cloud_id\(&app\.state::<App>\(\), id\)\)/);
  assert.match(cloud, /"save-delete", json!\(\{"game": cloud_id\(&app\.state::<App>\(\), &id\)/);
});

test('a game whose phone and PC builds share saves uses one cloud name on both', () => {
  const id = cloud.match(/fn cloud_id\(st: &App, id: &str\) -> String \{[^]*?\n}\n/)[0];
  assert.match(id, /shared = android && catalog::app\(&crate::cached_catalog\(st\), id\)\.is_some_and\(\|e\| shares_saves\(e, has_door\)\)/);
  assert.match(id, /cloud_id_for\(id, android && !shared\)/);
  const shares = cloud.match(/fn shares_saves\(entry: &Value, has_door: bool\) -> bool \{[^]*?\n}\n/)[0];
  assert.match(shares, /if !catalog_saves\(entry, true\)\.is_empty\(\) \{\r?\n        return says\(android_side\(entry\)\);/);
  assert.match(shares, /has_door && /);
});

test("a developer's recomplauncher.json can name the Android save places, and the listing's own win", () => {
  const side = cloud.match(/fn android_side\(entry: &Value\) -> &Value \{[^]*?\n}\n/)[0];
  assert.match(side, /if has\(entry\) \{\r?\n        return entry;/);
  assert.match(side, /entry\.get\("launcher"\)/);
  assert.match(cloud, /string_list\(android_side\(entry\), "android_saves"\)/);
  const saves = read('src-tauri/src/saves.rs');
  assert.match(saves, /\} else if made_elsewhere\(&man\.spots, cfg!\(target_os = "android"\)\) \{[^]*?return Err\(/);
});

test('without All files access the game still plays, with a word on why', () => {
  assert.match(cloud, /return Ok\(json!\(\{"action": "no-access"\}\)\)/);
  assert.match(account, /r\.action === 'no-access'/);
});

test('the phone has a Saves tab with restore and a way to allow access', () => {
  assert.match(phone, /saves: N_\('Saves'\)/);
  assert.match(phone, /TABS_FIRST = \[[^\]]*'saves'/);
  assert.match(phone, /saves: viewSaves/);
  for (const c of ['android_files_access', 'android_ask_files_access', 'saves_backup', 'saves_info']) assert.match(phone, new RegExp(`invoke\\('${c}'`), c);
  // Restore goes through account.js restoreSave, which says a failed restore in a window.
  assert.match(phone, /await restoreSave\(id, /);
});

test("a tap in the phone layout doesn't also run the desktop's action of the same name", () => {
  const click = app.match(/document\.addEventListener\('click', \(e\) => \{[^]*?\n\}\);/)[0];
  assert.match(click.split('\n').slice(0, 5).join('\n'), /closest\('#phone'\)\) return;/);
});
