const { test } = require('node:test');
const assert = require('node:assert/strict');
const triage = require('../.github/scripts/triage-issues.js');

const AKIBOT = { id: 'akibot', name: 'AkiBot', repo: 'Razoc/Akibot' };
const CRASH = {
  number: 522,
  state: 'open',
  title: 'Crash: AkiBot closed with code 321',
  body: '**What happened:** \n\n- Game: AkiBot v0.3.6 (akibot)\n- Closed with code 321 after 319 s',
  labels: [],
  author_association: 'NONE',
};

// A stand-in for the GitHub client: repos.get answers with `repoAnswer` (data, or an error to throw)
// and everything the bot does to the issue is written down.
function fakeGitHub(repoAnswer) {
  const done = { comments: [], labels: [], closed: false, repoCalls: 0 };
  const github = {
    rest: {
      issues: {
        getLabel: async () => ({}),
        createLabel: async () => ({}),
        addLabels: async ({ labels }) => { done.labels.push(...labels); },
        createComment: async ({ body }) => { done.comments.push(body); },
        update: async ({ state }) => { done.closed = state === 'closed'; },
      },
      repos: {
        get: async () => {
          done.repoCalls += 1;
          if (repoAnswer instanceof Error) throw repoAnswer;
          return { data: repoAnswer };
        },
      },
    },
    paginate: async () => [],
  };
  return { github, done };
}

function httpError(status) {
  const e = new Error(`HTTP ${status}`);
  e.status = status;
  return e;
}

async function run(github, apps = [AKIBOT], issue = CRASH) {
  const saved = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ apps }) });
  const warnings = [];
  const core = { info() {}, warning: (w) => warnings.push(w) };
  const context = { repo: { owner: 'elripalda', repo: 'RecompLauncher' }, eventName: 'issues', payload: { action: 'opened', issue } };
  try {
    await triage({ github, context, core });
  } finally {
    global.fetch = saved;
  }
  return warnings;
}

// A crash report as the window writes it, of a game that ran `secs` and logged `lines`.
const ranFor = (secs, lines) => ({ ...CRASH, body: `**What happened:** \n\n- Game: AkiBot v0.3.6 (akibot)\n- Closed with code 1 after ${secs} s\n\nLast lines of akibot.log:\n\`\`\`text\n${lines}\n\`\`\`` });

test('a setup line of a game that ran for minutes doesn\'t keep its report here', async () => {
  const { github, done } = fakeGitHub({ full_name: 'Razoc/Akibot', archived: false, has_issues: true });
  await run(github, [AKIBOT], ranFor(300, 'Put your disc image in the games folder\nframe 9000'));
  assert.equal(done.closed, true);
});

test('a game whose GitHub is there gets the ready-made report link', async () => {
  const { github, done } = fakeGitHub({ full_name: 'Razoc/Akibot', archived: false, has_issues: true });
  await run(github);
  assert.match(done.comments[0], /Report it to them here\]\(https:\/\/github\.com\/Razoc\/Akibot\/issues\/new\?title=/);
  assert.equal(done.closed, true);
});

test('a game whose GitHub is gone gets told so, with no dead link', async () => {
  const { github, done } = fakeGitHub(httpError(404));
  await run(github);
  assert.match(done.comments[0], /AkiBot's GitHub page \(https:\/\/github\.com\/Razoc\/Akibot\) is gone/);
  assert.match(done.comments[0], /nothing we can do until the developer brings it back/);
  assert.doesNotMatch(done.comments[0], /issues\/new/);
  assert.equal(done.closed, true);
});

test('an archived GitHub is said to take no new reports', async () => {
  const { github, done } = fakeGitHub({ full_name: 'Razoc/Akibot', archived: true, has_issues: true });
  await run(github);
  assert.match(done.comments[0], /is archived, so it doesn't take new reports/);
  assert.doesNotMatch(done.comments[0], /issues\/new/);
});

test('a GitHub with issues turned off is said to take no reports', async () => {
  const { github, done } = fakeGitHub({ full_name: 'Razoc/Akibot', archived: false, has_issues: false });
  await run(github);
  assert.match(done.comments[0], /turned off reports on its GitHub page/);
  assert.doesNotMatch(done.comments[0], /issues\/new/);
});

test('when GitHub is rate limited the link is posted as before', async () => {
  const { github, done } = fakeGitHub(httpError(403));
  const warnings = await run(github);
  assert.match(done.comments[0], /Report it to them here\]\(https:\/\/github\.com\/Razoc\/Akibot\/issues\/new/);
  assert.equal(warnings.length, 1);
});

test('when GitHub can not be reached the link is posted as before', async () => {
  const { github, done } = fakeGitHub(new Error('getaddrinfo ENOTFOUND api.github.com'));
  await run(github);
  assert.match(done.comments[0], /Report it to them here\]/);
});

// What the crash window offers its setup for is the launcher's to look at, not the developer's.
for (const line of ['No ROM was given.', 'Place your US disc ISO beside Akibot.exe.', 'AkiBot isn\'t set up yet: it names no game files.', 'Entrypoint XEX not found.']) {
  test(`a crash whose log says "${line}" stays open`, async () => {
    const { github, done } = fakeGitHub({ archived: false, has_issues: true });
    await run(github, [AKIBOT], ranFor(3, line));
    assert.deepEqual(done, LOOK);
  });
}

test('the comment says the details are filled in only when the link has them', async () => {
  const there = fakeGitHub({ archived: false, has_issues: true });
  await run(there.github);
  assert.match(there.done.comments[0], /\*\* \(the details are filled in\)\./);
  const elsewhere = fakeGitHub({});
  await run(elsewhere.github, [{ ...AKIBOT, repo: 'gitlab:razoc/akibot' }]);
  assert.match(elsewhere.done.comments[0], /issues\/new\)\*\*\.\n/);
});

