// The iPhone simulator tour's results branch (tools/ios-sim/publish.cjs), against a repository
// made for the test: what lands on the branch, what is dropped, and two Macs pushing together.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const publish = require('../tools/ios-sim/publish.cjs');

const TOOL = path.join(__dirname, '..', 'tools/ios-sim/publish.cjs');
// The tool runs on a Mac, with a Mac's git and tar.
const skip = process.platform === 'win32' ? 'the results are only ever published from a Mac' : false;

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

// A server's repository and a checkout of it, as the workflow has them.
function repos(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-sim-publish-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const origin = path.join(dir, 'origin.git'), checkout = path.join(dir, 'checkout');
  execFileSync('git', ['init', '-q', '--bare', origin]);
  execFileSync('git', ['init', '-q', checkout]);
  git(checkout, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(checkout, 'Cargo.toml'), 'changed by the build\n');
  return { dir, origin, checkout };
}

// One tour's folder.
function tour(dir, name, result) {
  const from = path.join(dir, name);
  fs.mkdirSync(path.join(from, 'iphone-17'), { recursive: true });
  fs.writeFileSync(path.join(from, 'index.md'), `# ${name}\n`);
  fs.writeFileSync(path.join(from, 'result.txt'), result + '\n');
  fs.writeFileSync(path.join(from, 'iphone-17', '01-home.jpg'), 'a picture');
  // The launcher's .gitignore leaves logs out; the results keep theirs.
  fs.writeFileSync(path.join(from, 'iphone-17', 'trail.log'), 'a log');
  return from;
}

const send = (r, from, sha, name, now, keep = 3) => publish.publish({ repo: r.checkout, from, branch: 'shots', sha, name, keep, run: '', now });
const files = (r) => git(r.origin, 'ls-tree', '-r', '--name-only', 'shots').trim().split('\n');
const show = (r, file) => git(r.origin, 'show', 'shots:' + file);

test('the first tour makes the branch: its folder under the commit and the Mac, and a list of what is there', { skip }, async (t) => {
  const r = repos(t);
  assert.equal(await send(r, tour(r.dir, 'a', '4 of 4 simulators passed'), 'abc1234', 'macos-15', '2026-12-21T06:00:00.000Z'), true);
  assert.deepEqual(files(r), ['README.md', 'abc1234/.when', 'abc1234/macos-15/README.md', 'abc1234/macos-15/index.md', 'abc1234/macos-15/iphone-17/01-home.jpg', 'abc1234/macos-15/iphone-17/trail.log', 'abc1234/macos-15/result.txt']);
  // The tour's page is also the one GitHub shows for its folder.
  assert.equal(show(r, 'abc1234/macos-15/README.md'), show(r, 'abc1234/macos-15/index.md'));
  assert.match(show(r, 'README.md'), /\| abc1234 \| \[macos-15\]\(abc1234\/macos-15\/index\.md\) \| 4 of 4 simulators passed \| 2026-12-21 06:00 UTC \|/);
  // The checkout the build is in stays as it was: nothing added, nothing committed.
  assert.equal(git(r.checkout, 'status', '--short').trim(), '?? Cargo.toml');
});

test('a second Mac\'s tour of the same commit lands beside the first, and the branch stays one commit', { skip }, async (t) => {
  const r = repos(t);
  await send(r, tour(r.dir, 'a', '4 of 4 simulators passed'), 'abc1234', 'macos-15', '2026-12-21T06:00:00.000Z');
  await send(r, tour(r.dir, 'b', '4 of 5 simulators passed (failed: iPhone Duo)'), 'abc1234', 'xcode-27', '2026-12-21T06:05:00.000Z');
  assert.ok(files(r).includes('abc1234/macos-15/index.md'));
  assert.ok(files(r).includes('abc1234/xcode-27/index.md'));
  assert.match(show(r, 'README.md'), /\[xcode-27\]\(abc1234\/xcode-27\/index\.md\) \| 4 of 5 simulators passed \(failed: iPhone Duo\)/);
  assert.equal(git(r.origin, 'rev-list', '--count', 'shots').trim(), '1');
});

test('a tour run again for the same commit and Mac replaces the one before', { skip }, async (t) => {
  const r = repos(t);
  const first = tour(r.dir, 'a', '0 of 1 simulators passed');
  fs.writeFileSync(path.join(first, 'iphone-17', '02-boot-timeout.jpg'), 'a picture');
  await send(r, first, 'abc1234', 'macos-15', '2026-12-21T06:00:00.000Z');
  await send(r, tour(r.dir, 'b', '1 of 1 simulators passed'), 'abc1234', 'macos-15', '2026-12-21T07:00:00.000Z');
  assert.ok(!files(r).includes('abc1234/macos-15/iphone-17/02-boot-timeout.jpg'));
  assert.equal(show(r, 'abc1234/macos-15/result.txt'), '1 of 1 simulators passed\n');
});

