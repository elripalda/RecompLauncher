// Small things the phone layout and its Big Picture did in another way than the other screens: a
// report of wrong game info, a game the list doesn't have, and what a player's profile shows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const phone = read('phone.js'), tv = read('tv.js'), beta = read('beta.js'), ach = read('achievements.js'), account = read('account.js');
const fn = (src, name) => src.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (src, start) => src.split('\n').find((l) => l.trim().startsWith(start));

const GAMES = { kart: { id: 'kart', name: 'Kart' } };

// The phone's Report a Problem, with what it sends written down.
function report(settings = {}, library = { kart: {} }) {
  const box = { value: '', focus() {} }, error = {}, send = {};
  const parts = { '.ph-repta': box, '.ph-rverr': error, '[data-act="rep-send"]': send };
  const c = vm.createContext({
    S: { library, settings }, P: {}, el: { sheet: {} }, sent: [], html: '', box, error, window: {},
    t: (s) => s, N_: (s) => s, esc: String, ic: () => '', buzz() {}, toast() {}, closeSheet() {}, appOf: (id) => GAMES[id],
    $: (sel) => parts[sel], sheet: (html) => { c.html = html; }, paint: (node, html) => { c.html = html; },
    invoke: async (cmd, args) => c.sent.push(args),
  });
  const names = ['reportSheet', 'reportHTML', 'reportPick', 'reportLacks', 'sendProblem', 'reportSend'];
  const wrong = [line(beta, 'const WRONG ='), line(beta, 'window.WRONG_INFO ='), line(beta, 'const wrongInfoArgs ='), line(beta, 'window.sendWrongInfo =')];
  vm.runInContext([...wrong, line(phone, 'const REP_KINDS ='), ...names.map((n) => fn(phone, n))].join('\n'), c);
  c.reportSheet('');
  return c;
}

test('the phone can report wrong game info, as the desktop does', async () => {
  const c = report();
  c.reportPick('kind', 'info');
  c.reportPick('game', 'kart');
  c.reportPick('what', 'art');
  await c.reportSend();
  assert.equal(c.sent[0].kind, 'info');
  assert.equal(c.sent[0].what, 'art');
  assert.equal(c.sent[0].game, 'kart');
  assert.equal(c.sent[0].attach, false);
});

test('wrong game info asks for the game before it goes', async () => {
  const c = report();
  c.reportPick('kind', 'info');
  await c.reportSend();
  assert.deepEqual(c.sent, []);
  assert.equal(c.error.textContent, 'Pick the game it\'s about.');
});

test('wrong game info asks what is wrong before it goes', async () => {
  const c = report();
  c.reportPick('kind', 'info');
  c.reportPick('game', 'kart');
  await c.reportSend();
  assert.deepEqual(c.sent, []);
  assert.equal(c.error.textContent, 'Pick what\'s wrong with it.');
});

test('without an installed game there is no listing to report', () => {
  assert.doesNotMatch(report({}, {}).html, /Wrong Game Info/);
});

test('the report says whether the phone\'s info goes along', () => {
  assert.match(report({ share_usage: true }).html, /aria-checked="true" aria-label="Include Phone and Launcher Info"/);
  assert.match(report({ share_usage: false }).html, /aria-checked="false" aria-label="Include Phone and Launcher Info"/);
});

test('the phone\'s info stays out of a report once it is switched off', async () => {
  const c = report({ share_usage: true });
  c.box.value = 'The menu is blank.';
  c.reportPick('attach', false);
  await c.reportSend();
  assert.equal(c.sent[0].attach, false);
});

test('Big Picture on a phone opens the website for a game the list doesn\'t have', () => {
  const asked = [];
  const c = vm.createContext({ appOf: () => null, fail() {}, invoke: async (cmd, args) => asked.push([cmd, args.url]) });
  vm.runInContext([line(account, 'const SITE ='), line(account, 'const siteGame ='), fn(phone, 'bpGame')].join('\n'), c);
  c.bpGame('gone');
  assert.deepEqual(asked, [['open_url', 'https://recomplauncher.com/game/gone']]);
});

