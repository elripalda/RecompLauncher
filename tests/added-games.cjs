// What app.js and tv.js ask about games the player adds, as the page has it, for tests that run a
// part of those files on its own.
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const TAKES = read('games.js').match(/^const takesGames = .*$/m)[0];
// The program a plugin brings, in the Library or on its way there.
const BROUGHT = ['isComing', 'comingApp', 'programOf', 'isProgram', 'playWord', 'settingsWord'].map((n) => read('games.js').match(new RegExp(`^const ${n} = .*$`, 'm'))[0]);
const COMING = read('games.js').match(/^function comingItems\([^]*?^}/m)[0];
const UPDATES = read('games.js').match(/^const updateIdOf = .*$/m)[0];
const LEAVES = read('player-games.js').match(/^function addedLeave\([^]*?^}/m)[0];
module.exports = `${[TAKES, ...BROUGHT, COMING, UPDATES, LEAVES].join('\n')}\n`;
