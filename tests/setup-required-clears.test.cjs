// Setup Required stayed on a game after it was set up by hand: only a finished Easy Setup marked a
// game set up, and the window's "Done" button, the other way, went when its steps became a note.
// A game that plays already (a session of two minutes or more, or brought in from a folder where it
// plays) is set up, by the same rule the Library's "Needs your copy" uses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

const konst = (name) => {
  const line = app.split('\n').find((l) => l.startsWith(`const ${name} = `));
  assert.ok(line, name);
  return line;
};
function fn(name) {
  const start = app.indexOf(`async function ${name}(`);
  assert.ok(start >= 0, name);
  let i = app.indexOf('{', start), depth = 0;
  for (; i < app.length; i++) {
    if (app[i] === '{') depth++;
    if (app[i] === '}' && --depth === 0) break;
  }
  return app.slice(start, i + 1);
}

const setupDone = (S) => new Function('S', `${konst('playsAlready')} ${konst('setupDone')} return setupDone;`)(S);

test('a game set up by hand and played is set up', () => {
  const S = { settings: { ui: {} }, library: { a: { id: 'a', sessions: [[1000, 600]] } } };
  assert.equal(setupDone(S)('a'), true);
});

test('a game that only started for a moment is not set up yet', () => {
  const S = { settings: { ui: {} }, library: { a: { id: 'a', sessions: [[1000, 30], [2000, 90]] }, b: { id: 'b' } } };
  assert.equal(setupDone(S)('a'), false);
  assert.equal(setupDone(S)('b'), false);
});

test('a game brought in from a folder where it plays is set up', () => {
  const S = { settings: { ui: {} }, library: { a: { id: 'a', files_in_place: true } } };
  assert.equal(setupDone(S)('a'), true);
});

test('a finished Easy Setup still marks it set up, in the Library or not', () => {
  const S = { settings: { ui: { setup_ok: { a: true } } }, library: {} };
  assert.equal(setupDone(S)('a'), true);
  assert.equal(setupDone({ settings: {}, library: {} })('a'), false);
});

test('Setup Required and the Library\'s "Needs your copy" go by the same rule', () => {
  const body = app.slice(app.indexOf('function needsCopySetup('), app.indexOf('\n}\n', app.indexOf('function needsCopySetup(')));
  assert.match(body, /if \(playsAlready\(g\)\) return false;/);
  assert.match(konst('setupDone'), /\|\| playsAlready\(S\.library && S\.library\[id\]\);$/);
});

test('resetting its play time keeps it set up', async () => {
  const calls = [];
  const S = { settings: { ui: {} }, library: { a: { id: 'a', name: 'A', sessions: [[1000, 600]] } }, running: new Set(), account: {} };
  const deps = {
    S, hasOwnPlaytime: () => true, t: (x) => x, tf: (x) => x, esc: (x) => x, ask: async () => 'yes',
    needsSetup: () => true, byId: (id) => ({ id }), fail: (e) => { throw e; },
    saveUi: async (patch) => { calls.push(['saveUi', patch]); Object.assign(S.settings.ui, patch); },
    invoke: async (cmd) => { calls.push([cmd]); S.library.a.sessions = []; return {}; },
    refreshState: async () => {}, playSync: async () => {}, render: () => {}, toast: () => {}, window: {},
  };
  const run = new Function(...Object.keys(deps), `${konst('playsAlready')} ${konst('setupDone')} ${fn('resetPlaytime')} return { resetPlaytime, setupDone };`)(...Object.values(deps));
  await run.resetPlaytime('a');
  assert.deepEqual(calls.map((c) => c[0]), ['saveUi', 'playtime_reset']);
  assert.deepEqual(S.settings.ui.setup_ok, { a: true });
  assert.equal(run.setupDone('a'), true);
});

test('Big Picture calls its steps How to Set Up once it is set up', () => {
  assert.match(tv, /needsSetup\(a\) \? \(g && setupDone\(id\) \? btn\('g-sreq', 'setupreq', esc\(t\('How to Set Up'\)\), \{ id, icon: 'wrench' \}\) : btn\('g-sreq', 'setupreq', esc\(t\('Setup Required'\)\), \{ cls: 'warn-o', id, icon: 'wrench' \}\)\) : ''/);
  // The cover's badge and the chip by "Based on" read the same setupDone.
  assert.match(tv, /S\.library\[a\.id\] && needsSetup\(a\) && !a\.soon && !setupDone\(a\.id\)/);
  assert.match(tv, /needsSetup\(a\) && !setupDone\(id\) \? `<span class="tv-easy sreq">/);
});
