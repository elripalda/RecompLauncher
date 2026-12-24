// #953: the Library's Ready to play filter: the installed games with nothing left to set up first,
// the other side of Needs your copy.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setupReads } = require('./steps-context.cjs');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => (app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm')) || [''])[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

// The real Library page over these installed games. easy: the ones Easy Setup sets up; missing: the
// ones whose folder is gone; own: more about an installed game; setup: what was read of its setup;
// titles: the game an installed version is of.
function library(ids, { easy = [], missing = [], saved = [], own = {}, setup = {}, titles = {}, filter = 'all' } = {}) {
  const game = (id) => ({ id, name: id, title: titles[id] });
  const S = {
    lq: '', lib: { filter, sort: 'az', origin: '' }, library: Object.fromEntries(ids.map((id) => [id, { id, name: id, ...own[id] }])),
    updates: {}, setup, easy: new Set(easy), missing: new Set(missing), settings: { ui: {} },
  };
  const c = vm.createContext({
    S, N_: (s) => s, t: (s) => s, esc: String, tf: (s, v) => s.replace('{n}', v.n), tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n), fmtNum: String,
    parentId: (id) => id, byId: game, libApp: (g) => game(g.id), libRecs: () => Object.values(S.library), libConsoles: () => [],
    savedItems: () => saved.map((id) => ({ g: { id, name: id }, a: game(id), saved: true })), favs: () => [],
    index: () => ({ titles: new Map(Object.values(titles).map((x) => [x, {}])) }), devOn: () => false, originName: String, SEARCH: '', BRANCH_S: '', STAR: '',
    libWide: () => false, libTile: () => 168,
  });
  c.libraryGrid = () => c.libList().map((x) => `<i data-game="${x.a.id}"></i>`).join('');
  const consts = ['playsAlready', 'setupStatus', 'easyNotReady'].map(line);
  const fns = ['gameCount', 'needsCopySetup', 'readyToPlay', 'readyGames', 'libFilterOk', 'libList', 'pageLibrary'].map(fn);
  vm.runInContext([...consts, ...fns].join('\n'), c);
  const draw = () => {
    const html = c.pageLibrary();
    const chip = html.match(/data-f="ready">([^<]*) <b>(\d+)<\/b>/);
    return { chip: chip && [chip[1], Number(chip[2])], games: [...html.matchAll(/data-game="([^"]+)"/g)].map((m) => m[1]) };
  };
  return { S, c, draw, ...draw() };
}

test('with a game still waiting for its copy, the filter counts the others', () => {
  assert.deepEqual(library(['disc', 'plain'], { easy: ['disc'] }).chip, ['Ready to play', 1]);
});

test('the filter lists only the games that are ready', () => {
  assert.deepEqual(library(['disc', 'plain'], { easy: ['disc'], filter: 'ready' }).games, ['plain']);
});

test('a game whose button says Easy Setup is not ready, brought in with its files or not', () => {
  const about = { easy: ['brought'], own: { brought: { files_in_place: true } }, setup: { brought: { status: { ready: false } } } };
  assert.deepEqual(library(['brought', 'plain'], { ...about, filter: 'ready' }).games, ['plain']);
});

