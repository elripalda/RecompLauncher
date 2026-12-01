// Home has more rows: one for the game played longest, then one per kind of game (Shooters,
// Racing…), a few at a time as it scrolls down, each with a See All of its whole list.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8').replace(/\r\n/g, '\n');
const body = (name) => phone.match(new RegExp(`function ${name}\\([^)]*\\) \\{[^]*?\\n  \\}\\n`))[0];

function genresOf(library, apps) {
  const run = new Function('S', 'pool', 'libApp', 'GENRES', `${body('homeGenres')} return homeGenres();`);
  const byId = Object.fromEntries(apps.map((a) => [a.id, a]));
  return run({ library }, () => apps, (g) => byId[g.id], { action: 'Action', racing: 'Racing', shooter: 'Shooters', puzzle: 'Puzzle' });
}

test('kinds of game with a few games get a row, the ones played most first', () => {
  const apps = [];
  for (let i = 0; i < 6; i++) apps.push({ id: 'a' + i, genre: 'action' });
  for (let i = 0; i < 4; i++) apps.push({ id: 'r' + i, genre: 'racing' });
  for (let i = 0; i < 5; i++) apps.push({ id: 's' + i, genre: 'shooter' });
  for (let i = 0; i < 3; i++) apps.push({ id: 'p' + i, genre: 'puzzle' });
  assert.deepEqual(genresOf({}, apps), ['action', 'shooter', 'racing']);
  assert.deepEqual(genresOf({ r1: { id: 'r1', played_secs: 600 } }, apps), ['racing', 'action', 'shooter']);
});

test('Home shows the played row and a few kinds, and more as it scrolls', () => {
  const home = body('viewHome');
  assert.match(home, /\['popular', 'updated', 'new', 'played'\]/);
  assert.match(home, /genres\.slice\(0, P\.homeN\)/);
  assert.match(home, /seeAll\('genre:' \+ g\)/);
  assert.match(body('moreRows'), /P\.homeN \+= HOME_STEP/);
  assert.match(phone, /if \(n\.id === 'ph-v-home'\) moreRows\(n\);\n      if \(still\(\)\) return;/);
});

test('Because You Played leaves out the game itself and games already here', () => {
  const rl = body('rowList');
  assert.match(rl, /const like = \(a\) => a\.id !== top\.id && !haveAny\(a\);/);
  assert.match(rl, /tf\('Because You Played \{name\}', \{ name: top\.name \}\)/);
});
