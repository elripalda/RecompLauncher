const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// Before you play's copy row, from what game_setup says (copyFormats stands in for the console's formats).
const copyState = (su) => new Function('copyFormats', `${fn(app, 'copyState')}; return copyState;`)(() => ({ exts: ['gb', 'gbc', 'zip'] }))('g', su);
// Its other files' rows.
const otherFileRows = (su) => new Function('tf', 'baseName', 'esc', 't', `${fn(app, 'otherFileRows')}; return otherFileRows;`)((s, o) => s.replace('{file}', o.file), (p) => p.split('/').pop(), (x) => x, (x) => x)(su);

const rom = ['gba', 'zip', '7z'];
const keys = { id: 'keys', label: 'Your prod.keys', role: 'key', path: 'C:/keys/prod.keys', active: true, optional: false, shared: '', runtime: false };

test('a game of several, set up through its own input, shows the file it uses', () => {
  // game_setup sends the game's main input as the copy, with its formats.
  const cs = copyState({ needs: 'x', copy: 'C:/roms/emerald.gba', copy_extensions: rom, inputs_ready: true, inputs: [] });
  assert.equal(cs.file, 'C:/roms/emerald.gba');
});

test('a game not set up yet asks for its own input\'s formats, not the console\'s', () => {
  const cs = copyState({ needs: 'x', copy: null, copy_extensions: rom, inputs_ready: false, inputs: [] });
  assert.equal(cs.file, '');
  assert.deepEqual(cs.exts, rom);
});

test('a copy set up before, with a new build due after an update, is still shown as set up', () => {
  const cs = copyState({ needs: 'x', copy: 'C:/games/sky', copy_extensions: [], inputs_ready: false, status: { ready: false, reason: 'rebuild', changed: true } });
  assert.equal(cs.file, 'C:/games/sky');
});

test('a copy picked and not set up yet isn\'t shown as set up', () => {
  const cs = copyState({ needs: 'x', copy: 'C:/roms/red.gb', copy_extensions: rom, inputs_ready: false, inputs: [] });
  assert.equal(cs.file, '');
});

test('shared keys are never named as the copy: they\'re a row of their own', () => {
  const su = { needs: 'x', copy: 'C:/roms/emerald.gba', copy_extensions: rom, inputs_ready: true, inputs: [keys] };
  assert.equal(copyState(su).file, 'C:/roms/emerald.gba');
  const rows = otherFileRows(su);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].k, 'Your prod.keys');
  assert.equal(rows[0].v, true);
});

test('a copy with no formats of its own asks for the console\'s', () => {
  const cs = copyState({ needs: 'x', copy: 'C:/games/game.iso', inputs_ready: true });
  assert.equal(cs.file, 'C:/games/game.iso');
  assert.deepEqual(cs.exts, ['gb', 'gbc', 'zip']);
});

test('the update is a row with the game\'s other files, asked for until it\'s picked', () => {
  const update = { id: 'update', label: 'Your 1.02 update', path: null, active: true, optional: false, shared: '', runtime: false };
  const dlc = { id: 'dlc', label: 'DLC', path: null, active: true, optional: true, shared: '', runtime: false };
  const rows = otherFileRows({ needs: 'x', inputs: [update, dlc] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].k, 'Your 1.02 update');
  assert.equal(rows[0].v, null);
  // Still a thing to do, but picked in Easy Setup (the main button), not from the card.
  assert.equal(rows[0].todo, true);
  assert.equal(rows[0].fix, '');
});

// The card only says where each file stands: setting the game up is the main button's and the
// Manage tab's, never a second button here (it confused players and could start a setup mid-build).
test('Before you play has no button that sets the game up or picks its copy', () => {
  const card = ['readyRows', 'otherFileRows', 'cutRow', 'readyCard'].map((n) => fn(app, n)).join('\n');
  assert.doesNotMatch(card, /data-act="setup"/);
  assert.doesNotMatch(card, /found-fix/);
});

// Before you play as the game page renders it (Big Picture shows the same rows): the real readyRows,
// readyCard, copyState and okMark, with the game's setup state and the PC stubbed.
function card({ owned, su, library = {} }) {
  const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
  const c = vm.createContext({
    S: { os: 'windows', easy: new Set(['sky']), library, owned, setup: { sky: su }, pc: {} },
    t: (s) => s, tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]), esc: String, baseName: (p) => p.split('/').pop(),
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    status: () => 'get', buildWaits: () => false, setupStatus: () => null, copyNotNeeded: () => false,
    copyFormats: () => ({ exts: ['iso'] }), fmtTags: (e) => e.join(' '), copyLine: () => '<button type="button" data-act="copies">Game detected · 1 file found</button>',
    missLine: () => '', otherFileRows: () => [], systemRows: () => [], copyGoneText: () => '',
  });
  const okMark = app.match(/^const okMark = [^]*?\);$/m)[0];
  vm.runInContext(line('feedsCopy') + '\n' + okMark + '\n' + line('checkRow') + '\n' + ['copyState', 'readyRows', 'readyCard'].map((n) => fn(app, n)).join('\n') + '\nthis.readyRows = readyRows; this.readyCard = readyCard;', c);
  const a = { id: 'sky', name: 'Sky' };
  return { rows: Array.from(c.readyRows(a)), html: c.readyCard(a) };
}
const notSetUp = { needs: 'x', copy: null, copy_extensions: ['iso'], inputs_ready: false, inputs: [] };
const found = { sky: { path: 'C:/games/sky.iso' } };

test('a copy found on this PC, the game not set up yet, is a tick and not a thing to do', () => {
  const { rows, html } = card({ owned: found, su: notSetUp });
  const copy = rows.find((r) => r.k === 'Your copy of the game');
  assert.equal(copy.v, true);
  assert.ok(!copy.todo);
  assert.doesNotMatch(html, /things? to do/);
  assert.match(html, /Everything it needs is here/);
  assert.match(html, /mark ok/);
  assert.doesNotMatch(html, /mark (maybe|no)/);
  // The row still opens the list of copies found.
  assert.match(html, /data-act="copies"/);
  // Not installed yet: still Before you play, with nothing on it to do.
  assert.match(html, /<h3>Before you play<\/h3>/);
});

test('a copy found on this PC is a tick on a game that\'s set up too', () => {
  const { html } = card({ owned: found, su: { ...notSetUp, copy: 'C:/games/sky.iso', inputs_ready: true }, library: { sky: {} } });
  assert.doesNotMatch(html, /things? to do/);
  assert.match(html, /mark ok/);
  assert.match(html, /<h3>Ready to play<\/h3>/);
});

test('no copy found is still a thing to do on Before you play', () => {
  const { rows, html } = card({ owned: {}, su: notSetUp });
  const copy = rows.find((r) => r.k === 'Your copy of the game');
  assert.equal(copy.v, null);
  assert.equal(copy.todo, true);
  assert.match(html, /1 thing to do/);
});
