// What app.js and tv.js ask about games the player adds, as the page has it, for tests that run a
// part of those files on its own.
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const TAKES = read('games.js').match(/^const takesGames = .*$/m)[0];
const UPDATES = read('games.js').match(/^const updateIdOf = .*$/m)[0];
const LEAVES = read('player-games.js').match(/^function addedLeave\([^]*?^}/m)[0];
module.exports = `${TAKES}\n${UPDATES}\n${LEAVES}\n`;
