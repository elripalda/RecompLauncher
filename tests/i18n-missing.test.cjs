const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const PY = process.platform === 'win32' ? 'python' : 'python3';

function runCheck(root) {
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
  return spawnSync(PY, [path.join(root, 'tools/launcher-i18n.py'), '--check'], { encoding: 'utf8', env });
}

// tools/launcher-i18n.py on a small tree: one UI file and the language files given.
function checkTree(t, js, langs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-missing-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (f, text) => {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  };
  put('tools/launcher-i18n.py', fs.readFileSync(path.join(ROOT, 'tools/launcher-i18n.py'), 'utf8'));
  put('tools/i18n-single-form.json', '[]');
  put('ui/a.js', js);
  put('ui/looks.json', '{"looks": []}');
  fs.mkdirSync(path.join(root, 'src-tauri/src'), { recursive: true });
  for (const [code, words] of Object.entries(langs)) put(`ui/i18n/${code}.json`, JSON.stringify(words));
  return runCheck(root);
}

const lines = (r) => r.stdout.trim().split(/\r?\n/).filter(Boolean).sort();

test('the check fails on a text a language file is missing', (t) => {
  const r = checkTree(t, "t('Insert your copy'); t('Game');", { de: { Game: 'Spiel' } });
  if (r.error) return t.skip(`${PY} not found`);
  assert.equal(r.status, 1);
  assert.deepEqual(lines(r), ["de: missing: 'Insert your copy'"]);
});

test('a regional language reads the texts it lacks from its base language', (t) => {
  const r = checkTree(t, "t('Game');", { fr: { Game: 'Jeu' }, 'fr-CA': {} });
  if (r.error) return t.skip(`${PY} not found`);
  assert.equal(r.status, 0);
});

test('both texts of t(on ? a : b) are looked for', (t) => {
  const r = checkTree(t, "t(on ? 'Change…' : 'Choose project…');", { de: { 'Change…': 'Ändern…' } });
  if (r.error) return t.skip(`${PY} not found`);
  assert.equal(r.status, 1);
  assert.deepEqual(lines(r), ["de: missing: 'Choose project…'"]);
});

test('an empty translation counts as missing', (t) => {
  const r = checkTree(t, "t('Game');", { de: { Game: '' } });
  if (r.error) return t.skip(`${PY} not found`);
  assert.equal(r.status, 1);
  assert.deepEqual(lines(r), ["de: missing: 'Game'"]);
});

test('a ternary among the values of tf() is not taken as a text', (t) => {
  const r = checkTree(t, "tf('Save: {file}', { file: cloud ? 'cloud.sav' : 'local.sav' });", { de: { 'Save: {file}': 'Spielstand: {file}' } });
  if (r.error) return t.skip(`${PY} not found`);
  assert.equal(r.status, 0);
});

test('every language file has every text the launcher shows', (t) => {
  const r = runCheck(ROOT);
  if (r.error) return t.skip(`${PY} not found`);
  const wrong = r.stdout.split(/\r?\n/).filter((l) => l && !l.includes(': no longer used: '));
  assert.deepEqual(wrong, []);
  assert.equal(r.status, 0);
});
