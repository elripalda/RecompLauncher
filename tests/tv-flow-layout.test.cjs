// Big Picture's Cover Flow layouts (Settings, Cover Flow Layout): Open, the default, with the cases
// either side turned toward the middle at one depth and one even spacing; Flat, square to you and
// a little smaller; Arc, fanned along a curve. Runs tv.js's own flowGeom for each.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';
const upTo = (start, end) => { const at = tv.indexOf(start); return tv.slice(at, tv.indexOf(end, at) + end.length) + '\n'; };

function flow(tv_flow) {
  const c = vm.createContext({ S: { settings: { ui: { tv_flow } } } });
  vm.runInContext(upTo('const FLOW_LAY =', '\n  };') + line('const flowLayKey =') + line('const flowLay =') + fn('flowGeom'), c);
  // The transform's parts, as numbers.
  const at = (d) => {
    const g = c.flowGeom(d);
    const m = g.tf.match(/translate3d\(([-\d.]+)px,([-\d.]+)px,([-\d.]+)px\) rotateY\(([-\d.]+)deg\)(?: rotateZ\(([-\d.]+)deg\))?(?: scale3d\(([\d.]+),)?/);
    return { x: +m[1], y: +m[2], z: +m[3], ry: +m[4], rz: +(m[5] || 0), s: +(m[6] || 1), al: g.al, hide: g.hide, css: g.css };
  };
  return { c, at };
}
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.11, `${what}: ${a} vs ${b}`);

test('Open is the default, and an unknown value is Open too', () => {
  for (const v of [undefined, '', 'today', 'nope']) {
    const { c, at } = flow(v);
    assert.equal(vm.runInContext('flowLayKey()', c), '');
    assert.deepEqual(at(2), flow('').at(2));
  }
});

test('Open: the one in front faces you; each side turns its own way, at one depth and one spacing', () => {
  const { at } = flow('');
  const mid = at(0);
  assert.deepEqual([mid.x, mid.y, mid.z, mid.ry, mid.rz, mid.s], [0, 0, 0, 0, 0, 1]);
  for (let a = 1; a <= 4; a++) {
    const r = at(a), l = at(-a);
    // Mirror images: the left side turns toward the middle one way, the right side the other.
    near(r.x, -l.x, 'mirrored'); near(r.ry, -l.ry, 'mirrored turn');
    assert.ok(l.ry > 0 && r.ry < 0, 'both sides face the middle');
    near(r.ry, at(1).ry, 'one angle'); near(r.z, at(1).z, 'one depth');
    if (a > 1) near(r.x - at(a - 1).x, at(2).x - at(1).x, 'one even spacing');
  }
});

test('Open: a case moving into the middle turns and comes forward smoothly', () => {
  const { at } = flow('');
  let prev = at(0);
  for (let d = 0.1; d <= 1.001; d += 0.1) {
    const g = at(d);
    assert.ok(g.x > prev.x && g.z <= prev.z && g.ry <= prev.ry, `steady at ${d.toFixed(1)}`);
    prev = g;
  }
});

test('Flat: no turn, the sides a little smaller, evenly spaced', () => {
  const { at } = flow('flat');
  for (let a = 1; a <= 3; a++) {
    const g = at(a);
    assert.equal(g.ry, 0); assert.equal(g.rz, 0);
    near(g.s, 0.8, 'smaller');
    if (a > 1) near(g.x - at(a - 1).x, at(2).x - at(1).x, 'even spacing');
  }
  assert.equal(at(0).s, 1);
});

test('Arc: fanned out, lower and tilted further the further from the middle', () => {
  const { at } = flow('arc');
  for (let a = 1; a <= 3; a++) {
    assert.ok(at(a).y > at(a - 1).y, 'lower');
    assert.ok(at(a).rz > at(a - 1).rz && at(-a).rz < at(-(a - 1)).rz, 'tilts away from the middle');
    near(at(a).x, -at(-a).x, 'mirrored');
  }
});

test('every layout fades its cases out before the edge, and hides the ones past it', () => {
  for (const v of ['', 'flat', 'arc']) {
    const { at } = flow(v);
    assert.equal(at(0).al, 1);
    assert.equal(at(9).hide, true, v);
    assert.match(at(9).css, /visibility:hidden/);
    assert.ok(!at(1).hide, v);
  }
});

test("today's shelf is gone", () => {
  assert.doesNotMatch(tv, /FLOW_X|FLOW_YAW|flowSc|flowHw/);
});

