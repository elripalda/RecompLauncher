// The first start after an update. The game's setup step runs behind "Starting…"; the player only
// sees a window for a real build or an error, and only a question for an option the update added.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { updated } = require('./update-page.cjs');

const OPTION = { id: 'fsr', label: 'FSR 4', new: true, on: false };
const MISSING = { id: 'game', label: 'Your game', active: true, path: '' };

for (const bigPicture of [false, true]) {
  const where = bigPicture ? 'Big Picture' : 'the desktop';
  const open = (x) => updated({ bigPicture, ...x });

  test(`${where}: nothing to build, the game starts and nothing is shown`, async () => {
    const w = open();
    await w.play();
    await w.wait(300);
    assert.equal(w.says(), 'Starting…');
    await w.prints(0);
    await w.prints(1, 'Already built');
    await w.ends();
    assert.equal(w.builds(), 1);
    assert.equal(w.count('play'), 1);
    assert.deepEqual([w.windows, w.questions, w.toasts], [0, [], []]);
  });

  test(`${where}: a build minimized and opened again is the update's window, and still starts the game`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.1, 'Compiling');
    await w.prints(0.2, 'Compiling');
    await w.wait(1000);
    await (bigPicture ? w.pick(0) : w.press('up', 'hide'));
    assert.equal(w.isOpen(), false);
    await w.prints(0.3, 'Compiling');
    await w.change();
    assert.match(w.html, /Updating Game/);
    await w.ends();
    assert.equal(w.count('play'), 1);
  });

  test(`${where}: minimized while the launcher reads its state again, it's still the update's window`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.1, 'Compiling');
    await w.prints(0.2, 'Compiling');
    await w.wait(1000);
    await (bigPicture ? w.pick(0) : w.press('up', 'hide'));
    w.c.S.setupJobs = w.c.setupJobsRead({ g: { id: 'g', step: 'extras', pct: 0.1, copy: '/game.iso' } });
    await w.change();
    assert.match(w.html, /Updating Game/);
    await w.ends();
    assert.equal(w.count('play'), 1);
  });

  test(`${where}: the update's window says how long is left`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.1, 'Compiling');
    await w.prints(0.2, 'Compiling');
    await w.wait(1000);
    await w.prints(0.3, 'Compiling');
    await w.wait(60000);
    await w.prints(0.5, 'Linking');
    assert.match(w.html, /Linking · [^<]* left/);
  });

  test(`${where}: a copy that couldn't be read is taken out of its box, not built from again`, async () => {
    const w = open();
    await w.play();
    await w.event({ step: 'error', text: 'Couldn\'t read the disc image.', bad_copy: true });
    assert.match(w.html, /Try another copy/);
    await (bigPicture ? w.pick(0) : w.press('up', 'again'));
    assert.equal(w.stage(), 'steps');
    assert.equal(w.copyInBox(), '');
    assert.equal(w.builds(), 1);
  });

  test(`${where}: nor does the same file in the player's folders come back into the box`, async () => {
    const w = open();
    w.c.S.owned.g = { path: '/game.iso' };
    await w.play();
    await w.event({ step: 'error', text: 'Couldn\'t read the disc image.', bad_copy: true });
    await (bigPicture ? w.pick(0) : w.press('up', 'again'));
    assert.equal(w.copyInBox(), '');
  });

  test(`${where}: that same file chosen again goes in`, async () => {
    const w = open();
    await w.play();
    await w.event({ step: 'error', text: 'Couldn\'t read the disc image.', bad_copy: true });
    await (bigPicture ? w.pick(0) : w.press('up', 'again'));
    (bigPicture ? w.c.TS : w.c.SU).named.copy = '/game.iso';
    assert.equal(w.copyInBox(), '/game.iso');
  });

  test(`${where}: a check that takes three seconds still shows no window`, async () => {
    const w = open();
    await w.play();
    await w.prints(0);
    await w.prints(0.01, 'Checking your disc image');
    await w.wait(3000);
    assert.equal(w.says(), 'Starting…');
    await w.prints(1, 'Already built');
    await w.ends();
    assert.deepEqual([w.windows, w.count('play')], [0, 1]);
  });

  test(`${where}: a real build opens its window after a second, and the game starts at the end`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.01, 'Checking your disc image');
    await w.prints(0.02, 'Compiling');
    await w.wait(900);
    assert.equal(w.isOpen(), false);
    await w.wait(100);
    assert.equal(w.isOpen(), true);
    assert.match(w.html, /Compiling/);
    assert.equal(w.started(), false);
    await w.prints(0.6, 'Linking');
    await w.ends();
    assert.equal(w.isOpen(), false);
    assert.deepEqual([w.windows, w.builds(), w.count('play')], [1, 1, 1]);
  });

  test(`${where}: a build that starts after a long check opens its window at once`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.01, 'Checking your disc image');
    await w.wait(2000);
    assert.equal(w.isOpen(), false);
    await w.prints(0.05, 'Unpacking');
    assert.equal(w.isOpen(), true);
  });

  test(`${where}: a step that says nothing gets its window after five seconds`, async () => {
    const w = open();
    await w.play();
    await w.prints(0);
    await w.wait(4900);
    assert.equal(w.isOpen(), false);
    await w.wait(100);
    assert.equal(w.isOpen(), true);
  });

  test(`${where}: waiting for another game's build is shown after a second`, async () => {
    const w = open();
    await w.play();
    await w.event({ step: 'queued' });
    await w.wait(1000);
    assert.equal(w.isOpen(), true);
    assert.match(w.html, /Waiting for the build before it/);
  });

  test(`${where}: an error opens the window at once and says why`, async () => {
    const w = open();
    await w.play();
    await w.prints(0);
    await w.event({ step: 'error', text: 'Its setup step stopped with code 3.\nno space left' });
    assert.equal(w.stage(), 'error');
    assert.match(w.html, /no space left/);
    assert.deepEqual([w.windows, w.started(), w.says(), w.toasts], [1, false, 'Play', []]);
  });

  test(`${where}: a build the core won't start says why the same way`, async () => {
    const w = open({ refuses: 'There isn\'t enough free space.' });
    await w.play();
    assert.equal(w.stage(), 'error');
    assert.match(w.html, /enough free space/);
    assert.equal(w.started(), false);
    await w.wait(6000);
    assert.equal(w.windows, 1);
  });

  test(`${where}: cancelled, the game doesn't start and the next Play tries again`, async () => {
    const w = open({ answers: ['yes'] });
    await w.play();
    await w.prints(0.1);
    await w.prints(0.2);
    await w.wait(1000);
    await (bigPicture ? w.pick(1) : w.press('up', 'close'));
    if (bigPicture) await w.pick(1);
    assert.equal(w.count('setup_cancel'), 1);
    assert.deepEqual([w.isOpen(), w.started(), w.says()], [false, false, 'Play']);
    await w.play();
    assert.equal(w.builds(), 2);
  });

  test(`${where}: cancelled before it had a window, none opens and Play is there again`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.1);
    await w.prints(0.2);
    w.c.cancelSetup('g');
    // A line that was on its way already.
    await w.prints(0.3);
    assert.equal(w.says(), 'Play');
    await w.wait(6000);
    assert.deepEqual([w.windows, w.started(), w.toasts], [0, false, []]);
  });

  for (const refuses of ['', 'There isn\'t enough free space.']) {
    test(`${where}: cancelled before the core ${refuses ? 'refused' : 'took'} it, no window opens`, async () => {
      let answer;
      const w = open({ refuses, answersAfter: new Promise((done) => { answer = done; }) });
      await w.play();
      assert.equal(w.builds(), 1);
      w.c.cancelSetup('g');
      await w.settle();
      answer();
      await w.settle();
      await w.wait(6000);
      assert.deepEqual([w.windows, w.started(), w.says(), w.toasts], [0, false, 'Play', []]);
    });
  }

  // Change pressed while the step runs with no window.
  const changed = async (x) => {
    const w = open(x);
    await w.play();
    await w.prints(0.01, 'Checking your disc image');
    await w.change();
    assert.equal(w.isOpen(), true);
    return w;
  };
  // The game started once, its window is gone, and the core heard of one window, opened and closed.
  const startedFromIt = (w) => {
    assert.deepEqual([w.count('play'), w.builds(), w.count('setup_cancel')], [1, 1, 0]);
    assert.deepEqual([w.isOpen(), w.windows, w.toasts], [false, 1, []]);
    assert.deepEqual([w.count('setup_begin'), w.count('setup_end')], [1, 1]);
  };

  test(`${where}: the setup opened meanwhile and left open, the game starts at the end`, async () => {
    const w = await changed();
    await w.wait(9000);
    assert.deepEqual([w.isOpen(), w.toasts], [true, []]);
    await w.prints(1, 'Already built');
    await w.ends();
    startedFromIt(w);
  });

  test(`${where}: the setup opened meanwhile and the step soon over, the window goes and the game starts`, async () => {
    const w = await changed();
    await w.prints(1, 'Already built');
    await w.ends();
    startedFromIt(w);
    await w.wait(9000);
    startedFromIt(w);
  });

  test(`${where}: the setup opened before the core refused the build, it says why`, async () => {
    let answer;
    const w = open({ refuses: 'There isn\'t enough free space.', answersAfter: new Promise((done) => { answer = done; }) });
    await w.play();
    await w.change();
    answer();
    await w.settle();
    assert.equal(w.stage(), 'error');
    assert.match(w.html, /enough free space/);
    assert.deepEqual([w.windows, w.started(), w.opened], [1, false, []]);
  });

  test(`${where}: sent to the background it goes on, and Play brings the same build back`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.1);
    await w.prints(0.2, 'Compiling');
    await w.wait(1000);
    await (bigPicture ? w.pick(0) : w.press('up', 'hide'));
    assert.equal(w.isOpen(), false);
    await w.play();
    assert.equal(w.isOpen(), true);
    assert.match(w.html, /Compiling/);
    assert.equal(w.builds(), 1);
  });

  test(`${where}: a missing game file opens Easy Setup, and nothing is built`, async () => {
    const w = open({ setup: { inputs: [MISSING] } });
    await w.play();
    assert.deepEqual([w.opened, w.builds(), w.windows, w.started()], [['g'], 0, 0, false]);
  });

  test(`${where}: only an option the update added is asked about, then the step runs`, async () => {
    const w = open({ setup: { prepare_options: [OPTION, { id: 'hd', label: 'HD textures', on: true }] }, answers: ['on'] });
    await w.play();
    assert.deepEqual(w.questions.map((q) => q.title), ['New in Game: FSR 4']);
    assert.doesNotMatch(w.questions[0].text, /sets the game up again/);
    assert.equal(w.last('set_prepare_opts').opts.fsr, true);
    assert.equal(w.builds(), 1);
    await w.prints(1, 'Already built');
    await w.ends();
    assert.deepEqual([w.questions.length, w.windows, w.count('play')], [1, 0, 1]);
  });

  test(`${where}: the question closed, nothing is built and nothing starts`, async () => {
    const w = open({ setup: { prepare_options: [OPTION] } });
    await w.play();
    assert.deepEqual([w.questions.length, w.builds(), w.started(), w.says()], [1, 0, false, 'Play']);
  });

  test(`${where}: a new option it can't build without stays asked for`, async () => {
    const w = open({ setup: { prepare_options: [{ ...OPTION, required: true }] }, answers: ['off', 'on'] });
    await w.play();
    assert.equal(w.builds(), 0);
    assert.match(w.toasts[0], /Required/);
    await w.play();
    assert.equal(w.questions.length, 2);
    assert.equal(w.builds(), 1);
  });

  test(`${where}: back on an older release it goes the same way`, async () => {
    const w = open();
    Object.assign(w.c.S.library.g, { tag: 'v1', prev_tag: 'v2' });
    await w.play();
    await w.prints(1, 'Already built');
    await w.ends();
    assert.deepEqual([w.builds(), w.windows, w.count('play')], [1, 0, 1]);
  });

  test(`${where}: one game of a pack builds and starts as itself`, async () => {
    const w = open({ id: 'g--two', setup: { inputs: [{ ...MISSING, path: '/two.iso' }] } });
    await w.play();
    assert.equal(w.last('setup_inputs_run').id, 'g--two');
    await w.prints(1, 'Already built');
    await w.ends();
    assert.equal(w.last('play').id, 'g--two');
    assert.equal(w.windows, 0);
  });

  test(`${where}: a pack that builds as a whole shows that build for each of its games`, async () => {
    const w = open({ id: 'g--two' });
    w.c.S.setupJobs.g = { step: 'extras', extras: true };
    await w.play();
    assert.deepEqual([w.opened, w.builds(), w.started()], [['g--two'], 0, false]);
  });

  test(`${where}: pressed twice, it runs once`, async () => {
    const w = open();
    await w.play();
    await w.play();
    await w.prints(1, 'Already built');
    await w.ends();
    assert.deepEqual([w.builds(), w.count('play')], [1, 1]);
  });

  test(`${where}: while the step runs unseen, no page says the game is being set up`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.01);
    assert.deepEqual([w.says(), [...w.c.buildsNow()]], ['Play', []]);
    await w.prints(0.02);
    await w.wait(1000);
    assert.deepEqual([w.says(), [...w.c.buildsNow()]], ['settingup', ['g']]);
  });

  test(`${where}: an update the page didn't know of yet goes the same way`, async () => {
    const w = open();
    w.c.S.setup.g.status = { ready: true };
    await w.play();
    assert.equal(w.builds(), 1);
    await w.prints(1, 'Already built');
    await w.ends();
    assert.deepEqual([w.count('play'), w.windows], [2, 0]);
  });

  // The core marks a game set up before it says done, so this shouldn't happen. If it does, the
  // step must not run over and over with nothing on screen.
  test(`${where}: still due after its step ran unseen, it says so and doesn't run again`, async () => {
    const w = open();
    await w.play();
    await w.prints(1, 'Already built');
    await w.ends({ stillDue: true });
    assert.deepEqual([w.builds(), w.stage(), w.started(), w.windows], [1, 'error', false, 1]);
    assert.match(w.html, /Setup didn&#39;t finish/);
  });

  test(`${where}: still due after a build in its window, it says so and doesn't build again`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.1);
    await w.prints(0.2);
    await w.wait(1000);
    await w.ends({ stillDue: true });
    assert.deepEqual([w.builds(), w.stage(), w.started()], [1, 'error', false]);
  });

  test(`${where}: due again when the game starts, it says so and doesn't run again`, async () => {
    const w = open({ forgets: true });
    await w.play();
    await w.prints(1, 'Already built');
    await w.ends();
    assert.deepEqual([w.builds(), w.count('play'), w.stage()], [1, 1, 'error']);
  });

  test(`${where}: the page behind the build's window stays as it was`, async () => {
    const w = open();
    await w.play();
    await w.prints(0.1);
    await w.prints(0.2);
    await w.wait(1000);
    assert.deepEqual([w.isOpen(), w.draws], [true, 0]);
  });

  test(`${where}: another setup's window is up: that one first`, async () => {
    const w = open();
    Object.assign(bigPicture ? w.c.TS : w.c.SU, { id: 'other', el: {}, stage: 'run' });
    await w.play();
    assert.deepEqual([w.toasts, w.builds()], [['Finish the setup that\'s running first.'], 0]);
  });
}

