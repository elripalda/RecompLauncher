// #773: a Linux or Mac build can come from a release of its own (the catalog's linux_tag and
// macos_tag). The game page and Big Picture show that release as the latest, the one the backend
// installs and offers (catalog_tag_for, offered_update in lib.rs), not the Windows one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

function fn(name) {
  const from = app.indexOf(`function ${name}(`);
  assert.ok(from >= 0, name);
  return app.slice(from, app.indexOf('\n}', from) + 2);
}
function line(start) {
  const from = app.indexOf(start);
  assert.ok(from >= 0, start);
  return app.slice(from, app.indexOf('\n', from));
}

function on(os) {
  const ctx = vm.createContext({ S: { os } });
  vm.runInContext([line('const relKey = '), line('const viaPx = '), fn('storeTag'), fn('storeVersion'), fn('latestRel')].join('\n'), ctx);
  return ctx;
}
const game = { id: 'g', tag: 'v1.0.2', version: '1.0.2', linux_tag: 'v0.5.0-ports-preview.3', macos_tag: 'v0.5.0-mac.1' };

test('Linux and Mac take their own release, Windows the list\'s', () => {
  assert.equal(on('linux').storeTag(game), 'v0.5.0-ports-preview.3');
  assert.equal(on('macos').storeTag(game), 'v0.5.0-mac.1');
  assert.equal(on('windows').storeTag(game), 'v1.0.2');
});

test('a game installed as a Windows build through Proton takes the Windows release', () => {
  assert.equal(on('linux').storeTag(game, { tag: 'v1.0.1', proton: true }), 'v1.0.2');
  assert.equal(on('linux').storeTag(game, { tag: 'v0.5.0-ports-preview.2', proton: false }), 'v0.5.0-ports-preview.3');
});

test('a blank own tag falls back to the list\'s', () => {
  const blank = { ...game, linux_tag: '  ', macos_tag: undefined };
  assert.equal(on('linux').storeTag(blank), 'v1.0.2');
  assert.equal(on('macos').storeTag(blank), 'v1.0.2');
  assert.equal(on('linux').storeTag({ id: 'g' }), '');
});

test('the version reads as the list\'s for its own release, by tag for a release of its own', () => {
  assert.equal(on('windows').storeVersion(game), '1.0.2');
  assert.equal(on('linux').storeVersion(game), 'v0.5.0-ports-preview.3');
  assert.equal(on('linux').storeVersion(game, { proton: true }), '1.0.2');
  assert.equal(on('linux').storeVersion({ ...game, linux_tag: '' }), '1.0.2');
  // No tag at all: the version, as before.
  assert.equal(on('linux').storeVersion({ id: 'g', version: '2.0' }), '2.0');
});

test('the Updates tab marks this system\'s release as Latest', () => {
  const list = [{ tag_name: 'v1.0.2' }, { tag_name: 'v0.5.0-ports-preview.3', prerelease: true }, { tag_name: 'v1.0.1' }];
  assert.equal(on('linux').latestRel(game, list), 'v0.5.0-ports-preview.3');
  assert.equal(on('linux').latestRel(game, list, { proton: true }), 'v1.0.2');
  assert.equal(on('windows').latestRel(game, list), 'v1.0.2');
});

test('the game page and Big Picture read the store\'s version through storeVersion', () => {
  assert.match(app, /ver = esc\(storeVersion\(a\) \|\| '—'\)/);
  assert.match(app, /\[t\('Latest version'\), verText\(storeVersion\(a, S\.library\[a\.id\]\)\)\]/);
  assert.match(app, /latestRel\(a, r\.list, inst\)/);
  assert.doesNotMatch(tv, /a\.version/);
});

test('no release is the latest in place of a store release that is gone', () => {
  const held = [{ tag_name: 'v2.2.0' }, { tag_name: 'v2.0.0' }];
  assert.equal(on('windows').latestRel({ tag: 'v2.1.0', version: '2.1.0' }, held), '');
});
