// When Android can't list the installed apps, the Library stays as it is instead of every game leaving it.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const rs = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', 'android.rs'), 'utf8');

test('no answer from Android is not "none installed"', () => {
  assert.match(rs, /fn installed\(pkgs: &\[String\]\) -> Option<HashMap<String, i64>>/);
  assert.match(rs, /let v: Value = call\("installed", json!\(\{ "pkgs": pkgs \}\)\)\.ok\(\)\?;/);
  assert.doesNotMatch(rs, /call\("installed"[^\r\n]*unwrap_or\(Value::Null\)/);
});

test('sync leaves the Library alone then', () => {
  const sync = rs.slice(rs.indexOf('pub fn sync(st: &App) -> bool'));
  assert.match(sync, /let Some\(on_device\) = installed\(&pkgs\) else \{[\s\S]*?return false;\r?\n\s*\};/);
});
