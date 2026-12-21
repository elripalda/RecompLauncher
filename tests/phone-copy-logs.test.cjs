// Settings > Copy Logs on the phone: the launcher's own record of what it did lately goes on the
// clipboard, with the version and the phone, for the player to paste to the developer.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js'), lib = read('src-tauri/src/lib.rs');

test('Help and Privacy has Copy Logs', () => {
  const help = phone.slice(phone.indexOf("help: () => panel('help'"), phone.indexOf("about: () => panel('about'"));
  assert.match(help, /link\('notes', t\('Copy Logs'\), t\('What the launcher did lately, to paste for the developer when something goes wrong'\), 'data-act="copy-logs"'\)/);
});

test('it copies the record with the version and the phone', () => {
  const c = phone.slice(phone.indexOf("case 'copy-logs':"), phone.indexOf("case 'lang':"));
  assert.match(c, /await invoke\('android_log'\)/);
  assert.match(c, /if \(!log\) return toast\(t\('Nothing logged yet\.'\)\);/);
  assert.match(c, /navigator\.clipboard\.writeText\(head \+ log\)/);
  assert.match(c, /RecompLauncher \$\{S\.version \|\| ''\} · \$\{engine\(\)\}/);
});

test('the record is only read on a phone, Android or iPhone', () => {
  const f = lib.slice(lib.indexOf('fn android_log()'), lib.indexOf('fn android_log()') + 300);
  assert.match(f, /#\[cfg\(any\(target_os = "android", target_os = "ios"\)\)\]\s*return Ok\(trail::tail\(120_000\)\.unwrap_or_default\(\)\);/);
  assert.match(f, /#\[cfg\(not\(any\(target_os = "android", target_os = "ios"\)\)\)\]\s*Ok\(String::new\(\)\)/);
  assert.match(lib, /android_cloud_saves,\s*android_log,/);
});

test('its words are translated', () => {
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'ui/i18n')).filter((f) => !['en-GB.json', 'fr-CA.json'].includes(f))) {
    const d = JSON.parse(read('ui/i18n/' + f));
    for (const k of ['Copy Logs', 'What the launcher did lately, to paste for the developer when something goes wrong', 'Nothing logged yet.']) assert.ok(d[k], `${f}: ${k}`);
  }
});
