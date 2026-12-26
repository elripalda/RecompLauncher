// The phone layout: why a game's install or update didn't go through stays on its page, with Try
// Again, instead of only in a message that's gone after a few seconds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const src = phone.match(/^ {2}function failBox\([^]*?^ {2}}/m)[0];

function box(st, recent) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const c = vm.createContext({ S: { recent }, stateOf: () => st, t: (s) => s, esc, ic: () => '' });
  return vm.runInContext(`${src}\nfailBox({ id: 'game' })`, c);
}
const failed = [{ id: 'game', phase: 'error', msg: "There isn't enough space on this device." }];

test('the reason is on the page, with Try Again for what was tried', () => {
  assert.match(box('get', failed), /enough space on this device\.[^]*data-act="install" data-id="game">Try Again/);
  assert.match(box('update', failed), /data-act="update" data-id="game">Try Again/);
  // Another version picked for a game that's up to date: the reason, and Updates to pick again.
  assert.match(box('installed', failed), /enough space/);
  assert.doesNotMatch(box('installed', failed), /<button/);
});

test('it goes once the game is tried again, and is never another game\'s', () => {
  for (const st of ['busy', 'paused', 'uninstalling', 'running', 'soon', 'nobuild']) assert.equal(box(st, failed), '');
  assert.equal(box('installed', [{ id: 'game', phase: 'done' }]), '');
  assert.equal(box('get', [{ id: 'other', phase: 'error', msg: 'No.' }]), '');
  assert.equal(box('get', []), '');
});

test("a message is text, whatever is in it", () => {
  assert.match(box('get', [{ id: 'game', phase: 'error', msg: '<b>x' }]), /&lt;b>x/);
});

test('both phone pages have it, and it follows the install', () => {
  assert.match(phone, /data-failed="\$\{id\}">\$\{failBox\(a\)\}/);
  assert.match(phone, /\$\{full \? failBox\(a\) : ''\}/);
  assert.match(phone, /querySelectorAll\('\[data-failed\]'\)/);
});
