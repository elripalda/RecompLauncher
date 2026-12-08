// The achievements toast lets clicks through to the game. On Linux that needs a window that's on
// screen: asking it of the hidden toast window aborted the launcher on the first unlock (#871).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ach = fs.readFileSync(path.join(__dirname, '../src-tauri/src/ach.rs'), 'utf8');

test('the toast window is on screen before clicks go through it', () => {
  const shown = ach.match(/fn show_toast_window\([^]*?\n}\n/);
  assert.ok(shown, 'one place puts the toast window on screen');
  assert.match(shown[0], /w\.show\(\);\s*let _ = w\.set_ignore_cursor_events\(true\);/);
  // Nowhere else is it asked of the window, before it's shown or after.
  assert.equal(ach.split('set_ignore_cursor_events(true)').length - 1, 1);
});

test('an unlock and the leaderboard tracker both put it on screen that way', () => {
  for (const f of ['pub fn toast(', 'fn tracker(']) {
    const at = ach.indexOf(f);
    assert.ok(at >= 0, f);
    const body = ach.slice(at, ach.indexOf('\n}\n', at));
    assert.match(body, /show_toast_window\(&w\);/, f);
  }
});
