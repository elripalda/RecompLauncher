// The update window when the build it shows fails: pressed through its own click handler, with
// app.js's and setup-steps.js's real code behind it. It says why in the player's language, as Easy
// Setup does, and a file the setup step refused can be chosen again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { updated } = require('./update-page.cjs');

const STOPPED = 'Its setup step stopped with code 3.';
const REFUSED = `WRONG_INPUT|update|This is update 1.0, and it needs 1.2.\n${STOPPED}\nReading the update`;
const update = (x) => Object.assign({ id: 'update', label: 'The 1.2 update', role: 'update', file: true, active: true, path: '/old.nsp', extensions: ['nsp'] }, x);

// Play on the updated game, whose setup step then fails.
async function open({ inputs = [], words = {} } = {}) {
  const w = updated({ setup: { inputs }, words });
  await w.play();
  w.fails = (text) => w.event({ step: 'error', text });
  return w;
}

test('a setup program Windows Security stopped is said in words, not as its code', async () => {
  const w = await open();
  await w.fails('SETUP_BLOCKED');
  assert.match(w.html, /Windows Security stopped its setup program\./);
  assert.doesNotMatch(w.html, /SETUP_BLOCKED/);
});

test('a setup program Smart App Control blocked is named, not sent as its code', async () => {
  const w = await open();
  await w.fails('SETUP_UNSIGNED|prepare.exe');
  assert.match(w.html, /Smart App Control blocked prepare\.exe/);
  assert.match(w.html, /Ask the game&#39;s developer to sign it\./);
  assert.doesNotMatch(w.html, /SETUP_UNSIGNED/);
});

test('a blocked setup program gets Close, not Try Again', async () => {
  const w = await open();
  await w.fails('SETUP_BLOCKED');
  assert.match(w.html, /data-up="close">Close/);
  assert.doesNotMatch(w.html, /data-up="again"/);
});

test('a stopped step is said in the player\'s language, with its code', async () => {
  const w = await open({ words: { 'Its setup step stopped with code {code}.': 'Der Setup-Schritt endete mit Code {code}.' } });
  await w.fails(`${STOPPED}\nno space left`);
  assert.match(w.html, /<p class="su-err">Der Setup-Schritt endete mit Code 3\.<\/p>/);
});

test('what the step printed is in its own box, as it printed it', async () => {
  const w = await open();
  await w.fails(`${STOPPED}\nLinking\nno space left`);
  assert.match(w.html, /<pre class="su-tail">Linking\nno space left<\/pre>/);
});

test('any other reason is said in the player\'s language too', async () => {
  const w = await open({ words: { 'The game was removed during setup.': 'Das Spiel wurde entfernt.' } });
  await w.fails('The game was removed during setup.');
  assert.match(w.html, /Das Spiel wurde entfernt\./);
});

test('Copy puts the error on the clipboard', async () => {
  const w = await open();
  await w.fails(`${STOPPED}\nno space left`);
  await w.press('up', 'fail-copy');
  assert.equal(w.last('clip'), `Game · v2 · Linux · RecompLauncher 1.0\n${STOPPED}\nno space left`);
});

test('Open Full Log opens the game\'s setup log', async () => {
  const w = await open();
  await w.fails(`${STOPPED}\nno space left`);
  await w.press('up', 'fail-open');
  assert.equal(w.last('open_setup_log').id, 'g');
});

test('Try Again builds again, and a build that works then starts the game', async () => {
  const w = await open();
  await w.fails(STOPPED);
  await w.press('up', 'again');
  assert.equal(w.builds(), 2);
  assert.equal(w.small(), true);
  await w.ends();
  assert.equal(w.last('play').id, 'g');
  assert.equal(w.isOpen(), false);
});

test('a refused file with a row: its row is marked with the reason', async () => {
  const w = await open({ inputs: [update()] });
  await w.fails(REFUSED);
  assert.match(w.html, /<b>The 1\.2 update<\/b>/);
  assert.match(w.html, /old\.nsp/);
  assert.match(w.html, /<span class="ss-bad" role="alert">This is update 1\.0, and it needs 1\.2\.<\/span>/);
  assert.equal(w.small(), false);
});

test('another file chosen for it builds in the small window, and the game starts', async () => {
  const w = await open({ inputs: [update()] });
  await w.fails(REFUSED);
  await w.press('ss', 'file', 'update');
  assert.equal(w.last('setup_input_set').path, '/new.nsp');
  await w.press('ss', 'run');
  assert.equal(w.stage(), 'run');
  assert.equal(w.small(), true);
  await w.ends();
  assert.equal(w.last('play').id, 'g');
});

test('a refused file with no row: its name and the reason, without the code', async () => {
  const w = await open({ inputs: [update({ active: false })] });
  await w.fails(REFUSED);
  assert.match(w.html, /<b>The 1\.2 update<\/b><p class="su-err">This is update 1\.0, and it needs 1\.2\.<\/p>/);
  assert.doesNotMatch(w.html, /WRONG_INPUT/);
});

test('a refused file with no row: Choose Another… opens the files', async () => {
  const w = await open({ inputs: [update({ active: false })] });
  await w.fails(REFUSED);
  assert.match(w.html, /data-up="again">Choose Another…/);
  await w.press('up', 'again');
  assert.equal(w.stage(), 'steps');
  assert.match(w.html, /data-ss="file" data-input="game"/);
});

test('a copy that needs a plain one first gets that offer, not its code', async () => {
  const w = await open();
  await w.fails('CONVERT|This recomp reads plain files.');
  assert.match(w.html, /data-su="convert"/);
  assert.doesNotMatch(w.html, /CONVERT\|/);
});

test('Close after a failed build only closes, and the setup is read again', async () => {
  const w = await open();
  await w.fails('SETUP_BLOCKED');
  w.calls.length = 0;
  await w.press('up', 'close');
  assert.equal(w.isOpen(), false);
  assert.deepEqual(w.names().sort(), ['game_setup', 'setup_end']);
});

test('closed while choosing another file: the setup is read again once that pick is dropped', async () => {
  const w = await open({ inputs: [update()] });
  await w.fails(REFUSED);
  await w.press('ss', 'file', 'update');
  w.calls.length = 0;
  await w.press('su', 'close');
  assert.deepEqual(w.names(), ['setup_end', 'game_setup']);
});
