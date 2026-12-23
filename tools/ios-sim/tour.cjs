#!/usr/bin/env node
// Opens the iPhone app on iOS simulators and takes a picture of every main screen.
//
//   node tools/ios-sim/tour.cjs --app <RecompLauncher.app built for the simulator> --out <folder>
//       [--devices "iPhone 16,iPad (A16)"]
//
// For each simulator: makes it, starts it, installs the app, starts the app with test control on
// (docs/TEST-CONTROL.md), follows the start-up, goes through first-time setup, then walks the
// screens (steps.cjs), taking each picture once the page says it's there. Logs, the page's own
// errors and what the page knows about the screen are kept beside the pictures, and that is
// checked against what iOS says (facts.cjs). One simulator going wrong doesn't stop the others.
// Ends with 1 when the app didn't start somewhere, a step failed or its screen was covered, the
// page doesn't keep clear of the screen's edges, the big-screen Big Picture doesn't cover the
// screen or has words running out of their box, or a script in the page stopped.
// See README.md here.
'use strict';

const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const control = require('./control.cjs');
const devices = require('./devices.cjs');
const factsCheck = require('./facts.cjs');
const steps = require('./steps.cjs');

// Pictures are kept small: the results live in a branch of the repository. These are the widths
// of an upright picture.
const WIDTH = 600;
const FRAME_WIDTH = 300;
const MAX_FRAMES = 80;
// How long things may take on a hosted Mac. The tests divide them all by TOUR_HURRY.
const hurry = Number(process.env.TOUR_HURRY) || 1;
// A cold start: the simulator's first app, the web engine's first page. On a hosted Mac the first
// simulator of a run has taken over two minutes just to get the app's process going.
const START_WAIT = 300000 / hurry;
const STEP_WAIT = 60000;
const GIVE_UP_AFTER = 3;
// A fresh install opens first-time setup about half a second after its start-up screen goes.
const SETUP_WAIT = 4000 / hurry;
// Setup has seven pages on an iPhone. One that never ends mustn't keep its simulator for good.
const SETUP_PAGES = 10;
// The parts iOS draws (the tab bar coming back) move on their own clock: the page can't say when
// they've stopped, so each picture waits this long after the page's answer.
const NATIVE_SETTLE = 400 / hurry;
// How long after giving up on a start-up one more picture is taken.
const STUCK_LOOK_AGAIN = 20000 / hurry;
// A crash report is written a moment after the crash.
const CRASH_REPORT_WAIT = 8000 / hurry;
// Test control's own port, then one more for each simulator. TOUR_PORT moves it (the tests do).
const FIRST_PORT = Number(process.env.TOUR_PORT) || 47811;
const LOG_KEEP = 300000;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const say = (line) => console.log(line);

function argOf(name) {
  const at = process.argv.indexOf('--' + name);
  return at >= 0 ? process.argv[at + 1] || '' : '';
}

// One command, with a time limit so a stuck simulator ends its step and not the whole job. Never
// throws: the answer has the exit code. Every command is printed, as `set -x` would.
function run(cmd, args, o = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: o.timeout || 60000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024, env: o.env || process.env }, (err, stdout, stderr) => {
      const code = !err ? 0 : typeof err.code === 'number' ? err.code : -1;
      const failed = code !== 0 && !o.mayFail;
      if (!o.quiet || failed) say(`+ ${cmd} ${args.join(' ')}  (${code === 0 ? 'ok' : 'exit ' + code}, ${Date.now() - started} ms)`);
      const why = String(stderr || (err && err.message) || '').trim().split('\n').slice(-6).join('\n');
      if (failed && why) say(why);
      resolve({ code, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}
const simctl = (args, o) => run('xcrun', ['simctl', ...args], o);

// A command left running, its output going to a file.
function background(cmd, args, file, env) {
  const fd = fs.openSync(file, 'a');
  const job = { exited: false, code: null, child: null };
  job.child = spawn(cmd, args, { stdio: ['ignore', fd, fd], env: env || process.env });
  job.child.on('error', (e) => { job.exited = true; say(`${cmd} ${args.slice(0, 3).join(' ')} didn't start: ${e.message}`); });
  job.child.on('exit', (code) => { job.exited = true; job.code = code; });
  fs.closeSync(fd);
  return job;
}

async function stop(job, signal = 'SIGTERM', wait = 8000) {
  if (!job || job.exited) return;
  job.child.kill(signal);
  const end = Date.now() + wait;
  while (!job.exited && Date.now() < end) await sleep(100);
  if (!job.exited) job.child.kill('SIGKILL');
}

// A PNG's size is in its first bytes.
function pngSize(file) {
  const fd = fs.openSync(file, 'r'), head = Buffer.alloc(24);
  fs.readSync(fd, head, 0, 24, 0);
  fs.closeSync(fd);
  return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
}

// A JPEG of a screenshot, scaled down when its shorter side is more than `short` (0 keeps its size).
async function jpeg(raw, out, short, quality) {
  const args = ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality)];
  const size = pngSize(raw);
  // A sideways picture is as wide as an upright one is tall.
  const width = size.w > size.h ? Math.round(short * size.w / size.h) : short;
  if (short && size.w > width) args.push('--resampleWidth', String(width));
  const made = await run('sips', [...args, raw, '--out', out], { quiet: true });
  if (made.code === 0 && fs.existsSync(out)) return out;
  // Without sips the picture is kept as it came.
  const kept = out.replace(/\.jpg$/, '.png');
  fs.copyFileSync(raw, kept);
  return kept;
}

