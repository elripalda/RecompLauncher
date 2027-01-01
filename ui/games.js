// Recomps that carry several games (a whole series in one release). Each game gets its own tile,
// page, play time and achievements under its full id (<recomp id>--<game id>), while the install,
// updates and removal stay the recomp's. The core lists the installed ones' games (recomp_games:
// the developer's list wins over the catalog's); for the rest, the catalog entry's list is used.
// One game, or none: the recomp as before.
//
// Editions (games.rs): entries that are the same game for different consoles name the first one in
// edition_of. They're one game, and the player plays one edition at a time (the core's pick,
// recomp_games' `editions`). Only the developer's list groups them: the core's list, or for a recomp
// not installed the catalog's copy of it (setupFileOf). A recomp whose entries are all one
// game's editions is that game: no games of its own, and it wears the edition played.
//
// A program that plays the player's own files (player_games.rs) keeps its own tile beside the games
// they added, and has games from the first one on.

const GAME_SEP = '--';
const gameIdOk = (id) => typeof id === 'string' && /^[a-z0-9]{1,16}$/.test(id);

// A field of the wrong type leaves its game out, as games.rs parse does: a game that shows before the
// install would be gone after it. (Both are tested against src-tauri/src/games_list_cases.json.)
const GAME_TEXTS = ['title_id', 'console', 'origin', 'edition_of', ...['', 'project_'].flatMap((p) => ['icon', 'cover', 'hero', 'logo', 'grid'].map((k) => p + k))];
const GAME_LISTS = ['args', 'inputs', 'saves'];
const isText = (v) => typeof v === 'string';
const textsOk = (g) => GAME_TEXTS.every((k) => g[k] === undefined || isText(g[k]));
const listsOk = (g) => GAME_LISTS.every((k) => g[k] === undefined || (Array.isArray(g[k]) && g[k].every(isText)));

// A list as the launcher uses it: bad and repeated ids left out, fewer than two is none.
function gameList(list) {
  const seen = new Set(), out = [];
  for (const g of Array.isArray(list) ? list : []) {
    if (!g || !gameIdOk(g.id) || seen.has(g.id) || !isText(g.name) || !g.name.trim() || !textsOk(g) || !listsOk(g)) continue;
    seen.add(g.id);
    out.push(g);
  }
  return out.length < 2 ? [] : out;
}

// An edition_of that doesn't fit is left out (as games.rs settle_editions): it has to name an entry
// that is no edition itself, and that entry and each of its editions need a console, one each.
function settleEditions(list) {
  const by = new Map(list.map((g) => [g.id, g])), taken = new Map();
  return list.map((g) => {
    if (!g.edition_of) return g;
    const l = by.get(g.edition_of);
    let ok = !!l && g.edition_of !== g.id && !l.edition_of && !!l.console && !!g.console && l.console !== g.console;
    if (ok) { const t = taken.get(l.id) || new Set(); ok = !t.has(g.console); t.add(g.console); taken.set(l.id, t); }
    return ok ? g : Object.assign({}, g, { edition_of: '' });
  });
}
const editionLead = (g) => (g && g.edition_of) || (g && g.id);

// The catalog's copy of a recomp's recomplauncher.json, for what the window shows before install:
// the one good for every system, else the one for the build Install gets here, as the core picked
// it (game_support). Null for none.
const setupFileOf = (a) => (a && (a.launcher || ((S.sup || {})[a.parent || a.id] || {}).file)) || null;
// The inputs that file has for a game: one of several asks for its own, and the ones no game lists
// (as games.rs inputs_for).
function inputsBeforeInstall(a) {
  const file = setupFileOf(a) || {}, games = file.games || [], all = file.inputs || [];
  const game = games.find((g) => g.id === a.sub);
  if (!game) return all;
  const listed = new Set(games.flatMap((g) => g.inputs || []));
  return all.filter((i) => (game.inputs || []).includes(i.id) || !listed.has(i.id));
}

// A recomp's whole list, each edition an entry: the core's (installed), else the catalog entry's,
// grouped as its developer's list (the games of its setup file) groups it.
function allGamesOf(rid, entry) {
  const set = (S.gameSets || {})[rid];
  if (set && set.games && set.games.length) return set.games;
  const cat = gameList(entry && entry.games);
  const dev = settleEditions(gameList((setupFileOf(entry) || {}).games));
  const grouped = new Map(dev.filter((g) => g.edition_of || dev.some((x) => x.edition_of === g.id)).map((g) => [g.id, g]));
  return settleEditions(cat.map((g) => {
    const d = grouped.get(g.id);
    return d ? Object.assign({}, g, { edition_of: d.edition_of || '', console: d.console }) : g.edition_of ? Object.assign({}, g, { edition_of: '' }) : g;
  }));
}

// The edition of a game the player plays, by its first entry's id: the core's answer ('' for none yet).
const shownEditionId = (rid, lead) => (((S.gameSets || {})[rid] || {}).editions || {})[lead] || '';

