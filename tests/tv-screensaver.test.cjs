// Big Picture's screensaver (Settings, Screensaver): only 4K pictures, the player's games first, it
// comes up once for each time the launcher is left alone, never over a game or a dialog, and any
// input brings the page back without also doing what that input would.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ui = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8').replace(/\r\n/g, '\n');
const src = ui('tv.js');
const at = src.indexOf('  // ---------- the screensaver ----------');
const end = src.indexOf('  // Controllers: from the core', at);
const block = src.slice(at, end);
const NAMES = ['S', 'TV', 'root', '$', '$$', 'document', 'windowInFront', 'installed', 'pool', 'media', 'Image', 'esc', 't', 'tf', 'glyph', 'clock', 'timeLine', 'originName', 'requestAnimationFrame', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'innerWidth', 'innerHeight', 'window', 'Date'];
// eslint-disable-next-line no-new-func
const make = new Function(...NAMES, `${block}\nreturn { SAVER, saverMins, saverPic, saverList, saverMay, saverLoad, saverPick, saverFit, saverOpen, saverClose };`);

// The section run with a small stand-in for the page. Timers and listeners are kept, not run.
function load({ settings = { ui: { tv_saver: '5' } }, library = {}, recs = [], apps = [], front = true, sizes = {} } = {}) {
  const env = { intervals: [], keys: [], timers: [], body: new Set(), scrim: false, now: 1_000_000, stirred: 0, front };
  const S = { settings, library, running: new Set(), away: false };
  const TV = { on: true, booting: false, flying: false };
  const document = {
    body: { classList: { contains: (c) => env.body.has(c) } },
    querySelector: (sel) => (sel === '.scrim' && env.scrim ? {} : null),
    addEventListener: (type, fn, cap) => { if (type === 'keydown') env.keys.push([fn, cap]); },
  };
  class Img {
    set src(u) { this.u = u; setImmediate(() => { if (sizes[u] == null) return this.onerror(); this.naturalWidth = sizes[u]; this.naturalHeight = Math.round(sizes[u] / 3.1); this.onload(); }); }
    get src() { return this.u; }
    decode() { return Promise.resolve(); }
  }
  const win = { stirredAt: () => env.stirred };
  const api = make(S, TV, { append() {} }, () => null, () => [], document, () => env.front,
    () => recs.map((g) => ({ g, a: apps.find((a) => a.id === g.id) || library[g.id] })), () => apps,
    (u) => 'img:' + u, Img, (x) => String(x), (s) => s, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), (n) => `<i>${n}</i>`, () => '9:41',
    (g) => `played ${g.id}`, (o) => `on ${o}`, (f) => f(), (f) => { env.timers.push(f); return env.timers.length; }, (f) => { env.intervals.push(f); return 1; },
    () => {}, () => {}, 1920, 1080, win, { now: () => env.now });
  return { api, env, S, TV, win };
}
const app = (id, more = {}) => ({ id, name: id, origin: 'n64', ...more });

test('a game\'s picture: the player\'s own background first, then the 4K copy of the recomp\'s, then the game\'s; nothing else', () => {
  const { api } = load();
  assert.equal(api.saverPic(app('a', { hero: 'local:mine.png', hero_4k: 'https://x/4k.jpg' })), 'local:mine.png');
  assert.equal(api.saverPic(app('a', { hero: 'https://x/h.jpg', hero_4k: 'https://x/g4k.jpg', project_hero_4k: 'https://x/p4k.jpg' })), 'https://x/p4k.jpg');
  assert.equal(api.saverPic(app('a', { hero: 'https://x/h.jpg', hero_4k: 'https://x/g4k.jpg' })), 'https://x/g4k.jpg');
  assert.equal(api.saverPic(app('a', { hero: 'https://x/h.jpg', cover: 'https://x/c.jpg' })), '', 'a plain hero is not 4K');
  assert.equal(api.saverPic(null), '');
});

