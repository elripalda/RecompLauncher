// The player score is the site's own sum (#1606): after the player's review goes up or comes off,
// the launcher asks for what shows it again, instead of keeping the old one for an hour.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const more = fs.readFileSync(path.join(__dirname, '../ui/more.js'), 'utf8');
const fn = (name) => more.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// Sending and deleting as the real code does them; `extra` swaps what a test looks at.
function reviewKit(extra) {
  const kit = { send: null };
  const c = vm.createContext(Object.assign({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, reports: {}, view: 'library' },
    window: {},
    signedIn: () => true, reviewAskOn: () => true, reviewedAlready: () => false, signInToReport() {},
    saveUi: async () => {}, toast() {}, t: (s) => s, tf: (s) => s,
    invoke: async (cmd) => (cmd === 'report_preview' ? null : {}),
    tvOn: () => false, myReviewOf: () => null, reviewName: () => 'Game',
    reviewDialog: (o) => { kit.send = o.send; },
    goneReview() {}, refreshGame() {}, render() {},
    loadReports: async () => {}, loadCounts() {},
    setTimeout: (f) => f(),
  }, extra));
  vm.runInContext(`${fn('askRun')}\n${fn('deleteReview')}`, c);
  if (!c.reviewChanged) vm.runInContext(fn('reviewChanged'), c);
  return Object.assign(kit, { c });
}

test('sending a review asks for the score again', async () => {
  const asked = [];
  const kit = reviewKit({ loadCounts: (force) => asked.push(force) });
  await kit.c.askRun('g', 0, true);
  await kit.send('runs');
  assert.deepEqual(asked, [true]);
});

test('sending a review goes through reviewChanged', async () => {
  const changed = [];
  const kit = reviewKit({ reviewChanged: (id) => changed.push(id) });
  await kit.c.askRun('g', 0, true);
  await kit.send('runs');
  assert.deepEqual(changed, ['g']);
});

test('deleting a review goes through reviewChanged', async () => {
  const changed = [];
  const kit = reviewKit({ reviewChanged: (id) => changed.push(id) });
  await kit.c.deleteReview('g');
  assert.deepEqual(changed, ['g']);
});

test('a review that fails to send asks for nothing', async () => {
  const changed = [];
  const invoke = async (cmd) => { if (cmd === 'run_report') throw new Error('No connection'); return null; };
  const kit = reviewKit({ invoke, reviewChanged: (id) => changed.push(id) });
  await kit.c.askRun('g', 0, true);
  await assert.rejects(kit.send('runs'));
  assert.deepEqual(changed, []);
});

// What reviewChanged asks for, in order, with the game's page open or not, and on the phone.
async function askedFor(S, phone) {
  const asked = [];
  const kit = reviewKit({
    S: Object.assign({ account: { signedIn: true } }, S),
    window: { phoneOn: () => phone, phoneRefresh: () => asked.push('phone'), loadMyReports: () => asked.push('mine') },
    loadReports: async (id, force) => { asked.push(`reviews ${id} ${force}`); },
    loadCounts: (force) => asked.push(`score ${force}`),
  });
  kit.c.reviewChanged('g', 0, 0);
  await new Promise(setImmediate);
  return asked;
}

test('with the game\'s page open, its reviews, the score and Your Reviews are each asked for once', async () => {
  assert.deepEqual(await askedFor({ view: 'game', arg: 'g' }, false), ['reviews g true', 'score true', 'mine']);
});

test('with another page open, the game\'s reviews aren\'t asked for', async () => {
  assert.deepEqual(await askedFor({ view: 'game', arg: 'other' }, false), ['score true', 'mine']);
});

test('the phone asks for the reviews too, and draws its page again', async () => {
  assert.deepEqual(await askedFor({ view: 'home' }, true), ['reviews g true', 'score true', 'mine', 'phone']);
});
