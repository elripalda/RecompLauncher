// Big Picture's page with one game's saves. It was read once while the launcher ran, so a save
// copied after playing wasn't on it until the launcher was started again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

function fnTv(name) {
  const at = tv.search(new RegExp(`^  (async )?function ${name}\\(`, 'm'));
  assert.ok(at >= 0, name);
  return tv.slice(at, tv.indexOf('\n  }', at) + 4);
}
const savesListener = () => (tv.match(/^  T\.event\.listen\('saves'.*$/m) || [''])[0];

// go, back and loadGameSaves as tv.js has them. The page asks as pageGameSaves does.
function bigPicture(answers) {
  const heard = {};
  const c = vm.createContext({
    TV: { on: true, view: 'game', arg: 'zelda', back: [], saves: {}, sheet: null, scrollY: 0 },
    S: { saveNext: {} }, GAMEVIEWS: ['game', 'gsaves'], asked: [], heard, focused: () => null, calm: () => true, ios: () => false,
    sfx() {}, setScroll() {}, saveIdOf: (id) => id, loadSaveStatus() {},
    T: { event: { listen: (name, f) => { heard[name] = f; } } },
    invoke: async (cmd, { id }) => { c.asked.push(`${cmd} ${id}`); return answers.shift(); },
    draw(again) {
      if (again || c.TV.view !== 'gsaves' || c.TV.saves[c.TV.arg] !== undefined) return;
      c.TV.saves[c.TV.arg] = 'loading';
      c.loadGameSaves(c.TV.arg);
    },
  });
  vm.runInContext([fnTv('loadGameSaves'), fnTv('go'), fnTv('rowAt'), fnTv('back'), savesListener()].join('\n'), c);
  return c;
}
const settled = () => new Promise((r) => setImmediate(r));

test('opening a game\'s saves again reads them again', async () => {
  const c = bigPicture([{ local: ['one'] }, { local: ['two', 'one'] }]);
  c.go('gsaves', 'zelda');
  await settled();
  c.back();
  c.go('gsaves', 'zelda');
  await settled();
  assert.deepEqual([...c.TV.saves.zelda.local], ['two', 'one']);
});

test('saves that change while the page is open are read again', async () => {
  const c = bigPicture([{ local: ['one'] }, { local: ['two', 'one'] }]);
  c.go('gsaves', 'zelda');
  await settled();
  assert.ok(c.heard.saves, 'the page hears about saves');
  c.heard.saves({ payload: { id: 'zelda' } });
  await settled();
  assert.deepEqual([...c.TV.saves.zelda.local], ['two', 'one']);
});

test('saves that change with another page open ask nothing', async () => {
  const c = bigPicture([]);
  assert.ok(c.heard.saves, 'the page hears about saves');
  c.heard.saves({ payload: { id: 'zelda' } });
  await settled();
  assert.equal(c.asked.length, 0);
});

test('coming back to a game\'s saves reads them again', async () => {
  const c = bigPicture([{ signedIn: false }, { signedIn: true }]);
  c.go('gsaves', 'zelda');
  await settled();
  c.go('account');
  c.back();
  await settled();
  assert.equal(c.TV.saves.zelda.signedIn, true);
});
