// Report Wrong Game Info (issue #391): a game's Troubleshoot menu opens Report a Problem with the game
// picked and "Wrong game info" chosen, and the report carries the game's full id, what's wrong and
// the player's note, with no PC file, no logs and no account name.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const beta = fs.readFileSync(path.join(__dirname, '../ui/beta.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// beta.js in a page of its own: the form's box, the listeners it adds and what it sends.
function page() {
  const listeners = {}, sent = [], box = { innerHTML: '' };
  const c = vm.createContext({
    S: { library: { esr: { id: 'esr', name: 'Eternal Sonata' }, 'esr--ps3': { id: 'esr--ps3', name: 'Eternal Sonata (PS3)', _sub: true } }, account: { signedIn: true, user: { username: 'player1' } } },
    t: (s) => s, tf: (s) => s, N_: (s) => s, esc: (s) => String(s), verName: (v) => v, discordUrl: () => 'https://discord.gg/x',
    toast: () => {}, openSettings: () => {}, pluginNoReports: () => false,
    invoke: async (cmd, args) => { sent.push({ cmd, args }); return 'ok'; },
    document: {
      addEventListener: (k, f) => { listeners[k] = f; },
      querySelector: (q) => (q === '[data-fb]' ? box : null),
    },
  });
  c.window = c;
  vm.runInContext(beta, c);
  const click = (b, k) => {
    const el = { dataset: { b, k }, closest: (q) => (q === '[data-b]' || q.includes('.set-body') ? el : null), setAttribute: () => {}, parentElement: { children: [] } };
    listeners.click({ target: el });
  };
  return { c, sent, box, click };
}

// What the menu's 'report-info' action does, run as app.js writes it.
function openFromTroubleshoot(c, id) {
  const line = app.split('\n').find((l) => l.includes("case 'report-info':"));
  assert.ok(line, "app.js handles 'report-info'");
  vm.runInContext(`(function (id) { switch ('report-info') { ${line} } })`, c)(id);
}

const group = (title, body) => body;

test('the Troubleshoot menu has Report Wrong Game Info', () => {
  assert.match(app, /\{ act: 'report-info', id, label: t\('Report Wrong Game Info…'\)/);
});

test('opened from Troubleshoot, the form has the game picked and Wrong game info chosen', () => {
  const { c } = page();
  openFromTroubleshoot(c, 'esr--ps3');
  const html = c.reportSection(group);
  assert.equal(c.S.betaFb.kind, 'info');
  assert.equal(c.S.betaFb.game, 'esr--ps3');
  assert.match(html, /aria-checked="true" data-b="kind" data-k="info"/);
  assert.match(html, /<option value="esr--ps3" selected>/);
  assert.match(html, /data-b="what" data-k="console"/);
  assert.doesNotMatch(html, /data-b="attach"/, 'no PC file switch for a listing report');
  assert.doesNotMatch(html, /None, the launcher itself/);
});

test('what is sent carries the game, what was picked and the note, and nothing about the player', async () => {
  const { c, sent, click } = page();
  openFromTroubleshoot(c, 'esr--ps3');
  c.reportSection(group);
  click('what', 'console');
  c.S.betaFb.text = 'It shows Xbox 360, my copy is the PS3 one.';
  click('send');
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
  const { cmd, args } = sent[0];
  assert.equal(cmd, 'beta_feedback');
  assert.equal(args.kind, 'info');
  assert.equal(args.game, 'esr--ps3');
  assert.equal(args.what, 'console');
  assert.equal(args.message, 'It shows Xbox 360, my copy is the PS3 one.');
  assert.equal(args.attach, false);
  assert.equal(args.contact, null, 'the account name stays out');
});

test('nothing is sent until what is wrong is picked', async () => {
  const { c, sent, click } = page();
  openFromTroubleshoot(c, 'esr');
  c.reportSection(group);
  click('send');
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 0);
});

test('chosen in Settings with no game picked, no game is picked for the player', async () => {
  const { c, sent, box, click } = page();
  c.reportSection(group);
  click('kind', 'info');
  assert.equal(c.S.betaFb.game, '');
  assert.match(box.innerHTML, /<option value="" selected>Pick a game<\/option>/);
  click('what', 'console');
  click('send');
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 0, 'nothing is sent until a game is picked');
});

test('the note is optional', async () => {
  const { c, sent, click } = page();
  openFromTroubleshoot(c, 'esr');
  c.reportSection(group);
  click('what', 'art');
  click('send');
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].args.message, '');
});

test('a plain Report to RecompLauncher still opens as a bug with the game picked', () => {
  const { c } = page();
  c.S.reportGame = 'esr';
  c.reportSection(group);
  assert.equal(c.S.betaFb.kind, 'bug');
  assert.equal(c.S.betaFb.game, 'esr');
});
