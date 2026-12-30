const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

// The launcher's own update didn't go in: said on the desktop and in Big Picture alike, with
// app.js's updateFailedModal and account.js's ask run as they are.
const read = (f) => readFileSync(join(__dirname, '../ui', f), 'utf8');
const cut = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const app = read('app.js'), account = read('account.js');
const code = [cut(app, 'updateFailedSaid'), cut(app, 'updateFailedModal'), cut(account, 'ask')].join('\n');

function load({ os = 'windows', tv = true, pick = -1, open = false, starting = false } = {}) {
  const seen = { sheets: [], windows: [], later: [], calls: [] };
  const window = {
    tvWhere: () => ({ starting }),
    tvAsk: async (title, items, head) => { seen.sheets.push({ title, head, labels: Array.from(items, (x) => x.label) }); return pick; },
  };
  const ctx = {
    S: { os, version: '1.0' }, window, inTV: () => tv, seen,
    $: () => (open ? {} : null), setTimeout: (f) => seen.later.push(f),
    askDesk: async (title, text, buttons) => { seen.windows.push({ title, labels: Array.from(buttons, (b) => b.label) }); return pick < 0 ? null : buttons[pick].v; },
    esc: String, t: String, tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]), verName: String,
    renderSide() {}, fail() {}, selfUpdate: () => seen.calls.push('selfUpdate'),
    updateAsking: async (cmd) => seen.calls.push(cmd),
  };
  runInNewContext(`${code}\nthis.updateFailedModal = updateFailedModal;`, ctx);
  return { seen, ctx, say: ctx.updateFailedModal };
}

test('Big Picture says that the update did not go in, and how to go on', async () => {
  const { seen, say } = load();
  await say({ to: '2.0', there: true });
  assert.equal(seen.sheets.length, 1);
  assert.equal(seen.sheets[0].title, "The Update Didn't Install");
  assert.match(seen.sheets[0].head, /RecompLauncher 2\.0 was downloaded, but it didn't install, so this is still 1\.0/);
  assert.deepEqual(seen.sheets[0].labels, ['Run the Installer', 'Not Now']);
  assert.deepEqual(seen.calls, []);
});

test('its first button runs the installer that is still there', async () => {
  const { seen, say } = load({ pick: 0 });
  await say({ to: '2.0', there: true });
  assert.deepEqual(seen.calls, ['update_retry']);
});

test('on Linux and a Mac its first button downloads the update again', async () => {
  for (const os of ['linux', 'macos']) {
    const { seen, say } = load({ os, pick: 0 });
    await say({ to: '2.0', there: false });
    assert.deepEqual(seen.sheets[0].labels, ['Try Again', 'Not Now']);
    assert.deepEqual(seen.calls, ['selfUpdate']);
  }
});

test('an update file that is wrong offers nothing to run', async () => {
  const { seen, say } = load({ pick: 0 });
  await say({ to: '2.0', there: true, bad: true });
  assert.deepEqual(seen.sheets[0].labels, ['OK']);
  assert.deepEqual(seen.calls, []);
});

test('it waits until Big Picture has started and nothing else is open', async () => {
  for (const busy of [{ starting: true }, { open: true }]) {
    const { seen, say } = load(busy);
    await say({ to: '2.0', there: true });
    assert.equal(seen.sheets.length, 0);
    assert.equal(seen.later.length, 1);
  }
});

test('the desktop says the same in a window', async () => {
  const { seen, say } = load({ tv: false });
  await say({ to: '2.0', there: true });
  assert.equal(seen.sheets.length, 0);
  assert.deepEqual(seen.windows[0], { title: "The Update Didn't Install", labels: ['Not Now', 'Run the Installer'] });
});
