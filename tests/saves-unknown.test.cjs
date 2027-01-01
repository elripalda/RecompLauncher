const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const account = read('account.js'), tv = read('tv.js');

// A function declaration out of a file, by name.
function fn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}

// A const object out of a file, to its closing brace on a line of its own.
const block = (src, start) => src.slice(src.indexOf(start), src.indexOf('\n};', src.indexOf(start)) + 3);

// One line out of a file: the one that starts with `start`.
const line = (src, start) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, start);
  return src.slice(i, src.indexOf('\n', i));
};

// The desktop Saves tab for one game. Its cards are stood in for by their names (the cards
// themselves are tested in saves-tab.test.cjs), except the one for an unknown folder.
// `games`: the games of the release it's the page of, by their names; `sub`: it's one game of a pack.
function savesTabFor(s, games = [], sub = false) {
  const consts = ['const SAVES_UNKNOWN = ', 'const SAVES_UNKNOWN_HELP = ', 'const SAVES_PICK = ', 'const savesUnknown = ', 'const packSays = ', 'const unknownSays = ', 'const savesKept = ', 'const packGameApps = '].map((c) => line(account, c)).join('\n');
  const make = new Function('S', 'games', 'sub', `
    const N_ = (x) => x, t = (x) => x, esc = (x) => String(x);
    const badgeIcon = () => '', loadSaves = () => {};
    const saveStatusCard = () => '[status]', savesSettingsCard = () => '[settings]', whereCard = () => '[where]';
    const historyCard = (id, s, g, unknown) => (unknown ? '[history, nothing to back up]' : '[history]');
    const window = {}, GAME_SEP = '--';
    const subOf = () => (sub ? {} : null), gamesOf = () => games.map((id) => ({ id })), byId = (id) => ({ id, name: id });
    ${consts}
    ${fn(account, 'saveHistory')}
    const slotCover = () => '';
    ${fn(account, 'miniSlot')}
    ${block(account, 'const PACK_SAVES = ')}
    ${fn(account, 'eachGameCard')}
    ${fn(account, 'unknownCard')}
    ${fn(account, 'savesTab')}
    return savesTab;`);
  const S = { saves: { g: s }, library: { g: {} }, running: new Set(), settings: { ui: {} } };
  return make(S, games, sub)({ id: 'g' });
}

const unknownGame = { spots: [], local: [], signedIn: false };
const knownGame = { spots: [{ path: '/saves', template: '{install}/save', from: 'developer', exists: true }], local: [], signedIn: false };

test('a game with no known save folder says why once', () => {
  const html = savesTabFor(unknownGame);
  const help = 'Nothing is backed up or sent to the cloud until you pick the folder where it keeps its saves.';
  assert.equal(html.split(help).length - 1, 1);
});

test('a game with no known save folder leads with Pick a Folder', () => {
  const html = savesTabFor(unknownGame);
  assert.ok(html.indexOf('data-act="saves-place"') < html.indexOf('[history'));
  assert.match(html, /class="btn sm main" data-act="saves-place"/);
});

test('a game with no known save folder is shown in red, since nothing of it uploads', () => {
  assert.match(savesTabFor(unknownGame), /class="card svs sb-bad"/);
});

test('a game with no known save folder has nothing to back up and no folder to show', () => {
  const html = savesTabFor(unknownGame);
  assert.match(html, /\[history, nothing to back up\]/);
  assert.doesNotMatch(html, /\[where\]/);
  assert.doesNotMatch(html, /\[status\]/);
});

test('a game with a known save folder leads with its status, then its saves, then where', () => {
  const html = savesTabFor(knownGame);
  assert.ok(html.indexOf('[status]') < html.indexOf('[history]'));
  assert.ok(html.indexOf('[history]') < html.indexOf('[where]'));
});

test('a known save folder keeps Back up now as the list\'s main button', () => {
  assert.match(fn(account, 'historyCard'), /class="btn sm main" data-act="saves-now"/);
});

