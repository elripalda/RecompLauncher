// Every place in Big Picture that asks for text, run as it is with the real on-screen keyboard and a
// controller's buttons: what's typed gets where it belongs, and B sends nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { keyboard } = require('./osk-context.cjs');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const tv = read('tv.js'), more = read('more.js');
const inTv = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const settle = () => new Promise(setImmediate);

// Big Picture with one of its functions running. `sent` has what went to the core or was saved.
function place(code, env = {}) {
  const sent = [], pages = [];
  const TV = { view: 'home', sheet: null };
  const kb = keyboard({
    env: {
      TV, S: { settings: { ui: {} }, library: {}, reports: {} }, root: null, invoke: async (cmd, args) => { sent.push([cmd, args]); return null; },
      fail: (e) => { throw e; }, go: (view, id) => pages.push([view, id]), draw() {}, setScroll() {},
      saveUi: async (patch) => { sent.push(['saveUi', patch]); }, ...env,
    },
  });
  Object.assign(kb.context, kb.own);
  Object.assign(kb.context.window, env.window);
  vm.runInContext(`${inTv('typeOver')}\nwindow.tvType = typeOver;\n${code}`, kb.context);
  const type = (text) => kb.field.setRangeText(text, 0, kb.text.length);
  const press = async (b) => { kb.osk.press(b); await settle(); };
  const run = async (call) => { kb.done = vm.runInContext(call, kb.context); await settle(); };
  return { kb, sent, pages, TV, type, press, run };
}
const plain = (x) => JSON.parse(JSON.stringify(x));

const REQUEST = { window: { reqUrl: (s) => s, listedFor: () => null } };
test('Request a Recomp sends the link, then the note, as typed', async () => {
  const p = place(inTv('tvRequest'), REQUEST);
  await p.run('tvRequest()');
  p.type('https://github.com/demo/game');
  await p.press('rt');
  p.type('the new camera');
  await p.press('rt');
  assert.deepEqual(plain(p.sent), [['recomp_request', { url: 'https://github.com/demo/game', note: 'the new camera' }]]);
});

test('Request a Recomp keeps the link when it is closed and opened again', async () => {
  const p = place(inTv('tvRequest'), REQUEST);
  await p.run('tvRequest()');
  p.type('github.com/demo');
  await p.press('b');
  await p.run('tvRequest()');
  assert.equal(p.kb.text, 'github.com/demo');
  assert.deepEqual(p.sent, []);
});

test('a note for one project isn\'t shown for another', async () => {
  const p = place(inTv('tvRequest'), REQUEST);
  await p.run('tvRequest()');
  p.type('github.com/demo/one');
  await p.press('rt');
  p.type('about one');
  await p.press('b');
  await p.run('tvRequest()');
  p.type('github.com/demo/two');
  await p.press('rt');
  assert.equal(p.kb.text, '');
});

test('This PC\'s Name starts with the name it has and saves the new one', async () => {
  const p = place(inTv('tvDevName'), { S: { settings: { ui: { device_name: 'Living Room' } } } });
  await p.run('tvDevName()');
  assert.equal(p.kb.text, 'Living Room');
  await p.press('x');
  await p.press('rt');
  assert.deepEqual(plain(p.sent), [['saveUi', { device_name: 'Living Roo' }]]);
});

const WRONG = () => { const sent = []; return { sent, window: { WRONG_INFO: [['art', 'Its art']], tvAsk: async () => 0, sendWrongInfo: async (x) => sent.push(x) } }; };
test('Report Wrong Game Info sends what was typed', async () => {
  const w = WRONG();
  const p = place(inTv('wrongInfoTV'), { window: w.window });
  await p.run('wrongInfoTV("game")');
  p.type('Another game\'s cover');
  await p.press('rt');
  assert.deepEqual(plain(w.sent), [{ game: 'game', what: 'art', note: 'Another game\'s cover' }]);
});

test('Report Wrong Game Info goes without a note', async () => {
  const w = WRONG();
  const p = place(inTv('wrongInfoTV'), { window: w.window });
  await p.run('wrongInfoTV("game")');
  await p.press('rt');
  assert.equal(w.sent[0].note, '');
});

