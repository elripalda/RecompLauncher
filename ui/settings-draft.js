'use strict';
// A game's settings the player changed and hasn't saved yet: the rows wait here until Save, on the
// desktop and in Big Picture alike. The core says what the rows show with the changes in place and
// which of them change something (game_settings_try, which writes nothing), and writes them all in
// one go (set_game_settings). Nothing here works out a value itself.
//
// A change is what the core takes: {kind: 'choice', setting, choice}, {kind: 'slider', setting,
// value}, {kind: 'keys', setting, action, keys, pressed}, {kind: 'defaults', setting} (every key of
// that setting as the game came), {kind: 'look', look} or {kind: 'amount', amount}.

// By recomp: the games of one share its settings file. `list` is what Save writes, `shown` the
// changes the core has answered for (the bar's count and the dots), `rows` the settings as that
// answer had them, and `asked` counts the changes, so an older answer never undoes a newer press.
const DRAFTS = new Map();
const draftOf = (id) => DRAFTS.get(parentId(id));
const sameRecomp = (id, stored) => Object.keys(stored).filter((x) => parentId(x) === parentId(id));

// The row a change belongs to. Changing it again replaces it.
function changeKey(c) {
  if (!c.setting) return '@' + c.kind;
  return c.action ? `${c.setting}|${c.action}` : c.setting;
}
function changesOf(id) {
  const d = draftOf(id);
  return d ? d.shown : [];
}
function changesText(id) {
  return tn(changesOf(id).length, '1 change', '{n} changes');
}
// The dot on a row that isn't saved yet.
function changeDot(id, key) {
  const changed = changesOf(id).some((c) => changeKey(c) === key);
  return changed ? '<i class="set-new" aria-hidden="true"></i>' : '';
}

function draftFor(id) {
  const kept = draftOf(id);
  if (kept) return kept;
  const su = S.setup[id];
  const rows = su && su !== 'loading' ? su.settings : [];
  const made = { list: [], shown: [], rows, asked: 0, saving: null };
  DRAFTS.set(parentId(id), made);
  return made;
}

// The core's answer: what is still changed, and the rows with it. Nothing left is no draft.
function keepAnswer(id, d, got) {
  d.list = d.shown = got.changes;
  d.rows = got.settings;
  if (!d.list.length) DRAFTS.delete(parentId(id));
  tellUnsaved();
}

// The core asks before closing while a game has unsaved settings (closing.rs), so it's told which
// ones do. The first call after the page loads clears what a page before it said.
let toldUnsaved = null;
function tellUnsaved() {
  const ids = [...DRAFTS.keys()];
  if (toldUnsaved === ids.join()) return;
  toldUnsaved = ids.join();
  invoke('settings_unsaved', { ids }).catch((e) => pageError('Telling which settings aren\'t saved', e));
}

// One row changed by the player.
async function changeSetting(id, change) {
  const d = draftFor(id), key = changeKey(change);
  const replaced = (c) => changeKey(c) === key || (change.kind === 'defaults' && c.setting === change.setting);
  d.list = d.list.filter((c) => !replaced(c)).concat(change);
  const n = ++d.asked;
  // Closing the launcher asks from now on, also while the core still looks at the change.
  tellUnsaved();
  showLook(id);
  forgetSharedPages(id);
  // Changed again, saved or discarded while the core looked: its answer is about what was.
  const old = () => d.asked !== n || draftOf(id) !== d;
  let got;
  try {
    got = await invoke('game_settings_try', { id, changes: d.list });
  } catch (e) {
    if (!old()) await takeBack(id, d, e);
    return;
  }
  if (old()) return;
  keepAnswer(id, d, got);
  const su = S.setup[id];
  if (su && su !== 'loading') su.settings = got.settings;
  drawSettings(id);
}

// A change the game can't take: the rows go back to the last ones it could.
async function takeBack(id, d, why) {
  d.list = d.shown;
  if (!d.list.length) DRAFTS.delete(parentId(id));
  tellUnsaved();
  fail(why);
  await rereadSettings(id);
}

// The pages of the other games of this recomp read their rows again when they open.
function forgetSharedPages(id) {
  for (const x of sameRecomp(id, S.setup)) if (x !== id) forgetSetup(x);
  for (const x of sameRecomp(id, S.looks)) if (x !== id) forgetLooks(x);
}

// The shader and its amount as they are with the changes, for the pages that show them.
function showLook(id) {
  const li = S.looks[id];
  if (!li || li === 'loading') return;
  const list = (draftOf(id) || { list: [] }).list, saved = S.library[id] || {};
  const look = list.find((c) => c.kind === 'look'), amount = list.find((c) => c.kind === 'amount');
  li.look = look ? look.look : saved.look || '';
  li.amount = amount ? amount.amount : saved.look_amount ?? 50;
}

// A change made on the rows as they were, for the rows as they are now: an update can move a
// choice to another place, or take it away (null).
function changeNow(c, was, now) {
  if (!c.setting) return c;
  const row = now.find((o) => o.id === c.setting), old = was.find((o) => o.id === c.setting);
  if (!row) return null;
  if (c.kind === 'slider') return row.slider ? c : null;
  if (c.kind === 'defaults') return row.bindings ? c : null;
  if (c.kind === 'keys') return row.bindings && row.bindings.actions.some((a) => a.key === c.action) ? c : null;
  // Match My Screen is the last one, and is named after the screen: another screen, another name.
  const last = row.choices.length - 1;
  const matchesScreen = old && old.screen && c.choice === old.choices.length - 1;
  if (matchesScreen) return row.screen ? { ...c, choice: last } : null;
  const at = old ? row.choices.indexOf(old.choices[c.choice]) : -1;
  return at < 0 ? null : { ...c, choice: at };
}

