// READMEs didn't read right on a game's page: the reader dropped every bit of a README's HTML, so
// a centered logo, its row of links and its badges vanished and a table of screenshots came out as
// a few loose words; links to the project's own files and to headings ("Contents") showed as raw
// [text](docs/setup.md), &nbsp; showed as itself, a title underlined with === kept its ===, and
// numbered steps with a code block between them started again at 1. These run the real reader.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

const mdSrc = app.slice(app.indexOf('const MD_ALERT'), app.indexOf('// Titles never wrap'));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = new Function('esc', 't', 'N_', 'tn', `${mdSrc} return md;`)(esc, (s) => s, (s) => s, (n, a, b) => (n === 1 ? a : b).replace('{n}', n));
const base = { link: 'https://github.com/dev/game/blob/HEAD', raw: 'https://raw.githubusercontent.com/dev/game/HEAD' };
const readme = (src) => md(src, false, { base });

test("a README's centered header keeps its logo, links and badges", () => {
  const out = readme('<p align="center"><img src="docs/logo.png" alt="Game" width="320"></p>\n\n<p align="center">\n  <a href="https://github.com/dev/game/releases"><b>Download</b></a> ·\n  <a href="https://discord.gg/x">Discord</a>\n</p>');
  assert.match(out, /<div class="md-c"><p><img src="https:\/\/raw\.githubusercontent\.com\/dev\/game\/HEAD\/docs\/logo\.png" alt="Game" loading="lazy" decoding="async" style="width:320px"><\/p><\/div>/);
  assert.match(out, /<div class="md-c"><p><a href="#" data-url="https:\/\/github\.com\/dev\/game\/releases"><b>Download<\/b><\/a> · <a href="#" data-url="https:\/\/discord\.gg\/x">Discord<\/a><\/p><\/div>/);
});

test('a badge is a picture inside its link', () => {
  const out = readme('[![Stars](https://img.shields.io/github/stars/dev/game?style=flat&color=34f2e8)](https://github.com/dev/game/stargazers)');
  assert.equal(out, '<p><a href="#" data-url="https://github.com/dev/game/stargazers"><img src="https://img.shields.io/github/stars/dev/game?style=flat&amp;color=34f2e8" alt="Stars" loading="lazy" decoding="async"></a></p>');
});

test("links to the project's own files lead to them on GitHub", () => {
  const out = readme('See [the guide](docs/guide.md#setup), [License](./LICENSE) and [root](/BUILD.md).');
  assert.match(out, /data-url="https:\/\/github\.com\/dev\/game\/blob\/HEAD\/docs\/guide\.md#setup">the guide<\/a>/);
  assert.match(out, /data-url="https:\/\/github\.com\/dev\/game\/blob\/HEAD\/LICENSE">License<\/a>/);
  assert.match(out, /data-url="https:\/\/github\.com\/dev\/game\/blob\/HEAD\/BUILD\.md">root<\/a>/);
  assert.doesNotMatch(out, /\]\(/);
});

test("without a project, a link to a file there is just its words", () => {
  assert.equal(md('See [the guide](docs/guide.md).'), '<p>See the guide.</p>');
});

