// A game whose developer lists things to do first (setup_required, setup_steps), with a setup file
// for its Windows build alone: where the launcher sets it up, the badge and the steps go. Where it
// doesn't (Linux here, or the player's own setup), they stay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const line = (src, name) => {
  const found = src.split(/\r?\n/).find((l) => l.trim().startsWith(`const ${name} = `));
  assert.ok(found, name);
  return found;
};
const applyEasySkip = app.match(/^function applyEasySkip\([^]*?^}/m)[0];

const GAME = { id: 'g', name: 'G', setup_required: true, setup_steps: ['Install the tools.'] };

// What the window says about GAME, installed, when the core does its Easy Setup (`easy`) or not.
function shown({ os, easy, mode }) {
  const S = { os, settings: { ui: {} }, library: { g: { id: 'g', mode } }, easyAll: new Set(easy ? ['g'] : []), easy: new Set() };
  const c = vm.createContext({ S, parentId: (id) => id, esc: (s) => s, t: (s) => s, svg: () => '' });
  const consts = ['feedsCopy', 'needsSetup', 'devSteps', 'turnkey', 'playsAlready', 'setupDone'].map((name) => line(app, name));
  vm.runInContext(`${consts.join('\n')}\n${line(tv, 'sreqBadge')}\n${applyEasySkip}\napplyEasySkip();`, c);
  c.GAME = GAME;
  return vm.runInContext('({ needsSetup: needsSetup(GAME), steps: devSteps(GAME).length, turnkey: turnkey(GAME), tvBadge: sreqBadge(GAME) !== "" })', c);
}
const SET_UP_HERE = { needsSetup: false, steps: 0, turnkey: true, tvBadge: false };
const BY_HAND = { needsSetup: true, steps: 1, turnkey: false, tvBadge: true };

test('on Windows, where the launcher sets it up, the badge and the steps go', () => {
  assert.deepEqual({ ...shown({ os: 'windows', easy: true }) }, SET_UP_HERE);
});

test('on Linux, where the setup file says nothing, the badge and the steps stay', () => {
  assert.deepEqual({ ...shown({ os: 'linux', easy: false }) }, BY_HAND);
});

test('a game the player sets up their own way keeps the badge and the steps', () => {
  assert.deepEqual({ ...shown({ os: 'windows', easy: true, mode: 'own' }) }, BY_HAND);
});

test('on Android, where the launcher sets nothing up, they stay', () => {
  assert.deepEqual({ ...shown({ os: 'android', easy: true }) }, BY_HAND);
});
