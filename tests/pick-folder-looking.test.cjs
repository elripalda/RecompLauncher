'use strict';
// #1837: Pick a Folder in "Recomps you already have" and in Settings, Bring Your Games. A folder with
// many games takes a while to read, and both have to say so instead of that there are none.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const adopt = fs.readFileSync(path.join(__dirname, '../ui/adopt.js'), 'utf8');

const LOOKING = /Looking through your folders…/;
const GAME = { id: 'game', name: 'Game', path: '/games/game', from: 'folder', tag: 'v1', sure: true, have: false };

// The real adopt.js. The folder is picked at once, and it's read once the test calls `read`.
function setup() {
  const box = { innerHTML: '', classList: { add() {} } };
  const el = { isConnected: true, addEventListener() {} };
  let read;
  const c = {
    window: {}, el, box, page: '', setTimeout() {},
    S: { library: {}, settings: { ui: {} }, view: 'settings', setTab: 'bring' },
    t: (s) => s, tf: (s) => s, tn: (n, one, many) => (n === 1 ? one : many), N_: (s) => s, esc: String,
    byId: () => null, all: () => [], isSaved: () => false, fail: (e) => { throw e; },
    $: (sel) => (sel === '.modal' ? box : null),
    pickFile: async () => '/games',
    invoke: (cmd) => (/_pick$/.test(cmd) ? new Promise((done) => { read = done; }) : Promise.resolve([])),
    modal: (html, act) => { c.act = act; return el; },
    setSection: () => { c.page = c.migratePage((title, body) => body); },
  };
  vm.createContext(c);
  vm.runInContext(adopt, c);
  return { c, box, read: (found) => read(found) };
}
const soon = () => new Promise((done) => setImmediate(done));
const button = (html, mark) => html.match(new RegExp(`<button[^>]*${mark}[^>]*>`))[0];

test('"Recomps you already have" says it is looking while it reads the picked folder', async () => {
  const { c, box, read } = setup();
  await c.adoptOpen([]);
  const picked = c.act({ dataset: { x: 'pick' } }, () => {});
  await soon();
  assert.match(box.innerHTML, LOOKING);
  assert.match(button(box.innerHTML, 'data-x="pick"'), / disabled/);
  read([GAME]);
  await picked;
  assert.doesNotMatch(box.innerHTML, LOOKING);
  assert.match(box.innerHTML, /<b>Game<\/b>/);
  assert.doesNotMatch(button(box.innerHTML, 'data-x="pick"'), / disabled/);
});

test('Bring Your Games says it is looking while it reads the picked folder', async () => {
  const { c, read } = setup();
  const picked = c.window.migrateAct('mig-pick', {});
  await soon();
  assert.match(c.page, LOOKING);
  assert.match(button(c.page, 'data-act="mig-pick"'), / disabled/);
  read([GAME]);
  await picked;
  assert.doesNotMatch(c.page, LOOKING);
  assert.match(c.page, /<b>Game<\/b>/);
  assert.doesNotMatch(button(c.page, 'data-act="mig-pick"'), / disabled/);
});

test('a folder that cannot be read leaves Pick a Folder on', async () => {
  const { c } = setup();
  c.fail = () => {};
  c.invoke = async () => { throw new Error('no'); };
  await c.window.migrateAct('mig-pick', {});
  assert.doesNotMatch(button(c.page, 'data-act="mig-pick"'), / disabled/);
  await c.adoptOpen([]);
  await c.act({ dataset: { x: 'pick' } }, () => {});
  assert.doesNotMatch(button(c.box.innerHTML, 'data-x="pick"'), / disabled/);
});
