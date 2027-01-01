// A game's settings wait for Save (settings-draft.js). The window's own code runs here over a
// stand-in for the core, which holds one game's settings and answers as the core does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), draft = read('settings-draft.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const settle = () => new Promise((done) => setTimeout(done, 5));
// What the page's code made, as plain objects of this file's own.
const plain = (x) => JSON.parse(JSON.stringify(x));

const fps = (choice) => ({ kind: 'choice', setting: 'fps', choice });
const volume = (value) => ({ kind: 'slider', setting: 'volume', value });
const jump = (...keys) => ({ kind: 'keys', setting: 'keys', action: 'jump', keys });

// The core's side of one game: `saved` is its settings file.
function gameFile() {
  const saved = { fps: 0, volume: 50, jump: ['Space'], look: '', amount: 50 };
  const slot = (c) => (c.kind === 'choice' ? 'fps' : c.kind === 'slider' ? 'volume' : c.kind === 'keys' ? 'jump' : c.kind);
  const value = (c) => c.choice ?? c.value ?? c.keys ?? c.look ?? c.amount;
  const put = (file, changes) => changes.reduce((f, c) => ({ ...f, [slot(c)]: value(c) }), file);
  const game = { saved, choices: ['30', '60', '120'] };
  game.rows = (file) => [
    { id: 'fps', label: 'Frame Rate', choices: game.choices, current: file.fps },
    { id: 'volume', label: 'Volume', choices: [], slider: { min: 0, max: 100, step: 5, value: String(file.volume) } },
    { id: 'keys', label: 'Keyboard', choices: [], bindings: { max: 2, actions: [{ key: 'jump', label: 'Jump', keys: file.jump }] } },
  ];
  game.tried = (changes) => {
    const file = put(game.saved, changes);
    const differs = (c) => JSON.stringify(value(c)) !== JSON.stringify(game.saved[slot(c)]);
    return { settings: game.rows(file), changes: changes.filter(differs) };
  };
  game.save = (changes) => { game.saved = put(game.saved, changes); };
  return game;
}

// `held`: answers of game_settings_try and set_game_settings wait until the test lets them go.
function launcher({ inTV = false } = {}) {
  const l = { game: gameFile(), sent: [], said: [], refuse: null, held: null };
  const answers = {
    game_setup: () => ({ settings: l.game.rows(l.game.saved) }),
    game_settings_try: ({ changes }) => l.game.tried(changes),
    set_game_settings: ({ changes }) => { l.game.save(changes); return null; },
    settings_unsaved: () => null,
    play: () => null,
  };
  const c = vm.createContext({
    S: { view: 'game', arg: 'hopper', library: { hopper: { look: '', look_amount: 50 }, tundra: {} }, setup: {}, looks: {}, running: new Set() },
    window: {}, document: { body: { classList: { contains: () => inTV, toggle() {} } } },
    parentId: (id) => id.split('--')[0], uniq: (list) => [...new Set(list)], inTV: () => inTV,
    esc: String, t: String, tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    $: () => null, $$: () => [], refreshGame() {}, forgetLooks: (id) => delete c.S.looks[id], sliderOf: () => null,
    pageError: (what, e) => l.said.push(String(e)), fail: (e) => l.said.push(e.message), toast: (msg) => l.said.push(msg),
    invoke: async (cmd, args = {}) => {
      l.sent.push([cmd, args]);
      if (l.refuse && l.refuse.cmd === cmd) throw new Error(l.refuse.why);
      const answer = answers[cmd](plain(args));
      if (l.held && cmd !== 'settings_unsaved') await new Promise((go) => l.held.push(go));
      return answer;
    },
  });
  const reads = app.match(/^const SETUP_READS = .*$/m)[0];
  vm.runInContext([reads, ...['loadSetup', 'rereadSetup', 'forgetSetup', 'readSetup'].map(fn), draft].join('\n'), c);
  l.c = c;
  l.count = (id = 'hopper') => c.changesOf(id).length;
  l.commands = () => l.sent.map(([cmd]) => cmd).filter((cmd) => cmd !== 'settings_unsaved');
  l.saves = () => l.sent.filter(([cmd]) => cmd === 'set_game_settings').map(([, args]) => plain(args.changes));
  l.row = (id) => plain(c.S.setup.hopper.settings.find((o) => o.id === id));
  l.open = async () => { await c.loadSetup('hopper'); l.sent.length = 0; return l; };
  return l;
}

