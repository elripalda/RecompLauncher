// Texts the player reads that named the wrong thing or came out raw: a mod Windows Security blocked,
// where a download's checksum came from, and the words the tray's notices are sent.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = (file) => fs.readFileSync(path.join(__dirname, '../ui', file), 'utf8').replace(/\r\n/g, '\n');
const app = ui('app.js');
const dutch = JSON.parse(ui('i18n/nl.json'));
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const t = (s) => dutch[s] || s;
const tf = (s, words) => t(s).replace(/\{(\w+)\}/g, (m, k) => words[k]);
const BLOCKED = 'BLOCKED|mod.dll|Windows Security blocked mod.dll: it thinks the file is harmful.';
const BLOCKED_DUTCH = 'Windows-beveiliging heeft mod.dll geblokkeerd: het denkt dat het bestand schadelijk is.';

function errors() {
  const toasts = [];
  const c = vm.createContext({ S: { os: 'windows' }, N_: String, t, tf, toast: (text) => toasts.push(text) });
  const words = app.slice(app.indexOf('// Smart App Control stopped a program'), app.indexOf('// Markdown from README sections'));
  const cleanMsg = app.match(/^const cleanMsg = [^]*?^};/m)[0];
  vm.runInContext(`${words}\n${cleanMsg}\nthis.fail = fail; this.cleanMsg = cleanMsg;`, c);
  return { ...c, toasts };
}

test('a mod Windows Security blocked is said in the player\'s language, without its code', () => {
  const page = errors();
  page.fail({ message: BLOCKED });
  assert.deepEqual(page.toasts, [BLOCKED_DUTCH]);
});

test('a blocked file in Downloads is said the same way', () => {
  assert.equal(errors().cleanMsg(BLOCKED), BLOCKED_DUTCH);
});

function checksumRow(repo, verified) {
  const english = { t: String, tf: (s, words) => s.replace(/\{(\w+)\}/g, (m, k) => words[k]), esc: String };
  const c = vm.createContext({
    ...english, S: { easy: new Set(), setup: {}, settings: {}, library: {}, updates: {}, rebuilding: new Set() }, fmtB: String, heldIds: () => new Set(),
    autoUpdateAll: () => false, autoUpdates: () => false, twoBuilds: () => false, rebuildAll: () => false,
  });
  vm.runInContext(['isLab', 'isSF', 'isFJ', 'fjPath', 'fjServer', 'hostName'].map(line).join('\n'), c);
  vm.runInContext(fn('manageUpdateRows'), c);
  return c.manageUpdateRows('g', { repo, tag: 'v1', asset: 'game.zip', verified }).join('');
}

test('a game from a Forgejo server isn\'t said to be checked by GitHub', () => {
  const forgejo = 'forgejo:git.example.dev/Studio/Hopper';
  assert.match(checksumRow(forgejo, true), /matched its release's checksum/);
  assert.match(checksumRow(forgejo, false), /Its release had no checksum for it/);
});

test('a game from GitHub still names GitHub\'s checksum', () => {
  assert.match(checksumRow('studio/hopper', true), /matched GitHub's checksum/);
});

test('an AppImage is checked for every plugin the launcher asks for before it plays a sound', () => {
  const core = ui('../src-tauri/src/sysenv.rs');
  const asked = core.match(/const SOUND_PLUGINS: [^=]*= \[([^\]]*)\]/)[1].match(/libgst\w+\.so/g);
  const carried = ui('../tools/check-appimage-sound.sh').match(/^need="([^"]*)"/m)[1].split(/\s+/);
  assert.equal(asked.length, 4);
  assert.deepEqual(asked.filter((plugin) => !carried.includes(plugin)), []);
});

test('the tray gets the words of its setup notice in the launcher\'s language', () => {
  let sent = null;
  const c = vm.createContext({ N_: String, t, invoke: async (cmd, args) => { sent = args.words; } });
  vm.runInContext(app.match(/^const TRAY_WORDS = \[[^]*?^const trayWords = .*$/m)[0] + '\ntrayWords();', c);
  assert.equal(sent['{name} is still setting up ({pct}%).'], '{name} wordt nog ingesteld ({pct}%).');
  assert.equal(sent['RecompLauncher keeps going in the tray'], 'RecompLauncher draait verder in het systeemvak');
});
