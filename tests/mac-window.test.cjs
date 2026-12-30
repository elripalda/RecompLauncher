// The Mac's window has the system's own title bar buttons. tauri.macos.conf.json replaces the whole
// window list of tauri.conf.json, so everything else about the window is written there a second time:
// these tests keep the two in step, and keep the Mac's title bar off the other systems.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const base = require('../src-tauri/tauri.conf.json').app.windows;
const mac = require('../src-tauri/tauri.macos.conf.json').app.windows;

test('the Mac window differs from the others only in its title bar', () => {
  const { titleBarStyle, hiddenTitle, trafficLightPosition, ...rest } = mac[0];
  assert.equal(mac.length, base.length);
  assert.deepEqual({ ...rest, decorations: false }, base[0]);
});
test('a Mac shows the system buttons over the page, without a title', () => {
  assert.equal(mac[0].decorations, true);
  assert.equal(mac[0].titleBarStyle, 'Overlay');
  assert.equal(mac[0].hiddenTitle, true);
});
test('Windows and Linux keep the window without a system title bar', () => {
  assert.equal(base[0].decorations, false);
  assert.equal(base[0].titleBarStyle, undefined);
});

// The page's side: what lines up with those buttons is sized by the zoom the window is shown at.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const rust = fs.readFileSync(path.join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
function zoomOn(os, scale) {
  const set = {};
  const ctx = vm.createContext({ S: { os }, uiScale: () => scale, document: { body: { style: { setProperty: (k, v) => { set[k] = v; } } } } });
  vm.runInContext(app.match(/^function paintMacZoom\([^]*?^}/m)[0] + '\npaintMacZoom();', ctx);
  return set;
}
test('a Mac page knows the zoom the core gives the window', () => {
  const base = Number(rust.match(/const TEXT_SIZE_BASE: f64 = if cfg!\(mobile\) \{ 1\.0 \} else \{ ([\d.]+) \};/)[1]);
  assert.equal(zoomOn('macos', 1.5)['--zoom'], 1.5 * base);
});
test('other systems are not given one', () => {
  for (const os of ['windows', 'linux', 'android']) assert.deepEqual(zoomOn(os, 1.1), {});
});
test('only the drawn window buttons are hidden, not the Win tag on an achievement', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
  assert.match(read('app.css'), /^body\.mac div\.win\{display:none\}/m);
  assert.doesNotMatch(read('app.css'), /body\.mac \.win\{/);
  assert.match(read('index.html'), /<div class="win">/);
  assert.match(read('firstrun.js'), /<div class="win oob-win">/);
});
