// A game brought into the Library takes its Skip Easy Setup tick off the list in Settings. What the
// page saves right after must not put the tick back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), adopt = read('adopt.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (src, re) => src.match(re)[0];

const HOPPER = { id: 'hopper', name: 'Hopper', path: '/games/Hopper', on: true, sure: true, hidden: true };

// The page with a tick on Hopper and on Skyracer, and a core that adds games and keeps settings.
function page() {
  const core = { settings: { ui: { easy_skip: ['hopper', 'skyracer'] } } };
  const answer = {
    adopt_add: ({ items }) => {
      const added = items.map((x) => x.id);
      core.settings.ui.easy_skip = core.settings.ui.easy_skip.filter((id) => !added.includes(id));
      return added.map((id) => ({ id }));
    },
    save_settings: ({ settings }) => { core.settings = structuredClone(settings); },
    usage_event: () => null,
  };
  const quiet = () => {};
  const c = vm.createContext({
    S: { settings: structuredClone(core.settings), library: {} },
    MIG: { busy: '', list: [HOPPER], off: new Set(), note: '' }, ADOPT: { list: [HOPPER], move: false },
    invoke: async (cmd, args) => answer[cmd](args),
    settingsSaving: Promise.resolve(),
    renewSupport: async () => {}, checkUpdates: async () => {}, hiddenSet: () => new Set(), adoptRowKey: (f) => f.path,
    applyEasySkip: quiet, setClock: quiet, render: quiet, toast: quiet, adoptDraw: quiet, migRedraw: quiet, migDone: quiet,
    migGroups: () => ({ ready: [HOPPER] }), tn: (n, one) => one,
    fail: (e) => { throw e; },
  });
  // refreshState, as far as settings go: the page takes over what the core has.
  c.refreshState = async () => { c.S.settings = structuredClone(core.settings); };
  vm.runInContext([line(app, /^const saveUi = .*$/m), fn(app, 'saveSettings'),
    ...['adoptAdd', 'migHide', 'migAdopt', 'migAddReady'].map((name) => fn(adopt, name))].join('\n'), c);
  return { c, core };
}

test('Locate Installed leaves the tick on the game, not on the list', async () => {
  const { c, core } = page();
  await c.adoptAdd(() => {});
  assert.equal(core.settings.ui.adopt_asked, true);
  assert.deepEqual(core.settings.ui.easy_skip, ['skyracer']);
});

test('a game picked in Need a Look and hidden here leaves the tick on the game', async () => {
  const { c, core } = page();
  await c.migAdopt({ ...HOPPER }, 'hopper');
  assert.deepEqual(core.settings.ui.hidden, ['hopper']);
  assert.deepEqual(core.settings.ui.easy_skip, ['skyracer']);
});

test('games added with Add Them and hidden here leave their ticks on the games', async () => {
  const { c, core } = page();
  await c.migAddReady();
  assert.deepEqual(core.settings.ui.hidden, ['hopper']);
  assert.deepEqual(core.settings.ui.easy_skip, ['skyracer']);
});
