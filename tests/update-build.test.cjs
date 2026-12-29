// An update that came in since the game was set up (the setup status's `changed`): Play stays Play
// with a line under it, on the desktop and in Big Picture. What Play does then is in
// update-first-start.test.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js'), tv = read('ui/tv.js'), css = read('ui/app.css'), html = read('ui/index.html');
const line = (src, name) => src.match(new RegExp(`^const ${name} = [^\\n]*$`, 'm'))[0];
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
const esc = (s) => String(s);

// The two checks, on a game's setup status, for an Easy Setup game.
const checks = (status) => new Function('S', 'parentId', `${line(app, 'setupStatus')} ${line(app, 'easyNotReady')} ${line(app, 'updateBuildDue')} return { easyNotReady, updateBuildDue };`)({ easy: new Set(['g']), setup: { g: { status } } }, (id) => id);

test('an update that changed the setup step keeps Play and has its step run again', () => {
  const c = checks({ ready: false, reason: 'rebuild', detail: 'kept', changed: true });
  assert.equal(c.updateBuildDue('g'), true);
  assert.equal(c.easyNotReady('g'), false);
});

test('a game brought in by hand (not in the catalog\'s Easy Setup list) has its step run again too', () => {
  const c = new Function('S', `${line(app, 'setupStatus')} ${line(app, 'updateBuildDue')} return { updateBuildDue };`)({ easy: new Set(), setup: { g: { status: { ready: false, reason: 'rebuild', detail: 'kept', changed: true } } } });
  assert.equal(c.updateBuildDue('g'), true);
});

test('its copy rows say the copy isn\'t needed when it builds from what it kept, not to insert it', () => {
  const src = app.slice(app.indexOf('// Easy Setup\'s answer for a game, worked out by the core'), app.indexOf('// Turnkey:'));
  const S = { easy: new Set(['g']), library: { g: { name: 'G' } }, setup: { g: { needs: 'Your copy', copy: null, status: { ready: false, reason: 'rebuild', detail: 'kept', changed: true } } } };
  const c = new Function('S', 't', 'tf', 'byId', `${src} return { copyNotNeeded, copyGoneText };`)(S, (s) => s, tf, () => null);
  assert.equal(c.copyNotNeeded('g'), true);
  assert.equal(c.copyGoneText('g'), 'Your copy isn\'t needed: it\'s built again from what it kept last time.');
  // Built again from the copy: that copy is still asked for.
  S.setup.g.status = { ready: false, reason: 'rebuild', detail: '', changed: true };
  assert.equal(c.copyNotNeeded('g'), false);
  // Before You Play uses it.
  assert.match(fn(app, 'readyRows'), /\|\| copyNotNeeded\(id\)\)\);/);
});

test('an unfinished build is still Easy Setup, not the update\'s step', () => {
  const c = checks({ ready: false, reason: 'rebuild', detail: 'kept' });
  assert.equal(c.updateBuildDue('g'), false);
  assert.equal(c.easyNotReady('g'), true);
});

test('a game set up and ready needs neither', () => {
  const c = checks({ ready: true, reason: 'built' });
  assert.equal(c.updateBuildDue('g'), false);
  assert.equal(c.easyNotReady('g'), false);
});

test('the line hangs under Play on the game page only, and takes no room', () => {
  const src = app.match(/^const withBuildLine = [^]*?: html\);$/m)[0];
  const make = (due) => new Function('t', 'esc', 'updateBuildDue', `${src} return withBuildLine;`)((s) => s, esc, () => due);
  const play = '<button>Play</button>';
  assert.equal(make(true)({ id: 'g' }, 'big', play), `<span class="play-wrap">${play}<span class="play-line">Needs a new build after the update</span></span>`);
  assert.equal(make(true)({ id: 'g' }, 'sm', play), play);
  assert.equal(make(false)({ id: 'g' }, 'big', play), play);
  // Both of the installed game's Play buttons on the page carry it.
  const installed = app.match(/^ {4}case 'installed': return easyNotReady\(a\.id\)[^\n]*$/m)[0];
  assert.equal(installed.match(/withBuildLine\(a, size, play\('main'/g).length, 2);
  assert.match(css, /\.play-line\{position:absolute;/);
});

test('the update module loads after Easy Setup\'s steps, which it uses', () => {
  assert.match(html, /<script src="setup-steps\.js"><\/script>\n<script src="update-build\.js"><\/script>/);
});

test('a build kept from the copy counts as set up for an option the update added', () => {
  const opts = new Function(`${fn(app, 'newPrepOpts')} return newPrepOpts;`)();
  const su = { kept: true, prepare_options: [{ id: 'fsr', new: true }, { id: 'hd', new: false }] };
  assert.deepEqual(opts(su).map((o) => o.id), ['fsr']);
});

test('Big Picture: Play says it in the menu', () => {
  assert.match(tv, /run: \(\) => playGame\(id\), sub: updateBuildDue\(id\) \? t\('Needs a new build after the update'\) : ''/);
});

test('Big Picture: the sheet starts on the item marked focus', () => {
  assert.match(tv, /const at = Math\.max\(0, items\.findIndex\(\(x\) => x\.focus\)\);\n {4}focus\(\$\(`\[data-sheet="\$\{at\}"\]`, el\), true\);/);
});

test('every new text is in every language', () => {
  const texts = ['Build Again After Updates', 'Building the game', 'The Update Didn\'t Finish',
    'The game starts when it\'s done.', 'Needs a new build after the update', '{name} keeps building in the background.'];
  const dir = path.join(__dirname, '../ui/i18n');
  // en-GB and fr-CA keep only what they say differently from English and French.
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json' && x !== 'fr-CA.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of texts) assert.ok(d[s], `${f}: ${s}`);
  }
});
