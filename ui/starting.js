'use strict';
// The small window a slow shortcut start shows while it waits (start_wait.rs): the game's picture,
// what it's waiting for and Cancel. The core opens it, and closes it when the game starts, the start
// fails or the player cancels.
const T = window.__TAURI__;
const invoke = (c, a) => T.core.invoke(c, a);
const $ = (id) => document.getElementById(id);

// What the start waits for, by the core's word for it. The same words as the game's page (PHASE_BADGE
// in account.js).
const WAITS = {
  check: N_('Looking for a newer save'),
  down: N_('Bringing in a newer save'),
  up: N_('Sending your save'),
  shader: N_('Getting the shader ready'),
};
// Between two steps the last one stays: an empty line would only flash.
function say(doing) {
  if (WAITS[doing]) $('say').textContent = $('say').title = t(WAITS[doing]);
}

// A picture from the disk: a file, or a web address the launcher's picture cache holds.
const fromDisk = (u) => (/^https?:/.test(u) ? T.core.convertFileSrc(u, 'rlimg') : T.core.convertFileSrc(u));
function picture(img, src) {
  if (!src) return Promise.resolve(false);
  return new Promise((done) => {
    img.onload = () => { img.hidden = false; done(true); };
    img.onerror = () => { img.hidden = true; done(false); };
    img.src = fromDisk(src);
  });
}

const LONG_NAME = 40;
// The window shows at once whatever a picture does: one that's slow to load comes in when it's there.
const PICTURE_WAIT_MS = 400;
async function draw(info) {
  $('name').textContent = info.name;
  $('name').classList.toggle('long', info.name.length > LONG_NAME);
  const art = picture($('art'), info.picture).then((ok) => $('card').classList.toggle('noart', !ok));
  const logo = picture($('logo'), info.logo).then((ok) => { $('name').hidden = ok; $('logo').alt = info.name; });
  await Promise.race([Promise.all([art, logo]), new Promise((r) => setTimeout(r, PICTURE_WAIT_MS))]);
}

// Nothing moves with Lighter Launcher on or when the system asks for less motion; on Linux only the
// first, as in the launcher's own window (applyLighter in app.js).
const still = (info) => info.lighter === true || (window.__RL_OS__ !== 'linux' && matchMedia('(prefers-reduced-motion: reduce)').matches);

const cancel = () => invoke('starting_cancel').catch(() => {});
$('cancel').addEventListener('click', cancel);
addEventListener('keydown', (e) => { if (e.key === 'Escape') cancel(); });

async function start() {
  let doing = '';
  await T.event.listen('starting-doing', ({ payload }) => { doing = payload || doing; say(doing); });
  const info = await invoke('starting_info');
  if (!info) return;
  await loadLang(info.lang && info.lang !== 'auto' ? info.lang : systemLang()).catch(() => {});
  tDom();
  say(doing || info.doing || 'check');
  $('card').classList.toggle('still', still(info));
  await draw(info);
  $('card').classList.add('on');
}
start();
