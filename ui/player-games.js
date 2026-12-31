// Games the player adds to a program that plays files of theirs (its recomplauncher.json's
// "player_games"): picking a file or a folder, choosing from what's in it, and the two things only
// such a game has, its file picked again and Remove from Library. The desktop and Big Picture share
// all of it; only the list is drawn by each. The files stay where they are.

const cantAdd = (id) => S.running.has(id) || S.uninstalling.has(id) || !!(S.setupJobs && S.setupJobs[id]);

// A file, or a folder with several, for the program. '' when the player picked none.
async function pickPlayerFile(id, directory) {
  const g = S.library[id] || {};
  // A whole name ("eboot.bin") goes by its type here, as pickers do. The core refuses another file.
  const takes = ((S.gameSets || {})[id] || {}).takes || [];
  const extensions = [...new Set(takes.map((x) => x.split('.').pop()))];
  const filters = directory ? undefined : [{ name: tf('{console} files', { console: g.name }), extensions }];
  const p = await pickFile({ title: tf('Add games to {name}', { name: g.name }), directory, multiple: false, filters });
  return (p && (typeof p === 'string' ? p : p.path)) || '';
}

async function addPlayerGames(id) {
  const g = S.library[id];
  if (!g || !takesGames(id)) return;
  if (cantAdd(id)) return toast(t('Close the game or stop setup first.'), true);
  const title = tf('Add games to {name}', { name: g.name });
  const say = t('Pick one game\'s file, or a folder with several. Your files stay where they are.');
  const how = await ask(title, `<p>${esc(say)}</p>`, [
    { label: t('Pick a File'), icon: 'page', v: 'file' },
    { label: t('Pick a Folder'), icon: 'folder', v: 'folder', main: true, focus: true },
    { label: t('Cancel'), icon: 'chevL', v: null, last: true },
  ], false, `<h3>${esc(title)}</h3><p class="tv-sreq-p">${esc(say)}</p>`);
  if (!how) return;
  try {
    const path = await pickPlayerFile(id, how === 'folder');
    if (!path) return;
    if (how === 'folder') toast(t('Looking through your folders…'));
    const found = await invoke('player_games_look', { id, path });
    const picked = how === 'folder' ? await chooseFound(id, title, found) : found;
    if (picked && picked.length) await keepPlayerGames(id, picked);
  } catch (e) { fail(e); }
}

// Which of a folder's games to add. null: none.
async function chooseFound(id, title, found) {
  if (!found.length) { toast(tf('{name} can\'t open any of the files in that folder.', { name: S.library[id].name }), true); return null; }
  if (found.every((f) => f.have)) { toast(t('Every game in that folder is in your Library already.')); return null; }
  const rows = found.map((f) => Object.assign({ on: !f.have }, f));
  const inTv = document.body.classList.contains('tv-on') && window.tvTicks;
  const yes = inTv ? await window.tvTicks(title, rows, foundLine) : await foundWindow(title, rows);
  return yes ? tickedOf(rows) : null;
}
const tickedOf = (rows) => rows.filter((f) => f.on && !f.have);
const addWords = (n) => tn(n, 'Add 1 game', 'Add {n} games');
const allTicked = (rows) => rows.every((f) => f.on || f.have);
const tickAll = (rows, on) => rows.forEach((f) => { if (!f.have) f.on = on; });
// Under a game's name: its console and its file or folder, so two copies of one game can be told apart.
function foundLine(f) {
  return [f.have ? t('Already in your Library') : '', f.console ? originName(f.console) : '', f.place].filter(Boolean).join(' · ');
}

