// Full Big Picture on an Android phone: the window reaches under the camera hole in both layouts
// (it used to be pushed off the hole's side, leaving a black strip), and Big Picture widens its
// side margins by the hole's size instead, so the backdrop fills the screen and nothing sits under
// the camera.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const KT = 'src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/';
const main = read(KT + 'MainActivity.kt'), screen = read(KT + 'ScreenPlugin.kt');
const tv = read('ui/tv.js'), css = read('ui/tv.css');

test('the window is never pushed off the camera hole', () => {
  assert.match(main, /setOnApplyWindowInsetsListener\(content\) \{ v, insets ->\s+v\.setPadding\(0, 0, 0, 0\)/);
  assert.doesNotMatch(main, /setPadding\(cut\./);
});

test('Big Picture hears when the edges change, and sizes its margins from the hole', () => {
  assert.match(screen, /window\.tvInsets&&window\.tvInsets\(\)/);
  assert.match(tv, /window\.tvInsets = \(\) => \{ if \(TV\.on\) readCut\(\); \};/);
  assert.match(tv, /st\.style\.setProperty\('--cut', CUT\.side \? Math\.ceil\(CUT\.side \/ k\) \+ 'px' : '0px'\);/);
  assert.match(css, /html\.droid \.tv-stage\{--sx:calc\(96px \+ var\(--cut,0px\)\)\}/);
  assert.match(css, /html\.droid \.tv-stage\.narrow \.tv-bar\{left:calc\(56px \+ var\(--cut,0px\)\);right:calc\(56px \+ var\(--cut,0px\)\)\}/);
});

test('only Android asks, and a PC stage keeps its margins', () => {
  const read = tv.match(/async function readCut\(\) \{[\s\S]*?\n {2}\}/)[0];
  assert.match(read, /if \(!android\(\)\) return;/);
  assert.match(css, /^\.tv-stage\{[^}]*--sx:96px/m);
});
