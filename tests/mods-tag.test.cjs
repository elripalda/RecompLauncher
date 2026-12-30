// The tag "Mods" says a game can have mods. On the game's page it reads "Mods in the Game" unless
// the catalog says RecompLauncher installs them. Only the words change.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0].replace(/^const /, 'globalThis.');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// The desktop page's own lines under a game's name and in its side column, with everything else on
// them left empty.
function page(cat, lang = 'en') {
  const nothing = () => '';
  const c = vm.createContext({
    S: { cat, library: {}, setup: {}, settings: { ui: {} }, tab: 'overview' }, window: {}, curLang: () => lang,
    t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
    statePill: nothing, easyTag: nothing, greatOnDeck: nothing, greatHandheld: nothing, lookChip: nothing, isAI: nothing,
    partOfLine: nothing, based: nothing, devLine: nothing, verPill: nothing, featIcon: (tg) => `<svg data-icon="${tg}"></svg>`,
    topSpot: nothing, readyCard: nothing, igSlot: nothing, supportCard: nothing, verText: nothing, storeVersion: nothing,
    date: nothing, fmtNum: nothing, fmtN: nothing, playersText: nothing, starsLabel: nothing, starsText: nothing,
    OS_NAME: {}, osIcon: nothing,
  });
  const words = [line('tagsOf'), line('launcherMods'), line('tagWord'), fn('tagMeaning'), fn('tagTip'), fn('gameTitle'), fn('gameRail')];
  vm.runInContext(words.join('\n'), c);
  return c;
}

// Super Odyssey PC Recomp: mods are switched on in its own menu, and the launcher has nothing for them.
const ODYSSEY = { id: 'super-odyssey', tags: ['Widescreen', 'Mods'], support: { easy_setup: 'dev', saves: 'dev' } };
const INSTALLS = { id: 'zelda', tags: ['Mods'], support: { mods: 'dev' } };
const INSTALLS_ON_ONE = { id: 'one-system', tags: ['Mods'], support_for: { windows: { mods: 'launcher' }, linux: {} } };
const FOLDER_ONLY = { id: 'folder', tags: ['Mods'], launcher: { folders: { mods: [{ path: '{install}/mods' }] } } };

test('a game with mods of its own reads Mods in the Game, and still goes to the tag Mods', () => {
  const html = page().gameTitle(ODYSSEY, ODYSSEY.id);
  assert.match(html, /data-tag="Mods" title="You add mods in the game or its folder, not in RecompLauncher\. Press to see all recomps with Mods\."><svg data-icon="Mods"><\/svg><span>Mods in the Game<\/span>/);
});

test('a game the launcher installs mods for stays Mods, and its tooltip says so', () => {
  const html = page().gameTitle(INSTALLS, INSTALLS.id);
  assert.match(html, /title="RecompLauncher can install mods for this game\. Press to see all recomps with Mods\."><svg data-icon="Mods"><\/svg><span>Mods<\/span>/);
});

test('mods on one system alone count', () => {
  assert.equal(page().tagWord('Mods', INSTALLS_ON_ONE), 'Mods');
});

test('a mods folder alone does not count', () => {
  assert.equal(page().tagWord('Mods', FOLDER_ONLY), 'Mods in the Game');
});

test('another tag keeps its word and its tooltip', () => {
  const html = page().gameTitle(ODYSSEY, ODYSSEY.id);
  assert.match(html, /data-tag="Widescreen" title="All recomps with Widescreen"><svg data-icon="Widescreen"><\/svg><span>Widescreen<\/span>/);
});

test('a game that is not in the catalog draws without tags', () => {
  assert.doesNotMatch(page().gameTitle({ id: 'local' }, 'local'), /gp-tags/);
});

test('What\'s In It words the tags the same way when the recomp lists no features', () => {
  assert.match(page().gameRail(ODYSSEY), /<span>Mods in the Game<\/span>/);
});

test('What\'s In It leaves a recomp\'s own features as written', () => {
  const html = page().gameRail({ ...ODYSSEY, features: ['Mods'] });
  assert.match(html, /<span>Mods<\/span>/);
});

// Big Picture and the phone draw their pages from much more, so their tag lines run on their own.
const chips = (file, start, a) => {
  const source = fs.readFileSync(path.join(__dirname, '../ui', file), 'utf8');
  const found = source.split('\n').find((l) => l.includes(start));
  const c = page();
  c.a = a;
  c.tags = c.tagsOf(a);
  return vm.runInContext(`\`${found.match(/\$\{(tags|tagsOf\(a\))\.length \?.*: ''\}/)[0]}\``, c);
};

test('Big Picture words the tag the same way and keeps its value', () => {
  const html = chips('tv.js', 'tv-acts tv-tags', ODYSSEY);
  assert.match(html, /data-tvact="tag" data-tag="Mods"><span>Mods in the Game<\/span>/);
  assert.doesNotMatch(html, /title=/);
});

test('the phone page words the tag the same way', () => {
  assert.match(chips('phone.js', 'ph-win"><h2>${esc(t(\'What', ODYSSEY), /<span>Mods in the Game<\/span>/);
});

test('the phone\'s Big Picture words the tag the same way', () => {
  assert.match(chips('phone.js', 'const right = `\${vers}', ODYSSEY), /<span class="ph-chip">Mods in the Game<\/span>/);
});
