// What a search finds a recomp by is the same in the Library, the Catalog, Big Picture and on the
// phone (#275, #444). The real lists of app.js, tv.js and phone.js, with the real names, consoles,
// tags and matching.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), phone = read('phone.js');
const line = (src, name) => (src.match(new RegExp(`^ *const ${name} = .*$`, 'm')) || [''])[0];
const block = (src, name) => (src.match(new RegExp(`^( *)(?:const ${name} = \\(|function ${name}\\()[^]*?^\\1}`, 'm')) || [''])[0];
const NAMES = app.slice(app.indexOf('// The pictures Customize changes'), app.indexOf('// The signed-in account\'s developer page'));

const PEAK = { id: 'peak', name: 'Summit Port', game: 'Mountain Racer', title: 'peak', origin: 'n64', genre: 'racing', parentName: 'Alpine Box', author: 'peakdev', dev: 'peakdev', tags: ['Stereoscopic 3D'], systems: ['linux', 'android'] };
const OTHER = { id: 'other', name: 'Moss Quest', game: 'Moss Quest', title: 'moss', origin: 'gc', genre: 'rpg', author: 'mossdev', systems: ['linux', 'android'] };
const SOON = { id: 'glen', name: 'Hidden Glen', title: 'glen', origin: 'gc', author: 'glendev', soon: true, systems: ['linux', 'android'] };
const GERMAN = { Racing: 'Rennspiele' };

