const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

// A shortcut that couldn't start its game says why in a window with OK (not a toast that can be
// gone before the player looks), on the desktop and in Big Picture alike.
const app = readFileSync(join(__dirname, '../ui/app.js'), 'utf8');
const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const src = between('// A shortcut couldn\'t start its game', 'function updateFailedModal(');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function shown(msg) {
  const calls = [];
  const ask = (...args) => { calls.push(args); return Promise.resolve('ok'); };
  const shortcutFailed = runInNewContext(`${src}\nshortcutFailed`, { t: String, esc, ask });
  shortcutFailed(msg);
  const [title, text, buttons, cards, tvHead] = calls[0];
  return { title, text, buttons, cards, tvHead };
}

test('the shortcut-failed event opens the window', () => {
  assert.match(app, /T\.event\.listen\('shortcut-failed', \(\{ payload \}\) => shortcutFailed\(payload\)\);/);
});

test('the window has one OK button', () => {
  const { title, buttons } = shown('Couldn\'t sync your save.');
  assert.equal(title, 'Game Not Started');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].label, 'OK');
});

test('the first line is the main text and the reason is muted under it', () => {
  const { text } = shown('Your cloud save couldn\'t be put in place.\nThe game is running from its folder.');
  assert.equal(text, '<p>Your cloud save couldn\'t be put in place.</p><p class="muted">The game is running from its folder.</p>');
});

test('Big Picture shows the title and every line too', () => {
  const { tvHead } = shown('Not set up yet.\nSet it up first.');
  assert.equal(tvHead, '<h3>Game Not Started</h3><p class="tv-sreq-p">Not set up yet.</p><p class="tv-sreq-p">Set it up first.</p>');
});
