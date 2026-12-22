// #953: the Library's Ready to play filter: the installed games with nothing left to set up first,
// the other side of Needs your copy.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => (app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm')) || [''])[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

// The real Library page over these installed games. easy: the ones Easy Setup sets up; steps: the
// ones whose developer has steps to follow; missing: the ones whose folder is gone.
function library(ids, { easy = [], steps = [], missing = [], saved = [], filter = 'all' } = {}) {
  const game = (id) => ({ id, name: id, setup_required: steps.includes(id) });
  const S = {
    lq: '', lib: { filter, sort: 'az', origin: '' }, library: Object.fromEntries(ids.map((id) => [id, { id, name: id }])),
    updates: {}, setup: {}, easy: new Set(easy), missing: new Set(missing), settings: { ui: {} },
  };
  const c = vm.createContext({
    S, N_: (s) => s, t: (s) => s, esc: String, tf: (s, v) => s.replace('{n}', v.n), tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n), fmtNum: String,
    parentId: (id) => id, byId: game, libApp: (g) => game(g.id), libRecs: () => Object.values(S.library), libConsoles: () => [],
    savedItems: () => saved.map((id) => ({ g: { id, name: id }, a: game(id), saved: true })), favs: () => [], feedsCopy: (a) => S.easy.has(a.id),
    index: () => ({ titles: new Map() }), gameCount: (l) => l.length, devOn: () => false, originName: String, SEARCH: '', BRANCH_S: '', STAR: '',
    libWide: () => false, libTile: () => 168,
  });
  c.libraryGrid = () => c.libList().map((x) => `<i data-game="${x.a.id}"></i>`).join('');
  const consts = ['needsSetup', 'playsAlready', 'setupDone'].map(line);
  const fns = ['needsCopySetup', 'readyToPlay', 'readyGames', 'libFilterOk', 'libList', 'pageLibrary'].map(fn);
  vm.runInContext([...consts, ...fns].join('\n'), c);
  const html = c.pageLibrary();
  const chip = html.match(/data-f="ready">([^<]*) <b>(\d+)<\/b>/);
  return { S, chip: chip && [chip[1], Number(chip[2])], games: [...html.matchAll(/data-game="([^"]+)"/g)].map((m) => m[1]) };
}

test('with a game still waiting for its copy, the filter counts the others', () => {
  assert.deepEqual(library(['disc', 'plain'], { easy: ['disc'] }).chip, ['Ready to play', 1]);
});

test('the filter lists only the games that are ready', () => {
  assert.deepEqual(library(['disc', 'plain'], { easy: ['disc'], filter: 'ready' }).games, ['plain']);
});

test('a game whose developer\'s steps are still to do is not ready', () => {
  assert.deepEqual(library(['plain', 'steps'], { steps: ['steps'], filter: 'ready' }).games, ['plain']);
});

test('a game whose folder is missing is not ready', () => {
  assert.deepEqual(library(['away', 'plain'], { missing: ['away'], filter: 'ready' }).games, ['plain']);
});

test('a saved game that isn\'t installed is not ready', () => {
  assert.deepEqual(library(['disc', 'plain'], { easy: ['disc'], saved: ['later'], filter: 'ready' }).games, ['plain']);
});

test('with every installed game ready there is no filter, and the Library shows them all', () => {
  const l = library(['one', 'two'], { filter: 'ready' });
  assert.equal(l.chip, null);
  assert.equal(l.S.lib.filter, 'all');
  assert.deepEqual(l.games, ['one', 'two']);
});

test('with none ready there is no filter', () => {
  assert.equal(library(['disc'], { easy: ['disc'] }).chip, null);
});
