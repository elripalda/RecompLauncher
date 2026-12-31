// Launch options read like Steam's: variables and a program to start the game through before
// %command%, arguments after it. Plain text without %command% stays arguments, as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const lib = fs.readFileSync(path.join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
const dialog = app.match(/^function launchOptions\([^]*?^}/m)[0];
const HELP = 'To set variables for the game or start it through another program, write them before %command%, like Steam: NAME=value %command% --option, or gamemoderun %command%.';

test('the launch options dialog says what can go before %command%', () => {
  let html = '';
  const field = { focus() {}, select() {}, addEventListener() {} };
  const modal = (h) => { html = h; return {}; };
  const context = { S: { library: { g: { name: 'Hopper' } } }, modal, $: () => field, esc: String, t: String, tf: String };
  vm.runInNewContext(`${dialog}\nlaunchOptions('g');`, context);
  assert.ok(html.includes(`<p>${HELP}</p>`));
});

test('saving launch options refuses ones the launcher can\'t read', () => {
  assert.match(lib, /if let Some\(a\) = args \{\s*launch_options::parse\(&a\)\.map_err\(Error::Msg\)\?;/);
});

test('Play wraps the command and sets the player\'s variables after everyone else\'s, so theirs win', () => {
  const play = lib.slice(lib.indexOf('let player = if clean'), lib.indexOf('// Recomp Achievements (test accounts)'));
  assert.ok(play.indexOf('for (k, v) in &game_env') < play.indexOf('for (k, v) in &player.env'));
  assert.match(play, /args\.extend\(player\.args\.iter\(\)\.cloned\(\)\)/);
  assert.match(play, /if !player\.wrapper\.is_empty\(\) \{[\s\S]*?wrap_command\(cmd, &player\.wrapper\)/);
});

test('every language has the new line', () => {
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !['en-GB.json', 'fr-CA.json'].includes(f))) {
    const v = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))[HELP];
    assert.ok(v && v.includes('%command%') && v.includes('NAME=value') && v.includes('gamemoderun %command%'), f);
  }
});

// The core's reasons are fixed texts (consts), so the window's fail() finds them in every language.
test('every reason launch options are refused is translated', () => {
  const rs = fs.readFileSync(path.join(__dirname, '../src-tauri/src/launch_options.rs'), 'utf8');
  const reasons = [...rs.matchAll(/^pub const [A-Z_]+: &str = "([^"]+)";/gm)].map((m) => m[1]).filter((s) => s !== '%command%');
  assert.equal(reasons.length, 5);
  assert.doesNotMatch(rs, /Err\(format!/);
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !['en-GB.json', 'fr-CA.json'].includes(f))) {
    const lang = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const r of reasons) assert.ok(lang[r], `${f}: ${r}`);
  }
  assert.equal(failSays(reasons[0], (x) => `translated: ${x}`), `translated: ${reasons[0]}`);
});

// app.js's fail(), and its listener for the core's 'toast' event, in a sandbox: what the player is
// shown when `run` is called with the error.
function shownBy(run, error, t = String) {
  const src = app.slice(app.indexOf('// Smart App Control stopped a program'), app.indexOf('// Markdown from README sections'));
  const listener = app.match(/^T\.event\.listen\('toast', .*$/m)[0];
  const tf = (s, v) => t(s).replace(/\{(\w+)\}/g, (m, k) => v[k]);
  let shown = '';
  const heard = {};
  const T = { event: { listen: (name, cb) => { heard[name] = cb; } } };
  const toast = (m) => { shown = m; };
  const context = { T, t, tf, N_: String, toast };
  const fail = vm.runInNewContext(`${src}\n${listener}\nfail`, context);
  run({ fail, heard }, error);
  return shown;
}
const failSays = (error, t) => shownBy(({ fail }, e) => fail(e), error, t);
// Play in the tray menu sends its error as this event (tray.rs).
const toastEventSays = (payload) => shownBy(({ heard }, p) => heard.toast({ payload: p }), payload);

test('a missing wrapper is named, with what to do about it', () => {
  assert.equal(failSays('WRAPPER_MISSING|gamemoderun'), 'gamemoderun isn\'t on this PC. It\'s set in this game\'s launch options: install it, or remove it there.');
});

test('a wrapper that didn\'t start comes with the system\'s own words', () => {
  assert.equal(failSays('WRAPPER_FAILED|wrap|Permission denied (os error 13)'), 'Couldn\'t start wrap, which is set in this game\'s launch options: Permission denied (os error 13)');
});

test('every other way a wrapper fails names it', () => {
  for (const code of ['BLOCKED', 'UNSIGNED', 'DENIED', 'MEMORY']) assert.match(failSays(`WRAPPER_${code}|wrap.exe`), /wrap\.exe/);
});

// What the player can do about a program Smart App Control blocked. The game's developer can sign
// the game, not a program the player put in the launch options.
const UNSIGNED_SIGN = 'Ask the game\'s developer to sign it.';
const UNSIGNED_OFF = 'Or turn Smart App Control off in Windows Security → App & browser control → Smart App Control settings, since Windows can\'t allow just one program. On a work or school PC, ask whoever manages it.';

test('a wrapper Smart App Control blocked isn\'t the game developer\'s to sign', () => {
  assert.ok(!failSays('WRAPPER_UNSIGNED|wrap.exe').includes(UNSIGNED_SIGN));
});

test('a wrapper Smart App Control blocked can be removed, or let through', () => {
  assert.equal(failSays('WRAPPER_UNSIGNED|wrap.exe'), `Smart App Control blocked wrap.exe, because it isn't signed. It's set in this game's launch options: remove it there to play. ${UNSIGNED_OFF}`);
});

test('a game Smart App Control blocked is named, with what to do about it', () => {
  assert.equal(failSays('GAME_UNSIGNED|hopper.exe'), `Smart App Control blocked hopper.exe, because it isn't signed. ${UNSIGNED_SIGN} ${UNSIGNED_OFF}`);
});

test('Play from the tray menu says a block by Smart App Control in words too', () => {
  assert.equal(toastEventSays('GAME_UNSIGNED|hopper.exe'), `Smart App Control blocked hopper.exe, because it isn't signed. ${UNSIGNED_SIGN} ${UNSIGNED_OFF}`);
});

test('a Flatpak version that didn\'t go in says the one before is still there, and what Flatpak said', () => {
  const said = failSays('FLATPAK_KEPT|error: no | network');
  assert.match(said, /still installed.*Updates tab/);
  assert.ok(said.endsWith('Flatpak says: error: no | network'));
});

test('an error about something else is shown as it was', () => {
  assert.equal(failSays('PICK_EXE|The launcher couldn\'t tell which program starts the game.'), 'The launcher couldn\'t tell which program starts the game.');
});

test('Play from the tray menu names a missing wrapper too', () => {
  assert.equal(toastEventSays('WRAPPER_MISSING|gamemoderun'), 'gamemoderun isn\'t on this PC. It\'s set in this game\'s launch options: install it, or remove it there.');
});

test('a plain sentence from the core is shown as it is', () => {
  assert.equal(toastEventSays('Hopper: the save could not be sent.'), 'Hopper: the save could not be sent.');
});
