// A project that has ended or is on hold says so by Install on the phone too, as on the desktop and
// in Big Picture (#20). The real game pages of phone.js, with app.js's own rule for the state.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), phone = read('phone.js');
const top = (name) => app.match(new RegExp(`^(?:const ${name} = .*$|function ${name}\\([^]*?^})`, 'm'))[0];
// A piece of phone.js, or nothing when it isn't there.
const inner = (name) => (phone.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm')) || [''])[0];

function page(name, about) {
  const none = () => '';
  const c = vm.createContext({
    S: { rels: {}, library: {}, account: null }, N_: (s) => s, t: (s) => s, tn: (n, one) => one, esc: String, ic: none, img: none,
    stateOf: () => 'get', ctaHTML: () => '[Install]', sizeOf: none, tagsOf: () => [], devName: none, consoleWords: none, consoleHTML: none, GENRES: {}, date: none, moreLike: () => [], htmlFill: none,
    pageWall: none, pageArt: none, coverBox: none, coverUrl: none, shownFirst: none, conMark: none, verPillPh: none, failBox: none, copyBox: none, playBox: none, achBox: none, gameAbout: none, revSection: none, pageRows: none, safetyFact: none, soonNoteText: none,
    verGroup: () => null, bpAchGame: none, bpSide: none, logoOf: none, scoreNow: () => null, listLine: none, isBusy: () => false, isSaved: () => false, oneConsole: none, manyConsoles: () => false, notesLine: none, verText: none, conDots: none, media: none, conDot: none, isPackPage: () => false, noEditionYet: () => false,
  });
  vm.runInContext([...['STATE_PILL', 'projectState'].map(top), (phone.match(/^  const STATE_IC = .*$/m) || [''])[0], ...['stateBox', 'bpInfo', 'gameHTML', 'bpGameHTML'].map(inner)].join('\n'), c);
  return c[name]({ id: 'port', name: 'Port', ...about });
}

for (const [name, where] of [['gameHTML', 'the phone\'s game page'], ['bpGameHTML', 'the phone\'s Big Picture game page']]) {
  test(`${where} says a project has ended, in its developer's words`, () => {
    const html = page(name, { status: 'ended', status_note: 'Moved on to a new project.' });
    assert.match(html, /\[Install\][^]*Project ended[^]*Moved on to a new project\./);
  });

  test(`${where} says a project is on hold`, () => {
    assert.match(page(name, { status: 'paused' }), /On hold[^]*Updates may pick up again later\./);
  });

  test(`${where} says a project was archived`, () => {
    assert.match(page(name, { archived: true }), /The developer archived this project/);
  });

  test(`${where} has no note for a project that goes on, however long ago its last release was`, () => {
    assert.doesNotMatch(page(name, { released: '2020-01-01' }), /ph-state|No updates/);
  });
}
