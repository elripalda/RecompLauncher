// Recomps of one game that share its achievements (achievements_of): which pages a change is for, the
// line that says so, and the recomp and version on each leaderboard result.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ach = fs.readFileSync(path.join(__dirname, '..', 'ui', 'achievements.js'), 'utf8').replace(/\r/g, '');
const fn = (name) => ach.match(new RegExp(`^  function ${name}\\([^]*?^  \\}$`, 'm'))[0];
const line = (name) => ach.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0];

const NAMES = { 'hopper-recomp': { name: 'Hopper Recomp' }, 'hopper-pc': { name: 'Hopper PC' } };
function page(games = {}, web = {}) {
  const c = vm.createContext({
    A: { games, web, reportedNow: {} }, S: { account: null }, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), esc: String, fmtValue: String,
    byId: (id) => NAMES[id] || null, recompName: (a) => a._name || a.name, idOnPage: (id) => id, uniq: (a) => [...new Set(a.filter(Boolean))], verText: (v) => 'v' + v,
  });
  vm.runInContext([line('topOf'), line('nameIn'), ...['myBest', 'madeIn', 'pagesFor', 'sharedLine', 'lbCard'].map(fn)].join('\n'), c);
  return c;
}

test('a change to shared achievements is for every page that shows them', () => {
  const c = page({ 'hopper-recomp': { goes_by: 'hopper-recomp' }, 'hopper-pc': { goes_by: 'hopper-recomp' }, other: { goes_by: 'other' }, loading: null });
  assert.deepEqual([...c.pagesFor('hopper-recomp')], ['hopper-recomp', 'hopper-pc']);
});

test('a change to a game nobody shares is for its own page', () => {
  assert.deepEqual([...page().pagesFor('other')], ['other']);
});

test('shared achievements say whose they are', () => {
  assert.match(page().sharedLine({ shared: true, goes_by: 'hopper-recomp' }), /^Shared with Hopper Recomp:/);
});

test('with Show Game Names on, a recomp still goes by its own name', () => {
  const c = page();
  c.byId = () => ({ name: 'Hopper', _name: 'Hopper PC' });
  assert.equal(c.madeIn({ recomp: 'hopper-pc', version: '1.2' }), 'Hopper PC v1.2');
  assert.match(c.sharedLine({ shared: true, goes_by: 'hopper-pc' }), /^Shared with Hopper PC:/);
});

test('shared achievements say whose they are when this device\'s catalog lacks that recomp', () => {
  assert.match(page().sharedLine({ shared: true, goes_by: 'hopper-desk', shared_name: 'Hopper Desk' }), /^Shared with Hopper Desk:/);
  assert.match(page().sharedLine({ shared: true, goes_by: 'hopper-desk' }), /^Shared with hopper-desk:/);
});

test('a game with its own achievements says nothing', () => {
  assert.equal(page().sharedLine({ shared: false, goes_by: 'hopper-recomp' }), '');
});

test('a result says the recomp and version it was made in', () => {
  assert.equal(page().madeIn({ recomp: 'hopper-pc', version: '1.2' }), 'Hopper PC v1.2');
});

test('a recomp that isn\'t listed leaves the version alone', () => {
  assert.equal(page().madeIn({ recomp: 'local-hopper', version: '1.2' }), 'v1.2');
});

test('a leaderboard shows the recomp under the player\'s name', () => {
  const web = { 'hopper-pc': { leaderboards: [{ id: 1, top: [{ username: 'Bo', value: 90, recomp: 'hopper-recomp', version: '2.0' }] }] } };
  assert.match(page({}, web).lbCard('hopper-pc', { id: 1, title: 'Fastest Run' }), /<b>90<\/b><small>Hopper Recomp v2\.0<\/small>/);
});

test('without a recomp from the website a row stays as it was', () => {
  const web = { 'hopper-pc': { leaderboards: [{ id: 1, top: [{ username: 'Bo', value: 90 }] }] } };
  assert.match(page({}, web).lbCard('hopper-pc', { id: 1, title: 'Fastest Run' }), /<b>90<\/b><\/li>/);
});

