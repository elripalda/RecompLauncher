// Big Picture on a phone or tablet (Android, iPhone, iPad) draws less: no blurred cover glow behind
// each cover, and a page coming in animates only its first tiles one by one. PCs keep both.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
// The glow's picture is the cover (or, with Grid art, the picture the tile shows: pic).
const cellLine = tv.split('\n').find((l) => /return `<div class="tv-cell">\$\{(?:a\.cover|pic) && !mobile\(\)/.test(l));

function cell(os) {
  const c = vm.createContext({ S: { os }, cssUrl: String, media: String, thumbOf: (x) => x });
  c.mobile = () => c.S.os === 'android' || c.S.os === 'ios';
  const [, has, aura] = cellLine.match(/\$\{(a\.cover|pic) && !mobile\(\) \? (`<span class="aura[^`]*`) : ''\}/);
  vm.runInContext(`this.f = (a) => { const pic = a.cover, wide = false; return ${has} && !mobile() ? ${aura} : ''; }`, c);
  return c.f({ cover: 'c.jpg' });
}

test('no blurred glow behind the covers on a phone or tablet, as before on a PC', () => {
  assert.ok(cellLine, 'the cell line checks mobile()');
  assert.equal(cell('android'), '');
  assert.equal(cell('ios'), '');
  assert.match(cell('windows'), /class="aura"/);
});

test('on Android only the first tiles of each row and grid come in one by one', () => {
  assert.match(css, /html\.droid \.tv-stage\[class\*=tvx-\] \.tv-row>:nth-child\(n\+7\),html\.droid \.tv-stage\[class\*=tvx-\] :is\(\.tv-grid,\.tv-list\)>:nth-child\(n\+13\)\{animation:none\}/);
  // The old Android-only aura rule went with the aura.
  assert.doesNotMatch(css, /html\.droid \.tv-cell \.aura/);
});

test('the phone layout asks the window its size once, not once for every game it draws', () => {
  const phone = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'ui', 'phone.js'), 'utf8');
  assert.match(phone, /const screenW = \(\) => scrW \|\| \(scrW = Math\.max\(window\.innerWidth \|\| 0, window\.innerHeight \|\| 0, 360\)\);/);
  assert.match(phone, /addEventListener\('resize', \(\) => \{ scrW = 0; \}\);/);
});
