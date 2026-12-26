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
  const src = js.slice(js.indexOf('  async function cpLoad(look) {'), js.indexOf('  const copiesLine = '));
  const f = new Function('CP', 'S', 'invoke', 'esc', 't', 'tf', 'ic', 'soon', 'toast', 'cleanMsg', `${src}\nreturn { copyBox, canCheck, cpCheck, cpLoad };`);
  return f(CP, { os: 'android' }, invoke, String, (s) => s, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), (k) => `[${k}]`, () => {}, () => {}, String);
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
  // An input with the id "game" stands in for the older block, as in the core: its dumps don't count.
  const old = { label: 'Old', dumps: [{ crc32: '00' }] };
  assert.equal(canCheck({ id: 'mm', launcher: { game: old, inputs: [{ id: 'game', label: 'New' }] } }), false);
  assert.equal(canCheck({ id: 'mm', launcher: { game: old, inputs: [{ id: 'two', label: 'New' }] } }), true);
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
  assert.deepEqual(calls, [['android_check_copy', { id: 'mm', path: '/s/mm.z64' }]]);
  const checked = answer;
  const looking = p.cpLoad(true);
  answer({ access: true, looked: true, files: [file] });
  await looking;
  checked({ state: 'right', name: 'USA' });
  await going;
  assert.deepEqual(CP.checks, {});
  assert.doesNotMatch(p.copyBox(listed), /Right Version/);
});

test("it's for the file found for that game, never another game's", async () => {
  const CP = state(), calls = [];
  const p = page(CP, async (cmd, args) => { calls.push(args); return { state: 'unsure' }; });
  await p.cpCheck('banjo');
  assert.deepEqual([calls, CP.checks], [[], {}]);
  await p.cpCheck('mm');
  assert.deepEqual([calls, CP.checks], [[{ id: 'mm', path: '/s/mm.z64' }], { mm: { state: 'unsure' } }]);
});

test('a file that is gone has the phone looked through again', async () => {
  const CP = state(), calls = [];
  const p = page(CP, async (cmd) => { calls.push(cmd); if (cmd === 'android_check_copy') throw 'gone'; return { access: true, looked: true, files: [] }; });
  await p.cpCheck('mm');
  await new Promise(setImmediate);
  assert.deepEqual(calls, ['android_check_copy', 'android_copies']);
  assert.deepEqual([CP.files, CP.checks, CP.busy], [[], {}, false]);
});

test("the core only opens a file its own look found, off the launcher's threads", () => {
  const fn = android.match(/pub async fn check_copy\([^]*?\n}\n/)[0];
  assert.match(fn, /phone-copies\.json/);
  // The file the page shows, and only one the look found for that game.
  assert.match(fn, /str_of\(c, "path"\) == path && c\.get\("games"\)/);
  assert.match(fn, /spawn_blocking\(move \|\| crate::phone_copies::check/);
  assert.match(read('src-tauri/src/lib.rs'), /async fn android_check_copy\(st: State<'_, App>, id: String, path: String\)/);
});
