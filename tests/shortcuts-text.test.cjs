const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = path.join(__dirname, '../ui/i18n');
const rust = fs.readFileSync(path.join(__dirname, '../src-tauri/src/shortcuts.rs'), 'utf8');

test('moving shortcuts says why the old ones stay, in every language', () => {
  const key = "The new shortcuts didn't show up, so the old ones stay.";
  assert.ok(rust.includes(`"${key}"`));
  for (const f of fs.readdirSync(i18n).filter((x) => x.endsWith('.json'))) {
    const lang = JSON.parse(fs.readFileSync(path.join(i18n, f), 'utf8'));
    assert.ok(lang[key], f);
  }
});
