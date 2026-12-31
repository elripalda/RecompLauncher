// tools/check-appimage-sound.sh, run on made-up AppImages: a script that unpacks itself into the
// files a real one has.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const PLUGINS = ['app', 'playback', 'typefindfunctions', 'matroska', 'opus', 'audioconvert', 'audioresample', 'volume', 'autodetect', 'pulseaudio'].map((name) => `libgst${name}.so`);
const SCANNER = 'usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner';
const onlyLinux = { skip: process.platform !== 'linux' && 'AppImages are for Linux' };

// The check's answer for an AppImage with everything in it but `missing`.
function check(t, missing) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-sound-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = [...PLUGINS.map((plugin) => `usr/lib/gstreamer-1.0/${plugin}`), SCANNER].filter((file) => path.basename(file) !== missing);
  const unpack = files.map((file) => `mkdir -p "squashfs-root/${path.dirname(file)}" && : > "squashfs-root/${file}" && chmod +x "squashfs-root/${file}"`);
  const app = path.join(dir, 'Made Up.AppImage');
  fs.writeFileSync(app, ['#!/bin/sh', ...unpack, ''].join('\n'), { mode: 0o755 });
  return spawnSync('bash', [path.join(root, 'tools/check-appimage-sound.sh'), app], { encoding: 'utf8' });
}

test('an AppImage with every sound plugin passes', onlyLinux, (t) => {
  const said = check(t, null);
  assert.deepEqual([said.status, said.stdout], [0, '']);
});

test('an AppImage without a plugin the launcher asks for before it plays a sound fails', onlyLinux, (t) => {
  const core = fs.readFileSync(path.join(root, 'src-tauri/src/sysenv.rs'), 'utf8');
  const asked = core.match(/const SOUND_PLUGINS: [^=]*= \[([^\]]*)\]/)[1].match(/libgst\w+\.so/g);
  assert.equal(asked.length, 4);
  for (const plugin of asked) {
    const said = check(t, plugin);
    assert.deepEqual([said.status, said.stdout], [1, `The AppImage has no ${plugin} in usr/lib/gstreamer-1.0\n`]);
  }
});

test('an AppImage without the plugin scanner fails', onlyLinux, (t) => {
  const said = check(t, 'gst-plugin-scanner');
  assert.deepEqual([said.status, said.stdout], [1, 'The AppImage has no gst-plugin-scanner\n']);
});
