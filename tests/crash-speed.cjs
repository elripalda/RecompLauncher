const assert = require('node:assert/strict');

// The slowest line in the tests takes the crash window about 3 times as long as the yardstick.
const MOST_YARDSTICKS = 12;

// About the work a slow pattern makes: it looks through the rest of the line again from every space.
const yardstick = () => / *x/.test(' '.repeat(16000));

// Processor time, in microseconds: a busy machine stretches the clock.
async function processorTime(work) {
  const start = process.cpuUsage();
  await work();
  return process.cpuUsage(start).user;
}

// The crash window reads the log before it opens, so a long odd line may not hold it up. How long is
// too long depends on the machine, so the window is measured against the yardstick on the same one.
async function assertOpensQuickly(openWindow) {
  const limit = MOST_YARDSTICKS * await processorTime(yardstick);
  const took = await processorTime(openWindow);
  assert.ok(took < limit, `The window took ${took / 1000} ms of processor time, more than ${limit / 1000} ms.`);
}

module.exports = { assertOpensQuickly };
