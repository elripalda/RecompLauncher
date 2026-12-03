const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// periodicSync out of app.js, with the calls it makes counted and the clock under the test's control.
function load(now) {
  const start = app.indexOf('const SYNC_EVERY = ');
  const end = app.indexOf("setInterval(() => { if (windowInFront()) periodicSync(); }, 60e3);");
  assert.ok(start >= 0 && end > start);
  const calls = [];
  const fakeDate = { now: () => now.t };
  const body = app.slice(start, end).replace(/Date\.now\(\)/g, 'D.now()');
  const make = new Function('D', 'libSync', 'playSync', 'sponsSync', 'homeSync', 'render', `${body} return periodicSync;`);
  const sync = make(fakeDate, () => calls.push('lib'), () => { calls.push('play'); return Promise.resolve(false); }, () => calls.push('spons'), () => calls.push('home'), () => {});
  return { sync, calls };
}

test('nothing is asked again before 30 minutes', () => {
  const now = { t: 0 };
  const { sync, calls } = load(now);
  now.t = 29 * 60e3;
  sync();
  assert.deepEqual(calls, []);
});

test('after 30 minutes everything is asked once', () => {
  const now = { t: 0 };
  const { sync, calls } = load(now);
  now.t = 30 * 60e3;
  sync();
  sync();
  assert.deepEqual(calls, ['lib', 'play', 'spons', 'home']);
});

test('the timer only asks while the window is in front', () => {
  assert.match(app, /setInterval\(\(\) => \{ if \(windowInFront\(\)\) periodicSync\(\); \}, 60e3\);/);
  assert.doesNotMatch(app, /sponsSync\(\); homeSync\(\); \} \}, 10 \* 60 \* 1000\)/);
});
