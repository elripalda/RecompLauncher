// A focus ring left on a button by a controller or keyboard (the Home tab, say) goes as soon as a
// finger touches the phone layout, not only once another button is tapped.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('a touch in the phone layout takes the focus off the button that has it', () => {
  const down = phone.match(/root\.addEventListener\('pointerdown', \(e\) => \{[\s\S]*?\n {2}\}\);/)[0];
  const after = down.indexOf("if (!P.on || e.target.closest('input')) return;");
  const blur = down.indexOf("if (f && f.matches('button') && root.contains(f)) f.blur();");
  assert.ok(after > 0 && blur > after);
  assert.match(down, /const f = document\.activeElement;/);
});
