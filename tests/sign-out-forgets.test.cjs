// Signing out (ui/account.js): the pages keep nothing of the account, its reviews too.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const account = read('account.js'), app = read('app.js');
const fn = (name) => account.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const newestAsked = app.match(/^function newestAsked\([^]*?^}/m)[0];
const listener = account.match(/^T\.event\.listen\('account'.*$/m)[0];
const settle = () => new Promise(setImmediate);

// The window signed in, with a review and a game's saves loaded. The core answers as cloud.rs does.
function signedIn() {
  let core = { signedIn: true, user: { uid: 'a', username: 'Demo' } };
  let heard = null;
  const drawn = [];
  let refreshed = 0;
  const c = vm.createContext({
    S: {
      os: 'windows', account: core, cloudPlay: { games: { hopper: { secs: 120 } }, titles: {} }, saves: { hopper: {} }, savesAll: { games: [{ id: 'hopper' }] },
      myReports: { list: [{ id: 1, app: 'hopper' }] }, myRepNew: new Set([1]),
    },
    T: { event: { listen: (_, f) => { heard = f; } } },
    window: {}, t: (s) => s, toast: () => {}, fail: assert.fail, saveUi: async () => {},
    refreshState: async () => { refreshed += 1; },
    paintSaveBadges: () => {}, loadMyCard: () => {}, askCloudAll: () => {}, loadMyReports: () => {},
    renderAccountBits: () => drawn.push(c.S.account.signedIn),
    invoke: async (cmd) => {
      if (cmd === 'account_signout') c.leave();
      return cmd === 'account_state' ? core : null;
    },
  });
  c.leave = () => { core = { signedIn: false }; heard({ payload: core }); };
  c.switchTo = (uid) => { core = { signedIn: true, user: { uid, username: uid } }; heard({ payload: core }); };
  vm.runInContext([newestAsked, account.match(/^const reportsAsked = .*$/m)[0], fn('forgetReports'), fn('loadAccount'), fn('signOut'), fn('forgetSaves'), listener].join('\n'), c);
  vm.runInContext(app.match(/^const myReviewOf = .*$/m)[0].replace('const ', 'globalThis.'), c);
  return { c, S: c.S, drawn, refreshed: () => refreshed };
}

const nothingLeft = ({ c, S, drawn }) => {
  assert.equal(S.account.signedIn, false);
  assert.equal(c.myReviewOf('hopper'), null, 'Edit Your Review is gone from the game\'s page');
  assert.equal(S.myRepNew, null);
  assert.equal(S.savesAll, null);
  assert.equal(S.cloudPlay, null);
  assert.deepEqual(Object.keys(S.saves), []);
  assert.deepEqual(drawn, [false], 'the page is drawn again, once');
};

test('Sign Out forgets the account\'s reviews and saves', async () => {
  const w = signedIn();
  await w.c.signOut();
  await settle();
  nothingLeft(w);
});

test('signed out from the website, the reviews and saves are forgotten too', async () => {
  const w = signedIn();
  w.c.leave();
  await settle();
  nothingLeft(w);
});

test('an answer with the reviews that comes after Sign Out is dropped', async () => {
  const w = signedIn();
  let answer;
  const core = w.c.invoke;
  w.c.invoke = (cmd) => (cmd === 'my_reports' ? new Promise((done) => { answer = done; }) : core(cmd));
  vm.runInContext(fn('loadMyReports'), w.c);
  const asked = w.c.loadMyReports();
  await w.c.signOut();
  await settle();
  answer({ reports: [{ id: 1, app: 'hopper' }] });
  await asked;
  assert.equal(w.S.myReports, null);
});

test('switching accounts clears cached playtime and refreshes library state', async () => {
  const w = signedIn();
  const renders = [];
  w.S.view = 'library';
  w.c.render = (force) => renders.push(force);
  w.c.switchTo('b');
  await settle();
  assert.equal(w.S.account.user.uid, 'b');
  assert.equal(w.S.cloudPlay, null);
  assert.equal(w.S.savesAll, null);
  assert.equal(w.refreshed(), 1);
  assert.deepEqual(renders, [true]);
});

test('signing out redraws Home even after cached playtime is cleared', async () => {
  const w = signedIn();
  const renders = [];
  w.S.view = 'home';
  w.c.render = (force) => renders.push(force);
  await w.c.signOut();
  await settle();
  assert.deepEqual(renders, [true]);
});