// Whether the player adds games of their own to it: the core's answer, so only an installed one.
const takesGames = (rid) => !!((((S.gameSets || {})[rid] || {}).takes || []).length);
// A program that a plugin brings, on its first download: its tile is there with the progress. It has
// no page yet, so a press opens Downloads. An update shows on the tile the program has already.
const isComing = (id) => !!(S.jobs[id] && S.jobs[id].plug && S.jobs[id].kind) && !programOf(S.jobs[id].plugin);
const comingApp = (id) => ({ id, name: S.jobs[id].name, systems: [S.os], cover: '' });
// The program a plugin brought, as it is in the Library.
const programOf = (plugin) => Object.values(S.library).find((g) => g.added_by && g.added_by.kind && g.added_by.plugin === plugin && parentId(g.id) === g.id);
// A program a plugin brought, like an emulator, is a tool: its button says Run and its settings aren't
// a game's. The games added to it say what games do.
const isProgram = (id) => !!((S.library[id] || {}).added_by || {}).kind && parentId(id) === id;
const playWord = (id) => (isProgram(id) ? t('Run') : t('Play'));
const setUpText = (id, name) => (isProgram(id) ? tf('{name} has its files. Add your games on its page.', { name }) : tf('{name} is set up with your copy. Change how it looks and runs any time in its settings.', { name }));
const settingsWord = (id) => (isProgram(id) ? t('Settings') : t('Game settings'));
// The line under its tile. How much of it is there is the bar's to say: that moves without a redraw.
const comingLine = (job) => (job.phase === 'download' ? t('Downloading…') : progLabel(job)[0]);
function comingItems() {
  return Object.keys(S.jobs).filter(isComing).map((id) => ({ g: { id, name: S.jobs[id].name, installed_at: Date.now() / 1000 }, a: comingApp(id), saved: true, coming: true }));
}

// A list's games, one per game whatever its editions: the edition played (else the first), with all
// of them in `editions` and the first's id in `lead`. Fewer than two games: none, unless the player
// adds them.
function groupGames(rid, all) {
  const out = [];
  for (const g of all) {
    if (g.edition_of) continue;
    const eds = all.filter((x) => editionLead(x) === g.id);
    if (eds.length < 2) { out.push(g); continue; }
    const shown = eds.find((x) => x.id === shownEditionId(rid, g.id)) || g;
    out.push(Object.assign({}, shown, { editions: eds, lead: g.id }));
  }
  return out.length < 2 && !takesGames(rid) ? [] : out;
}

// A recomp's games: the core's (installed), else the catalog entry's. [] for one that has none, and
// for one that is a single game in several editions.
function gamesOf(rid, entry) {
  return groupGames(rid, allGamesOf(rid, entry));
}

// The consoles a tile, a banner or a list names for a game. A pack has none of its own: its games'
// ones, in their order, where a game that doesn't say falls back to the listing's.
function shownConsoles(a) {
  const listed = a && a.origin ? [a.origin] : [];
  if (!a || !isPackPage(a)) return listed;
  const cons = gamesOf(a.id, a).flatMap((g) => { const own = gameConsoles(a, g); return own.length ? own : listed; });
  return [...new Set(cons)];
}
// The consoles of one of a pack's games: every edition's, else its own. [] when it doesn't say.
function gameConsoles(a, g) {
  const eds = editionConsolesOf(g);
  if (eds.length) return eds;
  const own = gameConsole(a, g);
  return own ? [own] : [];
}
const editionConsolesOf = (g) => [...new Set((Array.isArray(g.editions) ? g.editions : []).map((x) => x.console || x.origin).filter(conIdOk))];
// A game's own console when it isn't the release's (NSD3Recomp's Switch copy beside its PS4 one): the
// catalog's "origin", else the developer's "console" (the core's list carries it as "console").
function gameConsole(a, g) {
  const mine = (Array.isArray(a.games) ? a.games : []).find((x) => x && x.id === g.id);
  const con = (mine && mine.origin) || g.origin || g.console;
  return conIdOk(con) ? con : '';
}
// Every console the filters find a game under: the ones it shows, and all of its editions'.
const filterConsoles = (a) => [...new Set([...shownConsoles(a), ...((a && a._consoles) || [])])];
const onConsole = (a, o) => filterConsoles(a).includes(o);
// A console filter's choices with how many recomps each finds: [[console, count]]. Counted over what
// the Catalog lists (a pack's games, each under its own console) and as it counts them.
function consoleChoices(apps) {
  const listed = withGames(apps);
  const counts = originsAZ().map((o) => [o, recompsIn(listed.filter((a) => onConsole(a, o.id)))]);
  return counts.filter(([, n]) => n);
}
// The consoles a game's page names: every edition's until one is played, else the ones it shows.
const consolesOf = (a) => (a && Array.isArray(a._consoles) && a._consoles.length && !a._edition ? a._consoles : shownConsoles(a));
// The one console whose colour, icon or label stands for a game. '' for a pack on several, which
// gets a neutral one.
const oneConsole = (a) => { const cons = shownConsoles(a); return cons.length === 1 ? cons[0] : ''; };
const manyConsoles = (a) => shownConsoles(a).length > 1;
// What a game's console says: its name, or how many for a pack on several. '' for none known.
// `cons`: the page's own list (consolesOf), where a game in editions names each one.
function consoleWords(a, cons = shownConsoles(a)) {
  if (manyConsoles(a)) return tn(cons.length, '1 Console', '{n} Consoles');
  return cons.map(originName).filter(Boolean).join(' · ');
}
// The same as HTML: a pack's count names every console when pointed at, and to a screen
// reader. No <span>s: the chips and fact rows it sits in style theirs.
function consoleHTML(a, cons = shownConsoles(a)) {
  const words = esc(consoleWords(a, cons));
  if (!manyConsoles(a)) return words;
  const names = esc(listOf(cons.map(originName)));
  return `<abbr class="con-count" title="${names}">${words}<small class="sr">: ${names}</small></abbr>`;
}

