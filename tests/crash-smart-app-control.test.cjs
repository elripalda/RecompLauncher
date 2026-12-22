const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The crash window's "Windows blocked the program" check, as app.js has it: the exit code and what
// the game printed last.
function blockedByWindows(code, said) {
  const line = app.split('\n').find((l) => l.includes('const sac = '));
  assert.ok(line);
  const check = line.slice(line.indexOf('const sac = ') + 'const sac = '.length).replace(/;\s*$/, '');
  return new Function('p', 'said', `return ${check};`)({ code }, said);
}

test('a block in another language is told by the Windows error number', () => {
  const said = 'game: could not start C:\\Games\\game.exe: Uma política de Controle de Aplicativo bloqueou este arquivo. (os error 4551).';
  assert.ok(blockedByWindows(121, said));
});

test('the other Windows error number for a blocked program counts too', () => {
  assert.ok(blockedByWindows(1, 'launcher: spawn failed (os error 4556)'));
});

test('the English Windows message still counts', () => {
  assert.ok(blockedByWindows(121, 'An Application Control policy has blocked this file. (os error 4551)'));
});

test('another Windows error number is not a block', () => {
  assert.ok(!blockedByWindows(1, 'game: could not open save.dat (os error 2)'));
});

test('a longer number that starts the same is not a block', () => {
  assert.ok(!blockedByWindows(1, 'game: request failed (os error 45512)'));
});

test('the crash window says the recomp was blocked, then what to do about it', () => {
  const said = app.slice(app.indexOf('// Smart App Control stopped a program'), app.indexOf('// The program the player starts the game through'));
  const text = new Function('N_', 'tf', `${said}\nreturn unsignedText('CRASH');`)(String, String);
  assert.ok(text.startsWith('Smart App Control (or an app policy on this PC) blocked this recomp, because it isn\'t signed. Ask the game\'s developer to sign it. '));
});
