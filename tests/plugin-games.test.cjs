// A game a plugin added: the plugin's icon and name on its tile and its page (Big Picture's too), the
// Library's From Plugins filter, no way to pair it with a listing, and what uninstalling it offers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const fn = (name, src = app) => src.match(new RegExp(`^( *)(async )?function ${name}\\([^]*?^\\1}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const say = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const engine = (more) => ({ id: 'own-hopper', name: 'Hopper', local: true, tag: 'own', path: '/games/Hopper', added_by: { plugin: 'ps2-engine', name: 'PS2 Engine', icon: '/covers/plugin-1.svg', ...more } });
const mine = { id: 'own-mine', name: 'Mine', local: true, tag: 'own', path: '/games/Mine' };

function mark(g) {
  const c = vm.createContext({ esc, tf: say, media: (u) => 'asset:' + u });
  vm.runInContext([line('PUZZLE'), line('plugMarkSay'), fn('plugMark')].join('\n'), c);
  return c.plugMark(g, 'badge');
}

test('the mark is the plugin\'s icon and name, and says in words where the game is from', () => {
  const html = mark(engine());
  assert.match(html, /<img src="asset:local:\/covers\/plugin-1\.svg" alt=""><b>PS2 Engine<\/b>/);
  assert.match(html, /role="img" aria-label="From the plugin PS2 Engine" title="From the plugin PS2 Engine"/);
});

test('a plugin with no icon gets the launcher\'s own plugin icon', () => {
  const html = mark(engine({ icon: undefined }));
  assert.match(html, /<svg [^]*<\/svg><b>PS2 Engine<\/b>/);
  assert.doesNotMatch(html, /<img/);
});

test('a plugin\'s name is text, never markup', () => {
  assert.doesNotMatch(mark(engine({ name: '<img src=x>' })), /<img src=x>/);
});

test('the launcher\'s plugin icon is there for the first page, which is drawn before plugins.js loads', () => {
  const index = read('index.html');
  assert.ok(index.indexOf('src="app.js') < index.indexOf('src="plugins.js'));
  assert.doesNotMatch(read('plugins.js'), /^const PUZZLE/m);
});