test('changed settings wait: nothing is written before Save', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  await l.c.changeSetting('hopper', volume(80));
  assert.deepEqual(l.saves(), []);
  assert.equal(l.c.changesText('hopper'), '2 changes');
});

test('the rows show the changes', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  assert.equal(l.row('fps').current, 2);
});

test('only a changed row has a dot', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', jump('J'));
  assert.notEqual(l.c.changeDot('hopper', 'keys|jump'), '');
  assert.equal(l.c.changeDot('hopper', 'fps'), '');
});

test('a row put back to its old value no longer counts', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  await l.c.changeSetting('hopper', volume(80));
  await l.c.changeSetting('hopper', fps(0));
  assert.equal(l.c.changesText('hopper'), '1 change');
});

test('Save writes every changed row in one go, and only those', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(1));
  await l.c.changeSetting('hopper', fps(2));
  await l.c.changeSetting('hopper', jump('J'));
  assert.equal(await l.c.saveGameSettings('hopper'), true);
  assert.deepEqual(l.saves(), [[fps(2), jump('J')]]);
  assert.equal(l.count(), 0);
});

test('Discard puts the rows back and writes nothing', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  await l.c.discardGameSettings('hopper');
  assert.equal(l.row('fps').current, 0);
  assert.equal(l.count(), 0);
  assert.deepEqual(l.saves(), []);
});

test('a save that fails keeps the changes and says why', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.refuse = { cmd: 'set_game_settings', why: 'Close the game first.' };
  assert.equal(await l.c.saveGameSettings('hopper'), false);
  assert.equal(l.count(), 1);
  assert.deepEqual(l.said, ['Close the game first.']);
});

test('a change the game can\'t take goes back, and the others stay', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.refuse = { cmd: 'game_settings_try', why: 'No such key.' };
  const refused = l.c.changeSetting('hopper', jump('?'));
  l.refuse = null;
  await refused;
  assert.deepEqual(plain(l.c.changesOf('hopper')), [fps(2)]);
  assert.deepEqual(l.row('keys').bindings.actions[0].keys, ['Space']);
  assert.deepEqual(l.said, ['No such key.']);
});

test('an older answer doesn\'t undo a newer press', async () => {
  const l = await launcher().open();
  l.held = [];
  const first = l.c.changeSetting('hopper', volume(55)), second = l.c.changeSetting('hopper', volume(60));
  l.held[1]();
  await second;
  l.held[0]();
  await first;
  assert.equal(l.row('volume').slider.value, '60');
});

test('a row changed while Save writes the others still waits', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.held = [];
  const saving = l.c.saveGameSettings('hopper');
  await settle();
  const later = l.c.changeSetting('hopper', volume(80));
  while (l.held.length) { l.held.shift()(); await settle(); }
  await Promise.all([saving, later]);
  assert.deepEqual(plain(l.c.changesOf('hopper')), [volume(80)]);
});

test('an answer from before Save doesn\'t take away a change made after it', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.held = [];
  const putBack = l.c.changeSetting('hopper', fps(0)), late = l.held.shift();
  l.held = null;
  await l.c.saveGameSettings('hopper');
  await l.c.changeSetting('hopper', fps(1));
  late();
  await putBack;
  assert.deepEqual(plain(l.c.changesOf('hopper')), [fps(1)]);
});

test('an older read of the settings doesn\'t take away a choice only the newer one has', async () => {
  const l = await launcher().open();
  l.held = [];
  const older = l.c.rereadSetup('hopper'), late = l.held.shift();
  l.held = null;
  l.game.choices = ['30', '60', '120', '240'];
  await l.c.rereadSetup('hopper');
  await l.c.changeSetting('hopper', fps(3));
  late();
  await older;
  assert.deepEqual(plain(l.c.changesOf('hopper')), [fps(3)]);
});

