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

// tools/launcher-i18n.py on a small tree: one UI file, the language files given and a file of the core.
function checkTree(t, js, langs, core = '') {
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
  put('src-tauri/src/core.rs', core);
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

// The English texts the check finds in the core's code.
function coreTexts(t, core) {
  const r = checkTree(t, '', { de: {} }, core);
  if (r.error) return t.skip(`${PY} not found`);
  const found = lines(r).map((l) => l.replace(/^de: missing: ['"]|['"]$/g, ''));
  // A check that broke down prints nothing here either.
  assert.equal(r.status, found.length ? 1 : 0, r.stderr);
  return found;
}

test('a text of the core is looked for however the code gives it back', (t) => {
  const found = coreTexts(t, `
fn steam() -> Option<&'static str> {
    return Some("Steam can't restart in Gaming Mode.");
}
fn kind(ext: &str) -> Option<&'static str> {
    match ext {
        "dmg" => Some("That is a disk image."),
        _ => None,
    }
}
fn sent(v: &Value) -> Res<()> {
    Err(Error::Msg(v.get("error").unwrap_or("The report couldn't be sent.").to_string()))
}
fn why() -> Check {
    check("bad", "The driver can't run it", "Update the driver.", "driver")
}
`);
  if (found) assert.deepEqual(found, ["Steam can't restart in Gaming Mode.", "The driver can't run it", "The report couldn't be sent.", 'That is a disk image.', 'Update the driver.']);
});

test('what the core says elsewhere, or fills in first, is not taken as a text', (t) => {
  const found = coreTexts(t, `
// It says "This is a comment." to nobody.
fn start(quote: char) -> Res<()> {
    trail::note("Steam was closed.");
    let quoted = quote == '"';
    let e = io::Error::other("The disc can't be read.");
    Err(Error::Msg(format!("Couldn't start it: {e}.")))
}
#[cfg(test)]
mod tests {
    #[test]
    fn it_says_so() {
        assert_eq!(start('x').unwrap_err().to_string(), "Only a test says this.");
    }
}
`);
  if (found) assert.deepEqual(found, []);
});

test('every language file has every text the launcher shows', (t) => {
  const r = runCheck(ROOT);
  if (r.error) return t.skip(`${PY} not found`);
  const wrong = r.stdout.split(/\r?\n/).filter((l) => l && !l.includes(': no longer used: '));
  assert.deepEqual(wrong, []);
  assert.equal(r.status, 0);
});