// The release of a pack where every game keeps its own saves: there's no folder to pick for it.
const eachGame = { ...unknownGame, games: 'all' };
const oldCopy = { name: '1.zip', when: 1, hash: 'a', size: 1, files: 1 };

test('a pack whose games keep their own saves says so, with no folder to pick and no red', () => {
  const html = savesTabFor(eachGame, ['one', 'two']);
  assert.match(html, /Each game keeps its own saves/);
  assert.doesNotMatch(html, /saves-place|sb-bad|doesn't know/);
});

test('a pack whose games keep their own saves has a button to each game\'s saves', () => {
  const html = savesTabFor(eachGame, ['one', 'two']);
  assert.match(html, /data-act="saves-game" data-id="g--one"/);
  assert.match(html, /data-act="saves-game" data-id="g--two"/);
});

test('a pack\'s release with no saves of its own has no empty Save History', () => {
  assert.doesNotMatch(savesTabFor(eachGame, ['one']), /\[history/);
});

test('a pack\'s release keeps listing the copies it has from before', () => {
  assert.match(savesTabFor({ ...eachGame, local: [oldCopy] }, ['one']), /\[history/);
});

test('a pack\'s release keeps listing a save it has in the cloud', () => {
  assert.match(savesTabFor({ ...eachGame, cloud: [{ v: '2', made: 1, hash: 'b', size: 1 }] }, ['one']), /\[history/);
});

test('a pack\'s release keeps its Save History while the cloud can\'t be asked', () => {
  assert.match(savesTabFor({ ...eachGame, cloudOn: true, offline: true }, ['one']), /\[history/);
});

test('a folder the player picked for the release of a pack stays shown', () => {
  const html = savesTabFor({ ...knownGame, games: 'all' }, ['one']);
  assert.match(html, /\[status\]\[history\]\[settings\]\[where\]/);
});

test('a pack where only some games keep their own saves asks for the folder of the rest', () => {
  const html = savesTabFor({ ...unknownGame, games: 'some' }, ['one', 'two']);
  assert.match(html, /The launcher doesn't know where some of these games save/);
  assert.match(html, /class="btn sm main" data-act="saves-place"/);
  assert.match(html, /\[history/);
});

test('one game of such a pack is told about itself, not about some of the games', () => {
  const html = savesTabFor({ ...unknownGame, games: 'some' }, [], true);
  assert.match(html, /The launcher doesn't know where this game saves/);
});

// The line above the main button, for a page whose save folder isn't known.
function lineFor(st, sub = false) {
  const code = [block(account, 'const PACK_SAVES = '), line(account, 'const packSays = '), fn(account, 'packBadge'), fn(account, 'saveBadgeFor')].join('\n');
  const make = new Function('S', 'sub', `
    const N_ = (x) => x, t = (x) => x, badgeTip = () => '', incomingSave = () => null;
    const subOf = () => (sub ? {} : null), parentId = (id) => id, saveIdOf = (id) => id;
    const saveBadgeInfo = () => ({ label: '[this game]' });
    ${code}
    return saveBadgeFor;`);
  const S = { library: { g: {} }, saveStat: { g: { known: false, ...st } }, savePhase: {}, saveNext: {}, running: new Set() };
  return make(S, sub)('g');
}

test('a pack whose games keep their own saves has no saves line', () => {
  assert.equal(lineFor({ games: 'all', kept: false }), null);
});

test('a pack\'s release with saves from before keeps its line, in the words of its Saves tab', () => {
  const b = lineFor({ games: 'all', kept: true });
  assert.equal(b.label, 'Each game keeps its own saves');
  assert.equal(b.tone, 'dim');
});

test('a pack where only some games keep their own saves keeps its line', () => {
  const b = lineFor({ games: 'some', kept: false });
  assert.equal(b.label, 'Saves not backed up');
  assert.match(b.head, /some of these games/);
});

test('one game of a pack keeps the line about itself', () => {
  assert.equal(lineFor({ games: 'some', kept: false }, true).label, '[this game]');
});

// Big Picture's page for the same.
function tvSaves(s, games = ['one', 'two']) {
  const tvFn = (name) => { const at = tv.indexOf(`  function ${name}(`); return tv.slice(at, tv.indexOf('\n  }', at) + 4); };
  const consts = ['const SAVES_UNKNOWN = ', 'const SAVES_UNKNOWN_HELP = ', 'const SAVES_PICK = ', 'const savesUnknown = ', 'const packSays = ', 'const unknownSays = ', 'const savesKept = ', 'const packGameApps = '].map((c) => line(account, c)).join('\n');
  const make = new Function('TV', 'S', 'games', `
    const N_ = (x) => x, t = (x) => x, tf = (x) => x, esc = (x) => String(x), svg = () => '', GAME_SEP = '--';
    const window = { saveBadgeIcon: () => '' };
    const subOf = () => null, gamesOf = () => games.map((id) => ({ id })), byId = (id) => ({ id, name: id }), libAppOf = byId;
    const bigSave = () => false, overrideOn = () => false, saveShareTitle = () => '', historyToggle = () => null, historyShown = (id, rows) => rows;
    const backdrop = () => '', gameBar = () => '', hints = () => '', region = (x) => x, pageHead = (a, b) => '[head: ' + b + ']', onThis = (x) => x;
    const savesHistoryItem = () => '[a save]', savesStatusItem = () => '[status]', savesSpotItem = () => '[folder]';
    ${consts}
    window.savesUnknown = savesUnknown;
    ${block(account, 'const PACK_SAVES = ')}
    ${fn(account, 'saveHistory')}
    ${['savesUnknownItem', 'savesGameItem', 'savesEachGame', 'pageGameSaves'].map(tvFn).join('\n')}
    return pageGameSaves;`);
  return make({ saves: { g: s } }, { library: { g: {} }, running: new Set() }, games)('g');
}

test('Big Picture puts Pick a Folder first, in red, and holds back what needs a folder', () => {
  const html = tvSaves(unknownGame);
  const first = html.indexOf('data-f');
  assert.match(html.slice(html.lastIndexOf('<button', first), html.indexOf('>', first)), /tv-svs sb-bad.*data-tvact="gs-place"/);
  assert.ok(first < html.indexOf('Save History'));
  assert.doesNotMatch(html, /gs-backup|Where it saves/);
});

test('Big Picture only says a copy is kept after every session when it knows where', () => {
  assert.match(tvSaves(unknownGame), /\[head: The launcher doesn't know where this game saves\]/);
  assert.match(tvSaves(knownGame), /\[head: After every session the launcher keeps a copy/);
});

test('in Big Picture a pack\'s games are buttons to their saves, which a controller reaches', () => {
  const html = tvSaves(eachGame);
  assert.match(html, /\[head: Each game keeps its own saves\]/);
  assert.match(html, /data-f data-key="sv:g--one" data-tvact="gsaves" data-id="g--one"/);
  assert.match(html, /data-f data-key="sv:g--two" data-tvact="gsaves" data-id="g--two"/);
  assert.doesNotMatch(html, /gs-place|sb-bad|Save History|No backups yet/);
});

test('in Big Picture a pack\'s release keeps listing the copies it has from before', () => {
  assert.match(tvSaves({ ...eachGame, local: [oldCopy] }), /Save History[\s\S]*\[a save\]/);
});

test('in Big Picture a pack where only some games keep their own saves asks for the folder of the rest', () => {
  const html = tvSaves({ ...unknownGame, games: 'some' });
  assert.match(html, /data-tvact="gs-place"[\s\S]*where some of these games save/);
  assert.match(html, /No backups yet\./);
});
