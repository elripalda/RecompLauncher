// Easy Setup on a phone: when a game that needs the player's own copy is installed for the first
// time, a sheet opens with what it needs and the look for it, as a PC opens its Easy Setup screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const fn = (name) => { const i = phone.indexOf(`function ${name}(`); assert.ok(i > 0, name); return phone.slice(i, phone.indexOf('\n  }\n', i)); };

test('a first install of a game that needs a copy opens the sheet, an update does not', () => {
  const on = phone.slice(phone.indexOf("onInstall(({ payload: p })"), phone.indexOf("T.event.listen('game'"));
  assert.match(on, /if \(!S\.library\[p\.id\] && !P\.sheet\) easySheet\(p\.id\);/);
});

test('the sheet is for games that need a copy, and looks for it', () => {
  const s = fn('easySheet');
  assert.match(s, /if \(!a \|\| !needsCopy\(a\)\) return;/);
  assert.match(s, /copyWant\(\);/);
  assert.match(s, /t\('Easy Setup'\)/);
  assert.match(s, /<div data-easy="\$\{esc\(a\.id\)\}">\$\{copyBox\(a\)\}<\/div>/);
  assert.match(s, /class="ph-btn pri wide ph-press" data-close="1" data-act="play"/);
  assert.match(s, /t\('Not Now'\)/);
});

test('it follows the look as it goes, and forgets the game once closed', () => {
  assert.match(fn('easyPaint'), /if \(a\) paint\(box, copyBox\(a\)\);/);
  assert.match(fn('refresh'), /easyPaint\(\);\s*drawMini\(\);/);
  assert.match(fn('closeSheet'), /P\.easy = '';/);
});
