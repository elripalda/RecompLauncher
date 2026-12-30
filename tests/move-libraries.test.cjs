// The Move window offers every library but the one the game is in, however that one is written.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8').replace(/\r/g, '');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// The libraries the Move window offers for a game at `from`.
async function offered(os, from, libs) {
  const S = { os, library: { hopper: { name: 'Hopper', path: from } }, libs: libs.map((p) => ({ path: p })) };
  let shown = [];
  const libChoices = (list) => { shown = list.map((l) => l.path); return ''; };
  const modal = (html) => { if (typeof html === 'function') html(); return { querySelector: () => null, querySelectorAll: () => [], addEventListener() {} }; };
  const moveModal = new Function('S', 'loadLibs', 'libChoices', 'modal', 'esc', 't', 'tf', `${fn('pathKey')} ${fn('moveModal')}; return moveModal;`)(S, async () => {}, libChoices, modal, String, String, String);
  await moveModal('hopper').catch(() => {});
  return shown;
}

test('Windows: its own library in other letter case is not offered', async () => {
  assert.deepEqual(await offered('windows', 'D:\\Recomps\\hopper', ['D:\\recomps', 'E:\\Games']), ['E:\\Games']);
});

test('Linux: a backslash in a folder\'s name does not make it another library', async () => {
  assert.deepEqual(await offered('linux', '/games/a\\b/hopper', ['/games/a\\b', '/games/a/b']), ['/games/a/b']);
});

test('Linux: a library in other letter case is another folder', async () => {
  assert.deepEqual(await offered('linux', '/games/Recomps/hopper', ['/games/Recomps', '/games/recomps']), ['/games/recomps']);
});