// How far to turn a picture so a sideways screen reads upright. The simulator's picture is the
// way the device is built (taller than wide for an iPhone) however it's held, and the page says
// which way it was turned (steps.cjs turn).
function upright(got) {
  const at = got && got.at;
  if (!at || at.width <= at.height) return 0;
  return { 90: 270, '-90': 90 }[String(got.turn)] || 0;
}

// A foldable has two screens and simctl won't pick one. Its refusal lists them ("--display=3  LCD-1
// (primary-1) 2007x2853", one line each), so the screens are named from that list: the first is
// the one pictured at every step, and the others are pictured beside it.
async function screenshot(dev, file, display = dev.display) {
  const which = display ? [`--display=${display}`] : [];
  const shot = await simctl(['io', dev.udid, 'screenshot', ...which, '--type=png', file], { timeout: 45000, quiet: true });
  if (shot.code === 0 && fs.existsSync(file)) return true;
  if (display) return false;
  // Only a refusal names them: a picture that took too long says nothing, and the next one is asked.
  const displays = [...(shot.stderr + shot.stdout).matchAll(/--display=(\S+)/g)].map((m) => m[1]);
  if (!displays.length) return false;
  dev.displays = displays;
  dev.display = displays[0];
  return screenshot(dev, file, dev.display);
}
// The foldable's other screens, beside the picture just taken, so all of it is seen.
async function otherScreens(dev, base) {
  for (const other of (dev.displays || []).slice(1)) {
    const raw = path.join(dev.tmp, `${base}-${other}.png`);
    if (!(await screenshot(dev, raw, other))) continue;
    await jpeg(raw, path.join(dev.dir, `${base}-screen-${other}.jpg`), WIDTH, 70);
    fs.rmSync(raw, { force: true });
  }
}

// One numbered picture in the simulator's folder. Answers its file name, '' when it couldn't be taken.
async function picture(dev, name, o = {}) {
  dev.count += 1;
  const base = `${String(dev.count).padStart(2, '0')}-${name}`;
  const raw = path.join(dev.tmp, base + '.png');
  if (!(await screenshot(dev, raw))) return '';
  // Only a picture that came out standing while the page lies on its side is turned.
  const size = pngSize(raw);
  const turned = !!o.rotate && size.h > size.w;
  if (turned) await run('sips', ['-r', String(o.rotate), raw], { quiet: true });
  dev.lastPicture = `${size.w}x${size.h}${turned ? `, turned ${o.rotate} degrees to read upright` : ''}`;
  const file = await jpeg(raw, path.join(dev.dir, base + '.jpg'), WIDTH, 70);
  // One picture at the screen's own size, to judge how sharp the page is drawn.
  if (o.full) await jpeg(raw, path.join(dev.dir, base + '-full.jpg'), 0, 88);
  if (dev.display) await otherScreens(dev, base);
  fs.rmSync(raw, { force: true });
  return path.basename(file);
}

// A frame of the start-up, named by how long after the app was started.
async function frameOf(dev, ms) {
  const raw = path.join(dev.tmp, `frame-${ms}.png`);
  if (!(await screenshot(dev, raw))) return;
  fs.mkdirSync(path.join(dev.dir, 'boot-frames'), { recursive: true });
  await jpeg(raw, path.join(dev.dir, 'boot-frames', `${String(ms).padStart(6, '0')}ms.jpg`), FRAME_WIDTH, 60);
  fs.rmSync(raw, { force: true });
  dev.frames += 1;
}

function note(res, step, result, file, text) {
  res.steps.push({ step, result, file, note: text || '' });
  say(`STEP ${res.name} | ${step} | ${result} | ${file || '(no picture)'} | ${text || ''}`);
}

function fail(res, why) {
  res.failures.push(why);
  say(`::error title=iOS simulator (${res.name})::${why.replace(/\n/g, ' ')}`);
}

