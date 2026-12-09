// Big Picture's start-up where the web view draws on the processor (body.cpu-draw): a blur that
// changes is worked out again in full on every frame there, so the parts that come into focus fade
// and rise in already sharp. With a graphics card they keep the blur.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const KEYFRAMES = /@keyframes ([\w-]+)\{((?:[^{}]*\{[^{}]*\})*)\}/g;
const keyframes = new Map([...css.matchAll(KEYFRAMES)].map((m) => [m[1], m[2]]));
const rules = [...css.replace(KEYFRAMES, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].trim().split(','), body: m[2] }));
const blurred = [...keyframes.keys()].filter((name) => keyframes.get(name).includes('blur('));
const CPU = 'body.cpu-draw ';

// The same frames with the blur taken out.
function withoutBlur(frames) {
  return frames.replace(/(?<![\w-])filter:[^;}]*;?/g, '').replace(/;\}/g, '}');
}

test('each start-up animation that brings a blur has a sharp twin that moves the same way', () => {
  assert.deepEqual(blurred, ['rl-piece', 'rl-fade', 'rl-bootout']);
  for (const name of blurred) assert.equal(keyframes.get(name + '-sharp'), withoutBlur(keyframes.get(name)), name);
});

test('drawn on the processor, every part that comes in with a blur takes its sharp twin', () => {
  const uses = rules.flatMap((r) => {
    const name = blurred.find((n) => r.body.includes(`animation:${n} `));
    return name ? r.selectors.map((sel) => [sel, name]) : [];
  });
  const onCpu = new Map(rules.flatMap((r) => {
    const m = r.body.match(/animation-name:([\w-]+)/);
    return m ? r.selectors.filter((s) => s.startsWith(CPU)).map((s) => [s.slice(CPU.length), m[1]]) : [];
  }));
  assert.deepEqual(uses.map(([sel]) => sel), ['.tv-boot path', '.tv-boot .word', '.tv-boot .load', '.tv-boot .aurora', '.tv-boot.out']);
  for (const [sel, name] of uses) assert.equal(onCpu.get(sel), name + '-sharp', sel);
});

test('with a graphics card the start-up keeps its blur', () => {
  const twinUsers = rules.filter((r) => /animation(?:-name)?:[\w-]+-sharp\b/.test(r.body)).flatMap((r) => r.selectors);
  assert.equal(twinUsers.length, 5);
  for (const sel of twinUsers) assert.ok(sel.startsWith(CPU), sel);
});