test('games reported somewhere other than GitHub are not checked', async () => {
  const { github, done } = fakeGitHub(httpError(404));
  await run(github, [{ ...AKIBOT, repo: 'gitlab:razoc/akibot' }]);
  assert.equal(done.repoCalls, 0);
  assert.match(done.comments[0], /https:\/\/gitlab\.com\/razoc\/akibot\/-\/issues\/new/);
});

test('a github.com report_url is checked against its repo', async () => {
  const { github, done } = fakeGitHub(httpError(404));
  await run(github, [{ ...AKIBOT, repo: 'Someone/Else', report_url: 'https://github.com/Razoc/Akibot/issues' }]);
  assert.match(done.comments[0], /\(https:\/\/github\.com\/Razoc\/Akibot\) is gone/);
});

// The by-hand sweep rewrites the bot's comments on closed crash issues to the current wording.
async function sweep(github, oldComment) {
  const closed = { ...CRASH, state: 'closed' };
  github.rest.issues.listForRepo = async () => {};
  github.rest.issues.listComments = async () => {};
  github.rest.issues.updateComment = async ({ body }) => { github.updated = body; };
  github.paginate = async (method, args) => {
    if (method === github.rest.issues.listComments) return [{ id: 1, user: { login: 'github-actions[bot]' }, body: oldComment }];
    return args.state === 'closed' ? [closed] : [];
  };
  const saved = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ apps: [AKIBOT] }) });
  const context = { repo: { owner: 'elripalda', repo: 'RecompLauncher' }, eventName: 'workflow_dispatch', payload: {} };
  try {
    await triage({ github, context, core: { info() {}, warning() {} } });
  } finally {
    global.fetch = saved;
  }
}

test('the sweep swaps an old link for the "gone" note once the repo is gone', async () => {
  const { github } = fakeGitHub(httpError(404));
  await sweep(github, 'old comment with a link');
  assert.match(github.updated, /is gone/);
});

test('the sweep leaves comments alone when GitHub does not answer', async () => {
  const { github } = fakeGitHub(httpError(503));
  await sweep(github, 'AkiBot is gone note');
  assert.equal(github.updated, undefined);
});

test('issues being off does not drop a report_url that goes to Discussions', async () => {
  const { github, done } = fakeGitHub({ full_name: 'Razoc/Akibot', archived: false, has_issues: false });
  await run(github, [{ ...AKIBOT, report_url: 'https://github.com/Razoc/Akibot/discussions' }]);
  assert.match(done.comments[0], /Report it to them here\]\(https:\/\/github\.com\/Razoc\/Akibot\/discussions\)/);
});

test('issues being off is still said for a report_url that goes to Issues', async () => {
  const { github, done } = fakeGitHub({ full_name: 'Razoc/Akibot', archived: false, has_issues: false });
  await run(github, [{ ...AKIBOT, report_url: 'https://github.com/Razoc/Akibot/issues/new' }]);
  assert.match(done.comments[0], /turned off reports on its GitHub page/);
});

// A "Something broke" form filed as a game's problem, with this under "What happened?".
const form = (what) => ({
  number: 600,
  state: 'open',
  title: 'Something is wrong with AkiBot',
  body: ["What's it about?", 'A game crashes or runs badly', 'Which game?', 'AkiBot', 'What happened?', what, 'Your PC', 'Windows 11, installed on D:'].map((x, i) => (i % 2 ? x : `### ${x}`)).join('\n\n'),
  labels: [],
  author_association: 'NONE',
});
async function file(what) {
  const { github, done } = fakeGitHub({ archived: false, has_issues: true });
  await run(github, [AKIBOT], form(what));
  return done;
}
const LOOK = { comments: [], labels: ['needs a look'], closed: false, repoCalls: 0 };

test('a report that points at the launcher after its first line is kept open for someone to read', async () => {
  assert.deepEqual(await file('System: Android\n\nSteps:\n1. Open its page.\n2. Tap Install and wait for it.\n3. The button says Install again.'), LOOK);
});

test('a report with headings of its own is read to its end', async () => {
  assert.deepEqual(await file('### Summary\n\nIt closes.\n\n### Steps\n\nRun Easy Setup, then Play.'), LOOK);
});

test('a game\'s problem told in several lines goes to its developer', async () => {
  const done = await file('It closes in the second level.\n\nEvery time, right after the bridge.');
  assert.match(done.comments[0], /Report it to them here\]/);
  assert.deepEqual(done.labels, ['not a launcher bug']);
  assert.equal(done.closed, true);
});

test('a pasted log that names the launcher does not keep a game\'s problem open', async () => {
  const done = await file('It closes in the second level.\n\n```\nloading C:/RecompLauncher/AkiBot/data.bin\ninstall ok\n```');
  assert.equal(done.closed, true);
});

test('a log pasted a few spaces in does not keep a game\'s problem open', async () => {
  const done = await file('It closes in the second level.\n\n  ```\n  loading C:/RecompLauncher/AkiBot/data.bin\n  ```');
  assert.equal(done.closed, true);
});

test('the launcher\'s exported logs attached do not keep a game\'s problem open', async () => {
  const done = await file('It closes in the second level.\n\n[RecompLauncher-logs.zip](https://github.com/user-attachments/files/1/RecompLauncher-logs.zip)');
  assert.equal(done.closed, true);
});