// A recomp that is one game in several editions: its editions (the first first). [] for any other.
function editionsOf(rid, entry) {
  const all = allGamesOf(rid, entry);
  return all.length > 1 && all.filter((g) => !g.edition_of).length === 1 ? all : [];
}
// The edition of such a recomp the player plays: its entry, or null before one is picked or set up.
function shownEdition(rid, entry) {
  const eds = editionsOf(rid, entry);
  return eds.find((g) => g.id === shownEditionId(rid, eds.length ? eds[0].id : '')) || null;
}

// An edition's console: the developer's "console", else the catalog's "origin". '' for none.
const editionCon = (g) => [g.console, g.origin].find((c) => typeof c === 'string' && /^[a-z0-9]{1,12}$/.test(c)) || '';
// A recomp that is one game in several editions, before the player picks one (wearEdition fills
// _consoles, and _edition once one is picked). Its game name and logo are still one edition's.
const noEditionYet = (a) => !!a && !a.parent && Array.isArray(a._consoles) && !a._edition;

// A recomp that is one game in several editions wears the edition played: its art, its console and its
// game (Based on). Before one is, it shows every edition's console and game. Every edition's console
// stays in `_consoles` (the console filters find it under each). Undone when it isn't any more.
function wearEdition(a) {
  if (!a || a.parent) return;
  const eds = editionsOf(a.id, a);
  if (!eds.length && !a._edWas) return;
  // Pictures that only show over the catalog's (app.js, applyCover) come off first: kept here as the
  // catalog's, one the player took away later would come back.
  for (const [k, stash] of ART_KINDS) if (a[stash] !== undefined) { a[k] = a[stash]; delete a[stash]; }
  if (!a._edWas) a._edWas = Object.fromEntries(['origin', 'game', 'media_design', ...GAME_ART].map((k) => [k, a[k]]));
  Object.assign(a, a._edWas);
  delete a._consoles; delete a._basedOn; delete a._edition;
  if (!eds.length) { delete a._edWas; return; }
  a._consoles = [...new Set(eds.map(editionCon).filter(Boolean))];
  const shown = shownEdition(a.id, a);
  a._basedOn = (shown ? [shown] : eds).map((g) => g.name);
  if (!shown) return;
  a._edition = shown.id;
  // Its art and media design: the catalog's for that edition (matched by id), else what the core's
  // list carries (art only).
  const mine = (Array.isArray(a.games) ? a.games : []).find((x) => x && x.id === shown.id) || {};
  const art = Object.assign({}, shown, mine);
  for (const k of ['cover', 'hero', 'logo', 'icon']) childArt(a, a._edWas, art, k, true);
  const md = gameDesign(mine);
  if (md) a.media_design = md;
  if (editionCon(shown)) a.origin = editionCon(shown);
  a.game = shown.name;
}

// The game a recomp is based on, as every screen says it (HTML, each name in <b>, or plain `words`):
// a game in several editions names the edition played, else each edition's, one or the other. '' for
// one game of a pack: it is the game.
function basedGame(a, words = false) {
  const names = !a || a.parent ? [] : a._basedOn || (a.game ? [a.game] : []);
  const shown = words ? names : names.map((n) => `<b>${esc(n)}</b>`);
  if (shown.length < 2) return shown[0] || '';
  const either = { list: shown.slice(0, -1).join(', '), last: shown[shown.length - 1] };
  return words ? tf('{list} or {last}', either) : htmlFill(t('{list} or {last}'), either);
}

// A full id taken apart, when it's one of a recomp's games: { rid, game, entry }.
function subOf(id) {
  return (S.subs || {})[id] || null;
}
const parentId = (id) => { const s = subOf(id); return s ? s.rid : id; };
// Whose updates a game goes by: a pack's game by the pack's. A game the player added has none, its
// program's updates are the program's own.
const updateIdOf = (id) => (((subOf(id) || {}).game || {}).file ? id : parentId(id));

// One game's pictures of a kind, game and project (app.js pickArt picks between them). An edition
// with none of its own takes the recomp's: it's the same game (`same`). A pack's game doesn't, as the
// pack's is the art of another of its games: it shows its name instead. The project's picture is the
// project's look, not a game's, so it still fills in, only when the game has no picture of its own, or
// the recomp's one project cover would make every game of a series look the same.
function childArt(c, a, g, k, same) {
  const pk = 'project_' + k;
  c[k] = g[k] || (same ? gameArt(a, k) : '');
  c[pk] = g[pk] || (g[k] ? '' : a[pk] || '');
}

