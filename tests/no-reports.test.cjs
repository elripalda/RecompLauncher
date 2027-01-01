const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const line = (re) => app.match(new RegExp(`^const ${re} = .*$`, 'm'))[0];

// no_reports in the catalog: its developer doesn't take reports for games run from a launcher.
const noReports = new Function(`${line('noReports')}; return noReports;`)();

test('no_reports is what turns reports off, not no_ask', () => {
  assert.equal(noReports({ no_reports: true }), true);
  assert.equal(noReports({ no_ask: true }), false);
  assert.equal(noReports({}), false);
  assert.equal(noReports(null), false);
});

test("the game's menu has no Report to the Game's Developer for it", () => {
  const item = new Function('t', 'reportUrl', 'noReports', 'goneLine', `${fn('devReportItem')}; return devReportItem;`)((s) => s, () => 'https://x', noReports, () => '');
  assert.equal(item({ repo: 'a/b', no_reports: true }).length, 0);
  assert.equal(item({ repo: 'a/b' }).length, 1);
});

test('the crash window offers no report for it and says why', () => {
  assert.match(app, /noSend = program \|\| noReports\(a\);/);
  assert.match(app, /const gameOwn = [^\n]*!noReports\(a\)/);
  assert.match(app, /noSend \|\| !ours \? '' : `<button type="button" class="btn[^`]*data-x="send">/);
  assert.match(app, /noSend \? '' : `<button type="button" class="btn" data-x="ghreport">/);
  assert.match(app, /noReports\(a\) \? '' : a && !program \? `<button type="button" class="btn\$\{gameOwn \? ' main' : ''\}" data-x="report">/);
  assert.match(app, /\$\{noReports\(a\) \? `<div class="known-fix no-reports" role="note"><b>\$\{esc\(t\('No Reports for This Game'\)\)\}/);
});

test('Windows Security and Troubleshoot leave its developer out too', () => {
  assert.match(app, /a\.repo && !noReports\(a\) \? `<button type="button" class="btn" data-x="gh">/);
  assert.match(app, /noReports\(byId\(id\)\) \? '' : `<button type="button" class="btn main" data-x="send">/);
});

test("the review dialog offers no How to Report Bugs link for it", () => {
  const more = fs.readFileSync(path.join(__dirname, '../ui/more.js'), 'utf8');
  assert.match(more, /const howTo = !noReports\(a\) && /);
});
