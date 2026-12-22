// Settings on the phone: a short list of groups, each opening its own page with the rows it had.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const slice = (a, b) => phone.slice(phone.indexOf(a), phone.indexOf(b, phone.indexOf(a)));
const langs = fs.readdirSync(path.join(__dirname, '../ui/i18n')).filter((f) => f.endsWith('.json'));

test('Settings lists the groups, and every group opens its own page', () => {
  const view = slice('  function viewSettings()', '  function setGroupHTML(');
  assert.match(view, /data-sub="set" data-k="\$\{g\.k\}"/);
  assert.doesNotMatch(view, /srow\(|sw\('/);
  const keys = [...phone.matchAll(/^ {4}\{ k: '([a-z]+)', icon:/gm)].map((m) => m[1]);
  assert.deepEqual(keys, ['look', 'covers', 'bp', 'cat', 'stor', 'ease', 'help', 'about']);
  const page = slice('  function setGroupHTML(', '  function drawSettings(');
  for (const k of keys) assert.match(page, new RegExp(`^ {6}${k}: \\(\\) =>`, 'm'));
  assert.match(phone, /if \(s\.t === 'set'\) return setGroupHTML\(s\.k\);/);
});

test('every row that was in Settings is still on one of the pages', () => {
  const page = slice('  function setGroupHTML(', '  function drawSettings(');
  for (const k of ['theme', 'size', 'labels', 'haptics', 'bpstyle', 'bpstart', 'padmode', 'hideai', 'revask', 'bold', 'contrast', 'solid', 'still', 'lite', 'usage', 'stats']) assert.ok(page.includes(`'${k}'`), k);
  for (const a of ['refresh-cat', 'check-upd', 'self-upd', 'find-recomps', 'my-revs', 'report', 'copy-logs', 'reset-set', 'reset-setup', 'lang', 'discord', 'support', 'site', 'tv']) assert.ok(page.includes(`data-act="${a}"`), a);
});

test('a setting that changes other rows draws the open page again', () => {
  const f = slice('  function drawSettings()', '\n  }\n');
  assert.match(f, /drawView\('settings'\)/);
  assert.match(f, /paint\(el\.sp, subHTML\(s\)\)/);
  assert.doesNotMatch(slice('  async function flip(b)', '  async function pick(b)'), /drawView\('settings'\)/);
});

test('every language has the groups\' lines', () => {
  const groups = slice('  const SET_GROUPS = [', '  const SET_SPLIT = ');
  const lines = [...groups.matchAll(/line: (.*) \},/g)].map((m) => [...m[1].matchAll(/N_\('((?:[^'\\]|\\.)*)'\)/g)].map((x) => x[1].replace(/\\'/g, "'")));
  assert.equal(lines.length, 8);
  assert.ok(lines.every((l) => l.length));
  for (const f of langs) {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, '../ui/i18n', f), 'utf8'));
    for (const l of lines.flat()) assert.ok(j[l], `${f}: ${l}`);
  }
});

test('every group\'s icon is one the phone layout has', () => {
  for (const m of phone.matchAll(/^ {4}\{ k: '[a-z]+', icon: '([a-z]+)'/gm)) assert.match(phone, new RegExp(`^ {4}${m[1]}: '`, 'm'), m[1]);
});
