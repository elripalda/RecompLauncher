// A stand-in for the iPhone app as the tour's driver sees it: test control (docs/TEST-CONTROL.md)
// answering each of the tour's steps with what a page that works would say, on a fresh install
// (first-time setup opens over Home). Started by the stand-in `xcrun simctl launch` (bin/xcrun).
// FAKE_SIM_HOW makes it go another way: "stuck" (it never gets past its start-up screen),
// "quick-start" (its start-up screen goes while that screen's picture is being taken),
// "set-up-before" (first-time setup had been done), "setup-stays" (setup's button doesn't move it
// on, so it covers every screen after), "setup-loops" (setup goes round its pages and never ends),
// "step-fails" (the Library never draws), "script-error" (a script in the page stopped),
// "no-answer" (iOS never answers the page's ios_frame edges) or "no-room" (the page keeps no room
// for the clock and the Home bar).
'use strict';

const http = require('node:http');
const steps = require('../../tools/ios-sim/steps.cjs');

const port = Number(process.env.SIMCTL_CHILD_RECOMPLAUNCHER_TEST_CONTROL_PORT);
const token = process.env.SIMCTL_CHILD_RECOMPLAUNCHER_TEST_CONTROL;
const how = process.env.FAKE_SIM_HOW || 'ok';

const named = new Map(Object.keys(steps.STEPS).map((name) => [steps.code(name), name]));
const upright = { tab: 'home', width: 393, height: 852 };
// First-time setup's pages. `setupAt` is the one it's on, past the last once it has closed.
const SETUP = ['hello', 'store', 'share', 'account', 'done'];
let setupAt = how === 'set-up-before' ? SETUP.length : 0;
const setupOpen = () => setupAt < SETUP.length;
let bigPicture = false;
const answer = (more) => Object.assign({ stillMoving: 0, pictures: { inSight: 4, loading: 0, broken: 0 }, at: upright, turn: 0 }, more);
// A step's answer. While first-time setup is open it's what the picture shows, as the page says.
const said = (more) => answer(Object.assign(setupOpen() ? { inFront: 'first-time setup' } : {}, more));
const ANSWERS = {
  'setup-page': () => {
    if (!setupOpen()) throw new Error('first-time setup is not showing');
    return answer({ page: SETUP[setupAt], title: 'Setup, ' + SETUP[setupAt], dot: `${setupAt + 1} of ${SETUP.length}`, buttons: ['Continue'] });
  },
  home: () => said({ games: 12 }),
  'home-scrolled': () => said({ scrolledTo: 700 }),
  catalog: () => said({ games: 40 }),
  game: () => said({ game: 'sonic-mania', name: 'Sonic Mania' }),
  'get-sheet': () => said({ stores: ['altstore', 'sidestore'] }),
  library: () => { if (how === 'step-fails') throw new Error('waited 15 s for the library tab to be drawn'); return said({ games: 0 }); },
  achievements: () => said(),
  settings: () => said({ groups: ['look', 'about'] }),
  'settings-group': (args) => said({ title: args.group }),
  search: () => said({ typingIn: true }),
  'search-results': (args) => said({ word: args.word, results: 1 }),
  'home-landscape': () => said({ skipped: 'this build cannot turn itself sideways (ios_frame orient: no such command)' }),
  'big-picture': () => { bigPicture = true; return said({ at: { width: 852, height: 393 }, turn: 90, wide: true }); },
};

// Moving first-time setup on, as its last button does.
function setupNext() {
  if (how === 'setup-stays') throw new Error('waited 8 s for first-time setup to move on from its hello page');
  setupAt += 1;
  if (how === 'setup-loops' && !setupOpen()) setupAt = 0;
  return setupOpen() ? { pressed: 'Continue', closed: false, page: SETUP[setupAt] } : { pressed: 'Start Playing', closed: true };
}

