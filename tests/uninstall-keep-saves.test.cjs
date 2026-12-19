const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js');

// A function declaration out of a file, by name.
function fn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  // The body's brace, after the parameters (which can hold a { … } default of their own).
  let i = src.indexOf(') {', start) + 2, depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}

test('the desktop uninstall keeps a copy of the saves unless its switch is turned off', () => {
  const u = fn(app, 'confirmUninstall');
  assert.match(u, /<input type="checkbox" class="sw" role="switch" id="u-keep" checked>/);
  assert.match(u, /keep = !!\(\$\('#u-keep', s\) \|\| \{\}\)\.checked/);
  assert.match(u, /await uninstallNow\(id, del, keep\);/);
});

test('the desktop keep-saves tick is off while the folder stays', () => {
  const u = fn(app, 'confirmUninstall');
  assert.match(u, /delBox\.addEventListener\('change', \(\) => \{ keepBox\.disabled = !delBox\.checked; \}\)/);
});

// uninstallNow as it runs, with the core (invoke) answered by the test: `answer` is what
// uninstall gives back, or an Error it fails with.
function uninstalling(answer) {
  const calls = [], toasts = [];
  const S = { library: { hookshot: { id: 'hookshot', name: 'Hookshot' } }, uninstalling: new Set(), updates: {} };
  const c = vm.createContext({
    S, calls, toasts, window: {},
    t: (x) => x,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)),
    render: () => {}, refreshState: async () => {}, keepOut: async () => {},
    toast: (s) => toasts.push(s),
    fail: (e) => toasts.push(String(e.message)),
    invoke: async (cmd, args) => {
      calls.push([cmd, { ...args }, S.uninstalling.has(args.id)]);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  vm.runInContext('async ' + fn(app, 'uninstallNow'), c);
  return c;
}

test('uninstalling with the saves kept asks the core to keep them', async () => {
  const c = uninstalling({ saves_kept: true });
  await c.uninstallNow('hookshot', true, true);
  assert.deepEqual(c.calls.map(([cmd, args]) => [cmd, args]), [['uninstall', { id: 'hookshot', deleteFiles: true, keepSaves: true }]]);
});

test('uninstalling with the saves switch off asks the core not to keep them', async () => {
  const c = uninstalling({});
  await c.uninstallNow('hookshot', true, false);
  assert.deepEqual(c.calls[0][1], { id: 'hookshot', deleteFiles: true, keepSaves: false });
});

test('the desktop says where the saves went', async () => {
  const c = uninstalling({ saves_kept: true });
  await c.uninstallNow('hookshot', true, true);
  assert.ok(c.toasts.includes('A copy of its saves is kept. Install it again and put them back from its Saves tab.'));
});

test('the desktop says why the folder stayed', async () => {
  const c = uninstalling({ kept: true, saves_stuck: true, path: '/games/Hookshot' });
  await c.uninstallNow('hookshot', true, true);
  assert.ok(c.toasts.includes('Hookshot is uninstalled, but its folder stayed: a copy of its saves couldn\'t be made first. It\'s in /games/Hookshot.'));
});

test('a failed uninstall says why, and the game is no longer marked as uninstalling', async () => {
  const c = uninstalling(new Error('A file is in use.'));
  assert.equal(await c.uninstallNow('hookshot', true, true), null);
  assert.ok(c.toasts.includes('A file is in use.'));
  assert.equal(c.S.uninstalling.size, 0);
});

test('an uninstall that worked is no longer marked as uninstalling', async () => {
  const c = uninstalling({});
  assert.deepEqual({ ...(await c.uninstallNow('hookshot', true, true)) }, {});
  assert.equal(c.calls[0][2], true);
  assert.equal(c.S.uninstalling.size, 0);
});

test('Big Picture offers the same: delete keeping a copy, or delete the saves too', () => {
  const u = fn(tv, 'tvUninstall');
  assert.match(u, /const run = \(del, keep = true\) =>/);
  assert.match(u, /invoke\('uninstall', \{ id, deleteFiles: del, keepSaves: keep \}\)/);
  assert.match(u, /label: t\('Uninstall and delete its folder'\), sub: tf\('\{path\}\. A copy of its saves is kept first\.'/);
  assert.match(u, /label: t\('Delete its folder and its saves'\)[^\n]*run: run\(true, false\)/);
  assert.match(u, /if \(r\.saves_kept\) toast\(/);
  assert.match(u, /r\.saves_stuck/);
});

test('every new uninstall text is in every language', () => {
  const texts = [
    'Keep a copy of its saves first, to put back if you install it again',
    "{name} is uninstalled, but its folder stayed: a copy of its saves couldn't be made first. It's in {path}.",
    'A copy of its saves is kept. Install it again and put them back from its Saves tab.',
    '{path}. A copy of its saves is kept first.',
    'Delete its folder and its saves',
  ];
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of texts) assert.ok(d[s], `${f}: ${s}`);
  }
});

test('a game being uninstalled says so, ahead of anything else it could show', () => {
  const st = fn(app, 'status');
  assert.match(st, /if \(S\.uninstalling\.has\(rid\)\) return 'uninstalling';/);
  assert.match(fn(app, 'actions'), /case 'uninstalling': return `<div class="prog"><div class="track busy">/);
});

test('the desktop uninstall runs once, however many times it is pressed', () => {
  assert.match(fn(app, 'confirmUninstall'), /if \(!g \|\| S\.uninstalling\.has\(id\)\) return;/);
});

test('pressing uninstall again while it runs does nothing', async () => {
  const c = uninstalling({});
  const first = c.uninstallNow('hookshot', true, true);
  assert.equal(await c.uninstallNow('hookshot', true, true), null);
  await first;
  assert.equal(c.calls.length, 1);
});

test('the desktop hides its Uninstall buttons while it runs', () => {
  assert.match(fn(app, 'gameMenu'), /\.\.\.\(g && st !== 'uninstalling' \? \['-', \{ act: 'uninstall'/);
  assert.match(fn(app, 'manageTab'), /S\.uninstalling\.has\(id\) \? `<button type="button" class="btn danger" disabled>/);
});

test('Big Picture uninstall runs once too, and says so on its button', () => {
  const u = fn(tv, 'tvUninstall');
  assert.match(u, /if \(!g \|\| S\.uninstalling\.has\(id\)\) return;/);
  assert.match(u, /S\.uninstalling\.add\(id\);\n\s+draw\(true\);/);
  assert.match(fn(tv, 'mainButton'), /case 'uninstalling': return `<button type="button" class="tv-btn" data-f data-key="\$\{key\}" disabled>/);
});

test('Uninstalling… is in every language', () => {
  const dir = path.join(__dirname, '../ui/i18n');
  // en-GB and fr-CA only hold what differs from English and French.
  const overlays = ['en-GB.json', 'fr-CA.json'];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !overlays.includes(x))) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(d['Uninstalling…'], f);
  }
});
