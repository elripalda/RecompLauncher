const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// The GameBanana store plugin (plugins/gamebanana) reads GameBanana's answers the way the
// launcher's built-in store did: the same filters, pictures, plain text and update rule.
const gb = require(path.join(__dirname, '../plugins/gamebanana/store.js'));

// rl.net.fetch as the plugin sees it, answering each address from `pages`.
function answering(pages) {
  const asked = [];
  global.rl = {
    net: {
      fetch: async (url) => {
        asked.push(url);
        const body = pages[url];
        return body === undefined ? { status: 404, body: '' } : { status: 200, body: JSON.stringify(body) };
      },
    },
  };
  return asked;
}

const record = (id, more = {}) => ({ _idRow: id, _sModelName: 'Mod', _sName: `Mod ${id}`, ...more });

test('a list keeps mods and leaves out other kinds of submission', () => {
  const page = gb.parseList({ _aMetadata: { _nRecordCount: 632 }, _aRecords: [record(1), { _idRow: 3, _sModelName: 'Wip', _sName: 'Not a mod' }] });
  assert.equal(page.total, 632);
  assert.deepEqual(page.mods.map((m) => m.id), ['1']);
});

test('a list leaves out mods marked for mature content', () => {
  const page = gb.parseList({ _aRecords: [record(1), record(2, { _bHasContentRatings: true })] });
  assert.deepEqual(page.mods.map((m) => m.id), ['1']);
});

test('a list leaves out mods replaced by newer ones', () => {
  const page = gb.parseList({ _aRecords: [record(1), record(2, { _bIsObsolete: true })] });
  assert.deepEqual(page.mods.map((m) => m.id), ['1']);
});

test('a list reads a mod\'s maker, category, likes and picture', () => {
  const r = record(1, {
    _aSubmitter: { _sName: 'GPF' }, _aRootCategory: { _sName: 'Skins' }, _nLikeCount: 790, _tsDateModified: 5,
    _aPreviewMedia: { _aImages: [{ _sBaseUrl: 'https://images.gamebanana.com/img/ss/mods', _sFile: 'a.jpg', _sFile530: '530-90_a.jpg' }] },
  });
  const m = gb.parseList({ _aRecords: [r] }).mods[0];
  assert.deepEqual([m.author, m.category, m.likes, m.updated], ['GPF', 'Skins', 790, 5]);
  assert.equal(m.image, 'https://images.gamebanana.com/img/ss/mods/530-90_a.jpg');
});

test('a picture that isn\'t on https isn\'t shown', () => {
  const r = record(1, { _aPreviewMedia: { _aImages: [{ _sBaseUrl: 'http://images.gamebanana.com/img', _sFile: 'a.jpg' }] } });
  assert.equal(gb.parseList({ _aRecords: [r] }).mods[0].image, '');
});

test('a picture whose file name has a slash isn\'t shown', () => {
  const r = record(1, { _aPreviewMedia: { _aImages: [{ _sBaseUrl: 'https://images.gamebanana.com/img', _sFile: '../../evil.example/a.jpg' }] } });
  assert.equal(gb.parseList({ _aRecords: [r] }).mods[0].image, '');
});

test('a search writes everything but letters and digits as %XX', () => {
  assert.equal(gb.searchText('Ocarina of Time & Zelda'), 'Ocarina%20of%20Time%20%26%20Zelda');
  assert.equal(gb.searchText('é'), '%C3%A9');
});

test('a search is cut to 60 characters', () => {
  assert.equal(gb.searchText('a'.repeat(80)), 'a'.repeat(60));
});

test('a list asks GameBanana for the sort picked', () => {
  assert.match(gb.listUrl('6357', 'new', 2, ''), /_sSort=Generic_Newest&_nPage=2$/);
  assert.match(gb.listUrl('6357', 'popular', 1, ''), /_sSort=Generic_MostDownloaded/);
});

test('plain text keeps line breaks and drops tags and entities', () => {
  assert.equal(gb.plain('Hi<br>there &amp; <b>you</b>'), 'Hi\nthere & you');
});

test('plain text keeps one empty line between paragraphs at most', () => {
  assert.equal(gb.plain('One<p></p><p></p>\n\n\nTwo'), 'One\n\nTwo');
});

test('plain text is cut to 4000 characters', () => {
  assert.equal(gb.plain('x'.repeat(5000)).length, 4000);
});

test('a file installs only as a zip, 7z or rar that passed the virus scan', () => {
  const ok = gb.parseFile({ _idRow: 9, _sFile: 'miku.7z', _sAvResult: 'clean' });
  const exe = gb.parseFile({ _idRow: 10, _sFile: 'miku.exe', _sAvResult: 'clean' });
  const pending = gb.parseFile({ _idRow: 11, _sFile: 'miku.rar', _sAvResult: 'pending' });
  assert.deepEqual([ok.ok, exe.ok, pending.ok], [true, false, false]);
  assert.equal(exe.why, "It isn't a zip, 7z or rar.");
  assert.equal(pending.why, "GameBanana's virus scan hasn't passed it.");
});

