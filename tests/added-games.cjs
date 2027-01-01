// What app.js and tv.js ask about the program a plugin brings, as the page has it, for tests that run a
// part of those files on its own.
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
// The program a plugin brings, in the Library or on its way there.
const BROUGHT = ['isComing', 'comingApp', 'programOf', 'isProgram', 'playWord', 'settingsWord'].map((n) => read('games.js').match(new RegExp(`^const ${n} = .*$`, 'm'))[0]);
const COMING = read('games.js').match(/^function comingItems\([^]*?^}/m)[0];
module.exports = `${[...BROUGHT, COMING].join('\n')}\n`;
