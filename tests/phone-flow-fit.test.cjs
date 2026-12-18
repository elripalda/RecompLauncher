// Phone Big Picture's Cover Flow: the cover in the middle is sized from the room its row has, not
// only from the screen's height, so at the larger Big Picture size it isn't cut off at the top.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const rule = (sel) => { const m = css.match(new RegExp('^' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}', 'm')); assert.ok(m, sel); return m[1]; };

test("the row's box is what the cover is measured against", () => {
  assert.match(rule('.ph-flow'), /container-type:size/);
  assert.match(rule('.ph-flow'), /flex:1;min-height:0/);
});

test('the cover is never taller than that box, with room for the ring', () => {
  const row = rule('.ph-flowrow');
  assert.match(row, /--fw:calc\(min\(50vh, 340px, 100cqh - 20px\) \/ 1\.5\)/);
  assert.match(row, /width:var\(--fw\);height:calc\(var\(--fw\) \* 1\.5\)/);
  assert.doesNotMatch(rule('.ph-bpflow'), /--fw/);
});
