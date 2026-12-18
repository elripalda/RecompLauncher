const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Settings > Plugins: the real page from plugins.js, against small stand-ins.
const src = fs.readFileSync(path.join(__dirname, '../ui/plugins.js'), 'utf8');
const fn = (name) => src.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => src.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const block = (start) => src.match(new RegExp(`^${start}[^]*?^};?$`, 'm'))[0];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);

const page = [line('PLUG_NOTE'), block('const PERM_WORDS = \\{'), line('plugCan'), line('PUZZLE'), line('plugIcon'), line('plugNoAsk'), line('plugPrefs'), line('plugCanOpen'), fn('permLines'), fn('plugCanFold'), fn('plugCanToggle'), block('window\\.pluginSettings = ')].join('\n');

const plugin = { enabled: true, sites: [], manifest: { id: 'saves-sync', name: 'Saves Sync', version: '1.0.0', author: 'Ada', permissions: ['notify'] } };
const group = (title, inner, extra = '') => `<section data-group="${title}"><h3>${title}</h3>${extra}${inner}</section>`;
const row = (b, s, ctl) => `<div class="set-row"><b>${b}</b><span>${s}</span>${ctl}</div>`;
const sw = () => '<button class="switch"></button>';

// The page drawn, and the fold's toggle, with this document behind them.
function settings(doc = {}) {
  const S = { os: 'linux', settings: { ui: {}, library_dir: '/games' }, plugins: { all_off: false, plugins: [plugin] } };
  const window = {};
  const stubs = { S, window, t: String, tf, esc, N_: String, document: doc };
  const api = new Function(...Object.keys(stubs), `${page}; return { plugCanToggle };`)(...Object.values(stubs));
  return { draw: () => window.pluginSettings(group, row, sw), toggle: api.plugCanToggle };
}
// One section of the page, by its heading.
const section = (html, title) => html.match(new RegExp(`<section data-group="${title}">[^]*?</section>`))[0];

test('what a plugin can do is folded away at first', () => {
  const html = settings().draw();
  assert.match(html, /data-act="plug-can" data-id="saves-sync" aria-expanded="false" aria-controls="plug-can-saves-sync"/);
  assert.match(html, /<ul class="plug-perms" id="plug-can-saves-sync" hidden>/);
});

test('its button opens the list where it is, and the page keeps it open when drawn again', () => {
  const list = { hidden: true };
  const el = { attrs: { 'aria-controls': 'plug-can-saves-sync' }, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; } };
  const s = settings({ getElementById: (id) => (id === 'plug-can-saves-sync' ? list : null) });
  s.toggle(el, 'saves-sync');
  assert.equal(list.hidden, false);
  assert.equal(el.attrs['aria-expanded'], 'true');
  assert.match(s.draw(), /aria-expanded="true"[^]*<ul class="plug-perms" id="plug-can-saves-sync">/);
});

test('a second press folds it away again', () => {
  const list = { hidden: true };
  const el = { attrs: { 'aria-controls': 'plug-can-saves-sync' }, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; } };
  const s = settings({ getElementById: () => list });
  s.toggle(el, 'saves-sync');
  s.toggle(el, 'saves-sync');
  assert.equal(list.hidden, true);
  assert.equal(el.attrs['aria-expanded'], 'false');
});

test('a plugin is uninstalled with the red bin', () => {
  assert.match(settings().draw(), /class="icon-btn red-bin" data-act="plug-remove" data-id="saves-sync"/);
});

test('Install From File is in For Developers, above Making a Plugin, and not by the Plugins heading', () => {
  const html = settings().draw();
  const dev = section(html, 'For Developers');
  const fromFile = dev.indexOf('data-act="plug-add"');
  const guide = dev.indexOf('Making a Plugin');
  assert.ok(fromFile >= 0, 'Install From File is missing');
  assert.ok(guide >= 0, 'Making a Plugin is missing');
  assert.ok(fromFile < guide);
  assert.doesNotMatch(section(html, 'Plugins'), /plug-add/);
});

test('Safety holds only Turn Off Every Plugin', () => {
  const safety = section(settings().draw(), 'Safety');
  assert.equal(safety.match(/class="set-row"/g).length, 1);
  assert.match(safety, /Turn Off Every Plugin/);
});

test('For Developers comes after Safety', () => {
  const html = settings().draw();
  assert.ok(html.indexOf('data-group="Safety"') < html.indexOf('data-group="For Developers"'));
});

test('the top text promises only what plugins can add today', () => {
  assert.match(settings().draw(), /Plugins add pages and tools\. Each one runs walled off/);
});