// Big Picture's and the phone's block of a game without a list, whose offer is another recomp's.
const from = (file, name) => fs.readFileSync(path.join(__dirname, '..', 'ui', file), 'utf8').replace(/\r/g, '').match(new RegExp(`^  function ${name}\\([^]*?^  \\}$`, 'm'))[0];
const LIST = { achievements: [{ id: 1, title: 'Credits Roll', points: 5 }] };
const OFFERED = { 'hopper-pc': { list: null, offer: { id: 'hopper-recomp', name: 'Hopper Recomp' } }, 'hopper-recomp': { list: LIST } };
function screens(games) {
  const c = page(games);
  Object.assign(c, {
    achBar: () => '', achIcon: () => '', ACH_STAR: '', android: () => false, achSet: () => null, asked: () => true, ACH_FIRST: 4,
    achData: (id) => games[id] || null, achSum: () => '<sum>', achWin: () => '', achRow: (x, d, have) => `<row>${x.title}${have.has(x.id) ? ' got' : ''}</row>`,
    fmtN: String, STAR: () => '', WARN: '', FLAG: '', TYPES: {}, rarityOf: () => '', date: String, why: String,
  });
  c.S.settings = { ui: {} };
  vm.runInContext([line('isBonus'), line('offerLine'), line('asOffered'), ...['partsOf', 'standing', 'offerCount', 'row', 'offerCards'].map(fn), from('tv.js', 'achGameTV'), from('phone.js', 'achParts'), fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.js'), 'utf8').match(/^  const achOffered = .*$/m)[0], from('phone.js', 'achBox')].join('\n'), c);
  vm.runInContext('window = { achTV: { A, game: (id) => A.games[id], isBonus, partsOf, standing, rarityOf: () => "", topOf, nameIn, myBest, madeIn, sharedLine, offerLine, offerCount, asOffered } }; achAT = () => window.achTV;', c);
  return c;
}

test('the desktop shows another recomp\'s list when a game has none', () => {
  const html = screens(OFFERED).offerCards(OFFERED['hopper-pc']);
  assert.match(html, /There is an existing list of achievements for this title/);
  assert.match(html, /data-act="open" data-id="hopper-recomp"/);
  assert.match(html, /Credits Roll/);
  assert.doesNotMatch(html, /Report a Problem|Locked/);
});

test('Big Picture shows it too', () => {
  const html = screens(OFFERED).achGameTV('hopper-pc');
  assert.match(html, /There is an existing list of achievements for this title/);
  assert.match(html, /Credits Roll/);
});

test('the phone shows it too', () => {
  const html = screens(OFFERED).achBox({ id: 'hopper-pc' });
  assert.match(html, /There is an existing list of achievements for this title/);
  assert.match(html, /<row>Credits Roll<\/row>/);
});

test('two games that offer each other, with neither list here yet, show nothing', () => {
  const both = { a: { list: null, offer: { id: 'b', name: 'B' } }, b: { list: null, offer: { id: 'a', name: 'A' } } };
  assert.equal(screens(both).achGameTV('a'), '');
  assert.equal(screens(both).achBox({ id: 'a' }), '');
});

test('a game nobody has a list for shows nothing in Big Picture', () => {
  assert.equal(screens({ a: { list: null } }).achGameTV('a'), '');
});

test('an offered list says what it holds, not the progress made in the other recomp', () => {
  const played = { ...OFFERED, 'hopper-recomp': { list: LIST, unlocked: [1], unlocks: [{ id: 1, at: 1 }], points: 5, total: 5, mastered: true } };
  const c = screens(played);
  for (const html of [c.offerCards(played['hopper-pc']), c.achGameTV('hopper-pc'), c.achBox({ id: 'hopper-pc' })]) {
    assert.match(html, /1 achievements · 5 pts/);
    assert.doesNotMatch(html, /1 of 1|<sum>|Mastered| got/);
  }
});

// See All, pressed on what the phone drew: the sheet it opens. The recomp isn't in the phone's catalog.
function seeAll(games, id) {
  const c = screens(games), opened = [];
  Object.assign(c, { sheet: (html) => opened.push(html), appOf: (x) => (x === 'hopper-pc' ? { name: 'Hopper PC' } : null), ic: () => '', SITE: '' });
  const phone = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.js'), 'utf8');
  const press = phone.match(/case 'ach-all': (return [^\n]*)/)[1];
  vm.runInContext(`${from('phone.js', 'achAllSheet')}\nfunction press(id, b) { ${press} }`, c);
  const [, on, offered] = c.achBox({ id }).match(/data-act="ach-all" data-id="([^"]*)"(?: data-offered="([^"]*)")?/);
  c.press(on, { dataset: { offered } });
  return opened[0];
}
const FIVE = { achievements: [1, 2, 3, 4, 5].map((id) => ({ id, title: `No. ${id}`, points: 5 })) };

test('See All on an offered list opens all of it, without the progress made in the other recomp', () => {
  const html = seeAll({ ...OFFERED, 'hopper-recomp': { list: FIVE, unlocked: [1] } }, 'hopper-pc');
  assert.match(html, /<h2 class="ph-disp">Hopper Recomp<\/h2>/);
  assert.match(html, /No\. 5/);
  assert.doesNotMatch(html, /<sum>| got/);
});

test('See All on a game\'s own list shows the player\'s progress', () => {
  const html = seeAll({ 'hopper-pc': { list: FIVE, unlocked: [1] } }, 'hopper-pc');
  assert.match(html, /<h2 class="ph-disp">Hopper PC<\/h2>/);
  assert.match(html, /<sum>/);
  assert.match(html, /No\. 1 got/);
});

// What the player is told after pressing Reset, by what the core answers.
async function resetSays(answer) {
  const c = screens({}), said = [];
  let press;
  Object.assign(c, { S: { library: {} }, A: { games: {} }, load: () => {}, invoke: async () => answer, toast: (text) => said.push(text), modal: (html, on) => { press = on; } });
  vm.runInContext(from('achievements.js', 'resetGame'), c);
  c.resetGame('hopper-pc');
  await press({ dataset: { x: 'yes' } }, () => {});
  return said;
}

test('a reset says so when a game\'s own file couldn\'t be found', async () => {
  const said = await resetSays({ cleared: 3, file_unsure: true });
  assert.equal(said.length, 1);
  assert.match(said[0], /couldn't be found, so old achievements may come back/);
});

test('a reset that found every file just says it\'s done', async () => {
  assert.deepEqual(await resetSays({ cleared: 3, file_unsure: false }), ['Achievements for Hopper PC were reset.']);
});