// A game's pictures in the catalog: its own, and its project's (set on the website).
const GAME_ART = ['cover', 'hero', 'logo', 'icon', 'grid', 'project_cover', 'project_hero', 'project_logo', 'project_icon', 'project_grid'];
// A game's own media design (its cartridge, card or disc on the setup screen), when the catalog's entry
// for it has one; the core's list never carries one. Without it the game keeps its recomp's. It is only
// how the game looks: Easy Setup reads nothing from it.
function gameDesign(x) {
  const m = x && x.media_design;
  return m && typeof m === 'object' && !Array.isArray(m) ? m : null;
}
// One game as an app the pages and tiles can show: the recomp's details, the game's name and art.
// Not part of the version groups; Discover lists it through withGames.
function childApp(a, g) {
  // The catalog's art for the game wins over the core's list: that list is read once, as the
  // window opens or the Library changes, so art added to the website since (a series' covers)
  // would otherwise wait for a restart, and every game showed the recomp's cover until then.
  const mine = (Array.isArray(a.games) ? a.games : []).find((x) => x && x.id === g.id);
  if (mine && mine !== g) g = Object.assign({}, g, Object.fromEntries(GAME_ART.filter((k) => mine[k]).map((k) => [k, mine[k]])));
  const c = Object.assign({}, a, {
    id: a.id + GAME_SEP + g.id, name: g.name, game: g.name, parent: a.id, parentName: a.name, sub: g.id,
    menuPick: !(Array.isArray(g.args) && g.args.length),
    // The player's own file, for one they added to a program. Not "added": in the catalog's entries
    // that's the day a recomp joined the store.
    ...(g.file ? { playerFile: g.file } : {}),
  });
  const con = gameConsole(a, g);
  if (con) c.origin = con;
  // A game in several editions: every edition's console (its page shows them all until one is played).
  if (Array.isArray(g.editions)) {
    c._consoles = editionConsolesOf(g);
    if (shownEditionId(a.id, g.lead)) c._edition = g.id;
  }
  for (const k of ['cover', 'hero', 'logo', 'icon', 'grid']) childArt(c, a, g, k, false);
  // The 4K copies are of the recomp's own backgrounds, so they follow the same rule.
  delete c.hero_4k;
  if (c.project_hero !== a.project_hero) delete c.project_hero_4k;
  // Its own media design; an edition's only once the player picked that edition.
  const md = gameDesign(mine);
  if (md && (!Array.isArray(g.editions) || c._edition)) c.media_design = md;
  // The recomp's game info is about one game of them (Red's for all of Gen 1): a game's page asks
  // for its own instead, unless the catalog gives it one.
  if (g.about) c.about = g.about; else delete c.about;
  delete c.title; delete c.games; delete c._edWas; delete c._basedOn; delete c._name; delete c._cov; delete c._hero; delete c._logo; delete c._icon; delete c._grid;
  return c;
}

// The games of every recomp with several, in the catalog's index: (full id -> app), and S.subs.
function addGameApps(ids) {
  const subs = {};
  for (const a of [...ids.values()]) {
    for (const g of gamesOf(a.id, a)) {
      const c = childApp(a, g);
      ids.set(c.id, c);
      subs[c.id] = { rid: a.id, game: g };
    }
  }
  // Installed ones the catalog doesn't list (added by the player): from the core's list.
  for (const [rid] of Object.entries(S.gameSets || {})) {
    if (ids.has(rid) || !S.library[rid]) continue;
    const g0 = S.library[rid];
    const base = { id: rid, name: g0.name, repo: g0.repo, systems: [S.os], cover: '', hero: '', logo: '', icon: '' };
    for (const g of gamesOf(rid, null)) { const c = childApp(base, g); ids.set(c.id, c); subs[c.id] = { rid, game: g }; }
  }
  S.subs = subs;
}

// The games of a recomp that carries several, as Discover lists them: the ones not hidden.
function shownGames(a) {
  return gamesOf(a.id, a).map((g) => byId(a.id + GAME_SEP + g.id)).filter((c) => c && !isHidden(c.id));
}
// The console line under a tile's name, on the desktop and in Big Picture. On unless the player turns
// it off, and off while Console Labels on Covers is on (the cover already names the console).
const conLineOn = () => { const ui = S.settings.ui || {}; return !ui.hide_tile_consoles && !ui.cover_labels; };
const conIdOk = (o) => typeof o === 'string' && /^[a-z0-9]{1,12}$/.test(o);

