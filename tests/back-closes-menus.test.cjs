const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// back() and closeMenu() from the real file, with a page that has a menu open over it (the
// versions menu, say) and no animation.
function page() {
  const menus = [{ removed: false, remove() { this.removed = true; } }];
  const main = { firstElementChild: null, scrollTop: 0 };
  const c = vm.createContext({
    S: { view: 'game', arg: 'gow-a', tab: 'overview', back: [{ view: 'roms', arg: undefined, tab: 'overview', scroll: 0 }] },
    $: (q) => (q === '#main' ? main : null),
    $$: (q) => (q === '.menu' ? menus : []),
    calm: () => true,
    render: () => {},
    go: () => {},
  });
  // closeMenu is a one-line function.
  vm.runInContext(`${app.match(/^function closeMenu\(\) .*$/m)[0]}\n${fn('back')}`, c);
  return { c, menus };
}

test('going back closes a menu left open on the page being left', () => {
  const { c, menus } = page();
  c.back();
  assert.equal(menus[0].removed, true);
  assert.equal(c.S.view, 'roms');
});

test('going back with nothing to go back to still closes the menu', () => {
  const { c, menus } = page();
  c.S.back = [];
  c.back();
  assert.equal(menus[0].removed, true);
});