// Play and the builds in the background go by the same answer.
const NEXT = [
  ['a game that isn\'t due', { status: { ready: true } }, ''],
  ['its copy is there', {}, 'quiet'],
  ['built from what it kept', { copy: null, kept: true }, 'quiet'],
  ['an option the update added', { prepare_options: [OPTION] }, 'ask'],
  ['a required option that\'s off', { prepare_options: [{ ...OPTION, new: false, required: true }] }, 'ask'],
  ['a file is missing', { inputs: [MISSING] }, 'easy'],
  ['an optional file is missing', { inputs: [{ ...MISSING, optional: true }] }, 'quiet'],
  ['no copy', { copy: null }, 'easy'],
];
for (const [what, setup, next] of NEXT) {
  test(`what comes next: ${what}`, () => {
    const w = updated({ setup });
    assert.equal(w.c.updateNext('g'), next);
    assert.equal(w.c.buildsQuietly('g'), next === 'quiet');
  });
}

test('a build in the background still takes the queue\'s way, with no window', async () => {
  const w = updated();
  w.c.S.buildQ = ['g'];
  await w.c.startNextBuild();
  await w.prints(0.1);
  await w.prints(0.2);
  await w.wait(6000);
  assert.deepEqual([w.builds(), w.windows, w.c.S.building], [1, 0, 'g']);
});
