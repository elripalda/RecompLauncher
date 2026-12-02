// A controller works on Android before the screen is touched. Android gives a view focus only on
// the first touch, and a controller's buttons and stick reach only the view with focus (the page's
// controller reading also waits for document.hasFocus()), so the page takes focus as soon as it's
// made and whenever the window comes back to the front.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.join(__dirname, '..', 'src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/MainActivity.kt'), 'utf8').replace(/\r\n/g, '\n');

test('the page takes focus once it is made', () => {
  assert.match(main, /override fun onWebViewCreate\(webView: WebView\) \{[\s\S]*?webView\.isFocusableInTouchMode = true[\s\S]*?webView\.post \{ webView\.requestFocus\(\) \}/);
});

test('and again when the window comes back to the front', () => {
  assert.match(main, /override fun onWindowFocusChanged\(hasFocus: Boolean\) \{[\s\S]*?if \(hasFocus\) \{[\s\S]*?web\?\.let \{ if \(!it\.hasFocus\(\)\) it\.requestFocus\(\) \}/);
});
