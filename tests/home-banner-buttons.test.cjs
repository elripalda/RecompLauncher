const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ADDED = require('./added-games.cjs');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const same = (x) => x;

// The real actions() and slideActs(), with stand-ins for what they ask about the game.
function banner(state, more = {}) {
  const env = {
    S: { library: {}, setup: {}, os: 'linux', setupJobs: {} },
    status: () => state, esc: same, t: same, tf: same, tn: same,
    canSetUpAgain: () => true, newPrepOpts: () => [], wantTag: () => '', wantCount: () => 0,
    isPackPage: () => false, isSaved: () => false, turnkey: () => false,
    easyNotReady: () => false, isServer: () => false, otherInstalled: () => ['other'],
    startingAttrs: () => '', playInside: (icon, word) => word,
    parentId: same, canCancel: () => true, canProton: () => false,
    canPause: () => true, progress: () => '<div class="prog"></div>',
    hasWindowsBuild: () => false, OS_NAME: {}, SAVE_ICON: () => '',
    MORE: '', PAUSE: '', XS: '', PLAY: '', DOWN: '', DISC_S: '', PLUS: '', FOLDER_OPEN: '', PICK_ICON: '',
    ...more,
  };
  const run = new Function(...Object.keys(env), `${ADDED} ${fn('actions')} ${fn('slideActs')} return { actions, slideActs };`);
  return run(...Object.values(env));
}
const acts = (html) => [...html.matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);

test('a banner game not in the Library shows Add to Library and Details only', () => {
  const { slideActs } = banner('get');
  assert.deepEqual(acts(slideActs({ id: 'g' })), ['addlib', 'open']);
});

test('a banner game in the Library, not installed, shows Install and Details only', () => {
  const { slideActs } = banner('get', { isSaved: () => true });
  assert.deepEqual(acts(slideActs({ id: 'g' })), ['install', 'open']);
});

test('an installed banner game shows Play without the other-version arrow, and Details', () => {
  const { slideActs } = banner('installed');
  assert.deepEqual(acts(slideActs({ id: 'g' })), ['play', 'open']);
});

test('a banner game with an update shows Update and Details only', () => {
  const { slideActs } = banner('update');
  assert.deepEqual(acts(slideActs({ id: 'g' })), ['install', 'open']);
});

test('a banner game that is downloading shows its progress and Details only', () => {
  const { slideActs } = banner('busy');
  const html = slideActs({ id: 'g' });
  assert.match(html, /class="prog"/);
  assert.deepEqual(acts(html), ['open']);
});

test('the game page keeps all its buttons', () => {
  const { actions } = banner('get');
  assert.deepEqual(acts(actions({ id: 'g' }, 'big')), ['addlib', 'have-it', 'menu']);
  const installed = banner('installed').actions;
  assert.deepEqual(acts(installed({ id: 'g' }, 'big')), ['play', 'play-pick', 'menu']);
});
