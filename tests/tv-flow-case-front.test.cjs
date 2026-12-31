// Big Picture's Cover Flow: each game is a block with sides running back from its face. A panel
// closing the block at the back was never visible (the face hides it at every angle Cover Flow
// uses), and the browser could sort it in front of the cover, drawing a dark frame over the top
// and left of the game in front. The block is built without it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

// tv.js's own libView, in Cover Flow, on a small stand-in page.
function coverFlow(apps) {
  const c = vm.createContext({
    S: { settings: { ui: { tv_view: 'flow' } }, running: new Set() }, updateOf: () => '',
    plugIcon: () => '', TV: { flowId: apps[0].id }, FLOW: {},
    flowGeom: () => ({ css: 'transform:none' }),
    stateBadge: () => '', packWall: () => [], packFour: () => '', esc: (s) => String(s), media: (u) => u, thumbOf: (u) => u, t: (s) => s,
    lighter: () => false, grid: () => 'grid', flowLayKey: () => '',
  });
  vm.runInContext(fn('libView'), c);
  return c.libView(apps);
}
const cases = (html) => [...html.matchAll(/<div role="button"[^>]*class="tv-fcase"[^]*?<\/span><\/div>/g)].map((m) => m[0]);

test('each block has its four sides and its face, and nothing behind the face', () => {
  const html = coverFlow([{ id: 'a', name: 'A', cover: 'a.jpg' }, { id: 'b', name: 'B', cover: 'b.jpg' }]);
  const all = cases(html);
  assert.equal(all.length, 2);
  for (const box of all) {
    const sides = [...box.matchAll(/<span class="wl (\w)"><\/span>/g)].map((m) => m[1]);
    assert.deepEqual(sides, ['l', 'r', 't', 'b']);
    assert.match(box, /<span class="plate"><span class="front"><span class="ph">[AB]<\/span><img src="[ab]\.jpg"/);
  }
});

test('no style gives a block a back panel', () => {
  assert.doesNotMatch(css, /\.wl\.k\b/);
  assert.doesNotMatch(tv, /class="wl k"/);
});
