// Both Big Picture modes: how they look moved off Settings onto a Customization page of its own.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const tv = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.js'), 'utf8');
const part = (src, from, to) => { const a = src.indexOf(from); return src.slice(a, src.indexOf(to, a + from.length)); };
// The bar's lit tab for a page: tv.js's own tabOf, run.
function tabFor(view) {
  const line = tv.match(/  const tabOf = \(\) => [^\n]*;/)[0];
  return new Function('TV', 'GAMEVIEWS', `${line}\nreturn tabOf;`)({ view }, [])();
}

test('Full Big Picture: Settings has one Customization row, and the look rows are on its page', () => {
  const settings = part(tv, '  function pageSettings() {', '  function pageCustom() {');
  const custom = part(tv, '  function pageCustom() {', '\n  }\n');
  assert.match(settings, /data-key="s:custom" data-tvact="custom"/);
  for (const k of ['s:size', 's:view', 's:theme', 's:home', 's:bg', 's:dock']) {
    assert.ok(!settings.includes(`data-key="${k}"`), `${k} left Settings`);
    assert.ok(custom.includes(`data-key="${k}"`), `${k} is on Customization`);
  }
  assert.match(tv, /settings: pageSettings, custom: pageCustom,/);
  assert.match(tv, /case 'custom': return go\('custom'\);/);
  // It counts as Settings: the same panel beside the rows, and the Settings tab lit.
  assert.match(tv, /const setView = \(\) => TV\.view === 'settings' \|\| TV\.view === 'custom';/);
  for (const view of ['custom', 'plugins']) assert.equal(tabFor(view), 'settings', view);
});

test('Phone Big Picture: Settings has one Customization row that opens its own page, and Back returns', () => {
  const settings = part(phone, '  function bpSettings(custom) {', '\n  }\n');
  const own = part(settings, '    if (custom) return', '`;');
  const rest = settings.replace(own, '');
  assert.match(rest, /data-bp="custom" data-key="s-custom"/);
  for (const k of ['bpsize-roll', 'data-bp="libview"', "'bare'", "'cvl'", "'gnames'", "'gmedia'"]) {
    assert.ok(own.includes(k), `${k} is on Customization`);
    assert.ok(!rest.includes(k), `${k} left Settings`);
  }
  assert.match(phone, /body = bpSettings\(bp\.sub === 'custom'\)/);
  assert.match(phone, /if \(bp\.sub && !bp\.game\) \{ buzz\('back'\); bpTurn\('back', \(\) => \{ Object\.assign\(bp, \{ sub: '', f: bp\.subback \|\| '' \}\)/);
  assert.match(phone, /Object\.assign\(bp, \{ tab: i, game: '', menu: '', sub: '',/);
});
