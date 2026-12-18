// Set Game Executable on Windows: a release can start its game with a script (PLAY.bat, Start.cmd),
// which Play runs like a program, so both pickers offer them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const has = (name) => new RegExp(`^(?:async )?function ${name}\\(`, 'm').test(app);
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// What chooseProgram asks the file picker for, on Windows.
async function pickerAsked() {
  const names = ['chooseProgram', 'fbTakes', 'programFilters'].filter(has);
  let asked = null;
  const S = { os: 'windows', library: { g: { path: 'C:\\Games\\g' } }, easy: new Set(), setup: {} };
  const pickFile = async (o) => { asked = o; return null; };
  const run = new Function('S', 't', 'pickFile', `${names.map(fn).join(';\n')}; return { chooseProgram, fbTakes };`);
  const { chooseProgram, fbTakes } = run(S, (x) => x, pickFile);
  await chooseProgram('g');
  return (name) => fbTakes(asked, { name });
}

test('Set Game Executable on Windows offers start scripts as well as programs', async () => {
  const takes = await pickerAsked();
  assert.equal(takes('Game.exe'), true);
  assert.equal(takes('PLAY.bat'), true);
  assert.equal(takes('Start.cmd'), true);
  assert.equal(takes('readme.txt'), false);
});

test('both program pickers ask for the same files', () => {
  const pickers = [...app.matchAll(/pickFile\(\{ title: t\('The program that starts the game'\)[^\n]*/g)].map((m) => m[0]);
  assert.equal(pickers.length, 2);
  for (const p of pickers) assert.match(p, /filters: programFilters\(\)/);
});
