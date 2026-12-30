// Big Picture's file browser lists ~/.local, ~/.config, ~/.var and ~/.steam so saves inside them can be
// reached. Rust says, entry by entry, whether it can be cut or copied (files::Guard): moving anything
// in them can pull Steam out from under itself, and copying one copies a whole Steam library. The
// Options menu (Y) offers Cut and Copy only where those flags say so.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.js'), 'utf8');
const tbDraw = tv.match(/^ {2}function tbDraw\([^]*?^ {2}}/m)[0];

// The keys of the Options menu tbDraw draws for `entry`, the only one in /home/u.
function optionsFor(entry) {
  const el = { innerHTML: '' };
  const c = vm.createContext({
    TB: { el, opts: {}, places: { games: [], quick: [], drives: [], library: [] }, list: { entries: [entry], parent: '/home' }, games: {}, path: '/home/u', menu: { path: entry.path, back: '' } },
    TV: {},
    $: () => null, $$: () => [], CSS: { escape: String },
    esc: String, t: String, tf: String, svg: () => '', fmtB: String, hints: () => '',
    fbPins: () => [], fbTakes: () => true, fbAccepts: () => true, fbArchive: () => false, fbProgramBundle: () => false,
    focus() {}, focused: () => null, railFor() {}, requestAnimationFrame() {},
  });
  vm.runInContext(`${tbDraw}\ntbDraw();`, c);
  return [...el.innerHTML.matchAll(/data-key="tb:m:(\w+)"/g)].map((m) => m[1]);
}

const entry = (name, cut, copy) => ({ name, path: `/home/u/${name}`, dir: true, cut, copy });

test('no Cut or Copy on an entry Rust says can be neither', () => {
  const keys = optionsFor(entry('.local', false, false));
  assert.ok(!keys.includes('cut'), keys.join());
  assert.ok(!keys.includes('copy'), keys.join());
});

test('Cut and Copy on an entry Rust says can be both', () => {
  const keys = optionsFor(entry('Games', true, true));
  assert.ok(keys.includes('cut'), keys.join());
  assert.ok(keys.includes('copy'), keys.join());
});

test('only Copy on an entry Rust says can be copied but not cut', () => {
  const keys = optionsFor(entry('Zelda64Recompiled', false, true));
  assert.ok(!keys.includes('cut'), keys.join());
  assert.ok(keys.includes('copy'), keys.join());
});

test('the name alone decides nothing: a dot name Rust allows keeps both', () => {
  const keys = optionsFor(entry('.config', true, true));
  assert.ok(keys.includes('cut'), keys.join());
  assert.ok(keys.includes('copy'), keys.join());
});
