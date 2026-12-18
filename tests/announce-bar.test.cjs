const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the announcement bar loads after Big Picture and the phone layout', () => {
  const html = read('ui/index.html');
  assert.ok(html.indexOf('announce.js') > html.indexOf('phone.js'));
});

test('the announcement bar is asked for through its own command', () => {
  assert.match(read('src-tauri/src/lib.rs'), /cloud::announce\b/);
  assert.match(read('src-tauri/src/cloud.rs'), /\/announce\.json/);
  assert.match(read('ui/announce.js'), /invoke\('announce'\)/);
});

test('each view shows the bar only where the admin ticked it', () => {
  const src = read('ui/announce.js');
  assert.match(src, /S\.os === 'android' \? 'android' : m === 'tv' \? 'tv' : 'app'/);
  assert.match(src, /b\.ends && Date\.parse\(b\.ends\) <= Date\.now\(\)/);
  assert.match(src, /b\.close && closedId\(\) === String\(b\.id\)/);
});

test('Big Picture sizes itself to the space under the bar', () => {
  assert.match(read('ui/tv.js'), /root\.clientHeight \|\| innerHeight/);
});
