// The phone's own Big Picture gets the List view of the Library (Library View, shared with the full
// Big Picture mode): a row per game with its Grid picture, and a panel with the game in focus.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('List is one of the Library Views, in the full one\'s order', () => {
  assert.match(phone, /const BP_VIEWS = \['', 'wide', 'list', 'flow'\];/);
  assert.match(phone, /if \(v === 'list' && list\.length\) return bpListHTML\(list, head\);/);
});

test('each row opens its game, and focus on a row changes the panel and the art behind', () => {
  assert.match(phone, /class="ph-bplr ph-press" data-bp="game" data-id="\$\{esc\(a\.id\)\}" data-lv="\$\{esc\(a\.id\)\}"/);
  assert.match(phone, /if \(!P\.sheet && b\.dataset\.lv\) bpListTo\(b\.dataset\.lv\);/);
  const to = phone.slice(phone.indexOf('function bpListTo('), phone.indexOf('function bpListTo(') + 400);
  assert.match(to, /box\.innerHTML = bpListPanel\(a\);/);
  assert.match(to, /bpBg\(a\);/);
  // Coming back to the Library, the panel and the art are the game picked last.
  assert.match(phone, /k === 'library' && bpView\(\) === 'list' \? bp\.lv : ''/);
});

test('the panel: when it was played, what it\'s based on, version, time played and size', () => {
  const panel = phone.slice(phone.indexOf('function bpListPanel('), phone.indexOf('function bpListHTML('));
  for (const s of ["tf('Played {when}'", "tf('Based on {game}'", "t('Version')", "t('Played')", "t('Size')"]) assert.ok(panel.includes(s), s);
});

test('the focused row has a ring, also in Optimization Mode (no shadows there)', () => {
  assert.match(css, /\.ph-bp\.pad \.ph-bplr\.ph-bpon\{outline:0;/);
  assert.match(css, /#phone\.ph-lite \.ph-bp\.pad \.ph-bplr\.ph-bpon\{outline:3px solid (?:#34F2E8|var\(--acc\));/);
  assert.match(css, /\.ph-bplvp\{flex:0 0 42%;position:sticky;top:0;/);
});