// The console line of a recomp that is one game in several editions; null for any other game.
// Before the player picks one: every edition's dot, none marked, and "2 editions". After: the console
// played and "+1", its dot in front of the others with a ring, and its row first in the list as
// "Your edition", with where to change it. `page`: the game page says "Nintendo Switch edition".
// `tv`: a Big Picture cover opens no list over the covers next to it (the bottom bar names the
// editions, tv.js edBar), and the list's hint names Options instead of the "…" menu.
function editionConsoles(a, { page = false, tv = false } = {}) {
  if (!a || a.parent) return null;
  const eds = editionsOf(a.id, a);
  if (!eds.length) return null;
  const shown = shownEdition(a.id, a);
  const mine = shown ? editionCon(shown) : '';
  const all = [...new Set(eds.map(editionCon).filter(conIdOk))];
  // The dots stack as on any line; the edition played goes last, so its dot sits in front.
  const cons = mine ? [...all.filter((c) => c !== mine), mine] : all;
  if (!cons.length) return null;
  const order = shown ? [shown, ...eds.filter((g) => g.id !== shown.id)] : eds;
  const rows = order.map((g) => {
    const played = !!shown && g.id === shown.id;
    return { con: editionCon(g), name: played ? t('Your edition') : g.name, played };
  });
  const playedName = originName(mine);
  const pageLabel = tf('{console} edition', { console: playedName });
  const label = !shown ? tn(eds.length, '1 edition', '{n} editions') : page ? pageLabel : playedName;
  const tvHint = t('To play another, use Options → Change Edition…');
  const hint = !shown ? '' : tv ? tvHint : t('To play another, use "…" → Change Edition…');
  const list = tv && !page ? [] : rows;
  return { cons, counted: !mine, label, head: t('Editions'), rows: list, edition: { played: mine, hint } };
}

// The console line on the page of a pack on several consoles: their dots and how many, with their
// names as its list. null for any other game.
function packConsoles(a) {
  if (!manyConsoles(a)) return null;
  const cons = shownConsoles(a);
  const rows = cons.map((con) => ({ con, name: '' }));
  return { cons, counted: true, label: consoleWords(a), head: '', rows };
}

// The console line of a pack's tile: its console, or how many, with its games as the list. A row
// names the game's console too when the pack is on several, so the dot's colour isn't all there is
// to go by. null for any other game, and for a pack with no known console.
function packGames(a) {
  const cons = isPackPage(a) ? shownConsoles(a) : [];
  if (!cons.length) return null;
  const many = cons.length > 1;
  const rows = gamesOf(a.id, a).map((g) => {
    const own = gameConsoles(a, g);
    const on = own.length ? own : [a.origin];
    return { game: g.name, cons: on, where: many ? on.map(originName).join(' · ') : '' };
  });
  return { cons, counted: many, label: consoleWords(a), head: '', rows };
}

// What a tile's console line says, only from what the catalog sends: a game's console, every
// edition's, every version's (the Catalog's Games view) or, for a pack's own tile, its games': the
// one they share, or "5 Consoles", with the games as the list (packGames).
// { cons, counted, label, head, rows }: `counted` when the label already says how many, `rows` the
// list its hover or focus opens ([] when the line already says it all), `head` that list's heading.
// null when the line is off or there's no console.
// A game in several editions adds `edition` (see editionConsoles). `where`: { page } for the game
// page's line, { tv } in Big Picture.
function tileConsoles(a, where = {}) {
  if (!a || !conLineOn()) return null;
  // A row per console: a game or version in several editions has one for each of its consoles.
  const rowsOf = (x, name, fallback) => { const cs = x ? consolesOf(x) : []; return (cs.length ? cs : [fallback]).map((con) => ({ con, name })); };
  const pack = packGames(a);
  if (pack) return pack;
  const vg = a._game ? verGroup(a) : null;
  // A game in several editions names them, unless the Games view's tile lists its versions.
  const ed = vg && vg.list.length > 1 ? null : editionConsoles(a, where);
  if (ed) return ed;
  const rows = vg ? vg.list.flatMap((x) => rowsOf(x, recompName(x), x.origin)) : consolesOf(a).map((o) => ({ con: o, name: '' }));
  const cons = [...new Set(rows.map((r) => r.con).filter(conIdOk))];
  if (!cons.length) return null;
  // The Games view's tile drops its "N versions" line, so the list keeps the count and every version.
  const versions = !!vg && vg.list.length > 1;
  const head = versions ? tn(vg.list.length, '1 version', '{n} versions') : '';
  return { cons, counted: false, label: originName(cons[0]), head, rows: versions || cons.length > 1 ? rows : [] };
}

