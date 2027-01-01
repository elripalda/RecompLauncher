// A game that got new achievements after the player mastered it: its page says Mastered again once
// they have the new ones too, on the desktop, in Big Picture and on the phone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const ach = read('achievements.js'), tv = read('tv.js'), phone = read('phone.js');
const fn = (src, name) => src.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (src, name) => src.match(new RegExp(`^  const ${name} = .*;$`, 'm'))[0];
const achBody = ach.match(/^  window\.achBody = [^]*?^  };/m)[0];

// Each screen's page of a game whose achievements are `d`.
function pages(d) {
  const make = new Function('d', `
    const t = (x) => x, tf = (x, o) => x.replace(/\\{(\\w+)\\}/g, (m, k) => o[k]), tn = (n, one, many) => many, esc = String, fmtN = String;
    const S = { settings: {} }, WEB_A = '', ACH_STAR = '', STAR = () => '', ic = () => '', achIcon = () => '', android = () => false;
    const row = () => '', achRow = () => '', waitingRow = () => '', resetRow = () => '', devTools = () => '';
    const achSet = () => null, achData = () => d, asked = () => true, ACH_FIRST = 4;
    const A = { games: { hopper: d }, web: {}, loaded: 'hopper', discMsg: {}, folderMsg: {} };
    ${line(ach, 'isBonus')}
    ${fn(ach, 'partsOf')}
    ${ach.includes('function standing(') ? fn(ach, 'standing') : 'const standing = undefined;'}
    ${fn(ach, 'sharedLine')}
    const window = { achTV: { A, game: () => d, partsOf, standing, sharedLine, isBonus, rarityOf: () => '' } };
    ${line(tv, 'achBar')}
    ${fn(tv, 'achGameTV')}
    const achAT = () => window.achTV;
    ${fn(phone, 'achParts')}
    ${fn(phone, 'achSum')}
    ${line(phone, 'achWin')}
    ${fn(phone, 'achBox')}
    ${achBody}
    return { desktop: window.achBody({ id: 'hopper' }), 'Big Picture': achGameTV('hopper'), phone: achBox({ id: 'hopper' }) };`);
  return make(d);
}
const LIST = { achievements: [1, 2, 3, 4, 5].map((id) => ({ id, title: 'Step ' + id })) };
const says = (html, word) => new RegExp(`<b>${word}</b>`).test(html);

// What every screen says of it: the word, how many, and how full and which colour the bar is.
function every(d, { word, count, width, gold }) {
  for (const [screen, html] of Object.entries(pages(d))) {
    assert.equal(says(html, 'Mastered'), word === 'Mastered', `${screen}: Mastered`);
    assert.equal(says(html, 'Beaten'), word === 'Beaten', `${screen}: Beaten`);
    assert.ok(html.includes(count), `${screen}: ${count}`);
    assert.ok(html.includes(`width:${width}%`), `${screen}: the bar`);
    assert.equal(/class="[^"]*bar[^"]* gold"/.test(html), gold, `${screen}: a gold bar`);
  }
}

test('mastered with today\'s list', () => {
  const d = { list: LIST, unlocked: [1, 2, 3, 4, 5], mastered: true, mine: { mastered: true, beaten: true } };
  every(d, { word: 'Mastered', count: '5 of 5', width: 100, gold: true });
});

test('mastered before the list grew, and beaten: Beaten until the new ones are in', () => {
  const d = { list: LIST, unlocked: [1, 2, 3, 4], mastered: false, mine: { mastered: true, beaten: true } };
  every(d, { word: 'Beaten', count: '4 of 5', width: 80, gold: false });
});

test('mastered before the list grew, in a game that was never beaten: neither', () => {
  const d = { list: LIST, unlocked: [1, 2, 3, 4], mastered: false, mine: { mastered: true, beaten: false } };
  every(d, { word: '', count: '4 of 5', width: 80, gold: false });
});

test('beaten only', () => {
  const d = { list: LIST, unlocked: [1, 2], mastered: false, mine: { mastered: false, beaten: true } };
  every(d, { word: 'Beaten', count: '2 of 5', width: 40, gold: false });
});
