// What the simulator's finger check makes of what the page wrote down (tools/ios-sim/flicks.cjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { flicks } = require('../tools/ios-sim/flicks.cjs');

// A drag of six pictures at 20 px each, let go, then a list that goes on by `rest`; `t` from `from`.
function drag(from, rest, start = 0) {
  const log = [{ kind: 'touchstart', t: from, at: [400, 300] }];
  let y = start, t = from;
  const picture = (by) => { t += 16; y += by; log.push({ kind: 'picture', t, view: 'discover', lists: [[y, 0], [0, 0]] }); };
  for (let i = 0; i < 6; i++) picture(20);
  log.push({ kind: 'touchend', t: t + 1 });
  t += 1;
  rest.forEach(picture);
  return { log, y, t };
}

test('a list that goes on at the finger\'s speed and slows down', () => {
  assert.deepEqual(flicks(drag(0, [20, 18, 12, 6, 2]).log).flicks, [{ ended: 'touchend', held: 20, most: 18, after: 38, pictures: 4 }]);
});

test('one that leaps as the finger lets go', () => {
  const [f] = flicks(drag(0, [0, 70, 30, 10]).log).flicks;
  assert.deepEqual([f.held, f.most], [20, 70]);
});

test('a tap, and how far things had moved by the click', () => {
  const still = { kind: 'picture', view: 'discover', lists: [[500, 0]] };
  const log = (y) => [{ ...still, t: 990 }, { kind: 'touchstart', t: 1000, at: [1, 2] }, { ...still, t: 1010 }, { ...still, t: 1026, lists: [[y, 0]] }, { kind: 'touchend', t: 1030 }, { kind: 'click', t: 1040 }];
  assert.deepEqual(flicks(log(500)), { flicks: [], tap: { at: [1, 2], moved: 0 } });
  assert.equal(flicks(log(540)).tap.moved, 40);
});

test('another page\'s lists aren\'t compared with the last one\'s', () => {
  const { log, y, t } = drag(0, [18, 10, 4]);
  log.push({ kind: 'picture', t: t + 16, view: 'game', lists: [[0, 0]] }, { kind: 'picture', t: t + 32, view: 'game', lists: [[0, 0]] });
  assert.ok(y > 100);
  assert.equal(flicks(log).flicks[0].most, 10);
});
