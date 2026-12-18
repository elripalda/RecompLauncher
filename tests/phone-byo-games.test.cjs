// Bring Your Own Recomps lists the phone's games first (the apps that tell Android they're games),
// and the other apps only when the player asks, since some games don't say so.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js'), kt = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');

test('Android says which apps are games', () => {
  assert.match(kt, /ai\.category == ApplicationInfo\.CATEGORY_GAME\) \|\| \(ai\.flags and ApplicationInfo\.FLAG_IS_GAME\) != 0/);
  assert.match(kt, /one\.put\("game", game\)/);
});

test('games come first, the rest behind Show Other Apps', () => {
  const f = phone.slice(phone.indexOf('function byoHTML()'), phone.indexOf('async function byoAdd('));
  assert.match(f, /const games = \(P\.byo \|\| \[\]\)\.filter\(\(x\) => x\.game\), rest = \(P\.byo \|\| \[\]\)\.filter\(\(x\) => !x\.game\);/);
  assert.match(f, /P\.byoAll \|\| !games\.length/);
  assert.match(f, /data-act="byo-all"/);
  assert.match(f, /tf\('Show Other Apps \(\{n\}\)', \{ n: rest\.length \}\)/);
  assert.match(phone, /case 'byo-all': P\.byoAll = true;/);
  assert.match(phone, /P\.byoFound = \[\];\s*P\.byoAll = false;/);
});

test('its words are translated', () => {
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'ui/i18n')).filter((f) => !['en-GB.json', 'fr-CA.json'].includes(f))) {
    const d = JSON.parse(read('ui/i18n/' + f));
    for (const k of ['Other Apps', 'Show Other Apps ({n})']) assert.ok(d[k], `${f}: ${k}`);
  }
});
