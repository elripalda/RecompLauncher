const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

// A shortcut that couldn't start its game says why in the same window a failed restore uses
// (failedWindow: the first line plain, the reason muted under it, one OK; its own test is
// restore-failed-window.test.cjs), not a toast that can be gone before the player looks.
const app = readFileSync(join(__dirname, '../ui/app.js'), 'utf8');
const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const src = between('// A shortcut couldn\'t start its game', '// What there is to say about an update that didn\'t go in');

test('the shortcut-failed event opens the window', () => {
  assert.match(app, /T\.event\.listen\('shortcut-failed', \(\{ payload \}\) => shortcutFailed\(payload\)\);/);
});

test('the window is failedWindow, titled Game Not Started, with the whole message', () => {
  const calls = [];
  const failedWindow = (...args) => { calls.push(args); return Promise.resolve('ok'); };
  const shortcutFailed = runInNewContext(`${src}\nshortcutFailed`, { t: String, failedWindow, unsignedSaid: () => '', wrapperSaid: () => '', startSaid: () => '' });
  shortcutFailed('Your cloud save couldn\'t be put in place.\nThe game is running from its folder.');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'Game Not Started');
  assert.equal(calls[0][1], 'Your cloud save couldn\'t be put in place.\nThe game is running from its folder.');
});

test('a shortcut whose wrapper didn\'t start names the wrapper', () => {
  const calls = [];
  const wrapperSaid = (msg) => (msg === 'WRAPPER_MISSING|gamemoderun' ? 'gamemoderun isn\'t on this PC.' : '');
  const shortcutFailed = runInNewContext(`${src}\nshortcutFailed`, { t: String, failedWindow: (...args) => calls.push(args), unsignedSaid: () => '', wrapperSaid, startSaid: () => '' });
  shortcutFailed('WRAPPER_MISSING|gamemoderun');
  assert.deepEqual(calls, [['Game Not Started', 'gamemoderun isn\'t on this PC.']]);
});

test('a shortcut whose game Smart App Control blocked says so in words, not the code', () => {
  const calls = [];
  const unsignedSaid = (msg) => (msg === 'GAME_UNSIGNED|hopper.exe' ? 'Smart App Control blocked hopper.exe.' : '');
  const shortcutFailed = runInNewContext(`${src}\nshortcutFailed`, { t: String, failedWindow: (...args) => calls.push(args), unsignedSaid, wrapperSaid: () => '', startSaid: () => '' });
  shortcutFailed('GAME_UNSIGNED|hopper.exe');
  assert.deepEqual(calls, [['Game Not Started', 'Smart App Control blocked hopper.exe.']]);
});

// A start that wasn't set up, or couldn't run, answers with a tag and its details (play in lib.rs:
// NEED_COPY|<file>|<missing>, NEED_BUILD|<folder>, ...). The window says it in the words Play
// uses, never as the raw details: failedWindow only drops a tag, so "Game disc|a.iso" showed as it is.
const account = readFileSync(join(__dirname, '../ui/account.js'), 'utf8');
const windowSrc = account.slice(account.indexOf('function failedWindow('), account.indexOf('async function pickCloudSave('));
const saidSrc = between('// What a start that didn\'t happen', '// A shortcut couldn\'t start its game');
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);

const flatpakSaid = (msg) => (msg === 'FLATPAK_KEPT|no network' ? 'The version you had before is still installed.' : '');

// What the Game Not Started window says first, for the answer a shortcut's start gave.
function windowSays(msg) {
  const shown = [];
  const ask = (title, text) => { shown.push(text); return Promise.resolve('ok'); };
  const page = { t: String, tf: fill, N_: String, esc: String, ask, unsignedSaid: () => '', wrapperSaid: () => '', flatpakSaid, BUILD_CUT: 'Its last build didn\'t finish. Set it up again before you play.', cleanMsg: (m) => m.replace(/^BLOCKED\|[^|]*\|/, '') };
  runInNewContext(`${windowSrc}\n${saidSrc}\n${src}\nshortcutFailed(${JSON.stringify(msg)})`, page);
  return shown[0].match(/^<p>(.*?)<\/p>/)[1];
}

test('a Flatpak version that didn\'t go in is said in words', () => {
  assert.equal(windowSays('FLATPAK_KEPT|no network'), 'The version you had before is still installed.');
});

test('a copy without what the game reads names the files it lacks', () => {
  assert.equal(windowSays('NEED_COPY|Game disc|a.iso, b.bin'), 'The copy you picked doesn\'t have a.iso, b.bin. Pick the folder that holds them.');
});

test('a game whose copy isn\'t picked says to finish its files in Easy Setup', () => {
  assert.equal(windowSays('NEED_COPY|Game disc'), 'Finish choosing this game\'s files in Easy Setup.');
});

test('a build folder that\'s gone names the folder in a sentence', () => {
  assert.equal(windowSays('NEED_BUILD|/games/Some Game/build'), 'The game built from your copy isn\'t in /games/Some Game/build anymore. Pick your copy and it\'s built again.');
});

test('a build stopped partway says so', () => {
  assert.equal(windowSays('NEED_REBUILD|cut'), 'Its last build didn\'t finish. Set it up again before you play.');
});

test('a build made again from what its setup kept says the copy isn\'t needed', () => {
  assert.equal(windowSays('NEED_REBUILD|kept'), 'Your copy isn\'t needed: it\'s built again from what it kept last time.');
});

test('a setup that changed since the build says to pick the copy again', () => {
  assert.equal(windowSays('NEED_REBUILD|'), 'This game\'s setup changed since you built it. Pick your copy and it\'s built again.');
});

test('a Python game on a PC without Python says what to install', () => {
  assert.equal(windowSays('NEED_PYTHON|Some Game'), 'Some Game starts with a Python program, and Python 3 isn\'t on this PC. Install it from python.org, then press Play again.');
});

test('a file Windows Security blocked is said without its tag and name in front', () => {
  assert.equal(windowSays('BLOCKED|game.exe|Windows Security blocked game.exe: it thinks the file is harmful.'), 'Windows Security blocked game.exe: it thinks the file is harmful.');
});
