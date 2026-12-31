// A game's achievements on its page, on the desktop and in Big Picture: which are listed (Hide
// Unlocked), how they're counted, and what is said of how rare they are.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const ach = read('achievements.js'), tv = read('tv.js');
const fn = (src, name) => src.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const arrow = (name) => ach.match(new RegExp(`^  const ${name} = .*(?:;|\\{\\n[^]*?^  };)$`, 'm'))[0];

// Big Picture's block for a game whose achievements are `d`. `ui`: the player's settings.
function page(d, ui = {}) {
  const make = new Function('S', 'd', `
    const t = (x) => x, tf = (x, o) => x.replace(/\\{(\\w+)\\}/g, (m, k) => o[k]), esc = (x) => String(x);
    const achIcon = () => '', android = () => false, achBar = (n, of) => '[' + n + '/' + of + ']', ACH_STAR = '';
    ${arrow('isBonus')}
    ${arrow('rarityText')}
    ${arrow('rarityOf')}
    ${fn(ach, 'partsOf')}
    ${fn(ach, 'standing')}
    ${fn(ach, 'sharedLine')}
    const window = { achTV: { game: () => d, partsOf, standing, sharedLine, rarityOf, topOf: () => [], A: { web: {} } } };
    ${fn(tv, 'achGameTV')}
    return achGameTV('g');`);
  return make({ settings: { ui } }, d);
}
const LIST = { achievements: [{ id: 1, title: 'First Steps' }, { id: 2, title: 'Night Owl' }] };

test('Big Picture lists every achievement, with the switch once one is unlocked', () => {
  const html = page({ list: LIST, unlocked: [1] });
  assert.match(html, /First Steps[^]*Night Owl/);
  assert.match(html, /data-tvact="ach-hide" role="switch" aria-checked="false"/);
  assert.doesNotMatch(page({ list: LIST, unlocked: [] }), /ach-hide/);
});

test('with Hide Unlocked on, Big Picture lists only the ones still to get', () => {
  const html = page({ list: LIST, unlocked: [1] }, { ach_hide_got: true });
  assert.doesNotMatch(html, /First Steps/);
  assert.match(html, /Night Owl/);
  assert.match(html, /1 of 2/);
});

test('with none left to get, a note says how to see them', () => {
  assert.match(page({ list: LIST, unlocked: [1, 2] }, { ach_hide_got: true }), /Turn off Hide Unlocked to see them\./);
});

test('the switch keeps the choice for every game', async () => {
  const saved = [];
  const hide = new Function('saveUi', 'render', 'window', `${fn(ach, 'hideUnlocked')} return hideUnlocked;`)(async (x) => { saved.push(x); }, () => {}, {});
  await hide(true);
  assert.deepEqual(saved, [{ ach_hide_got: true }]);
});

test('a list without names shows its unlocks by number, counted against the total', () => {
  const html = page({ list: null, unlocks: [{ id: 7 }, { id: 12 }], unlocked: [7, 12], count: 40 });
  assert.match(html, /2 of 40/);
  assert.match(html, /Achievement 7[^]*Achievement 12/);
});

test('Hide Unlocked leaves a list without names alone: it has only the unlocked ones to show', () => {
  const html = page({ list: null, unlocks: [{ id: 7 }], unlocked: [7], count: 40 }, { ach_hide_got: true });
  assert.match(html, /Achievement 7/);
  assert.doesNotMatch(html, /ach-hide|You have every achievement/);
});

test('a game with no achievements has no block', () => {
  assert.equal(page({ list: null, unlocks: [], unlocked: [] }), '');
});

test('one that isn\'t counted yet says nothing, and one counted at zero says nobody has it', () => {
  const html = page({ list: LIST, unlocked: [], mine: { rarity: { 1: { rate: 0 } } } });
  assert.equal(html.split('Nobody yet').length - 1, 1);
  assert.match(html, /First Steps[^]*Nobody yet[^]*Night Owl/);
});
