// Big Picture's Settings, Backdrop: Your Picture. The player picks a picture of their own; the core
// keeps a copy in the launcher's covers folder (backdrop_pick in art.rs), and it sits behind the pages
// in place of Aurora, Grid or Drift. Not on Android.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
// Arrays and objects made in the page's own context, compared as plain values.
const plain = (v) => JSON.parse(JSON.stringify(v));
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';

function bigPicture(ui, os = 'windows', answers = {}) {
  const saves = [], asked = [];
  let ambientEl = null;
  const c = vm.createContext({
    S: { os, settings: { ui } },
    root: { prepend: (el) => { ambientEl = el; } },
    $: (sel) => (sel === ':scope > .tv-ambient' ? ambientEl : null),
    document: { createElement: () => ({ className: '', dataset: {}, innerHTML: '', setAttribute() {} }) },
    media: (u) => (u.startsWith('local:') ? 'asset://' + u.slice(6) : u),
    cssUrl: (s) => String(s).replace(/['"()\\\s]/g, (ch) => encodeURIComponent(ch)),
    t: (s) => s, tc: (s) => s.split('|')[0],
    pickFile: async (opts) => { asked.push(opts); return answers.picked === undefined ? 'C:\\Users\\me\\Pictures\\Mountains.jpg' : answers.picked; },
    invoke: async (cmd, args) => { asked.push({ cmd, args }); return 'C:\\RL\\covers\\backdrop\\backdrop-7.jpg'; },
    fail: (e) => { throw e; },
    saveUi: async (p) => { saves.push(p); Object.assign(c.S.settings.ui, p); },
  });
  vm.runInContext(line('const bgMode =') + line('const ownBg =') + line('const bgModes =') + fn('ambient') + fn('pickBackdrop'), c);
  return { c, saves, asked, ambient: () => { c.ambient(); return ambientEl; } };
}

test('Your Picture with a picture kept: the backdrop is that picture', () => {
  const el = bigPicture({ tv_bg: 'pic', tv_bg_file: 'C:\\RL\\covers\\backdrop\\backdrop-7.jpg' }).ambient();
  assert.equal(el.className, 'tv-ambient m-pic');
  assert.match(el.innerHTML, /<i class="pic" style="background-image:url\('asset:\/\/C:%5CRL%5Ccovers%5Cbackdrop%5Cbackdrop-7\.jpg'\)"><\/i>/);
});

test('a new picture draws the backdrop again, though the mode is the same', () => {
  const bp = bigPicture({ tv_bg: 'pic', tv_bg_file: '/rl/covers/backdrop/backdrop-1.jpg' });
  bp.ambient();
  bp.c.S.settings.ui.tv_bg_file = '/rl/covers/backdrop/backdrop-2.jpg';
  assert.match(bp.ambient().innerHTML, /backdrop-2\.jpg/);
});

test('Your Picture with none kept, or on Android: Aurora', () => {
  assert.equal(bigPicture({ tv_bg: 'pic' }).ambient().className, 'tv-ambient m-aurora');
  assert.equal(bigPicture({ tv_bg: 'pic', tv_bg_file: '/x/backdrop-1.jpg' }, 'android').ambient().className, 'tv-ambient m-aurora');
});

test('Android has no Your Picture choice', () => {
  assert.deepEqual(plain(vm.runInContext('bgModes()', bigPicture({}).c)), ['', 'grid', 'drift', 'art', 'pic']);
  assert.deepEqual(plain(vm.runInContext('bgModes()', bigPicture({}, 'android').c)), ['', 'grid', 'drift', 'art']);
});

test('picking one: only pictures are offered, the core keeps a copy, and its name is kept to show', async () => {
  const bp = bigPicture({});
  assert.equal(await bp.c.pickBackdrop(), 'C:\\RL\\covers\\backdrop\\backdrop-7.jpg');
  assert.deepEqual(plain(bp.asked[0].filters[0].extensions), ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
  assert.deepEqual(plain(bp.asked[1]), { cmd: 'backdrop_pick', args: { path: 'C:\\Users\\me\\Pictures\\Mountains.jpg' } });
  assert.deepEqual(plain(bp.saves), [{ tv_bg: 'pic', tv_bg_file: 'C:\\RL\\covers\\backdrop\\backdrop-7.jpg', tv_bg_name: 'Mountains.jpg' }]);
});

test('cancelling the picker changes nothing', async () => {
  const bp = bigPicture({ tv_bg: 'drift' }, 'linux', { picked: null });
  assert.equal(await bp.c.pickBackdrop(), null);
  assert.deepEqual(bp.saves, []);
  assert.equal(bp.asked.length, 1);
});

test('the picture is dimmed a little so the page reads on it, in both themes', () => {
  assert.ok(css.includes('.tv-ambient.m-pic .pic{inset:0;background-position:center;background-size:cover'));
  assert.ok(css.includes('body.light .tv-ambient.m-pic .pic::after{'));
});

test('the Backdrop row says a picture of your own is a choice, but not on Android', () => {
  const own = "Behind Home and the Library: a moving backdrop in the launcher\\'s colors, the art of the game you\\'re on, or a picture of your own";
  const row = tv.split('\n').find((l) => l.includes('data-tvact="bgmode"'));
  assert.ok(row.includes(`droid ? t('Behind Home and the Library: a moving backdrop in the launcher\\'s colors, or the art of the game you\\'re on') : t('${own}')`));
  const key = own.replace(/\\'/g, "'");
  for (const f of fs.readdirSync(path.join(__dirname, '../ui/i18n'))) {
    const words = JSON.parse(fs.readFileSync(path.join(__dirname, '../ui/i18n', f), 'utf8'));
    if (f === 'en-GB.json') assert.ok(words[key].includes('colours'), f);
    else assert.ok(words[key], f);
  }
});
