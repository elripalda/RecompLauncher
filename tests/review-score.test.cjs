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
const FNS = ['runTally', 'scoreSub', 'scoreNotes', 'runsLine', 'scoreFor', 'runScore', 'runRows', 'runsSummary', 'reviewsFor', 'reviewsModal'];

function kit(scores, more) {
  const S = Object.assign({ scores }, more);
  const c = vm.createContext({
    S, N_: (s) => s, t: (s) => s, esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    fmtNum: String, viaPx: () => false, SITE: 'https://site', XMARK: 'x', byId: () => null, modal: fakeModal, $: (sel, root) => root.part(sel),
    repItem: (x) => `<i>${x.version}</i>`, RUN_WORD: { runs: 'Plays Great', issues: 'Has Problems', broken: 'Won\'t Run' },
  });
  const src = [...CONSTS.map((k) => line(app, k)), ...FNS.map((k) => fn(app, k)), inner(tv, 'tvRuns'), inner(phone, 'revScore')].join('\n');
  vm.runInContext(`${src}\nObject.assign(globalThis, { ${[...CONSTS, ...FNS, 'tvRuns', 'revScore'].join(', ')} });`, c);
  return c;
}

// As the core sends them: Super Mario World's release out now has 21 of its 170 reviews.
const CUR = { score: 90, n: 21, great: true, version: '1.2.2', verdicts: { runs: 16, issues: 5, broken: 0 }, all: { score: 93, n: 170, version: '', verdicts: { runs: 148, issues: 21, broken: 1 } }, cur: { score: 90, n: 21, version: '1.2.2', verdicts: { runs: 16, issues: 5, broken: 0 } }, trend: null };
// Its release out now has only one review: every version's score, and how far the release has got.
const ALL = { score: 64, n: 4, great: false, version: '', verdicts: { runs: 1, issues: 3, broken: 0 }, all: { score: 64, n: 4, version: '', verdicts: { runs: 1, issues: 3, broken: 0 } }, cur: { score: 70, n: 1, version: '0.5.0', verdicts: { runs: 0, issues: 1, broken: 0 } }, trend: null };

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


test('Plays Great is the core\'s word for it, not worked out here', () => {
  const c = kit({ yes: Object.assign({}, ALL, { great: true }), no: Object.assign({}, CUR, { great: false }) });
  assert.equal(c.playsGreat({ id: 'yes' }), true);
  assert.equal(c.playsGreat({ id: 'no' }), false);
});

test('the phone says how the score is worked out under it, as Big Picture does', () => {
  const c = kit({ g: CUR });
  assert.match(c.revScore('g'), /<p class="ph-mut ph-revhow">Newer reviews count more\./);
});

// All Reviews as reviewsModal builds it, in a window that only keeps its parts' html.
function fakeModal(html, onClick) {
  const parts = {};
  const part = (sel) => {
    if (!parts[sel]) parts[sel] = { innerHTML: '', scrollTop: 0, classList: { add() {} }, focus() {} };
    return parts[sel];
  };
  const win = { html, onClick, part };
  fakeModal.last = win;
  return win;
}
const TWO = [{ version: '1.2.2', verdict: 'runs' }, { version: '1.0.0', verdict: 'runs' }];
const REP = { counts: { runs: 2, issues: 0, broken: 0 }, latest: { version: '1.2.2' }, items: TWO, own: TWO, mixed: false };

test('All Reviews opens on the release\'s own reviews when the score is from them', () => {
  const c = kit({ g: CUR }, { reports: { g: REP } });
  c.reviewsModal('g');
  assert.match(fakeModal.last.html, /<div class="rva-list reps"><i>1\.2\.2<\/i><\/div>/);
  assert.match(fakeModal.last.html, /class="chip on" data-x="only" data-on="1">This Version/);
});

// Reviews as the core sends them to a player on Linux: `own` from their system, `mixed` with others.
const ON_LINUX = { version: '1.2.2', verdict: 'runs', sys: 'linux' };
const ON_WINDOWS = { version: '1.0.0', verdict: 'issues', sys: 'windows' };
const BOTH = { counts: { runs: 1, issues: 1, broken: 0 }, items: [ON_WINDOWS, ON_LINUX], own: [ON_LINUX], mixed: true };
const listed = () => fakeModal.last.part('.rva-list').innerHTML;
const press = (dataset) => fakeModal.last.onClick({ dataset });

test('All Reviews opens on the player\'s own system', () => {
  kit({}, { reports: { g: BOTH } }).reviewsModal('g');
  assert.match(fakeModal.last.html, /<div class="rva-list reps"><i>1\.2\.2<\/i><\/div>/);
  assert.match(fakeModal.last.html, /class="chip on" id="rva-sys-own"[^>]*>Your System/);
});

