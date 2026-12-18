// The player score (#1516): one number everywhere, the site's (catalog::shown_scores), with how many
// reviews it's from, the version when it's that release's own, how it's worked out, and the site's
// word for where it's heading. These run the real functions from the desktop, Big Picture and phone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), phone = read('phone.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (src, name) => src.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
// A function inside tv.js's or phone.js's closure, two spaces in.
const inner = (src, name) => src.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

const CONSTS = ['verNorm', 'verShown', 'scoreNow', 'scoreFrom', 'SCORE_HOW', 'scoreTip', 'scoreTrend', 'scoreTone', 'scoreOf100', 'scoreBig', 'runBar', 'playsGreat'];
const FNS = ['runTally', 'scoreSub', 'scoreNotes', 'runsLine', 'scoreFor', 'runScore', 'runRows', 'runsSummary'];

function kit(scores) {
  const S = { scores };
  const c = vm.createContext({
    S, N_: (s) => s, t: (s) => s, esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    fmtNum: String, viaPx: () => false, RUN_WORD: { runs: 'Plays Great', issues: 'Has Problems', broken: 'Won\'t Run' },
    rvTone: (p) => (p >= 75 ? 'good' : p >= 45 ? 'mid' : 'low'),
  });
  const src = [...CONSTS.map((k) => line(app, k)), ...FNS.map((k) => fn(app, k)), inner(tv, 'tvRuns'), inner(phone, 'revScore')].join('\n');
  vm.runInContext(`${src}\nObject.assign(globalThis, { ${[...CONSTS, ...FNS, 'tvRuns', 'revScore'].join(', ')} });`, c);
  return c;
}

// As the core sends them: Super Mario World's release out now has 21 of its 170 reviews.
const CUR = { score: 90, n: 21, version: '1.2.2', verdicts: { runs: 16, issues: 5, broken: 0 }, all: { score: 93, n: 170, version: '', verdicts: { runs: 148, issues: 21, broken: 1 } }, cur: { score: 90, n: 21, version: '1.2.2', verdicts: { runs: 16, issues: 5, broken: 0 } }, trend: null };
// Its release out now has only one review: every version's score, and how far the release has got.
const ALL = { score: 64, n: 4, version: '', verdicts: { runs: 1, issues: 3, broken: 0 }, all: { score: 64, n: 4, version: '', verdicts: { runs: 1, issues: 3, broken: 0 } }, cur: { score: 70, n: 1, version: '0.5.0', verdicts: { runs: 0, issues: 1, broken: 0 } }, trend: null };

test('a release\'s own score says how many reviews it\'s from and which version', () => {
  const c = kit({ g: CUR });
  const html = c.runsLine('g');
  assert.match(html, /<b class="runs-pct good"[^>]*>90<span class="of100">\/100<\/span><\/b>/);
  assert.match(html, /<span>21 reviews · v1\.2\.2<\/span>/);
  assert.match(html, /All versions: 93\/100/);
});

test('every version\'s score names no version, and says how far the release out now has got', () => {
  const c = kit({ g: ALL });
  const html = c.runsLine('g');
  assert.match(html, />64<span class="of100">\/100<\/span><\/b>/);
  assert.match(html, /<span>4 reviews<\/span>/);
  assert.match(html, /v0\.5\.0: 1 review so far/);
  assert.doesNotMatch(html, /All versions/);
});

