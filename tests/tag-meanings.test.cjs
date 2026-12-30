// Pointing at a tag on a game's page says what it means, as the catalog words it (tag_means and
// tag_means_tr). The launcher has no list of meanings of its own.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0].replace(/^const /, 'globalThis.');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

const CATALOG = {
  tag_means: { Rumble: 'The controller vibrates.', HDR: 'Brighter highlights.', Mods: 'The game can have mods.' },
  tag_means_tr: {
    es: { Rumble: 'El mando vibra.', HDR: 'Luces mas vivas.' },
    'es-419': { Rumble: 'El control vibra.' },
  },
};

// The tooltip of a tag, for a player of `lang` with the catalog `cat`.
function tip(tag, lang, cat = CATALOG, game = {}) {
  const c = vm.createContext({ S: { cat }, curLang: () => lang, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]) });
  vm.runInContext([line('launcherMods'), fn('tagMeaning'), fn('tagTip')].join('\n'), c);
  return c.tagTip(tag, game);
}

test('a tag says what it means, then what a press does', () => {
  assert.equal(tip('Rumble', 'en'), 'The controller vibrates. Press to see all recomps with it.');
});

test('the meaning comes in the player\'s language', () => {
  assert.equal(tip('Rumble', 'es-419'), 'El control vibra. Press to see all recomps with it.');
});

test('a language without the line takes its base language\'s', () => {
  assert.equal(tip('HDR', 'es-419'), 'Luces mas vivas. Press to see all recomps with it.');
});

test('a language without either reads the English line', () => {
  assert.equal(tip('Rumble', 'de'), 'The controller vibrates. Press to see all recomps with it.');
});

test('a tag the catalog says nothing about keeps the old tooltip', () => {
  assert.equal(tip('Widescreen', 'es'), 'All recomps with Widescreen');
});

test('a catalog from before these keys keeps the old tooltip', () => {
  assert.equal(tip('Rumble', 'es', { apps: [] }), 'All recomps with Rumble');
});

test('empty keys keep the old tooltip', () => {
  assert.equal(tip('Rumble', 'es', { tag_means: {}, tag_means_tr: {} }), 'All recomps with Rumble');
});

test('a tooltip asked for before the list is in keeps the old words', () => {
  assert.equal(tip('Rumble', 'en', null), 'All recomps with Rumble');
});

test('Mods keeps its own text over the catalog\'s', () => {
  assert.match(tip('Mods', 'en'), /^You add mods in the game or its folder/);
  assert.match(tip('Mods', 'en', CATALOG, { support: { mods: 'dev' } }), /^RecompLauncher can install mods/);
});
