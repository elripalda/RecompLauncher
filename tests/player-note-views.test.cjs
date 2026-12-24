// The store's note on what a game needs from the player (player_note) was only on the desktop's page.
// It's on the game's page in Big Picture and on a phone too, there in its own Big Picture as well.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = ui('app.js'), tv = ui('tv.js'), phone = ui('phone.js');
const line = (src, name) => (src.match(new RegExp(`^ *const ${name} = .*$`, 'm')) || [''])[0];
const inner = (src, name) => src.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

// The real page around the note; every part of it that isn't given here is left empty.
function draw(src, name, a) {
  const none = () => '', list = () => [];
  const given = {
    S: { library: {}, shots: {}, mods: {}, info: {}, setup: {}, updates: {}, settings: {} }, GENRES: {}, window: { followLink: none }, TV: {}, String, Number, Math, Object, Array,
    t: (s) => s, tf: (s) => s, htmlFill: (s) => s, esc: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    byId: () => a, isPackPage: () => false, readyRows: list, storeFacts: list, tagsOf: list, moreLike: list, gamesOf: list, aboutFacts: list, relFile: () => ({}),
    loadShots: async () => {}, region: (html) => html, verGroup: () => null, devOf: () => null, projectState: () => null, replacedBy: () => null, gamePlaytime: () => null,
  };
  const page = new Proxy(given, { has: () => true, get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : none) });
  const parts = [line(app, 'listingFact'), line(app, 'bootNote'), src === phone ? line(phone, 'needsBox') : ''].join('\n');
  return new Function('page', `with (page) { ${parts}\n${inner(src, name)}\nreturn ${name}; }`)(page)(name === 'pageGame' ? a.id : a);
}
const VIEWS = [['Big Picture', tv, 'pageGame'], ['the phone', phone, 'gameHTML'], ['the phone\'s Big Picture', phone, 'bpGameHTML']];
// The block the note is in. With data-f a controller can stop on it, and the page scrolls to it.
const block = (html) => (html.match(/<div class="[^"]*"[^>]*data-key="(?:g-needs|needs:g)"[^>]*>[^]*?<\/p><\/div>/) || [''])[0];

for (const [view, src, name] of VIEWS) {
  test(`${view} shows what the game needs from the player`, () => {
    const html = draw(src, name, { id: 'g', name: 'Game', player_note: 'Pick your USA copy.' });
    assert.match(html, /<h[23]>What It Needs From You<\/h[23]>/);
    assert.match(block(html), /Pick your USA copy\./);
  });

  test(`${view} shows the note as text, never as markup`, () => {
    const html = draw(src, name, { id: 'g', name: 'Game', player_note: 'Pick <img src=x> your copy.' });
    assert.ok(html.includes('Pick &lt;img src=x> your copy.'));
  });

  test(`${view} has no empty note for a game without one`, () => {
    const html = draw(src, name, { id: 'g', name: 'Game' });
    assert.notEqual(html, '');
    assert.ok(!html.includes('What It Needs From You'));
  });
}

for (const [view, src, name] of VIEWS.filter(([v]) => v !== 'the phone')) {
  test(`a controller can stop on the note in ${view}`, () => {
    const html = draw(src, name, { id: 'g', name: 'Game', player_note: 'Pick your USA copy.' });
    assert.match(block(html), /^<div [^>]*\bdata-f\b/);
  });
}

test('Big Picture shows a long note whole', () => {
  const html = draw(tv, 'pageGame', { id: 'g', name: 'Game', player_note: 'Pick your USA copy. '.repeat(80) });
  assert.match(block(html), /<p class="tv-about tv-whole"/);
  assert.match(ui('tv.css'), /^\.tv-about\.tv-whole\{[^}]*-webkit-line-clamp:none/m);
});

test('a long file name in the note breaks inside its box', () => {
  assert.match(ui('tv.css'), /^\.tv-about\.tv-whole\{[^}]*overflow-wrap:anywhere/m);
  assert.match(ui('phone.css'), /^\.ph-about p\{[^}]*overflow-wrap:anywhere/m);
});
