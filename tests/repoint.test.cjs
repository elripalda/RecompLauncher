const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const same = (x) => x;

// The Alternate Source row of the Manage tab, with or without an association saved for the game.
const row = (rp) => {
  const asked = [];
  const run = new Function('S', 't', 'esc', 'tf', 'loadRepoint', `${fn(app, 'altSourceRow')}; return altSourceRow;`);
  const html = run({ repoint: rp === undefined ? {} : { g: rp } }, same, same, (k, o) => `${k} ${o.repo}`, (id) => asked.push(id))('g');
  return { html, asked };
};

test('a game without an association offers to point it somewhere else, and asks once', () => {
  const { html, asked } = row();
  assert.equal(asked.length, 1);
  assert.match(html, /Alternate Source/);
  assert.match(html, /Point It Somewhere Else…/);
  assert.match(html, /data-act="repoint"/);
});

test('a pointed game names the copy its releases come from, and can go back', () => {
  const { html, asked } = row({ to: 'forgejo:git.example.dev/dev/game', original: 'dev/game' });
  assert.equal(asked.length, 0, 'asked before: no second ask');
  assert.match(html, /forgejo:git\.example\.dev\/dev\/game/);
  assert.match(html, /data-act="repoint"/);
  assert.match(html, /data-act="repoint-clear"/);
});

test('the row sits in the Updates card of every game but an untracked one', () => {
  const updates = fn(app, 'manageUpdateRows');
  assert.match(updates, /if \(inst\.local\) return \[project\];/);
  assert.match(updates, /altSourceRow\(id\)/);
});

test('setting and clearing go through the core, and drop every cached answer of the old project', () => {
  assert.match(fn(app, 'repointModal'), /invoke\('repoint_set'/);
  assert.match(fn(app, 'repointClear'), /invoke\('repoint_clear'/);
  const done = fn(app, 'repointDone');
  for (const cache of ['S.setup', 'S.mods', 'S.modList', 'S.info', 'S.builds', 'S.reports', 'S.repoint', 'S.updates']) {
    assert.ok(done.includes(cache), cache);
  }
  assert.match(done, /updateCheckRevision\+\+/);
});

test('the answer read once per game; a failure asks again on the next render', () => {
  const load = fn(app, 'loadRepoint');
  assert.match(load, /invoke\('repoint_get'/);
  assert.match(load, /delete S\.repoint\[id\]/);
});
