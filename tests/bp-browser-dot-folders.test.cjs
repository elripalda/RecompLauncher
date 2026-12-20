// Big Picture's file browser lists ~/.local, ~/.config, ~/.var and ~/.steam so saves inside them can be
// reached. Its Options menu (Y) doesn't offer Cut or Copy on them: moving ~/.local pulls Steam out
// from under itself, and copying it copies a whole Steam library. Folders inside them keep both.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.js'), 'utf8');
const tbDraw = tv.match(/^ {2}function tbDraw\([^]*?^ {2}}/m)[0];

// The keys of the Options menu tbDraw draws for the entry at `focused`, in /home/u.
function optionsFor(focused) {
  const el = { innerHTML: '' };
  const entries = [{ name: '.local', path: '/home/u/.local', dir: true }, { name: 'Games', path: '/home/u/Games', dir: true }];
  const c = vm.createContext({
    TB: { el, opts: {}, places: { games: [], quick: [], drives: [], library: [] }, list: { entries, parent: '/home' }, games: {}, path: '/home/u', menu: { path: focused, back: '' } },
    TV: {},
    $: () => null, $$: () => [], CSS: { escape: String },
    esc: String, t: String, tf: String, svg: () => '', fmtB: String, hints: () => '',
    fbPins: () => [], fbTakes: () => true, fbProgramBundle: () => false,
    focus() {}, focused: () => null, railFor() {}, requestAnimationFrame() {},
  });
  vm.runInContext(`${tbDraw}\ntbDraw();`, c);
  return [...el.innerHTML.matchAll(/data-key="tb:m:(\w+)"/g)].map((m) => m[1]);
}

test('the Options menu has no Cut or Copy on .local', () => {
  const keys = optionsFor('/home/u/.local');
  assert.ok(!keys.includes('cut'), keys.join());
  assert.ok(!keys.includes('copy'), keys.join());
});

test('the Options menu has Cut and Copy on a normal folder', () => {
  const keys = optionsFor('/home/u/Games');
  assert.ok(keys.includes('cut'), keys.join());
  assert.ok(keys.includes('copy'), keys.join());
});

test('a folder inside .local keeps Cut and Copy', () => {
  const keys = optionsFor('/home/u/.local/share/Zelda64Recompiled');
  assert.ok(keys.includes('cut'), keys.join());
  assert.ok(keys.includes('copy'), keys.join());
});
