// Arabic reads right to left: the tabs and the Library's panes run the other way, so every move
// along them is mirrored, or every tab but Home shows an empty screen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const js = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.js'), 'utf8').replace(/\r\n/g, '\n');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.css'), 'utf8').replace(/\r\n/g, '\n');

test('one sign for the reading direction', () => {
  assert.match(js, /const sx = \(\) => \(document\.documentElement\.dir === 'rtl' \? -1 : 1\);/);
});

test('the tabs and the Library panes are placed with it', () => {
  assert.ok(js.includes("el.pager.style.transform = `translateX(${-idx() * 100 * sx()}%)`;"));
  assert.ok(js.includes("el.pager.style.transform = `translateX(${(-i * pw + off) * sx()}px)`;"));
  assert.ok(js.includes('style="transform:translateX(${-P.libi * 100 * sx()}%)"'));
  assert.ok(js.includes("lp.style.transform = `translateX(${(-P.libi * lp.clientWidth + lx) * sx()}px)`;"));
  assert.equal((js.match(/lp\.style\.transform = `translateX\(\$\{-(?:i|P\.libi) \* 100 \* sx\(\)\}%\)`;/g) || []).length, 2);
  // No move along the pager or the panes left that ignores it.
  assert.ok(!/translateX\(\$\{-(?:idx\(\)|i|P\.libi) \* (?:100|pw|lp\.clientWidth)(?: \+ (?:off|dx))?\}(?:%|px)\)/.test(js));
});

test('a swipe is read along the reading direction', () => {
  assert.ok(js.includes('const lx = dx * sx();'));
  assert.ok(js.includes('const to = P.libi - Math.sign(lx);'));
  assert.ok(js.includes('atEnd = (i === 0 && lx > 0) || (i === n - 1 && lx < 0), off = atEnd ? lx * 0.28 : lx'));
});

test('the menu bar highlight and the switches follow the buttons', () => {
  assert.ok(js.includes('`translateX(${at * b.offsetWidth * sx()}px)`'));
  assert.match(css, /\.ph-ind\{position:absolute;inset-inline-start:6px;/);
  assert.match(css, /\[dir=rtl\] \.ph-sg\{--sx:-1\}/);
  assert.match(css, /\.ph-sg \.th\{[^}]*inset-inline-start:4px;[^}]*translateX\(calc\(var\(--i\) \* 100% \* var\(--sx,1\)\)\)/);
});

test('page titles keep clear of the back button, and arrows turn round', () => {
  assert.match(css, /\[dir=rtl\] \.ph-sbh\{padding-left:var\(--ol\);padding-right:calc\(var\(--or\) \+ 50px\)\}/);
  assert.match(css, /\[dir=rtl\] \.ph-ptop>\.ph-ptt\{left:var\(--ol\);right:calc\(var\(--or\) \+ 50px\)\}/);
  assert.match(css, /\[dir=rtl\] \.ph-ic\.ph-dir\{transform:scaleX\(-1\)\}/);
  assert.ok(js.includes("${k === 'back' || k === 'chev' ? ' ph-dir' : ''}"));
});
