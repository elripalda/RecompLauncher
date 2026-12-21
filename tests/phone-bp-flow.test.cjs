// Cover Flow in the phone's own Big Picture follows the full one's Cover Flow settings: Layout
// (Open, Flat, Arc), Motion (Spring, Snap, Ease) and Details (Icons, Pill), with the same numbers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

function poses(ui = {}) {
  const start = phone.indexOf('  const FLOW_LAY = {');
  const end = phone.indexOf('  // The row moves under a frame-by-frame step');
  assert.ok(start > 0 && end > start);
  const ctx = { ui: () => ui, N_: (s) => s };
  vm.runInNewContext(phone.slice(start, end) + ';this.flowPose = flowPose; this.flowLayKey = flowLayKey; this.flowMotion = flowMotion; this.flowDet = flowDet;', ctx);
  return ctx;
}

test('Open, the default: the one in front faces you, the sides turn toward the middle', () => {
  const p = poses();
  assert.equal(p.flowLayKey(), '');
  assert.match(p.flowPose(0), /^transform:translate3d\(calc\(var\(--fw\) \* 0\.0000\),.*rotateY\(0\.00deg\)/);
  // One to the right: 314 px of a 346 px case along, turned -42 degrees (toward the middle).
  assert.match(p.flowPose(1), /translate3d\(calc\(var\(--fw\) \* 0\.9075\),calc\(var\(--fw\) \* 0\.0000\),calc\(var\(--fw\) \* -0\.4682\)\) rotateY\(-42\.00deg\)/);
  assert.match(p.flowPose(-1), /rotateY\(42\.00deg\)/);
  // Far out, hidden.
  assert.match(p.flowPose(8), /visibility:hidden/);
});

test('Flat and Arc, and an unknown pick falls back to Open', () => {
  assert.match(poses({ tv_flow: 'flat' }).flowPose(1), /rotateY\(0\.00deg\) scale\(0\.800\)/);
  assert.match(poses({ tv_flow: 'arc' }).flowPose(1), /rotateZ\(5\.00deg\)/);
  assert.equal(poses({ tv_flow: 'ring' }).flowLayKey(), '');
});

test('Motion and Details read the shared settings', () => {
  assert.equal(poses().flowMotion(), '');
  assert.equal(poses({ tv_motion: 'snap' }).flowMotion(), 'snap');
  assert.equal(poses({ tv_motion: 'ease' }).flowMotion(), 'ease');
  assert.equal(poses({ tv_details: 'pill' }).flowDet(), 'pill');
  // The spring, the snap and the ease use the full Big Picture's numbers; Reduce Motion jumps.
  assert.match(phone, /PF\.vel \+= \(diff \* 190 - PF\.vel \* 15\.2\) \* dt;/);
  assert.match(phone, /PF\.pos \+= diff \* \(1 - Math\.exp\(-dt \* 26\)\);/);
  assert.match(phone, /if \(still\(\)\) \{ flowStop\(\); PF\.pos = j; flowPaint\(\); return; \}/);
});

test('Settings rows show while Library View is Cover Flow', () => {
  assert.match(phone, /\$\{flowOn\(\) \? `\$\{go\('layers', t\('Cover Flow Layout'\)/);
  for (const k of ['flowlay', 'flowmot', 'flowdet']) assert.ok(phone.includes(`case '${k}':`), k);
});

test('the covers move by transform only, with no transition fighting the frame-by-frame step', () => {
  assert.doesNotMatch(css, /\.ph-fc\{[^}]*transition:transform/);
  // A cover at the side is darkened by a sheet over it, never by a filter on its picture (worked out
  // again for every cover on every frame).
  assert.match(css, /\.ph-fc \.ph-cover::after\{[^}]*background:#000;opacity:var\(--dim,0\)/);
  assert.doesNotMatch(css, /\.ph-fc[^{]*\{[^}]*filter:/);
  assert.match(css, /\.ph-flowdet\.pill\{/);
});