test('All Systems lists every review, in the order they came', () => {
  kit({}, { reports: { g: BOTH } }).reviewsModal('g');
  press({ x: 'sys', on: '1' });
  assert.equal(listed(), '<i>1.0.0</i><i>1.2.2</i>');
});

test('Your System goes back to the player\'s own', () => {
  kit({}, { reports: { g: BOTH } }).reviewsModal('g');
  press({ x: 'sys', on: '1' });
  press({ x: 'sys', on: '' });
  assert.equal(listed(), '<i>1.2.2</i>');
});

test('with no review from the player\'s system, every one shows and a line says so', () => {
  kit({}, { reports: { g: { counts: BOTH.counts, items: [ON_WINDOWS], own: [], mixed: true } } }).reviewsModal('g');
  assert.match(fakeModal.last.html, /These are from other systems\.<\/p><i>1\.0\.0<\/i>/);
  assert.doesNotMatch(fakeModal.last.html, /rva-sys-/);
});

test('with every review from the player\'s system there is nothing to switch', () => {
  kit({}, { reports: { g: { counts: BOTH.counts, items: [ON_LINUX], own: [ON_LINUX], mixed: false } } }).reviewsModal('g');
  assert.doesNotMatch(fakeModal.last.html, /rva-sys-|other systems/);
});

test('with none from the player\'s system on this version, All Reviews opens on all versions', () => {
  const old = Object.assign({}, ON_LINUX, { version: '1.0.0' }), now = Object.assign({}, ON_WINDOWS, { version: '1.2.2' });
  kit({ g: CUR }, { reports: { g: { counts: BOTH.counts, items: [now, old], own: [old], mixed: true } } }).reviewsModal('g');
  assert.match(fakeModal.last.html, /<div class="rva-list reps"><i>1\.0\.0<\/i><\/div>/);
  assert.match(fakeModal.last.html, /class="chip on" data-x="only" data-on="">All Versions/);
});

test('an answer nobody on the player\'s system gave says where the others are', () => {
  kit({}, { reports: { g: BOTH } }).reviewsModal('g');
  press({ x: 'v', v: 'issues' });
  assert.match(listed(), /All Systems shows the rest\./);
});

const MANY = Object.assign({}, BOTH, { counts: { runs: 150, issues: 50, broken: 0 } });

test('on the player\'s own system All Reviews doesn\'t send them to the site for the rest', () => {
  kit({}, { reports: { g: MANY } }).reviewsModal('g');
  assert.match(fakeModal.last.html, /<p class="rva-rest" hidden>/);
});

test('All Systems says the rest are on the site, and Your System doesn\'t again', () => {
  kit({}, { reports: { g: MANY } }).reviewsModal('g');
  press({ x: 'sys', on: '1' });
  assert.equal(fakeModal.last.part('.rva-rest').hidden, false);
  press({ x: 'sys', on: '' });
  assert.equal(fakeModal.last.part('.rva-rest').hidden, true);
});

test('with nothing to switch, All Reviews says at once that the rest are on the site', () => {
  kit({}, { reports: { g: Object.assign({}, MANY, { own: [] }) } }).reviewsModal('g');
  assert.match(fakeModal.last.html, /<p class="rva-rest">The newest 2 are here\. The rest are on recomplauncher\.com\./);
});

test('with every review here, nothing is said about the rest', () => {
  kit({}, { reports: { g: BOTH } }).reviewsModal('g');
  assert.doesNotMatch(fakeModal.last.html, /rva-rest/);
});

test('All Reviews without a score still has This Version, for the release the reviews name', () => {
  const c = kit({}, { reports: { g: REP } });
  c.reviewsModal('g');
  assert.match(fakeModal.last.html, /<div class="rva-list reps"><i>1\.2\.2<\/i><i>1\.0\.0<\/i><\/div>/);
  fakeModal.last.onClick({ dataset: { x: 'only', on: '1' } });
  assert.equal(fakeModal.last.part('.rva-list').innerHTML, '<i>1.2.2</i>');
});

test('All Reviews shows the score when it comes in after the window opened', () => {
  const c = kit({}, { reports: { g: REP } });
  c.reviewsModal('g');
  const win = fakeModal.last;
  assert.doesNotMatch(win.html, /of100/);
  c.S.scores = { g: CUR };
  win.rvaRedraw();
  assert.match(win.part('.rva-top').innerHTML, />93<span class="of100">\/100<\/span>/);
});
