// Save doors: Android games that keep saves in their own private folders let the launcher reach
// them through docs/android/RecompSaveDoor.java. Checks that both sides agree on how they talk.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const door = read('docs/android/RecompSaveDoor.java');
const doors = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/SaveDoors.kt');
const plugin = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');
const gradle = read('src-tauri/gen/android/app/build.gradle.kts');
const android = read('src-tauri/src/android.rs');
const cloud = read('src-tauri/src/cloud.rs');
const saves = read('src-tauri/src/saves.rs');
const guide = read('docs/DEVELOPERS.md');

test('the door opens for the launcher by its package name and certificate, with no prompt', () => {
  assert.match(door, /private static final String LAUNCHER = "com\.recomplauncher\.app";/);
  assert.match(door, /LAUNCHER_CERT = "[0-9a-f]{64}";/);
  assert.match(gradle, /applicationId = "com\.recomplauncher\.app"/);
  assert.match(door, /if \(LAUNCHER\.equals\(pkg\)\) \{\s*return signedWith\(c, pkg, LAUNCHER_CERT\);/);
  for (const m of ['call', 'openFile', 'query', 'insert', 'update']) {
    const body = door.match(new RegExp(`public [^\\n]* ${m}\\([^)]*\\)[^{]*\\{([^]*?)\\n    \\}`))[1];
    assert.match(body, /mustBeAllowed\(\);/, m);
  }
});

test('another launcher gets in only once the player allowed it, still signed with the same key', () => {
  const allowed = door.match(/static boolean allowed\(Context c, String pkg\) \{([^]*?)\n    \}/)[1];
  assert.match(allowed, /Answers\.read\(c\)\.getProperty\("ok:" \+ pkg\);\s*return answered != null && signedWith\(c, pkg, answered\);/);
  // Who is asking comes from Android (getCallingActivity), never from the intent.
  const ask = door.match(/public static final class Allow extends Activity \{([^]*?)\n    \}\r?\n/)[1];
  assert.match(ask, /ComponentName from = getCallingActivity\(\);/);
  assert.doesNotMatch(ask, /getIntent\(\)/);
  // A yes counts only once it is saved.
  assert.match(ask, /done\(Answers\.yes\(Allow\.this, pkg, cert\)\);/);
  // A copy of RecompLauncher signed with another key is never asked about.
  assert.match(ask, /if \(LAUNCHER\.equals\(pkg\)\) \{\s*done\(false\);/);
  assert.match(ask, /setFilterTouchesWhenObscured\(true\)/);
  assert.match(guide, /android:name="com\.recomplauncher\.savedoor\.RecompSaveDoor\$Allow"/);
  assert.match(guide, /<action android:name="com\.recomplauncher\.savedoor\.ALLOW" \/>/);
  assert.match(door, /ACTION_ALLOW = "com\.recomplauncher\.savedoor\.ALLOW";/);
});

test('the player\'s answers can never be read or written through the door', () => {
  assert.match(door, /new File\(c\.getNoBackupFilesDir\(\), ANSWERS\)/);
  const fileOf = door.match(/private File fileOf\(List<String> parts\) \{([^]*?)\n    \}/)[1];
  assert.match(fileOf, /return offLimits\(here\) \? null : f;/);
  assert.match(door, /name\.endsWith\(PART\) \|\| isLink\(f\) \|\| offLimitsFile\(f\)/);
});

test('anyone may ask whether it is allowed, but only an allowed launcher learns the save folders', () => {
  const info = door.match(/if \("info"\.equals\(method\)\) \{([^]*?)\n        \}/)[1];
  assert.match(info, /if \(ok\) \{\s*out\.putInt\("places", places\(\)\.size\(\)\);/);
  // The launcher reads places from info; an unofficial build that isn't allowed finds no door.
  assert.match(doors, /val n = ask\(c, pkg, "info"\)\.getInt\("places", 0\)/);
  assert.match(doors, /if \(n in 1\.\.MOST_PLACES\) out\[pkg\] = n/);
});

test('both sides use the same address and commands', () => {
  assert.match(doors, /private const val SUFFIX = "\.recompsaves"/);
  assert.match(guide, /android:authorities="\$\{applicationId\}\.recompsaves"/);
  assert.match(door, /"info"\.equals\(method\)/);
  assert.match(doors, /"info"/);
  for (const m of ['list', 'move', 'delete']) {
    assert.match(door, new RegExp(`case "${m}":`), m);
    assert.match(doors, new RegExp(`"${m}"`), m);
  }
  assert.match(door, /PLACES = "recomplauncher\.saves"/);
  assert.match(guide, /android:name="recomplauncher\.saves"/);
});

test('the door only writes temporary files, which the launcher then moves into place', () => {
  assert.match(door, /if \(!f\.getName\(\)\.endsWith\(PART\)\) \{\s*throw new FileNotFoundException/);
  assert.match(doors, /openOutputStream\(uri\(pkg, tmp\), "wt"\)/);
  assert.match(doors, /ask\(c, pkg, "move", tmp, moved\)/);
});

test('the launcher asks which games have a door, and copies through it', () => {
  for (const c of ['doors', 'doorPull', 'doorPush']) assert.match(plugin, new RegExp(`fun ${c}\\(invoke: Invoke\\)`), c);
  const sync = android.match(/pub fn sync\(st: &App\) -> bool \{[^]*?\n}\n/)[0];
  assert.match(sync, /find_doors\(&by_pkg, &own, &on_device\);/);
  assert.match(android, /call::<Value>\("doors", json!\(\{ "pkgs": pkgs \}\)\)/);
});

test('a door is read fresh before the saves are looked at, and an unreachable one is an error', () => {
  const reach = cloud.match(/async fn reach\(spots: &\[Spot\], g: &Installed\) -> Res<\(\)> \{[^]*?\n}\n/)[0];
  assert.match(reach, /crate::door::pull\(&g, &spots\)/);
  assert.doesNotMatch(cloud, /^\s*can_reach\(&spots\)\?;/m);
});

test('a restore counts only once the game has the files', () => {
  const restore = saves.match(/pub fn restore\([^]*?\n}\n/)[0];
  const push = restore.indexOf('crate::door::push(g, &same)?;');
  assert.ok(push > 0);
  assert.ok(push < restore.indexOf('st.last_hash = man.hash.clone();'));
});

test('named Android save folders win over a door', () => {
  const spots = cloud.match(/pub fn spots_of\([^]*?\n}\n/)[0];
  assert.match(spots, /if !named\.is_empty\(\) \{\s*return saves::spots\(&\[\], &named, g\);\s*\}\s*return saves::spots\(&crate::door::templates\(id\), &\[\], g\);/);
});

test('Allow is hard to press by accident or by a trick', () => {
  const guard = door.match(/private void guard\(AlertDialog d\) \{([^]*?)\n        \}/)[1];
  assert.match(guard, /no\.requestFocus\(\);/);
  assert.match(guard, /yes\.setEnabled\(false\);/);
  assert.match(guard, /yes\.setEnabled\(true\);\s*\}\s*\}, ALLOW_WAIT\);/);
  assert.match(guard, /return covered\(ev\);/);
  assert.match(door, /FLAG_WINDOW_IS_OBSCURED/);
  assert.match(door, /FLAG_WINDOW_IS_PARTIALLY_OBSCURED/);
});

test('the window shows the launcher\'s package and a cleaned-up name', () => {
  assert.match(door, /"%1\$s \(%2\$s\) wants to read, replace and delete your %3\$s saves/);
  assert.match(door, /String launcher = labelOf\(pkg\);/);
  assert.match(door, /TextUtils\.makeSafeForPresentation\(/);
  assert.match(door, /b\.setIcon\(pm\.getApplicationIcon\(pkg\)\);/);
});

test('a turned-down launcher cannot clear the wait or open the window in a loop', () => {
  const call = door.match(/if \("forget"\.equals\(method\)\) \{([^]*?)\n        \}/)[1];
  assert.match(call, /dropAccess\(getContext\(\), pkg\);/);
  assert.doesNotMatch(call, /[^.]forget\(/);
  const drop = door.match(/static void dropAccess\(Context c, String pkg\) \{([^]*?)\n    \}/)[1];
  assert.match(drop, /p\.remove\("ok:" \+ pkg\);/);
  assert.doesNotMatch(drop, /"no:"|"asked:"/);
  // The showing is kept before the window opens, so Back counts too.
  const create = door.match(/protected void onCreate\(Bundle state\) \{([^]*?)\n        \}/)[1];
  assert.ok(create.indexOf('Answers.askedLately(this, pkg)') < create.indexOf('Answers.asked(this, pkg)'));
  assert.ok(create.indexOf('Answers.asked(this, pkg)') < create.indexOf('ask(pkg, cert);'));
});

test('the app\'s own settings, databases and code are never reached, even under {data}', () => {
  for (const d of ['shared_prefs', 'databases', 'code_cache', 'cache', 'no_backup', 'app_webview', 'lib']) {
    assert.match(door, new RegExp(`NOT_SAVES = \\{[^}]*"${d}"`), d);
  }
  const off = door.match(/private boolean offLimits\(String canonical\) \{([^]*?)\n    \}/)[1];
  assert.match(off, /for \(String name : NOT_SAVES\)/);
});

test('a trusted launcher\'s certificate may be written with colons, as keytool prints it', () => {
  assert.match(door, /String cert = kv\[1\]\.trim\(\)\.replace\(":", ""\)\.toLowerCase\(\);/);
  assert.match(guide, /64 hex characters/);
});
