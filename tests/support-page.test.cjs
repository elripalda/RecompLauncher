const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const src = read('support.js'), app = read('app.js');

// Runs the real support.js. What the launcher around it would do is recorded in `did`.
const DAY = 86400, HOUR = 3600;
const WALL = {
  patreon: 'https://p.example/us', kofi: 'https://k.example/us',
  tiers: { spark: [{ name: 'Spk' }], ultra: [{ name: 'Ult<b>', profile: 'u-1', avatar: 'a.webp' }] },
  kofiNames: [{ name: 'Tipper' }],
};
function load({ wall = WALL, tier = '', ui = {}, played = 6 * HOUR, os = 'windows', running = [], tv = false, scrim = false, roll = 0, at = 1e9, signedIn = !!tier, my } = {}) {
  const did = { asked: 0, went: [], modals: [], renders: 0 };
  const clock = { at };
  const heard = {};
  const c = vm.createContext({
    S: {
      view: 'support', os, running: new Set(running), library: { oot: { name: 'Ship', played_secs: played } }, settings: { ui: { ...ui } },
      account: signedIn ? { signedIn, quota: 600, user: { supporter: tier ? { tier } : null, patreon: my } } : { signedIn },
    },
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    fmtB: (n) => `${n} MB`, date: (ms) => `day ${ms / 1000 / DAY}`,
    media: (u) => `m/${u}`, SUPPORT: 'https://site.example/support', SITE: 'https://site.example',
    invoke: async (cmd) => {
      assert.equal(cmd, 'supporters');
      did.asked++;
      if (c.answer instanceof Error) throw c.answer;
      return c.answer;
    },
    loadAccount: async () => {}, render: () => { did.renders++; }, go: (v) => did.went.push(v),
    saveUi: async (patch) => { Object.assign(c.S.settings.ui, patch); },
    modal: (html, onPick) => did.modals.push({ html, onPick }),
    document: { body: { classList: { contains: (n) => n === 'tv-on' && tv } }, querySelector: () => (scrim ? {} : null) },
    Date: { now: () => clock.at * 1000 }, Math: Object.assign(Object.create(Math), { floor: Math.floor, random: () => roll }),
    addEventListener: (name, f) => { heard[name] = f; },
  });
  c.window = c;
  c.answer = wall;
  vm.runInContext(src, c);
  return { c, did, clock, heard };
}
const settle = () => new Promise((r) => setImmediate(r));
async function page(o) {
  const x = load(o);
  x.c.supportOpen();
  await settle();
  return { ...x, html: x.c.pageSupport() };
}
const button = (html, label) => html.match(new RegExp(`<button[^>]*>(?:<svg(?:(?!</svg>).)*</svg>)?${label}</button>`))?.[0];

test('the page has the four tiers, with Patreon and Ko-fi side by side at the top', async () => {
  const { html } = await page();
  assert.deepEqual([...html.matchAll(/class="spt-tier" data-tier="(\w+)"/g)].map((m) => m[1]), ['spark', 'boost', 'overdrive', 'ultra']);
  assert.match(button(html, 'Join on Patreon'), /data-url="https:\/\/p\.example\/us"/);
  assert.match(button(html, 'Tip on Ko-fi'), /data-url="https:\/\/k\.example\/us"/);
  for (const n of ['Spark', 'Boost', 'Overdrive', 'Ultra']) assert.ok(button(html, `Join ${n}`), n);
  assert.match(html, /How It Works/);
});

test('a supporter sees their tier, what it includes, and the tiers they can move up to', async () => {
  const { html } = await page({ tier: 'boost' });
  assert.match(html, /Boost Supporter/);
  assert.match(html, /data-act="spt-custom">Customize Your Profile</);
  assert.match(button(html, 'Included'), /disabled/);
  assert.ok(button(html, 'Manage on Patreon'));
  assert.match(button(html, 'Upgrade to Overdrive'), /pt-go/);
  assert.doesNotMatch(button(html, 'Upgrade to Ultra'), /pt-go/);
  assert.equal(button(html, 'Join on Patreon'), undefined);
  assert.ok(button(html, 'Tip on Ko-fi'));
});

