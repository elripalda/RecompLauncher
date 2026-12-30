// The Achievements tab's switch for one game's pop-ups. games.js and achievements.js run here as the
// page runs them, with a stand-in for the core.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');

// The page with one game open on its Achievements tab. `popups` is what the core has for it, and
// the core keeps what the switch sends, since the page asks it again.
async function page(id, popups) {
  const sent = [], clicks = [], late = [];
  let slow = false;
  const core = (cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'ach_popups') popups = args.on;
    if (cmd === 'ach_access') return Promise.resolve({ allowed: true });
    if (cmd === 'ach_game') {
      const answer = { allowed: true, unlocks: [], unlocked: [], sound: true, popups };
      return new Promise((r) => { if (slow) late.push(() => r(answer)); else r(answer); });
    }
    return Promise.resolve({});
  };
  const known = {
    window: {}, console, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    S: { view: 'game', arg: id, tab: 'ach', library: {}, settings: {}, account: {}, gameSets: {} },
    T: { event: { listen() {} }, core: { invoke: core } },
    document: { addEventListener: (type, f) => type === 'click' && clicks.push(f), querySelectorAll: () => [], querySelector: () => null },
    t: (s) => s, tf: (s) => s, tn: (n, one, many) => many, N_: (s) => s,
    esc: (x) => String(x == null ? '' : x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    $: () => null, byId: () => null, refreshGame() {}, render() {}, devOn: () => false,
    subOf: (x) => (x.includes('--') ? { rid: x.split('--')[0], game: { id: x.split('--')[1] } } : null),
  };
  const ctx = vm.createContext(known);
  const gameArgs = read('games.js').match(/^const GAME_CMDS = [^]*?^function gameArgs\([^]*?^}/m)[0];
  vm.runInContext(`${gameArgs}\nfunction editionsOf() { return []; }\nconst invoke = (cmd, args) => T.core.invoke(cmd, gameArgs(cmd, args));`, ctx);
  vm.runInContext(read('achievements.js'), ctx);
  const settle = () => new Promise((r) => setImmediate(r));
  const draw = () => ctx.window.achBody({ id });
  // The first look asks the core for the game, and the next one asks once more for the website's news.
  for (let i = 0; i < 2; i++) { draw(); await settle(); }
  const aria = () => (draw().match(/aria-checked="(\w+)"[^>]*data-ach="popups"/) || [])[1];
  const press = async () => {
    const attrs = { 'aria-checked': aria() };
    const b = { dataset: { ach: 'popups', id }, closest: () => null, getAttribute: (k) => attrs[k], setAttribute: (k, v) => { attrs[k] = v; } };
    for (const f of clicks) f({ target: { closest: (s) => (s === '[data-ach]' ? b : null) } });
    await settle();
    return attrs['aria-checked'];
  };
  // Asks the core for the game again. Its answer is ready at once, but only arrives with arrive().
  const askSlowly = () => { slow = true; ctx.window.achAgain(id); slow = false; };
  const arrive = async () => { late.shift()(); await settle(); };
  return { draw, aria, press, askSlowly, arrive, asked: () => JSON.parse(JSON.stringify(sent.filter(([c]) => c === 'ach_popups' || c === 'ach_sound'))) };
}

test('the switch is under Unlock Sound, and shows what the core says', async () => {
  const on = await page('hookshot', true);
  assert.equal(on.aria(), 'true');
  const html = on.draw();
  assert.ok(html.indexOf('data-ach="sound"') < html.indexOf('data-ach="popups"'));
  const off = await page('hookshot', false);
  assert.equal(off.aria(), 'false');
});

test('a press turns this game\'s pop-ups off, and the next one on again', async () => {
  const p = await page('hookshot', true);
  assert.equal(await p.press(), 'false');
  assert.equal(p.aria(), 'false', 'still off when the page is drawn again');
  assert.equal(await p.press(), 'true');
  assert.deepEqual(p.asked(), [['ach_popups', { id: 'hookshot', on: false }], ['ach_popups', { id: 'hookshot', on: true }]]);
});

test('one game of a recomp with several asks about itself, not the whole recomp', async () => {
  const p = await page('cogbox--two', true);
  await p.press();
  assert.deepEqual(p.asked(), [['ach_popups', { id: 'cogbox--two', on: false }]]);
});

test('an answer from before the press doesn\'t put the switch back', async () => {
  const p = await page('hookshot', true);
  p.askSlowly();
  await p.press();
  await p.arrive();
  assert.equal(p.aria(), 'false');
});
