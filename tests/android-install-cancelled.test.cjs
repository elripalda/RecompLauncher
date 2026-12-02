// Android: saying no at Android's "Install this app?" keeps the download, says so, and Get again
// goes straight back to that question.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const android = fs.readFileSync(path.join(__dirname, '..', 'src-tauri/src/android.rs'), 'utf8');

test('a cancelled install keeps its download and says how to finish', () => {
  assert.match(android, /if let Err\(Error::Cancelled\) = r \{\r?\n\s*keep_download\(&cache, id, &asset\.name, &tag, &got\);/);
  assert.match(android, /return Err\(Error::Msg\(INSTALL_CANCELLED\.into\(\)\)\);/);
  assert.match(android, /Press Get again to finish installing: the download is kept\./);
});

test('Get again uses the kept download when it is the same release file, whole', () => {
  assert.match(android, /let got = match kept_download\(&cache, id, &asset\.name, &tag, asset\.size\) \{/);
  const fn = android.match(/fn kept_download\([^]*?\n}\n/)[0];
  assert.match(fn, /k\.asset == asset && crate::same_tag\(&k\.tag, tag\) && k\.file\.starts_with\(cache\)/);
});

test('a finished install drops what was kept', () => {
  assert.match(android, /let _ = std::fs::remove_file\(kept_note\(&cache, id\)\);/);
});
