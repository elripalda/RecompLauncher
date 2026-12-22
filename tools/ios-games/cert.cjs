// A certificate made up for the tests, in the form a player's own comes in (a .p12 with a password).
// A simulator takes what it signs: it asks nobody whether the certificate is Apple's.
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// dir: a folder for its files. Answers the .p12 in base64.
function certificate(dir, name, team, pass) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (end) => path.join(dir, `${name}.${end}`);
  // macOS's own openssl: a newer one writes a .p12 iOS can't open.
  const ssl = (...args) => execFileSync('/usr/bin/openssl', args, { stdio: 'pipe' });
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', file('key'), '-out', file('pem'), '-days', '300', '-subj', `/CN=Apple Development: Test (${team})/OU=${team}/O=Test/C=US`);
  ssl('pkcs12', '-export', '-in', file('pem'), '-inkey', file('key'), '-out', file('p12'), '-passout', `pass:${pass}`);
  return fs.readFileSync(file('p12')).toString('base64');
}

module.exports = { certificate };
