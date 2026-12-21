// A stand-in for the iPhone app as the tour's driver sees it: test control (docs/TEST-CONTROL.md)
// answering each of the tour's steps with what a page that works would say. Started by the
// stand-in `xcrun simctl launch` (bin/xcrun). FAKE_SIM_HOW makes it go wrong one way: "stuck" (it
// never gets past its start-up screen), "step-fails" (the Library never draws), "script-error"
// (a script in the page stopped) or "no-bar" (iOS's tab bar never answers the page).
'use strict';

const http = require('node:http');
const steps = require('../../tools/ios-sim/steps.cjs');

const port = Number(process.env.SIMCTL_CHILD_RECOMPLAUNCHER_TEST_CONTROL_PORT);
const token = process.env.SIMCTL_CHILD_RECOMPLAUNCHER_TEST_CONTROL;
const how = process.env.FAKE_SIM_HOW || 'ok';

const named = new Map(Object.keys(steps.STEPS).map((name) => [steps.code(name), name]));
const upright = { tab: 'home', width: 393, height: 852 };
const said = (more) => Object.assign({ stillMoving: 0, pictures: { inSight: 4, loading: 0, broken: 0 }, at: upright, turn: 0 }, more);
const ANSWERS = {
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
  'big-picture': () => said({ at: { width: 852, height: 393 }, turn: 90, wide: true }),
};
const FACTS = { innerWidth: 393, innerHeight: 852, devicePixelRatio: 3, safeArea: { top: 59, right: 0, bottom: 34, left: 0 }, page: { scale: '1' }, htmlClass: 'ios', os: 'ios', stateOs: 'ios', offline: false, games: 40, iosFrame: { select: { answer: null }, show: { answer: { height: 83 } } } };

// The page comes up over three looks: nothing yet, its start-up screen, then Home.
let looks = 0;
function probe() {
  looks += 1;
  if (how === 'stuck') return { ready: 'complete', os: 'ios', tauri: true, phone: true, wall: true, booted: false };
  return { ready: looks > 1 ? 'complete' : 'loading', os: 'ios', tauri: true, phone: looks > 1, wall: looks === 2, booted: looks > 2 };
}

function evalIn(code, args) {
  if (code === steps.PROBE) return probe();
  if (code === steps.FACTS) return how === 'no-bar' ? Object.assign({}, FACTS, { iosFrame: { select: { error: 'no answer in 5 s' } } }) : FACTS;
  if (code === steps.STUCK) return { startUpScreen: { hidden: false, says: 'Loading...' }, says: 'RecompLauncher Loading...' };
  if (code === steps.UPRIGHT) return { at: upright };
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
