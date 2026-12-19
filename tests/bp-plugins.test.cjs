// Big Picture's Plugins page (tv.js): its switches under All Off, and no Plugins row on Android.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const tv = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8');
const part = (src, from, to) => { const a = src.indexOf(from); return src.slice(a, src.indexOf(to, a + from.length)); };

const ALL_OFF_LINE = 'Every plugin is turned off now. Turn them back on in Settings > Plugins on the desktop.';

// pagePlugins on its own, with the page's frame drawn as plain text.
function page(plugins, cat = { state: 'ok', plugins: [] }) {
  const src = part(tv, '  function pagePlugins() {', "  // A plugin's switch on the Plugins page.");
  const make = new Function('S', 't', 'tf', 'esc', 'backdrop', 'bar', 'region', 'pageHead', 'hints', 'window', `${src}\nreturn pagePlugins;`);
  const S = { plugins, plugCat: cat };
  const same = (s) => s;
  return make(S, same, same, String, () => '', () => '', same, () => '', () => '', {})();
}
const notes = { manifest: { id: 'notes', name: 'Notes', version: '1.0.0' }, enabled: true, here: true };

test('under All Off, a plugin that is on still shows its switch on', () => {
  const html = page({ all_off: true, plugins: [notes] });
  assert.match(html, /data-plug-on="notes"[^]*?class="switch" aria-checked="true"/);
});

test('under All Off, Installed says where to turn plugins back on', () => {
  assert.ok(page({ all_off: true, plugins: [notes] }).includes(ALL_OFF_LINE));
});

test('without All Off, the line is not there', () => {
  assert.ok(!page({ all_off: false, plugins: [notes] }).includes(ALL_OFF_LINE));
});

test('Android Big Picture has no Plugins row in Settings', () => {
  const settings = part(tv, '  function pageSettings() {', '  function pageCustom() {');
  assert.match(settings, /\$\{droid \? '' : `<button type="button" class="tv-item" data-f data-key="s:plugins"/);
});

const listed = { plugin: { id: 'notes-plus', name: 'Notes Plus', version: '1.0.0', by: 'someone' }, installed: null, update: false, needs_newer: false };
const nothing = { all_off: false, plugins: [] };

test('an expired list still shows its plugins, with nothing to install', () => {
  const html = page(nothing, { state: 'expired', plugins: [listed] });
  assert.match(html, /data-plug-get="notes-plus" disabled>/);
  assert.ok(!html.includes('tv-pill'));
});

test('an expired list has Try Again', () => {
  assert.ok(page(nothing, { state: 'expired', plugins: [listed] }).includes('data-plug-relist'));
});

test('with no list, Get Plugins has Try Again', () => {
  assert.ok(page(nothing, { state: 'none', plugins: [] }).includes('data-plug-relist'));
});

test('a list that is fine has Install and no Try Again', () => {
  const html = page(nothing, { state: 'ok', plugins: [listed] });
  assert.match(html, /data-plug-get="notes-plus"><span class="k">/);
  assert.ok(!html.includes('data-plug-relist'));
});
