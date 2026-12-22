// Big Picture's Plugins page (tv.js): its switches under All Off, and no Plugins row on Android.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const tv = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8');
const part = (src, from, to) => { const a = src.indexOf(from); return src.slice(a, src.indexOf(to, a + from.length)); };

const ALL_OFF_LINE = 'Every plugin is turned off now. Turn them back on in Settings > Plugins on the desktop.';

// pagePlugins on its own, with the page's frame drawn as plain text.
function page(plugins, cat = { state: 'ok', plugins: [] }, settings = {}) {
  const src = part(tv, '  function pagePlugins() {', "  // A plugin's switch on the Plugins page.");
  const make = new Function('S', 't', 'tf', 'esc', 'backdrop', 'bar', 'region', 'pageHead', 'hints', 'window', `${src}\nreturn pagePlugins;`);
  const S = { plugins, plugCat: cat, settings };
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

test('Update Plugins Automatically is off at first', () => {
  assert.match(page({ all_off: false, plugins: [notes] }), /data-toggle="plugins_auto" data-sw="0">[^]*?Update Plugins Automatically[^]*?aria-checked="false"/);
});

test('Update Plugins Automatically shows on once it is on', () => {
  assert.match(page({ all_off: false, plugins: [notes] }, undefined, { plugins_auto: true }), /data-toggle="plugins_auto" data-sw="1">[^]*?aria-checked="true"/);
});

// The Plugins row in Big Picture's Settings, drawn by tv.js's own line for it.
function pluginsRow(droid) {
  const settings = part(tv, '  function pageSettings() {', '  function pageCustom() {');
  const line = settings.split('\n').find((l) => l.includes('data-key="s:plugins"')).trim();
  const draw = new Function('droid', 'esc', 't', 'svg', 'window', 'plugUpdateCount', `return \`${line}\`;`);
  return draw(droid, String, String, () => '', {}, () => 0);
}

test('Android Big Picture has no Plugins row in Settings', () => {
  assert.equal(pluginsRow(true), '');
});

test('Big Picture on a PC has the Plugins row in Settings', () => {
  assert.match(pluginsRow(false), /data-key="s:plugins" data-tvact="plugins"/);
});

const listed = { plugin: { id: 'notes-plus', name: 'Notes Plus', version: '1.0.0', by: 'someone' }, installed: null, update: false, needs_newer: false };
const nothing = { all_off: false, plugins: [] };

test('an expired list still shows its plugins, with nothing to install', () => {
  const html = page(nothing, { state: 'expired', plugins: [listed] });
  assert.ok(!html.includes('data-plug-get'));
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

test('a plugin from an expired list can still be reached with a controller', () => {
  const html = page(nothing, { state: 'expired', plugins: [listed] });
  assert.match(html, /<button type="button" class="tv-item off" data-f data-key="pget:notes-plus" aria-disabled="true">/);
});

test('a plugin that needs a newer launcher can be reached but not installed', () => {
  const newer = Object.assign({}, listed, { needs_newer: true });
  const html = page(nothing, { state: 'ok', plugins: [newer] });
  assert.match(html, /data-key="pget:notes-plus" aria-disabled="true">/);
  assert.ok(!html.includes('data-plug-get'));
});
