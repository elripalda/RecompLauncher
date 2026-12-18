const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8');

test('Runs On offers Android on every system', () => {
  assert.match(app, /const RUNS_OTHER = \[[^\n]*\['android', 'Android'\]\];/);
  assert.match(app, /const RUNS_LINUX = \[[^\n]*\['android', 'Android'\]\];/);
});

test('Android keeps the ones with an Android version', () => {
  assert.match(app, /if \(k === 'android'\) return hasAndroid\(a\);/);
  assert.match(app, /const hasAndroid = \(a\) => \(a\.systems \|\| \[\]\)\.includes\('android'\) \|\| !!\(a\.assets && a\.assets\.android\);/);
});

test('the Android choice has its own icon', () => {
  assert.match(app, /android: 'os:android'/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'ui/img/android.svg')));
});
