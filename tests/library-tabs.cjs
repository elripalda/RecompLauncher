// The Library's tabs of app.js (All, Games, Emulators) and what each holds, for tests that run a
// part of the Library on its own. They ask takesGames: in added-games.cjs, or games.js as a whole.
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const lines = ['LIB_TABS', 'inLibTab', 'tabRecs', 'tabSaved', 'tabUpdates', 'updateFor'].map((n) => app.match(new RegExp(`^const ${n} = .*$`, 'm'))[0]);
module.exports = `${lines.join('\n')}\n${app.match(/^function libTabs\([^]*?^}/m)[0]}\n`;
