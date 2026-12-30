// The popups over a game: an unlock, a Rare Unlock, a new level with what it brought, and a new
// reward. toast.js runs here as the popup window runs it, with a small stand-in for the page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');

// A stand-in for an element: what toast.js sets on it can be read back.
function element() {
  const classes = new Set();
  return {
    textContent: '', innerHTML: '', style: {}, added: [],
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) },
    append(x) { this.added.push(typeof x === 'string' ? x : x.textContent); },
    querySelector: () => null,
    addEventListener() {},
  };
}

// The popup window: i18n.js, badge.js then toast.js, with nothing waiting in the core and no waits.
function popup() {
  const els = {};
  const document = { documentElement: {}, getElementById: (id) => (els[id] ||= element()), createElement: () => element() };
  const asked = [];
  const answer = (c) => Promise.resolve(c === 'ach_toast_take' ? [] : c === 'get_state' ? { settings: { ui: { lang: 'en' } } } : null);
  const core = { invoke: (c) => { asked.push(c); return answer(c); } };
  const window = { __TAURI__: { core, event: { listen() {} } } };
  const ctx = vm.createContext({ window, document, navigator: { languages: ['en-US'] }, setTimeout: (f) => { f(); return 0; }, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, Intl, fetch: () => Promise.reject(new Error('none')) });
  vm.runInContext(read('i18n.js'), ctx);
  Object.assign(ctx, window);
  vm.runInContext(read('format.js'), ctx);
  vm.runInContext(read('badge.js'), ctx);
  vm.runInContext(read('toast.js'), ctx);
  // get('BDG_ICONS'): something the scripts keep to themselves (a const), read where it lives.
  return { ctx, els, asked, text: (id) => els[id].textContent, get: (name) => vm.runInContext(name, ctx) };
}

test('an unlock says its game, how many players have it and its points', async () => {
  const p = popup();
  await p.ctx.show({ title: 'Holy Warrior', points: 25, game: "Dante's Inferno", casual: false, rate: 0.14, rare: false });
  assert.equal(p.text('kicker'), 'Achievement Unlocked');
  assert.equal(p.text('title'), 'Holy Warrior');
  assert.equal(p.text('sub'), "Dante's Inferno · 14% of players");
  assert.equal(p.text('pts-n'), '+25');
  assert.equal(p.text('pts-l'), 'points');
  assert.ok(p.els.pts.classList.contains('on'));
  // No reward row on an unlock, and the card is put away again once it's been shown.
  assert.ok(!p.els.reward.classList.contains('on'));
  assert.equal(p.els.toast.className, 'toast');
});

test('the cards don\'t ask for the whole launcher state, which can take a slow drive seconds', async () => {
  const { ctx, get, asked } = popup();
  await new Promise(setImmediate);
  const unlock = { title: 'Holy Warrior', points: 25, game: 'Hopper', casual: false, rate: 0.14, rare: false };
  get('queue').push(unlock, unlock);
  asked.length = 0;
  await ctx.pump();
  assert.equal(get('queue').length, 0);
  assert.ok(!asked.includes('get_state'));
});

test('a rare unlock gets the gold edge and the gem; a Casual one never does', () => {
  const { ctx, get } = popup();
  const rare = ctx.cardOf({ title: 'Untouchable', points: 50, game: 'g', casual: false, rate: 0.004, rare: true });
  assert.equal(rare.kicker, 'Rare Unlock');
  assert.equal(rare.rare, true);
  assert.equal(rare.tone, 'gold');
  assert.equal(rare.sub, 'g · 0.4% of players');
  assert.ok(rare.pic.includes(get('BDG_ICONS').gem) && !rare.pic.includes(get('BDG_ICONS').trophy));

  const casual = ctx.cardOf({ title: 'Untouchable', points: 50, game: 'g', casual: true, rate: 0.004, rare: false });
  assert.equal(casual.kicker, 'Achievement Unlocked');
  assert.equal(casual.rare, false);
  assert.equal(casual.sub, 'g · Casual');
  assert.equal(casual.plain, true);
  // The website hasn't said how many players have it: the game's name alone.
  assert.equal(ctx.cardOf({ title: 'A', points: 5, game: 'g', casual: false }).sub, 'g');
});

test('the cards the launcher already had keep their words', () => {
  const { ctx } = popup();
  const kick = (c) => ctx.cardOf(c).kicker;
  assert.equal(kick({ title: '4 achievements from your save', many: 4, casual: true }), 'From Your Save');
  assert.equal(kick({ title: 'Halo 3', event: true }), 'Event Complete');
  const mastered = ctx.cardOf({ title: 'Halo 3', mastered: true, points: 1000 });
  assert.equal(mastered.kicker, 'Every Achievement');
  assert.equal(mastered.sub, 'Mastered · 1,000 points');
  assert.equal(mastered.big, true);
  const beaten = ctx.cardOf({ title: 'Halo 3', beaten: true });
  assert.equal(beaten.kicker, 'Game Beaten');
  assert.equal(beaten.tone, 'silver');
  const best = ctx.cardOf({ title: 'Lap Record', best: true, value: 3750, format: 'frames', rank: 3 });
  assert.equal(best.kicker, 'New Best');
  assert.equal(best.best.value, '1:02.50');
  assert.equal(best.best.rank, 3);
});