// What a step's answer has worth saying beside its picture.
function words(got) {
  const out = [];
  for (const [k, v] of Object.entries(got)) {
    if (['stillMoving', 'pictures', 'at', 'skipped', 'turn', 'inFront', 'changed'].includes(k)) continue;
    out.push(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
  }
  const pics = got.pictures || {};
  if (pics.broken) out.push(`${pics.broken} of ${pics.inSight} pictures in sight couldn't be fetched`);
  if (pics.loading) out.push(`${pics.loading} pictures in sight were still loading`);
  if (got.stillMoving) out.push('something was still moving');
  return out.join('; ');
}

async function appInfo(app) {
  const plist = path.join(app, 'Info.plist');
  const key = async (k) => (await run('plutil', ['-extract', k, 'raw', '-o', '-', plist], { quiet: true, mayFail: true })).stdout.trim();
  return { bundle: await key('CFBundleIdentifier'), exe: await key('CFBundleExecutable'), version: await key('CFBundleShortVersionString'), minOs: await key('MinimumOSVersion'), sdk: await key('DTSDKName'), xcode: await key('DTXcode') };
}

async function choose(asked) {
  const runtimes = await simctl(['list', 'runtimes', '--json'], { quiet: true });
  const types = await simctl(['list', 'devicetypes', '--json'], { quiet: true });
  const offered = devices.offered(JSON.parse(runtimes.stdout || '{}'), JSON.parse(types.stdout || '{}'), devices.readSize);
  say(`The newest iOS here offers ${offered.length} kinds of device: ${offered.map((t) => `${t.name} (${t.w}x${t.h})`).join(', ')}`);
  const names = asked.split(',').map((n) => n.trim()).filter(Boolean);
  if (!names.length) return devices.pick(offered);
  const { out, missing } = devices.named(offered, names);
  for (const n of missing) say(`::warning title=iOS simulator::no device called "${n}" is offered here`);
  return out;
}

async function statusBar(udid) {
  // 9:41 and full bars, like Apple's own pictures, so two runs' pictures differ only where the app does.
  const full = await simctl(['status_bar', udid, 'override', '--time', '9:41', '--dataNetwork', 'wifi', '--wifiMode', 'active', '--wifiBars', '3', '--cellularMode', 'active', '--cellularBars', '4', '--batteryState', 'charged', '--batteryLevel', '100'], { mayFail: true });
  if (full.code !== 0) await simctl(['status_bar', udid, 'override', '--time', '9:41'], { mayFail: true });
}

// Films the screen until stopped. The film is for people; the frames beside it are for reading a
// start-up without playing anything.
function film(dev) {
  const raw = path.join(dev.tmp, 'boot.mov');
  return { raw, job: background('xcrun', ['simctl', 'io', dev.udid, 'recordVideo', '--codec=h264', '--force', raw], path.join(dev.tmp, 'film.txt')) };
}

async function endFilm(dev, res, filming) {
  // It only writes a whole file when asked to stop the way Ctrl+C does.
  await stop(filming.job, 'SIGINT', 20000);
  const size = fs.existsSync(filming.raw) ? fs.statSync(filming.raw).size : 0;
  if (!size) { res.notes.push('the start-up could not be filmed (simctl recordVideo wrote nothing)'); return; }
  const out = path.join(dev.dir, 'boot.mov');
  if (size <= 3000000) { fs.copyFileSync(filming.raw, out); return; }
  const smaller = await run('avconvert', ['--preset', 'Preset1280x720', '--source', filming.raw, '--output', out, '--replace'], { timeout: 120000, mayFail: true });
  const made = smaller.code === 0 && fs.existsSync(out) ? fs.statSync(out).size : 0;
  if (made && made <= 6000000) return;
  fs.rmSync(out, { force: true });
  res.notes.push(`the film of the start-up was left out: ${Math.round(size / 1e6)} MB is too much for the results branch`);
}

function tailOf(file) {
  if (!fs.existsSync(file)) return;
  const size = fs.statSync(file).size;
  if (size <= LOG_KEEP) return;
  const all = fs.readFileSync(file);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`(the first ${size - LOG_KEEP} bytes are left out)\n`), all.subarray(size - LOG_KEEP)]));
}

function findFile(dir, name, depth = 6) {
  if (depth < 0 || !fs.existsSync(dir)) return '';
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name === name) return p;
    if (!e.isDirectory()) continue;
    const found = findFile(p, name, depth - 1);
    if (found) return found;
  }
  return '';
}

// The page's own record of what went wrong in it (kept from its first script on), the launcher's
// state, and its trail.
async function fromApp(dev, res, at) {
  try {
    const logs = await control.call(at, 'read_logs', { log: 'console', lines: 300 });
    const lines = (logs && logs.console) || [];
    fs.writeFileSync(path.join(dev.dir, 'page-console.txt'), lines.map((l) => `${new Date(l.t).toISOString()} ${l.level}: ${l.text}`).join('\n') + '\n');
    for (const l of lines) say(`${['uncaught', 'unhandled-rejection'].includes(l.level) ? 'JSERROR' : 'JSLOG'} ${res.name} | ${l.level} | ${String(l.text).replace(/\s+/g, ' ').slice(0, 600)}`);
    res.errors = lines.filter((l) => ['uncaught', 'unhandled-rejection'].includes(l.level)).map((l) => `${l.level}: ${l.text}`);
    if (res.errors.length) fail(res, `${res.errors.length} script error(s) in the page: ${res.errors[0].slice(0, 300)}`);
  } catch (e) {
    res.notes.push(`the page's own errors could not be read (${e.message})`);
  }
  try {
    fs.writeFileSync(path.join(dev.dir, 'launcher-status.json'), JSON.stringify(await control.call(at, 'launcher_status', {}), null, 2) + '\n');
  } catch (e) { /* the app isn't answering: its other logs say why */ }
}

