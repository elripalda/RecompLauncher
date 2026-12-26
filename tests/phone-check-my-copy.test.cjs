// Check My Copy on Android: a game's page says whether the file found for it is a version the
// game's developer lists, before the game is opened (phone_copies.rs has the check itself).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const js = read('ui/phone.js');
const android = read('src-tauri/src/android.rs');

// copyBox and the check, out of phone.js.
function page(CP, invoke) {
  const src = js.slice(js.indexOf('  const copiesOf = '), js.indexOf('  const copiesLine = '));
  const f = new Function('CP', 'invoke', 'esc', 't', 'tf', 'ic', 'soon', 'toast', 'cleanMsg', `${src}\nreturn { copyBox, canCheck, cpCheck };`);
  return f(CP, invoke, String, (s) => s, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), (k) => `[${k}]`, () => {}, () => {}, String);
}
const file = { path: '/s/mm.z64', name: 'mm.z64', folder: '', games: ['mm'] };
const state = (checks) => ({ files: [file], access: true, looked: true, busy: false, checks: checks || {} });
const input = (more) => ({ id: 'mm', name: 'MM', launcher: { inputs: [Object.assign({ id: 'game', label: 'Your USA ROM (.z64)' }, more)] } });
const listed = input({ dumps: [{ name: 'USA', crc32: '00' }] });

test("it's offered only when the developer lists something to check", () => {
  const { canCheck, copyBox } = page(state());
  assert.equal(canCheck(listed), true);
  assert.equal(canCheck(input({ check: { ids: ['NZSE'] } })), true);
  assert.equal(canCheck({ id: 'mm', launcher: { game: { label: 'ROM', check: { n64_rev: 0 } } } }), true);
  for (const a of [input({}), input({ check: {}, dumps: [] }), input({ check: { file: 'default.xex' } }), input({ role: 'key', dumps: [{ crc32: '00' }] }), { id: 'mm' }]) {
    assert.equal(canCheck(a), false);
    assert.doesNotMatch(copyBox(a), /Check My Copy/);
  }
  assert.match(copyBox(listed), /data-act="copy-check" data-id="mm"[^>]*>Check My Copy/);
});

test('what it found is said in place of the button', () => {
  const said = (r) => page(state({ mm: r })).copyBox(listed);
  assert.match(said('busy'), / disabled>.*Checking…/);
  let h = said({ state: 'right', name: 'USA' });
  assert.match(h, /This Is the Right Version[^]*matches USA/);
  assert.doesNotMatch(h, /<button/);
  assert.match(said({ state: 'game' }), /This Is the Right Game/);
  // Not one of them: which ones are, and Look Again once another file is there.
  h = said({ state: 'other', names: ['USA', 'Japan'] });
  assert.match(h, /This May Be the Wrong Version[^]*The developer lists: USA, Japan[^]*copy-look/);
  assert.match(said({ state: 'other', names: [] }), /Your USA ROM \(\.z64\)/);
  assert.match(said({ state: 'packed' }), /This File Is Compressed[^]*copy-look/);
  h = said({ state: 'unsure' });
  assert.match(h, /can't be checked/);
  assert.doesNotMatch(h, /Right|Wrong/);
});

test('the check is asked for by game, and a look meanwhile drops it', async () => {
  const CP = state();
  let answer;
  const calls = [];
  const p = page(CP, (cmd, args) => { calls.push([cmd, args]); return new Promise((ok) => { answer = ok; }); });
  const going = p.cpCheck('mm');
  p.cpCheck('mm');
  assert.deepEqual(calls, [['android_check_copy', { id: 'mm' }]]);
  CP.checks = {};
  answer({ state: 'right', name: 'USA' });
  await going;
  assert.deepEqual(CP.checks, {});
  assert.match(js, /if \(look\) CP\.checks = \{\};/);
});

test("the core only opens a file its own look found, off the launcher's threads", () => {
  const fn = android.match(/pub async fn check_copy\([^]*?\n}\n/)[0];
  assert.match(fn, /phone-copies\.json/);
  assert.match(fn, /spawn_blocking\(move \|\| crate::phone_copies::check/);
  assert.match(read('src-tauri/src/lib.rs'), /async fn android_check_copy\(st: State<'_, App>, id: String\)/);
});
