const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '../ui/app.css'), 'utf8').replace(/\/\*[^]*?\*\//g, '');

// The last rule for each selector wins, so look at the final word on the picked item's box-shadow.
const last = (sel) => {
  const re = /([^{}]+)\{([^{}]*)\}/g; let m, out = null;
  while ((m = re.exec(css))) if (m[1].split(',').map((s) => s.trim()).includes(sel) && /box-shadow/.test(m[2])) out = m[2];
  return out;
};

test('the picked Settings item has no bar on its left, like the sidebar', () => {
  assert.match(last('.set-tab.on'), /box-shadow:none/);
  assert.match(last('.nav.on'), /box-shadow:none/);
});