// A console's dot; `played`: the edition the player plays, ringed so it reads without its colour.
const conDot = (o, played = false) => `<i class="con-dot${played ? ' played' : ''}" style="--c:${consoleColor(o)}"></i>`;
// The dots of several consoles, overlapping a little; `played` as above.
const conDots = (cons, played = '') => `<span class="con-dots">${cons.map((o) => conDot(o, !!played && o === played)).join('')}</span>`;
// The most dots a line shows.
const CON_DOTS = 3;
// One row of the list: a console, then the version's or edition's name if it has one; or one of a
// pack's games, then its console.
function conRow(r) {
  if (r.game) return `<span class="con-row game">${conDots(r.cons.slice(0, CON_DOTS))}<b>${esc(r.game)}</b>${r.where ? `<small>${esc(r.where)}</small>` : ''}</span>`;
  return `<span class="con-row">${conDot(r.con, !!r.played)}<b>${esc(originName(r.con))}</b>${r.name ? `<small>${esc(r.name)}</small>` : ''}</span>`;
}
// The line itself: a dot per console (CON_DOTS at most), then the first one's name and "+N" for the
// rest, or how many there are. `cls`: con-line on the desktop, tv-con in Big
// Picture. `id`: for the tile's aria-describedby, so a screen reader reads the line and its list with the game's name. `where`:
// { page } for a game page's line (only a game in several editions and a pack on several consoles
// have one), { tv } in Big Picture.
function consoleLine(a, cls = 'con-line', id = '', where = {}) {
  const m = where.page ? editionConsoles(a, where) || packConsoles(a) : tileConsoles(a, where);
  if (!m) return '';
  const ed = m.edition;
  // The edition played is the last of its stack, so it keeps its dot when there are more than three.
  const cons = ed ? m.cons.slice(-CON_DOTS) : m.cons.slice(0, CON_DOTS);
  const dots = conDots(cons, ed ? ed.played : '');
  const more = m.cons.length > 1 && !m.counted ? `<span class="con-more">${esc(tf('+{n}', { n: m.cons.length - 1 }))}</span>` : '';
  const head = m.head ? `<span class="con-head">${esc(m.head)}</span>` : '';
  // A long list stops at CON_ROWS and says how many more, so it fits on the screen over the tile;
  // a pack's page names every console.
  const rest = where.page ? 0 : m.rows.length - CON_ROWS;
  const shown = m.rows.slice(0, rest > 1 ? CON_ROWS : m.rows.length).map(conRow).join('');
  const tail = rest > 1 ? `<span class="con-row con-rest">${esc(tf('+{n}', { n: rest }))}</span>` : '';
  const hint = ed && ed.hint ? `<span class="con-row con-hint">${esc(ed.hint)}</span>` : '';
  // An editions list ("eds") gets room for a console's whole name: the game's name is what shortens.
  const tip = m.rows.length ? `<span class="con-tip${ed ? ' eds' : ''}" role="tooltip">${head}${shown}${tail}${hint}</span>` : '';
  // The desktop game page's line is a focus stop of its own, so a keyboard opens its list too (a
  // tile's line is inside the tile's button).
  const stop = where.page && !where.tv ? ' tabindex="0"' : '';
  return `<span class="${cls}${tip ? ' has-tip' : ''}"${id ? ` id="${id}"` : ''}${stop}>${dots}<span class="con-name">${esc(m.label)}</span>${more}${tip}</span>`;
}
// What Big Picture's bottom bar says while a game in several editions has focus, as its cover opens
// no list: its dots, then every edition's console ("Nintendo Switch · PlayStation 4"), or the one
// played and the others ("Nintendo Switch edition · Also on PlayStation 4"). '' for any other game,
// and with the console line off.
function editionBar(a) {
  const m = conLineOn() ? editionConsoles(a) : null;
  if (!m) return '';
  const played = m.edition.played;
  const dots = conDots(m.cons, played);
  const others = m.cons.filter((o) => o !== played).map(originName);
  const named = played ? `<b>${esc(tf('{console} edition', { console: originName(played) }))}</b>` : '';
  const also = played && others.length ? `<em>·</em>${esc(tf('Also on {consoles}', { consoles: listOf(others) }))}` : '';
  const all = m.cons.map((o) => `<b>${esc(originName(o))}</b>`).join('<em>·</em>');
  return `<span class="tv-edbar">${dots}<span class="tv-edbar-t">${played ? named + also : all}</span></span>`;
}
// Where a tile's list is cut: five rows show whole, more show four and "+N". A fresh id for each
// line (a game can be on a page twice).
const CON_ROWS = 4;
let conIds = 0;
const newConId = () => `con-${++conIds}`;

// Discover's list as a player picks from it: a recomp that carries several games shows as those
// games, each a store entry of its own. Its own page is one press away, from their "Part of" pill.
function withGames(list) {
  return list.flatMap((a) => (a.parent || !gamesOf(a.id, a).length ? [a] : shownGames(a)));
}
// How many recomps a list holds: the games of one count once, as it.
const recompsIn = (list) => new Set(list.filter((a) => !a.soon).map((a) => a.parent || a.id)).size;

// Each installed recomp with several games: a record for each game in the Library (its own play
// time and last played), beside the recomp's own (which the lists leave out). Answers the core
// gave for a game's id (they're the recomp's) go back on the recomp.
function expandLib() {
  const lib = S.library;
  for (const [k, g] of Object.entries(lib)) {
    if (!g || g._sub) { delete lib[k]; continue; }
    if (g.id && g.id !== k && k.includes(GAME_SEP) && k.startsWith(g.id + GAME_SEP)) { lib[g.id] = g; delete lib[k]; }
  }
  for (const [rid, set] of Object.entries(S.gameSets || {})) {
    const p = lib[rid];
    if (!p) continue;
    for (const g of gamesOf(rid, null)) {
      const mine = (p.games || {})[g.id] || {};
      lib[rid + GAME_SEP + g.id] = Object.assign({}, p, {
        id: rid + GAME_SEP + g.id, name: g.name, game: g.name, parent: rid, sub: g.id, _sub: true,
        played_secs: mine.played_secs || 0, last_played: mine.last_played || 0, sessions: mine.sessions || [],
        size: 0, cover_file: null, hero_file: null, logo_file: null, icon_file: null,
        ready: !set.ready || set.ready[g.id] !== false, menuPick: !(Array.isArray(g.args) && g.args.length),
        ...(g.file ? { playerFile: g.file } : {}),
      });
    }
  }
}

