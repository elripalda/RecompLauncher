// Big Picture's Downloads page (tv.js pageDownloads and what it's drawn with), as it is, for the
// tests that draw it.
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const appFn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const tvFn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const tvLine = (name) => tv.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0];

const appLine = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const fromApp = [appLine('failedDownloads'), appLine('canSkipUpdate')].concat(['latestPerGame', 'recentDownloads', 'downloadAgain', 'skipUpdate', 'withNewVer', 'didWhat', 'dayOf', 'dlTitle', 'settingUp', 'readyUpdates', 'updatesForAll', 'downloadOf'].map(appFn));
const lines = ['selfGo', 'dlGo', 'scanTag', 'pastOnes', 'pastKey'].map(tvLine);
const parts = ['dlPic', 'dlRow', 'dlPart', 'dlMoving', 'dlUpdates', 'dlFailed', 'dlPast', 'dlHints', 'pageDownloads'].map(tvFn);
const tvDownloadsCode = [...fromApp, ...lines, ...parts].join('\n') + '\n';

// Plain stand-ins for the pictures and icons a row is drawn with.
const tvDownloadsParts = {
  curLocale: () => 'en-US',
  packFour: () => '', gridArt: (a) => a.grid || '', wideArt: (a) => a.hero || '',
  media: String, thumbOf: String, glyph: () => '', svg: () => '',
};

module.exports = { tvDownloadsCode, tvDownloadsParts };
