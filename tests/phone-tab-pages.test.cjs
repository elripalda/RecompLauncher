// A link to a tab the player took off the menu (Account's Saves shortcut) opens that tab as a page
// over the one it was tapped on. Before, it did nothing, so with Saves off the menu the phone had
// no way to reach Saves or the list of what's in the cloud.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js');
const css = read('ui/phone.css');

test('Saves and Achievements open as a page while they are off the menu', () => {
  assert.match(phone, /const TAB_PAGES = \['saves', 'ach'\];/);
  assert.match(phone, /const asPage = \(k\) => TAB_PAGES\.includes\(k\) && !pref\.tabs\(\)\.includes\(k\);/);
  const go = phone.match(/^ {2}function go\(k, anim = true\) \{[\s\S]*?^ {2}\}$/m)[0];
  assert.match(go, /^ {2}function go\(k, anim = true\) \{\n {4}if \(asPage\(k\)\) return openSub\(\{ t: k \}\);/);
});

test('a tab link off the menu opens the page before the open page closes, so Back returns to it', () => {
  const tap = phone.match(/ {4}if \(d\.tab\) \{[\s\S]*?\n {4}\}/)[0];
  const page = tap.indexOf('if (asPage(d.tab)) return openSub({ t: d.tab });');
  assert.ok(page > 0);
  assert.ok(page < tap.indexOf('closeSub(true);'));
});

test('the Saves page is the Saves tab under the page header', () => {
  assert.match(phone, /function viewSaves\(page\) \{\n {4}const head = page \? '' : `<header class="ph-vhd"/);
  assert.match(phone, /if \(s\.t === 'saves'\) return subHead\(t\('Saves'\), savesLine\(\)\) \+ `<div class="ph-in" style="padding-bottom:40px">\$\{viewSaves\(true\)\}<\/div>`;/);
  assert.match(phone, /link\('saves', t\('Saves'\), [^\n]*'data-tab="saves"'\)/);
  assert.match(css, /\.ph-view \.ph-set\[data-key="auto"\],\.ph-sp \.ph-set\[data-key="auto"\]\{margin-top:10px\}/);
});

test('pages over the tabs end above the gesture bar', () => {
  assert.match(css, /\.ph-sp\{z-index:30;box-shadow:-30px 0 60px -20px var\(--shadow\);padding-bottom:var\(--sb\)\}/);
});
