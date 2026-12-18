// The floating download bar, once it has slid out of sight (no download, or a game's page open),
// is hidden as well, so a screen reader doesn't read out a download that has finished.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const rule = (sel) => { const m = css.match(new RegExp('^' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}', 'm')); assert.ok(m, sel); return m[1]; };

test('the download bar is hidden when it is off, after it slides away', () => {
  const base = rule('.ph-mini');
  assert.match(base, /visibility:hidden/);
  assert.match(base, /transition:[^;]*visibility 0s 560ms/);
});

test('it shows at once when a download starts', () => {
  const on = rule('.ph-mini.on');
  assert.match(on, /visibility:visible/);
  assert.match(on, /transition-delay:0s/);
});

test("a game's page hides it too, after it slides away", () => {
  const deep = rule('.ph-deep .ph-mini');
  assert.match(deep, /visibility:hidden/);
  assert.match(deep, /transition-delay:0s,0s,560ms/);
});
