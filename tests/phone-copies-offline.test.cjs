// The phone's sheet of a game's save copies says when the cloud's couldn't be listed. Without a word
// it read as "No copies yet", as if the cloud saves were gone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const account = fs.readFileSync(path.join(__dirname, '..', 'ui/account.js'), 'utf8');
const saveHistory = new Function(`${account.match(/^function saveHistory\([\s\S]*?^\}/m)[0]} return saveHistory;`)();
const source = phone.match(/^ {2}async function copiesSheet\(id, pick\) \{[\s\S]*?^ {2}\}$/m)[0];
const bigSaveLine = account.match(/^const bigSave = .*$/m)[0];

const NOT_REACHED = 'Cloud saves can\'t be reached right now.';
const NONE = 'No copies yet. One is made after you play.';

async function sheetFor(info) {
  let drawn = '';
  const P = { sheet: true };
  const with_ = {
    saveHistory, SYNCS_ON_PLAY: 'Syncs when you press Play',
    P, S: { account: { signedIn: true } }, el: { sheet: {} },
    appOf: (id) => ({ id, name: 'Example' }), sheet: () => {}, sheetHead: () => '', closeSheet: () => {},
    fail: (e) => { throw e; }, invoke: async () => info, paint: (_, html) => { drawn = html; },
    esc: String, t: (s) => s, ic: () => '', agoCap: String, fmtB: String,
  };
  const copiesSheet = new Function(...Object.keys(with_), `${bigSaveLine} ${source} return copiesSheet;`)(...Object.values(with_));
  await copiesSheet('example');
  return drawn;
}

test('a cloud that couldn\'t be asked is said, not shown as no copies', async () => {
  const html = await sheetFor({ local: [], cloud: null, offline: true });
  assert.ok(html.includes(NOT_REACHED));
  assert.ok(!html.includes(NONE));
});

test('the copies on the phone are listed with it', async () => {
  const html = await sheetFor({ local: [{ name: '1.zip', when: 1, size: 1 }], cloud: null, offline: true });
  assert.ok(html.includes('data-name="1.zip"'));
  assert.ok(html.includes(NOT_REACHED));
});

// The saves as the core lists them: the newest was made here and is in the cloud too.
const HERE = { name: '2.zip', when: 2, size: 1, hash: 'b' }, OLD = { name: '1.zip', when: 1, size: 1, hash: 'a' };
const UP = { v: '20', made: 2, size: 1, hash: 'b' }, OTHER = { v: '30', made: 3, size: 1, hash: 'c' };

test('a save on the phone and in the cloud is one row', async () => {
  const html = await sheetFor({ local: [HERE, OLD], cloud: [UP] });
  assert.equal(html.split('ph-step').length - 1, 2);
  assert.match(html, /<small[^>]*>1 · In the cloud<\/small>/);
});

test('the save in the game now has no Restore', async () => {
  const html = await sheetFor({ local: [HERE, OLD], cloud: [], current: 'b' });
  assert.match(html, /In the game now/);
  assert.ok(!html.includes('data-name="2.zip"'));
  assert.ok(html.includes('data-name="1.zip"'));
});

test('a save Play brings in by itself has no Restore', async () => {
  const html = await sheetFor({ local: [], cloud: [OTHER], incoming: OTHER });
  assert.match(html, /Syncs when you press Play/);
  assert.ok(!html.includes('data-act="restore"'));
});

test('a game with no copies anywhere still says so', async () => {
  const html = await sheetFor({ local: [], cloud: [], offline: false });
  assert.ok(html.includes(NONE));
  assert.ok(!html.includes(NOT_REACHED));
});

test('a game whose only save is too big to back up isn\'t promised a copy', async () => {
  const html = await sheetFor({ local: [], cloud: [], offline: false, problem: { kind: 'too-big-file-here', text: 'world.sav is too big.' } });
  assert.ok(html.includes('No backups yet.'));
  assert.ok(!html.includes(NONE));
});

test('a save file too big to back up is said above the copies', async () => {
  const text = 'world.sav is too big to back up (over 64 MB). It\'s only on this PC.';
  const html = await sheetFor({ local: [{ name: '1.zip', when: 1, size: 1 }], cloud: [], offline: false, problem: { kind: 'too-big-file-here', text } });
  assert.ok(html.includes(text));
  assert.ok(html.includes('data-name="1.zip"'));
});
