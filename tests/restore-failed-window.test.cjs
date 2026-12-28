const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

// A save restore that didn't happen is said in a window with one OK button (account.js
// restoreSave and its failedWindow), on the desktop and in Big Picture alike; a restore that
// worked is a toast.
const account = readFileSync(join(__dirname, '../ui/account.js'), 'utf8');
const between = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const askSrc = between(account, 'async function ask(', 'async function beforePlay(');
const restoreSrc = between(account, '// Puts a save copy back,', 'async function pickCloudSave(');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NOT_KEPT = 'The existing save could not be backed up. It was kept in place.';
const WHY = 'C:\\Saves\\backups: Access is denied. (os error 5)';

// The desktop's window: what it shows, and its buttons pressed by data-x as a click would.
function desktop() {
  const seen = { toasts: [], windows: [] };
  let observer = null;
  const modal = (html, onClick, title) => {
    const box = { isConnected: true, querySelector: () => null };
    const close = () => { box.isConnected = false; observer(); };
    seen.windows.push({ html, title, press: (x) => onClick({ dataset: { x } }, close) });
    return box;
  };
  class MutationObserver {
    constructor(cb) { this.cb = cb; }
    observe() { observer = () => this.cb([], this); }
    disconnect() {}
  }
  return { seen, context: { modal, MutationObserver, document: { body: {} }, inTV: () => false } };
}

function load(context, restore) {
  const seen = context.seen;
  const calls = [];
  const invoke = async (cmd, args) => { calls.push([cmd, args]); return restore(); };
  const toast = (m) => seen.toasts.push(m);
  const { restoreSave, failedWindow } = runInNewContext(`${askSrc}\n${restoreSrc}\n({ restoreSave, failedWindow })`, { ...context, invoke, toast, t: String, N_: String, esc });
  return { calls, restoreSave, failedWindow };
}

test('a restore that fails opens a window with the reason under it and an OK button', async () => {
  const { seen, context } = desktop();
  const { restoreSave } = load({ ...context, seen }, async () => { throw `${NOT_KEPT}\n${WHY}`; });
  const done = restoreSave('g', null, '3');
  await new Promise((r) => setImmediate(r));
  assert.equal(seen.windows.length, 1);
  const w = seen.windows[0];
  assert.equal(w.title, 'Save Not Restored');
  assert.match(w.html, /<h2>Save Not Restored<\/h2>/);
  assert.ok(w.html.includes(`<p>${esc(NOT_KEPT)}</p>`));
  assert.ok(w.html.includes(`<p class="muted">${esc(WHY)}</p>`));
  assert.match(w.html, /<button type="button" class="btn main" data-x="b0">OK<\/button>/);
  assert.equal((w.html.match(/<button/g) || []).length, 1);
  w.press('b0');
  await done;
  assert.deepEqual(seen.toasts, []);
});

test('OK only closes the window: the restore isn\'t tried again', async () => {
  const { seen, context } = desktop();
  const { calls, restoreSave } = load({ ...context, seen }, async () => { throw new Error(`${NOT_KEPT}\n${WHY}`); });
  const done = restoreSave('g', 'copy.zip', null);
  await new Promise((r) => setImmediate(r));
  seen.windows[0].press('b0');
  await done;
  assert.equal(JSON.stringify(calls), JSON.stringify([['saves_restore', { id: 'g', name: 'copy.zip', v: null }]]));
});

test('a restore that works says so in a toast, with no window', async () => {
  const { seen, context } = desktop();
  const { restoreSave } = load({ ...context, seen }, async () => 1);
  await restoreSave('g', null, '3');
  assert.deepEqual(seen.toasts, ['That save is back in place.']);
  assert.deepEqual(seen.windows, []);
});

test('Big Picture shows the same window as its own sheet, with one OK', async () => {
  const seen = { toasts: [], windows: [] };
  const tvAsk = async (title, items, head) => { seen.windows.push({ title, items, head }); return 0; };
  const { restoreSave } = load({ seen, inTV: () => true, window: { tvAsk } }, async () => { throw `${NOT_KEPT}\n${WHY}`; });
  await restoreSave('g', null, '3');
  assert.equal(seen.windows.length, 1);
  const w = seen.windows[0];
  assert.equal(w.title, 'Save Not Restored');
  assert.equal(w.items.length, 1);
  assert.equal(w.items[0].label, 'OK');
  assert.ok(w.head.includes(`<p class="tv-sreq-p">${esc(NOT_KEPT)}</p>`));
  assert.ok(w.head.includes(`<p class="tv-sreq-p dim">${esc(WHY)}</p>`));
  assert.deepEqual(seen.toasts, []);
});

test('the failed window shows the title it is given, for other things that did not happen', async () => {
  const { seen, context } = desktop();
  const { failedWindow } = load({ ...context, seen }, async () => 1);
  const done = failedWindow('Something Not Done', `${NOT_KEPT}\n${WHY}`);
  seen.windows[0].press('b0');
  await done;
  assert.equal(seen.windows[0].title, 'Something Not Done');
  assert.ok(seen.windows[0].html.includes(`<p class="muted">${esc(WHY)}</p>`));
});
