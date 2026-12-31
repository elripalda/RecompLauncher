const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r/g, '');
const app = read('ui/app.js');
const phone = read('ui/phone.js');

const oneLine = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const block = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

function context() {
  const ctx = vm.createContext({
    MI: {},
    t: (s) => s,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    esc: (s) => String(s),
  });
  const lines = ['isSF', 'isFJ', 'isLab', 'sfName', 'fjPath', 'fjServer', 'hostName', 'repoHome', 'repoIssues', 'reportUrl', 'noReports', 'goneButton'];
  for (const name of lines) vm.runInContext(oneLine(name), ctx);
  for (const name of ['goneLine', 'projectItem', 'devReportItem', 'menuRows']) vm.runInContext(block(name), ctx);
  return ctx;
}

// The desktop menu's rows for a game's project page and its developer report.
function rows(entry) {
  const ctx = context();
  ctx.entry = entry;
  return vm.runInContext('menuRows([...projectItem(entry), ...devReportItem(entry)])', ctx);
}

const LINE = 'This project is no longer on GitHub.';

test('a game whose project is there keeps both buttons as they were', () => {
  const html = rows({ repo: 'owner/game' });
  assert.match(html, /data-url="https:\/\/github\.com\/owner\/game"/);
  assert.match(html, /data-url="https:\/\/github\.com\/owner\/game\/issues"/);
  assert.doesNotMatch(html, /disabled/);
  assert.doesNotMatch(html, /no longer/);
});

test('a gone project greys both buttons and says why on each', () => {
  const html = rows({ repo: 'owner/game', project_gone: true });
  assert.equal(html.match(/<button [^>]*disabled/g).length, 2);
  assert.equal(html.split(LINE).length - 1, 2);
  assert.doesNotMatch(html, /data-url|data-act/);
});

test('the line names the host the button names', () => {
  const html = rows({ repo: 'gitlab:group/game', project_gone: true });
  assert.ok(html.includes('This project is no longer on GitLab.'));
});

test('a report link that goes somewhere else stays', () => {
  const html = rows({ repo: 'owner/game', project_gone: true, report_url: 'https://example.com/report' });
  assert.match(html, /data-url="https:\/\/example\.com\/report"/);
  assert.equal(html.split(LINE).length - 1, 1);
});

for (const link of ['https://github.com/owner/game/issues', 'https://github.com/Owner/Game?x=1', 'https://github.com/Owner/Game#readme']) {
  test(`a report link to the gone project is greyed out however it's written (${link})`, () => {
    const html = rows({ repo: 'Owner/Game', project_gone: true, report_url: link });
    assert.equal(html.split(LINE).length - 1, 2);
  });
}

test('a project whose name only starts the same is another page', () => {
  const ctx = context();
  ctx.entry = { repo: 'owner/game', project_gone: true };
  assert.equal(vm.runInContext("goneLine(entry, 'https://github.com/owner/game-two')", ctx), '');
});

test('the tickets of a SourceForge project that\'s gone are gone too', () => {
  const ctx = context();
  ctx.entry = { repo: 'sourceforge:athelas', project_gone: true };
  assert.match(vm.runInContext("goneLine(entry, 'https://sourceforge.net/p/athelas/tickets/')", ctx), /SourceForge/);
  assert.equal(vm.runInContext("goneLine(entry, 'https://sourceforge.net/p/athelasx/tickets/')", ctx), '');
});

// The phone layout's quick menu for a game.
function phoneMenu(entry) {
  const ctx = context();
  let html = '';
  Object.assign(ctx, {
    S: { library: {} },
    P: { stack: [] },
    appOf: () => entry,
    stateOf: () => 'get',
    isSaved: () => false,
    ownApp: () => false,
    ic: () => '',
    sheetHead: () => '',
    sheet: (s) => { html = s; },
  });
  vm.runInContext(phone.match(/^ {2}function menuSheet\([^]*?^ {2}}/m)[0], ctx);
  vm.runInContext("menuSheet('game')", ctx);
  return html;
}

test("the phone layout opens a project page that's there", () => {
  const html = phoneMenu({ id: 'game', repo: 'owner/game' });
  assert.match(html, /data-act="project"/);
  assert.doesNotMatch(html, /no longer/);
});

test("the phone layout greys a gone project's page and says why", () => {
  const html = phoneMenu({ id: 'game', repo: 'owner/game', project_gone: true });
  assert.doesNotMatch(html, /data-act="project"/);
  assert.match(html, new RegExp(`disabled>.*Open the Project Page.*${LINE}`));
});
