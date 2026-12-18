// After the download the bar only moves back and forth: the line under it says which step the core
// is on (unpacking, moving or swapping the files, putting settings back, removing the old files).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const src = app.match(/^function unpackStep\([^]*?^}/m)[0];
const t = (s) => s;
const unpackStep = new Function('t', `${src}; return unpackStep;`)(t);

test('unpacking the download says so', () => {
  assert.equal(unpackStep('unpack'), 'Unpacking the download');
});

test('a new install says its files are moving into the game folder', () => {
  assert.equal(unpackStep('place'), 'Moving the files into the game folder');
});

test('an update says its new files are swapped in', () => {
  assert.equal(unpackStep('swap'), 'Swapping in the new files');
});

test('putting the player settings back says so', () => {
  assert.equal(unpackStep('settings'), 'Putting your settings back');
});

test('removing the old version says so', () => {
  assert.equal(unpackStep('tidy'), 'Removing the old version\'s files');
});

test('an unpack without a step (a plugin, GE-Proton) keeps the short word', () => {
  assert.equal(unpackStep(undefined), 'Unpacking');
});

test('every step text has a translation in every language file', () => {
  const dir = path.join(__dirname, '../ui/i18n');
  const keys = ['unpack', 'place', 'swap', 'settings', 'tidy'].map(unpackStep);
  for (const f of fs.readdirSync(dir)) {
    if (f === 'en-GB.json' || f === 'fr-CA.json') continue;
    const lang = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const k of keys) assert.ok(lang[k], `${f}: ${k}`);
  }
});
