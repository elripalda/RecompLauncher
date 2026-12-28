// Bring Your Own Recomps on Android: recomps the store lists that were installed some other way join
// the Library (as before), and any other app on the phone can be added as a game. Before, it only
// did the first, and with nothing new to find it looked like it did nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');

const phone = read('ui/phone.js');
const rs = read('src-tauri/src/android.rs');
const lib = read('src-tauri/src/lib.rs');
const library = read('src-tauri/src/library.rs');
const kt = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');

test('Android lists the apps on the home screen and draws an added one\'s cover from its icon', () => {
  assert.match(kt, /@Command\n  fun apps\(invoke: Invoke\)/);
  assert.match(kt, /Intent\(Intent\.ACTION_MAIN\)\.addCategory\(Intent\.CATEGORY_LAUNCHER\)/);
  assert.match(kt, /if \(pkg == activity\.packageName \|\| !seen\.add\(pkg\)\) continue/);
  assert.match(kt, /@Command\n  fun appArt\(invoke: Invoke\)/);
  assert.match(kt, /out\.put\("cover", png\(cover\(icon\)\)\)/);
});

test('an added app is in the Library as android:<package> and opens by its package', () => {
  assert.match(library, /pub const ANDROID_OWN: &str = "android:";/);
  assert.match(rs, /fn package_of\(st: &App, id: &str\) -> Res<String> \{\n    if let Some\(pkg\) = id\.strip_prefix\(OWN\) \{/);
  assert.match(rs, /cover_file: cover,\n            icon_file: icon,/);
  assert.match(lib, /android_apps, android_add_app,/);
});

// That it leaves the Library once uninstalled is run in library.rs (forget_uninstalled).
test('its package is asked about too, and Remove From Library leaves the app on the phone', () => {
  assert.match(rs, /pkgs\.extend\(own\.iter\(\)\.cloned\(\)\);/);
  assert.match(rs, /if !id\.starts_with\(OWN\) \{\n        let pkg = package_of\(st, id\)\?;\n        call::<Value>\("uninstall"/);
  assert.match(phone, /ownApp\(a\.id\) \? t\('Remove From Library'\) : t\('Uninstall'\)/);
});

test('the sheet lists the phone\'s other apps, not the store\'s games, each with Add', () => {
  const find = phone.match(/async function findRecomps\(\) \{[^]*?\n  \}\n/)[0];
  assert.match(find, /await androidSync\(\);/);
  assert.match(find, /invoke\('android_apps'\)/);
  assert.match(find, /!listed\.has\(x\.pkg\)/);
  assert.match(phone, /case 'byo-add': return byoAdd\(b\);/);
  assert.match(phone, /invoke\('android_add_app', \{ pkg \}\)/);
  // No reviews on the website for a game that isn't on it.
  assert.match(phone, /const reviewable = \(a\) => [^\n]*!ownApp\(a\.id\)/);
});
