#!/usr/bin/env node
// Puts one tour's pictures and logs on the results branch, where they can be read with `git fetch`.
//
//   node tools/ios-sim/publish.cjs --from <the tour's folder> --branch <results branch>
//       --sha <short commit> --name <which Mac> [--keep 3] [--run <the run's address>]
//
// The branch is one commit with no history: <commit>/<Mac>/ for the newest few commits, and a
// README.md listing them. Each push rebuilds that commit from what's there plus this tour, and only
// lands if nobody else pushed meanwhile (two Macs finish close together), else it starts again.
// Run from the repository's checkout, whose `origin` and sign-in it uses.
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TRIES = 6;
const WHEN = '.when';

function argOf(name) {
  const at = process.argv.indexOf('--' + name);
  return at >= 0 ? process.argv[at + 1] || '' : '';
}

function git(repo, args, o = {}) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: o.env || process.env, input: o.input, stdio: ['pipe', 'pipe', o.quiet ? 'ignore' : 'inherit'], maxBuffer: 512 * 1024 * 1024 });
}

// The branch's commit on the server, '' when the branch isn't there yet.
function remoteHead(repo, branch) {
  try {
    return git(repo, ['ls-remote', '--exit-code', 'origin', `refs/heads/${branch}`], { quiet: true }).split(/\s/)[0];
  } catch (e) {
    // 2 is git's "no such branch"; anything else is the server not answering.
    if (e.status === 2) return '';
    throw e;
  }
}

// The commits' folders, newest first by when each was last written.
function commits(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const stamp = path.join(dir, e.name, WHEN);
    if (!e.isDirectory() || !fs.existsSync(stamp)) continue;
    out.push({ sha: e.name, when: fs.readFileSync(stamp, 'utf8').trim() });
  }
  return out.sort((a, b) => b.when.localeCompare(a.when) || a.sha.localeCompare(b.sha));
}

// Drops all but the newest `keep` commits' folders. Answers the ones dropped.
function prune(dir, keep) {
  const old = commits(dir).slice(keep);
  for (const c of old) fs.rmSync(path.join(dir, c.sha), { recursive: true, force: true });
  return old.map((c) => c.sha);
}

function readme(dir) {
  const lines = ['# iPhone simulator tour: results', ''];
  lines.push('Pictures and logs of the iPhone app on iOS simulators, from the launcher\'s "iOS simulator" workflow (`tools/ios-sim`). Newest first. Only the newest commits are kept, and this branch has no history: fetch it again instead of pulling.', '');
  lines.push('| Commit | Mac | Result | When |', '| --- | --- | --- | --- |');
  for (const c of commits(dir)) {
    const base = path.join(dir, c.sha);
    const macs = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
    for (const mac of macs) {
      const file = path.join(base, mac, 'result.txt');
      const result = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n')[0] : 'no result';
      lines.push(`| ${c.sha} | [${mac}](${c.sha}/${mac}/index.md) | ${result} | ${c.when.replace('T', ' ').slice(0, 16)} UTC |`);
    }
  }
  return lines.join('\n') + '\n';
}

