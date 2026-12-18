const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js'), more = read('more.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (src, name) => src.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);

test('cards show only Easy Setup and the versions count', () => {
  const poster = fn(app, 'poster');
  assert.doesNotMatch(poster, /deckb|stb|greatOnDeck|STATE_NAME/);
  const tvPoster = tv.match(/  function poster\(a, key, sub, rank, move, wide\) \{[^]*?\n  \}/)[0];
  assert.doesNotMatch(tvPoster, /deckb|stb|greatOnDeck|STATE_NAME/);
  assert.match(tvPoster, /easyTag\(a\) \? `<span class="tv-easyb\$\{vers \? ' ico' : ''\}"/);
  // The game page keeps the project's state and Great on Deck.
  assert.match(app, /const chips = \[quiet \? '' : sp, inst && setUpByYou\(id\) \? setUpByYouPill\(id\) : easyTag\(a\)/);
  assert.match(tv, /\$\{deckChip\}\$\{stChip\}/);
});

test('reports need an account: signed out, the sign-in prompt instead of a question or an error', () => {
  const ask = fn(more, 'askRun');
  assert.match(ask, /if \(!signedIn\(\)\) return asked_for \? signInToReport\(\) : undefined;/);
  assert.match(fn(more, 'reviewDialog'), /const sn = needSignIn\(ex\);\n\s*if \(sn != null\) \{ delete s\.dataset\.busy; close\(\); return signInToReport\(\); \}/);
  assert.match(ask, /Your name isn\\'t shown with your review\./);
  const c = vm.createContext({});
  vm.runInContext(more.match(/^const needSignIn = .*$/m)[0] + '\nglobalThis.needSignIn = needSignIn;', c);
  assert.equal(c.needSignIn(new Error('NEED_SIGNIN|Sign in first.')), 'Sign in first.');
  assert.equal(c.needSignIn(new Error('Something else')), null);
});

test('files from before get no Use Them Again line', () => {
  const { stepsContext } = require('./steps-context.cjs');
  const c = stepsContext();
  const su = (x) => Object.assign({ needs: 'x', kind: '', inputs: [{ id: 'base', label: 'Base', role: 'game', file: true, active: true, path: null }], prepare_options: [] }, x);
  assert.doesNotMatch(c.stepsView('h', su({ inputs_ready: false }), {}, { name: 'H' }), /Set up before with|data-ss="relink"/);
});

test('players can be asked where each game goes, Easy Setup games too', () => {
  assert.match(fn(app, 'startInstall'), /\|\| \(S\.settings\.ui \|\| \{\}\)\.ask_where\)\) \{/);
  assert.match(app, /sw\('ask_where', ui\.ask_where, t\('Ask Where to Install'\), 'ui-toggle'\)/);
  assert.match(fn(app, 'locationModal'), /data-ask-where/);
});
