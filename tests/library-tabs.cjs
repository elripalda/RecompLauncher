// The Library's tabs of app.js (All, Games, Emulators) and what each holds, for tests that run a
// part of the Library on its own. They ask takesGames and updateIdOf: in added-games.cjs, or games.js as a whole.
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const lines = ['LIB_TABS', 'libTabKind', 'inLibTab', 'tabRecs', 'tabSaved', 'tabUpdates'].map((n) => app.match(new RegExp(`^const ${n} = .*$`, 'm'))[0]);
const fns = ['libKind', 'libTabs', 'settingUp', 'readyUpdates', 'updatesForAll'].map((n) => app.match(new RegExp(`^function ${n}\\([^]*?^}`, 'm'))[0]);
module.exports = `${[...lines, ...fns].join('\n')}\n`;