// An iPhone 17 held upright, its page drawn at its own size: iOS's safe area is 59 points at the
// top and 34 at the bottom, and its tab bar 83 points tall. Big Picture mode sends the bar away.
function facts() {
  const kept = (px) => (how === 'no-room' ? '0.00px' : px);
  const page = { scale: '1.0000', top: kept('59.00px'), bottom: kept('34.00px'), left: '0.00px', right: '0.00px', bar: '83.00px' };
  const edges = how === 'no-answer' ? { error: 'no answer in 5 s' } : { answer: { top: 59, left: 0, bottom: 34, right: 0 } };
  const iosFrame = { device: { answer: { system: 'iOS 26.2', model: 'iPhone18,3' } }, edges, room: { answer: { height: bigPicture ? 0 : 83 } } };
  const at = Object.assign({}, upright, { bigPicture });
  return { innerWidth: 393, innerHeight: 852, devicePixelRatio: 3, safeArea: { top: 59, right: 0, bottom: 34, left: 0 }, page, at, inFront: setupOpen() ? 'first-time setup' : '', htmlClass: 'ios', bodyClass: 'phone-on', viewport: 'initial-scale=1,viewport-fit=cover', os: 'ios', stateOs: 'ios', offline: false, games: 40, iosFrame };
}

// The page comes up over a few looks: nothing yet, its start-up screen (still up when it's asked
// again after that screen's picture), then Home. Its clock began when this stand-in did.
const began = Date.now();
let looks = 0;
function probe() {
  looks += 1;
  const clock = { timeOrigin: began, now: Date.now() - began };
  if (how === 'stuck') return Object.assign({ ready: 'complete', os: 'ios', tauri: true, phone: true, wall: true, booted: false }, clock);
  const wallUntil = how === 'quick-start' ? 2 : 3;
  return Object.assign({ ready: looks > 1 ? 'complete' : 'loading', os: 'ios', tauri: true, phone: looks > 1, wall: looks > 1 && looks <= wallUntil, booted: looks > wallUntil }, clock);
}

function evalIn(code, args) {
  if (code === steps.PROBE) return probe();
  if (code === steps.FACTS) return facts();
  if (code === steps.STUCK) return { startUpScreen: { hidden: false, says: 'Loading...' }, says: 'RecompLauncher Loading...' };
  if (code === steps.UPRIGHT) { bigPicture = false; return { at: upright }; }
  if (code === steps.SETUP_SHOWS) return { showing: setupOpen(), doneBefore: !setupOpen() };
  if (code === steps.SETUP_NEXT) return setupNext();
  const name = named.get(code);
  if (!name) throw new Error('the stand-in app was asked something that is not one of the tour\'s steps');
  return ANSWERS[name](args);
}

function tool(name, args) {
  if (name === 'ui_eval') return evalIn(args.code, args.args || {});
  if (name === 'launcher_status') return { version: '0.0.0' };
  if (name !== 'read_logs') throw new Error('Unknown tool: ' + name);
  const lines = [{ t: 0, level: 'warn', text: 'a picture was slow' }];
  if (how === 'script-error') lines.push({ t: 0, level: 'uncaught', text: 'TypeError: undefined is not a function (app.js:12)' });
  return { console: lines };
}

http.createServer((req, res) => {
  const parts = [];
  req.on('data', (c) => parts.push(c));
  req.on('end', () => {
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' }); res.end(JSON.stringify(body)); };
    if (req.headers.authorization !== 'Bearer ' + token) return send(401, { ok: false, error: { code: 'unauthorized', message: 'A valid bearer token is required.' } });
    const msg = JSON.parse(Buffer.concat(parts).toString('utf8'));
    let result;
    try {
      result = { structuredContent: tool(msg.params.name, msg.params.arguments || {}), isError: false };
    } catch (e) {
      result = { structuredContent: { error: e.message }, isError: true };
    }
    send(200, { jsonrpc: '2.0', id: msg.id, result });
  });
}).listen(port, '127.0.0.1');