test('a new level shows the level, what is left to the next, and the reward it brought', async () => {
  const p = popup();
  const level = { level: 40, points: 9170, into: 170, need: 1000, pct: 17, max: false };
  const rewards = [{ kind: 'card', name: 'Night Drive', art_small: 'https://recomplauncher.com/media/profile/c9-s.webp', tone: ['#112233', '#445566'] }, { kind: 'badge', name: 'Level 40' }];
  const k = p.ctx.cardOf({ level_up: { from: 39, to: 40 }, level, rewards });
  assert.equal(k.kicker, 'Level Up');
  assert.equal(k.title, 'Level 40');
  assert.equal(k.sub, '830 points to Level 41');
  assert.equal(k.up, true);
  // The old number and the new one are both there, so one can turn into the other.
  assert.match(k.pic, /class="lvl-n old">39</);
  assert.match(k.pic, /class="lvl-n new">40</);

  await p.ctx.show({ level_up: { from: 39, to: 40 }, level, rewards });
  assert.ok(p.els.reward.classList.contains('on'));
  assert.equal(p.text('rw-new'), '2 New Rewards');
  assert.equal(p.text('rw-name'), 'Night Drive');
  assert.equal(p.text('rw-kind'), 'Calling Card');
  assert.match(p.els['rw-pic'].innerHTML, /^<img src="https:\/\/recomplauncher\.com\/media\/profile\/c9-s\.webp"/);
  assert.equal(p.els['rw-pic'].style.background, 'linear-gradient(135deg,#112233,#445566)');

  // One reward says so.
  await p.ctx.show({ level_up: { from: 39, to: 40 }, level, rewards: rewards.slice(1) });
  assert.equal(p.text('rw-new'), 'New Reward');
  assert.equal(p.text('rw-kind'), 'Badge');

  // The top level has no next one to count toward.
  assert.equal(p.ctx.cardOf({ level_up: { from: 99, to: 100 }, level: { level: 100, max: true }, rewards: [] }).sub, 'Top level reached');
});

test("a first look at a profile shows the level only, not a reward for everything they had", async () => {
  const p = popup();
  const card = { welcome: true, level: { level: 12, into: 60, need: 400, pct: 15, max: false } };
  const k = p.ctx.cardOf(card);
  assert.equal(k.kicker, 'Your Profile');
  assert.equal(k.title, 'Level 12');
  assert.equal(k.sub, '340 points to Level 13');
  assert.equal(k.up, false);
  assert.doesNotMatch(k.pic, /lvl-n old/);
  await p.ctx.show(card);
  assert.ok(!p.els.reward.classList.contains('on'));
});

test('new rewards with no new level get a card of their own', () => {
  const { ctx } = popup();
  const one = ctx.cardOf({ rewards: [{ kind: 'title', name: 'Completionist', color: '#35E0D4' }] });
  assert.equal(one.kicker, 'New Reward');
  assert.equal(one.title, 'Completionist');
  assert.equal(one.sub, 'Player Title');
  const two = ctx.cardOf({ rewards: [{ kind: 'badge', name: 'First Steps' }, { kind: 'ring', name: 'Ember' }] });
  assert.equal(two.title, '2 New Rewards');
  assert.equal(two.sub, 'First Steps · Ember');
});

test("a badge is drawn from its shapes only: nothing else the website sends reaches the page", () => {
  const { ctx, get } = popup();
  const svg = ctx.bdgItem({ color: 'red;background:url(x)', frame: ['M1 1"><script>', 'M2 2'], icon: [['script', { src: 'x' }], ['path', { d: 'M0 0h4', onload: 'x()' }], ['circle', { cx: 12, cy: 8, r: '6"/><img src=x>' }], 'path'] }, 52);
  assert.ok(!svg.includes('<script'));
  assert.ok(!svg.includes('onload'));
  assert.ok(!svg.includes('<img'));
  assert.ok(!svg.includes('url(x)'), 'a colour that is not #RRGGBB is not used');
  assert.ok(svg.includes('<path d="M0 0h4"/>'));
  assert.ok(svg.includes('<circle cx="12" cy="8" r="6&quot;/&gt;&lt;img src=x&gt;"/>'));
  // A picture is only taken from the website, never from another kind of address.
  assert.equal(get('picture')('javascript:alert(1)'), '');
  assert.equal(get('picture')('/media/profile/x.webp'), '');
  assert.equal(get('picture')('https://recomplauncher.com/media/profile/x.webp'), 'https://recomplauncher.com/media/profile/x.webp');
});

test('a popup stays long enough to read: six seconds, a new level a little longer', async () => {
  const waits = [];
  const p = popup();
  p.ctx.setTimeout = (f, ms) => { waits.push(ms); f(); return 0; };
  await p.ctx.show({ title: 'A', points: 5, game: 'g' });
  assert.equal(Math.max(...waits), 6000);
  waits.length = 0;
  await p.ctx.show({ level_up: { from: 1, to: 2 }, level: { level: 2, into: 0, need: 100, pct: 0 }, rewards: [] });
  assert.equal(Math.max(...waits), 7500);
});
