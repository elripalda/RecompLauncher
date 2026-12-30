// On Android, once the download is checked, Android's installer takes the game: its question, then
// writing the app, which can take a while for a big game. The download says "Installing…" for that
// part, not "Checking the download".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('Android reports the installing step before handing the game to its installer', () => {
  const rs = read('src-tauri/src/android.rs');
  const step = rs.indexOf('report(Progress::new(id, "installing", 0, 0));');
  const ask = rs.indexOf('call_async("install", json!({ "path": path }))');
  assert.ok(step > 0 && ask > step);
  assert.ok(step > rs.indexOf('report(Progress::new(id, "verify", 0, 0));'));
});

test('the installing step reads "Installing…"', () => {
  const app = read('ui/app.js');
  assert.match(app, /if \(j\.phase === 'installing'\) return \[t\('Installing…'\), ''\];/);
  // Regional files (en-GB, fr-CA) fall back to their base language.
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'ui/i18n')).filter((f) => !['en-GB.json', 'fr-CA.json'].includes(f))) assert.ok('Installing…' in JSON.parse(read('ui/i18n/' + f)), f);
});

test('Big Picture draws again when the installing step starts', () => {
  assert.match(read('ui/tv.js'), /'verify', 'installing', 'backup', 'paused'\]\.includes\(p\.phase\)/);
});
