const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

// A game whose launch options start it through a wrapper (gamescope, gamemoderun, mangohud) and
// the wrapper stopped before the game ran: the core names the wrapper in the "stopped" event
// (GameSeen in game_tree.rs), and the window says that instead of the game's Troubleshoot box.
const app = readFileSync(join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const stopped = app.match(/^const WRAPPER_STOPPED = .*$/m)[0];
const afterStop = app.match(/^function afterStop\(p\) \{[^]*?^\}/m)[0];

// What the window does for a "stopped" event: the windows it opens, by kind.
function shown(p) {
  const opened = [];
  const page = {
    t: String, N_: String,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    failedWindow: (title, text) => opened.push(['failed', title, text]),
    crashModal: () => opened.push(['crash']),
    enjoyAsk: () => {},
    setTimeout: () => {},
  };
  runInNewContext(`${stopped}\n${afterStop}\nafterStop(${JSON.stringify(p)})`, page);
  return opened;
}

test('a wrapper that stopped before the game names the wrapper and its code', () => {
  const opened = shown({ id: 'mm', state: 'stopped', code: 1, secs: 0, wrapper: 'gamescope' });
  assert.deepEqual(opened, [['failed', 'Game Not Started', 'gamescope stopped with code 1 before the game started. It\'s set in this game\'s launch options: check them, or remove it there to play without it.']]);
});

test('a game that crashed is still the game\'s crash', () => {
  const opened = shown({ id: 'mm', state: 'stopped', code: 1, secs: 3, wrapper: null });
  assert.deepEqual(opened, [['crash']]);
});

test('a game that closed normally opens no window', () => {
  const opened = shown({ id: 'mm', state: 'stopped', code: 0, secs: 600, wrapper: null });
  assert.deepEqual(opened, []);
});