// Big Picture on a PC, asked for the page of a game.
function tvGo(id) {
  const said = [], TV = { back: [], view: 'player', saves: {} };
  const c = vm.createContext({
    TV, S: { cat: {}, library: {} }, root: null, GAMEVIEWS: ['game'], byId: (x) => GAMES[x], t: (s) => s,
    toast: (s) => said.push(s), focused: () => null, sfx() {}, draw() {},
  });
  vm.runInContext([line(tv, 'const pageApp ='), fn(tv, 'go')].join('\n'), c);
  c.go('game', id);
  return { said, view: TV.view };
}

test('Big Picture says that a game isn\'t listed anymore, and stays where it is', () => {
  assert.deepEqual(tvGo('gone'), { said: ['This recomp isn\'t listed anymore.'], view: 'player' });
});

test('Big Picture opens the page of a game it has', () => {
  assert.deepEqual(tvGo('kart'), { said: [], view: 'game' });
});

// Mila's profile, in each layout that draws it with activityLine.
function profile(name) {
  const card = { user: { username: 'Mila' }, badges: [{ name: 'Early Bird' }], activity: [{ kind: 'unlock', title: 'First Win', game: 'kart', ranked: true }] };
  const same = (s) => s, none = () => '';
  const c = vm.createContext({
    window: { pfHero: none }, S: { library: {} }, t: same, esc: String, fmtN: String, appOf: (id) => GAMES[id], byId: (id) => GAMES[id],
    ic: none, bdgItem: none, subHead: none, secHead: same, bpCover: none, web: none, backdrop: none, bar: none, hints: none,
    region: same, pageHead: none, btn: none, ACH_STAR: '', achTag: none,
  });
  vm.runInContext([fn(ach, 'activityLine'), line(phone, 'const wornBadges ='), fn(name === 'pagePlayerTV' ? tv : phone, name)].join('\n'), c);
  c.window.achTV = { player: () => ({ card }), activityLine: c.activityLine };
  return c[name]('Mila');
}

for (const name of ['playerHTML', 'bpPlayerHTML', 'pagePlayerTV']) {
  test(`${name}: a player's profile shows their badges`, () => assert.match(profile(name), /Early Bird/));
  test(`${name}: recent activity says whether an unlock was Ranked`, () => assert.match(profile(name), /First Win[^]*Kart · Ranked/));
}

// A recomp with two games, installed: the Library lists its games, not the recomp beside them.
const PACK = { S: { library: { pack: {}, 'pack--one': {}, 'pack--two': {} }, account: { signedIn: true, user: { username: 'Ada' } } }, libRecs: () => [{}, {}], fmtN: String };

test('the number of games on Account doesn\'t count a recomp beside its games', () => {
  const c = vm.createContext({ ...PACK, t: (s) => s, savedHere: () => [] });
  assert.equal(vm.runInContext(`(() => { const reviews = 0; ${line(phone, 'const stats = [[')} return stats; })()`, c)[0][0], 2);
});

test('the Library of the phone\'s Big Picture doesn\'t either', () => {
  const none = () => '';
  const c = vm.createContext({
    ...PACK, bp: { n: 9, tab: 1 }, bpTabKey: () => 'library', bpGrid: () => [], flowOn: () => false, bpView: () => 'grid', BP_VIEW_ICON: {}, BP_VIEW_NAME: {},
    t: (s) => s || '', tn: (n, one, many) => many.replace('{n}', n), esc: String, ic: none, savedHere: () => [], bpCover: none, listEnd: none,
  });
  vm.runInContext(fn(phone, 'bpGridHTML'), c);
  assert.match(c.bpGridHTML(), /<span class="ph-mut">2 games<\/span>/);
});
