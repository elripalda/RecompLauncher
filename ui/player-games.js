// Games the player adds to a program that plays files of theirs (its recomplauncher.json's
// "player_games"): choosing from the ones in their ROM folders, or picking a file, and the two things
// only such a game has, its file picked again and Remove from Library. The desktop and Big Picture share
// all of it; only the list is drawn by each. The files stay where they are.

const cantAdd = (id) => S.running.has(id) || S.uninstalling.has(id) || !!(S.setupJobs && S.setupJobs[id]);

// A file for the program. '' when the player picked none.
async function pickPlayerFile(id) {
  const g = S.library[id] || {};
  // A whole name ("eboot.bin") goes by its type here, as pickers do. The core refuses another file.
  const takes = ((S.gameSets || {})[id] || {}).takes || [];
  const extensions = [...new Set(takes.map((x) => x.split('.').pop()))];
  const filters = [{ name: tf('{console} files', { console: g.name }), extensions }];
  const p = await pickFile({ title: tf('Add games to {name}', { name: g.name }), directory: false, multiple: false, filters });
  return (p && (typeof p === 'string' ? p : p.path)) || '';
}

const hasRomFolders = () => (S.settings.rom_dirs || []).length > 0;

// The games in the player's ROM folders that the program opens, to tick. Nothing is ticked at first.
async function addPlayerGames(id) {
  const g = S.library[id];
  if (!g || !takesGames(id)) return;
  if (cantAdd(id)) return toast(t('Close the game or stop setup first.'), true);
  const title = tf('Add games to {name}', { name: g.name });
  const list = { id, name: g.name, rows: [], looking: hasRomFolders(), draw: () => {} };
  if (list.looking) lookForGames(list);
  const inTv = document.body.classList.contains('tv-on') && window.tvGameList;
  const how = await (inTv ? window.tvGameList : foundWindow)(title, list);
  list.draw = () => {};
  if (how === 'folder') return (await pickRomFolder()) && addPlayerGames(id);
  try {
    const picked = how === 'add' ? tickedOf(list.rows) : how === 'file' ? await lookAtFile(id) : [];
    if (picked.length) await keepPlayerGames(id, picked);
  } catch (e) { fail(e); }
}

async function lookAtFile(id) {
  const path = await pickPlayerFile(id);
  return path ? invoke('player_games_look', { id, path }) : [];
}

// Fills the list from the last scan, which is there at once, and again from a new one: that can take
// a while on a big drive, or one that sleeps.
async function lookForGames(list) {
  const fill = async () => {
    const found = await invoke('player_games_look', { id: list.id });
    const ticked = new Set(tickedOf(list.rows).map((f) => f.file));
    list.rows = found.map((f) => Object.assign({ on: ticked.has(f.file) }, f));
  };
  try {
    await fill();
    list.draw();
    S.roms = await invoke('scan_roms');
    await fill();
  } catch (e) { fail(e); }
  list.looking = false;
  list.draw();
  // The same scan finds games that have a recomp.
  loadOwned().then(addOwned).catch(() => {});
}

const tickedOf = (rows) => rows.filter((f) => f.on && !f.have);
const addWords = (n) => tn(n, 'Add 1 game', 'Add {n} games');
const allTicked = (rows) => rows.every((f) => f.on || f.have);
const tickAll = (rows, on) => rows.forEach((f) => { if (!f.have) f.on = on; });
// Under a game's name: its discs, its console and its file or folder, so two copies of one game can
// be told apart.
function foundLine(f) {
  const discs = f.discs.length ? tf('{n} discs', { n: f.discs.length }) : '';
  return [f.have ? t('Already in your Library') : '', discs, f.console ? originName(f.console) : t('Console unknown'), f.place].filter(Boolean).join(' · ');
}
// Over the list, or in its place when it's empty.
function listSays(list) {
  if (list.looking) return t('Looking through your folders…');
  if (list.rows.length) return t('Tick the games you want. Your files stay where they are.');
  if (!hasRomFolders()) return t('You have no ROM folder yet. Add the folder with your games, or pick one file.');
  return tf('Nothing for {name} found in your ROM folders. Add another folder, or pick one file.', { name: list.name });
}
// Nothing to tick, and nothing more to wait for.
const listEmpty = (list) => !list.looking && !list.rows.length;
// The first game that can be ticked: where the list starts.
const firstOpen = (rows) => rows.findIndex((f) => !f.have);

