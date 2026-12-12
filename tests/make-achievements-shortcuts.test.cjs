// Making achievements happens on the website, with the other makers. The launcher only has two
// ways there: a button on the Achievements tab and a row under Community in Settings.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
const MAKE = 'https://recomplauncher.com/achievements/make';

test('the Achievements tab has a Make Achievements button that opens the makers\' page', () => {
  const js = read('achievements.js');
  const web = js.match(/^ {2}const WEB = .*$/m)[0], line = js.match(/^ {2}const makeBtn = .*$/m)[0];
  const makeBtn = new Function('EXT', 'esc', 't', `${web.trim()} ${line.trim()} return makeBtn;`)('<svg></svg>', String, (s) => s);
  assert.equal(makeBtn(), `<button type="button" class="btn" data-act="url" data-url="${MAKE}"><svg></svg>Make Achievements</button>`);
  // It sits before the leaderboards button, and the two wrap instead of squeezing the title.
  assert.match(js, /<div class="achp-head-btns">\$\{makeBtn\(\)\}\$\{webBtn\(t\('Leaderboards on the Web'\)\)\}<\/div>/);
  assert.match(read('app.css'), /^\.achp-head-btns\{display:flex;gap:10px;flex-wrap:wrap/m);
});

// A function out of a source file, by name.
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

test('Settings > General has a Make Achievements row under Community, with or without a Discord link', () => {
  for (const discord of ['', 'https://discord.gg/example']) {
    const settings = { setup_done: true, library_dir: 'C:\\Recomp Library', ui: {} };
    const c = vm.createContext({
      S: { os: 'windows', arch: 'x64', version: '1.0.0', settings, libs: [], library: {}, owned: {}, roms: [], ids: {}, setTab: 'about', view: 'settings' },
      t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String,
      tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
      tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
      LANGS: [['en', 'English']], systemLang: () => 'en', langName: () => 'English',
      SET_SECTIONS: [['about', 'About']], SET_ICONS: {}, DL_LIMITS: [0], OS_NAME: { windows: 'Windows' },
      okMark: () => '', ownedGames: () => [], homePinned: () => false, bgMode: () => '', ownBg: () => '', setClock: () => {},
      autoInstall: () => false, autoUpdateAll: () => false, verName: String, discordUrl: () => discord,
      SUPPORT: 'https://recomplauncher.com/support', SITE: 'https://recomplauncher.com', HEART: '', DISCORD: '',
      starBanner: () => '',
    });
    c.window = c;
    for (const k of ['clockRow', 'hideNameItem', 'monitorPicked', 'monitorName', 'launchboxRow', 'portableRow', 'geRow', 'networkGroup', 'selfUpdatesGroup']) c[k] = () => '';
    vm.runInContext(fn(read('app.js'), 'pageSettings'), c);
    const html = c.pageSettings();
    const at = html.indexOf('<h3>Community</h3>'), end = html.indexOf('<h3>Troubleshoot</h3>');
    assert.ok(at > 0 && end > at, 'the Community group is there');
    const group = html.slice(at, end);
    assert.ok(group.includes(`<b>Make Achievements</b>`), 'the row');
    assert.ok(group.includes(`data-act="url" data-url="${MAKE}">On recomplauncher.com</button>`), 'its button');
    assert.equal(group.includes('Join the Discord'), !!discord);
  }
});

test('both new texts are in every language', () => {
  const dir = path.join(__dirname, '..', 'ui', 'i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const k of ['Make Achievements', 'Pick a game, team up with other makers and build its achievements together.']) assert.ok(d[k], `${f}: ${k}`);
  }
});