// A recomp with several games installed: its games stand in for it in the lists. Not for a program
// the player adds games to: it's opened by itself too.
const hasGames = (id) => !takesGames(id) && !!((S.gameSets || {})[id] && gamesOf(id, null).length && S.library[id] && !S.library[id]._sub);
// The Library's records as the lists show them: each game of a recomp, not the recomp itself.
const libRecs = () => Object.values(S.library).filter((g) => !hasGames(g.id));
// The game of a recomp the player installed it from (its full id): the one whose setup opens after
// the download, and the one Continue Playing shows of it besides those played.
const packPick = (rid) => (((S.settings || {}).ui || {}).pack_from || {})[rid] || '';
// Continue Playing: installing a recomp of several games doesn't put all of them
// there. Its games that were played are, and the one it was installed from (else its first, until
// one is played).
function jumpRecs() {
  const recs = libRecs();
  const played = new Set(recs.filter((g) => g._sub && lastPlayed(g.id)).map((g) => g.parent));
  const first = {};
  for (const g of recs) if (g._sub && !(g.parent in first)) first[g.parent] = g.id;
  return recs.filter((g) => {
    if (!g._sub || lastPlayed(g.id)) return true;
    const pick = packPick(g.parent);
    if (pick) return g.id === pick;
    return !played.has(g.parent) && g.id === first[g.parent];
  });
}
// The core's own records only (one per install): for sizes and counts of installs.
const libInstalls = () => Object.values(S.library).filter((g) => !g._sub);

// This PC's own time for a recomp (or one of its games), installed or kept from an uninstall.
function localPlaytime(id) {
  if (S.library[id]) return S.library[id];
  const removed = S.removedPlayHistory || {};
  const sub = subOf(id);
  return sub ? removed[sub.rid]?.games?.[sub.game.id] : removed[id];
}

// The account's total over all its PCs, when signed in and the website has one ({secs, last}).
// It already counts this PC, but may not have this PC's newest session yet: the larger one wins.
function withAccount(play, cloud) {
  if (!cloud) return play;
  const secs = Math.max(Number(cloud.secs) || 0, play?.played_secs || 0);
  const last = Math.max(Number(cloud.last) || 0, play?.last_played || 0);
  return { played_secs: secs, last_played: last };
}

function recompPlaytime(id) {
  return withAccount(localPlaytime(id), S.cloudPlay?.games?.[id]);
}
// When a recomp was last played, on any PC of the account (0: never). What every list that starts
// with the game played last goes by.
const lastPlayed = (id) => recompPlaytime(id)?.last_played || 0;
// The order of those lists: the game played last first, then the newest.
const byPlayed = (x, y) => lastPlayed(y.id) - lastPlayed(x.id) || (y.installed_at || 0) - (x.installed_at || 0);

// One session as [start, secs], both whole seconds above zero; anything else from the website is
// left out rather than drawn.
const sessionOk = (x) => Array.isArray(x) && Number.isInteger(x[0]) && x[0] > 0 && Number.isInteger(x[1]) && x[1] > 0;
// A whole number from the website, or 0.
const wholeOr0 = (n) => (Number.isInteger(n) && n > 0 ? n : 0);
// How far back the card looks (as PLAY_RECENT_SECS in library.rs): a month, plus a day.
const PLAY_RECENT_DAYS = 31;

// A game's play time card over every PC of the account: how many sessions and the longest, and
// the recent sessions (oldest first) for this week, this month and the bars. The account's
// already hold this PC's as the same [start, secs], so those two numbers join them, and the
// larger count and longest win: this PC's newest session counts before the website has it.
// Signed out, or a website that can't say, it's this PC's own.
function playStats(id, own) {
  const mine = (own || []).filter(sessionOk);
  const cloud = S.cloudPlay?.games?.[id] || {};
  const from = Date.now() / 1000 - PLAY_RECENT_DAYS * 86400;
  const byKey = new Map();
  for (const x of [...mine, ...(Array.isArray(cloud.recent) ? cloud.recent : [])]) {
    if (!sessionOk(x) || x[0] < from) continue;
    byKey.set(`${x[0]}|${x[1]}`, [x[0], x[1]]);
  }
  const recent = [...byKey.values()].sort((a, b) => a[0] - b[0]);
  const lengths = [...mine, ...recent].map((x) => x[1]);
  const count = Math.max(mine.length, recent.length, wholeOr0(cloud.count));
  const longest = Math.max(0, ...lengths, wholeOr0(cloud.longest));
  return { recent, count, longest };
}

// A recomp's time, or the original game's over all its recomps (marked `grouped`).
function gamePlaytime(a) {
  if (!a) return;
  const own = recompPlaytime(a.id);
  const group = a.title && index().titles.get(a.title);
  if (!group || gamesOf(a.id, a).length) return own;

  let total = { played_secs: 0, last_played: 0 };
  for (const version of group.every) {
    if (gamesOf(version.id, version).length) continue;
    const play = recompPlaytime(version.id);
    if (!play) continue;
    total.played_secs += play.played_secs || 0;
    total.last_played = Math.max(total.last_played, play.last_played || 0);
  }
  total = withAccount(total, S.cloudPlay?.titles?.[a.title]);
  return Object.assign(total, { grouped: true });
}