// The desktop's list. Says what the player pressed: 'add', 'file' (another one), 'folder' (a ROM
// folder to add), or anything else for none of these.
function foundWindow(title, list) {
  // Pointing at a game on several discs names them, so a wrong one among them is seen.
  const row = (f, i) => `<div class="adopt-row${f.have ? ' have' : ''}"${f.discs.length ? ` title="${esc(f.discs.join('\n'))}"` : ''}><label class="adopt-l">
    <input type="checkbox" class="sw" role="switch" data-i="${i}"${f.on ? ' checked' : ''}${f.have ? ' disabled' : ''}>
    <span class="adopt-k"><b data-raw>${esc(f.name)}</b><small data-raw>${esc(foundLine(f))}</small></span></label></div>`;
  const all = () => `<label class="sw-row"><span>${esc(t('Select All'))}</span><input type="checkbox" class="sw" role="switch" data-all></label>`;
  const main = () => (listEmpty(list) ? `<button type="button" class="btn main" data-x="folder">${esc(t('Add a folder'))}</button>` : '<button type="button" class="btn main" data-x="add"></button>');
  return new Promise((done) => {
    let how = null, shown = [];
    const box = modal(`<h2>${esc(title)}</h2><p class="muted found-says" role="status"></p><div class="found-games"></div>
      <div class="acts found-acts"><button type="button" class="btn" data-x="file">${esc(t('Pick a File'))}</button><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><span class="found-main"></span></div>`, (x, close) => {
      how = x.dataset.x;
      close();
    }, title);
    $('.modal', box).classList.add('adopt');
    const count = () => {
      const n = tickedOf(list.rows).length, add = $('[data-x="add"]', box);
      if (!add) return;
      add.textContent = n ? addWords(n) : t('Add');
      add.disabled = !n;
      if (list.rows.length) $('[data-all]', box).checked = allTicked(list.rows);
    };
    // Where the focus goes in the list drawn anew: the first game once there are some, or the way to get
    // some. After that, what a controller or the keyboard was on. Null when that wasn't drawn anew.
    const spot = (was) => {
      if (listEmpty(list)) return '[data-x="folder"]';
      const first = firstOpen(list.rows);
      if (!shown.length) return `[data-i="${first}"]`;
      if ('all' in was) return '[data-all]';
      if (was.x === 'add' && tickedOf(list.rows).length) return '[data-x="add"]';
      if (was.x !== 'add' && was.i === undefined) return null;
      const same = list.rows.findIndex((f) => f.file === (shown[was.i] || {}).file);
      return `[data-i="${same < 0 ? first : same}"]`;
    };
    list.draw = () => {
      const games = $('.found-games', box), top = ($('.found-list', box) || {}).scrollTop || 0;
      const was = (document.activeElement || {}).dataset || {};
      $('.found-says', box).textContent = listSays(list);
      games.innerHTML = list.rows.length ? `${all()}<div class="adopt-list found-list">${list.rows.map(row).join('')}</div>` : '';
      $('.found-main', box).innerHTML = main();
      if (top && list.rows.length) $('.found-list', box).scrollTop = top;
      const to = spot(was), start = to && $(to, box);
      if (start) start.focus();
      shown = list.rows;
      count();
    };
    box.addEventListener('change', (e) => {
      const i = e.target.dataset.i;
      if (i !== undefined) list.rows[i].on = e.target.checked;
      if (e.target.matches('[data-all]')) {
        tickAll(list.rows, e.target.checked);
        box.querySelectorAll('[data-i]').forEach((el) => { el.checked = list.rows[el.dataset.i].on; });
      }
      count();
    });
    list.draw();
    new MutationObserver((m, o) => { if (!box.isConnected) { o.disconnect(); done(how); } }).observe(document.body, { childList: true });
  });
}

async function keepPlayerGames(id, picked) {
  const n = await invoke('player_games_add', { id, games: picked.map((f) => ({ file: f.file, name: f.name })) });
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
    const file = await pickPlayerFile(parentId(id));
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
