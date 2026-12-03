const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../ui/app.css'), 'utf8');
const sliderRule = () => css.match(/^\.slider\{position:relative;[^}]*\}/m)[0];
const shortWindow = () => css.match(/^@media \(max-height:860px\)\{.*\}$/m)[0];

test('the Featured Banner never takes more than half the window\'s height', () => {
  assert.match(sliderRule(), /height:clamp\(260px,min\(40vw,50vh\),520px\)/);
});

test('the banner\'s logo is big on a normal window', () => {
  assert.match(css, /^\.sl-logo\{height:clamp\(80px,min\(12vw,22vh\),190px\)/m);
});

test('on a short window the banner\'s logo is smaller', () => {
  const cap = shortWindow().match(/\.sl-logo\{height:min\((\d+)px,16vh\)\}/);
  assert.ok(cap, 'short window sets the logo height');
  assert.ok(Number(cap[1]) < 190);
});

test('on a short window the banner\'s cover follows the window\'s height', () => {
  assert.match(shortWindow(), /\.sl-cover\{[^}]*width:clamp\(110px,21vh,210px\)/);
});

test('on a very short window the banner leaves out its blurb', () => {
  assert.match(css, /^@media \(max-height:640px\)\{\.sl-in p\{display:none\}\}$/m);
});
