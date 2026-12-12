// On a pre-release, the phone's top-left logo carries a Beta tag so players know it's an early build.
// A stable version shows none.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const pre = phone.match(/^ {2}const preTag = .*$/m)[0];
const tag = phone.match(/^ {2}const betaTag = .*$/m)[0];
const make = (version) => new Function('S', 't', 'esc', `${pre}\n${tag}\nreturn betaTag;`)({ version }, (s) => s, (s) => s);

test('a beta, alpha or release candidate shows Beta', () => {
  for (const v of ['0.95.0-beta.2', '1.0.0-rc.1', '0.96.0-alpha.3', '0.95.0-Beta.2']) assert.equal(make(v)(), '<span class="ph-betatag">Beta</span>', v);
});

test('a stable version, or none yet, shows nothing', () => {
  for (const v of ['0.95.0', '1.0.0', '', undefined, '0.95.0-betamax']) assert.equal(make(v)(), '', String(v));
});

test('it sits beside the logo at the top of Home, also before the games come in', () => {
  assert.match(phone, /alt="RecompLauncher" draggable="false">\$\{betaTag\(\)\}<span class="ph-grow">/);
  assert.match(phone, /<h1 class="ph-disp ph-vt">RecompLauncher\$\{betaTag\(\)\}<\/h1>/);
  assert.match(css, /\.ph-betatag\{/);
});