test('a file downloads from GameBanana\'s own download address', () => {
  assert.equal(gb.parseFile({ _idRow: 9, _sFile: 'miku.7z' }).url, 'https://gamebanana.com/dl/9');
});

test('a mod page keeps its first 8 pictures, largest first', () => {
  const images = Array.from({ length: 10 }, (_, i) => ({ _sBaseUrl: 'https://images.gamebanana.com/img', _sFile: `${i}.jpg`, _sFile800: `800-${i}.jpg` }));
  const d = gb.parseDetail({ _idRow: 1, _aPreviewMedia: { _aImages: images } });
  assert.equal(d.images.length, 8);
  assert.equal(d.images[0], 'https://images.gamebanana.com/img/800-0.jpg');
});

test('a mod page held back by GameBanana isn\'t shown', () => {
  assert.equal(gb.hidden({ _bIsWithheld: true }), true);
  assert.equal(gb.hidden({ _bIsTrashed: true }), true);
  assert.equal(gb.hidden({ _bHasContentRatings: true }), true);
  assert.equal(gb.hidden({}), false);
});

test('a mod in GameBanana\'s bin is "gone"', async () => {
  answering({ 'https://gamebanana.com/apiv11/Mod/5/ProfilePage': { _idRow: 5, _bIsTrashed: true } });
  await assert.rejects(gb.detail({ game: '1', id: '5' }), { code: 'gone' });
});

test('a mod id that isn\'t a number is "bad-id", before anything is asked', async () => {
  const asked = answering({});
  await assert.rejects(gb.detail({ game: '1', id: '5/../../x' }), { code: 'bad-id' });
  assert.equal(asked.length, 0);
});

test('a game id that isn\'t a number is "bad-game", before anything is asked', async () => {
  const asked = answering({});
  await assert.rejects(gb.list({ game: 'zelda', sort: 'popular', page: 1 }), { code: 'bad-game' });
  assert.equal(asked.length, 0);
});

const file = (id, added, more = {}) => ({ id: String(id), name: `f${id}.zip`, version: '', added, ok: true, ...more });

test('a file added after the installed one is an update', () => {
  assert.deepEqual(gb.newer(100, [file(1, 200, { version: '2.0' })]), { version: '2.0', file: '1' });
});

test('with more than one file on the page the player picks the update', () => {
  assert.deepEqual(gb.newer(100, [file(1, 200), file(2, 50)]), { version: 'f1.zip', file: '' });
});

test('a newer file that can\'t be installed from here is no update', () => {
  assert.equal(gb.newer(100, [file(1, 200, { ok: false })]), null);
});

test('a record that doesn\'t say when its file went up shows no update', () => {
  assert.equal(gb.newer(0, [file(1, 200)]), null);
});

const index = (page, per = 50) => `https://gamebanana.com/apiv11/Mod/Index?_nPerpage=${per}&_aFilters[Generic_Game]=7&_sSort=Generic_MostDownloaded&_nPage=${page}`;

test('all reads every page and keeps a mod that moved up only once', async () => {
  answering({
    [index(1)]: { _aMetadata: { _nRecordCount: 60 }, _aRecords: [record(1), record(2)] },
    [index(2)]: { _aMetadata: { _nRecordCount: 60 }, _aRecords: [record(2), record(3)] },
  });
  const got = await gb.all({ game: '7' });
  assert.deepEqual(got.mods.map((m) => m.id), ['1', '2', '3']);
});

test('all is "too-big" for a game with more than 300 mods, after one page', async () => {
  const asked = answering({ [index(1)]: { _aMetadata: { _nRecordCount: 301 }, _aRecords: [record(1)] } });
  await assert.rejects(gb.all({ game: '7' }), { code: 'too-big' });
  assert.equal(asked.length, 1);
});

test('all fails whole, as "http" with its status, when one page fails', async () => {
  answering({ [index(1)]: { _aMetadata: { _nRecordCount: 60 }, _aRecords: [record(1)] } });
  await assert.rejects(gb.all({ game: '7' }), { code: 'http', status: 404 });
});

test('updates names a mod whose page didn\'t answer in failed, not in found', async () => {
  answering({ 'https://gamebanana.com/apiv11/Mod/1/ProfilePage': { _idRow: 1, _aFiles: [{ _idRow: 9, _sFile: 'a.zip', _sAvResult: 'clean', _tsDateAdded: 200, _sVersion: '2' }] } });
  const got = await gb.updates({ game: '7', mods: [{ id: '1', added: 100 }, { id: '2', added: 100 }] });
  assert.deepEqual(got, { found: { 1: { version: '2', file: '9' } }, failed: ['2'] });
});

test('updates leaves a mod with no newer file out of both found and failed', async () => {
  answering({ 'https://gamebanana.com/apiv11/Mod/1/ProfilePage': { _idRow: 1, _aFiles: [{ _idRow: 9, _sFile: 'a.zip', _sAvResult: 'clean', _tsDateAdded: 50, _sVersion: '1' }] } });
  const got = await gb.updates({ game: '7', mods: [{ id: '1', added: 100 }] });
  assert.deepEqual(got, { found: {}, failed: [] });
});
