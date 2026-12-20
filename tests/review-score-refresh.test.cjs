// The player score is the site's own sum (#1606): after the player's review goes up, the launcher
// asks for it again, as it does after a review is deleted, instead of keeping the old one for an hour.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const more = fs.readFileSync(path.join(__dirname, '../ui/more.js'), 'utf8');
const fn = (name) => more.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

test('sending a review asks for the score again', async () => {
  const asked = [];
  let send = null;
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, reports: {}, view: 'library' },
    window: {},
    signedIn: () => true, reviewAskOn: () => true, reviewedAlready: () => false, signInToReport() {},
    saveUi: async () => {}, toast() {}, t: (s) => s, tf: (s) => s,
    invoke: async (cmd) => (cmd === 'report_preview' ? null : {}),
    tvOn: () => false, myReviewOf: () => null, reviewName: () => 'Game',
    reviewDialog: (o) => { send = o.send; },
    loadReports() {}, loadCounts: (force) => asked.push(force),
    setTimeout: (f) => f(),
  });
  vm.runInContext(fn('askRun'), c);
  await c.askRun('g', 0, true);
  await send('runs');
  assert.deepEqual(asked, [true]);
});
