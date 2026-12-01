// The big rank numbers on Home's Trending row sit beside their covers, fully readable, not tucked behind them.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.css'), 'utf8');

test('a rank number only touches its cover', () => {
  const rule = css.match(/\.ph-rk \.num\{([^}]*)\}/)[1];
  assert.match(rule, /margin-right:-2px;padding-right:6px;/);
  assert.doesNotMatch(rule, /margin-right:-1[0-9]px/);
});
