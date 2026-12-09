const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// Just enough of an element for scrollShield: children, classes, an inline height.
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.kids = [];
    this.parentNode = null;
    this.style = {};
    this.attrs = {};
    const cls = new Set();
    this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) };
  }
  get firstChild() { return this.kids[0] || null; }
  get nextSibling() { return this.parentNode ? this.parentNode.kids[this.parentNode.kids.indexOf(this) + 1] || null : null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(c) {
    if (c.parentNode) c.parentNode.kids.splice(c.parentNode.kids.indexOf(c), 1);
    c.parentNode = this;
    this.kids.push(c);
  }
}
const page = () => {
  const main = new El('main');
  main.clientHeight = 812;
  main.append(new El('div'));
  const scrollShield = new Function('$', 'document', `${fn(app, 'scrollShield')}; return scrollShield;`)(() => main, { createElement: (t) => new El(t) });
  return { main, scrollShield };
};

test('a scroll puts the sheet over the page, as its last child and as tall as the view', () => {
  const { main, scrollShield } = page();
  scrollShield(true);
  const s = main.kids.at(-1);
  assert.equal(main.kids.length, 2);
  assert.equal(s.tagName, 'RL-SHIELD');
  assert.ok(s.classList.contains('on'));
  assert.equal(s.firstChild.style.height, '812px');
});

test('the sheet comes off the page when the scroll ends, and waits at the end', () => {
  const { main, scrollShield } = page();
  scrollShield(true);
  scrollShield(false);
  const s = main.kids.at(-1);
  assert.equal(s.tagName, 'RL-SHIELD');
  assert.ok(!s.classList.contains('on'));
});

test('a new page drawn after a scroll gets the sheet back at the next scroll', () => {
  const { main, scrollShield } = page();
  scrollShield(true);
  scrollShield(false);
  const s = main.kids.at(-1);
  main.kids = [new El('div')];
  s.parentNode = null;
  scrollShield(true);
  assert.equal(main.kids.length, 2);
  assert.equal(main.kids.at(-1), s);
  assert.ok(s.classList.contains('on'));
});

test('the sheet goes back to the end when something was put after it', () => {
  const { main, scrollShield } = page();
  scrollShield(true);
  main.append(new El('div'));
  scrollShield(true);
  assert.equal(main.kids.at(-1).tagName, 'RL-SHIELD');
});

test('a redraw never takes the sheet for part of the page (it is an element of its own kind)', () => {
  const sameKind = new Function(`${fn(app, 'sameKind')}; return sameKind;`)();
  for (const tag of ['DIV', 'SECTION', 'ASIDE', 'I']) assert.equal(sameKind({ nodeType: 1, tagName: 'RL-SHIELD' }, { nodeType: 1, tagName: tag }), false, tag);
});