// The game's settings were read again (readSetup in app.js): the changes go on top of them. `newer`:
// whether a newer read started, which then lays them on its own rows.
async function layChanges(id, found, newer) {
  const d = draftOf(id);
  if (!d) return;
  // The rows go with the changes at once: a newer read starts from both.
  const was = d.rows;
  d.rows = found ? found.settings : [];
  const now = d.list.map((c) => changeNow(c, was, d.rows));
  const gone = d.list.filter((c, i) => !now[i]);
  d.list = now.filter(Boolean);
  let got, n;
  do {
    n = d.asked;
    try { got = await invoke('game_settings_try', { id, changes: d.list }); } catch (e) { return fail(e); }
  } while (d.asked !== n);
  sayGone(gone, was);
  // Saved or discarded while the core answered: these rows are the game's own again.
  if (draftOf(id) !== d || newer()) return;
  keepAnswer(id, d, got);
  if (found) found.settings = got.settings;
}
function sayGone(gone, was) {
  if (!gone.length) return;
  const names = uniq(gone.map((c) => (was.find((o) => o.id === c.setting) || { label: c.setting }).label));
  toast(tf('The game no longer has what you picked for {setting}, so that change is gone.', { setting: names.join(', ') }), true);
}

function rereadSettings(id) {
  for (const x of sameRecomp(id, S.looks)) showLook(x);
  return Promise.all(sameRecomp(id, S.setup).map(rereadSetup)).then(() => {
    drawSettings(id);
    slidersBack(id);
  });
}
function drawSettings(id) {
  if (S.view === 'game' && S.arg === id) refreshGame();
  paintSettingsBar();
  if (window.tvRefresh) window.tvRefresh();
}
// A redraw leaves the slider under the player's hand alone (morphNode), also when its value is one
// that went back.
function slidersBack(id) {
  for (const el of $$('#g-body input[data-gslide]')) {
    const o = sliderOf(el);
    if (o) el.value = slideAt(o.slider);
  }
  const amount = $('#g-body input[data-lk-amount]');
  if (amount && S.looks[id]) amount.value = S.looks[id].amount;
}

// Writes the changes. False when that failed: they stay, and the reason is on screen. `quiet`: no
// word when it worked (Play).
async function saveGameSettings(id, quiet) {
  const before = draftOf(id);
  if (before && before.saving) await before.saving;
  const d = draftOf(id);
  if (!d) return true;
  d.saving = writeChanges(id, d);
  paintSettingsBar();
  if (window.tvRefresh) window.tvRefresh();
  const saved = await d.saving;
  d.saving = null;
  if (saved && !quiet) toast(t('Saved'));
  await rereadSettings(id);
  return saved;
}
async function writeChanges(id, d) {
  const changes = d.list, n = d.asked;
  try { await invoke('set_game_settings', { id, changes }); } catch (e) { fail(e); return false; }
  noteLook(id, changes);
  // A row changed while this was written still waits. The core leaves out the ones that are saved.
  if (d.asked !== n) return true;
  DRAFTS.delete(parentId(id));
  tellUnsaved();
  return true;
}
// The Library's own record of the shader, which the core just wrote.
function noteLook(id, changes) {
  for (const x of sameRecomp(id, S.library)) {
    for (const c of changes) {
      if (c.kind === 'look') S.library[x].look = c.look;
      if (c.kind === 'amount') S.library[x].look_amount = c.amount;
    }
  }
}
// Before something that can't wait for Save (Play): a row changed while the others are written is
// saved too. False when that failed.
async function saveEveryChange(id) {
  while (draftOf(id)) if (!(await saveGameSettings(id, true))) return false;
  return true;
}
// Every game's, before the launcher closes. False when one of them couldn't be saved.
async function saveAllGameSettings() {
  while (DRAFTS.size) if (!(await saveEveryChange([...DRAFTS.keys()][0]))) return false;
  return true;
}

async function discardGameSettings(id) {
  const d = draftOf(id);
  if (!d || d.saving) return;
  d.asked++;
  DRAFTS.delete(parentId(id));
  tellUnsaved();
  await rereadSettings(id);
}

// A game that's gone from the Library takes its changes with it.
function dropUninstalled() {
  const here = new Set(Object.keys(S.library).map(parentId));
  for (const id of [...DRAFTS.keys()]) if (!here.has(id)) DRAFTS.delete(id);
  tellUnsaved();
}

// The desktop's bar, at the bottom of the game's page on every tab. Big Picture has it in the bar
// with its hints (tv.js).
function paintSettingsBar() {
  const el = $('#setbar');
  if (!el) return;
  const id = S.arg, on = S.view === 'game' && !inTV() && changesOf(id).length > 0;
  document.body.classList.toggle('setbar-on', on);
  if (!on) { el.hidden = true; return; }
  const saving = !!draftOf(id).saving, off = saving ? ' disabled' : '';
  el.hidden = false;
  morph(el, `<b>${esc(changesText(id))}</b>
    <button type="button" class="btn sm" data-act="set-discard" data-id="${esc(id)}"${off}>${esc(t('Discard'))}</button>
    <button type="button" class="btn main sm" data-act="set-save" data-id="${esc(id)}"${off}>${padGlyph('y')}${esc(saving ? t('Saving…') : t('Save'))}</button>`);
}
