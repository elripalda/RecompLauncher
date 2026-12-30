// A game's page lists the reviews from the player's own system first. The core picks them (rep.own,
// pc_like.rs) and reviewsFor says which list shows; these run the desktop's card and the phone's page
// and sheet on it. The desktop's All Reviews window is in review-score.test.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), phone = read('phone.js');
const fn = (src, name) => src.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const inner = (src, name) => src.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const innerLine = (src, name) => src.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0];

function kit(rep) {
  const item = (x) => `<i>${x.id}</i>`;
  const c = vm.createContext({
    S: { reports: { g: rep }, library: {} }, P: {}, siteGame: (id) => 'https://site/game/' + id, web: () => '', last: '',
    esc: String, t: (s) => s, N_: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), tn: (n, one, many) => many.replace('{n}', n),
    fmtNum: String, ic: () => '', repItem: item, revItem: item, myReviewBlock: () => '', myReviewOf: () => null, runsLine: () => '', revScore: () => '', revSay: () => '',
    reviewable: () => true, asked: () => true, revLoad() {}, appOf: (id) => ({ id, name: id }),
  });
  c.sheet = (html) => { c.last = html; };
  const src = [fn(app, 'runTally'), fn(app, 'reviewsFor'), fn(app, 'runsCard'), innerLine(phone, 'written'), inner(phone, 'revSection'), inner(phone, 'revAllSheet')].join('\n');
  vm.runInContext(`${src}\nObject.assign(globalThis, { reviewsFor, runsCard, revSection, revAllSheet });`, c);
  return c;
}
const ids = (html) => [...html.matchAll(/<i>(\w+)<\/i>/g)].map((m) => m[1]).join(' ');

const win = (id, verdict = 'runs') => ({ id, sys: 'windows', verdict });
const linux = (id, verdict = 'runs') => ({ id, sys: 'linux', verdict });
const OWN = [linux('l1'), linux('l2')];
const MIXED = { counts: { runs: 4, issues: 1, broken: 0 }, items: [win('w1'), OWN[0], win('w2', 'issues'), win('w3'), OWN[1]], own: OWN, mixed: true };
const NONE = { counts: { runs: 2, issues: 0, broken: 0 }, items: [win('w1'), win('w2')], own: [], mixed: true };

test('the desktop\'s card shows the ones from the player\'s system', () => {
  assert.equal(ids(kit(MIXED).runsCard({ id: 'g' })), 'l1 l2');
});

test('the desktop\'s card shows three at most', () => {
  const four = [linux('l1'), linux('l2'), linux('l3'), linux('l4')];
  assert.equal(ids(kit(Object.assign({}, MIXED, { own: four })).runsCard({ id: 'g' })), 'l1 l2 l3');
});

test('the desktop\'s card counts every review, and has a button to them all', () => {
  const html = kit(MIXED).runsCard({ id: 'g' });
  assert.match(html, /<span>5 reviews<\/span>/);
  assert.match(html, /data-act="rep-all"[^>]*>All 5 reviews</);
});

test('the button to them all is there when three reviews or fewer have some from other systems', () => {
  const rep = { counts: { runs: 2, issues: 0, broken: 0 }, items: [win('w1'), OWN[0]], own: [OWN[0]], mixed: true };
  assert.match(kit(rep).runsCard({ id: 'g' }), /data-act="rep-all"/);
  assert.match(kit(rep).revSection({ id: 'g' }), /data-act="rev-all"/);
});

test('with none from the player\'s system, the desktop\'s card shows the others and says so', () => {
  const html = kit(NONE).runsCard({ id: 'g' });
  assert.equal(ids(html), 'w1 w2');
  assert.match(html, /These are from others\./);
});

test('a game nobody reviewed says nothing about systems', () => {
  const html = kit({ counts: {}, items: [], own: [], mixed: false }).runsCard({ id: 'g' });
  assert.match(html, /No reviews yet/);
  assert.doesNotMatch(html, /These are from others/);
});

test('the phone\'s page shows the ones from the player\'s system', () => {
  assert.equal(ids(kit(MIXED).revSection({ id: 'g' })), 'l1 l2');
});

test('with none from the player\'s system, the phone\'s page shows the others and says so', () => {
  const html = kit(NONE).revSection({ id: 'g' });
  assert.equal(ids(html), 'w1 w2');
  assert.match(html, /These are from others\./);
});

test('the phone\'s sheet opens on the player\'s system', () => {
  const c = kit(MIXED);
  c.revAllSheet('g');
  assert.equal(ids(c.last), 'l1 l2');
  assert.match(c.last, /ph-press on" data-act="rev-sys" data-id="g" data-on="">Your OS</);
});

test('Every OS in the phone\'s sheet lists every review', () => {
  const c = kit(MIXED);
  c.revAllSheet('g', '', true);
  assert.equal(ids(c.last), 'w1 l1 w2 w3 l2');
});

test('an answer nobody on the player\'s system gave says where the others are, on the phone too', () => {
  const c = kit(MIXED);
  c.revAllSheet('g', 'issues');
  assert.equal(ids(c.last), '');
  assert.match(c.last, /Every OS shows the rest\./);
});

test('the phone\'s sheet says the rest are on the site only on Every OS', () => {
  const c = kit(Object.assign({}, MIXED, { counts: { runs: 200, issues: 0, broken: 0 } }));
  c.revAllSheet('g');
  assert.doesNotMatch(c.last, /The rest are on/);
  c.revAllSheet('g', '', true);
  assert.match(c.last, /The newest 5 are here\. The rest are on recomplauncher\.com\./);
});

test('with none from the player\'s system, the phone\'s sheet has no switch', () => {
  const c = kit(NONE);
  c.revAllSheet('g');
  assert.match(c.last, /These are from others\./);
  assert.doesNotMatch(c.last, /rev-sys/);
});
