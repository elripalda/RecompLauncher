// Big Picture's Request a Recomp takes a note after the project's link, as the desktop's form does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tv = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.js'), 'utf8').replace(/\r\n/g, '\n');
const start = tv.indexOf('  async function tvRequest() {');
const tvRequest = tv.slice(start, tv.indexOf('\n  }', start) + 4);

// Runs tv.js's own tvRequest with what the player types in each step (null: they leave it with B).
// What was sent, and the game's page it opened instead, if any.
async function request(typed, listed = null) {
  const sent = [], pages = [];
  const window = { tvType: async () => typed.shift(), reqUrl: (s) => s, listedFor: () => listed };
  const env = {
    window,
    sfx: () => {},
    t: (s) => s,
    tf: (s) => s,
    toast: () => {},
    fail: (e) => { throw e; },
    go: (page, id) => pages.push([page, id]),
    invoke: async (cmd, args) => { sent.push([cmd, args]); },
  };
  await new Function(...Object.keys(env), `${tvRequest}\nreturn tvRequest();`)(...Object.values(env));
  return { sent, pages };
}
const LINK = 'https://github.com/someone/project';

test('the note typed after the link goes with the request', async () => {
  const { sent } = await request([LINK, 'the version with the new camera']);
  assert.deepEqual(sent, [['recomp_request', { url: LINK, note: 'the version with the new camera' }]]);
});

test('the note is optional', async () => {
  const { sent } = await request([LINK, '']);
  assert.deepEqual(sent, [['recomp_request', { url: LINK, note: null }]]);
});

test('leaving the note with B sends nothing', async () => {
  const { sent } = await request([LINK, null]);
  assert.deepEqual(sent, []);
});

test('a recomp that is listed opens before a note is asked for', async () => {
  const typed = [LINK, 'a note'];
  const { sent, pages } = await request(typed, { id: 'game', name: 'Game' });
  assert.deepEqual(pages, [['game', 'game']]);
  assert.deepEqual(sent, []);
  assert.deepEqual(typed, ['a note']);
});

// The keyboard itself, with the page's sheets as plain lists of their fields. A closed one stays in
// `sheets` as `.out`, as on the page while it fades away.
function keyboard() {
  const sheets = [], TV = {};
  const inSheet = (sel, el) => (el === root ? sheets.map((x) => x[sel]).find(Boolean) : el[sel]);
  const root = {};
  const env = {
    window: {}, TV, root, KEYS: ['A', 'B'],
    $: inSheet,
    $$: () => sheets.filter((x) => !x.out),
    t: (s) => s, tf: (s) => s, esc: (s) => s, glyph: () => '', sfx: () => {}, toast: () => {},
    sheet: () => { sheets.push({ '#tv-kbq': {}, '#tv-kbph': {} }); TV.sheet = {}; },
    closeSheet: () => { sheets.at(-1).out = true; TV.sheet = null; },
  };
  const at = tv.indexOf('  window.tvType = ');
  const tvType = tv.slice(at, tv.indexOf('\n  });', at) + 6);
  const topSheet = tv.match(/^ {2}const topSheet = .*$/m)[0];
  new Function(...Object.keys(env), `${topSheet}\n${tvType}`)(...Object.values(env));
  return { open: env.window.tvType, close: env.closeSheet, type: (c) => TV.sheet.kb.type(c), sheets };
}

test('the note shows what is typed while the link keyboard still fades away', () => {
  const kb = keyboard();
  kb.open({ title: 'Request a Recomp' });
  kb.type('l');
  kb.close();
  kb.open({ title: 'Note', hint: 'Anything to add?' });
  kb.type('n');
  const [link, note] = kb.sheets;
  assert.equal(note['#tv-kbq'].textContent, 'n');
  assert.equal(note['#tv-kbph'].hidden, true);
  assert.equal(link['#tv-kbq'].textContent, 'l');
});
