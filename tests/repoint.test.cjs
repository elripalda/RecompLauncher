const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (src, name) => src.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const settle = () => new Promise((r) => setTimeout(r, 0));

// A page's worth of stubs in one vm context: the state the app keeps in S, what it asks of the
// core, and what it draws. The functions under test are app.js's own, executed as written - the
// reload goes through the real loadCatalog too: invoke answers like the core does (with the
// association applied), and render records what the catalog holds at the moment it is called.
function page(rp) {
  const log = { toasts: [], asked: [] };
  const c = vm.createContext({
    S: { repoint: rp === undefined ? {} : { g: rp }, running: new Set(), jobs: {}, view: 'game', arg: 'g',
         updates: { g: 1 }, setup: { g: 1 }, mods: { g: 1 }, modList: { g: 1 }, info: { g: 1 }, builds: { g: 1 }, reports: { g: 1 },
         easy: new Set(), library: { g: { repo: 'old/game', tag: 'v1' } }, settings: { ui: {} }, owned: {}, site: 'https://recomplauncher.com', thumbs: '' },
    t: (x) => x, tf: (x, v) => x.replace(/\{(\w+)\}/g, (_, k) => v[k]), esc: String,
    isLab: () => false, isSF: () => false, fmtB: String, heldIds: () => new Set(),
    autoUpdateAll: () => false, autoUpdates: () => false, twoBuilds: () => null,
    catalogArt: () => '', devicePixelRatio: 1, setTimeout,
    refreshState: () => { log.state = (log.state || 0) + 1; return Promise.resolve(); },
    render: () => { log.renderAt = (c.S.cat || {}).apps ? c.S.cat.apps.find((a) => a.id === 'g').repo : '(none)'; log.rendered = (log.rendered || 0) + 1; },
    renderSide: () => { log.side = (log.side || 0) + 1; },
    refreshGame: () => { log.game = (log.game || 0) + 1; },
    toast: (m) => log.toasts.push(m), fail: () => {},
    modal: (html, onClick) => { log.modal = { html, onClick }; return { dataset: {} }; },
    window: {},
    ENDED: { g: 1 },
    $: () => ({ value: c.link, focus: () => {}, addEventListener: () => {} }),
    invoke: (cmd, args) => {
      log.asked.push({ cmd, args });
      if (cmd === 'get_catalog') return Promise.resolve({ data: { apps: [{ id: 'g', repo: 'forgejo:git.example.dev/dev/game', systems: ['windows'] }], origins: [] }, offline: false });
      if (cmd === 'build_check' || cmd === 'prefetch_images') return Promise.resolve({});
      return c.answer(cmd, args);
    },
    updateCheckRevision: 5,
  });
  c.link = 'https://forgejo.example/dev/game';
  c.answer = () => Promise.resolve(null);
  const code = [line(app, 'anotherList'), line(app, 'uniq'), line(app, 'webUrl'), line(app, 'thumbOf'), line(app, 'tileThumb'),
    fn(app, 'forgetNoMods'), fn(app, 'ownedHere'), fn(app, 'loadCatalog'),
    fn(app, 'altSourceRow'), fn(app, 'loadRepoint'), fn(app, 'repointModal'), fn(app, 'repointClear'), fn(app, 'repointDone'), fn(app, 'manageUpdateRows')];
  vm.runInContext(code.join('\n'), c);
  return { c, log };
}
const cmds = (log) => log.asked.map((a) => a.cmd);
const yes = () => ({ dataset: { x: 'yes' }, disabled: false, textContent: 'Point It There' });

test('the row sits in the Updates card, and asks the core once for the association', async () => {
  const { c, log } = page();
  const html = c.manageUpdateRows('g', c.S.library.g).join('');
  assert.match(html, /Alternate Source/);
  assert.match(html, /data-act="repoint"/);
  assert.deepEqual(cmds(log), ['repoint_get']);
  await settle();
  assert.match(c.manageUpdateRows('g', c.S.library.g).join(''), /Point It Somewhere Else…/);
  assert.deepEqual(cmds(log), ['repoint_get'], 'the game was asked about only once');
});

test('a pointed game names the copy its releases come from, and can go back', () => {
  const { c, log } = page({ to: 'forgejo:git.example.dev/dev/game', original: 'old/game' });
  const html = c.altSourceRow('g');
  assert.match(html, /forgejo:git\.example\.dev\/dev\/game/);
  assert.match(html, /data-act="repoint"/);
  assert.match(html, /data-act="repoint-clear"/);
  assert.deepEqual(cmds(log), [], 'asked before: no second ask');
});

test('setting points the game at the link the player pasted', async () => {
  const { c, log } = page();
  c.repointModal('g');
  await log.modal.onClick(yes(), () => {});
  await settle();
  // The asked entries come from the vm's realm: compare by JSON, not by object identity.
  const set = JSON.parse(JSON.stringify(log.asked)).filter((a) => a.cmd === 'repoint_set');
  assert.deepEqual(set, [{ cmd: 'repoint_set', args: { id: 'g', link: 'https://forgejo.example/dev/game' } }]);
});

test('an empty link sends nothing to the core', async () => {
  const { c, log } = page();
  c.link = '';
  c.repointModal('g');
  await log.modal.onClick(yes(), () => {});
  assert.deepEqual(cmds(log), []);
});

test('after a change every cached answer of the old project is gone, and the catalog comes fresh', async () => {
  const { c, log } = page();
  await c.repointDone('g');
  assert.equal(c.updateCheckRevision, 6);
  for (const cache of ['updates', 'setup', 'mods', 'modList', 'info', 'builds', 'reports', 'repoint']) {
    assert.ok(!('g' in c.S[cache]), cache);
  }
  assert.ok(!('g' in c.ENDED), "the old source's ended marker is gone");
  assert.ok(cmds(log).includes('get_catalog'), 'the reload goes through the real loadCatalog into the core');
  assert.equal(log.renderAt, 'forgejo:git.example.dev/dev/game', 'at render time the catalog already names the new source');
  assert.equal(log.state, 1);
  assert.equal(log.rendered, 1);
  assert.deepEqual(log.toasts, ['Your game files were not changed.']);
});

test('clearing asks the core for nothing but the clear', async () => {
  const { c, log } = page({ to: 'forgejo:git.example.dev/dev/game', original: 'old/game' });
  await c.repointClear('g');
  await settle();
  assert.deepEqual(cmds(log).filter((x) => x.startsWith('repoint_')), ['repoint_clear']);
});

test('a failed ask forgets the game again, so the next row asks once more', async () => {
  const { c, log } = page();
  c.answer = () => Promise.reject(new Error('no'));
  await c.loadRepoint('g');
  assert.ok(!('g' in c.S.repoint));
  await c.loadRepoint('g');
  assert.deepEqual(cmds(log), ['repoint_get', 'repoint_get']);
});