// The page the README links to, for a test that doesn't write its own (the games'): what it said,
// then its pictures. One that never ran still leaves a page saying so, so a missing folder never
// means "passed".
function stub(from, run) {
  fs.mkdirSync(from, { recursive: true });
  if (fs.existsSync(path.join(from, 'index.md'))) return;
  if (fs.existsSync(path.join(from, 'result.txt'))) {
    const said = fs.readFileSync(path.join(from, 'result.txt'), 'utf8').trim();
    const pictures = fs.readdirSync(from).filter((f) => /\.(png|jpg)$/.test(f)).sort();
    fs.writeFileSync(path.join(from, 'index.md'), ['# What worked', '', '```', said, '```', '', ...pictures.map((f) => `### ${f}\n\n<img src="${f}" width="300">\n`)].join('\n'));
    return;
  }
  const kept = fs.readdirSync(from).filter((f) => !f.startsWith('.')).map((f) => `\`${f}\``).join(', ');
  const text = `# iPhone simulator tour: it never ran\n\nThe job stopped before any simulator was started (the build, most likely).${run ? ` [The run's log](${run}) says where.` : ''}${kept ? ` Kept here: ${kept}.` : ''}\n`;
  fs.writeFileSync(path.join(from, 'index.md'), text);
  fs.writeFileSync(path.join(from, 'result.txt'), 'FAILED: the job stopped before the tour\n');
}

function copyInto(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}

// One try: the branch as it is, plus this tour, as a new commit. Answers false when someone else
// pushed first.
function attempt(o, tmp) {
  const tree = path.join(tmp, 'tree');
  fs.rmSync(tree, { recursive: true, force: true });
  fs.mkdirSync(tree, { recursive: true });
  const old = remoteHead(o.repo, o.branch);
  if (old) {
    git(o.repo, ['fetch', '--no-tags', '--depth', '1', 'origin', `+refs/heads/${o.branch}:refs/ios-sim/results`], { quiet: true });
    const tar = execFileSync('git', ['-C', o.repo, 'archive', '--format=tar', 'refs/ios-sim/results'], { maxBuffer: 1024 * 1024 * 1024 });
    execFileSync('tar', ['-x', '-C', tree], { input: tar });
  }
  const folder = path.join(tree, o.sha, o.name);
  copyInto(o.from, folder);
  // GitHub shows a folder's README.md under its list of files: the tour's page, pictures and all.
  fs.copyFileSync(path.join(folder, 'index.md'), path.join(folder, 'README.md'));
  fs.writeFileSync(path.join(tree, o.sha, WHEN), o.now + '\n');
  const dropped = prune(tree, o.keep);
  fs.writeFileSync(path.join(tree, 'README.md'), readme(tree));
  // A commit made beside the checkout, from that folder and with an index of its own, so the
  // checkout stays as it was.
  const who = { GIT_AUTHOR_NAME: 'github-actions[bot]', GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com' };
  const gitDir = git(o.repo, ['rev-parse', '--absolute-git-dir']).trim();
  const env = Object.assign({}, process.env, who, { GIT_COMMITTER_NAME: who.GIT_AUTHOR_NAME, GIT_COMMITTER_EMAIL: who.GIT_AUTHOR_EMAIL, GIT_DIR: gitDir, GIT_WORK_TREE: tree, GIT_INDEX_FILE: path.join(tmp, 'index') });
  fs.rmSync(env.GIT_INDEX_FILE, { force: true });
  // -f: the checkout's ignore rules are for the launcher's files, not these.
  git(tree, ['add', '-A', '-f', '.'], { env });
  const written = git(tree, ['write-tree'], { env }).trim();
  const commit = git(tree, ['commit-tree', written, '-m', `Simulator tour of ${o.sha} on ${o.name}`], { env }).trim();
  try {
    git(o.repo, ['push', 'origin', `${commit}:refs/heads/${o.branch}`, `--force-with-lease=refs/heads/${o.branch}:${old}`]);
  } catch (e) {
    return false;
  }
  console.log(`Published ${o.sha}/${o.name}/ to ${o.branch} (${commit.slice(0, 7)})${dropped.length ? ', dropped ' + dropped.join(', ') : ''}.`);
  return true;
}

async function publish(o) {
  stub(o.from, o.run);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-sim-publish-'));
  try {
    for (let i = 1; i <= TRIES; i++) {
      let why = 'someone else pushed first, or the server refused it';
      // Anything that goes wrong on the way (the server not answering, say) is worth another try.
      try { if (attempt(o, tmp)) return true; } catch (e) { why = String(e.message).split('\n')[0]; }
      console.log(`The push didn't land (try ${i} of ${TRIES}): ${why}.`);
      // Two Macs trying again together shouldn't collide again.
      await new Promise((ok) => setTimeout(ok, 1000 + Math.floor(Math.random() * 5000)));
    }
    return false;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const o = { repo: process.cwd(), from: path.resolve(argOf('from')), branch: argOf('branch'), sha: argOf('sha'), name: argOf('name'), keep: Number(argOf('keep')) || 3, run: argOf('run'), now: new Date().toISOString() };
  if (!argOf('from') || !o.branch || !/^[0-9a-f]{4,40}$/.test(o.sha) || !/^[\w.-]+$/.test(o.name)) {
    console.error('usage: publish.cjs --from <folder> --branch <results branch> --sha <short commit> --name <which Mac> [--keep 3] [--run <address>]');
    process.exit(2);
  }
  publish(o).then((landed) => {
    if (landed) return;
    console.log(`::error title=iOS simulator::the results could not be pushed to ${o.branch}`);
    process.exit(1);
  });
}

module.exports = { commits, prune, readme, stub, publish };
