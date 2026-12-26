// The core's messages with a name or a number in them come to the window filled in. t() finds their
// text again and fills in the translation (FILLED_IN in i18n.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');

async function tIn(lang) {
  const window = {};
  const fetch = async (url) => ({ ok: true, json: async () => JSON.parse(read(`i18n/${path.basename(String(url))}`)) });
  vm.runInNewContext(read('i18n.js'), { window, navigator: { languages: ['en-US'] }, document: { documentElement: {} }, fetch });
  await window.loadLang(lang);
  return window.t;
}

test('a message with a name in it is said in the player\'s language', async () => {
  const t = await tIn('fr');
  assert.equal(t('Choose Disc 2 before continuing.'), 'Choisissez Disc 2 avant de continuer.');
});

test('each value goes in its own place', async () => {
  const t = await tIn('de');
  assert.equal(t('This is Disc 4. This box needs Disc 1.'), 'Das ist Disc 4. Dieses Feld braucht Disc 1.');
});

test('of two texts that begin the same, the whole one is taken', async () => {
  const t = await tIn('de');
  assert.equal(t('That folder doesn\'t have game.exe. Pick the folder My Game is in.'), 'In diesem Ordner fehlt game.exe. Wähl den Ordner, in dem My Game liegt.');
  assert.equal(t('That folder doesn\'t have game.exe.'), 'In diesem Ordner fehlt game.exe.');
});

test('a value is put in as it is, whatever signs it has', async () => {
  const t = await tIn('de');
  assert.equal(t('The download of a$&b (1).{x}.zip stopped. Try again.'), 'Der Download von a$&b (1).{x}.zip ist abgebrochen. Versuch es noch mal.');
});

test('a message that only looks like one of them stays as it is', async () => {
  const t = await tIn('de');
  assert.equal(t('Choose Disc 2 before continuing. Or not.'), 'Choose Disc 2 before continuing. Or not.');
});

test('in English a message stays as the core said it', async () => {
  const t = await tIn('en');
  assert.equal(t('Choose Disc 2 before continuing.'), 'Choose Disc 2 before continuing.');
});

// tools/launcher-i18n.py --check on a small tree: one filled-in message, how the core words it, and
// the German file.
function check(t, core, de) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-filled-in-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (f, text) => {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  };
  put('tools/launcher-i18n.py', fs.readFileSync(path.join(__dirname, '../tools/launcher-i18n.py'), 'utf8'));
  put('tools/i18n-single-form.json', '[]');
  put('ui/looks.json', '{"looks": []}');
  put('ui/i18n.js', "const FILLED_IN = [\n    'Choose {name} before continuing.',\n  ];");
  put('ui/i18n/de.json', JSON.stringify(de));
  put('src-tauri/src/core.rs', `fn f() -> String { format!("${core}", r.label) }`);
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
  const r = spawnSync(python, [path.join(root, 'tools/launcher-i18n.py'), '--check'], { encoding: 'utf8', env });
  return r.error ? t.skip(`${python} not found`) : r.stdout.trim();
}

test('a message the core fills in needs its translation like any other', (t) => {
  const said = check(t, 'Choose {} before continuing.', {});
  if (said != null) assert.equal(said, "de: missing: 'Choose {name} before continuing.'");
});

test('the check fails on a message the core words differently by now', (t) => {
  const said = check(t, 'Pick {} before continuing.', { 'Choose {name} before continuing.': 'Wähl zuerst {name}.' });
  if (said != null) assert.equal(said, "i18n.js: the core has no message like this: 'Choose {name} before continuing.'");
});