async function logsOf(dev, res, info, startedAt) {
  // The launcher's own trail, from the app's data folder (the simulator's files are this Mac's).
  const box = await simctl(['get_app_container', dev.udid, info.bundle, 'data'], { mayFail: true, quiet: true });
  const trail = box.code === 0 ? findFile(box.stdout.trim(), 'launcher-trail.log') : '';
  if (trail) fs.copyFileSync(trail, path.join(dev.dir, 'launcher-trail.txt'));
  else res.notes.push('the launcher wrote no trail (launcher-trail.log was not in its data folder)');
  // Crash reports of this app from this run.
  const reports = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
  const mine = fs.existsSync(reports) ? fs.readdirSync(reports).filter((f) => f.startsWith(info.exe) && fs.statSync(path.join(reports, f)).mtimeMs >= startedAt) : [];
  mine.slice(0, 4).forEach((f, i) => fs.copyFileSync(path.join(reports, f), path.join(dev.dir, `crash-${i + 1}.txt`)));
  if (mine.length) fail(res, `the app crashed (${mine.length} crash report(s): ${mine[0]})`);
  for (const f of fs.readdirSync(dev.dir)) if (f.endsWith('.txt')) tailOf(path.join(dev.dir, f));
  const trailText = fs.existsSync(path.join(dev.dir, 'launcher-trail.txt')) ? fs.readFileSync(path.join(dev.dir, 'launcher-trail.txt'), 'utf8') : '';
  say(`--- the launcher's trail on ${res.name} ---\n${trailText.split('\n').slice(-40).join('\n')}`);
  const output = fs.existsSync(path.join(dev.dir, 'app-output.txt')) ? fs.readFileSync(path.join(dev.dir, 'app-output.txt'), 'utf8') : '';
  say(`--- the app's own output on ${res.name} ---\n${output.split('\n').slice(-40).join('\n')}`);
}

// simctl says the app's process number when it starts it ("com.example.app: 1234"). A simulator's
// processes are this Mac's own, so that number can be asked after.
function pidIn(text, bundle) {
  const at = String(text).indexOf(bundle + ': ');
  return at < 0 ? 0 : parseInt(text.slice(at + bundle.length + 2), 10) || 0;
}

