const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

// A shortcut to a game that isn't set up: the launcher opens the game's page and presses Play there
// (play_in_window in lib.rs), so the player gets Easy Setup or the build it needs, not a window
// with only OK.
const app = readFileSync(join(__dirname, '../ui/app.js'), 'utf8');
const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
const fromShortcut = between('function newOptsFromShortcut(', 'T.event.listen(\'options-new\'');
const play = between('async function playGame2(', 'async function askProgram(');

// The page, with the launcher answering Play with `answer`. -> what it did, in order.
async function shortcutTo(id, answer, { tv = false, updateDue = false, startsFor = 0 } = {}) {
  const did = [];
  const note = (what) => (...args) => { did.push([what, ...args]); };
  const page = {
    S: { running: new Set(), library: {} },
    document: { body: { classList: { contains: (c) => tv && c === 'tv-on' } } },
    window: { tvGoto: note('tvGoto'), tvWhere: () => ({ starting: startsFor-- > 0 }) },
    setTimeout: (f) => { did.push(['wait']); f(); },
    go: note('go'),
    invoke: async (cmd) => { if (cmd === 'play') throw answer; },
    forgetSetup: () => {},
    loadSetup: async () => {},
    updateBuildDue: () => updateDue,
    finishUpdate: async (x) => { did.push(['finish the update', x]); },
    setupModal: note('easy setup'),
    fail: note('fail'),
    blocked: () => false,
    parentId: (x) => x.split('--')[0],
    subOf: () => '',
    t: String,
    tf: String,
    COPY_LACKS: '',
    BUILD_GONE: '',
    SETUP_CHANGED: '',
    BUILD_CUT: '',
  };
  await runInNewContext(`${play}\nlet played;\nconst playGame = (id) => { played = playGame2(id); };\n${fromShortcut}\nnewOptsFromShortcut(${JSON.stringify(id)});\nplayed`, page);
  return did;
}

test('on the desktop it opens the game\'s page and Easy Setup', async () => {
  assert.deepEqual(await shortcutTo('hopper', 'NEED_COPY|Game disc'), [['go', 'game', 'hopper'], ['easy setup', 'hopper']]);
});

test('in Big Picture it opens the game\'s page there and Easy Setup', async () => {
  assert.deepEqual(await shortcutTo('hopper', 'NEED_COPY|Game disc', { tv: true }), [['tvGoto', 'game', 'hopper'], ['easy setup', 'hopper']]);
});

test('an update that needs a new build gets that build', async () => {
  assert.deepEqual(await shortcutTo('hopper', 'NEED_REBUILD|', { updateDue: true }), [['go', 'game', 'hopper'], ['finish the update', 'hopper']]);
});

test('one game of several opens as itself, not as the whole pack', async () => {
  assert.deepEqual(await shortcutTo('pack--two', 'NEED_COPY|Two'), [['go', 'game', 'pack--two'], ['easy setup', 'pack--two']]);
});

test('while Big Picture starts up it waits, or its first page would be drawn over Easy Setup', async () => {
  assert.deepEqual(await shortcutTo('hopper', 'NEED_COPY|Game disc', { tv: true, startsFor: 2 }), [['wait'], ['wait'], ['tvGoto', 'game', 'hopper'], ['easy setup', 'hopper']]);
});
