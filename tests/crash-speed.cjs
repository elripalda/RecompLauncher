const assert = require('node:assert/strict');

// The slowest line in the tests takes the crash window about as long as the yardstick. With the slow
// patterns it had before, a line took about 5 to 20 times as long.
const MOST_YARDSTICKS = 4;

// In microseconds. Windows counts processor time in steps of about 16 ms, so a small limit could fail
// a quick window.
const LEAST_LIMIT = 200e3;

// The work a slow pattern makes: it looks through the rest of the line again from every space.
// Plain loops, because newer versions of Node answer such a pattern without doing the work.
function yardstick() {
  const line = ' '.repeat(16000);
  let spaces = 0;
  for (let from = 0; from < line.length; from++) {
    for (let at = from; at < line.length; at++) spaces += line.charCodeAt(at) === 32 ? 1 : 0;
  }
  assert.equal(spaces, 128008000);
}

// Processor time, in microseconds: a busy machine stretches the clock.
async function processorTime(work) {
  const start = process.cpuUsage();
  await work();
  return process.cpuUsage(start).user;
}

// The crash window reads the log before it opens, so a long odd line may not hold it up. How long is
// too long depends on the machine, so the window is measured against the yardstick on the same one.
async function assertOpensQuickly(openWindow) {
  const limit = Math.max(LEAST_LIMIT, MOST_YARDSTICKS * await processorTime(yardstick));
  const took = await processorTime(openWindow);
  assert.ok(took < limit, `The window took ${took / 1000} ms of processor time, more than ${limit / 1000} ms.`);
}

module.exports = { assertOpensQuickly };