test('a read overtaken while the core looks at the changes leaves them to the newer one', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.game.choices = ['30', '60', '90', '120'];
  l.held = [];
  const older = l.c.rereadSetup('hopper');
  l.held.shift()();
  await settle();
  const late = l.held.shift();
  l.held = null;
  l.game.choices = ['30', '45', '60', '90', '120'];
  await l.c.rereadSetup('hopper');
  late();
  await older;
  assert.deepEqual(plain(l.c.changesOf('hopper')), [fps(4)]);
  assert.deepEqual(l.said, []);
});

test('the game\'s settings read again keep the changes on top', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  // The game's own menu changed the volume while it ran.
  l.game.saved.volume = 30;
  await l.c.rereadSetup('hopper');
  assert.equal(l.row('fps').current, 2);
  assert.equal(l.row('volume').slider.value, '30');
  assert.equal(l.count(), 1);
});

test('an update that moves the picked choice keeps it picked', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.game.choices = ['30', '60', '90', '120'];
  await l.c.rereadSetup('hopper');
  assert.deepEqual(plain(l.c.changesOf('hopper')), [fps(3)]);
});

test('an update that takes the picked choice away drops the change and says so', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.game.choices = ['30', '60'];
  await l.c.rereadSetup('hopper');
  assert.equal(l.count(), 0);
  assert.match(l.said[0], /picked for Frame Rate/);
});

test('Match My Screen stays picked under another screen\'s name', () => {
  const { c } = launcher();
  const row = (size) => [{ id: 'fps', screen: size, choices: ['720', '1080', `Match my screen · ${size}`] }];
  const kept = c.changeNow(fps(2), row('1920×1080'), row('3440×1440'));
  assert.deepEqual(plain(kept), fps(2));
});

test('the changes of two games are kept apart', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  await l.c.changeSetting('tundra', volume(80));
  await l.c.discardGameSettings('hopper');
  assert.equal(l.count('hopper'), 0);
  assert.equal(l.count('tundra'), 1);
});

test('the games of one recomp share their changes', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper--one', fps(2));
  assert.equal(l.count('hopper--two'), 1);
});

test('the core hears which games have unsaved settings, and when none do', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  await l.c.changeSetting('hopper', volume(80));
  await l.c.saveGameSettings('hopper');
  const told = l.sent.filter(([cmd]) => cmd === 'settings_unsaved').map(([, args]) => plain(args.ids));
  assert.deepEqual(told, [['hopper'], []]);
});

test('the core hears of a change before it has looked at it', async () => {
  const l = await launcher().open();
  l.held = [];
  l.c.changeSetting('hopper', fps(2));
  assert.deepEqual(plain(l.sent[0]), ['settings_unsaved', { ids: ['hopper'] }]);
});

test('the core hears that a refused change is gone', async () => {
  const l = await launcher().open();
  l.refuse = { cmd: 'game_settings_try', why: 'No such key.' };
  await l.c.changeSetting('hopper', jump('?'));
  const told = l.sent.filter(([cmd]) => cmd === 'settings_unsaved').map(([, args]) => plain(args.ids));
  assert.deepEqual(told, [['hopper'], []]);
});

// Changes the volume while the first save is on its way, and lets the core answer until `work` is done.
async function changedMeanwhile(l, work) {
  l.held = [];
  const done = work();
  await settle();
  const later = l.c.changeSetting('hopper', volume(80));
  while (l.held.length) { l.held.shift()(); await settle(); }
  await later;
  return done;
}

test('closing saves a row changed while the others are saved too', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  assert.equal(await changedMeanwhile(l, () => l.c.saveAllGameSettings()), true);
  assert.equal(l.game.saved.volume, 80);
  assert.equal(l.count(), 0);
});

