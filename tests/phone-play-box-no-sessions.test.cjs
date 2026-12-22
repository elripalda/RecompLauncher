// A game played only for a moment has no session the launcher could count yet: its phone page shows
// just the time played, not "Sessions 0" and "This Week: Not yet" beside "Under a minute".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const js = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const box = js.slice(js.indexOf('function playBox(a)'), js.indexOf('function gameAbout('));

test('without a counted session only the time played shows', () => {
  assert.match(box, /const nums = !count \? \[played\] : \[/);
});

test('with sessions it still shows all five numbers', () => {
  for (const k of ['This Week', 'This Month', 'Sessions', 'Longest']) assert.ok(box.includes(`t('${k}')`), k);
});

test('a lone tile spans the whole row', () => {
  assert.match(css, /\.ph-play>div:only-child\{grid-column:1\/-1\}/);
});

// On the game page the box is a 3-column table with a filler cell, so a lone tile sat in one
// column with an empty half beside it.
test("on the game page a lone tile isn't left beside an empty filler", () => {
  assert.match(box, /class="ph-play\$\{nums\.length === 1 \? ' one' : ''\}"/);
  assert.match(css, /\.ph-playbox>\.ph-play\.one\{grid-template-columns:1fr\}/);
  assert.match(css, /\.ph-playbox>\.ph-play\.one::after\{display:none\}/);
});

// Back from a game (or once it's uninstalled) the page is still open: it kept "Under a minute" after
// an hour of play, and the time of a game that was gone.
test('the time played on an open page is brought up to date with everything else', () => {
  const body = js.match(/^ {2}function refresh\(\) \{[\s\S]*?^ {2}\}$/m)[0];
  const painted = [], quiet = () => {}, el = { hub: null, sp: {}, so: {} };
  const boxes = { '[data-playbox]': [{ dataset: { playbox: 'a' } }, { dataset: { playbox: 'gone' } }] };
  const about = {
    P: { on: true, stack: ['a'], panes: 1, subs: [] }, IOS: false, FTS: [], bp: null, el, stale: new Set(), pref: { tabs: () => [] },
    root: { querySelectorAll: (q) => boxes[q] || [] }, appOf: (id) => (id === 'a' ? { id } : null), playBox: (a) => `time of ${a.id}`,
    paint: (box, html) => painted.push(html), pcMix: quiet, bpDraw: quiet, drawView: quiet, drawLater: quiet, paneFill: quiet, easyPaint: quiet, drawMini: quiet, applyLook: quiet,
  };
  new Function(...Object.keys(about), `${body} refresh();`)(...Object.values(about));
  assert.deepEqual(painted, ['time of a']);
});
