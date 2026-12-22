// The player score is the site's own sum (#1606): after the player's review goes up or comes off,
// the launcher asks for what shows it again, instead of keeping the old one for an hour.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const more = fs.readFileSync(path.join(__dirname, '../ui/more.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name, src = more) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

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
    loadReports: async () => {}, REVIEWS_OLD: new Set(), loadCounts() {},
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

// What reviewChanged asks for, in order, with this page open.
function askedFor(S) {
  const asked = [];
  const kit = reviewKit({
    S: Object.assign({ account: { signedIn: true } }, S),
    window: { loadMyReports: () => asked.push('mine') },
    loadReports: async (id, force) => { asked.push(`reviews ${id} ${force}`); },
    loadCounts: (force) => asked.push(`score ${force}`),
  });
  kit.c.reviewChanged('g', 0, 0);
  return asked;
}

test('with the game\'s page open, its reviews, the score and Your Reviews are each asked for once', () => {
  assert.deepEqual(askedFor({ view: 'game', arg: 'g' }), ['reviews g true', 'score true', 'mine']);
});

test('with another page open, the game\'s reviews are asked for too', () => {
  assert.deepEqual(askedFor({ view: 'game', arg: 'other' }), ['reviews g true', 'score true', 'mine']);
});

// loadReports as the page uses it. `answer` is what the core says, or throws.
function loadKit(reports, answer) {
  const forced = [];
  const drawn = [];
  const c = vm.createContext({
    S: { reports, view: 'home' }, window: { phoneRefresh: () => drawn.push('phone') },
    invoke: async (cmd, { force }) => { forced.push(force); return answer(); },
    keepGoneOut: (id, rep) => rep, refreshGame() {},
  });
  vm.runInContext(`${app.match(/^const REVIEWS_OLD = .*$/m)[0]}\n${fn('loadReports', app)}\n${fn('retryReviews', app)}\nREVIEWS_OLD.add('g');`, c);
  return { c, forced, drawn };
}
const offline = () => { throw new Error('No connection'); };
const OTHERS = { counts: { runs: 2 }, items: [{ verdict: 'runs' }] };

test('after a review changed, opening the game asks the site itself', async () => {
  const { c, forced } = loadKit({}, () => OTHERS);
  await c.loadReports('g');
  assert.deepEqual(forced, [true]);
});

test('once the site has answered, the reviews are kept for the hour again', async () => {
  const { c, forced } = loadKit({}, () => OTHERS);
  await c.loadReports('g', true);
  await c.loadReports('g');
  assert.deepEqual(forced, [true, false]);
});

test('a failed reload keeps the other reviews on the page', async () => {
  const { c } = loadKit({ g: OTHERS }, offline);
  await c.loadReports('g', true);
  assert.equal(c.S.reports.g, OTHERS);
});

test('opening the game after a failed reload asks the site again', async () => {
  const { c, forced } = loadKit({ g: OTHERS }, offline);
  await c.loadReports('g', true);
  c.retryReviews('g');
  assert.deepEqual(forced, [true, true]);
});

test('opening the game after the copy on this PC came instead asks the site again', async () => {
  const { c, forced } = loadKit({ g: OTHERS }, () => Object.assign({ offline: true }, OTHERS));
  await c.loadReports('g', true);
  c.retryReviews('g');
  assert.deepEqual(forced, [true, true]);
});

test('opening a game whose reviews are up to date asks for nothing', async () => {
  const { c, forced } = loadKit({ g: OTHERS }, () => OTHERS);
  await c.loadReports('g', true);
  c.retryReviews('g');
  assert.deepEqual(forced, [true]);
});

test('the phone draws its page again when the reviews come in', async () => {
  const { c, drawn } = loadKit({}, () => OTHERS);
  await c.loadReports('g', true);
  assert.deepEqual(drawn, ['phone']);
});
