// Big Picture's Request a Recomp takes a note after the project's link, as the desktop's form does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { keyboard } = require('./osk-context.cjs');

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

test('the note shows only what is typed for it, with the link typed just before', () => {
  const kb = keyboard();
  kb.open({ title: 'Request a Recomp' });
  const link = kb.field;
  kb.osk.press('a');
  kb.osk.press('b');
  kb.open({ title: 'Note', ask: 'Anything to add?' });
  kb.osk.press('right');
  kb.osk.press('a');
  assert.equal(kb.field.value, 'h');
  assert.equal(link.value, 'g');
});