test('the list: the player\'s games last played first, then the Catalog\'s most downloaded in a new order, 12 in all', () => {
  const mine = ['m1', 'm2', 'm3'].map((id) => app(id, { hero_4k: `https://x/${id}.jpg` }));
  mine.push(app('m4')); // no 4K picture: left out
  const cat = Array.from({ length: 40 }, (_, i) => app(`c${i}`, { downloads: 1000 - i, hero_4k: `https://x/c${i}.jpg` }));
  const library = Object.fromEntries(mine.map((a) => [a.id, { id: a.id }]));
  const { api } = load({ library, recs: mine.map((a) => ({ id: a.id })), apps: mine.concat(cat) });
  const list = api.saverList(() => 0);
  assert.equal(list.length, 12);
  assert.deepEqual(list.slice(0, 3).map((x) => x.a.id), ['m1', 'm2', 'm3']);
  assert.ok(list.slice(0, 3).every((x) => x.g && x.pic === `https://x/${x.a.id}.jpg`));
  const rest = list.slice(3);
  assert.ok(rest.every((x) => x.g === null && /^c\d+$/.test(x.a.id)));
  assert.ok(rest.every((x) => Number(x.a.id.slice(1)) < 30), 'only from the 30 most downloaded');
  assert.equal(new Set(list.map((x) => x.a.id)).size, 12);
  const other = api.saverList(() => 0.999).slice(3).map((x) => x.a.id).join();
  assert.notEqual(other, rest.map((x) => x.a.id).join(), 'a new order each time');
});

test('it only comes up in Big Picture, turned on, with no game running, no dialog, the window in front', () => {
  const { api, env, S, TV } = load();
  assert.equal(api.saverMay(), true);
  S.running.add('g');
  assert.equal(api.saverMay(), false);
  S.running.clear();
  env.scrim = true;
  assert.equal(api.saverMay(), false);
  env.scrim = false;
  env.front = false;
  assert.equal(api.saverMay(), false);
  env.front = true;
  TV.booting = true;
  assert.equal(api.saverMay(), false);
  TV.booting = false;
  S.settings.ui.tv_saver = '';
  assert.equal(api.saverMay(), false, 'off by default');
  assert.equal(load({ settings: { ui: {} } }).api.saverMay(), false);
});

test('pictures under 3840 wide, or that don\'t load, are skipped and taken out of the list', async () => {
  const { api } = load({ sizes: { 'img:a': 1920, 'img:c': 3840 } });
  api.SAVER.list = [{ pic: 'a' }, { pic: 'b' }, { pic: 'c' }];
  api.SAVER.i = -1;
  const run = ++api.SAVER.run;
  const got = await api.saverPick(run);
  assert.equal(got.item.pic, 'c');
  assert.equal(got.img.naturalWidth, 3840);
  assert.deepEqual(api.SAVER.list.map((x) => x.pic), ['c']);
  assert.equal(api.SAVER.i, 0);
  api.SAVER.list = [{ pic: 'a' }];
  assert.equal(await api.saverPick(api.SAVER.run), null);
  assert.equal(api.SAVER.list.length, 0);
});

test('closed while a picture loads: nothing more happens', async () => {
  const { api } = load({ sizes: { 'img:c': 3840 } });
  api.SAVER.list = [{ pic: 'c' }];
  const run = ++api.SAVER.run;
  const p = api.saverPick(run);
  api.saverClose();
  assert.equal(await p, null);
});

test('the picture covers the window and drifts a quarter of it at most, the other way each time; still where motion is off', () => {
  const { api } = load();
  const nums = (s) => s.match(/-?\d+/g).map(Number);
  const [w, h, from, to] = api.saverFit(3840, 1240, 1920, 1080, 0, false);
  assert.ok(w >= 1920 && h >= 1080);
  const [fx, fy] = nums(from), [tx, ty] = nums(to);
  assert.ok(fx <= 0 && tx <= 0 && fx >= 1920 - w && tx >= 1920 - w, 'never shows an edge');
  assert.ok(Math.abs(fx - tx) <= 1920 / 4 + 1 && Math.abs(fy - ty) <= 1080 / 4 + 1);
  assert.ok(fx > tx, 'first one drifts left');
  const [, , from2, to2] = api.saverFit(3840, 1240, 1920, 1080, 1, false);
  assert.equal(from2, to);
  assert.equal(to2, from);
  const [sw, sh, sfrom, sto] = api.saverFit(3840, 2160, 1920, 1080, 0, true);
  assert.deepEqual([sw, sh, sfrom, sto], [1920, 1080, 'translate(0px, 0px)', null]);
});