test('a contents link goes to its heading, named the way GitHub names it', () => {
  const out = readme("- [What's in it](#whats-in-it)\n- [Setup](#setup-1)\n\n## What's in it\n\n## Setup\n\n## Setup");
  assert.match(out, /<a href="#" data-md-go="whats-in-it">What&#39;s in it<\/a>/);
  assert.match(out, /<h3 data-md-h="whats-in-it">What&#39;s in it<\/h3>/);
  // A second heading with the same name gets -1, as on GitHub.
  assert.match(out, /<h3 data-md-h="setup">Setup<\/h3><h3 data-md-h="setup-1">Setup<\/h3>/);
});

test('&nbsp; and &copy; read as what they stand for', () => {
  const out = readme('<p>Made with care&nbsp;&middot;&nbsp;&copy; 2026 &amp; friends</p>');
  assert.equal(out, '<p>Made with care\u00A0·\u00A0© 2026 &amp; friends</p>');
});

test("code stays as it's written, tags and all", () => {
  const out = readme('Run `game --path <your game folder>`.\n\n```c\n#include <stdio.h>\n<b>not bold</b>\n```');
  assert.match(out, /<code>game --path &lt;your game folder&gt;<\/code>/);
  assert.match(out, /<pre><code>#include &lt;stdio\.h&gt;\n&lt;b&gt;not bold&lt;\/b&gt;<\/code><\/pre>/);
});

test('<https://…> is a link to itself', () => {
  assert.equal(readme('Join us: <https://discord.gg/abc>'), '<p>Join us: <a href="#" data-url="https://discord.gg/abc">https://discord.gg/abc</a></p>');
});

test('a title underlined with === or --- is a heading', () => {
  assert.equal(readme('My Game\n=======\n\nInstall\n-------\nText'), '<h2 data-md-h="my-game">My Game</h2><h3 data-md-h="install">Install</h3><p>Text</p>');
});

test('numbered steps keep their numbers around a code block', () => {
  const out = readme('1. Download it\n```\nunzip game.zip\n```\n2. Run it\n3. Play');
  assert.match(out, /<ol><li>Download it<\/li><\/ol><pre><code>unzip game\.zip<\/code><\/pre><ol start="2"><li>Run it<\/li><li>Play<\/li><\/ol>/);
});

test('a folded part folds, under its own title or "Details"', () => {
  const out = readme('<details>\n<summary><b>Linux</b> steps</summary>\n\nUse the AppImage.\n</details>');
  assert.equal(out, '<details class="md-fold md-part"><summary><b>Linux</b> steps</summary><p>Use the AppImage.</p></details>');
  assert.equal(readme('<details open>\n\nHidden text\n\n</details>'), '<details class="md-fold md-part" open><summary>Details</summary><p>Hidden text</p></details>');
});

test("a README's table of screenshots is a table of pictures", () => {
  const out = readme('<table>\n  <tr>\n    <td><img src="docs/home.jpg" alt="Home"><p align="center"><b>Home</b></p></td>\n    <td><img src="docs/game.jpg" alt="Game"><p align="center"><b>Game Page</b></p></td>\n  </tr>\n</table>');
  assert.match(out, /^<div class="md-table md-grid"><table><tbody><tr><td><img src="https:\/\/raw\.githubusercontent\.com\/dev\/game\/HEAD\/docs\/home\.jpg" alt="Home"[^>]*><br><b>Home<\/b><\/td><td><img [^>]*alt="Game"[^>]*><br><b>Game Page<\/b><\/td><\/tr><\/tbody><\/table><\/div>$/);
});

test('reference links, titles, struck-out words, escapes and line breaks', () => {
  assert.equal(readme('Get it [here][dl].\n\n[dl]: https://example.com/dl "Download"'), '<p>Get it <a href="#" data-url="https://example.com/dl">here</a>.</p>');
  assert.equal(readme('[Site](https://example.com "The site")'), '<p><a href="#" data-url="https://example.com">Site</a></p>');
  assert.equal(readme('~~old~~ and ***both***'), '<p><s>old</s> and <b><i>both</i></b></p>');
  assert.equal(readme('\\*not italic\\* and 2 \\# 3'), '<p>*not italic* and 2 # 3</p>');
  assert.equal(readme('one  \ntwo\\\nthree<br>four'), '<p>one<br>two<br>three<br>four</p>');
});

test('emoji codes and a heading about C#', () => {
  assert.equal(readme(':warning: Back up your saves :+1:'), '<p>⚠️ Back up your saves 👍</p>');
  assert.equal(readme('## Written in C#'), '<h3 data-md-h="written-in-c">Written in C#</h3>');
});

test("an unclosed <b> doesn't make the rest of the README bold", () => {
  assert.equal(readme('<b>Note: this\n\nNext part'), '<p>Note: this</p><p>Next part</p>');
});

// Everything the reader writes, checked against what it may write: its own tags and attributes,
// web links only, pictures from the web only.
const TAGS = new Set(['p', 'div', 'a', 'img', 'b', 'i', 's', 'code', 'pre', 'br', 'hr', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'details', 'summary', 'table', 'thead', 'tbody', 'tr', 'th', 'td']);
function onlyOwnHtml(out) {
  for (const [, name, attrs] of out.matchAll(/<\/?([a-zA-Z0-9]+)([^>]*)>/g)) {
    assert.ok(TAGS.has(name), `tag ${name} in ${out}`);
    for (const [, k, v] of attrs.matchAll(/\s([\w-]+)(?:="([^"]*)")?/g)) {
      assert.ok(['href', 'data-url', 'data-md-go', 'data-md-h', 'class', 'src', 'alt', 'loading', 'decoding', 'style', 'open', 'start'].includes(k), `attribute ${k} in ${out}`);
      if (k === 'href') assert.equal(v, '#');
      if (k === 'data-url') assert.match(v, /^https?:\/\//);
      if (k === 'src') assert.match(v, /^https:\/\//);
      if (k === 'style') assert.match(v, /^width:\d+(px|%)$/);
    }
  }
}

test("none of a README's own HTML reaches the page", () => {
  const nasty = [
    '<script>alert(1)</script>Text',
    '<img src=x onerror="alert(1)">',
    '<img src="javascript:alert(1)" alt="a">',
    '<a href="javascript:alert(1)" onclick="alert(2)">click</a>',
    '<iframe src="https://evil.example"></iframe><style>body{display:none}</style>',
    '<p style="position:fixed" class="x" id="main">styled</p>',
    '[x](javascript:alert(1)) ![y](data:image/svg+xml,<svg onload=alert(1)>)',
    '<a href="https://ok.example" title="x" onmouseover="alert(1)">ok</a>',
    '<img src="https://ok.example/a.png" alt="&quot; onerror=&quot;alert(1)">',
    '"><img src=x onerror=alert(1)>',
    '<details><summary onclick="alert(1)">s</summary><table><tr><td onclick="x"><svg><script>alert(1)</script></svg></td></tr></table></details>',
    'Marks a README can\'t write: \uE001c \uE005 \uE003 \uE010 \uE0F2 0 \uE0F3',
    '[![a](https://x.example/a.png "t")](https://x.example) <kbd>Ctrl</kbd>+<kbd>C</kbd>',
    '<h1 align="center"><img src="logo.png" width="50%"><br>Title</h1>',
  ];
  for (const src of nasty) {
    const out = readme(src);
    onlyOwnHtml(out);
    assert.doesNotMatch(out, /[\uE000-\uF8FF]/);
    // A README's words can say anything inside a quoted attribute (a picture's alt); outside one, no handlers or scripts.
    const bare = out.replace(/"[^"]*"/g, '""');
    assert.doesNotMatch(bare, /\son\w+=|<script|<iframe|<style|<svg|javascript:/i);
  }
});

// The README card and the phone layout's README, with what they use from the page.
const konst = (name) => {
  const start = app.indexOf(`const ${name} = `);
  assert.ok(start >= 0, name);
  let i = app.indexOf('{', start), depth = 0;
  for (; i < app.length; i++) {
    if (app[i] === '{') depth++;
    if (app[i] === '}' && --depth === 0) break;
  }
  return app.slice(start, i + 2);
};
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
const line = (name) => app.split('\n').find((l) => l.startsWith(`const ${name} = `));

test("a README's pictures come from its project: GitHub, or its Forgejo server", () => {
  const readmeBase = new Function(`${line('isFJ')} ${line('fjPath')} ${konst('readmeBase')} return readmeBase;`)();
  assert.deepEqual(readmeBase('dev/game'), base);
  // Forgejo's pages need the branch's name, so links there stay words; its pictures come as the README does.
  assert.deepEqual(readmeBase('forgejo:git.example.com/dev/game'), { link: '', raw: 'https://git.example.com/api/v1/repos/dev/game/raw' });
  assert.equal(readmeBase('gitlab:dev/game'), null);
});

test('the README card is read once per README, with its project for links and pictures', () => {
  const calls = [];
  const S = { readme: { 'dev/game': '# Hi\n\nSee [docs](docs/a.md).' }, readmeOpen: true };
  const card = new Function('S', 'md', 'readmeBase', 'esc', 't', 'tf', 'isLab', 'isFJ', 'fjServer', 'CHEV_R', 'invoke',
    `${fn('readmeCard')} return readmeCard;`)(S, (src, gm, opts) => { calls.push(opts.base); return md(src, gm, opts); }, () => base, esc, (s) => s, (s) => s, () => false, () => false, () => '', '', () => Promise.resolve());
  const a = { id: 'g', repo: 'dev/game' };
  const first = card(a);
  assert.equal(card(a), first);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], base);
  assert.match(first, /data-url="https:\/\/github\.com\/dev\/game\/blob\/HEAD\/docs\/a\.md"/);
  // A different README (another game's) is read again.
  S.readme['dev/other'] = 'Other';
  card({ id: 'h', repo: 'dev/other' });
  assert.equal(calls.length, 2);
});

test("a contents link scrolls to its heading in the same README, not another one", () => {
  const seen = [];
  const heading = (to) => ({ dataset: { mdH: to }, scrollIntoView: (o) => seen.push([to, o.behavior]) });
  const box = { querySelectorAll: () => [heading('intro'), heading('setup')] };
  const mdJump = new Function('calm', `${fn('mdJump')} return mdJump;`)(() => false);
  mdJump({ closest: () => box, dataset: { mdGo: 'setup' } });
  assert.deepEqual(seen, [['setup', 'smooth']]);
  mdJump({ closest: () => box, dataset: { mdGo: 'missing' } });
  assert.equal(seen.length, 1);
  // With motion turned down it jumps instead of gliding.
  new Function('calm', `${fn('mdJump')} return mdJump;`)(() => true)({ closest: () => box, dataset: { mdGo: 'intro' } });
  assert.deepEqual(seen[1], ['intro', 'auto']);
});
