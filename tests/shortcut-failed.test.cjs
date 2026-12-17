const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

// A shortcut that couldn't start its game says why in the same window a failed restore uses
// (failedWindow: the first line plain, the reason muted under it, one OK; its own test is
// restore-failed-window.test.cjs), not a toast that can be gone before the player looks.
const app = readFileSync(join(__dirname, '../ui/app.js'), 'utf8');
const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const src = between('// A shortcut couldn\'t start its game', 'function updateFailedModal(');

test('the shortcut-failed event opens the window', () => {
  assert.match(app, /T\.event\.listen\('shortcut-failed', \(\{ payload \}\) => shortcutFailed\(payload\)\);/);
});

test('the window is failedWindow, titled Game Not Started, with the whole message', () => {
  const calls = [];
  const failedWindow = (...args) => { calls.push(args); return Promise.resolve('ok'); };
  const shortcutFailed = runInNewContext(`${src}\nshortcutFailed`, { t: String, failedWindow, wrapperSaid: () => '' });
  shortcutFailed('Your cloud save couldn\'t be put in place.\nThe game is running from its folder.');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'Game Not Started');
  assert.equal(calls[0][1], 'Your cloud save couldn\'t be put in place.\nThe game is running from its folder.');
});

test('a shortcut whose wrapper didn\'t start names the wrapper', () => {
  const calls = [];
  const wrapperSaid = (msg) => (msg === 'WRAPPER_MISSING|gamemoderun' ? 'gamemoderun isn\'t on this PC.' : '');
  const shortcutFailed = runInNewContext(`${src}\nshortcutFailed`, { t: String, failedWindow: (...args) => calls.push(args), wrapperSaid });
  shortcutFailed('WRAPPER_MISSING|gamemoderun');
  assert.deepEqual(calls, [['Game Not Started', 'gamemoderun isn\'t on this PC.']]);
});
