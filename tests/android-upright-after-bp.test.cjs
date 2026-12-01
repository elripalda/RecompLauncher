// Leaving Big Picture mode on a phone lying flat (or held upright all along) left the phone layout
// sideways until the phone was turned: Android only turns a window when the phone itself turns.
// The phone's tilt now says how to start (sideways only if it's held sideways), then it turns with
// the phone again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const kt = fs.readFileSync(path.join(__dirname, '..', 'src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ScreenPlugin.kt'), 'utf8').replace(/\r\n/g, '\n');

test('the phone layout starts upright unless the phone is held sideways', () => {
  assert.match(kt, /if \(args\.landscape\) activity\.requestedOrientation = ActivityInfo\.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else release\(\)/);
  const rel = kt.match(/private fun release\(\) \{[^]*?\n  \}\n/)[0];
  assert.match(rel, /val sideways = held in 45\.\.135 \|\| held in 225\.\.315/);
  assert.match(rel, /activity\.requestedOrientation = ActivityInfo\.SCREEN_ORIENTATION_PORTRAIT/);
  // Then free again, so turning the phone turns the layout.
  assert.match(rel, /postDelayed\(\{ if \(activity\.requestedOrientation == ActivityInfo\.SCREEN_ORIENTATION_PORTRAIT\) activity\.requestedOrientation = free \}, 1200\)/);
  // Flat or no sensor: upright. Tablets are left as they are.
  assert.match(rel, /settle\(OrientationEventListener\.ORIENTATION_UNKNOWN\)/);
  assert.match(rel, /smallestScreenWidthDp >= 600/);
});
