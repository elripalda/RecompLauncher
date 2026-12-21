// The iPhone simulator tour's driver (tools/ios-sim/tour.cjs), run from start to end against
// stand-ins for the Mac's commands and for the app (tests/ios-sim): what it leaves behind, and
// that one simulator going wrong neither stops the others nor goes unnoticed.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const tour = require('../tools/ios-sim/tour.cjs');

const ROOT = path.join(__dirname, '..');
// The stand-ins are scripts on the PATH, which Windows can't start by name. The tour itself only
// ever runs on a Mac.
const skip = process.platform === 'win32' ? 'the stand-in commands are scripts' : false;

const phone = (name) => ({ name, identifier: 'type.' + name.replace(/\W+/g, '-'), productFamily: 'iPhone' });
const RUNTIMES = { runtimes: [{ name: 'iOS 26.2', version: '26.2', identifier: 'runtime.iOS-26-2', isAvailable: true, platform: 'iOS', supportedDeviceTypes: [phone('iPhone 17'), phone('iPhone SE (3rd generation)'), phone('iPhone 17 Pro Max'), { name: 'iPad (A16)', identifier: 'type.iPad-A16', productFamily: 'iPad' }] }] };

const freePort = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

// One whole run. `how` says which simulators' apps go wrong (tests/ios-sim/bin/xcrun); `hurry`
// is how much shorter than on a Mac the driver's waits are.
async function run(t, how, devices, hurry = 4) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-sim-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sim = path.join(dir, 'sim'), app = path.join(dir, 'RecompLauncher.app'), out = path.join(dir, 'out');
  const data = path.join(sim, 'container', 'Library', 'Application Support', 'com.recomplauncher.app');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(data, 'launcher-trail.log'), 'RecompLauncher started\nTest control: on\n');
  fs.writeFileSync(path.join(app, 'Info.plist'), JSON.stringify({ CFBundleIdentifier: 'com.recomplauncher.app', CFBundleExecutable: 'RecompLauncher', CFBundleShortVersionString: '0.95.0', MinimumOSVersion: '14.0', DTSDKName: 'iphonesimulator26.2', DTXcode: '2630' }));
  fs.writeFileSync(path.join(sim, 'runtimes.json'), JSON.stringify(RUNTIMES));
  fs.writeFileSync(path.join(sim, 'devicetypes.json'), JSON.stringify({ devicetypes: [] }));
  fs.writeFileSync(path.join(sim, 'how.json'), JSON.stringify(how));
  const env = Object.assign({}, process.env, { PATH: path.join(__dirname, 'ios-sim', 'bin') + path.delimiter + process.env.PATH, FAKE_SIM_DIR: sim, TOUR_PORT: String(await freePort()), TOUR_HURRY: String(hurry), TOUR_SHA: 'abc1234', TOUR_IMAGE: 'macos-15', HOME: dir });
  const args = [path.join(ROOT, 'tools/ios-sim/tour.cjs'), '--app', app, '--out', out, '--devices', devices];
  const done = await new Promise((ok) => execFile(process.execPath, args, { env, encoding: 'utf8', timeout: 120000 }, (err, stdout, stderr) => ok({ stdout, stderr, status: err ? err.code : 0 })));
  const read = (f) => fs.readFileSync(path.join(out, f), 'utf8');
  const summary = fs.existsSync(path.join(out, 'summary.json')) ? JSON.parse(read('summary.json')) : null;
  return { dir, out, read, summary, log: done.stdout + done.stderr, code: done.status, calls: fs.readFileSync(path.join(sim, 'calls.txt'), 'utf8') };
}

const stepsOf = (r, name) => r.summary.results.find((x) => x.name === name).steps;

