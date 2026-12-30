const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// A function declaration out of app.js, by name.
function fn(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let i = app.indexOf('{', start), depth = 0;
  for (; i < app.length; i++) {
    if (app[i] === '{') depth++;
    if (app[i] === '}' && --depth === 0) break;
  }
  return app.slice(start, i + 1);
}

test('the Library adds a recomp by any project link', () => {
  assert.match(app, /data-act="gh-add">\$\{BRANCH_S\}\$\{esc\(t\('Add a Recomp'\)\)\}/);
  const modal = fn('githubModal');
  assert.match(modal, /<h2>\$\{esc\(t\('Add a Recomp'\)\)\}<\/h2>/);
  assert.match(modal, /Paste the link to the recomp\\'s project page\. GitHub, GitLab, SourceForge and Forgejo or Gitea servers all work\./);
  assert.match(modal, /placeholder="https:\/\/\.\.\."/);
  assert.doesNotMatch(modal, /GitHub or GitLab/);
});

test('the message for a link that can\'t be read is translated', () => {
  assert.match(app, /N_\('We couldn\\'t read that project\. Check the link, or make sure it has a release with your builds\.'\)/);
});

test('a project\'s own setup file arriving refreshes Easy Setup', () => {
  assert.match(app, /T\.event\.listen\('profiles-fresh', \(\) => loadCatalog\(false\)\.then\(\(\) => loadEasy\(true\)\)\.then\(\(\) => render\(true\)\)/);
});

test('the developer check names whose file the launcher uses: the release\'s copy, or our profile', () => {
  assert.match(app, /release: t\('Your release\\'s file, as recomplauncher\.com read it'\), ours: t\('RecompLauncher\\'s profile for this game'\)/);
  assert.doesNotMatch(app, /'built-in': t\(|repo: t\('The recomplauncher\.json in its project'\)/);
});

test('a recomp request opens the game that is listed for the project the core reads in the link', async () => {
  const lines = ['byProject', 'listedFor'].map((name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0]).join('\n');
  const asked = [];
  const invoke = async (cmd, args) => { asked.push([cmd, args]); return args.link === 'nothing' ? null : 'Studio/Hopper'; };
  const listed = [{ id: 'news' }, { id: 'hopper', repo: 'studio/hopper' }];
  const listedFor = new Function('all', 'invoke', `${lines} return listedFor;`)(() => listed, invoke);
  assert.equal((await listedFor('Github.com/Studio/Hopper/releases')).id, 'hopper');
  assert.deepEqual(asked, [['link_project', { link: 'Github.com/Studio/Hopper/releases' }]]);
  assert.equal(await listedFor('nothing'), null);
  assert.doesNotMatch(fn('requestModal'), /data-forge|rq-host/);
});