const askRun = more.match(/^async function askRun\([^]*?^}/m)[0];
function review() {
  return place(askRun, {
    S: { settings: { ui: {} }, library: { game: { id: 'game', name: 'Game', tag: 'v1' } }, reports: {} },
    reviewAskOn: () => true, reviewedAlready: () => false, signedIn: () => true, tvOn: () => true, reviewName: () => 'Game', reviewChanged() {}, needSignIn: () => null,
    VERDICT: [['runs', 'Runs'], ['problems', 'Has Problems'], ['broken', 'Doesn\'t Run']], VERDICT_SUB: { runs: '', problems: '', broken: '' },
    window: { tvAsk: async () => 1 },
  });
}
test('a review after a problem sends what happened', async () => {
  const p = review();
  await p.run('askRun("game", 600, true)');
  p.type('It stops after the intro');
  await p.press('rt');
  const [, report] = p.sent.find(([cmd]) => cmd === 'run_report');
  assert.equal(report.verdict, 'problems');
  assert.equal(report.note, 'It stops after the intro');
});

test('a review with too few words stays open', async () => {
  const p = review();
  await p.run('askRun("game", 600, true)');
  p.type('bad');
  await p.press('rt');
  assert.equal(p.sent.some(([cmd]) => cmd === 'run_report'), false);
  assert.equal(p.kb.text, 'bad');
});

const GAMES = [{ id: 'moon', name: 'Moon Temple' }, { id: 'ember', name: 'Ember Knight' }];
function search(found = (q) => GAMES.filter((a) => a.name.toLowerCase().includes(q))) {
  const soonBadge = tv.match(/^  const soonBadge = .*$/m)[0];
  const p = place(`const FOUND_MAX = 24;\n${soonBadge}\n${inTv('tvSearch')}`, {
    status: (a) => (a.soon ? 'soon' : 'get'), savedSoon: () => false,
    TV: { on: true, view: 'discover', dq: '' }, media: String, thumbOf: String, shownName: (a) => a.name, recompCount: (l) => l.length, tn: (n, one) => one,
    discoverFound: (q) => ({ list: found(q), count: found(q).length }),
  });
  return { ...p, TV: p.kb.context.TV };
}
test('Search leaves Catalog showing what was typed', async () => {
  const p = search();
  await p.run('tvSearch()');
  p.type('moon');
  await p.press('rt');
  assert.equal(p.TV.dq, 'moon');
});

test('Search marks a game that isn\'t out yet, and only that one', async () => {
  const p = search(() => [{ id: 'moon', name: 'Moon Temple' }, { id: 'dusk', name: 'Dusk Road', soon: true }]);
  await p.run('tvSearch()');
  const [moon, dusk] = p.kb.boxes['.osk-hits'].innerHTML.match(/<button[^]*?<\/button>/g);
  assert.doesNotMatch(moon, /Soon/);
  assert.match(dusk, /<span class="tv-badge soon">Soon<\/span>/);
});

test('Search closed with B shows what was found too', async () => {
  const p = search();
  p.TV.dq = 'ember';
  await p.run('tvSearch()');
  p.type('moon');
  await p.press('b');
  assert.equal(p.TV.dq, 'moon');
});

test('Search emptied and closed shows the whole Catalog', async () => {
  const p = search();
  p.TV.dq = 'ember';
  await p.run('tvSearch()');
  p.type('');
  await p.press('b');
  assert.equal(p.TV.dq, '');
});

test('Search left as Big Picture closes draws nothing', async () => {
  const p = search();
  await p.run('tvSearch()');
  p.type('moon');
  p.TV.on = false;
  p.kb.osk.shut();
  await settle();
  assert.equal(p.TV.dq, '');
});

test('A on a game found opens its page', async () => {
  const p = search();
  p.TV.dq = 'moon';
  await p.run('tvSearch()');
  for (const b of ['up', 'up', 'up', 'a']) await p.press(b);
  assert.deepEqual(p.pages, [['game', 'moon']]);
});

// The page is left (Big Picture closes, the game asks something that can't wait).
test('leaving the page closes the keyboard, and whoever asked gets no text', async () => {
  const p = place(`${inTv('sheetGone')}\n${inTv('tvRequest')}`, REQUEST);
  await p.run('tvRequest()');
  p.type('half a li');
  vm.runInContext('sheetGone()', p.kb.context);
  await settle();
  assert.equal(p.kb.osk.isOpen(), false);
  assert.deepEqual(p.sent, []);
});

test('LB, RB and Menu keep the page and the text', async () => {
  const p = place(inTv('tvRequest'), REQUEST);
  await p.run('tvRequest()');
  p.type('half a li');
  for (const b of ['lb', 'rb', 'menu']) await p.press(b);
  assert.equal(p.kb.text, 'half a li');
  assert.deepEqual(p.pages, []);
});
