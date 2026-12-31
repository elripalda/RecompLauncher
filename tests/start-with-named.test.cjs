const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fnOf = (name) => app.match(new RegExp(`^(?:window\\.${name} = )?(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

test('Start With asks for the programs the game starts, not every program in its folder', () => {
  assert.match(fnOf('loadStartWith'), /invoke\('start_with_programs', \{ id \}\)/);
  assert.doesNotMatch(fnOf('loadStartWith'), /game_programs/);
});

test('picking the program for a game the launcher can\'t place still sees every program', () => {
  assert.match(fnOf('askProgram'), /invoke\('game_programs', \{ id \}\)/);
});

test('the core has the Start With command', () => {
  const lib = fs.readFileSync(path.join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
  assert.match(lib, /game_programs, start_with_programs, game_root/);
});

test('a game Easy Setup runs has no Start With', () => {
  assert.match(app, /const startWithOffered = \(id\) => !!S\.library\[id\] && !S\.easy\.has\(id\);/);
  assert.match(fnOf('loadStartWith'), /if \(!startWithOffered\(id\)\) return \[\];/);
});

test('Start With needs two or more programs to pick from', () => {
  assert.match(app, /const startWithList = \(id\) => \(startWithOffered\(id\) && !S\.running\.has\(id\) && \(START_WITH\[id\] \|\| \[\]\)\.length > 1/);
});

test('the "…" menu has Start With at its top, as a group of the programs', () => {
  assert.match(fnOf('gameMenu'), /return \[\n\s+\.\.\.startWithItem\(id\),/);
  assert.match(fnOf('startWithItem'), /\{ label: t\('Start With'\), icon: 'play', sub: rows \}/);
  assert.match(app, /case 'start-with': return playGame\(id, \(START_WITH\[id\] \|\| \[\]\)\[Number\(el\.dataset\.k\)\]\);/);
});

test('Start With\'s rows show each program\'s path as it is, not in Title Case', () => {
  assert.match(fnOf('startWithItem'), /raw: true/);
  assert.match(fnOf('menuRows'), /const raw = i\.raw \? ' data-raw' : '';/);
  const tc = fs.readFileSync(path.join(__dirname, '../ui/titlecase.js'), 'utf8');
  assert.match(tc, /\[data-raw\]/);
});

test('the "…" menu loads the programs before it opens', () => {
  assert.match(app, /case 'menu': return openGameMenu\(el, id\);/);
  assert.match(fnOf('openGameMenu'), /await loadStartWith\(id\);\n\s+return menu\(at, gameMenu\(id\)\);/);
});

test('holding Play no longer opens Start With', () => {
  assert.doesNotMatch(app, /data-held/);
});

test('Big Picture has Start With at the top of the Options sheet, by the same rule', () => {
  assert.match(tv, /\.\.\.setupItem,\n.*\n.*\n\s+\.\.\.\(startWithList\(id\)\.length \? \[\{ label: t\('Start With'\)/);
  assert.match(tv, /case 'more': return openGameSheet\(id\);/);
});

// Runs openGameSheet of tv.js on game g's page, with the programs still being asked for.
function optionsAsked() {
  const c = vm.createContext({ isComing: () => false, S: { easy: new Set(), library: {}, setup: {} }, TV: { on: true, sheet: null, view: 'game', arg: 'g' }, opened: [], sfx: () => {}, setTimeout, loadBuilds: () => Promise.resolve(), addChangeBuild: () => {} });
  c.gameSheet = (id) => { c.opened.push(id); };
  c.loadStartWith = () => new Promise((done) => { c.answer = done; });
  vm.runInContext(tv.match(/^  function openGameSheet[^]*?^  }/m)[0], c);
  c.pending = c.openGameSheet('g');
  return c;
}

test('Big Picture\'s Options opens once the programs are there', async () => {
  const c = optionsAsked();
  assert.equal(c.opened.length, 0);
  c.answer();
  await c.pending;
  assert.deepEqual(c.opened, ['g']);
});

test('Options does not open over another page', async () => {
  const c = optionsAsked();
  c.TV.view = 'home';
  c.answer();
  await c.pending;
  assert.equal(c.opened.length, 0);
});

test('the window that asks for the program keeps the order the core gave', () => {
  const c = vm.createContext({ $$: () => [], esc: String, t: String, tf: String, modal: (html) => { c.html = html; } });
  vm.runInContext(fnOf('confirmProgram'), c);
  c.confirmProgram('g', 'Hopper', ['C:\\g\\Dispatch.exe', 'C:\\g\\gfxhost.exe']);
  assert.match(c.html, /aria-checked="true" data-x="cp" data-i="0"><b>Dispatch\.exe/);
});
