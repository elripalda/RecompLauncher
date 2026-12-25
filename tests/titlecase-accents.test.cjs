// A word with an accent is one word: "España" stays "España", not "EspañA" (the "a" after the ñ was
// read as a word of its own and capitalised).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const titleCase = () => {
  const src = fs.readFileSync(path.join(__dirname, '../ui/titlecase.js'), 'utf8');
  const window = {};
  const document = { body: null, documentElement: { lang: 'en' }, addEventListener() {} };
  vm.runInNewContext(src, { window, document, MutationObserver: class { observe() {} } });
  return window.titleCase;
};

test('language names keep their own letters', () => {
  const tc = titleCase();
  assert.equal(tc('Español (España)'), 'Español (España)');
  assert.equal(tc('Español (Latinoamérica)'), 'Español (Latinoamérica)');
  assert.equal(tc('Português (Brasil)'), 'Português (Brasil)');
  assert.equal(tc('Français'), 'Français');
});

test('a word with an accent made of two characters stays whole', () => {
  assert.equal(titleCase()('España'), 'España');
});

test('English words around them are still in Title Case', () => {
  assert.equal(titleCase()('show in Español'), 'Show in Español');
  assert.equal(titleCase()('open its folder'), 'Open Its Folder');
});
