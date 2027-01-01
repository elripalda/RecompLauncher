const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ADDED = require('./added-games.cjs');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js');
const ownApp = vm.runInNewContext(`${app.match(/^const ownApp = .*$/m)[0]} ownApp`);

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

// The uninstall window as it opens, with the core saying whether a copy of the saves can be kept
// (or an Error it fails with). Small stand-ins for the window's own parts.
async function asking(can) {
  const el = () => ({ checked: true, disabled: false, hidden: false, innerHTML: '', on: {}, addEventListener(k, f) { (this.on[k] = this.on[k] || []).push(f); }, focus() {}, change(v) { this.checked = v; for (const f of this.on.change) f(); } });
  const parts = { '#u-del': el(), '#u-keep': el(), '#u-saves': el(), '[data-x="yes"]': el(), '[data-x="no"]': el() };
  let answer;
  const c = vm.createContext({
    S: { library: { hookshot: { id: 'hookshot', name: 'Hookshot', path: '/games/Hookshot' } }, jobs: {}, uninstalling: new Set() },
    parentId: (x) => x, hasGames: () => false, gamesOf: () => [], staysInLibrary: () => false, ownFolder: () => true,
    t: (x) => x, tf: (x) => x, esc: (x) => x, $: (q) => parts[q],
    document: { createElement: () => el(), body: { append() {} } },
    invoke: (cmd) => { assert.equal(cmd, 'uninstall_keeps_saves'); return new Promise((ok, no) => { answer = () => (can instanceof Error ? no(can) : ok(can)); }); },
  });
  vm.runInContext(`${app.match(/^const savesNotKept = .*$/m)[0]}\nasync ${fn(app, 'keepsSaves')}\n${ADDED}${fn(app, 'gamesGoToo')}\n${fn(app, 'confirmUninstall')}`, c);
  c.confirmUninstall('hookshot');
  const waited = parts['[data-x="yes"]'].disabled;
  answer();
  await new Promise((r) => setImmediate(r));
  return { waited, yes: parts['[data-x="yes"]'], del: parts['#u-del'], saves: parts['#u-saves'] };
}

test('when no copy of the saves can be kept, the window says they go before Uninstall can be pressed', async () => {
  const w = await asking(false);
  assert.equal(w.waited, true);
  assert.equal(w.yes.disabled, false);
  assert.match(w.saves.innerHTML, /any saves in its folder are deleted with it/);
  assert.match(w.saves.innerHTML, /press Pick a Folder/);
  assert.doesNotMatch(w.saves.innerHTML, /u-keep/);
  // Its folder stays: nothing is lost, so there is nothing to warn about.
  w.del.change(false);
  assert.equal(w.saves.hidden, true);
  w.del.change(true);
  assert.equal(w.saves.hidden, false);
});

test('when a copy can be kept, or the core cannot say, the window keeps offering it', async () => {
  for (const can of [true, new Error('no')]) {
    const w = await asking(can);
    assert.equal(w.yes.disabled, false);
    assert.equal(w.saves.innerHTML, '');
  }
});

// What Big Picture offers, with the core's answer.
async function tvAsking(can, on = true, { id = 'hookshot', games = [] } = {}) {
  let shown;
  const asked = [];
  const c = vm.createContext({
    ownApp, TV: { on, sheet: null },
    S: { library: { hookshot: { id: 'hookshot', name: 'Hookshot', path: '/games/Hookshot' } }, jobs: {}, uninstalling: new Set(), running: new Set() },
    parentId: (x) => x.split('--')[0], hasGames: () => games.length > 0, gamesOf: () => games, ownFolder: () => true, folderPicks: () => null, picksGoToo: () => '', staysInLibrary: () => false, t: (x) => x, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)), esc: (x) => x,
    invoke: async () => can,
    draw() {}, uninstallNow: async (...args) => { asked.push(args); return {}; },
    sheet: (title, items, cls, head) => { shown = { labels: Array.from(items, (x) => x.label), head, asked, pick: (label) => items.find((x) => x.label === label).run() }; },
  });
  vm.runInContext(`${app.match(/^const savesNotKept = .*$/m)[0]}\nasync ${fn(app, 'keepsSaves')}\n${ADDED}${fn(app, 'gamesGoToo')}\nasync ${fn(tv, 'tvUninstall')}`, c);
  await c.tvUninstall(id);
  return shown;
}

test('Big Picture does not offer a copy of the saves that cannot be made, and says so', async () => {
  const no = await tvAsking(false);
  assert.deepEqual(no.labels, ['Keep it', 'Delete its folder and its saves', 'Uninstall, keep its folder']);
  assert.match(no.head, /No copy of its saves can be kept/);
  const yes = await tvAsking(true);
  assert.equal(await tvAsking(false, false), undefined, 'Big Picture closed before the core answered');
  assert.deepEqual(yes.labels, ['Keep it', 'Uninstall and delete its folder', 'Delete its folder and its saves', 'Uninstall, keep its folder']);
});