test('before closing, every game\'s changes are saved', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  await l.c.changeSetting('tundra', volume(80));
  assert.equal(await l.c.saveAllGameSettings(), true);
  assert.equal(l.saves().length, 2);
});

test('an uninstalled game takes its changes with it', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  delete l.c.S.library.hopper;
  l.c.dropUninstalled();
  assert.equal(l.count(), 0);
});

test('a picked shader shows at once and is in the Library after Save', async () => {
  const l = await launcher().open();
  l.c.S.looks.hopper = { ok: true, look: '', amount: 50 };
  const asked = l.c.changeSetting('hopper', { kind: 'look', look: 'crt' });
  assert.equal(l.c.S.looks.hopper.look, 'crt');
  await asked;
  assert.equal(l.c.S.library.hopper.look, '');
  await l.c.saveGameSettings('hopper');
  assert.equal(l.c.S.library.hopper.look, 'crt');
});

test('Discard puts the shader back', async () => {
  const l = await launcher().open();
  l.c.S.looks.hopper = { ok: true, look: '', amount: 50 };
  await l.c.changeSetting('hopper', { kind: 'look', look: 'crt' });
  await l.c.discardGameSettings('hopper');
  assert.equal(l.c.S.looks.hopper.look, '');
});

// Play, from the press to the core's own play.
async function press(l) {
  Object.assign(l.c, { subOf: () => null, blocked: () => false, whileStarting: (id, run) => run(), modal() {} });
  vm.runInContext(fn('playGame2'), l.c);
  await l.c.playGame2('hopper');
}

test('Play saves the changes first, then starts the game', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.sent.length = 0;
  await press(l);
  assert.deepEqual(l.commands().filter((cmd) => /^(set_game_settings|play)$/.test(cmd)), ['set_game_settings', 'play']);
});

test('Play saves a row changed while the others are saved too', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  await changedMeanwhile(l, () => press(l));
  assert.equal(l.game.saved.volume, 80);
  assert.equal(l.commands().filter((cmd) => /^(set_game_settings|play)$/.test(cmd)).pop(), 'play');
});

test('Play with a save that fails starts nothing and says why', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('hopper', fps(2));
  l.refuse = { cmd: 'set_game_settings', why: 'The disk is full.' };
  await press(l);
  assert.ok(!l.commands().includes('play'));
  assert.deepEqual(l.said, ['The disk is full.']);
  assert.equal(l.count(), 1);
});

test('Play leaves another game\'s changes where they are', async () => {
  const l = await launcher().open();
  await l.c.changeSetting('tundra', volume(80));
  await press(l);
  assert.deepEqual(l.saves(), []);
  assert.equal(l.count('tundra'), 1);
});

// Big Picture's bar with the hints, on one of its pages.
function footer(l, view, over) {
  const parts = ['hints', 'settingsBar'].map((name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0]);
  Object.assign(l.c, { TV: { view, arg: 'hopper' }, GAMEVIEWS: ['game', 'shots', 'mods', 'gsettings', 'gsaves'], glyph: () => '' });
  vm.runInContext(parts.join('\n'), l.c);
  return l.c.hints([['B', 'Back']], over);
}

test('Big Picture has Discard and Save on each page of the game', async () => {
  const l = await launcher({ inTV: true }).open();
  await l.c.changeSetting('hopper', fps(2));
  assert.match(footer(l, 'mods'), /1 change.*set-discard.*set-save/s);
  assert.match(footer(l, 'gsettings'), /1 change.*set-discard.*set-save/s);
});

test('Big Picture has no Save bar on other pages', async () => {
  const l = await launcher({ inTV: true }).open();
  await l.c.changeSetting('hopper', fps(2));
  assert.doesNotMatch(footer(l, 'library'), /set-save/);
});

test('Big Picture\'s file browser over a game\'s page has no Save bar', async () => {
  const l = await launcher({ inTV: true }).open();
  await l.c.changeSetting('hopper', fps(2));
  assert.doesNotMatch(footer(l, 'gsettings', true), /set-save/);
});
