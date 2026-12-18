// "Choose a Game" is the main button of a release that carries several games, wherever its big
// buttons show: on the release's page and on Home's banner. On its page it points at the games
// listed below; anywhere else there is no list, so it opens the release's page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The click handler's pick-game case, as app.js has it, run on its own.
function pickGame(box) {
  const start = app.indexOf("    case 'pick-game': {");
  assert.ok(start >= 0, 'the pick-game action is there');
  const end = app.indexOf('\n    }\n', start) + '\n    }\n'.length;
  const opened = [];
  const go = (...args) => opened.push(args);
  const document = { getElementById: (id) => (id === 'gp-includes' ? box : null) };
  const matchMedia = () => ({ matches: true });
  const run = new Function('id', 'go', 'document', 'matchMedia', `switch ('pick-game') {\n${app.slice(start, end)}}`);
  run('pack', go, document, matchMedia);
  return opened;
}

test('away from the release\'s page, Choose a Game opens it', () => {
  assert.deepEqual(pickGame(null), [['game', 'pack']]);
});

test('on the release\'s page, Choose a Game stays and points at its games', () => {
  const box = { scrollIntoView() {}, classList: { remove() {}, add() {} }, offsetWidth: 0, querySelector: () => null };
  assert.deepEqual(pickGame(box), []);
});
