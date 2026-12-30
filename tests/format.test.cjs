const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// How play time and leaderboard values are written (format.js), and that the achievement popup and
// the quick menu over a game write them the same way as the launcher's own window.
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');

function page() {
  const els = {};
  const el = () => ({ textContent: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, focus() {}, querySelectorAll: () => [] });
  const document = { documentElement: { lang: 'en' }, getElementById: (id) => (els[id] ||= el()), querySelectorAll: () => [el()], addEventListener() {} };
  const ctx = { document, navigator: { language: 'en' }, innerHeight: 1080, addEventListener() {}, requestAnimationFrame() {}, console };
  ctx.window = ctx;
  ctx.__TAURI__ = { core: { invoke: async () => null }, event: { listen() {} } };
  vm.createContext(ctx);
  vm.runInContext(`${read('i18n.js')}\n${read('format.js')}`, ctx);
  return { ctx, els, get: (code) => vm.runInContext(code, ctx) };
}

test('a time never has 60 minutes in it', () => {
  const { get } = page();
  assert.equal(get('fmtTime(7190)'), '2 hours');
  assert.equal(get('fmtTimeShort(7190)'), '2 hrs');
  assert.equal(get('fmtTime(3590)'), '1 hour');
  assert.equal(get('fmtTimeShort(3590)'), '1 hr');
});

test('other times read as before', () => {
  const { get } = page();
  assert.equal(get('fmtTime(0)'), 'Not yet');
  assert.equal(get('fmtTime(20)'), '1 min');
  assert.equal(get('fmtTime(5400)'), '1 hour 30 min');
  assert.equal(get('fmtTime(9000)'), '2 hours 30 min');
  assert.equal(get('fmtTime(37800)'), '10 hours');
  assert.equal(get('fmtTimeShort(37800)'), '10 hrs 30 min');
});

test('play times are short in English, and in their own words in other languages', () => {
  const { ctx, get } = page();
  assert.equal(get('fmtTimeShort(7680)'), '2 hrs 8 min');
  assert.equal(get('fmtTimeShort(2760)'), '46 min');
  assert.equal(get('fmtTimeShort(30)'), '1 min');
  ctx.document.documentElement.lang = 'de';
  assert.equal(get('fmtTimeShort(7200)'), get('fmtTime(7200)'));
});

test('the quick menu writes play time as the launcher does', async () => {
  const { els, get } = page();
  get(read('overlay.js'));
  await get("open({ name: 'Hopper Recomp', session: 7190, played: 3600 })");
  assert.equal(els.sub.textContent, 'Playing for 2 hrs · 3 hrs total');
});

test('the quick menu says 1 min for a game that just started', async () => {
  const { els, get } = page();
  get(read('overlay.js'));
  await get("open({ name: 'Hopper Recomp', session: 5, played: 0 })");
  assert.equal(els.sub.textContent, 'Playing for 1 min · 1 min total');
});

test('leaderboard values read like the site', () => {
  const { get } = page();
  assert.equal(get("fmtValue(1234567, 'score')"), '1,234,567');
  assert.equal(get("fmtValue(5430, 'frames')"), '1:30.50');
  assert.equal(get("fmtValue(5430, 'time')"), '1:30.50');
  assert.equal(get("fmtValue(83456, 'millisecs')"), '1:23.456');
  assert.equal(get("fmtValue(75, 'seconds')"), '1:15');
  assert.equal(get("fmtValue(3725, 'seconds')"), '1:02:05');
  assert.equal(get("fmtValue(125, 'minutes')"), '2:05');
  assert.equal(get("fmtValue(219600, 'frames')"), '1:01:00.00');
});

test('the New Best popup writes a score with its commas', () => {
  const { get } = page();
  get(`${read('badge.js')}\n${read('toast.js')}`);
  assert.equal(get("cardOf({ best: true, title: 'High Score', value: 1234567, format: 'score' }).best.value"), '1,234,567');
});