test('it tries once for each time the launcher is left alone, after the minutes picked', async () => {
  const { api, env } = load();
  const tick = env.intervals[0];
  env.stirred = env.now - 4 * 60000;
  tick();
  assert.equal(api.SAVER.run, 0, 'not yet');
  env.now += 60000;
  tick();
  assert.equal(api.SAVER.run, 1, 'tried at 5 minutes');
  env.now += 60000;
  tick();
  assert.equal(api.SAVER.run, 1, 'not again until something is pressed');
  env.stirred = env.now;
  env.now += 5 * 60000;
  tick();
  assert.equal(api.SAVER.run, 2);
});

test('any key brings the page back and does nothing else; Enter doesn\'t also press what\'s in focus', () => {
  const { api, env } = load();
  const [onKey, capture] = env.keys[0];
  assert.equal(capture, true, 'before the page\'s own keys');
  const ev = (key) => ({ key, stopped: 0, prevented: 0, preventDefault() { this.prevented++; }, stopImmediatePropagation() { this.stopped++; } });
  const quiet = ev('Enter');
  onKey(quiet);
  assert.deepEqual([quiet.prevented, quiet.stopped], [0, 0], 'nothing up: the key goes on as usual');
  let removed = false;
  api.SAVER.el = { classList: { add() {} }, remove() { removed = true; } };
  env.body.add('still');
  const e = ev('Enter');
  onKey(e);
  assert.deepEqual([e.prevented, e.stopped], [1, 1]);
  assert.equal(api.SAVER.el, null);
  assert.ok(removed);
  assert.equal(api.saverClose(), false, 'already down');
});

test('a game starting, a dialog or leaving Big Picture takes it down', () => {
  const { api, env, S } = load();
  const tick = env.intervals[0];
  const up = () => { api.SAVER.el = { classList: { add() {} }, remove() {} }; };
  env.body.add('still');
  up();
  tick();
  assert.ok(api.SAVER.el, 'stays up while nothing changes');
  S.running.add('g');
  tick();
  assert.equal(api.SAVER.el, null);
  S.running.clear();
  up();
  env.scrim = true;
  tick();
  assert.equal(api.SAVER.el, null);
});

test('wired in: buttons, the controller, leaving, the setting, and the page\'s resting animations', () => {
  const press = src.slice(src.indexOf('  function press(name) {'), src.indexOf('  function press(name) {') + 200);
  assert.match(press, /if \(!TV\.on\) return false;\n\s+\/\/ .*\n\s+if \(saverClose\(\)\) return true;/);
  assert.match(src, /if \(saverClose\(\)\) return; \/\/ the screensaver up: any button only wakes it\n\s+\/\/ Holding Menu/);
  assert.match(src, /async function leave\(\) \{\n\s+saverClose\(\);/);
  // The Settings row itself (Off, 5, 10 or 30 min) is checked with the others in tv-seg-tap.test.cjs.
  assert.match(src, /\$\{clockRow\(\)\}\n\s+\$\{\(\(\) => \{ const m = \['5', '10', '30'\]/);
  const appSrc = ui('app.js');
  assert.match(appSrc, /window\.stirredAt = \(\) => lastStir;/);
  // While nothing is pressed the page finishes its animations at once; the screensaver's drift is left to run.
  const a0 = appSrc.indexOf('function settleAnims() {');
  const settle = appSrc.slice(a0, appSrc.indexOf('\n}\n', a0) + 2);
  const finished = [];
  const anim = (inSaver) => ({ playState: 'running', effect: { target: { closest: (s) => (s === '.tv-saver' && inSaver ? {} : null) }, getComputedTiming: () => ({ endTime: 21500 }) }, finish() { finished.push(inSaver); } });
  // eslint-disable-next-line no-new-func
  new Function('stillNow', 'document', `${settle}\nsettleAnims();`)(() => true, { getAnimations: () => [anim(true), anim(false)] });
  assert.deepEqual(finished, [false]);
});

test('its words are in every language', () => {
  const dir = path.join(__dirname, '..', 'ui', 'i18n');
  const read = (code) => JSON.parse(fs.readFileSync(path.join(dir, code + '.json'), 'utf8'));
  const BASE = { 'es-419': 'es', 'fr-CA': 'fr', 'pt-BR': 'pt' }; // a regional language falls back to its base
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json')) {
    const code = f.replace(/\.json$/, '');
    const words = { ...(BASE[code] ? read(BASE[code]) : {}), ...read(code) };
    for (const k of ['Screensaver', 'Your games\' art in 4K when nothing\'s been pressed for a while', 'Press any button', '{n} min', 'Off']) assert.ok(words[k], `${f}: ${k}`);
  }
});
