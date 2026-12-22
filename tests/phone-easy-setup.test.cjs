// Easy Setup on Android: the player's own copies, found on the phone and offered in Android's file
// picker; a game's page shows its copy or what it needs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const js = read('ui/phone.js');
const css = read('ui/phone.css');
const lib = read('src-tauri/src/lib.rs');
const android = read('src-tauri/src/android.rs');
const copies = read('src-tauri/src/phone_copies.rs');
const plugin = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');
const provider = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/CopiesProvider.kt');
const manifest = read('src-tauri/gen/android/app/src/main/AndroidManifest.xml');

// copyBox and what it needs, out of phone.js.
function box(state) {
  const start = js.indexOf('  const copiesOf = ');
  const end = js.indexOf('  const copiesLine = ');
  const src = js.slice(start, end);
  const esc = (s) => String(s);
  const f = new Function('CP', 'esc', 't', 'tf', 'ic', 'IOS', `${src}\nreturn copyBox;`);
  return f(state, esc, (s) => s, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), (k) => `[${k}]`, false);
}

test('a game with a copy found shows it, ready for its file picker', () => {
  const copyBox = box({ files: [{ path: '/s/Download/mm.z64', name: 'mm.z64', folder: 'Download', games: ['mm'] }], access: true, looked: true, busy: false });
  const h = copyBox({ id: 'mm', name: 'MM', game: "Majora's Mask" });
  assert.match(h, /Your Copy Is Ready/);
  assert.match(h, /mm\.z64 · Download/);
  assert.match(h, /choose RecompLauncher/);
});

test('a game that needs a copy says so, with Look Again or Allow Access', () => {
  const need = { id: 'soh', name: 'SoH', game: 'Ocarina of Time', support: { easy_setup: 'dev' } };
  let h = box({ files: [], access: true, looked: true, busy: false })(need);
  assert.match(h, /needs your own copy of Ocarina of Time/);
  assert.match(h, /data-act="copy-look"/);
  h = box({ files: [], access: true, looked: true, busy: true })(need);
  assert.match(h, /Looking…/);
  assert.match(h, / disabled/);
  h = box({ files: [], access: false, looked: false, busy: false })(need);
  assert.match(h, /Allow access to your files/);
  assert.match(h, /data-act="files"/);
});

test('nothing for a game that needs nothing, a PC game or one coming soon', () => {
  const st = { files: [{ path: '/x', name: 'x', folder: '', games: ['pc1', 'soon1'] }], access: true, looked: true, busy: false };
  assert.equal(box(st)({ id: 'banjo', name: 'Banjo' }), '');
  assert.equal(box(st)({ id: 'pc1', name: 'PC', pc_only: true }), '');
  assert.equal(box(st)({ id: 'soon1', name: 'Soon', soon: true, support: { easy_setup: 'dev' } }), '');
});

test('the page repaints the box, and Settings links the copies page', () => {
  assert.ok(js.includes('<div class="ph-copybox" data-copy="${id}">${copyBox(a)}</div>'));
  assert.ok(js.includes("for (const box of root.querySelectorAll('[data-copy]')) { const a = appOf(box.dataset.copy); if (a) paint(box, copyBox(a)); }"));
  assert.ok(js.includes("if (s.t === 'copies') return copiesHTML();"));
  assert.ok(js.includes("data-sub=\"copies\""));
  assert.ok(js.includes("case 'copy-look': CP.asked = true; return cpLoad(true);"));
  assert.match(css, /\.ph-copybox:empty\{display:none\}/);
});

test('the core looks through shared storage and hands the list to Android', () => {
  assert.match(lib, /async fn android_copies\(st: State<'_, App>, look: bool\) -> Res<Value>/);
  assert.match(lib, /\n\s+android_copies,\n/);
  assert.match(lib, /pub mod phone_copies;/);
  assert.match(android, /pub async fn copies\(st: &App, look: bool\) -> Res<Value>/);
  assert.match(android, /call_async::<Value>\("offerCopies", offer\)/);
  assert.match(copies, /!n\.starts_with\('\.'\) && !n\.eq_ignore_ascii_case\("android"\)/);
});

test('Android offers only those files, read-only, to its own picker', () => {
  assert.match(plugin, /fun offerCopies\(invoke: Invoke\)/);
  assert.match(provider, /class CopiesProvider : DocumentsProvider\(\)/);
  assert.match(provider, /ParcelFileDescriptor\.MODE_READ_ONLY/);
  assert.match(provider, /throw SecurityException/);
  assert.match(provider, /if \(list\(\)\.isEmpty\(\)\) return cur/);
  assert.match(manifest, /android:name="\.CopiesProvider"[\s\S]*?android:permission="android\.permission\.MANAGE_DOCUMENTS"[\s\S]*?android\.content\.action\.DOCUMENTS_PROVIDER/);
});

test('an iPhone asks for the copy where it can take it: with the game, once it is inside the launcher', () => {
  const start = js.indexOf('  const copiesOf = ');
  const src = js.slice(start, js.indexOf('  const copiesLine = '));
  const need = { id: 'soh', name: 'SoH', game: 'Ocarina of Time', support: { easy_setup: 'dev' } };
  const say = (at) => new Function('CP', 'esc', 't', 'tf', 'ic', 'IOS', 'inside', 'hands', 'isBusy', 'S', 'DEVICE', `${src}\nreturn copyBox;`)({ files: [] }, String, (s) => s, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), () => '', true, () => at === 'inside', () => at === 'store', () => false, { library: at === 'here' ? { soh: {} } : {} }, 'iPhone')(need);
  assert.match(say('inside'), /Add it here[^]*data-act="ios-files" data-id="soh"/);
  assert.match(say('not yet'), /you add it once the game is here/);
  assert.match(say('store'), /the game asks for it itself/);
  assert.doesNotMatch(say('store') + say('not yet') + say('here'), /ios-files/);
});