test('the score\'s tooltip says what it\'s from and how it\'s worked out', () => {
  const c = kit({ g: CUR });
  const tip = c.scoreTip(c.scoreNow('g'));
  assert.equal(tip, `90/100 · 21 reviews · v1.2.2\n${c.SCORE_HOW}`);
  assert.match(c.SCORE_HOW, /Newer reviews count more\..*leans toward the middle.*Versions with no reviews don't count\./);
  assert.match(c.runsLine('g'), /title="90\/100 · 21 reviews · v1\.2\.2\nNewer reviews count more\./);
});

test('the versions list badge carries the number, the reviews and the version', () => {
  const c = kit({ g: CUR, h: ALL });
  assert.match(c.runScore('g'), /<span class="vscore good" title="[^"]+"><b>90\/100<\/b> · 21 reviews · v1\.2\.2<\/span>/);
  assert.match(c.runScore('h'), /<span class="vscore mid" title="[^"]+"><b>64\/100<\/b> · 4 reviews<\/span>/);
});

test('a game without a score shows no score anywhere, and no reviews in Big Picture', () => {
  const c = kit({ zero: Object.assign({}, ALL, { n: 0 }), none: Object.assign({}, ALL, { score: null }) });
  for (const id of ['zero', 'none', 'missing']) {
    assert.equal(c.scoreNow(id), null);
    assert.equal(c.runsLine(id), '');
    assert.equal(c.runScore(id), '');
    assert.equal(c.revScore(id), '');
    assert.match(c.tvRuns({ id }), /tv-runs none.*No reviews yet/);
    assert.equal(c.playsGreat({ id }), false);
  }
});

test('without the site\'s word for the trend there\'s no trend line', () => {
  const c = kit({ g: CUR });
  assert.equal(c.scoreTrend(c.scoreNow('g')), '');
  for (const html of [c.runsLine('g'), c.tvRuns({ id: 'g' }), c.revScore('g')]) assert.doesNotMatch(html, /Getting/);
});

test('the site\'s word for the trend shows on the desktop, in Big Picture and on the phone', () => {
  const c = kit({ up: Object.assign({}, CUR, { trend: 'better' }), down: Object.assign({}, CUR, { trend: 'worse' }) });
  assert.match(c.runsLine('up'), /class="runs-sub rv-trend better">Getting better lately</);
  assert.match(c.runsLine('down'), /class="runs-sub rv-trend worse">Getting worse lately</);
  assert.match(c.tvRuns({ id: 'down' }), /Getting worse lately/);
  assert.match(c.revScore('up'), /Getting better lately/);
});

test('Big Picture and the phone show the same score and reviews as the desktop', () => {
  const c = kit({ g: CUR });
  const big = c.tvRuns({ id: 'g' });
  assert.match(big, /<b class="good">90<span class="of100">\/100<\/span><\/b><small>21 reviews · v1\.2\.2 · All versions: 93\/100<\/small>/);
  // No pointer to hover there, so how it's worked out is said under it.
  assert.match(big, /<p class="tv-runs-how">Newer reviews count more\./);
  assert.match(c.revScore('g'), /<b class="good">90<span class="of100">\/100<\/span><\/b><div class="ph-col ph-grow"><span>21 reviews · v1\.2\.2<\/span><small>All versions: 93\/100<\/small>/);
});

test('All Reviews\' chip picks the release\'s own score or every version\'s', () => {
  const c = kit({ g: CUR, h: ALL });
  const mine = c.scoreFor(c.scoreNow('g'), true), every = c.scoreFor(c.scoreNow('g'), false);
  assert.equal(`${mine.score} ${mine.n} ${mine.version}`, '90 21 1.2.2');
  assert.equal(`${every.score} ${every.n} ${every.version}`, '93 170 ');
  // This Version on a release with one review shows that one, as the site scores it.
  const few = c.scoreFor(c.scoreNow('h'), true);
  assert.equal(`${few.score} ${few.n} ${few.version}`, '70 1 0.5.0');
  assert.match(c.runsSummary({ items: [] }, c.scoreNow('g'), '', false), />93<span class="of100">\/100<\/span><\/b><span>170 reviews<\/span>/);
});

test('a version that isn\'t a number is named as it is', () => {
  const c = kit({});
  assert.equal(c.verShown('1.2.2'), 'v1.2.2');
  assert.equal(c.verShown('v0.4.0'), 'v0.4.0');
  assert.equal(c.verShown('snes-unify-20261205'), 'snes-unify-20261205');
  assert.equal(c.verShown(''), '');
});

test('Plays Great goes by the site\'s score: five reviews or more, and 80 or more', () => {
  const c = kit({ great: Object.assign({}, CUR, { score: 85, n: 5 }), few: Object.assign({}, CUR, { score: 95, n: 4 }), low: Object.assign({}, CUR, { score: 79, n: 50 }) });
  assert.equal(c.playsGreat({ id: 'great' }), true);
  assert.equal(c.playsGreat({ id: 'few' }), false);
  assert.equal(c.playsGreat({ id: 'low' }), false);
});