function running(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// Where a start's time went, from the page's own clock in its last answer (the simulator's clock is
// this Mac's): how long after the app was started (t0) the page began loading, and how long after
// that the answer was given. Nulls when the page never said.
function startTimes(state, t0) {
  const said = !!state && Number.isFinite(state.timeOrigin) && Number.isFinite(state.now);
  if (!said) return { pageBeganMs: null, sinceMs: null };
  return { pageBeganMs: Math.round(state.timeOrigin - t0), sinceMs: Math.round(state.now) };
}

// The start-up: pictures from the first moment, and the page asked where it has got to until its
// start-up screen has gone. Answers how it ended.
async function startUp(dev, res, at, info, env, filmed) {
  const output = path.join(dev.dir, 'app-output.txt');
  const args = ['launch', '--terminate-running-process', dev.udid, info.bundle];
  // --console-pty keeps simctl attached, so what the app prints (a Rust panic) lands in a file.
  const launch = background('xcrun', ['simctl', args[0], '--console-pty', ...args.slice(1)], output, env);
  let pid = 0, attached = true;
  const alive = async () => {
    // The attached start's first line of output has the number; a second start says its own.
    if (attached) pid = pid || pidIn(fs.readFileSync(output, 'utf8').slice(0, 4000), info.bundle);
    if (pid) return running(pid);
    return (await run('pgrep', ['-f', `/${path.basename(dev.app)}/${info.exe}`], { quiet: true, mayFail: true })).code === 0;
  };
  const t0 = Date.now();
  let state = null, lastError = '', answered = false, again = false, second = false, wall = false, first = true;
  // Where the page has got to, null while it doesn't answer.
  const look = async () => {
    try {
      const said = await control.evalIn(at, steps.PROBE, {}, 3000);
      answered = true;
      lastError = '';
      return said;
    } catch (e) {
      lastError = e.message;
      return null;
    }
  };
  while (Date.now() - t0 < START_WAIT) {
    const ms = Date.now() - t0;
    // A simulator's picture takes a second or so to come, so these say when theirs was asked for.
    if (first) note(res, 'boot-first', 'OK', await picture(dev, 'boot-first'), `asked for ${ms} ms after the app was started`);
    else if (!second && ms >= 1000) { second = true; note(res, 'boot-1s', 'OK', await picture(dev, 'boot-1s'), `asked for ${ms} ms after the app was started`); }
    else if (filmed && dev.frames < MAX_FRAMES) await frameOf(dev, ms);
    first = false;
    state = await look();
    // The start-up screen's picture is only taken while the page says that screen is up. The page
    // is asked again once the picture is in: a start-up screen that went while the picture was on
    // its way isn't in it, and the line says so.
    if (state && state.wall && !wall) {
      wall = true;
      const asked = Date.now() - t0;
      const file = await picture(dev, 'boot-loading');
      const took = Date.now() - t0 - asked;
      state = await look();
      const gone = state && !state.wall ? '; the start-up screen had gone by the time the picture was taken' : '';
      note(res, 'boot-loading', 'OK', file, `the start-up screen, up ${asked} ms after the app was started; the picture took ${took} ms${gone}`);
    }
    if (state && state.booted) return { booted: true, ms: Date.now() - t0, launch, times: startTimes(state, t0) };
    // Only an app that doesn't answer is asked after: its process may be gone.
    if (!state && launch.exited && !(await alive())) {
      if (again || answered || ms > 20000) return { died: true, ms, launch, state, lastError, times: startTimes(state, t0) };
      // simctl gave up attaching before the app ever answered: started once more, the plain way.
      again = true;
      say(`simctl launch --console-pty ended with ${launch.code} before the app answered: starting it again without the console`);
      const plain = await simctl(args, { env, mayFail: true });
      attached = false;
      pid = pidIn(plain.stdout, info.bundle);
      fs.appendFileSync(output, `\n(started again without the console: ${plain.stdout.trim() || plain.stderr.trim().split('\n').pop()})\n`);
    }
    await sleep(filmed ? 60 : 250);
  }
  return { booted: false, ms: Date.now() - t0, launch, state, lastError, times: startTimes(state, t0) };
}

// An app that is running but never got past its start-up: what its page has on screen, and one
// more picture a while later, to tell slow from stuck.
async function stuck(dev, res, at) {
  try {
    const seen = await control.evalIn(at, steps.STUCK, {}, 10000);
    say(`STUCK ${res.name} | ${JSON.stringify(seen)}`);
    fs.writeFileSync(path.join(dev.dir, 'stuck.json'), JSON.stringify(seen, null, 2) + '\n');
  } catch (e) {
    res.notes.push(`the page couldn't say what it had on screen (${e.message})`);
  }
  await sleep(STUCK_LOOK_AGAIN);
  note(res, 'boot-timeout-later', 'FAILED', await picture(dev, 'boot-timeout-later'), `${Math.round(STUCK_LOOK_AGAIN / 1000)} s after that`);
}

// What the page knows about the screen it's on, kept as `file` beside the pictures, and checked
// against what iOS says (facts.cjs). `about` goes in front of what's wrong: the step that left the
// screen this way, when one did. A page of the big-screen Big Picture (`bigScreen`) has facts and
// checks of its own.
async function factsOf(dev, res, at, file, about, bigScreen) {
  const code = bigScreen ? steps.FACTS_BIG : steps.FACTS;
  let facts = null;
  try { facts = await control.evalIn(at, code, {}, 30000); } catch (e) { fail(res, `${about}the page couldn't say what screen it's on: ${e.message}`); return null; }
  say(`FACTS ${res.name} | ${file} | ${JSON.stringify(facts)}`);
  fs.writeFileSync(path.join(dev.dir, file), JSON.stringify(facts, null, 2) + '\n');
  const found = bigScreen ? factsCheck.checkBigScreen(facts) : factsCheck.check(facts);
  for (const f of found.failures) fail(res, about + f);
  for (const n of found.notes) {
    // The pages of the big-screen Big Picture all say the same about the safe area: once is enough.
    if (bigScreen && dev.noted.includes(n)) continue;
    if (bigScreen) dev.noted.push(n);
    res.notes.push(about + n);
  }
  return facts;
}

// What the steps changed to get where they went (a setting, a game saved), as they answered it:
// `changed.<what>` says how it was, and null once it has been put back. The steps after get it, and
// so does the code that puts the screen back.
function remember(dev, got) {
  if (got && got.changed) Object.assign(dev.changed, got.changed);
}

async function step(dev, res, at, s) {
  let got = null, error = '';
  const args = Object.assign({}, s.args, { changed: dev.changed });
  try { got = await control.evalIn(at, steps.code(s.step), args, STEP_WAIT); } catch (e) { error = e.message; }
  remember(dev, got);
  await sleep(NATIVE_SETTLE);
  // A step that only learns what it's looking at as it runs names its picture from its answer.
  const name = got && s.nameOf ? s.nameOf(got) : s.name;
  const file = await picture(dev, name, { rotate: upright(got), full: name === 'home' });
  // The picture shows what was in front, not the screen the step went to: that isn't OK.
  const covered = got && got.inFront ? `${got.inFront} was covering it` : '';
  if (error) { note(res, name, 'FAILED', file, error); fail(res, `${name}: ${error}`); }
  else if (got.skipped) note(res, name, 'SKIPPED', file, [got.skipped, covered].filter(Boolean).join('; '));
  else if (covered) { note(res, name, 'FAILED', file, [covered, words(got)].filter(Boolean).join('; ')); fail(res, `${name}: ${covered}`); }
  else note(res, name, 'OK', file, words(got) + (s.sideways ? `; the simulator's picture was ${dev.lastPicture}` : ''));
  if (!file) res.notes.push(`no picture could be taken of ${name}`);
  // What a step measured, kept whole beside its facts (its line in the log is cut short).
  if (s.keep && got && !got.skipped) fs.writeFileSync(path.join(dev.dir, s.keep), JSON.stringify(got, null, 2) + '\n');
  // Read while the screen is still the way the step left it.
  if (s.facts && got && !got.skipped) await factsOf(dev, res, at, `facts-${s.facts}.json`, `${name}: `, s.bigScreen);
  // Put back after a step that turned the screen, unless the next step wants it left this way.
  if (s.sideways && !s.stays) await putBack(dev, res, at, name, !!got && !got.skipped);
  return got;
}

// Out of either Big Picture, upright, and what the steps changed as it was (steps.cjs UPRIGHT).
async function putBack(dev, res, at, name, turned) {
  try {
    remember(dev, await control.evalIn(at, steps.UPRIGHT, { turned, changed: dev.changed }, STEP_WAIT));
  } catch (e) {
    res.notes.push(`after ${name} the screen may have stayed sideways (${e.message})`);
  }
  const left = Object.keys(dev.changed).filter((k) => dev.changed[k]);
  if (left.length) res.notes.push(`after ${name} these were not put back as they were: ${left.map((k) => `${k} (${JSON.stringify(dev.changed[k])})`).join(', ')}`);
}

// First-time setup, which a fresh install opens over Home: a picture of each of its pages, then
// it's closed the way a player closes it. Left open, it would be all that every later picture
// shows.
async function setUp(dev, res, at) {
  let seen = null;
  try { seen = await control.evalIn(at, steps.SETUP_SHOWS, { wait: SETUP_WAIT }, SETUP_WAIT + 20000); } catch (e) { fail(res, `the page couldn't say whether first-time setup was open: ${e.message}`); return; }
  if (!seen.showing) {
    const why = seen.doneBefore === false ? ', though the settings say it has not been done' : ': it had been done before';
    note(res, 'setup', 'SKIPPED', '', `first-time setup did not open in ${Math.round(SETUP_WAIT / 1000)} s${why}`);
    return;
  }
  for (let page = 0; page < SETUP_PAGES; page++) {
    // A page that couldn't be looked at has said why, as any step does.
    if (!(await step(dev, res, at, steps.SETUP_PAGE))) return;
    let moved = null;
    try { moved = await control.evalIn(at, steps.SETUP_NEXT, {}, 30000); } catch (e) { fail(res, `first-time setup: ${e.message}`); return; }
    if (moved.closed) return;
  }
  fail(res, `first-time setup still had a page after ${SETUP_PAGES} of them: it was left open`);
}

async function walk(dev, res, at) {
  res.facts = await factsOf(dev, res, at, 'facts.json', '');
  if (res.facts && (res.facts.os !== 'ios' || res.facts.stateOs !== 'ios')) fail(res, `the page was told it's on "${res.facts.os}" and its state says "${res.facts.stateOs}", not ios`);
  if (res.facts && !/\bios\b/.test(res.facts.htmlClass)) fail(res, `the page isn't marked as iOS (its class is "${res.facts.htmlClass}")`);
  const seen = {};
  let failedInARow = 0;
  // Answers false once the page has stopped answering, so its simulator doesn't wait out every step.
  const next = async (s) => {
    seen[s.name] = await step(dev, res, at, s);
    failedInARow = seen[s.name] ? 0 : failedInARow + 1;
    if (failedInARow < GIVE_UP_AFTER) return true;
    fail(res, `${GIVE_UP_AFTER} steps in a row failed: the steps after ${s.name} were left out`);
    return false;
  };
  for (const s of steps.FIRST) if (!(await next(s))) return;
  const groups = (seen.settings && seen.settings.groups) || [];
  // The first letters of the game that was opened, so Search has something to find.
  const word = ((seen.game && seen.game.name) || '').replace(/[^A-Za-z ]/g, '').trim().slice(0, 3).toLowerCase() || 'a';
  for (const s of steps.rest(groups, word)) if (!(await next(s))) return;
}

let filmedToHome = false;

async function runDevice(dev, i, app, info, out) {
  const res = { name: dev.name, slug: devices.slug(dev.name), role: dev.role, os: dev.os, points: `${dev.w}x${dev.h}`, steps: [], failures: [], notes: [], errors: [], facts: null, startedInMs: null, pageBeganMs: null, startUpScreenMs: null };
  Object.assign(dev, { app, count: 0, frames: 0, changed: {}, noted: [], udid: '', dir: path.join(out, res.slug), tmp: fs.mkdtempSync(path.join(os.tmpdir(), 'ios-sim-')) });
  fs.mkdirSync(dev.dir, { recursive: true });
  const startedAt = Date.now();
  const at = { port: FIRST_PORT + i, token: crypto.randomBytes(16).toString('hex') };
  const logs = [];
  let filming = null, launch = null;
  say(`::group::${dev.name} (iOS ${dev.os}, ${dev.role})`);
  say(`DEVICE ${dev.name} | iOS ${dev.os} | ${dev.role} | ${dev.w}x${dev.h} points | ${dev.id}`);
  try {
    const made = await simctl(['create', `tour-${res.slug}`, dev.id, dev.runtime]);
    dev.udid = made.stdout.trim().split('\n').pop().trim();
    if (made.code !== 0 || !dev.udid) { fail(res, 'the simulator could not be made'); return res; }
    await simctl(['boot', dev.udid], { timeout: 180000, mayFail: true });
    const up = await simctl(['bootstatus', dev.udid, '-b'], { timeout: 600000 });
    if (up.code !== 0) { fail(res, 'the simulator did not start'); return res; }
    await simctl(['ui', dev.udid, 'appearance', 'dark'], { mayFail: true });
    await statusBar(dev.udid);
    let put = await simctl(['install', dev.udid, app], { timeout: 240000 });
    if (put.code !== 0) {
      // The build signs nothing. Should a simulator want a signature, the app gets one that names
      // nobody, and is offered once more.
      await run('codesign', ['--force', '--deep', '--sign', '-', app], { timeout: 120000 });
      put = await simctl(['install', dev.udid, app], { timeout: 240000 });
    }
    if (put.code !== 0) { fail(res, `the app could not be installed: ${put.stderr.trim().split('\n').pop()}`); return res; }
    // What iOS logged about the app, and the web engine's own errors (its processes aren't the app's).
    const stream = (file, predicate) => background('xcrun', ['simctl', 'spawn', dev.udid, 'log', 'stream', '--level', 'info', '--style', 'compact', '--predicate', predicate], path.join(dev.dir, file));
    logs.push(stream('system-log.txt', `process == "${info.exe}"`));
    logs.push(stream('webkit-log.txt', 'process BEGINSWITH "com.apple.WebKit" AND (messageType == 16 OR messageType == 17)'));
    // A start-up is filmed, and kept frame by frame, until one has been filmed all the way to Home.
    const filmed = !filmedToHome;
    if (filmed) filming = film(dev);
    const env = Object.assign({}, process.env, { SIMCTL_CHILD_RECOMPLAUNCHER_TEST_CONTROL: at.token, SIMCTL_CHILD_RECOMPLAUNCHER_TEST_CONTROL_PORT: String(at.port), SIMCTL_CHILD_RUST_BACKTRACE: '1' });
    const start = await startUp(dev, res, at, info, env, filmed);
    launch = start.launch;
    // Known for a start that never ended too: it says whether the wait was before the page or in it.
    res.pageBeganMs = start.times.pageBeganMs;
    if (start.booted) {
      filmedToHome = filmedToHome || filmed;
      res.startedInMs = start.ms;
      res.startUpScreenMs = start.times.sinceMs;
      const went = res.pageBeganMs == null ? 'the page did not say when it began loading' : `the page began loading ${res.pageBeganMs} ms after the app was started, and its start-up screen had gone ${res.startUpScreenMs} ms after that`;
      note(res, 'booted', 'OK', await picture(dev, 'booted'), `what shows once the start-up screen has gone, ${start.ms} ms after the app was started (${went})`);
    } else {
      const seen = `last seen: ${start.state ? JSON.stringify(start.state) : 'nothing'}; ${start.lastError ? 'last answer: ' + start.lastError : 'the page answered'}`;
      const why = start.died ? `the app closed by itself ${start.ms} ms after it was started (${seen})` : `the app didn't finish starting in ${Math.round(START_WAIT / 1000)} s (${seen})`;
      note(res, 'boot-timeout', 'FAILED', await picture(dev, 'boot-timeout'), why);
      fail(res, why);
      if (start.died) await sleep(CRASH_REPORT_WAIT);
      else await stuck(dev, res, at);
    }
    // The film runs a little past the start-up, so what shows once it's over is in it.
    if (filming) { await sleep(start.booted ? 1500 / hurry : 0); await endFilm(dev, res, filming); filming = null; }
    if (start.booted) await setUp(dev, res, at);
    if (start.booted) await walk(dev, res, at);
    await fromApp(dev, res, at);
  } catch (e) {
    fail(res, `the tour itself stopped: ${e.stack || e.message}`);
  } finally {
    if (filming) await endFilm(dev, res, filming).catch(() => {});
    if (dev.udid) {
      await simctl(['terminate', dev.udid, info.bundle], { mayFail: true, quiet: true });
      await stop(launch);
      for (const l of logs) await stop(l);
      await logsOf(dev, res, info, startedAt).catch((e) => res.notes.push(`the logs could not be gathered (${e.message})`));
      await simctl(['shutdown', dev.udid], { timeout: 120000, mayFail: true });
      await simctl(['delete', dev.udid], { timeout: 120000, mayFail: true });
    }
    fs.rmSync(dev.tmp, { recursive: true, force: true });
    for (const n of res.notes) say(`NOTE ${res.name} | ${n}`);
    say(`RESULT ${res.name} | ${res.failures.length ? 'FAILED' : 'OK'} | ${res.failures.join(' | ')}`);
    say('::endgroup::');
  }
  return res;
}

const cell = (s) => String(s || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
// A time for the results' table, `none` when there is none to give.
const secs = (ms, none) => (ms == null ? none : (ms / 1000).toFixed(1) + ' s');

function indexOf(results, info, meta, toCome = []) {
  const ok = results.filter((r) => !r.failures.length).length;
  const lines = [`# iPhone simulator tour${meta.sha ? ': ' + meta.sha : ''}${meta.image ? ' on ' + meta.image : ''}`, ''];
  if (toCome.length) lines.push(`**The run was stopped before these had their turn: ${toCome.map((d) => d.name).join(', ')}.**`, '');
  lines.push(`${ok} of ${results.length} simulators passed. ${info.bundle} ${info.version}, built with Xcode ${info.xcode} (${info.sdk}), for iOS ${info.minOs} and later. ${meta.when}.${meta.run ? ` [The run](${meta.run}).` : ''}`, '');
  // Where a start's time went: before the page began loading (iOS starting the app, the app its
  // web view), or in the page, under its start-up screen.
  lines.push('| Simulator | iOS | Points | Why this one | Started in | Until the page began loading | Then until its start-up screen had gone | Result |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of results) {
    // A start that never ended still has how long its page took to begin, when the page said.
    const gone = r.startedInMs == null ? 'never' : secs(r.startUpScreenMs, 'not known');
    const times = `${secs(r.startedInMs, 'never')} | ${secs(r.pageBeganMs, 'not known')} | ${gone}`;
    lines.push(`| [${cell(r.name)}](#${r.slug}) | ${r.os} | ${r.points} | ${r.role} | ${times} | ${r.failures.length ? 'FAILED: ' + cell(r.failures.join('; ')).slice(0, 400) : 'OK'} |`);
  }
  for (const r of results) {
    const f = r.facts;
    lines.push('', `## ${r.name}`, '', `<a name="${r.slug}"></a>iOS ${r.os}, ${r.role}. Folder: \`${r.slug}/\` (pictures, \`facts.json\`, \`facts-landscape.json\`, \`facts-big-picture.json\`, \`facts-full-bp-*.json\`, \`motion-full-bp.json\`, \`page-console.txt\`, \`launcher-trail.txt\`, \`app-output.txt\`, \`system-log.txt\`, \`webkit-log.txt\`).`);
    if (f) lines.push('', `The page: ${f.innerWidth}x${f.innerHeight} at ${f.devicePixelRatio}x, safe area ${JSON.stringify(f.safeArea)}, scale ${(f.page && f.page.scale) || '?'}, html class \`${f.htmlClass}\`, iOS says ${JSON.stringify(f.iosFrame)}, ${f.games == null ? 'no list of games' : f.games + ' games'}${f.offline ? ', OFFLINE' : ''}.`);
    for (const e of r.errors) lines.push('', `Script error: \`${cell(e).slice(0, 500)}\``);
    for (const n of r.notes) lines.push('', `Note: ${n}`);
    lines.push('', '| Step | Result | File | What the page said |', '| --- | --- | --- | --- |');
    for (const s of r.steps) lines.push(`| ${s.step} | ${s.result} | ${s.file ? `[${s.file}](${r.slug}/${s.file})` : ''} | ${cell(s.note).slice(0, 500)} |`);
    lines.push('', r.steps.filter((s) => s.file).map((s) => `<img src="${r.slug}/${s.file}" width="150" title="${s.step}">`).join(' '));
  }
  return lines.join('\n') + '\n';
}

async function main() {
  const app = path.resolve(argOf('app'));
  const out = path.resolve(argOf('out'));
  if (!argOf('app') || !argOf('out') || !fs.existsSync(path.join(app, 'Info.plist'))) {
    console.error('usage: tour.cjs --app <the .app built for the simulator> --out <folder> [--devices "name,name"]');
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  const info = await appInfo(app);
  say(`APP ${JSON.stringify(info)}`);
  const picked = await choose(argOf('devices') || process.env.IOS_SIM_DEVICES || '');
  for (const d of picked) say(`CHOSEN ${d.role} | ${d.name} | iOS ${d.os} | ${d.w}x${d.h} points | ${d.id} | ${d.runtime}`);
  const results = [];
  if (!picked.length) say('::error title=iOS simulator::no iOS simulator is offered on this Mac (xcrun simctl list runtimes)');
  const meta = { sha: process.env.TOUR_SHA || '', image: process.env.TOUR_IMAGE || '', run: process.env.TOUR_RUN || '', when: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC' };
  let line = '';
  // Written again after every simulator, so a run that is stopped half way still says what it saw.
  const save = (toCome) => {
    const failed = results.filter((r) => r.failures.length);
    line = results.length ? `${results.length - failed.length} of ${results.length} simulators passed` : 'no simulator could be used';
    if (failed.length) line += ` (failed: ${failed.map((r) => r.name).join(', ')})`;
    if (toCome.length) line = `FAILED: stopped before ${toCome.map((d) => d.name).join(', ')}; ${line}`;
    fs.writeFileSync(path.join(out, 'index.md'), indexOf(results, info, meta, toCome));
    fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ app: info, meta, results, toCome: toCome.map((d) => d.name) }, null, 2) + '\n');
    fs.writeFileSync(path.join(out, 'result.txt'), line + '\n');
  };
  save(picked);
  for (let i = 0; i < picked.length; i++) {
    results.push(await runDevice(picked[i], i, app, info, out));
    save(picked.slice(i + 1));
  }
  say('');
  say(`SUMMARY ${line}`);
  for (const r of results) say(`SUMMARY ${r.name} | iOS ${r.os} | ${r.failures.length ? 'FAILED: ' + r.failures.join(' | ') : 'OK'} | ${r.steps.filter((s) => s.result === 'OK').length} ok, ${r.steps.filter((s) => s.result === 'FAILED').length} failed, ${r.steps.filter((s) => s.result === 'SKIPPED').length} skipped`);
  process.exit(results.some((r) => r.failures.length) || !results.length ? 1 : 0);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });

module.exports = { upright, words, indexOf, startTimes };
