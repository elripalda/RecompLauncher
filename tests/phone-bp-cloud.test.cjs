// Big Picture on a phone has the same In Your Cloud list as the phone layout's Saves: every game in
// the account's cloud saves, its PC and phone copies tagged, opening the same sheet.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const bpSaves = phone.match(/^ {2}function bpSaves\(\) \{[\s\S]*?^ {2}\}$/m)[0];
const bpCloud = phone.match(/^ {2}function bpCloud\(\) \{[\s\S]*?^ {2}\}$/m)[0];

test('signed in, Saves lists the cloud in the phone layout\'s order', () => {
  assert.match(bpSaves, /const inCloud = acc\.signedIn \? bpCloud\(\) : '';/);
  assert.match(bpSaves, /\$\{list\}\$\{links\}\$\{known\.length \? inCloud \+ later : none \+ inCloud\}/);
  const phoneOrder = phone.match(/^ {2}function viewSaves\(/m) && /list \+ linkSec \+ \(known\.length \? cloud \+ later : \(canLink\.length \? '' : none\) \+ cloud\)/.test(phone);
  assert.ok(phoneOrder);
});

test('the rows come from the same list and open the same sheet', () => {
  assert.match(bpCloud, /^ {2}function bpCloud\(\) \{\n {4}cloudLoad\(false\);/);
  assert.match(bpCloud, /cloudGames\(r\)/);
  assert.match(bpCloud, /data-act="cloud-view" data-id="\$\{esc\(e\.id\)\}"/);
  assert.match(bpCloud, /<span class="ph-row ph-cltags">\$\{cloudTags\(e\)\}<\/span>/);
});

test('loading, nothing there and no connection each say so', () => {
  assert.match(bpCloud, /if \(!r\) return head \+ note\(`<span class="ph-spin"><\/span>/);
  assert.match(bpCloud, /r\.error \? t\('Can\\'t be reached right now'\) : t\('Nothing in the cloud yet'\)/);
});
