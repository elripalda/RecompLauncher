const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), phone = read('phone.js'), tv = read('tv.js');

// On the desktop and in the phone's Settings, Support Us is a page (support-page.test.cjs). Big Picture
// opens one address on our website, which can change for everyone without a launcher update.
test('Support Us opens recomplauncher.com/support in Big Picture', () => {
  assert.match(app, /const SUPPORT = 'https:\/\/recomplauncher\.com\/support';/);
  // The phone's own Big Picture view. Its Settings have a page for it (support-page.test.cjs).
  assert.equal((phone.match(/data-act="support"/g) || []).length, 1);
  assert.match(phone, /case 'support': return invoke\('open_url', \{ url: SUPPORT \}\)/);
  // Big Picture: the Settings row, and the QR code's caption on About.
  assert.match(tv, /case 'support': sfx\('select'\); return invoke\('open_url', \{ url: SUPPORT \}\)/);
  assert.match(tv, /<img src="img\/qr-support\.svg" alt="">.*<span>recomplauncher\.com\/support<\/span>/);
});

test('the Ko-fi address is never written into the launcher', () => {
  for (const f of ['app.js', 'support.js', 'phone.js', 'tv.js']) assert.doesNotMatch(read(f), /ko-fi\.com|patreon\.com/i, f);
});

test('the QR code on Big Picture\'s About points at the same address', () => {
  // Version 3 (29 modules) with a 2-module white border: the address is too long for version 2.
  const svg = read('img/qr-support.svg');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 33 33" shape-rendering="crispEdges">/);
});