test('the wall lists names by tier, highest first, then the Ko-fi names', async () => {
  const { html } = await page();
  assert.deepEqual([...html.matchAll(/class="spt-row" data-tier="(\w+)"/g)].map((m) => m[1]), ['ultra', 'spark', 'kofi']);
  assert.match(html, /data-act="spt-player" data-id="u-1"><i aria-hidden="true"><img src="m\/a\.webp"/);
  assert.match(html, /Ult&lt;b>/, 'a name is never read as markup');
  assert.match(html, /<span class="spt-who">.*?Tipper/);
});

test('the wall says when it is loading, empty or could not be loaded, and Try Again asks again', async () => {
  assert.match(load().c.pageSupport(), /Loading…/);
  assert.match((await page({ wall: { ...WALL, tiers: {}, kofiNames: [] } })).html, /Be the first name here\./);
  const x = await page({ wall: new Error('offline') });
  assert.match(x.html, /The names couldn't be loaded\./);
  // The buttons still lead somewhere: the website's own support page.
  assert.match(button(x.html, 'Join on Patreon'), /https:\/\/site\.example\/support/);
  x.c.answer = WALL;
  x.c.supportAgain();
  await settle();
  assert.match(x.c.pageSupport(), /Tipper/);
});

test('the names are asked for again when the page is opened later or come back to', async () => {
  const x = await page();
  x.c.supportOpen();
  await settle();
  assert.equal(x.did.asked, 1, 'not twice within a minute');
  x.clock.at += 61;
  x.c.answer = { ...WALL, kofiNames: [{ name: 'New Tipper' }] };
  x.heard.focus();
  await settle();
  assert.match(x.c.pageSupport(), /New Tipper/);
});

test('with Patreon switched off on the website, only Ko-fi and the names are left', async () => {
  const { html } = await page({ wall: { ...WALL, patreon: '' }, tier: 'boost' });
  assert.doesNotMatch(html, /spt-tiers|Patreon|Boost Supporter/);
  assert.ok(button(html, 'Tip on Ko-fi'));
  assert.match(html, /Tipper/);
});

const ask = async (o, secs = 2 * HOUR) => { const x = load(o); await x.c.supportPrompt('oot', secs); return x; };

test('the pop-up comes after a long session, names the game, and leads to the page', async () => {
  const { c, did } = await ask();
  assert.equal(did.modals.length, 1);
  assert.match(did.modals[0].html, /good time in Ship\..*\$3 a month/s);
  let closed = 0;
  did.modals[0].onPick({}, () => { closed++; });
  assert.equal(closed, 1);
  assert.deepEqual(did.went, ['support']);
  assert.equal(c.S.settings.ui.support_asked, 1e9);
});

test('the pop-up rests for 90 days, whatever was answered', async () => {
  const x = await ask();
  x.clock.at += 89 * DAY;
  await x.c.supportPrompt('oot', 3 * HOUR);
  assert.equal(x.did.modals.length, 1);
  x.clock.at += DAY;
  await x.c.supportPrompt('oot', 3 * HOUR);
  assert.equal(x.did.modals.length, 2);
});

test('most players are never picked, and that is only decided once', async () => {
  const x = await ask({ roll: 0.5 });
  assert.equal(x.did.modals.length, 0);
  assert.equal(x.c.S.settings.ui.support_pick, false);
  x.c.Math.random = () => 0;
  await x.c.supportPrompt('oot', 3 * HOUR);
  assert.equal(x.did.modals.length, 0);
});

test('the pop-up stays away when it should', async () => {
  const never = {
    'a short session': [{}, 2 * HOUR - 1],
    'little played in all': [{ played: 4 * HOUR }],
    'Support Us hidden in Settings': [{ ui: { hide_support: true } }],
    'a supporter': [{ tier: 'spark' }],
    'Android': [{ os: 'android' }],
    'Big Picture': [{ tv: true }],
    'another game running': [{ running: ['mm'] }],
    'a window open': [{ scrim: true }],
    'no answer from the website': [{ wall: new Error('offline') }],
    'Patreon switched off': [{ wall: { ...WALL, patreon: '' } }],
  };
  for (const [why, [o, secs]] of Object.entries(never)) assert.equal((await ask(o, secs)).did.modals.length, 0, why);
});

// One function of app.js, by name.
function fn(name) {
  const at = app.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  return app.slice(at, app.indexOf('\n}\n', at) + 3);
}

// Settings > Support Us, with the page's own helpers cut down to what the test reads.
async function settings(o) {
  const x = load(o);
  x.c.S.view = 'settings'; x.c.S.setTab = 'support';
  x.c.supportOpen();
  await settle();
  const row = (b, s, ctl) => `[${b}|${s}]${ctl}`;
  const group = (title, inner, extra = '') => `<h3>${title}</h3>${extra}${inner}`;
  const sw = (k, on) => `switch ${k} ${on ? 'on' : 'off'}`;
  return { ...x, html: x.c.supportSettings(group, row, sw) };
}

test('Settings shows the same tiers without the perks, and leads to the full page', async () => {
  const { html, did } = await settings();
  assert.deepEqual([...html.matchAll(/data-tier="(\w+)"/g)].map((m) => m[1]), ['spark', 'boost', 'overdrive', 'ultra']);
  assert.doesNotMatch(html, /Cloud Save Storage/);
  assert.match(html, /data-go="support">See the Full Page/);
  assert.match(html, /switch hide_support on/);
  assert.ok(did.renders > 0, 'the section is drawn again once the website has answered');
  assert.match((await settings({ ui: { hide_support: true } })).html, /switch hide_support off/);
});

test('Settings has the membership and the Patreon link of a supporter', async () => {
  const { html } = await settings({ tier: 'boost', my: { linked: true } });
  assert.match(html, /\[Boost Supporter\|/);
  assert.deepEqual([...html.matchAll(/>(Included|Manage|Upgrade)<\/button><\/div><\/section>/g)].map((m) => m[1]), ['Included', 'Manage', 'Upgrade', 'Upgrade']);
  assert.match(button(html, 'Manage Membership'), /https:\/\/p\.example\/us/);
  assert.match(html, /\[Patreon Connection\|Linked to your account/);
  assert.match(button(html.slice(html.indexOf('[Patreon Connection')), 'Manage'), /https:\/\/site\.example\/account/);
});

test('Settings says what the Patreon connection needs, for everyone else', async () => {
  const says = async (o) => (await settings(o)).html;
  const out = await says();
  assert.match(out, /Connection\|Sign in to link/);
  assert.match(out, /data-act="acc-signin"/);
  const not = await says({ signedIn: true, my: { linked: false } });
  assert.match(not, /Connection\|Link it once/);
  assert.ok(button(not, 'Link Patreon'));
  assert.match(await says({ signedIn: true, my: { linked: true } }), /Connection\|Your Patreon is linked\. Join a tier/);
  // An older answer from the website doesn't say whether it's linked, so the launcher doesn't either.
  assert.match(await says({ signedIn: true }), /Connection\|Link, change or remove it/);
});

test('a membership that ended says how long the cloud space stays, with a way to renew', async () => {
  const { html } = await settings({ signedIn: true, my: { linked: true, until: 20 * DAY, last: 'boost' } });
  assert.match(html, /\[Your Membership\|Your Patreon membership has ended\. You keep 600 MB of cloud saves until day 20,/);
  assert.ok(button(html, 'Renew On Patreon'));
});

test('with Patreon switched off, Settings has only Ko-fi and the switch', async () => {
  const { html } = await settings({ wall: { ...WALL, patreon: '' }, tier: 'boost' });
  assert.doesNotMatch(html, /spt-tier"|Patreon Connection|Manage Membership/);
  assert.match(html, /\[Tip on Ko-fi\|/);
  assert.match(html, /switch hide_support/);
});

// Support Us in the phone's Settings, with that page's rows cut down to what the test reads.
async function phonePage(o) {
  const x = load({ os: 'android', ...o });
  x.c.S.view = 'home';
  x.c.phoneSupport = () => true;
  x.c.supportOpen();
  await settle();
  return { ...x, html: x.c.supportPhone((key, title, body) => `{${key}}${body}`, (icon, title, sub, attr) => `[${title}|${sub}|${attr}]`) };
}

test('the phone has the tiers, the connection and the names in its Settings', async () => {
  const { html, did } = await phonePage({ tier: 'boost', my: { linked: true } });
  assert.deepEqual([...html.matchAll(/ph-press"[^>]*>(\w+)<\/button>/g)].map((m) => m[1]), ['Included', 'Manage', 'Upgrade', 'Upgrade']);
  assert.match(html, /\[Boost Supporter\|/);
  assert.match(html, /\[Patreon Connection\|Linked to your account[^|]*\|data-act="account-site"\]/);
  assert.match(html, /\[Tip on Ko-fi\|[^|]*\|data-act="url" data-url="https:\/\/k\.example\/us"\]/);
  assert.deepEqual([...html.matchAll(/ph-spwall" data-tier="(\w+)"/g)].map((m) => m[1]), ['ultra', 'spark', 'kofi']);
  assert.match(html, /Ult&lt;b>/);
  assert.ok(did.renders > 0, 'drawn again once the names are in');
  assert.match((await phonePage()).html, /\[Patreon Connection\|Sign in to link[^|]*\|data-act="signin"\]/);
});

test('the phone without Patreon, or without an answer, still has Ko-fi or a way on', async () => {
  const off = (await phonePage({ wall: { ...WALL, patreon: '' } })).html;
  assert.doesNotMatch(off, /sptiers|Patreon Connection/);
  assert.match(off, /\[Tip on Ko-fi\|/);
  const lost = (await phonePage({ wall: new Error('offline') })).html;
  assert.match(lost, /data-url="https:\/\/site\.example\/support"/);
  assert.match(lost, /The names couldn't be loaded\./);
});

// What afterStop does once a game has closed normally, 2.5 seconds later.
function closing(enjoy, asked) {
  const did = [];
  const c = vm.createContext({
    ENJOY: { asked }, enjoyDue: () => enjoy, enjoyAsk: () => did.push('enjoy'), p: { id: 'oot', secs: 9000 },
    supportPrompt: async (id, secs) => { did.push(`support ${id} ${secs}`); return true; },
  });
  const body = fn('afterStop');
  vm.runInContext(body.slice(body.indexOf('  setTimeout(() => {\n    if (enjoyDue())')).replace(/^ {2}setTimeout\(/, '(').replace(/, 2500\);\n}\n$/, ')();'), c);
  return { c, did };
}

test('a game that closed asks one thing at most: how it is going first, Support Us another time', async () => {
  assert.deepEqual(closing(true, false).did, ['enjoy']);
  assert.deepEqual(closing(false, true).did, []);
  const { c, did } = closing(false, false);
  assert.deepEqual(did, ['support oot 9000']);
  await settle();
  assert.equal(c.ENJOY.asked, true, 'and then the other question waits for another run of the launcher');
});

test('the Settings switch hides the sidebar button and stops the pop-up, and turns back on', async () => {
  const x = load();
  const ui = () => x.c.S.settings.ui;
  const side = new Set();
  Object.assign(x.c, { side, el: { dataset: { act: 'ui-toggle', k: 'hide_support' }, closest: () => null } });
  // The real click, and the real line that marks the page for the sidebar.
  vm.runInContext(fn('act'), x.c);
  const mark = app.match(/document\.body\.(classList\.toggle\('no-support-btn', !!ui\.hide_support\));/)[1];
  const flip = async () => {
    await vm.runInContext('act(el)', x.c);
    vm.runInContext(`{ const ui = S.settings.ui, classList = { toggle: (n, on) => (on ? side.add(n) : side.delete(n)) }; ${mark}; }`, x.c);
  };
  await flip();
  assert.equal(ui().hide_support, true);
  assert.ok(side.has('no-support-btn'));
  await x.c.supportPrompt('oot', 3 * HOUR);
  assert.equal(x.did.modals.length, 0);
  await flip();
  assert.equal(ui().hide_support, false);
  assert.ok(!side.has('no-support-btn'));
  await x.c.supportPrompt('oot', 3 * HOUR);
  assert.equal(x.did.modals.length, 1);
  assert.match(read('index.html'), /<button[^>]*class="nav[^"]*"[^>]*data-go="support"/);
  assert.match(read('app.css'), /body\.no-support-btn [^{]*\[data-go="support"\]\{display:none\}/);
});

test('nothing it puts on the page takes the name of a function app.js has', () => {
  const { c } = load();
  const names = Object.keys(c).filter((k) => /^(page)?support/i.test(k) && typeof c[k] === 'function');
  assert.ok(names.includes('supportPrompt') && names.includes('pageSupport'));
  for (const n of names) assert.doesNotMatch(app, new RegExp(`function ${n}\\(`), n);
});