// The desktop's list. True when the player pressed Add.
function foundWindow(title, rows) {
  const row = (f, i) => `<div class="adopt-row${f.have ? ' have' : ''}"><label class="adopt-l">
    <input type="checkbox" class="sw" role="switch" data-i="${i}"${f.on ? ' checked' : ''}${f.have ? ' disabled' : ''}>
    <span class="adopt-k"><b data-raw>${esc(f.name)}</b><small data-raw>${esc(foundLine(f))}</small></span></label></div>`;
  return new Promise((done) => {
    let yes = false;
    const box = modal(`<h2>${esc(title)}</h2>
      <label class="sw-row"><span>${esc(t('Select All'))}</span><input type="checkbox" class="sw" role="switch" data-all></label>
      <div class="adopt-list found-list">${rows.map(row).join('')}</div>
      <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes"></button></div>`, (x, close) => {
      if (x.dataset.x !== 'yes') return;
      yes = true;
      close();
    }, title);
    $('.modal', box).classList.add('adopt');
    const show = () => {
      const n = tickedOf(rows).length, add = $('[data-x="yes"]', box);
      add.textContent = n ? addWords(n) : t('Add');
      add.disabled = !n;
      $('[data-all]', box).checked = allTicked(rows);
    };
    box.addEventListener('change', (e) => {
      const i = e.target.dataset.i;
      if (i !== undefined) rows[i].on = e.target.checked;
      if (e.target.matches('[data-all]')) {
        tickAll(rows, e.target.checked);
        box.querySelectorAll('[data-i]').forEach((el) => { el.checked = rows[el.dataset.i].on; });
      }
      show();
    });
    show();
    $('[data-x="yes"]', box).focus();
    new MutationObserver((m, o) => { if (!box.isConnected) { o.disconnect(); done(yes); } }).observe(document.body, { childList: true });
  });
}

async function keepPlayerGames(id, picked) {
  const n = await invoke('player_games_add', { id, games: picked.map((f) => ({ file: f.file })) });
  await playerGamesChanged();
  toast(n ? tn(n, '1 game is in your Library now.', '{n} games are in your Library now.') : t('Already in your Library'));
}
async function playerGamesChanged() {
  await refreshState();
  await loadGameSets();
  S.gameSetsV = (S.gameSetsV || 0) + 1;
  render(true);
  if (window.tvRedraw) window.tvRedraw();
}

// They moved or renamed its file. True once the launcher has the new one.
async function movePlayerGame(id) {
  try {
    const file = await pickPlayerFile(parentId(id), false);
    if (!file) return false;
    await invoke('player_game_file', { id, file });
    await playerGamesChanged();
    return true;
  } catch (e) { fail(e); return false; }
}

async function removePlayerGame(id) {
  const name = (S.library[id] || {}).name || id;
  try {
    await invoke('player_game_remove', { id });
  } catch (e) { return fail(e); }
  // Its page goes with it: the program's takes its place.
  if (S.view === 'game' && S.arg === id) leavePage('game', parentId(id));
  if (window.tvLeaveGame) window.tvLeaveGame(id, parentId(id));
  await playerGamesChanged();
  toast(tf('{name} is out of your Library. Its file and saves stay.', { name }));
}

// Play couldn't find its file (NEED_FILE|<path>): pick it again and it starts.
async function fileGone(id, file, play) {
  const title = (S.library[id] || {}).name || id;
  const say = tf(FILE_GONE, { file });
  const v = await ask(title, `<p>${esc(say)}</p>`, [
    { label: t('Pick a File'), icon: 'page', v: 'pick', main: true },
    { label: t('Remove from Library'), icon: 'bin', v: 'out' },
    { label: t('Cancel'), icon: 'chevL', v: null, last: true },
  ], false, `<h3>${esc(title)}</h3><p class="tv-sreq-p">${esc(say)}</p>`);
  if (v === 'out') return removePlayerGame(id);
  if (v === 'pick' && await movePlayerGame(id)) return play();
}

// Said before the program is uninstalled: what the player added goes out of the Library with it.
function addedLeave(id) {
  const n = takesGames(id) ? gamesOf(id, null).filter((x) => x.file).length : 0;
  return n ? tn(n, 'The game you added leaves your Library with it. Its file stays where it is.', 'The {n} games you added leave your Library with it. Their files stay where they are.') : '';
}

Object.assign(window, { addPlayerGames, movePlayerGame, removePlayerGame, addedLeave });
