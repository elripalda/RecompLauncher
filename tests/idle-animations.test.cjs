const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), css = read('app.css'), tv = read('tv.js');

// Big Picture left on its Home kept drawing every frame for its moving backdrop: about a core of
// the PC while nobody was there. After a minute untouched, looping animations rest.
test('an untouched window rests its animations like an unfocused one', () => {
  assert.match(css, /body\.idle \*,body\.idle \*::before,body\.idle \*::after\{animation-play-state:paused!important\}/);
  assert.match(app, /const stillNow = \(\) => [^\n]*classList\.contains\('idle'\)/, 'pages drawn while idle still finish their entrances');
  assert.match(app, /const IDLE_AFTER = 60000;/);
});

test('mouse, keys, touch and controller wake it', () => {
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) assert.ok(app.includes(`'${ev}'`), ev);
  assert.match(tv, /function pad\(b, kind\) \{\n[^\n]*\n\s*if \(window\.stirred\) window\.stirred\(\);/);
});

test('never while a download or setup is running', () => {
  assert.match(app, /const idle = Date\.now\(\) - lastStir > IDLE_AFTER && !busyNow\(\);/);
  assert.match(app, /const busyNow = \(\) => Object\.keys\(S\.jobs \|\| \{\}\)\.length > 0 \|\| Object\.keys\(S\.setupJobs \|\| \{\}\)\.length > 0;/);
});
