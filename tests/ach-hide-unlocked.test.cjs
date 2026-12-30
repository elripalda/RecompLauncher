// A game's Achievements tab: Hide Unlocked shows only the achievements still to get, kept for every game.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ach = fs.readFileSync(path.join(__dirname, '../ui/achievements.js'), 'utf8').replace(/\r\n/g, '\n');

test('the switch shows once something is unlocked, and is the player\'s saved choice', () => {
  assert.match(ach, /\$\{got \? `<div class="set-row"[^`]*Hide Unlocked/);
  assert.match(ach, /const hideGot = !!\(\(S\.settings\.ui \|\| \{\}\)\.ach_hide_got\);/);
  assert.match(ach, /k === 'hide-got'\) \{\n\s+const on = b\.getAttribute\('aria-checked'\) !== 'true';\n\s+await saveUi\(\{ ach_hide_got: on \}, true\);/);
});

test('with it on, only the ones still to get are listed, and a note when none are left', () => {
  assert.match(ach, /const need = hideGot \? main\.filter\(\(x\) => !has\(x\)\) : main;/);
  assert.match(ach, /need\.map\(\(x\) => row\(x, d\)\)/);
  assert.match(ach, /You have every achievement here\. Turn off Hide Unlocked to see them\./);
});
