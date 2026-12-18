// The Android app's own files hold the player's sign-in, so they never go into an app backup or a
// copy to a new phone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = path.join(__dirname, '..', 'src-tauri/gen/android/app/src/main');
const manifest = fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8');

test('app backup is off', () => {
  const app = manifest.match(/<application[\s\S]*?>/)[0];
  assert.match(app, /android:allowBackup="false"/);
  assert.match(app, /android:fullBackupContent="false"/);
  assert.match(app, /android:dataExtractionRules="@xml\/no_backup"/);
});

test('Android 12 and newer copy nothing to the cloud or a new phone', () => {
  const rules = fs.readFileSync(path.join(main, 'res/xml/no_backup.xml'), 'utf8');
  for (const part of ['cloud-backup', 'device-transfer']) {
    const block = rules.match(new RegExp(`<${part}>([\\s\\S]*?)</${part}>`))[1];
    for (const d of ['root', 'file', 'database', 'sharedpref', 'external']) assert.match(block, new RegExp(`<exclude domain="${d}" path="\\." />`), `${part} ${d}`);
  }
});
