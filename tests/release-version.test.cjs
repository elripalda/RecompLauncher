// The release's own scripts: what a version looks like, and that its files are that version.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const skip = process.platform !== 'linux';
const bash = (script, args, options = {}) => spawnSync('bash', [path.join(root, 'tools', script), ...args], { encoding: 'utf8', cwd: root, ...options });
const version = (what, ver) => bash('release-version.sh', [what, ver]).stdout.trim();
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'release-version-'));

test('a fix for a beta has a name everywhere', { skip }, () => {
  assert.equal(version('arch', 'v0.95.0-beta.3.1'), '0.95.0beta.3.1');
  assert.equal(version('title', 'v0.95.0-beta.3.1'), 'RecompLauncher 0.95 Beta 3.1');
  assert.equal(version('notes', 'v0.95.0-beta.3.1'), 'patch-notes/0.95-beta-3.1.md');
});

test('a fix for a release isn\'t titled as the release', { skip }, () => {
  assert.equal(version('title', 'v0.95.1'), 'RecompLauncher 0.95.1');
  assert.equal(version('title', 'v0.95.0'), 'RecompLauncher 0.95');
});

test('Android\'s number goes up with every release', { skip }, () => {
  // 9500003 is what Beta 3 went out with.
  const order = ['0.95.0-beta.3.1', '0.95.0-beta.4', '0.95.0-beta.10', '0.95.0-rc.1', '0.95.0-rc.2', '0.95.0', '0.95.1-beta.1', '0.95.1'];
  const codes = order.map((v) => Number(version('android', v)));
  assert.deepEqual(codes, [...codes].sort((a, b) => a - b));
  assert.equal(new Set(codes).size, order.length);
  assert.ok(codes[0] > 9500003);
});

test('something that is no version of ours is refused', { skip }, () => {
  for (const ver of ['0.95', '0.95.0-beta', '0.95.0-beta.3-x', 'latest']) assert.equal(bash('release-version.sh', ['title', ver]).status, 1, ver);
});

test('a version Android can\'t have is refused before its tag is made', { skip }, () => {
  for (const ver of ['0.95.0-beta.90', '0.95.0-rc.9', '0.95.0-beta.3.10', '0.100.0', '0.95.100']) assert.equal(bash('release-version.sh', ['title', ver]).status, 1, ver);
  for (const ver of ['0.95.0-beta.89.9', '0.95.0-rc.8.9', '0.99.99']) assert.equal(bash('release-version.sh', ['title', ver]).status, 0, ver);
});

test('a number that starts with a 0 is refused', { skip }, () => {
  for (const ver of ['0.95.0-beta.08', '0.95.0-rc.01', '0.95.01', '0.095.0', '00.95.0']) assert.equal(bash('release-version.sh', ['title', ver]).status, 1, ver);
});

test('a fix is counted from 1', { skip }, () => {
  assert.equal(bash('release-version.sh', ['title', '0.95.0-beta.4.0']).status, 1);
});

test('a file with one number too many isn\'t the release\'s', { skip }, () => {
  const check = (tag, apk) => bash('check-release-files.sh', [tag], { input: `RecompLauncher_${tag.slice(1)}_x64-setup.exe sha256:x\nRecompLauncher_${apk}_arm64.apk sha256:x\n`, env: { ...process.env, GH_TOKEN: '' } });
  assert.equal(check('v0.95.0-beta.3.1', '0.95.0-beta.3.1').status, 0);
  assert.match(check('v0.95.0-beta.3.1', '0.95.0-beta.3.1.1').stdout, /arm64\.apk is version 0\.95\.0-beta\.3\.1\.1, but/);
  assert.match(check('v0.95.0', '0.95.0.1').stdout, /arm64\.apk is version 0\.95\.0\.1, but/);
});

test('the files of a fix for a beta are taken, and the beta\'s own aren\'t', { skip }, () => {
  const files = (ver, arch) => [`RecompLauncher_${ver}_x64-setup.exe`, `RecompLauncher_${ver}_arm64.apk`, `recomplauncher-${arch}-1-x86_64.pkg.tar.zst`].map((f) => `${f} sha256:x\n`).join('');
  const check = (input) => bash('check-release-files.sh', ['v0.95.0-beta.3.1'], { input, env: { ...process.env, GH_TOKEN: '' } });
  const fix = check(files('0.95.0-beta.3.1', '0.95.0beta.3.1'));
  assert.equal(fix.status, 0, fix.stdout + fix.stderr);
  assert.equal(check(files('0.95.0-beta.3', '0.95.0beta.3')).status, 1);
});

test('the three files that carry the version agree', { skip }, () => {
  const ours = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
  const r = bash('check-source-versions.sh', [`v${ours}`]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a release whose Cargo.toml has the last version is refused', { skip }, () => {
  const d = folder();
  fs.mkdirSync(path.join(d, 'src-tauri'));
  for (const f of ['package.json', 'src-tauri/tauri.conf.json']) fs.writeFileSync(path.join(d, f), '{\n  "version": "0.95.0-beta.4",\n  "x": 1\n}\n');
  fs.writeFileSync(path.join(d, 'src-tauri/Cargo.toml'), '[package]\nversion = "0.95.0-beta.3"\n');
  const r = bash('check-source-versions.sh', ['v0.95.0-beta.4'], { cwd: d });
  fs.rmSync(d, { recursive: true, force: true });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /src-tauri\/Cargo\.toml says 0\.95\.0-beta\.3/);
});

test('the installer of 0.95.0-beta.3 isn\'t taken for 0.95.0', { skip }, () => {
  const d = folder();
  const exe = path.join(d, 'setup.exe');
  // Enough of a Windows program for the check: where its header is, and the version it names.
  const header = Buffer.alloc(0x400);
  header.writeUInt32LE(0x80, 0x3c);
  fs.writeFileSync(exe, Buffer.concat([header, Buffer.from('ProductVersion\0\x000.95.0-beta.3\0', 'utf16le')]));
  const check = (tag) => spawnSync('python3', [path.join(root, 'tools/check-installer.py'), tag, exe], { encoding: 'utf8' });
  const [own, other] = [check('v0.95.0-beta.3'), check('v0.95.0')];
  fs.rmSync(d, { recursive: true, force: true });
  assert.equal(own.status, 0, own.stdout + own.stderr);
  assert.equal(other.status, 1);
});

test('the Arch package\'s source has the build settings', { skip }, () => {
  const d = folder();
  const write = (f, text, mode) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), text, { mode }); };
  for (const f of ['tools/build-arch-package.sh', 'tools/release-version.sh', 'packaging/arch/PKGBUILD.in', '.cargo/config.toml']) write(f, fs.readFileSync(path.join(root, f)));
  write('src-tauri/tauri.conf.json', '{\n  "version": "0.95.0-beta.3.1",\n  "x": 1\n}\n');
  write('bin/makepkg', '#!/bin/sh\n', 0o755);
  spawnSync('git', ['init', '-q'], { cwd: d });
  const r = spawnSync('bash', ['tools/build-arch-package.sh'], { cwd: d, encoding: 'utf8', env: { ...process.env, PATH: `${d}/bin:${process.env.PATH}` } });
  const files = spawnSync('tar', ['-tzf', 'dist/arch/recomplauncher-source.tar.gz'], { cwd: d, encoding: 'utf8' }).stdout;
  fs.rmSync(d, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(files, /recomplauncher\/\.cargo\/config\.toml/);
});