test('the row carries its layout, for its own perspective; a drag moves one game per step', () => {
  assert.match(tv, /class="tv-flow[^"]*\$\{flowLayKey\(\) \? ' lay-' \+ flowLayKey\(\) : ''\}"/);
  assert.match(css, /\.tv-flow\{height:calc\(var\(--H,1080px\) - 216px\);margin:0;perspective:1200px;/);
  assert.ok(css.includes('.tv-flow.lay-flat,.tv-flow.lay-arc{perspective:1500px}'));
  assert.ok(tv.includes('at.flow = { p0: FLOW.pos, step: flowLay().step * flowK() };'));
  assert.ok(tv.includes('      c.style.transform = g.tf;\n'));
});

test('no layout puts a case, shown or not, low enough to make the page scroll (no scroll line in Cover Flow)', () => {
  for (const v of ['', 'flat', 'arc']) {
    const { at } = flow(v);
    for (let d = -40; d <= 40; d += 0.5) {
      const g = at(d);
      assert.ok(g.y <= 240, `${v || 'open'} at ${d}: ${g.y}`);
      assert.ok(Math.abs(g.rz) <= 25, `${v || 'open'} at ${d}: ${g.rz}`);
    }
  }
});

test('Cover Flow cuts what hangs below it instead of making the page scroll', () => {
  assert.ok(css.includes('.tv-flow{overflow-x:visible;overflow-y:clip}'));
});

test("Arc's cases are thin cards with no sides, so none stands inside the face of the one in front", () => {
  assert.ok(css.includes('.tv-flow.lay-arc .wl{display:none}'));
});

test('on Linux, and on an iPhone or iPad, each case has a 3D space of its own, stacked nearest the one in front highest', () => {
  // WebKitGTK leaves the top of Open's turned cases undrawn when they share one 3D space. An iPhone's
  // engine is WebKit too, and is given the same drawing.
  for (const v of ['', 'flat', 'arc']) {
    const { at } = flow(v);
    const z = (d) => +at(d).css.match(/--z:(\d+)/)[1];
    for (let d = 0; d < 6; d += 0.25) {
      assert.ok(z(d) > z(d + 0.25), `${v || 'open'}: ${d} over ${d + 0.25}`);
      assert.equal(z(-d), z(d), 'both sides alike');
    }
  }
  assert.ok(tv.includes("      c.style.setProperty('--z', g.z);\n"));
  assert.ok(css.includes(':is(body.linux,html.ios) .tv-flow,:is(body.linux,html.ios) .tv-flow.lay-flat,:is(body.linux,html.ios) .tv-flow.lay-arc{perspective:none}'));
  assert.ok(css.includes(':is(body.linux,html.ios) .tv-stage .tv-flow-row{transform-style:flat;perspective:calc(1200px / var(--fk,1));perspective-origin:0 calc(0.06 * (var(--H,1080px) - 216px) / var(--fk,1) + 369px)}'));
  assert.ok(css.includes(':is(body.linux,html.ios) .tv-stage .tv-flow.lay-flat .tv-flow-row,:is(body.linux,html.ios) .tv-stage .tv-flow.lay-arc .tv-flow-row{perspective:calc(1500px / var(--fk,1))}'));
  assert.ok(css.includes(':is(body.linux,html.ios) .tv-stage .tv-flow-row .tv-fcase{z-index:var(--z,1)}'));
  // Elsewhere the stacking is left to the shared 3D space: --z is used by the Linux rule alone.
  assert.equal(css.match(/var\(--z\b/g).length, 1);
  assert.doesNotMatch(tv, /zIndex/);
});

test("Linux's view of the row is the view .tv-flow gives elsewhere (worked out from where the row stands)", () => {
  // The Linux rule's perspective point, 0.06 * (H - 216) / fk + 369px down the row, comes from these.
  assert.match(css, /\.tv-flow\{height:calc\(var\(--H,1080px\) - 216px\);margin:0;perspective:1200px;perspective-origin:50% 56%\}/);
  assert.ok(css.includes('top:calc((var(--H,1080px) - 216px - 738px * var(--fk,1)) / 2)}'));
  assert.ok(css.includes('.tv-flow-row{transform-origin:50% 0;scale:var(--fk,1) var(--fk,1) var(--fk,1);'));
  for (const [H, fk] of [[1080, 1], [1000, 0.93], [800, 0.68], [1440, 1]]) {
    const hf = H - 216, rowTop = (hf - 738 * fk) / 2;
    assert.ok(Math.abs((0.56 * hf - rowTop) / fk - (0.06 * hf / fk + 369)) < 1e-9);
  }
});

test('on Linux and iOS Open draws its cases without sides, as Arc does; Flat keeps them', () => {
  assert.ok(css.includes(':is(body.linux,html.ios) .tv-flow:not(.lay-flat):not(.lay-arc) .tv-fcase .wl{display:none}'));
});
