const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.css'), 'utf8');

test('Full Big Picture Home on a phone: the logo shrinks to the room left, so it never runs under the bar', () => {
  assert.match(css, /html\.droid \.tv-home1 \.tv-hero>\.tv-logo\{flex-shrink:1;min-height:56px\}/);
  // It has to come after the rule that stops the hero's children from shrinking.
  assert.ok(css.indexOf('.tv-home1 .tv-hero>*{flex-shrink:0}') < css.indexOf('html.droid .tv-home1 .tv-hero>.tv-logo{'));
});

test('Full Big Picture Home on a phone: the line under the logo sits closer to it', () => {
  assert.match(css, /html\.droid \.tv-home1 \.tv-based\{margin-top:6px;margin-bottom:6px\}/);
});
