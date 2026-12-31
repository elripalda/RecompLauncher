// When a game was last played, from games.js itself, for a test that draws a list by it: run in the
// list's own context, which has S.
const fs = require('node:fs');
const path = require('node:path');

const games = fs.readFileSync(path.join(__dirname, '../ui/games.js'), 'utf8').replace(/\r\n/g, '\n');
const start = games.indexOf('// A full id taken apart'), history = games.indexOf('// This PC\'s own time for a recomp');
const subOf = games.slice(start, games.indexOf('\nconst parentId', start));
module.exports = `${subOf}\n${games.slice(history, games.indexOf('// One session as [start, secs]', history))}\n`;