function playtimeRows(a, total) {
  if (!total?.grouped) return [[t('Played'), playedFor(total)]];
  return [[t('Total game playtime'), playedFor(total)], [t('This recomp'), playedFor(recompPlaytime(a.id))]];
}

// What the core is asked with a game's id. Most things are the recomp's (its install, updates,
// folder, settings): those get the recomp's id. Playing it, its setup, shortcuts and achievements
// go by the game's own id, and so do its saves when it keeps its own. A setup run is kept under the
// id it started with, so stopping it has to send that same id.
const GAME_CMDS = new Set(['play', 'player_game_file', 'player_game_remove', 'saves_pull_pack', 'edition_pick', 'game_info', 'game_setup', 'game_settings_try', 'troubleshoot', 'setup_copy', 'setup_inputs_run', 'setup_cancel', 'desktop_shortcut', 'add_to_steam', 'ach_game', 'ach_set_disc', 'ach_set_folder', 'ach_reset_game', 'ach_log', 'ach_peek', 'ach_rule', 'ach_reset', 'ach_test_toast', 'ach_report', 'ach_game_web', 'ach_board']);
// The ones of them that are sent the game's id as `game`.
const NAMED_GAME = new Set(['ach_report', 'ach_game_web', 'ach_board']);
const SAVE_CMDS = new Set(['saves_check', 'saves_pick', 'saves_play_without_cloud', 'saves_info', 'saves_status', 'saves_peek', 'saves_upload_now', 'saves_backup', 'saves_restore', 'saves_cloud_delete', 'saves_cloud_delete_older', 'saves_open', 'saves_open_backups']);
// Customize's pictures: each game of a pack has its own, kept under its full id. Not among GAME_CMDS,
// as a recomp that is one game in several editions has one set, under the recomp's id.
const ART_CMDS = new Set(['art_open', 'art_source', 'art_save']);
// The id a game's own pictures are kept under: the game's. One in several editions has one set for
// all of them, under its first entry (own_pics in lib.rs reads it there): its page goes by the
// edition played, and changing the edition would leave its pictures behind.
function artId(id) {
  const s = subOf(id);
  return s && s.game.lead ? s.rid + GAME_SEP + s.game.lead : id;
}
function gameArgs(cmd, args) {
  const key = NAMED_GAME.has(cmd) ? 'game' : 'id';
  const id = args && args[key];
  if (typeof id !== 'string') return args;
  const s = subOf(id);
  if (!s) {
    // A recomp that is one game in several editions: its game's commands go to the edition played
    // (else its first), as a game of several does.
    const eds = editionsOf(id, typeof byId === 'function' ? byId(id) : null);
    if (!eds.length) return args;
    const ed = shownEdition(id, typeof byId === 'function' ? byId(id) : null) || eds[0];
    const own = GAME_CMDS.has(cmd) || (SAVE_CMDS.has(cmd) && Array.isArray(ed.saves) && ed.saves.length);
    return own ? Object.assign({}, args, { [key]: id + GAME_SEP + ed.id }) : args;
  }
  if (GAME_CMDS.has(cmd)) return args;
  if (ART_CMDS.has(cmd)) return Object.assign({}, args, { id: artId(id) });
  if (SAVE_CMDS.has(cmd) && Array.isArray(s.game.saves) && s.game.saves.length) return args;
  return Object.assign({}, args, { id: s.rid });
}

// The id the page knows a game by, from the one the core uses: gameArgs sends a recomp that is one
// game in several editions as the edition played, so the core's events and lists about it name that
// edition ("duo--ps"), an id no page, window or Library record goes by.
function idOnPage(id) {
  if (typeof id !== 'string' || (S.library || {})[id] || subOf(id)) return id;
  const at = id.lastIndexOf(GAME_SEP);
  if (at < 1) return id;
  const rid = id.slice(0, at), sub = id.slice(at + GAME_SEP.length);
  const eds = editionsOf(rid, typeof byId === 'function' ? byId(rid) : null);
  return eds.some((g) => g.id === sub) ? rid : id;
}

// The core's list of installed recomps' games.
async function loadGameSets() {
  try { S.gameSets = (await invoke('recomp_games')) || {}; } catch (e) { S.gameSets = S.gameSets || {}; }
  expandLib();
}

if (typeof window !== 'undefined') Object.assign(window, { gameList, settleEditions, setupFileOf, inputsBeforeInstall, allGamesOf, groupGames, editionsOf, shownEdition, shownEditionId, wearEdition, basedGame, onConsole, consoleChoices, consolesOf, shownConsoles, filterConsoles, oneConsole, manyConsoles, consoleWords, consoleHTML, gamesOf, subOf, parentId, childApp, addGameApps, expandLib, hasGames, libRecs, jumpRecs, packPick, libInstalls, artId, gameArgs, idOnPage, loadGameSets });
