const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), phone = read('phone.js'), tv = read('tv.js');

// Support Us opens one address on our website, which sends people on to wherever we take support.
// That way it can change for everyone from the website, without a launcher update.
test('every Support Us button opens recomplauncher.com/support', () => {
  assert.match(app, /const SUPPORT = 'https:\/\/recomplauncher\.com\/support';/);
  // Desktop Settings and About.
  assert.match(app, /data-act="url" data-url="\$\{SUPPORT\}">\$\{HEART\}\$\{esc\(t\('Support Us'\)\)\}/);
  assert.equal((app.match(/data-x="support"/g) || []).length, 2);
  assert.match(app, /x\.dataset\.x === 'support'\) invoke\('open_url', \{ url: SUPPORT \}\)/);
  // The phone's Settings and side menu.
  assert.equal((phone.match(/data-act="support"/g) || []).length, 2);
  assert.match(phone, /case 'support': return invoke\('open_url', \{ url: SUPPORT \}\)/);
  // Big Picture: the Settings row, and the QR code's caption on About.
  assert.match(tv, /case 'support': sfx\('select'\); return invoke\('open_url', \{ url: SUPPORT \}\)/);
  assert.match(tv, /<img src="img\/qr-support\.svg" alt="">.*<span>recomplauncher\.com\/support<\/span>/);
});

test('no button names or links Ko-fi itself any more', () => {
  for (const [name, src] of [['app.js', app], ['phone.js', phone], ['tv.js', tv]]) {
    assert.doesNotMatch(src, /ko-?fi/i, name);
  }
  for (const f of fs.readdirSync(path.join(__dirname, '../ui/i18n'))) {
    const words = JSON.parse(read('i18n/' + f));
    assert.ok(!Object.keys(words).some((k) => /ko-?fi/i.test(k)), f);
    assert.ok(words['Help keep it running and growing'], f + ' has the new line');
  }
});

test('the QR code on Big Picture\'s About points at the same address', () => {
  // Version 3 (29 modules) with a 2-module white border: the address is too long for version 2.
  const svg = read('img/qr-support.svg');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 33 33" shape-rendering="crispEdges">/);
});
