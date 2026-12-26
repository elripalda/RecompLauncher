const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Achievements narrows game titles and counts before applying the progress filter', () => {
  const source = fs.readFileSync(path.join(__dirname, '../ui/achievements.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
  const sMatch = vm.runInNewContext(app.slice(app.indexOf('const fold ='), app.indexOf('window.sMatch =')) + 'sMatch');
  const A = { gameQuery: '  FOX ', gfilter: 'all' };
  const games = () => [{ id: 'Red Fox', unlocked: 1 }, { id: 'Blue Fox' }, { id: 'Wolf' }];
  const same = (v) => v;
  const empty = () => '';
  const render = vm.runInNewContext(source.match(/^  function gameResults\(\) \{[\s\S]*?^  \}/m)[0] + '\ngameResults', {
    A, games, sMatch, nameOf: (g) => g.id, S: { library: {} }, t: same, esc: same, fmtN: same,
    beatenIds: empty, isPlaying: empty, isBeaten: empty, cat: empty, cov: empty,
    bar: empty, tf: empty, evenCols: empty, STARP: '',
  });
  const result = render();
  assert.match(result, /All 2/);
  assert.match(result, /Red Fox/);
  assert.doesNotMatch(result, /Wolf/);
  A.gameQuery = 'red-fox';
  assert.match(render(), /Red Fox/);
  A.gameQuery = 'fox';
  A.gfilter = 'none';
  assert.match(render(), /Blue Fox/);
  assert.doesNotMatch(render(), /Red Fox/);
  A.gameQuery = 'missing';
  assert.match(render(), /No games match this filter/);
  A.gameQuery = '';
  assert.match(render(), /Wolf/);
});