// The real Library page over these games.
function library(games, filter = 'all') {
  const S = { lq: '', lib: { filter, sort: 'az', origin: '' }, library: Object.fromEntries(games.map((g) => [g.id, g])), updates: {}, setup: {}, easy: new Set(), missing: new Set(), settings: { ui: {} } };
  const c = vm.createContext({
    S, N_: (s) => s, t: (s) => s, esc, tf: say, tn: (n, one, many) => say(n === 1 ? one : many, { n }), fmtNum: String, parentId: (id) => id,
    byId: () => null, libApp: (g) => ({ id: g.id, name: g.name }), libRecs: () => Object.values(S.library), libConsoles: () => [], savedItems: () => [], favs: () => [],
    index: () => ({ titles: new Map() }), devOn: () => false, originName: String, SEARCH: '', BRANCH_S: '', STAR: '', libWide: () => false, libTile: () => 168,
  });
  c.libraryGrid = () => c.libList().map((x) => `<i data-game="${x.a.id}"></i>`).join('');
  const consts = ['playsAlready', 'setupStatus', 'easyNotReady'].map(line);
  const fns = ['gameCount', 'needsCopySetup', 'readyToPlay', 'readyGames', 'libFilterOk', 'libList', 'pageLibrary'].map((n) => fn(n));
  vm.runInContext([...consts, ...fns].join('\n'), c);
  const html = c.pageLibrary();
  const chip = html.match(/data-f="plug">([^<]*) <b>(\d+)<\/b>/);
  return { S, chip: chip && [chip[1], Number(chip[2])], games: [...html.matchAll(/data-game="([^"]+)"/g)].map((m) => m[1]) };
}

test('From Plugins counts and lists only the games plugins added', () => {
  const l = library([engine(), mine], 'plug');
  assert.deepEqual(l.chip, ['From Plugins', 1]);
  assert.deepEqual(l.games, ['own-hopper']);
});

test('with no game from a plugin the filter isn\'t there, and one left on goes back to All', () => {
  const l = library([mine], 'plug');
  assert.equal(l.chip, null);
  assert.equal(l.S.lib.filter, 'all');
});

function manage(g) {
  const none = () => [];
  const c = vm.createContext({
    S: { library: { [g.id]: g }, shots: { [g.id]: [] }, uninstalling: new Set(), os: 'linux' }, t: (s) => s, tf: say, esc, loadBuilds() {}, loadShots() {}, staysInLibrary: () => false,
    manageStartRows: none, manageFileRows: none, isLab: () => false, isSF: () => false,
  });
  vm.runInContext([line('madeForPlugin'), fn('manageUpdateRows'), fn('manageTab')].join('\n'), c);
  return c.manageTab({ id: g.id });
}

test('only a game of the player\'s own can be paired with a project', () => {
  assert.match(manage(mine), /project-association/);
  assert.doesNotMatch(manage(engine()), /project-association/);
});

test('Uninstall is offered for a folder the launcher made, Remove for one that was there', () => {
  assert.match(manage(engine({ folder: '/games/Hopper' })), /data-act="uninstall"/);
  assert.match(manage(engine()), /data-act="dev-remove"/);
});

const TEXTS = [line('savesNotKept'), line('madeForPlugin'), line('folderPicks'), line('picksGoToo'), fn('keepsSaves')].join('\n');

// The desktop's uninstall window. core: what the core says of the folder (null: it stays).
async function desktop(core) {
  const box = (checked) => ({ checked, addEventListener() {}, focus() {} });
  let html;
  // The window's two switches, as its own text sets them.
  const parts = { '#u-keep': box(true) };
  const win = { set innerHTML(x) { html = x; if (/id="u-del"/.test(x)) parts['#u-del'] = box(/id="u-del" checked/.test(x)); }, addEventListener() {} };
  const c = vm.createContext({
    S: { library: { 'own-hopper': engine({ folder: '/games/Hopper' }) }, uninstalling: new Set() }, parentId: (x) => x, hasGames: () => false, staysInLibrary: () => false, ownFolder: () => false,
    t: (s) => s, tf: say, esc, $: (q) => parts[q] || (q.startsWith('#u-') ? null : box()), document: { createElement: () => win, body: { append() {} } }, invoke: async (cmd) => (cmd === 'plugin_game_folder' ? core : true),
  });
  vm.runInContext([TEXTS, fn('confirmUninstall'), fn('askUninstall')].join('\n'), c);
  await c.askUninstall('own-hopper');
  return { html, del: parts['#u-del'], keep: parts['#u-keep'] };
}

test('deleting the folder is a choice that starts off', async () => {
  const { del, keep } = await desktop([]);
  assert.equal(del.checked, false);
  assert.equal(keep.disabled, true);
});

test('the player\'s files that would go with the folder are named', async () => {
  assert.match((await desktop(['/games/Hopper/disc.iso'])).html, /these files of yours go too: \/games\/Hopper\/disc\.iso/);
});

test('a folder the core won\'t delete isn\'t offered', async () => {
  const { html } = await desktop(null);
  assert.doesNotMatch(html, /u-del/);
  assert.match(html, /Its folder stays where it is: \/games\/Hopper/);
});

async function bigPicture(core) {
  let shown;
  const c = vm.createContext({
    TV: { on: true, sheet: null }, S: { library: { 'own-hopper': engine({ folder: '/games/Hopper' }) }, uninstalling: new Set(), running: new Set() }, ownFolder: () => false, staysInLibrary: () => false,
    t: (s) => s, tf: say, esc, invoke: async (cmd) => (cmd === 'plugin_game_folder' ? core : true), sheet: (_, items, cls, head) => { shown = { labels: Array.from(items, (x) => x.label), head }; },
  });
  vm.runInContext([TEXTS, fn('tvUninstall', tv)].join('\n'), c);
  await c.tvUninstall('own-hopper');
  return shown;
}

test('Big Picture offers keeping the folder first, and names the files that would go', async () => {
  const { labels, head } = await bigPicture(['/games/Hopper/disc.iso']);
  assert.deepEqual(labels, ['Keep it', 'Uninstall, keep its folder', 'Uninstall and delete its folder', 'Delete its folder and its saves']);
  assert.match(head, /these files of yours go too: \/games\/Hopper\/disc\.iso/);
});

test('Big Picture offers no deleting for a folder the core won\'t delete', async () => {
  assert.deepEqual((await bigPicture(null)).labels, ['Keep it', 'Uninstall']);
});
