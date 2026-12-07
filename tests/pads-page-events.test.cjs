// The page listens for the web view's controller events only on Android. On a PC the launcher reads
// controllers itself, and a listener starts the web view's own reading: on Linux, WebKit's reading
// started while the window was hidden spins on every controller input and the window stops drawing
// (#708, #709); on Windows it starts WebView2's reading beside SDL's (#496).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];

function hearsPads(userAgent) {
  const c = vm.createContext({ navigator: { userAgent } });
  vm.runInContext(fn(tv, 'pageHearsPads', '  '), c);
  return c.pageHearsPads();
}

test('Linux (WebKitGTK) does not listen for controller events', () => {
  assert.equal(hearsPads('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)'), false);
});

test('Windows (WebView2) does not listen for controller events', () => {
  assert.equal(hearsPads('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'), false);
});

test('macOS does not listen for controller events', () => {
  assert.equal(hearsPads('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'), false);
});

test('Android listens, so a controller press opens Big Picture mode', () => {
  assert.equal(hearsPads('Mozilla/5.0 (Linux; Android 15; SM-S921B Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36'), true);
});

