// Easy Setup on a phone: when a game that needs the player's own copy is installed for the first
// time, a sheet opens with what it needs and the look for it, as a PC opens its Easy Setup screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const fn = (name) => { const i = phone.indexOf(`function ${name}(`); assert.ok(i > 0, name); return phone.slice(i, phone.indexOf('\n  }\n', i)); };

// The games whose sheet opened when Kart's download finished, by the phone's own listener.
function installed(S) {
  const opened = [], none = () => {};
  const on = phone.match(/^ {2}onInstall\((\(\{ payload: p \}\) => \{[^]*?^ {2}\})\);$/m)[1];
  const auto = app.match(/^const autoInstall = .*$/m)[0];
  const listen = new Function('S', 'P', 'phases', 'buzz', 'easySheet', 'soon', 'setTimeout', `${auto} return ${on};`);
  listen(S, { on: true }, {}, none, (id) => opened.push(id), none, none)({ payload: { id: 'kart', phase: 'done' } });
  return opened;
}

test('a first install of a game that needs a copy opens the sheet, an update does not', () => {
  assert.deepEqual(installed({ library: {}, settings: {} }), ['kart']);
  assert.deepEqual(installed({ library: { kart: {} }, settings: {} }), []);
});

test('with Auto-Install off nothing opens by itself', () => {
  assert.deepEqual(installed({ library: {}, settings: { auto_install: false } }), []);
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