// added: games in the Library the catalog doesn't have.
// gameSets: the games inside a recomp.
function load(ui = {}, added = {}, gameSets = {}, apps = [{ ...SOON }, { ...PEAK }, { ...OTHER }]) {
  const ids = new Map(apps.map((a) => [a.id, a]));
  const devs = new Map([['peakdev', { slug: 'peakdev', name: 'Peak Studio' }]]);
  const yes = () => true, none = () => '', same = (l) => l;
  const c = vm.createContext({
    S: {
      settings: { ui }, arts: {}, updates: {}, jobs: {}, gameSets, library: { peak: { id: 'peak' }, other: { id: 'other' }, ...added }, lib: { filter: 'all', sort: 'az', origin: '' }, find: { sort: 'popular' }, lq: '', os: 'linux',
      cat: { origins: [{ id: 'n64', name: 'Nintendo 64' }, { id: 'gc', name: 'GameCube' }] },
    },
    TV: {}, OS_NAME: {}, DISC_S: '', N_: (s) => s, t: (s) => GERMAN[s] || s, tf: (s) => s, tn: (n, one, many) => (n === 1 ? one : many), esc: String,
    index: () => ({ ids, devs, titles: new Map() }), verGroup: () => null, isPackPage: () => false, artId: (id) => id, favs: () => [], savedItems: () => [], needsCopySetup: () => false, libFilterOk: none,
    visible: () => apps, isHidden: () => false, pool: () => apps.filter((a) => !a.soon), forOS: yes, showOk: yes, runsFits: yes, runsNow: none, onHandheld: () => false, isMulti: () => false, easyTag: () => false, greatHandheld: () => false, isEnded: () => false,
    byGame: () => false, hiddenByProton: yes, runsPick: none, keepEnded: yes, asRecomp: (a) => a,
    byDl: () => 0, byDlConsolesFirst: () => 0, byNew: () => 0, byUpdated: () => 0, recompCount: (l) => l.filter((a) => !a.soon).length, sideBySide: same, oneEach: same, turnkeyFirst: same, sortList: (l) => [...l].sort((x, y) => x.name.localeCompare(y.name)), wantCounts: none,
    svg: none, catIcon: none, backdrop: none, bar: none, hints: none, pageHead: none, region: String, grid: (l) => l.map((a) => `<i data-id="${a.id}">`).join(''),
    lrow: (a) => `<i data-id="${a.id}">`, empty: none, pcOn: () => false, bp: {}, conMark: none, consoleHTML: none,
  });
  c.window = c;
  const consts = ['GENRES', 'fold', 'sfold', 'originName', 'tagsOf', 'soonLast', 'repoOwner', 'devName'].map((n) => line(app, n)).concat(line(tv, 'findable'));
  vm.runInContext([app.slice(app.indexOf('const CONSOLES = '), app.indexOf('const consoleColor = ')), ...consts, block(app, 'sMatch'), 'window.sMatch = sMatch;', NAMES].join('\n'), c);
  vm.runInContext(read('games.js'), c);
  c.ids = ids;
  vm.runInContext('addGameApps(ids)', c);
  vm.runInContext([require('./library-tabs.cjs'), block(app, 'sortLib'), block(app, 'libList'), block(app, 'discoverList'), block(tv, 'discoverFound'), block(tv, 'pageDiscover'), block(phone, 'searchResults'), block(phone, 'bpPool'), block(phone, 'listLine')].join('\n'), c);
  // As every list gets them: under the names and pictures the player's settings show.
  apps.forEach(vm.runInContext('(a) => byId(a.id)', c));
  const drawn = (html) => [...html.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
  return {
    count: (q) => c.discoverFound(q).count,
    line: (id) => c.listLine(ids.get(id), 'dl'),
    'the Library': (q) => { c.S.lq = q; return [...c.libList().map((x) => x.a.id)]; },
    'the Catalog': (q) => { c.S.q = q; return [...c.discoverList().map((a) => a.id)]; },
    'Big Picture\'s Catalog': (q) => { c.TV.dq = q; return drawn(c.pageDiscover()); },
    'the phone\'s search': (q) => drawn(c.searchResults(q)),
    'the phone\'s Big Picture': (q) => { c.bp.q = q; return [...c.bpPool().map((a) => a.id)]; },
  };
}

test('the Library finds a recomp the player added by its own name with Show Game Names on', () => {
  assert.deepEqual(load({ game_names: true }, { mine: { id: 'mine', name: 'Harbor Build', game: 'Harbor Town' } })['the Library']('harbor build'), ['mine']);
});

const WORDS = {
  'its own name with Show Game Names on': ['summit port', { game_names: true }],
  'its own name after the player renamed it': ['summit port', { names: { peak: 'My Racer' } }],
  'its game\'s name': ['mountain racer', {}],
  'a name the player gave it': ['my racer', { names: { peak: 'My Racer' } }],
  'the recomp of several games it\'s in': ['alpine box', {}],
  'its console': ['nintendo 64', {}],
  'its genre in English': ['racing', {}],
  'its genre in the player\'s language': ['rennspiele', {}],
  'a tag': ['stereoscopic', {}],
  'the developer name its page shows': ['peak studio', {}],
};
const PLACES = Object.keys(load()).filter((k) => !['count', 'line'].includes(k));
for (const [what, [q, ui]] of Object.entries(WORDS)) {
  for (const place of PLACES) {
    test(`${place} finds a recomp by ${what}`, () => {
      assert.deepEqual(load(ui)[place](q), ['peak']);
    });
  }
}

// The Library has only the player's own games.
for (const place of PLACES.filter((k) => k !== 'the Library')) {
  test(`${place} finds a game that is coming soon`, () => {
    assert.deepEqual(load()[place]('hidden glen'), ['glen']);
  });
  test(`${place} puts a game that is coming soon last`, () => {
    assert.deepEqual(load()[place]('gamecube'), ['other', 'glen']);
  });
}
for (const place of ['Big Picture\'s Catalog', 'the phone\'s Big Picture']) {
  test(`${place} leaves games that are coming soon out until the player searches`, () => {
    assert.ok(!load()[place]('').includes('glen'));
  });
}

for (const place of ['the Catalog', 'Big Picture\'s Catalog']) {
  test(`${place} finds a game inside a recomp`, () => {
    const inside = { peak: { games: [{ id: 'cave', name: 'Cave Racer' }, { id: 'lake', name: 'Lake Racer' }], ready: {} } };
    assert.deepEqual(load({}, {}, inside)[place]('cave racer'), ['peak--cave']);
  });
}

test('the phone\'s Big Picture sorts what is coming soon as the rest, behind it', () => {
  const apps = [{ ...SOON, name: 'Wet Glen' }, { ...SOON, id: 'dale', name: 'Dry Dale' }, { ...OTHER }];
  const c = load({}, {}, {}, apps);
  assert.deepEqual(c['the phone\'s Big Picture']('gamecube'), ['other', 'dale', 'glen']);
});

test('the phone says a game is coming soon in the line under it', () => {
  assert.match(load().line('glen'), /Coming Soon/);
  assert.doesNotMatch(load().line('other'), /Coming Soon/);
});

test('Big Picture counts a game that is coming soon only when it found nothing else', () => {
  assert.equal(load().count('hidden glen'), 1);
  assert.equal(load().count('gamecube'), 1);
});