// uninstallNow as it runs, with the core (invoke) answered by the test: `answer` is what
// uninstall gives back, or an Error it fails with.
function uninstalling(answer) {
  const calls = [], toasts = [];
  const S = { library: { hookshot: { id: 'hookshot', name: 'Hookshot' } }, jobs: {}, uninstalling: new Set(), updates: {} };
  const c = vm.createContext({
    S, calls, toasts, window: {}, ownApp: () => false,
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
  vm.runInContext(fn(app, 'sayUninstalled') + '\nasync ' + fn(app, 'uninstallNow'), c);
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

test('Big Picture uninstalls the way the picked line says', async () => {
  const s = await tvAsking(true);
  await s.pick('Uninstall and delete its folder');
  await s.pick('Delete its folder and its saves');
  await s.pick('Uninstall, keep its folder');
  assert.deepEqual(s.asked, [['hookshot', true, true], ['hookshot', true, false], ['hookshot', false, true]]);
});

test('every new uninstall text is in every language', () => {
  const texts = [
    'Keep a copy of its saves first, to put back if you install it again',
    "{name} is uninstalled, but its folder stayed: a copy of its saves couldn't be made first. It's in {path}.",
    'A copy of its saves is kept. Install it again and put them back from its Saves tab.',
    '{path}. A copy of its saves is kept first.',
    'Delete its folder and its saves',
    'No copy of its saves can be kept, so any saves in its folder are deleted with it.',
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
  assert.match(fn(app, 'gameMenu'), /\.\.\.\(g && !g\.playerFile && canUninstall\(id\) \? \['-', \{ act: 'uninstall'/);
  assert.match(fn(app, 'manageTab'), /S\.uninstalling\.has\(id\) \? `<button type="button" class="btn danger" disabled>/);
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

test('Big Picture says that every game of a recomp goes, from the page of one of them too', async () => {
  const games = [{ name: 'Wander' }, { name: 'Ledge' }];
  const { head } = await tvAsking(true, true, { id: 'hookshot--ledge', games });
  assert.match(head, /Its 2 games are uninstalled with it: Wander, Ledge\./);
});

test('Big Picture asks before the player\'s own Android app leaves the Library, since Android doesn\'t', async () => {
  const asked = [], sheets = [];
  const id = 'android:com.example.game';
  const c = vm.createContext({
    ownApp, TV: { on: true, sheet: null }, S: { os: 'android', library: { [id]: { id, name: 'My Game' } }, jobs: {}, uninstalling: new Set(), running: new Set() },
    t: (s) => s, parentId: (x) => x, draw() {}, uninstallNow: async (...args) => { asked.push(args); return {}; },
    sheet: (title, items) => sheets.push([title, items]),
  });
  vm.runInContext(`async ${fn(tv, 'tvUninstall')}`, c);
  await c.tvUninstall(id);
  assert.deepEqual(asked, []);
  const [[title, items]] = sheets;
  assert.deepEqual([title, ...items.map((x) => x.label)], ['My Game', 'Keep it', 'Remove From Library']);
  await items[0].run();
  assert.deepEqual(asked, []);
  await items[1].run();
  assert.deepEqual(asked, [[id, false, false]]);
});

test('Big Picture on Android leaves the question to Android, and promises no copy of the saves', async () => {
  const asked = [];
  const c = vm.createContext({
    ownApp, TV: { on: true, sheet: null }, S: { os: 'android', library: { hookshot: { id: 'hookshot', name: 'Hookshot' } }, jobs: {}, uninstalling: new Set(), running: new Set() },
    parentId: (x) => x, draw() {}, uninstallNow: async (...args) => { asked.push(args); return {}; },
    sheet: () => assert.fail('no sheet of its own'),
  });
  vm.runInContext(`async ${fn(tv, 'tvUninstall')}`, c);
  await c.tvUninstall('hookshot');
  assert.deepEqual(asked, [['hookshot', false, false]]);
});

// A game uninstalled in Big Picture (Android's way, without a sheet), with the player on the page `at`
// once it's gone. -> the page they're on then, and the pages B goes back to.
async function uninstalledFrom(at, game) {
  const c = vm.createContext({
    TV: { on: true, sheet: null, back: [{ view: 'home', arg: null }, { view: 'library', arg: null }, { view: 'game', arg: 'mine' }], ...at },
    S: { os: 'android', library: { mine: { id: 'mine', ...game } }, jobs: {}, uninstalling: new Set(), running: new Set() },
    ownApp, parentId: (x) => x, draw() {}, uninstallNow: async () => ({}),
  });
  const views = tv.match(/^  const GAMEVIEWS = .*$/m)[0];
  vm.runInContext(`${views}\n${fn(tv, 'leaveGone')}\nasync ${fn(tv, 'tvUninstall')}`, c);
  await c.tvUninstall('mine');
  return { page: [c.TV.view, c.TV.arg], back: c.TV.back.map((b) => b.view) };
}

test('Big Picture goes to the Library when the game of the page has no page any more', async () => {
  for (const view of ['game', 'gsettings']) assert.deepEqual(await uninstalledFrom({ view, arg: 'mine' }, { added_by: 'me' }), { page: ['library', null], back: ['home'] });
});

test('Big Picture stays on a page the player went to meanwhile', async () => {
  assert.deepEqual(await uninstalledFrom({ view: 'home', arg: null }, { added_by: 'me' }), { page: ['home', null], back: ['home', 'library'] });
});

test('Big Picture stays on the page of a game the catalog knows', async () => {
  assert.deepEqual(await uninstalledFrom({ view: 'game', arg: 'mine' }, {}), { page: ['game', 'mine'], back: ['home', 'library', 'game'] });
});
