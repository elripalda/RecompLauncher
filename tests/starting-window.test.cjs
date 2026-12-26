// The window a slow shortcut start shows (ui/starting.js): the page itself runs here, with the core
// and the pictures stood in for. When it opens and closes is the core's (start_wait.rs, tested there).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const read = (f) => readFileSync(join(__dirname, '../ui', f), 'utf8');
const src = read('starting.js'), html = read('starting.html'), css = read('starting.css');

function element() {
  const classes = new Set();
  return {
    textContent: '', hidden: true, on: {},
    classList: { add: (c) => classes.add(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) },
    addEventListener(name, f) { this.on[name] = f; },
  };
}

// `here`: the pictures that load. Everything else fails, as one missing from the disk does.
async function open(info, { here = [], reduce = false, os = 'windows' } = {}) {
  const parts = {}, asked = [], keys = {};
  for (const [, id] of html.matchAll(/\bid="(\w+)"/g)) {
    parts[id] = element();
    Object.defineProperty(parts[id], 'src', { set(u) { asked.push(u); setImmediate(() => (here.includes(u) ? this.onload() : this.onerror())); } });
  }
  parts.name.hidden = false;
  let heard;
  const calls = [];
  const invoke = (cmd) => { calls.push(cmd); return Promise.resolve(cmd === 'starting_info' ? info : null); };
  const page = {
    document: { getElementById: (id) => parts[id] }, setTimeout,
    N_: String, t: String, tDom() {}, systemLang: () => 'en', loadLang: () => Promise.resolve(),
    matchMedia: () => ({ matches: reduce }), addEventListener: (name, f) => { keys[name] = f; },
    window: { __RL_OS__: os, __TAURI__: { core: { invoke, convertFileSrc: (u, scheme = 'asset') => `${scheme}:${u}` }, event: { listen: (_, f) => { heard = f; return Promise.resolve(); } } } },
  };
  runInNewContext(src, page);
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  return { parts, asked, calls, key: (key) => keys.keydown({ key }), doing: (payload) => heard({ payload }) };
}

const HERO = 'https://recompstore.com/media/x-hero.jpg', LOGO = '/covers/x-logo.png';
const GAME = { name: 'Hopper', picture: HERO, logo: LOGO, doing: 'check' };

test('it shows the game\'s picture and logo, and what the start waits for', async () => {
  const { parts, asked } = await open(GAME, { here: [`rlimg:${HERO}`, `asset:${LOGO}`] });
  assert.deepEqual(asked, [`rlimg:${HERO}`, `asset:${LOGO}`]);
  assert.equal(parts.card.classList.contains('on'), true);
  assert.equal(parts.card.classList.contains('noart'), false);
  assert.equal(parts.name.hidden, true);
  assert.equal(parts.say.textContent, 'Looking for a newer save');
});

test('a game with no pictures here shows its name, and asks for none', async () => {
  const { parts, asked } = await open({ ...GAME, picture: '', logo: '' });
  assert.deepEqual(asked, []);
  assert.equal(parts.card.classList.contains('noart'), true);
  assert.equal(parts.card.classList.contains('on'), true);
  assert.equal(parts.name.hidden, false);
  assert.equal(parts.name.textContent, 'Hopper');
});

test('a picture that can\'t be read falls back to the name', async () => {
  const { parts } = await open(GAME);
  assert.equal(parts.card.classList.contains('noart'), true);
  assert.equal(parts.name.hidden, false);
});

test('the words follow the start, and stay between two steps', async () => {
  const { parts, doing } = await open(GAME);
  doing('down');
  assert.equal(parts.say.textContent, 'Bringing in a newer save');
  doing('');
  assert.equal(parts.say.textContent, 'Bringing in a newer save');
});

test('a start that waits for the last session\'s save says so from the first', async () => {
  const { parts } = await open({ ...GAME, doing: 'up' });
  assert.equal(parts.say.textContent, 'Sending your save');
});

test('Cancel and Esc cancel the start, other keys don\'t', async () => {
  const { parts, calls, key } = await open(GAME);
  key('Enter');
  assert.equal(calls.includes('starting_cancel'), false);
  key('Escape');
  parts.cancel.on.click();
  assert.equal(calls.filter((c) => c === 'starting_cancel').length, 2);
});

test('a very long name is written smaller', async () => {
  const { parts } = await open({ ...GAME, name: 'Game ni Natta yo! Dokuro-chan: Kenkou Shindan Daisakusen' });
  assert.equal(parts.name.classList.contains('long'), true);
});

test('the line stands still with less motion asked for or Lighter Launcher on', async () => {
  const still = async (info, how) => (await open({ ...GAME, ...info }, how)).parts.card.classList.contains('still');
  assert.equal(await still({}, {}), false);
  assert.equal(await still({}, { reduce: true }), true);
  assert.equal(await still({}, { reduce: true, os: 'linux' }), false);
  assert.equal(await still({ lighter: true }, { os: 'linux' }), true);
  assert.match(css, /\.still \.line i\{[^}]*animation:none/);
});