test('only the newest commits are kept', { skip }, async (t) => {
  const r = repos(t);
  const shas = ['aaaa111', 'bbbb222', 'cccc333', 'dddd444'];
  for (const [i, sha] of shas.entries()) await send(r, tour(r.dir, sha, 'ok ' + sha), sha, 'macos-15', `2026-12-21T0${i}:00:00.000Z`);
  const kept = [...new Set(files(r).filter((f) => f.includes('/')).map((f) => f.split('/')[0]))];
  assert.deepEqual(kept.sort(), ['bbbb222', 'cccc333', 'dddd444']);
  // Newest first in the list.
  const listed = show(r, 'README.md').split('\n').filter((l) => /^\| [a-d]{4}/.test(l)).map((l) => l.slice(2, 9));
  assert.deepEqual(listed, ['dddd444', 'cccc333', 'bbbb222']);
});

test('a tour that never ran leaves a page that says so', { skip }, async (t) => {
  const r = repos(t);
  const from = path.join(r.dir, 'nothing');
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, 'build-log.txt'), 'error: the build stopped\n');
  await publish.publish({ repo: r.checkout, from, branch: 'shots', sha: 'abc1234', name: 'xcode-27', keep: 3, run: 'https://example.invalid/run/7', now: '2026-12-21T06:00:00.000Z' });
  assert.match(show(r, 'abc1234/xcode-27/index.md'), /it never ran[^]*\[The run's log\]\(https:\/\/example\.invalid\/run\/7\)[^]*`build-log\.txt`/);
  assert.match(show(r, 'README.md'), /\| FAILED: the job stopped before the tour \|/);
  assert.equal(show(r, 'abc1234/xcode-27/build-log.txt'), 'error: the build stopped\n');
});

test('two Macs publishing at the same moment both land', { skip }, async (t) => {
  const r = repos(t);
  await send(r, tour(r.dir, 'first', 'ok'), 'aaaa111', 'macos-15', '2026-12-21T05:00:00.000Z');
  // Each Mac has a checkout of its own.
  const one = (name) => new Promise((ok) => {
    const checkout = path.join(r.dir, 'checkout-' + name);
    execFileSync('git', ['init', '-q', checkout]);
    git(checkout, 'remote', 'add', 'origin', r.origin);
    const args = [TOOL, '--from', tour(r.dir, name, 'ok ' + name), '--branch', 'shots', '--sha', 'bbbb222', '--name', name];
    spawn(process.execPath, args, { cwd: checkout, stdio: 'ignore' }).on('exit', ok);
  });
  assert.deepEqual(await Promise.all([one('macos-15'), one('xcode-27')]), [0, 0]);
  for (const f of ['aaaa111/macos-15/index.md', 'bbbb222/macos-15/index.md', 'bbbb222/xcode-27/index.md']) assert.ok(files(r).includes(f), f);
});

test('a push the server refuses is tried again, then given up', { skip }, async (t) => {
  const r = repos(t);
  // A server that takes nothing.
  fs.mkdirSync(path.join(r.origin, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(r.origin, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const tries = [];
  t.mock.method(console, 'log', (line) => tries.push(line));
  t.mock.method(global, 'setTimeout', (fn) => setImmediate(fn));
  assert.equal(await send(r, tour(r.dir, 'a', 'ok'), 'abc1234', 'macos-15', '2026-12-21T06:00:00.000Z'), false);
  assert.equal(tries.filter((l) => /didn't land/.test(l)).length, 6);
});

test('the folders that are dropped are the ones written longest ago', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-sim-prune-test-'));
  for (const [sha, when] of [['aaaa111', '2026-12-20T10:00:00.000Z'], ['bbbb222', '2026-12-21T10:00:00.000Z'], ['cccc333', '2026-12-19T10:00:00.000Z']]) {
    fs.mkdirSync(path.join(dir, sha));
    fs.writeFileSync(path.join(dir, sha, '.when'), when + '\n');
  }
  // A folder that isn't a commit's (no time written in it) is left alone.
  fs.mkdirSync(path.join(dir, 'notes'));
  assert.deepEqual(publish.prune(dir, 2), ['cccc333']);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['aaaa111', 'bbbb222', 'notes']);
  assert.deepEqual(publish.commits(dir).map((c) => c.sha), ['bbbb222', 'aaaa111']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('what the games\' test said is kept, on a page with its pictures', { skip }, async (t) => {
  const r = repos(t);
  const from = path.join(r.dir, 'play');
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, 'result.txt'), 'NOT OK  the launcher starts\n1 NOT OK\n');
  fs.writeFileSync(path.join(from, '01-no-start.jpg'), 'a picture');
  await send(r, from, 'abc1234', 'play-macos-15', '2026-12-21T06:00:00.000Z');
  assert.match(show(r, 'abc1234/play-macos-15/result.txt'), /^NOT OK {2}the launcher starts\n/);
  const page = show(r, 'abc1234/play-macos-15/index.md');
  assert.match(page, /NOT OK {2}the launcher starts/);
  assert.match(page, /01-no-start\.jpg/);
});