test('two versions of one game count once, as the filter shows them', () => {
  const l = library(['disc', 'one', 'two'], { easy: ['disc'], titles: { one: 'Twin', two: 'Twin' }, filter: 'ready' });
  assert.deepEqual([l.chip[1], l.games.length], [1, 1]);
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

// The real Library page, open with the filter on, and the real setup reads. Each game's setup is
// answered with answer(id, ready), and nextFrame() runs what waits for the next frame. draws: what
// each redraw showed.
function openLibrary(ids, about) {
  const l = library(ids, { ...about, filter: 'ready' });
  const { c } = l, asked = {}, frames = [], draws = [];
  const list = { isConnected: true, focus() { c.document.activeElement = list; } };
  Object.assign(l.S, { view: 'library' });
  Object.assign(c, {
    window: {}, refreshGame() {},
    document: { activeElement: list, body: { classList: { contains: () => false } } },
    invoke: (cmd, { id }) => new Promise((ok) => { (asked[id] = asked[id] || []).push(ok); }),
    requestAnimationFrame: (f) => frames.push(f),
    // As the page's own redraw does with a tile it moves: the focus goes off it.
    render(keepScroll) { draws.push({ keepScroll, ...l.draw() }); c.document.activeElement = c.document.body; },
  });
  vm.runInContext(`${setupReads()}\nlet libraryDraw = 0;\n${fn('drawLibrarySoon')}`, c);
  const reads = ids.map((id) => (about.easy.includes(id) ? c.loadSetup(id) : null));
  return {
    ...l, c, list, draws, first: l.draw(),
    reads: () => Object.values(asked).flat().length,
    async answer(id, ready) { asked[id].at(-1)({ needs: 'disc', status: { ready } }); await reads[ids.indexOf(id)]; },
    nextFrame() { for (const f of frames.splice(0)) f(); },
  };
}
const picked = (id) => ({ [id]: { setup_inputs: { disc: '/roms/game.iso' } } });

test('a setup read that ends in the open Library takes a game that isn\'t set up out of the filter and its count', async () => {
  const l = openLibrary(['half', 'disc', 'plain'], { easy: ['half', 'disc'], own: picked('half') });
  assert.deepEqual([l.first.chip[1], l.first.games], [2, ['half', 'plain']]);
  await l.answer('half', false);
  l.nextFrame();
  assert.equal(l.draws.length, 1);
  assert.deepEqual([l.draws[0].chip[1], l.draws[0].games], [1, ['plain']]);
});

test('setup reads that end together draw the Library once, and drawing it starts no new read', async () => {
  const l = openLibrary(['one', 'two', 'three', 'plain'], { easy: ['one', 'two', 'three'] });
  for (const id of ['one', 'two', 'three']) await l.answer(id, false);
  l.nextFrame();
  l.nextFrame();
  assert.equal(l.draws.length, 1);
  assert.equal(l.reads(), 3);
});

test('that redraw keeps the place in the list and the focus', async () => {
  const l = openLibrary(['disc', 'plain'], { easy: ['disc'] });
  await l.answer('disc', false);
  l.nextFrame();
  assert.equal(l.draws[0].keepScroll, true);
  assert.equal(l.c.document.activeElement, l.list);
});

// The redraw uses the filters' buttons again from the left, whatever filter each one was.
for (const [what, before, after, on] of [
  ['stays on its filter when one before it goes', ['all', 'ready', 'setup'], ['all', 'setup'], ['setup', 'setup']],
  ['goes to All when its filter goes', ['all', 'ready', 'setup'], ['all', 'setup'], ['ready', 'all']],
  ['goes to All when its filter was the last one', ['all', 'ready'], ['all'], ['ready', 'all']],
]) {
  test(`the focus on a filter ${what}`, async () => {
    const l = openLibrary(['disc', 'plain'], { easy: ['disc'] }), { document } = l.c;
    const chip = (f) => ({ isConnected: true, dataset: { act: 'libf', f }, focus() { document.activeElement = this; } });
    const chips = before.map(chip);
    l.c.$ = (q) => chips.find((b) => q === `.chips [data-f="${b.dataset.f}"]`) || null;
    l.c.render = () => {
      for (const gone of chips.splice(after.length)) {
        gone.isConnected = false;
        if (document.activeElement === gone) document.activeElement = document.body;
      }
      after.forEach((f, i) => { chips[i].dataset.f = f; });
    };
    document.activeElement = chips[before.indexOf(on[0])];
    await l.answer('disc', false);
    l.nextFrame();
    assert.equal(document.activeElement.dataset?.f, on[1]);
  });
}

test('a Library left before the next frame is not drawn over the page that\'s open now', async () => {
  const l = openLibrary(['disc', 'plain'], { easy: ['disc'] });
  await l.answer('disc', false);
  l.S.view = 'home';
  l.nextFrame();
  assert.equal(l.draws.length, 0);
});

test('under Big Picture the Library is left alone: closing Big Picture draws it', async () => {
  const l = openLibrary(['disc', 'plain'], { easy: ['disc'] });
  l.c.document.body.classList.contains = (name) => name === 'tv-on';
  await l.answer('disc', false);
  l.nextFrame();
  assert.equal(l.draws.length, 0);
});
