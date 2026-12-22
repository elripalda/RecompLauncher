// Big Picture's Settings > Accent Color: the color of buttons and highlights. Game Art (the
// default) takes it from the game in view, as before; Teal is the launcher's own; Purple, Orange
// and Pink are fixed, whatever game is in view.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fnTv = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';

// setTone as tv.js has it, painting on a fake root. Each game's cover gives a red tone.
function bigPicture(ui, light = false) {
  const props = {}, asked = [];
  const c = vm.createContext({
    S: { settings: { ui }, library: {} },
    TV: {}, ios: () => false,
    document: { body: { classList: { contains: (k) => k === 'light' && light } } },
    root: { style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; }, getPropertyValue: (k) => props[k] || '' }, classList: { remove() {} } },
    byId: (id) => ({ id, cover: id + '.jpg' }),
    libApp: () => null,
    toneOf: (a) => { asked.push(a.id); return { then: (f) => f({ h: 5, s: 70 }) }; },
  });
  vm.runInContext(line('const ACCENTS =') + line('const TONE_VARS =') + line('const TONED =') + fnTv('wearTone') + fnTv('toneNow') + fnTv('setTone'), c);
  return { setTone: c.setTone, props, asked };
}

test('Game Art takes the accent from the game in view', () => {
  const bp = bigPicture({});
  bp.setTone('zelda');
  assert.deepEqual(bp.asked, ['zelda']);
  assert.equal(bp.props['--acc'], 'hsl(5 70% 64%)');
});

test('Purple is the accent on every game', () => {
  const bp = bigPicture({ tv_accent: 'purple' });
  bp.setTone('zelda');
  assert.deepEqual(bp.asked, [], 'the cover is not looked at');
  assert.equal(bp.props['--acc'], 'hsl(268 80% 64%)');
});

test('A picked accent shows where no game is in view too', () => {
  const bp = bigPicture({ tv_accent: 'orange' });
  bp.setTone(null);
  assert.equal(bp.props['--acc'], 'hsl(28 90% 64%)');
});

test('Teal is the launcher\'s own accent, on every game', () => {
  const bp = bigPicture({ tv_accent: 'teal' });
  bp.props['--acc'] = 'hsl(5 70% 64%)';
  bp.setTone('zelda');
  assert.deepEqual(bp.asked, []);
  assert.equal(bp.props['--acc'], undefined, 'tv.css gives the launcher\'s own');
});

test('A picked accent is darker in the light theme, so text on it reads', () => {
  const bp = bigPicture({ tv_accent: 'pink' }, true);
  bp.setTone('zelda');
  assert.equal(bp.props['--acc'], 'hsl(330 75% 38%)');
  assert.equal(bp.props['--accink'], '#FFFFFF');
});
