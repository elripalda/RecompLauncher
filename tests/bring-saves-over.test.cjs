const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const account = read('account.js');
const tv = read('tv.js');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const head = account.slice(account.indexOf('const BRING_SAVES'), account.indexOf('S.putBack = {};'));

// Longshot's Saves tab, with Hookshot (and maybe more versions) installed too. answers: what
// saves_share and saves_restore give back; picks: what the player answers, question by question.
function context({ versions = ['hookshot'], saves = 'maybe', picks = [], answers = {}, putBack = {} } = {}) {
  const calls = [], asked = [], toasts = [], failed = [];
  const list = ['longshot', ...versions].map((id) => ({ id }));
  const library = Object.fromEntries(list.map((v) => [v.id, { id: v.id, name: v.id[0].toUpperCase() + v.id.slice(1) }]));
  const c = vm.createContext({
    S: { library, running: new Set(), putBack },
    saveShareTitle: () => 'oot',
    verGroup: () => ({ saves, list }),
    byId: (id) => ({ id }),
    N_: (s) => s,
    t: (s) => s,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    esc: String,
    whenText: (w) => `at ${w}`,
    ask: async (title, text, buttons, cards, tvHead) => { asked.push({ title, text, buttons, tvHead }); return picks.shift(); },
    invoke: async (cmd, args) => {
      calls.push([cmd, JSON.parse(JSON.stringify(args))]);
      const a = answers[cmd];
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? a(args) : a;
    },
    savesChanged: () => {},
    toast: (m) => toasts.push(m),
    fail: (e) => failed.push(String(e.message || e)),
  });
  vm.runInContext(head.replace(/^const /gm, 'var '), c);
  for (const name of ['otherVersions', 'bringRow', 'bringSaves', 'putBack']) vm.runInContext(fn(account, name), c);
  return { c, calls, asked, toasts, failed };
}

const offer = { selection: { id: 'hookshot' }, id: 'hookshot', name: 'Hookshot', sourceWhen: 200, destinationWhen: 100 };
const share = (args) => (args.selection ? { kept: '1700000000.zip' } : offer);

test("Bring Saves Over shows what comes over and that it isn't officially supported", async () => {
  const { c, asked } = context({ answers: { saves_share: share }, picks: [null] });
  await c.bringSaves('longshot');
  assert.equal(asked[0].title, 'Bring your saves from {name}?'.replace('{name}', 'Hookshot'));
  assert.match(asked[0].text, /class="md-alert warning share-warn" role="note"><b>Not officially supported<\/b>/);
  assert.match(asked[0].text, /isn't something RecompLauncher supports/);
  // Big Picture shows the title and the warning over its choices.
  assert.match(asked[0].tvHead, /^<h3>Bring your saves from Hookshot\?<\/h3><p class="tv-sreq-p"><b>Not officially supported<\/b>/);
  assert.match(asked[0].tvHead, /isn't something RecompLauncher supports/);
  // The careful choice has the focus.
  assert.equal(asked[0].buttons.find((b) => b.focus).v, null);
});

test('saying yes copies through saves_share with that version, and Put Back is offered', async () => {
  const { c, calls, toasts } = context({ answers: { saves_share: share }, picks: ['yes'] });
  await c.bringSaves('longshot');
  assert.deepEqual(calls, [
    ['saves_share', { id: 'longshot', from: 'hookshot', selection: null }],
    ['saves_share', { id: 'longshot', from: 'hookshot', selection: { id: 'hookshot' } }],
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(c.S.putBack.longshot)), { name: '1700000000.zip', from: 'Hookshot' });
  assert.deepEqual(toasts, ['Your saves from Hookshot are here now.']);
});

test('saying no copies nothing', async () => {
  const { c, calls } = context({ answers: { saves_share: share }, picks: [null] });
  await c.bringSaves('longshot');
  assert.equal(calls.length, 1);
  assert.equal(c.S.putBack.longshot, undefined);
});

test('with more than one other version, the player picks which first', async () => {
  const { c, calls, asked } = context({ versions: ['hookshot', 'heylisten'], answers: { saves_share: share }, picks: ['heylisten', null] });
  await c.bringSaves('longshot');
  assert.equal(asked[0].title, 'Bring saves from which version?');
  assert.deepEqual(asked[0].buttons.map((b) => b.v), ['hookshot', 'heylisten', null]);
  assert.equal(calls[0][1].from, 'heylisten');
});

test("when nothing can come over, the player is told why and nothing is asked", async () => {
  const why = 'The other version has no saves the launcher can bring over yet.';
  const { c, asked, failed } = context({ answers: { saves_share: new Error(why) } });
  await c.bringSaves('longshot');
  assert.deepEqual(failed, [why]);
  assert.equal(asked.length, 0);
});

test('a version with no save yet has nothing to put back', async () => {
  const { c } = context({ answers: { saves_share: (a) => (a.selection ? { kept: null } : offer) }, picks: ['yes'] });
  await c.bringSaves('longshot');
  assert.equal(c.S.putBack.longshot, undefined);
});

test('Put Back restores the copy made just before, once', async () => {
  const { c, calls, toasts } = context({ putBack: { longshot: { name: '1700000000.zip', from: 'Hookshot' } } });
  await c.putBack('longshot');
  assert.deepEqual(calls, [['saves_restore', { id: 'longshot', name: '1700000000.zip' }]]);
  assert.equal(c.S.putBack.longshot, undefined);
  assert.deepEqual(toasts, ['The saves this version had are back.']);
});

test("the Saves tab's row has Bring Saves Over, and Put Back once saves came over", () => {
  assert.match(context().c.bringRow('longshot'), /data-act="saves-bring"/);
  assert.doesNotMatch(context().c.bringRow('longshot'), /saves-putback/);
  const after = context({ putBack: { longshot: { name: 'x.zip', from: 'Hookshot' } } }).c.bringRow('longshot');
  assert.match(after, /data-act="saves-putback"/);
  assert.match(after, /The saves from Hookshot are in this version now\./);
});

test("it isn't offered when the catalog says the versions' saves don't work in each other, or with no other version", () => {
  assert.equal(context({ saves: 'no' }).c.bringRow('longshot'), '');
  assert.equal(context({ versions: [] }).c.bringRow('longshot'), '');
});

test('the offer before Play warns the same way, on the desktop and in Big Picture', () => {
  const beforePlay = fn(account, 'beforePlay');
  assert.match(beforePlay, /\$\{notSupportedNote\(\)\}`/);
  assert.match(beforePlay, /false, notSupportedHead\(question\)\);/);
});

test('Big Picture has Bring Saves Over and Put Back on its Saves page', () => {
  assert.match(tv, /data-tvact="gs-bring"/);
  assert.match(tv, /data-tvact="gs-putback"/);
  assert.match(tv, /case 'gs-bring': sfx\('select'\); await bringSaves\(id\); return loadGameSaves\(id\);/);
  assert.match(tv, /case 'gs-putback': sfx\('select'\); await putBack\(id\); return loadGameSaves\(id\);/);
});

test('every language has the new texts', () => {
  const keys = ['Bring Saves Over', 'Put Back', 'Not officially supported', 'Bring your saves from {name}?', 'The other version has no saves the launcher can bring over yet.'];
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const lang = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const k of keys) assert.ok(lang[k], `${f}: ${k}`);
  }
});
