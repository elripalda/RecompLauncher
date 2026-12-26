// A game's own media design (games.js gameDesign): a game of a release that carries several, or an
// edition, can have its own cartridge, card or disc in the catalog (games[].media_design). Without one
// it keeps the release's. It only changes how the game looks on the setup screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ui = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const games = ui('games.js');
const app = ui('app.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

const SHARED = { style: 'color', color: '#112233' };
const OWN = { kind: 'dvd', art: 'scan', src: 'https://example.com/scan.png' };

function ctx() {
  const c = vm.createContext({
    S: { library: {}, gameSets: {}, os: 'windows', running: new Set(), settings: { ui: {} } },
    window: {}, invoke: async () => ({}), t: (s) => s, esc: (s) => String(s),
  });
  vm.runInContext(`${app.match(/^const ART_KINDS = .*$/m)[0]}\n${fn(app, 'gameArt')}`, c);
  vm.runInContext('const htmlFill = (s, v) => s.replace(/\\{(\\w+)\\}/g, (m, k) => v[k]);', c);
  vm.runInContext(games, c);
  return c;
}
const kid = (c, a, gid) => vm.runInContext(`childApp(a, gamesOf(a.id, a).find((g) => g.id === ${JSON.stringify(gid)}))`, Object.assign(c, { a }));

test('a game with its own design wears it, the others keep the release\'s', () => {
  const c = ctx();
  const a = { id: 'trio', name: 'Trio', origin: 'x360', media_design: SHARED, games: [
    { id: 'g1', name: 'One', media_design: OWN }, { id: 'g2', name: 'Two' }, { id: 'g3', name: 'Three', media_design: [] },
  ] };
  c.S.gameSets.trio = { games: a.games.map(({ id, name }) => ({ id, name })) };
  assert.deepEqual(kid(c, a, 'g1').media_design, OWN);
  assert.deepEqual(kid(c, a, 'g2').media_design, SHARED);
  assert.deepEqual(kid(c, a, 'g3').media_design, SHARED, 'not an object: ignored');
  // The release's design changed on the website: every game without its own follows, none with one.
  a.media_design = { style: 'image' };
  assert.deepEqual(kid(c, a, 'g1').media_design, OWN);
  assert.deepEqual(kid(c, a, 'g2').media_design, { style: 'image' });
  delete a.media_design;
  assert.equal(kid(c, a, 'g2').media_design, undefined, 'no design anywhere: the defaults');
});

test('a game in one release\'s editions wears its design only once that edition is picked', () => {
  const c = ctx();
  const EDS = [{ id: 'sw', name: 'Game (Switch)', console: 'switch' }, { id: 'ps', name: 'Game (PS4)', console: 'ps4', edition_of: 'sw' }];
  c.S.gameSets.solo = { games: EDS, editions: {} };
  c.a = { id: 'solo', name: 'Solo', origin: 'switch', media_design: SHARED, games: [{ id: 'sw', name: 'Game (Switch)' }, { id: 'ps', name: 'Game (PS4)', media_design: OWN }] };
  vm.runInContext('wearEdition(a)', c);
  assert.deepEqual(c.a.media_design, SHARED, 'none picked yet');
  c.S.gameSets.solo.editions = { sw: 'ps' };
  vm.runInContext('wearEdition(a)', c);
  assert.deepEqual(c.a.media_design, OWN);
  c.S.gameSets.solo.editions = { sw: 'sw' };
  vm.runInContext('wearEdition(a)', c);
  assert.deepEqual(c.a.media_design, SHARED, 'the other edition has none: back to the release\'s');
});

test('inside a release of several games, an edition\'s design shows once it is picked', () => {
  const c = ctx();
  const list = [{ id: 'one', name: 'One', console: 'switch' }, { id: 'onep', name: 'One (PS4)', console: 'ps4', edition_of: 'one' }, { id: 'two', name: 'Two' }];
  c.S.gameSets.duo = { games: list, editions: {} };
  const a = { id: 'duo', name: 'Duo', origin: 'ps4', media_design: SHARED, games: [{ id: 'one', name: 'One', media_design: OWN }, { id: 'onep', name: 'One (PS4)', media_design: { style: 'blur' } }, { id: 'two', name: 'Two' }] };
  assert.deepEqual(kid(c, a, 'one').media_design, SHARED, 'none picked yet: the release\'s');
  c.S.gameSets.duo.editions = { one: 'onep' };
  assert.deepEqual(kid(c, a, 'onep').media_design, { style: 'blur' });
  c.S.gameSets.duo.editions = { one: 'one' };
  assert.deepEqual(kid(c, a, 'one').media_design, OWN);
});

test('only the setup screen\'s media reads it, the same on desktop and Big Picture', () => {
  // Easy Setup, its steps and what a game needs never look at a design: only gameMediaArt draws it,
  // and every screen (desktop, Big Picture, Update) draws a game's media through gameMediaHtml.
  const readers = fs.readdirSync(path.join(__dirname, '../ui')).filter((f) => f.endsWith('.js') && /media_design/.test(ui(f)));
  assert.deepEqual(readers.sort(), ['games.js', 'setup-inputs.js']);
  assert.match(fn(ui('setup-inputs.js'), 'gameMediaArt'), /design: a\.media_design/);
  assert.doesNotMatch(ui('tv.js'), /MediaArt\.render\(/);
  assert.doesNotMatch(app, /MediaArt\.render\(/);
});
