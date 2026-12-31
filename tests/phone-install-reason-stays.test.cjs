// The phone layout: why a game's install or update didn't go through stays on its page, with Try
// Again, instead of only in a message that's gone after a few seconds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const src = phone.match(/^ {2}function failBox\([^]*?^ {2}}/m)[0];

const parentId = (id) => String(id).split('/')[0];
function box(st, recent, id = 'game') {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const c = vm.createContext({ S: { recent }, stateOf: () => st, t: (s) => s, esc, ic: () => '', parentId });
  return vm.runInContext(`${src}\nfailBox({ id: '${id}' })`, c);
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

test('a game inside a recomp says why its recomp did not install, and tries its own page again', () => {
  assert.match(box('update', failed, 'game/two'), /enough space[^]*data-act="update" data-id="game\/two">Try Again/);
});

test("a message is text, whatever is in it", () => {
  assert.match(box('get', [{ id: 'game', phase: 'error', msg: '<b>x' }]), /&lt;b>x/);
});

test('the game page of the phone\'s Big Picture has it, with the note about the version', () => {
  const none = () => '';
  const c = vm.createContext({
    S: { library: {} }, GENRES: {}, t: (s) => s, tf: (s) => s, esc: String, conMark: none, basedGame: none, stateOf: none, logoOf: none, devName: none, playedFor: none, sizeOf: none, scoreNow: none, playBox: none, ctaHTML: none,
    failBox: () => 'WHY IT FAILED', noticeBox: () => 'VERSION NOTE',
  });
  vm.runInContext(phone.match(/^  function bpInfo\([^]*?^  }/m)[0], c);
  const a = { id: 'game', name: 'Game' };
  assert.match(c.bpInfo(a, true), /WHY IT FAILED[^]*VERSION NOTE/);
  assert.doesNotMatch(c.bpInfo(a), /WHY IT FAILED|VERSION NOTE/);
});

test('both phone pages have it, and it follows the install', () => {
  assert.match(phone, /data-failed="\$\{id\}">\$\{failBox\(a\)\}/);
  // The page's own refresh, on a page that has the game's box.
  const line = phone.match(/^ {4}for \(const box of root\.querySelectorAll\('\[data-failed\]'\)\).*$/m)[0];
  const b = { dataset: { failed: 'game' }, html: '' };
  const shown = (st, recent) => {
    const c = vm.createContext({ S: { recent }, stateOf: () => st, t: (s) => s, esc: String, ic: () => '', parentId, appOf: (id) => ({ id }), paint: (el, h) => { el.html = h; }, root: { querySelectorAll: () => [b] } });
    vm.runInContext(`${src}\n${line}`, c);
    return b.html;
  };
  assert.match(shown('get', failed), /enough space/);
  assert.equal(shown('busy', failed), '');
});