// Each run has a folder and a port of its own, so they don't wait for one another.
describe('the tour, run against the stand-ins', { concurrency: true }, () => {
  test('a tour that goes well: every screen has its picture, the logs are kept, and it ends with 0', { skip }, async (t) => {
    const r = await run(t, {}, 'iPhone 17');
    assert.equal(r.code, 0, r.log);
    const steps = stepsOf(r, 'iPhone 17');
    // The picture a second into the start-up is only there when the start-up took that long.
    const names = steps.map((s) => s.step).filter((n) => n !== 'boot-1s');
    assert.deepEqual(names, ['boot-first', 'boot-loading', 'booted', 'home', 'home-scrolled', 'catalog', 'game', 'get-sheet', 'library', 'achievements', 'settings', 'settings-look', 'settings-about', 'search', 'search-results', 'home-landscape', 'big-picture']);
    // Each step's picture is there, numbered in the order it was taken.
    for (const s of steps) assert.ok(fs.existsSync(path.join(r.out, 'iphone-17', s.file)), s.step);
    const home = steps.find((s) => s.step === 'home').file;
    assert.match(home, /^0\d-home\.jpg$/);
    assert.ok(fs.existsSync(path.join(r.out, 'iphone-17', home.replace('.jpg', '-full.jpg'))));
    // A step the build can't do yet is said, not failed.
    assert.equal(steps.find((s) => s.step === 'home-landscape').result, 'SKIPPED');
    assert.ok(steps.filter((s) => s.step !== 'home-landscape').every((s) => s.result === 'OK'));
    // Search looks for the first letters of the game that was opened.
    assert.match(steps.find((s) => s.step === 'search-results').note, /word: son/);
    assert.match(r.read('iphone-17/launcher-trail.txt'), /Test control: on/);
    assert.match(r.read('iphone-17/page-console.txt'), /warn: a picture was slow/);
    assert.equal(JSON.parse(r.read('iphone-17/facts.json')).innerWidth, 393);
    assert.equal(r.read('iphone-17/boot.mov'), 'a film');
    assert.ok(fs.readdirSync(path.join(r.out, 'iphone-17', 'boot-frames')).length > 0);
    assert.match(r.read('index.md'), /1 of 1 simulators passed/);
    assert.equal(r.read('result.txt'), '1 of 1 simulators passed\n');
    // What the job's log says, a line for each thing.
    assert.match(r.log, /^CHOSEN asked \| iPhone 17 \| iOS 26\.2 \| 393x852 points/m);
    assert.match(r.log, /^STEP iPhone 17 \| catalog \| OK \| 0\d-catalog\.jpg \| games: 40$/m);
    assert.match(r.log, /^JSLOG iPhone 17 \| warn \| a picture was slow$/m);
    assert.match(r.log, /^RESULT iPhone 17 \| OK \|/m);
  });

  test('the simulator is made dark with a clean status bar, given the app, and cleared away', { skip }, async (t) => {
    const r = await run(t, {}, 'iPhone 17');
    const calls = r.calls.split('\n');
    const at = (start) => calls.findIndex((c) => c.startsWith(start));
    const order = ['create tour-iphone-17 type.iPhone-17 runtime.iOS-26-2', 'boot FAKE-', 'bootstatus FAKE-', 'ui FAKE-tour-iphone-17 appearance dark', 'status_bar FAKE-tour-iphone-17 override --time 9:41', 'install FAKE-', 'launch --console-pty --terminate-running-process FAKE-tour-iphone-17 com.recomplauncher.app', 'terminate FAKE-', 'shutdown FAKE-', 'delete FAKE-'].map(at);
    assert.ok(order.every((n) => n >= 0), r.calls);
    assert.deepEqual(order, order.slice().sort((a, b) => a - b));
  });

  test('an app that closes at once: its simulator fails with a picture, and the next one still has its tour', { skip }, async (t) => {
    const r = await run(t, { 'FAKE-tour-iphone-17': 'dies' }, 'iPhone 17,iPad (A16)');
    assert.equal(r.code, 1, r.log);
    const dead = stepsOf(r, 'iPhone 17');
    const last = dead[dead.length - 1];
    assert.equal(last.step, 'boot-timeout');
    assert.equal(last.result, 'FAILED');
    assert.match(last.note, /the app closed by itself/);
    assert.ok(fs.existsSync(path.join(r.out, 'iphone-17', last.file)));
    assert.ok(stepsOf(r, 'iPad (A16)').some((s) => s.step === 'big-picture' && s.result === 'OK'));
    assert.equal(r.read('result.txt'), '1 of 2 simulators passed (failed: iPhone 17)\n');
    assert.match(r.log, /^::error title=iOS simulator \(iPhone 17\)::the app closed by itself/m);
    assert.match(r.log, /^RESULT iPad \(A16\) \| OK \|/m);
  });

  test('an app stuck on its start-up screen: given up on, with what its page had on screen and two pictures', { skip }, async (t) => {
    const r = await run(t, { 'FAKE-tour-iphone-17': 'stuck' }, 'iPhone 17', 40);
    assert.equal(r.code, 1, r.log);
    const steps = stepsOf(r, 'iPhone 17');
    assert.deepEqual(steps.slice(-2).map((s) => `${s.step} ${s.result}`), ['boot-timeout FAILED', 'boot-timeout-later FAILED']);
    assert.match(steps[steps.length - 2].note, /the app didn't finish starting in 3 s \(last seen: \{.*"wall":true,"booted":false\}/);
    for (const s of steps.slice(-2)) assert.ok(fs.existsSync(path.join(r.out, 'iphone-17', s.file)), s.step);
    assert.equal(JSON.parse(r.read('iphone-17/stuck.json')).says, 'RecompLauncher Loading...');
    assert.match(r.log, /^STUCK iPhone 17 \| \{"startUpScreen":\{"hidden":false,"says":"Loading\.\.\."\}/m);
    // Its page's errors and the launcher's trail are still gathered.
    assert.match(r.read('iphone-17/page-console.txt'), /a picture was slow/);
    assert.match(r.read('iphone-17/launcher-trail.txt'), /Test control: on/);
  });

  test('when the attached start fails, the app is started again the plain way and the tour goes on', { skip }, async (t) => {
    const r = await run(t, { 'FAKE-tour-iphone-17': 'no-console' }, 'iPhone 17');
    assert.equal(r.code, 0, r.log);
    assert.match(r.calls, /^launch --terminate-running-process FAKE-tour-iphone-17 com\.recomplauncher\.app$/m);
    assert.ok(stepsOf(r, 'iPhone 17').some((s) => s.step === 'booted'));
  });

  test('a step that fails is marked, pictured, and the steps after it still run', { skip }, async (t) => {
    const r = await run(t, { 'FAKE-tour-iphone-17': 'step-fails' }, 'iPhone 17');
    assert.equal(r.code, 1, r.log);
    const steps = stepsOf(r, 'iPhone 17');
    const library = steps.find((s) => s.step === 'library');
    assert.equal(library.result, 'FAILED');
    assert.match(library.note, /waited 15 s for the library tab/);
    assert.ok(library.file);
    assert.equal(steps.find((s) => s.step === 'settings').result, 'OK');
    assert.match(r.log, /^STEP iPhone 17 \| library \| FAILED \|/m);
  });

  test('a script that stopped in the page fails the simulator and is printed', { skip }, async (t) => {
    const r = await run(t, { 'FAKE-tour-iphone-17': 'script-error' }, 'iPhone 17');
    assert.equal(r.code, 1, r.log);
    assert.match(r.log, /^JSERROR iPhone 17 \| uncaught \| TypeError: undefined is not a function \(app\.js:12\)$/m);
    assert.match(r.read('index.md'), /Script error: `uncaught: TypeError: undefined is not a function/);
  });

  test('a tab bar that never answers the page fails the simulator, and the tour still takes its pictures', { skip }, async (t) => {
    const r = await run(t, { 'FAKE-tour-iphone-17': 'no-bar' }, 'iPhone 17');
    assert.equal(r.code, 1, r.log);
    assert.match(r.log, /^RESULT iPhone 17 \| FAILED \| iOS's tab bar didn't answer the page \(ios_frame select: no answer in 5 s\)$/m);
    assert.ok(stepsOf(r, 'iPhone 17').some((s) => s.step === 'settings' && s.result === 'OK'));
  });

  test('with no simulator to use, it says so and ends with 1', { skip }, async (t) => {
    const r = await run(t, {}, 'iPhone 3G');
    assert.equal(r.code, 1);
    assert.match(r.log, /no device called "iPhone 3G" is offered here/);
    assert.equal(r.read('result.txt'), 'no simulator could be used\n');
  });
});

test('the page of a run that was stopped half way says which simulators never had their turn', () => {
  const info = { bundle: 'com.recomplauncher.app', version: '0.95.0', xcode: '2630', sdk: 'iphonesimulator26.2', minOs: '14.0' };
  const done = { name: 'iPhone 17', slug: 'iphone-17', role: 'standard', os: '26.2', points: '393x852', startedInMs: 4200, steps: [{ step: 'home', result: 'OK', file: '04-home.jpg', note: 'games: 12' }], failures: [], notes: [], errors: [], facts: null };
  const page = tour.indexOf([done], info, { sha: 'abc1234', image: 'macos-15', run: '', when: '2026-12-21 06:00 UTC' }, [{ name: 'iPad (A16)' }]);
  assert.match(page, /^# iPhone simulator tour: abc1234 on macos-15$/m);
  assert.match(page, /The run was stopped before these had their turn: iPad \(A16\)\./);
  assert.match(page, /\| \[iPhone 17\]\(#iphone-17\) \| 26\.2 \| 393x852 \| standard \| 4\.2 s \| OK \|/);
  assert.match(page, /\| home \| OK \| \[04-home\.jpg\]\(iphone-17\/04-home\.jpg\) \| games: 12 \|/);
  assert.doesNotMatch(tour.indexOf([done], info, { sha: '', image: '', run: '', when: '' }), /stopped before/);
});

test('a sideways picture is turned upright by the way the page says it is held', () => {
  const wide = { width: 852, height: 393 };
  assert.equal(tour.upright({ at: wide, turn: 90 }), 270);
  assert.equal(tour.upright({ at: wide, turn: -90 }), 90);
  assert.equal(tour.upright({ at: { width: 393, height: 852 }, turn: 0 }), 0);
  // An iPad held upright is wider than a phone but still taller than wide.
  assert.equal(tour.upright({ at: { width: 820, height: 1180 }, turn: 0 }), 0);
  assert.equal(tour.upright(null), 0);
});
