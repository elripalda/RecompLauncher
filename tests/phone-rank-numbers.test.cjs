// The big rank numbers on Home's Trending row tuck a little behind their covers, a design touch,
// but most of each number shows: tucked about a third (-14px) they only half showed, and set
// apart from the cover they lost the look.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.css'), 'utf8');

test('a rank number tucks a little behind its cover', () => {
  const rule = css.match(/\.ph-rk \.num\{([^}]*)\}/)[1];
  assert.match(rule, /margin-right:-8px;/);
  assert.doesNotMatch(rule, /padding-right/);
});
