// Settings > Account: the player card is a box of its own. It sat inside the section's box with
// the buttons, which read as a box in a box. Now the card is right in the section and the buttons
// sit under it, outside any box. accountSection runs here with stand-ins for what it calls.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'ui/account.js'), 'utf8');
const body = src.match(/^function accountSection\(group, row\) \{[\s\S]*?^\}$/m)[0];

const SIGNED_IN = { signedIn: true, user: { username: 'Ruben' }, used: 0, quota: 300 * 1024 * 1024 };
const CARD = { user: { username: 'Ruben' } };

// The Account group's HTML, as Settings draws it (the groups after it are left out).
function accountGroup(account, card) {
  const stubs = {
    S: { account, settings: { ui: {} } },
    SITE: 'https://recomplauncher.com',
    CLOUD_ICON: '<svg></svg>',
    window: {},
    t: (s) => s,
    tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]),
    esc: (s) => String(s),
    myCard: () => card,
    pfCard: () => '<div class="pf-card"><div class="pf-hero"></div></div>',
    avatar: () => '<img alt="">',
    pfSettings: () => '',
    fmtB: (n) => `${n} B`,
    deviceNameRow: () => '',
  };
  const names = Object.keys(stubs);
  const accountSection = new Function(...names, `${body} return accountSection;`)(...names.map((k) => stubs[k]));
  // Settings' own group: a heading, then a box holding what it's given.
  const group = (title, inner) => `<section class="set-group"><div class="set-gh"><h3>${title}</h3></div><div class="card">${inner}</div></section>`;
  const html = accountSection(group, () => '');
  return html.slice(0, html.indexOf('</section>') + '</section>'.length);
}

// How many boxes deep the first element with this class is, inside its section: 0 is right in the
// section, 1 is inside a box in it.
function depth(html, cls) {
  const at = html.indexOf(`class="${cls}`);
  assert.ok(at > 0, `${cls} is shown`);
  const head = '</h3></div>';
  const before = html.slice(html.indexOf(head) + head.length, at);
  const opened = (before.match(/<div/g) || []).length, closed = (before.match(/<\/div>/g) || []).length;
  return opened - closed - 1;
}

test('with a player card, the card is the box and the buttons sit under it', () => {
  const html = accountGroup(SIGNED_IN, CARD);
  assert.equal(depth(html, 'pf-card'), 0);
  assert.equal(depth(html, 'acts grid2 acc-acts'), 0);
  assert.ok(html.indexOf('pf-card') < html.indexOf('acc-acts'));
  assert.doesNotMatch(html, /class="card"/);
});

test('with the website out of reach, the line saying so has its own box under the card', () => {
  const html = accountGroup({ ...SIGNED_IN, offline: true, why: 'recomplauncher.com was slow or busy' }, CARD);
  assert.equal(depth(html, 'pf-card'), 0);
  assert.equal(depth(html, 'acc-me'), 1);
  assert.equal(depth(html, 'acts grid2 acc-acts'), 0);
  assert.match(html, /The website can't be reached right now[\s\S]*data-act="acc-retry"/);
  assert.ok(html.indexOf('pf-card') < html.indexOf('acc-me') && html.indexOf('acc-me') < html.indexOf('acc-acts'));
});

test('without a player card, the account line has the box and the buttons sit under it', () => {
  const html = accountGroup(SIGNED_IN, null);
  assert.equal(depth(html, 'acc-me'), 1);
  assert.equal(depth(html, 'acts grid2 acc-acts'), 0);
  assert.match(html, /<b>Ruben<\/b>/);
});

test('signed out, Create an Account and Sign In stay in the box', () => {
  const html = accountGroup({ signedIn: false }, null);
  assert.equal(depth(html, 'acts grid2 acc-acts'), 1);
  assert.match(html, /data-act="acc-signin"/);
});
