// Big Picture's Settings: the panel beside the list describes the focused setting. Opened by a tap
// or a click on its tab, the focus is still on the tab, which has nothing to describe; the panel
// showed just its "Setting" label. It shows the first setting then.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tv = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.js'), 'utf8');
const body = tv.match(/^ {2}function setPanel\(el\) \{[\s\S]*?^ {2}\}$/m)[0];

test('anything outside the list stands for the first setting', () => {
  const guard = body.split('\n').slice(0, 6).join('\n');
  assert.match(guard, /if \(!el\.closest\('\.tv-setwrap \.tv-list'\)\) el = \$\('\.tv-setwrap \.tv-list \[data-f\]', stage\(\) \|\| root\) \|\| el;/);
  // Before anything is read from it.
  assert.ok(body.indexOf("el.closest('.tv-setwrap .tv-list')") < body.indexOf('el.dataset.gset'));
});
