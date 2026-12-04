// The achievements toast window lets clicks through it. On Linux, asking that of a window that was
// never shown aborts the launcher: tao takes the window's GDK window to do it, and a window built
// hidden has none until it's shown. So it's shown first.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ach = fs.readFileSync(path.join(__dirname, '../src-tauri/src/ach.rs'), 'utf8');

test('a toast window is shown before it lets clicks through', () => {
  const lines = ach.split(/\r?\n/);
  const asks = lines.map((l, i) => (l.includes('set_ignore_cursor_events(true)') ? i : -1)).filter((i) => i >= 0);
  assert.ok(asks.length > 0, 'the toast window lets clicks through');
  for (const i of asks) assert.match(lines[i - 1], /\.show\(\)/, `ach.rs line ${i + 1}`);
});
