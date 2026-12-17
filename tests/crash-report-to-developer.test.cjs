const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// A crash in a game is its developer's to fix, so the crash window's report goes to the game's own
// project page, filled in, and never to RecompLauncher's GitHub (players were filing game crashes
// there from the old Report on GitHub button).
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const constLine = (k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0];
// A const arrow function that spans lines, up to the "};" that closes it.
const constBlock = (k) => app.match(new RegExp(`^const ${k} = [^]*?^};$`, 'm'))[0];

// The crash window for one exit of a game, then a press of one of its buttons: the window's HTML,
// the page it opened and what it put on the clipboard.
async function crashWindow(game, press, log = ['fatal error']) {
  let html = '';
  let onClick = null;
  const opened = [];
  const copied = [];
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0', arch: 'x64',
      homeDirs: { forms: ['C:\\Users\\Someone'], names: ['Someone'] } },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd, args) => {
      if (cmd === 'recent_log') return ['C:\\Users\\Someone\\Games\\g\\game.log', log.join('\n')];
      if (cmd === 'open_url') opened.push(args.url);
      return null;
    },
    navigator: { clipboard: { writeText: async (s) => { copied.push(s); } } },
    setTimeout: (f, ms) => { const h = setTimeout(f, ms); h.unref(); return h; },
    $: () => ({ value: 'It closed on the title screen.' }),
    modal: (h, click) => { html = h; onClick = click; return {}; },
    troubleshootModal() {}, byId: () => game, isServer: () => false, bootNote: () => '', toast() {}, fail(e) { throw e; },
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const lines = ['verKey', 'noReports', 'isLab', 'isSF', 'isFJ', 'sfName', 'fjPath', 'repoHome', 'repoIssues', 'reportUrl'].map(constLine);
  const blocks = ['newIssueUrl', 'crashReport'].map(constBlock);
  const fns = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn);
  vm.runInContext([...lines, ...blocks, ...fns].join('\n'), c);
  // Windows' access violation: a crash inside the game itself.
  await c.crashModal({ id: 'g', code: -1073741819, secs: 120, started: 0 });
  if (press) await onClick({ dataset: { x: press } }, () => {});
  return { html, opened, copied };
}

test('a game crash offers Report to the Developer as the main button, and nothing for our GitHub', async () => {
  const w = await crashWindow({ id: 'g', repo: 'dev/game' });
  assert.match(w.html, /class="btn main" data-x="report">Report to the Developer</);
  assert.equal(w.html.split('data-x="report"').length, 2, 'one Report to the Developer');
  assert.ok(!w.html.includes('ghreport'));
  assert.ok(!w.html.includes('elripalda/RecompLauncher'));
});

test("Report to the Developer opens a filled-in issue on the game's own GitHub", async () => {
  const w = await crashWindow({ id: 'g', repo: 'dev/game' }, 'report');
  assert.equal(w.opened.length, 1);
  const u = new URL(w.opened[0]);
  assert.equal(u.origin + u.pathname, 'https://github.com/dev/game/issues/new');
  assert.match(u.searchParams.get('title'), /^Crash: Game closed with code -1073741819/);
  const body = u.searchParams.get('body');
  assert.match(body, /\*\*What happened:\*\* It closed on the title screen\./);
  assert.match(body, /- RecompLauncher: 1\.0\.0/);
  assert.match(body, /```text\nfatal error\n```/);
  // The player's name in the log's folder stays out of a public issue.
  assert.ok(!/someone/i.test(body), body);
});

test('a GitLab project gets its own issue fields', async () => {
  const w = await crashWindow({ id: 'g', repo: 'gitlab:dev/game' }, 'report');
  const u = new URL(w.opened[0]);
  assert.equal(u.origin + u.pathname, 'https://gitlab.com/dev/game/-/issues/new');
  assert.match(u.searchParams.get('issue[title]'), /^Crash: Game closed/);
  assert.match(u.searchParams.get('issue[description]'), /RecompLauncher: 1\.0\.0/);
});

test('a Forgejo project gets an issue on its own server', async () => {
  const w = await crashWindow({ id: 'g', repo: 'forgejo:git.example.org/dev/game' }, 'report');
  const u = new URL(w.opened[0]);
  assert.equal(u.origin + u.pathname, 'https://git.example.org/dev/game/issues/new');
  assert.match(u.searchParams.get('title'), /^Crash: Game closed/);
});

test('SourceForge, which has no issue page to fill in, gets the details on the clipboard', async () => {
  const w = await crashWindow({ id: 'g', repo: 'sourceforge:game' }, 'report');
  assert.deepEqual(w.opened, ['https://sourceforge.net/projects/game/support']);
  assert.match(w.copied[0], /^Crash: Game closed with code -1073741819/);
  assert.ok(!/someone/i.test(w.copied[0]));
});

test("a report page the catalog names gets the details on the clipboard", async () => {
  const w = await crashWindow({ id: 'g', repo: 'dev/game', report_url: 'https://discord.gg/game' }, 'report');
  assert.deepEqual(w.opened, ['https://discord.gg/game']);
  assert.match(w.copied[0], /RecompLauncher: 1\.0\.0/);
});

test('a game with no project page offers no report, only Copy details', async () => {
  const w = await crashWindow({ id: 'g' });
  assert.ok(!w.html.includes('data-x="report"'));
  assert.match(w.html, /data-x="copy">Copy details</);
});
