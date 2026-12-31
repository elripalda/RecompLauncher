// The window's label for how the store checked a file (app.js scanPill and what it uses), as it
// is, for the tests that draw a page with it.
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const consts = ['VT_MARK', 'scanAsk', 'NOT_SCANNED_TIP', 'SCAN_AGAIN', 'haveFile', 'nextFile', 'relFile', 'scanKey', 'RED_AGREED'];
const games = fs.readFileSync(path.join(__dirname, '../ui/games.js'), 'utf8').replace(/\r\n/g, '\n');
const parent = [games.match(/^function subOf\([^]*?^}/m)[0], games.match(/^const parentId = .*$/m)[0], games.match(/^const updateIdOf = .*$/m)[0]];
const scanCode = [...parent, 'S.scans = S.scans || {}; globalThis.N_ = (s) => s;', ...consts.map(line), ...['wasFile', 'scanInfo', 'askScan', 'redrawScan', 'scanPill', 'redAgreed', 'readyFirst', 'takeBack', 'askRed', 'redUpdates', 'buildFile', 'buildPill'].map(fn)].join('\n') + '\n';

module.exports = { scanCode };
