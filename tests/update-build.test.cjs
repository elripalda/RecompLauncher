// An update that needs a new build (the setup status's `changed`): Play stays Play with a line under
// it, and opens the update window (update-build.js) instead of Easy Setup, desktop and Big Picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js'), tv = read('ui/tv.js'), upd = read('ui/update-build.js'), css = read('ui/app.css'), html = read('ui/index.html');
const line = (src, name) => src.match(new RegExp(`^const ${name} = [^\\n]*$`, 'm'))[0];
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
const esc = (s) => String(s);

// The two checks, on a game's setup status, for an Easy Setup game.
const checks = (status) => new Function('S', 'parentId', `${line(app, 'setupStatus')} ${line(app, 'easyNotReady')} ${line(app, 'updateBuildDue')} return { easyNotReady, updateBuildDue };`)({ easy: new Set(['g']), setup: { g: { status } } }, (id) => id);

test('an update that changed the setup step keeps Play and needs the update window', () => {
  const c = checks({ ready: false, reason: 'rebuild', detail: 'kept', changed: true });
  assert.equal(c.updateBuildDue('g'), true);
  assert.equal(c.easyNotReady('g'), false);
});

test('a game brought in by hand (not in the catalog\'s Easy Setup list) gets the update window too', () => {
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

test('the options the update added start as their developer set them', () => {
  assert.match(fn(upd, 'updateBuildModal'), /const updOpts = Object\.fromEntries\(newPrepOpts\(su\)\.map\(\(o\) => \[o\.id, !!o\.on\]\)\);/);
});

test('an unfinished build is still Easy Setup, not the update window', () => {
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

test('Play opens the update window, before asking about new options, and after the rebuild error too', () => {
  const play = fn(app, 'playGame');
  assert.ok(play.indexOf('updateBuildModal(id)') < play.indexOf('askNewOpts(id)'));
  assert.match(fn(app, 'askNewOpts'), /if \(updateBuildDue\(id\)\) return false;/);
  assert.match(fn(app, 'playGame2'), /if \(updateBuildDue\(id\)\) return updateBuildModal\(id\);/);
});

test('the window says what it builds from: what it kept, or the copy', () => {
  const lead = new Function('t', 'tf', 'verText', `${fn(upd, 'updLead')} return updLead;`)((s) => s, tf, (v) => v);
  const a = { name: 'Longshot' }, g = { tag: 'v3.3.0' };
  assert.equal(lead(a, { kept: true }, g), 'Longshot v3.3.0 needs a new build of the game. Your copy isn\'t needed: it\'s built again from what it kept last time.');
  assert.equal(lead(a, { kept: false }, g), 'Longshot v3.3.0 needs a new build of the game. It\'s built again from your copy.');
});

test('it runs Easy Setup\'s own setup, from what it kept or the copy, and starts the game when built', () => {
  assert.match(upd, /return suBegin\(su\.kept \? '' : \(su\.copy \|\| ''\), true\);/);
  assert.match(fn(upd, 'updDraw'), /if \(SU\.stage === 'ready'\) \{ closeSetup\(true\); return playGame\(id\); \}/);
  assert.match(fn(app, 'suDraw'), /if \(SU\.upd && updDraws\(\)\) return updDraw\(\);/);
  assert.match(html, /<script src="setup-steps\.js"><\/script>\n<script src="update-build\.js"><\/script>/);
});

test('minimizing it lets the build go on in the background; its X asks to cancel', () => {
  assert.match(upd, /case 'hide': return suBackground\(\);/);
  assert.match(fn(upd, 'updDraw'), /data-up="hide" aria-label="\$\{esc\(t\('Minimize'\)\)\}"/);
  assert.doesNotMatch(fn(upd, 'updDraw'), /class="btn" data-up="hide"|t\('Hide'\)/);
  assert.match(fn(app, 'suBackground'), /if \(upd\) return toast\(tf\('\{name\} keeps building in the background\.'/);
  assert.match(fn(app, 'closeSetup'), /tf\('Cancel setup for \{name\}\?'/);
  // Play again meanwhile shows that build, not a second one.
  assert.match(fn(upd, 'updateBuildModal'), /const job = S\.setupJobs && S\.setupJobs\[id\];/);
});

test('a build kept from the copy counts as set up for an option the update added', () => {
  const opts = new Function(`${['hasItsFiles', 'addedPrepOpts', 'newPrepOpts'].map((n) => fn(app, n)).join('\n')} return newPrepOpts;`)();
  const su = { kept: true, prepare_options: [{ id: 'fsr', new: true }, { id: 'hd', new: false }] };
  assert.deepEqual(opts(su).map((o) => o.id), ['fsr']);
});

test('Big Picture: Play says it in the menu, and builds on its own setup screen', () => {
  assert.match(tv, /run: \(\) => playGame\(id\), sub: updateBuildDue\(id\) \? t\('Needs a new build after the update'\) : ''/);
  assert.match(tv, /window\.tvUpdateBuild = tvUpdateBuild;/);
  assert.match(upd, /if \(document\.body\.classList\.contains\('tv-on'\) && window\.tvUpdateBuild\) return window\.tvUpdateBuild\(id\);/);
  assert.match(tv, /\} else if \(TS\.stage === 'ready' && TS\.upd\) \{/);
});

// Build Again After Updates in the window: the game's own setting, read for the recomp a game is in.
const autoRow = (S) => new Function('S', 't', 'esc', 'parentId', `${line(app, 'rebuildAll')} ${line(app, 'rebuildSkipped')} ${fn(app, 'buildsAfterUpdate')} ${fn(upd, 'updAutoRow')} return updAutoRow;`)(S, (s) => s, esc, (id) => (id === 'pack:g2' ? 'pack' : id));

test('the window\'s Build Again After Updates switch shows only for a game whose releases are built again', () => {
  assert.equal(autoRow({ settings: {}, library: { g: { rebuild_after_update: true } } })('g', { rebuilds: false }), '');
});

test('the window\'s switch shows the setting of the recomp a game is in', () => {
  const row = autoRow({ settings: {}, library: { pack: { rebuild_after_update: true } } })('pack:g2', { rebuilds: true });
  assert.match(row, /aria-checked="true"/);
  assert.match(row, /data-up="auto"/);
  assert.match(autoRow({ settings: {}, library: { pack: {} } })('pack:g2', { rebuilds: true }), /aria-checked="false"/);
});

test('the window\'s switch flips the recomp\'s setting and draws the window again', () => {
  assert.match(fn(upd, 'updAct'), /case 'auto': await toggleRebuildAfterUpdate\(parentId\(id\)\); return updDraw\(\);/);
});

// Big Picture's Finish the Update, run with the sheet's answers given in turn.
async function tvFinish(answers) {
  const src = tv.match(/^ {2}async function tvUpdateBuild\(id\) \{[^]*?^ {2}\}$/m)[0];
  const S = { setup: { 'pack:g2': { rebuilds: true, kept: true } }, library: { pack: {} } };
  const sheets = [], flips = [], heads = [];
  const win = { tvAsk: async (title, list, head) => { sheets.push(list); heads.push(head); const v = answers.shift(); return list.findIndex((x) => x.v === v); } };
  const deps = {
    S, TS: {}, TV: {}, window: win, t: (s) => s, tf, esc, byId: () => ({ name: 'G' }), updLead: () => 'G needs a new build.', newPrepOpts: () => [], parentId: () => 'pack',
    buildsAfterUpdate: () => !!S.library.pack.rebuild_after_update,
    toggleRebuildAfterUpdate: async (id) => { flips.push(id); S.library.pack.rebuild_after_update = !S.library.pack.rebuild_after_update; },
    prepBlocked: () => false, setupOpened: () => {}, closeSheet: () => {}, sfx: () => {}, tsBegin: () => {}, toast: () => {}, fail: () => {}, invoke: async () => null,
  };
  const run = new Function(...Object.keys(deps), `${src} return tvUpdateBuild;`)(...Object.values(deps));
  await run('pack:g2');
  return { sheets, flips, heads };
}

test('Big Picture: the switch flips the recomp\'s setting once, and keeps the focus after it flips', async () => {
  const { sheets, flips } = await tvFinish(['auto', 'build']);
  assert.deepEqual(flips, ['pack']);
  assert.equal(sheets.length, 2);
  const auto = (list) => list.find((x) => x.v === 'auto');
  assert.equal(auto(sheets[0]).tag, 'Off');
  assert.ok(!sheets[0].some((x) => x.focus));
  assert.equal(auto(sheets[1]).tag, 'On');
  assert.equal(auto(sheets[1]).focus, true);
});

test('Big Picture: the sheet starts on the item marked focus', () => {
  assert.match(tv, /const at = Math\.max\(0, items\.findIndex\(\(x\) => x\.focus\)\);\n {4}focus\(\$\(`\[data-sheet="\$\{at\}"\]`, el\), true\);/);
});

test('every new text is in every language', () => {
  const texts = ['Build Again After Updates', 'Next time, it builds in the background right after the update downloads.', 'On', 'Off','{name} {version} needs a new build of the game.', 'It\'s built again from your copy.', 'Building the game', 'The Update Didn\'t Finish',
    'Finish the Update', 'Your other choices stay as they were.', 'Your saves and settings stay as they are.', 'Ready to build.', 'Build Now',
    'The game starts when it\'s done.', 'Needs a new build after the update', '{name} keeps building in the background.'];
  const dir = path.join(__dirname, '../ui/i18n');
  // en-GB and fr-CA keep only what they say differently from English and French.
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json' && x !== 'fr-CA.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of texts) assert.ok(d[s], `${f}: ${s}`);
  }
});

test('Big Picture: the sheet says what the desktop window says', async () => {
  const { heads } = await tvFinish([null]);
  assert.match(heads[0], /<h3>Finish the Update<\/h3><p class="tv-sreq-p">G needs a new build\.<\/p><p class="tv-sreq-p">Your saves and settings stay as they are\.<\/p>/);
});
