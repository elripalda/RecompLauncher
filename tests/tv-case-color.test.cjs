// Big Picture's Settings, Case Color: Cover Flow's cases are black, or blue (its first look) for
// players who pick Blue. Every part of a case takes its colour from the row, so both looks stay whole.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

// tv.js's own libView, in Cover Flow, on a small stand-in page.
function coverFlow(ui) {
  const c = vm.createContext({
    S: { settings: { ui: { tv_view: 'flow', ...ui } }, running: new Set(), updates: {} },
    TV: { flowId: 'a' }, FLOW: {},
    flowGeom: () => ({ css: 'transform:none' }),
    esc: (s) => String(s), media: (u) => u, thumbOf: (u) => u, t: (s) => s,
    sreqBadge: () => '', lighter: () => false, grid: () => 'grid', flowLayKey: () => '',
  });
  vm.runInContext(fn('libView'), c);
  return c.libView([{ id: 'a', name: 'A', cover: 'a.jpg' }]);
}
const vars = (sel) => {
  const at = css.indexOf(`${sel}{--cs-`);
  assert.ok(at >= 0, `no colours for ${sel}`);
  return Object.fromEntries([...css.slice(at, css.indexOf('}', at)).matchAll(/(--cs-[\w-]+):([^;}]+)/g)].map((m) => [m[1], m[2]]));
};

test('black by default: the row isn\'t marked blue', () => {
  assert.match(coverFlow({}), /^<div class="tv-flow">/);
});

test('Blue marks the row blue', () => {
  assert.match(coverFlow({ tv_case: 'blue' }), /^<div class="tv-flow blue">/);
});

test('both looks give every part of a case a colour', () => {
  const black = vars('.tv-flow'), blue = vars('.tv-flow.blue');
  const used = new Set([...css.matchAll(/var\((--cs-[\w-]+)\)/g)].map((m) => m[1]));
  // Plate, rim, front, wall, side, top and bottom (the back panel went with #1314).
  assert.ok(used.size >= 7);
  for (const v of used) {
    assert.ok(black[v], `black has no ${v}`);
    assert.ok(blue[v], `blue has no ${v}`);
  }
});

test('Blue is Cover Flow\'s first look, colour for colour', () => {
  const blue = vars('.tv-flow.blue');
  assert.equal(blue['--cs-plate'], '#1E57A8');
  assert.equal(blue['--cs-side'], '#3A86D8,#1C4E96');
  assert.equal(blue['--cs-front'], '#16328F');
});

test('the light theme\'s pale case is the blue one: a black case stays black', () => {
  assert.ok(css.includes('body.light .tv-flow.blue .tv-fcase .plate{background:#e6eff7'));
  assert.ok(css.includes('body.light .tv-flow.blue .tv-fcase .wl{background:#c9dcec}'));
  assert.doesNotMatch(css, /body\.light \.tv-fcase \.(plate|wl)\{/);
});
