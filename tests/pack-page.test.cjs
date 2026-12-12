// A pack's page (a release that carries several games), on the desktop and in Big Picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const same = (x) => x;

// The real actions(), with stand-ins for what it asks about the game. `pack`: isPackPage's answer.
function actionsFor(state, { pack = true, installed = false, ...more } = {}) {
  const env = {
    S: { library: installed ? { p: {} } : {}, setup: {}, os: 'linux', setupJobs: {}, jobs: {} },
    status: () => state, esc: same, t: same, tf: same, tn: same,
    canSetUpAgain: () => false, newPrepOpts: () => [], wantTag: () => '', wantCount: () => 0,
    isPackPage: () => pack, isSaved: () => false, turnkey: () => false, needsSetup: () => false,
    easyNotReady: () => false, isServer: () => false, otherInstalled: () => [],
    withBuildLine: (a, size, html) => html, canPause: () => true, progress: () => '<div class="prog"></div>',
    hasWindowsBuild: () => false, OS_NAME: {}, SAVE_ICON: () => '',
    MORE: '', PAUSE: '', XS: '', PLAY: '', DOWN: '[down]', DISC_S: '', PLUS: '', WRENCH: '', FOLDER_OPEN: '', PICK_ICON: '[grid]', CHECK: '[check]',
    ...more,
  };
  const run = new Function(...Object.keys(env), `${fn('actions')} return actions;`);
  return run(...Object.values(env));
}
const main = (html) => (html.match(/<button type="button" class="btn big main"[^>]*data-act="([^"]+)"[^>]*>([^<]*)<\/button>/) || []).slice(1);

test('an installed pack\'s page: its main button says it\'s installed and still chooses a game', () => {
  const actions = actionsFor('installed', { installed: true });
  assert.deepEqual(main(actions({ id: 'p' })), ['pick-game', '[check]Installed · Choose a Game']);
  assert.deepEqual(main(actionsFor('update', { installed: true })({ id: 'p' })), ['pick-game', '[check]Installed · Choose a Game'], 'with an update too, Update stays beside it');
});

test('on Home\'s banner an installed pack keeps Choose a Game, which opens its page', () => {
  const actions = actionsFor('installed', { installed: true });
  assert.match(actions({ id: 'p' }, 'big', { lone: true }), /data-act="pick-game"[^>]*>\[grid\]Choose a Game</);
});

test('a single game keeps its own buttons', () => {
  const actions = actionsFor('installed', { pack: false, installed: true });
  assert.doesNotMatch(actions({ id: 'p' }), /Choose a Game/);
});

test('a pack that isn\'t installed: Install is its only main button, saved or not', () => {
  for (const isSaved of [() => false, () => true]) {
    const html = actionsFor('get', { isSaved })({ id: 'p' });
    assert.deepEqual(main(html), ['install', '[down]Install']);
    assert.doesNotMatch(html, /pick-game|addlib|have-it|setupreq/, 'no Choose a Game, Add to Library or Locate Installed beside it');
  }
});

test('a pack that isn\'t installed keeps its games listed under the button, which Choose a Game used to point at', () => {
  const box = fn('includesBox');
  assert.doesNotMatch(box, /S\.library|status\(/, 'the list shows whether it\'s installed or not');
  assert.match(fn('pageGame'), /\$\{includesBox\(a\)\}/);
});

test('a pack on its way shows its download, never Install again; a soon or unbuilt pack keeps its old button', () => {
  assert.match(actionsFor('busy')({ id: 'p' }), /class="prog"/);
  assert.doesNotMatch(actionsFor('busy')({ id: 'p' }), /data-act="install"/);
  assert.match(actionsFor('paused')({ id: 'p' }), /class="prog"/);
  assert.match(actionsFor('nobuild')({ id: 'p' }), /data-act="pick-game"/);
});

test('on Home\'s banner a pack that isn\'t installed keeps Choose a Game, which opens its page', () => {
  assert.match(actionsFor('get')({ id: 'p' }, 'big', { lone: true }), /data-act="pick-game"/);
});

test('Big Picture: a pack that isn\'t installed installs from its main button; its games stay in the row below', () => {
  assert.match(tv, /if \(key === 'g-main' && isPackPage\(a\) && st === 'get'\) return btn\(key, 'install', esc\(t\('Install'\)\), \{ cls: 'main', id, g: 'a' \}\);/);
  assert.match(tv, /const inc = a\.parent \? \[\] : gamesOf\(a\.id, a\)/, 'the Includes row doesn\'t ask whether it\'s installed');
  assert.match(tv, /case 'install': sfx\('select'\); return startInstall\(id\)/);
  assert.match(app.match(/^async function startInstall\([^]*?^}/m)[0], /if \(!\(await confirmPack\(id, pack\)\)\) return;/, 'it asks first, naming the pack');
});

test('a pack\'s games on its page carry no Installed label; their other labels, and every other row\'s, stay', () => {
  assert.match(fn('poster'), /: st === 'installed' && !mine && !inPack \? `<span class="badge tl">\$\{esc\(t\('Installed'\)\)\}<\/span>`/);
  assert.match(fn('poster'), /: st === 'update' \? `<span class="badge tr">/, 'Update is checked before it, for every tile');
  assert.match(fn('tile'), /poster\(a, opts\.mine, opts\.inst, opts\.wide, opts\.w, opts\.rank, opts\.move, opts\.inPack\)/);
  assert.match(fn('includesBox'), /tile\(x, \{ quick: true, inPack: true \}\)/);
  assert.equal((app.match(/inPack: true/g) || []).length, 1, 'only the pack page\'s Includes');
});

test('Big Picture: the same button text, and no Installed label in the pack\'s Includes row', () => {
  assert.match(tv, /btn\(key, 'pickgame', esc\(S\.library\[id\] \? t\('Installed · Choose a Game'\) : t\('Choose a Game'\)\)/);
  assert.match(tv, /st === 'installed' && TV\.view !== 'library' && !String\(key\)\.startsWith\('c:'\) && !String\(key\)\.startsWith\('inc:'\) \?/);
  assert.match(tv, /poster\(x, 'inc:' \+ x\.id\)/, 'the Includes row\'s keys start with inc:');
});

test('the new button text is one fixed text, in every language file', () => {
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(d['Installed · Choose a Game'], `${f} has it`);
    assert.ok(d['Choose a Game'], `${f} has Choose a Game`);
  }
});
