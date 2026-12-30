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

test('a mod that would replace another mod\'s file is refused in the player\'s language', async () => {
  const t = await tIn('de');
  assert.equal(t('cool.nrm is already in the game\'s mods folder, from another mod. Take that one out first.'), 'cool.nrm ist schon im Mods-Ordner des Spiels, von einer anderen Mod. Nimm zuerst diese heraus.');
});

test('each value goes in its own place', async () => {
  const t = await tIn('de');
  assert.equal(t('This is Disc 4. This box needs Disc 1.'), 'Das ist Disc 4. Dieses Feld braucht Disc 1.');
});

test('a proxy that doesn\'t answer is said in the player\'s language, with its address', async () => {
  const t = await tIn('de');
  assert.equal(t('Couldn\'t reach the proxy http://127.0.0.1:7890. Check it in Settings → Networking, or turn the proxy off.'),
    'Der Proxy http://127.0.0.1:7890 ist nicht erreichbar. Prüf ihn unter Einstellungen → Netzwerk oder schalte den Proxy aus.');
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

test('a reason inside another message is said in the player\'s language too', async () => {
  const t = await tIn('de');
  assert.equal(t('Couldn\'t unpack the disc: The launcher can\'t unpack that kind of disc image.'), 'Die Disc konnte nicht entpackt werden: Diese Art von Disc-Image kann der Launcher nicht entpacken.');
  assert.equal(t('The update couldn\'t move game.exe: the drive is full. Nothing was changed: the game is as it was before the update.'), 'Das Update konnte game.exe nicht verschieben: Das Laufwerk ist voll. Nichts wurde geändert: Das Spiel ist so wie vor dem Update.');
});

test('a reason that begins with a name leaves the message around it alone', async () => {
  const t = await tIn('de');
  assert.equal(t('Your save for My Game is backed up on this PC. It goes to the cloud next time: recomplauncher.com took too long to answer. Try again in a minute.'),
    'Dein Spielstand für My Game ist auf diesem PC gesichert. Er kommt beim nächsten Mal in die Cloud: recomplauncher.com hat zu lange gebraucht, um zu antworten. Versuch es in einer Minute noch mal.');
});

test('each message on the list can be the reason inside each that takes one', async () => {
  const t = await tIn('de');
  const list = vm.runInNewContext(read('i18n.js').match(/const FILLED_IN = (\[[^]*?\n  \]);/)[1]);
  const fill = (text, why) => text.replace(/\{(\w+)\}/g, (m, name) => (name === 'why' ? why : `my-${name}`));
  const reasons = list.filter((m) => !m.includes('{why}')).map((m) => fill(m));
  for (const message of list.filter((m) => m.includes('{why}'))) {
    for (const reason of reasons) assert.equal(t(fill(message, reason)), fill(t(message), t(reason)));
  }
});

test('a reason the system gave stays as the system said it', async () => {
  const t = await tIn('de');
  assert.equal(t('Couldn\'t unpack the disc: Permission denied (os error 13)'), 'Die Disc konnte nicht entpackt werden: Permission denied (os error 13)');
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

test('the check knows a message by its words alone, without a code in front of it', (t) => {
  const said = check(t, 'CONVERT|Choose {}{more} before continuing.', { 'Choose {name} before continuing.': 'Wähl zuerst {name}.' });
  if (said != null) assert.equal(said, '');
});

test('the check fails on a message the core words differently by now', (t) => {
  const said = check(t, 'Pick {} before continuing.', { 'Choose {name} before continuing.': 'Wähl zuerst {name}.' });
  if (said != null) assert.equal(said, "i18n.js: the core has no message like this: 'Choose {name} before continuing.'");
});
