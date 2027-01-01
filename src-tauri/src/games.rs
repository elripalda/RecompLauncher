//! Recomps that carry several games in one release (a whole series in one install). The recomp
//! lists them in `"games"` in its recomplauncher.json, or the catalog entry carries the same list
//! for developers who don't write one; the developer's file wins. Each game gets its own tile,
//! play time, achievements and shortcuts, while the install, updates and removal stay one.
//!
//! A game's full id is `<recomp id>--<game id>` (cogbox--gow2). One game, or none, is exactly the
//! recomp as before.
//!
//! Editions: entries that are the same game for different consoles (a Switch copy and a PS4 copy)
//! name the first of them in `edition_of`. They're one game, and the player plays one edition of it
//! at a time (`Installed::editions`). A release whose entries are all one game's editions is that
//! game, not a release of several.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// What joins a recomp's id and one of its games' ids.
pub const SEP: &str = "--";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Game {
    pub id: String,
    pub name: String,
    /// Added after `start.args` when this game is played. None: Play opens the recomp's own menu.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    /// Xbox 360: this game's title id, which names its unlock file (<title_id>.toml).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub title_id: String,
    /// The setup inputs this game needs. Inputs no game lists are shared by all.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inputs: Vec<String>,
    /// Where this game keeps its own saves (same shape as the top-level "saves"). None: shared.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub saves: Vec<String>,
    /// This game's console when it isn't the release's (a Switch copy and a PS4 copy in one release):
    /// "console" in the developer's file, "origin" in the catalog. Empty: the release's.
    #[serde(default, alias = "origin", skip_serializing_if = "String::is_empty")]
    pub console: String,
    /// The id of the entry this one is another edition of (the same game for another console): the
    /// first entry of the group, which has none itself. Only from the developer's file.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub edition_of: String,
    /// The game whose achievements and leaderboards this one shares, as `Profile::achievements_of`.
    /// Only from the developer's file.
    #[serde(default, deserialize_with = "crate::profile::text_lenient", skip_serializing_if = "String::is_empty")]
    pub achievements_of: String,
    /// What Play opens for this game, as `start.opens`. Only from the developer's file.
    #[serde(default, deserialize_with = "crate::profile::opens_lenient", skip_serializing_if = "Option::is_none")]
    pub opens: Option<crate::profile::Opens>,
    /// Art from the catalog (never the developer's file): falls back to the recomp's.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub icon: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub cover: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub hero: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub logo: String,
    /// The website's wide picture (920x430, the game's title in it): Steam's wide one.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub grid: String,
    /// The project's own pictures for this game (set on the developer's website page, only ever
    /// from the catalog): shown before the game's, see catalog::art_url.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub project_icon: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub project_cover: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub project_hero: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub project_logo: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub project_grid: String,
}

impl Game {
    /// Whether this game keeps saves of its own. One that doesn't saves where its release says, with
    /// the other games that don't. An edition goes by its own entry, never by another edition's.
    pub fn has_own_saves(&self) -> bool {
        !self.saves.is_empty()
    }

    /// This game's (game, project) picture of a kind: cover, hero, logo, icon or grid.
    pub fn art(&self, kind: &str) -> (&str, &str) {
        match kind {
            "cover" => (&self.cover, &self.project_cover),
            "hero" => (&self.hero, &self.project_hero),
            "logo" => (&self.logo, &self.project_logo),
            "icon" => (&self.icon, &self.project_icon),
            "grid" => (&self.grid, &self.project_grid),
            _ => ("", ""),
        }
    }
}

/// A game's picture as a full address: the catalog can give one on its own site as a path (/media/...).
fn full_url(pic: &str) -> String {
    if pic.starts_with('/') {
        format!("{}{}", crate::catalog::base(), pic)
    } else {
        pic.to_string()
    }
}

/// A recomp's catalog entry as one of its games shows: the game's own pictures over the recomp's.
/// Its project picture only when the game has no picture of that kind of its own, or the recomp's
/// one project cover would make every game of a series look the same. In a pack (`all`) a game with
/// no picture has none: the recomp's is the art of another of its games (as ui/games.js childArt).
pub fn with_game_art(entry: &Value, game: &Game, all: &[Game]) -> Value {
    let mut a = if entry.is_object() { entry.clone() } else { serde_json::json!({}) };
    for kind in ["cover", "hero", "logo", "icon", "grid"] {
        let (pic, project) = game.art(kind);
        let pk = format!("project_{kind}");
        if !project.is_empty() {
            a[&pk] = Value::from(full_url(project));
        } else if !pic.is_empty() {
            a[&pk] = Value::from("");
        }
        if !pic.is_empty() || is_pack(all) {
            a[kind] = Value::from(full_url(pic));
        }
    }
    a
}

/// A game's id: 1 to 16 of a-z and 0-9.
pub fn id_ok(id: &str) -> bool {
    (1..=16).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

pub fn full(recomp: &str, game: &str) -> String {
    format!("{recomp}{SEP}{game}")
}

/// A full id taken apart: (recomp id, game id). None when it isn't one.
pub fn split(full: &str) -> Option<(&str, &str)> {
    let (r, g) = full.rsplit_once(SEP)?;
    (!r.is_empty() && id_ok(g)).then_some((r, g))
}

/// What's wrong with a list, for the developer tools. Ok for a list the launcher uses as it is.
pub fn check(list: &Value) -> Result<(), String> {
    let Some(arr) = list.as_array() else { return Err("\"games\" has to be a list.".into()) };
    let mut seen = BTreeSet::new();
    for (n, v) in arr.iter().enumerate() {
        let g: Game = serde_json::from_value(v.clone()).map_err(|e| format!("Game {} doesn't fit the format: {e}.", n + 1))?;
        if !id_ok(&g.id) {
            return Err(format!("\"{}\" isn't a game id: use 1 to 16 of a-z and 0-9.", g.id));
        }
        if !seen.insert(g.id.clone()) {
            return Err(format!("\"{}\" is used by more than one game.", g.id));
        }
        if g.name.trim().is_empty() {
            return Err(format!("Game \"{}\" has no name.", g.id));
        }
    }
    Ok(())
}

/// What's wrong with the list's editions, one line each, for the developer tools: an `edition_of` the
/// launcher leaves out (the entry is then a game of its own; the rest of the list is used).
pub fn edition_problems(list: &[Game]) -> Vec<String> {
    let mut out = vec![];
    let mut keep = list.to_vec();
    settle_editions(&mut keep);
    for (g, k) in list.iter().zip(&keep) {
        if g.edition_of.is_empty() || !k.edition_of.is_empty() {
            continue;
        }
        let lead = list.iter().find(|x| x.id == g.edition_of);
        out.push(match lead {
            None => format!("Game \"{}\": its edition_of names \"{}\", which isn't in the list.", g.id, g.edition_of),
            Some(_) if g.edition_of == g.id => format!("Game \"{}\": edition_of names itself.", g.id),
            Some(l) if !l.edition_of.is_empty() => format!("Game \"{}\": edition_of names \"{}\", which is itself an edition of another. Name the first one, \"{}\".", g.id, l.id, l.edition_of),
            Some(l) if l.console.is_empty() || g.console.is_empty() => format!("Game \"{}\" and \"{}\": each edition needs its own console.", l.id, g.id),
            Some(l) => format!("Game \"{}\": another edition of \"{}\" is for the same console (\"{}\").", g.id, l.id, g.console),
        });
    }
    out
}

/// The list's editions as the launcher plays them: an `edition_of` that doesn't fit is left out, and
/// its entry is a game of its own. It has to name an entry of the list that is no edition itself;
/// that entry and each of its editions have a console of their own, a different one each.
pub fn settle_editions(list: &mut [Game]) {
    let ids: BTreeMap<String, (String, String)> = list.iter().map(|g| (g.id.clone(), (g.edition_of.clone(), g.console.clone()))).collect();
    let mut taken: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for g in list.iter_mut() {
        if g.edition_of.is_empty() {
            continue;
        }
        let fits = match ids.get(&g.edition_of) {
            Some((lead_of, lead_console)) => g.edition_of != g.id && lead_of.is_empty() && !lead_console.is_empty() && !g.console.is_empty() && *lead_console != g.console,
            None => false,
        };
        let fits = fits && taken.entry(g.edition_of.clone()).or_default().insert(g.console.clone());
        if !fits {
            g.edition_of.clear();
        }
    }
}

/// The first entry of a game's group: the game itself, or the one it's an edition of.
pub fn lead(g: &Game) -> &str {
    if g.edition_of.is_empty() { &g.id } else { &g.edition_of }
}

/// The games nobody has named a save place for: no saves of their own, in a release that has none to
/// share (`shared`, its own "saves").
pub fn without_saves<'a>(all: &'a [Game], shared: &[String]) -> Vec<&'a Game> {
    all.iter().filter(|g| !g.has_own_saves() && shared.is_empty()).collect()
}

/// The entries of one game's group, in the list's order: the lead, then its editions.
pub fn group<'a>(all: &'a [Game], lead_id: &str) -> Vec<&'a Game> {
    all.iter().filter(|g| lead(g) == lead_id).collect()
}

/// What Play opens for one game: its own line, or every edition's together.
pub fn opens(all: &[Game], lead_id: &str) -> Option<crate::profile::Opens> {
    let lines: Vec<_> = group(all, lead_id).iter().map(|g| g.opens).collect();
    crate::profile::Opens::of_all(&lines)
}

/// A list that is one game in several editions (every entry in one group): that game's lead. None
/// for a pack, and for a list of one game or none.
pub fn one_game(all: &[Game]) -> Option<&str> {
    let first = lead(all.first()?);
    (all.len() > 1 && all.iter().all(|g| lead(g) == first)).then_some(first)
}

/// Whether a list is a pack: different games, not one game's editions.
pub fn is_pack(all: &[Game]) -> bool {
    all.len() > 1 && one_game(all).is_none()
}

/// Whether a game is one of several editions (its group has more than one entry).
pub fn is_edition(all: &[Game], id: &str) -> bool {
    all.iter().find(|g| g.id == id).is_some_and(|g| group(all, lead(g)).len() > 1)
}

/// The edition of a game the player plays: the one picked, else the first one set up by itself
/// (its own mark: a release's whole setup says nothing about which edition), else none yet.
pub fn shown_edition(all: &[Game], lead_id: &str, picked: Option<&str>, played: &BTreeMap<String, Played>) -> Option<String> {
    let editions = group(all, lead_id);
    if editions.len() < 2 {
        return None;
    }
    if let Some(p) = picked.filter(|p| editions.iter().any(|g| g.id == *p)) {
        return Some(p.to_string());
    }
    editions.iter().find(|g| played.get(&g.id).is_some_and(|x| !x.set_up.is_empty())).map(|g| g.id.clone())
}

/// The games in a list, as the launcher uses them: one that doesn't fit (a bad or repeated id, no
/// name) is left out rather than failing the rest. Fewer than two: none (the recomp as before).
pub fn parse(list: &Value) -> Vec<Game> {
    let mut seen = BTreeSet::new();
    let out: Vec<Game> = list
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| serde_json::from_value::<Game>(v.clone()).ok())
        .filter(|g| id_ok(&g.id) && !g.name.trim().is_empty() && seen.insert(g.id.clone()))
        .collect();
    if out.len() < 2 {
        vec![]
    } else {
        out
    }
}

/// A recomp's games: its developer's list wins over the catalog's. Art always comes from the
/// catalog (matched by id), since that's where it lives.
pub fn of(own: Option<&Value>, entry: &Value) -> Vec<Game> {
    let mut cat = entry.get("games").map(parse).unwrap_or_default();
    let mut mine = own.map(parse).unwrap_or_default();
    if mine.is_empty() {
        // Editions and shared achievements come only from the developer's file.
        for g in &mut cat {
            g.edition_of.clear();
            g.achievements_of.clear();
        }
        return cat;
    }
    // (Before the catalog's consoles come in: an edition's console is the developer's.)
    settle_editions(&mut mine);
    let art: BTreeMap<&str, &Game> = cat.iter().map(|g| (g.id.as_str(), g)).collect();
    mine.into_iter()
        .map(|mut g| {
            if let Some(c) = art.get(g.id.as_str()) {
                for (mine, theirs) in [(&mut g.icon, &c.icon), (&mut g.cover, &c.cover), (&mut g.hero, &c.hero), (&mut g.logo, &c.logo), (&mut g.grid, &c.grid)] {
                    if mine.is_empty() {
                        *mine = theirs.clone();
                    }
                }
            }
            // The catalog's console when the developer's file names none (set on the website).
            if g.console.is_empty() {
                g.console = art.get(g.id.as_str()).map(|c| c.console.clone()).unwrap_or_default();
            }
            // Project pictures are set on the website only: the catalog's, never the developer's file.
            let theirs = art.get(g.id.as_str());
            g.project_icon = theirs.map(|c| c.project_icon.clone()).unwrap_or_default();
            g.project_cover = theirs.map(|c| c.project_cover.clone()).unwrap_or_default();
            g.project_hero = theirs.map(|c| c.project_hero.clone()).unwrap_or_default();
            g.project_logo = theirs.map(|c| c.project_logo.clone()).unwrap_or_default();
            g.project_grid = theirs.map(|c| c.project_grid.clone()).unwrap_or_default();
            g
        })
        .collect()
}

/// The inputs one game asks for: its own, and the ones no game lists (shared by all).
pub fn inputs_for(game: &Game, all: &[Game], inputs: &[crate::inputs::Input]) -> Vec<crate::inputs::Input> {
    let listed: BTreeSet<&str> = all.iter().flat_map(|g| g.inputs.iter().map(String::as_str)).collect();
    inputs.iter().filter(|i| game.inputs.contains(&i.id) || !listed.contains(i.id.as_str())).cloned().collect()
}

/// A profile for playing one game: only its inputs, and its saves in place of the shared ones
/// when it has its own.
pub fn scope(p: &mut crate::profile::Profile, game: &Game, all: &[Game]) {
    let mut kept: BTreeSet<String> = inputs_for(game, all, &p.inputs).into_iter().map(|i| i.id).collect();
    // What this game's formats require comes too, even when another game lists it: a key one
    // copy needs is asked for with it, never left named and missing.
    loop {
        let more: Vec<String> = p.inputs.iter().filter(|i| kept.contains(&i.id)).flat_map(|i| &i.formats).flat_map(|f| &f.requires).filter(|id| !kept.contains(*id)).cloned().collect();
        if more.is_empty() {
            break;
        }
        kept.extend(more);
    }
    // The other games' inputs are still declared, only not asked for here: their {input:...}
    // arguments are left out of this game's command line instead of failing it as unknown.
    let dropped: Vec<String> = p.inputs.iter().filter(|i| !kept.contains(&i.id)).map(|i| i.id.clone()).collect();
    crate::inputs::leave_out(p, &dropped);
    if game.has_own_saves() {
        p.saves = game.saves.clone();
    }
}

/// What a game adds to the command line: its own options after the recomp's (its `start.args`
/// and settings). The player's own launch options still come last. Filled in as `start.args` are:
/// its paths ({install}, {data} and the rest, {game} from the player's `copy`), and its
/// {input:...} placeholders from the player's files; one with no file is left out.
pub fn add_args(args: &mut Vec<String>, game: &Game, g: &crate::library::Installed, copy: Option<&std::path::Path>, paths: &BTreeMap<String, std::path::PathBuf>, wine: bool) {
    let _w = crate::profile::WineFill::new(wine);
    let user = crate::saves::prefix_user(g);
    let filled: Vec<String> = game.args.iter().map(|a| crate::profile::fill(a, &g.path, copy, user.as_deref())).collect();
    args.extend(crate::inputs::arguments(&filled, paths, wine));
}

/// How many sessions are kept, the newest ones, so the Library's file doesn't grow with every start.
const SESSIONS_KEPT: usize = 500;

/// Adds one session to a play time: a recomp's own (`Installed`) or one of its games' (`Played`).
/// Under 10 seconds the time counts, but it isn't kept as a session.
pub fn add_session(played_secs: &mut u64, last_played: &mut u64, sessions: &mut Vec<[u64; 2]>, started: u64, secs: u64, now: u64) {
    *played_secs += secs;
    *last_played = now;
    if secs >= 10 {
        sessions.push([started, secs]);
        keep_newest(sessions);
    }
}

fn keep_newest(sessions: &mut Vec<[u64; 2]>) {
    let too_many = sessions.len().saturating_sub(SESSIONS_KEPT);
    sessions.drain(..too_many);
}

/// Play time and the last session of one game in a recomp, kept on its install.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Played {
    #[serde(default)]
    pub played_secs: u64,
    #[serde(default)]
    pub last_played: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sessions: Vec<[u64; 2]>,
    /// The release this game's own Easy Setup last worked on, as `Installed::set_up` is.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub set_up: String,
    /// This game's own build was cut short, as `Installed::build_cut` is.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub build_cut: bool,
}

impl Played {
    pub fn add(&mut self, started: u64, secs: u64, now: u64) {
        add_session(&mut self.played_secs, &mut self.last_played, &mut self.sessions, started, secs, now);
    }

    /// Time played kept from elsewhere (an uninstalled copy, an old id) added to this: both
    /// count, so neither side is lost. Setup state stays this one's.
    pub fn absorb(&mut self, other: Played) {
        self.played_secs += other.played_secs;
        self.last_played = self.last_played.max(other.last_played);
        self.sessions.extend(other.sessions);
        self.sessions.sort_unstable();
        self.sessions.dedup();
        keep_newest(&mut self.sessions);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    fn two() -> Value {
        json!([
            { "id": "gow2", "name": "Gears of War 2", "args": ["--game=gow2"], "title_id": "4D53082D", "inputs": ["disc2"] },
            { "id": "gow3", "name": "Gears of War 3", "args": ["--game=gow3"], "title_id": "4D530906", "inputs": ["disc3"] }
        ])
    }

    /// The window reads a list the same way (ui/games.js gameList, tests/games.test.cjs).
    #[test]
    fn a_games_list_is_read_as_the_window_reads_it() {
        let cases: Value = serde_json::from_str(include_str!("games_list_cases.json")).unwrap();
        for c in cases.as_array().unwrap() {
            let kept: Vec<String> = parse(&c["list"]).into_iter().map(|g| g.id).collect();
            assert_eq!(json!(kept), c["kept"], "{}", c["about"]);
        }
    }

    #[test]
    fn ids_are_short_lowercase_and_unique() {
        assert!(id_ok("gow2") && id_ok("a") && id_ok("abcdefghij012345"));
        assert!(!id_ok("") && !id_ok("GOW2") && !id_ok("gow-2") && !id_ok("abcdefghij0123456") && !id_ok("gow 2"));
        assert!(check(&two()).is_ok());
        let dup = json!([{ "id": "a", "name": "A" }, { "id": "a", "name": "B" }]);
        assert!(check(&dup).unwrap_err().contains("more than one"));
        assert!(check(&json!([{ "id": "Bad", "name": "A" }])).is_err());
        assert!(check(&json!([{ "id": "a" }])).is_err());
        assert!(check(&json!({})).is_err());
        // The launcher itself leaves the bad and repeated ones out.
        let list = parse(&json!([{ "id": "a", "name": "A" }, { "id": "a", "name": "Again" }, { "id": "B!", "name": "Bad" }, { "id": "c", "name": "C" }]));
        assert_eq!(list.iter().map(|g| g.id.as_str()).collect::<Vec<_>>(), ["a", "c"]);
    }

    #[test]
    fn one_game_or_none_is_the_recomp_as_before() {
        assert!(parse(&json!([])).is_empty());
        assert!(parse(&json!([{ "id": "a", "name": "A" }])).is_empty());
        assert!(parse(&Value::Null).is_empty());
        assert!(of(None, &json!({})).is_empty());
        assert_eq!(parse(&two()).len(), 2);
    }

    #[test]
    fn full_ids_go_both_ways() {
        assert_eq!(full("cogbox", "gow2"), "cogbox--gow2");
        assert_eq!(split("cogbox--gow2"), Some(("cogbox", "gow2")));
        assert_eq!(split("my--recomp--gow2"), Some(("my--recomp", "gow2")));
        assert_eq!(split("cogbox"), None);
        assert_eq!(split("--gow2"), None);
        assert_eq!(split("cogbox--GOW2"), None);
    }

    #[test]
    fn the_developers_list_wins_and_keeps_the_catalogs_art() {
        let entry = json!({ "games": [
            { "id": "gow2", "name": "Catalog 2", "cover": "/c2.jpg" },
            { "id": "gow3", "name": "Catalog 3" },
            { "id": "gowj", "name": "Judgment" }
        ]});
        let catalog_only = of(None, &entry);
        assert_eq!(catalog_only.len(), 3);
        let mine = of(Some(&two()), &entry);
        assert_eq!(mine.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["Gears of War 2", "Gears of War 3"]);
        assert_eq!(mine[0].cover, "/c2.jpg");
        assert_eq!(mine[0].args, ["--game=gow2"]);
        // A developer list that doesn't hold up: the catalog's is used.
        assert_eq!(of(Some(&json!([{ "id": "x", "name": "Only one" }])), &entry).len(), 3);
    }

    #[test]
    fn a_games_console_comes_from_the_developers_file_else_the_catalog() {
        // NSD3Recomp: a Switch copy and a PS4 copy in one release.
        let entry = json!({ "games": [
            { "id": "switch", "name": "Switch", "origin": "switch" },
            { "id": "ps4", "name": "PS4", "origin": "ps3" }
        ]});
        assert_eq!(of(None, &entry)[0].console, "switch");
        let mine = json!([
            { "id": "switch", "name": "Switch copy" },
            { "id": "ps4", "name": "PS4 copy", "console": "ps4" }
        ]);
        let list = of(Some(&mine), &entry);
        assert_eq!(list[0].console, "switch");
        assert_eq!(list[1].console, "ps4");
        assert_eq!(check(&mine), Ok(()));
    }

    #[test]
    fn project_art_comes_from_the_catalog_never_the_developers_file() {
        let entry = json!({ "games": [
            { "id": "gow2", "name": "Catalog 2", "project_cover": "/p2.jpg" },
            { "id": "gow3", "name": "Catalog 3" }
        ]});
        let mine = json!([
            { "id": "gow2", "name": "Gears of War 2", "project_cover": "/mine2.jpg" },
            { "id": "gow3", "name": "Gears of War 3", "project_cover": "/mine3.jpg" }
        ]);
        let list = of(Some(&mine), &entry);
        assert_eq!(list[0].project_cover, "/p2.jpg");
        assert_eq!(list[1].project_cover, "");
    }

    #[test]
    fn a_games_own_picture_wins_over_the_recomps_project_one() {
        let recomp = json!({ "cover": "/series.jpg", "project_cover": "/series-p.jpg", "project_hero": "/series-ph.jpg" });
        let game = Game { id: "gow2".into(), name: "Gears of War 2".into(), cover: "https://cdn.example/g2.jpg".into(), ..Default::default() };
        let a = with_game_art(&recomp, &game, &[]);
        assert_eq!(a["cover"], "https://cdn.example/g2.jpg");
        assert_eq!(a["project_cover"], "", "the recomp's project cover would make every game look the same");
        assert_eq!(a["project_hero"], "/series-ph.jpg", "no hero of its own: the recomp's look");
    }

    #[test]
    fn a_packs_game_without_a_cover_doesnt_take_the_packs() {
        let recomp = json!({ "cover": "/first-game.jpg", "logo": "/first-game.png" });
        let all: Vec<Game> = serde_json::from_value(json!([{ "id": "one", "name": "One" }, { "id": "two", "name": "Two" }])).unwrap();
        let a = with_game_art(&recomp, &all[1], &all);
        assert_eq!((&a["cover"], &a["logo"]), (&json!(""), &json!("")));
    }

    #[test]
    fn an_edition_without_a_cover_keeps_the_recomps() {
        let recomp = json!({ "cover": "/game.jpg" });
        let all: Vec<Game> = serde_json::from_value(json!([{ "id": "sw", "name": "Game", "console": "switch" }, { "id": "ps", "name": "Game", "console": "ps4", "edition_of": "sw" }])).unwrap();
        assert_eq!(with_game_art(&recomp, &all[1], &all)["cover"], "/game.jpg");
    }

    #[test]
    fn a_games_pictures_on_the_catalogs_site_become_full_addresses() {
        let game = Game { id: "gow2".into(), name: "Gears of War 2".into(), cover: "/media/x.png".into(), project_hero: "/media/p.png".into(), ..Default::default() };
        let a = with_game_art(&json!({}), &game, &[]);
        assert_eq!(a["cover"], format!("{}/media/x.png", crate::catalog::base()));
        assert_eq!(a["project_hero"], format!("{}/media/p.png", crate::catalog::base()));
    }

    #[test]
    fn a_games_own_grid_picture_wins_over_the_recomps() {
        let recomp = json!({ "grid": "/series-grid.jpg", "project_grid": "/series-pgrid.jpg" });
        let game = Game { id: "gow2".into(), name: "Gears of War 2".into(), grid: "https://cdn.example/g2-grid.jpg".into(), ..Default::default() };
        let a = with_game_art(&recomp, &game, &[]);
        assert_eq!(a["grid"], "https://cdn.example/g2-grid.jpg");
        assert_eq!(a["project_grid"], "", "the recomp's project grid would make every game look the same");
    }

    #[test]
    fn the_developers_list_keeps_the_catalogs_grid_pictures() {
        let entry = json!({ "games": [
            { "id": "gow2", "name": "Catalog 2", "grid": "/g2.jpg", "project_grid": "/g2p.jpg" },
            { "id": "gow3", "name": "Catalog 3" }
        ]});
        let mine = of(Some(&two()), &entry);
        assert_eq!(mine[0].grid, "/g2.jpg");
        assert_eq!(mine[0].project_grid, "/g2p.jpg");
    }

    #[test]
    fn a_games_own_project_picture_comes_first() {
        let recomp = json!({ "cover": "/series.jpg", "project_cover": "/series-p.jpg" });
        let game = Game { id: "gow2".into(), name: "Gears of War 2".into(), cover: "https://cdn.example/g2.jpg".into(), project_cover: "https://cdn.example/g2-p.jpg".into(), ..Default::default() };
        let a = with_game_art(&recomp, &game, &[]);
        assert_eq!(a["project_cover"], "https://cdn.example/g2-p.jpg");
        assert_eq!(a["cover"], "https://cdn.example/g2.jpg");
    }

    #[test]
    fn a_game_keeps_what_its_formats_require_even_when_another_game_lists_it() {
        let mut p: crate::profile::Profile = serde_json::from_value(json!({ "inputs": [
            { "id": "a", "label": "Game A", "role": "game", "formats": [{ "type": "file", "extensions": ["nsp"], "requires": ["keys"] }] },
            { "id": "b", "label": "Game B", "role": "game", "formats": [{ "type": "file", "extensions": ["xci"] }] },
            { "id": "keys", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] }
        ], "start": { "program": ["game"], "args": ["{input:a}", "{input:b}", "{input:keys}"] } })).unwrap();
        let all: Vec<Game> = serde_json::from_value(json!([{ "id": "ga", "name": "A", "inputs": ["a"] }, { "id": "gb", "name": "B", "inputs": ["b", "keys"] }])).unwrap();
        let mut b = p.clone();
        scope(&mut p, &all[0], &all);
        assert_eq!(p.inputs.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["a", "keys"]);
        assert_eq!(p.skipped_inputs, ["b"]);
        assert_eq!(crate::inputs::validate(&p), Ok(()));
        scope(&mut b, &all[1], &all);
        assert_eq!(b.inputs.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["b", "keys"]);
        assert_eq!(crate::inputs::validate(&b), Ok(()));
    }

    #[test]
    fn a_game_has_its_own_saves_only_when_its_list_names_one() {
        let all = parse(&json!([
            { "id": "named", "name": "Named", "saves": ["{data}/named"] },
            { "id": "empty", "name": "Empty", "saves": [] },
            { "id": "missing", "name": "Missing" }
        ]));
        let own: Vec<bool> = all.iter().map(Game::has_own_saves).collect();
        assert_eq!(own, [true, false, false]);
    }

    #[test]
    fn an_edition_has_its_own_saves_only_when_its_own_entry_names_them() {
        let list = json!([
            { "id": "switch", "name": "Game", "console": "switch", "saves": ["{data}/switch"] },
            { "id": "ps4", "name": "Game", "console": "ps4", "edition_of": "switch" }
        ]);
        let all = of(Some(&list), &Value::Null);
        assert_eq!(all[1].edition_of, "switch");
        assert!(all[0].has_own_saves() && !all[1].has_own_saves());
    }

    #[test]
    fn a_game_without_its_own_saves_plays_with_the_releases() {
        let all = parse(&two());
        let mut p = crate::profile::Profile { saves: vec!["{data}/shared".into()], ..Default::default() };
        scope(&mut p, &all[0], &all);
        assert_eq!(p.saves, ["{data}/shared"]);
    }

    #[test]
    fn each_game_asks_for_its_own_inputs_and_the_shared_ones() {
        let input = |id: &str| serde_json::from_value::<crate::inputs::Input>(json!({ "id": id, "label": id })).unwrap();
        let all = parse(&two());
        let inputs = vec![input("disc2"), input("disc3"), input("dlc")];
        let ids = |l: Vec<crate::inputs::Input>| l.into_iter().map(|i| i.id).collect::<Vec<_>>();
        assert_eq!(ids(inputs_for(&all[0], &all, &inputs)), ["disc2", "dlc"]);
        assert_eq!(ids(inputs_for(&all[1], &all, &inputs)), ["disc3", "dlc"]);
        let mut p = crate::profile::Profile { inputs: inputs.clone(), saves: vec!["{install}/save".into()], ..Default::default() };
        let mut own_saves = all[1].clone();
        own_saves.saves = vec!["{install}/gow3/save".into()];
        scope(&mut p, &own_saves, &all);
        assert_eq!(ids(p.inputs.clone()), ["disc3", "dlc"]);
        assert_eq!(p.saves, ["{install}/gow3/save"]);
    }

    // Gen1Recomp's shape: every game's ROM argument in the recomp's start.args.
    fn rom_per_game() -> crate::profile::Profile {
        serde_json::from_value(json!({
            "format": 1,
            "inputs": [
                { "id": "rom-red", "label": "Red", "optional": true, "formats": [{ "type": "file", "extensions": ["gb"] }] },
                { "id": "rom-blue", "label": "Blue", "optional": true, "formats": [{ "type": "file", "extensions": ["gb"] }] }
            ],
            "games": [
                { "id": "red", "name": "Red", "args": ["--game=red"], "inputs": ["rom-red"] },
                { "id": "blue", "name": "Blue", "args": ["--game=blue"], "inputs": ["rom-blue"] }
            ],
            "start": { "program": ["g.exe"], "args": ["--rom={input:rom-red}", "--rom={input:rom-blue}"] }
        }))
        .unwrap()
    }

    #[test]
    fn another_games_input_in_start_args_is_not_unknown() {
        let mut p = rom_per_game();
        let all = of(p.games.as_ref(), &Value::Null);
        scope(&mut p, &all[1], &all);
        assert_eq!(crate::inputs::validate(&p), Ok(()));
    }

    #[test]
    fn only_the_played_games_input_reaches_its_command_line() {
        let mut p = rom_per_game();
        p.input_paths.insert("rom-red".into(), "/r.gb".into());
        p.input_paths.insert("rom-blue".into(), "/b.gb".into());
        let all = of(p.games.as_ref(), &Value::Null);
        scope(&mut p, &all[1], &all);
        let args = crate::inputs::arguments(&p.start.as_ref().unwrap().args, &p.input_paths, false);
        assert_eq!(args, ["--rom=/b.gb"]);
    }

    #[test]
    fn a_misspelled_input_in_a_games_args_fails() {
        let mut p = rom_per_game();
        p.games = Some(json!([
            { "id": "red", "name": "Red", "args": ["--rom={input:rom-red}"], "inputs": ["rom-red"] },
            { "id": "blue", "name": "Blue", "args": ["--rom={input:rom-bleu}"], "inputs": ["rom-blue"] }
        ]));
        assert!(crate::inputs::validate(&p).is_err());
    }

    #[test]
    fn a_misspelled_input_still_fails_after_scoping() {
        let mut p = rom_per_game();
        p.start.as_mut().unwrap().args.push("--x={input:rom-gren}".into());
        let all = of(p.games.as_ref(), &Value::Null);
        scope(&mut p, &all[1], &all);
        assert!(crate::inputs::validate(&p).is_err());
    }

    #[test]
    fn a_games_options_come_after_the_recomps_start_args() {
        let p: crate::profile::Profile = serde_json::from_value(json!({
            "format": 1,
            "start": { "program": ["cogbox.exe"], "args": ["--fullscreen"] },
            "games": two()
        })).unwrap();
        let all = of(p.games.as_ref(), &Value::Null);
        let mut args = p.start.as_ref().unwrap().args.clone();
        add_args(&mut args, &all[1], &at("/games/cogbox"), None, &BTreeMap::new(), false);
        assert_eq!(args, ["--fullscreen", "--game=gow3"]);
        // No options of its own: Play opens the recomp's menu, as it starts.
        let mut plain = p.start.as_ref().unwrap().args.clone();
        add_args(&mut plain, &Game { id: "gowj".into(), name: "Judgment".into(), ..Default::default() }, &at("/games/cogbox"), None, &BTreeMap::new(), false);
        assert_eq!(plain, ["--fullscreen"]);
    }

    fn at(folder: &str) -> crate::library::Installed {
        crate::library::Installed { path: folder.into(), ..Default::default() }
    }

    fn with_rom_arg() -> Game {
        Game { id: "blue".into(), name: "Blue".into(), args: vec!["--game=blue".into(), "--rom={input:rom-blue}".into()], ..Default::default() }
    }

    #[test]
    fn a_games_own_args_get_its_files() {
        let paths = BTreeMap::from([("rom-blue".to_string(), std::path::PathBuf::from("/roms/blue.gb"))]);
        let mut args = vec![];
        add_args(&mut args, &with_rom_arg(), &at("/games/blue"), None, &paths, false);
        assert_eq!(args, ["--game=blue", "--rom=/roms/blue.gb"]);
    }

    #[test]
    fn a_games_arg_without_its_file_is_left_out() {
        let mut args = vec![];
        add_args(&mut args, &with_rom_arg(), &at("/games/blue"), None, &BTreeMap::new(), false);
        assert_eq!(args, ["--game=blue"]);
    }

    #[test]
    fn a_games_file_is_given_as_a_windows_path_under_proton() {
        let paths = BTreeMap::from([("rom-blue".to_string(), std::path::PathBuf::from("/roms/blue.gb"))]);
        let mut args = vec![];
        add_args(&mut args, &with_rom_arg(), &at("/games/blue"), None, &paths, true);
        assert_eq!(args[1], "--rom=Z:\\roms\\blue.gb");
    }

    #[test]
    fn a_games_own_args_get_the_path_names_filled_in() {
        let install = Path::new("/games/blue");
        let game = Game { id: "blue".into(), name: "Blue".into(), args: vec!["--data={data}/build".into(), "--root={install}".into()], ..Default::default() };
        let mut args = vec![];
        add_args(&mut args, &game, &at("/games/blue"), None, &BTreeMap::new(), false);
        // `/build` stays as written: only {data} itself is this system's path.
        let data = crate::profile::data_dir(install);
        assert_eq!(args, [format!("--data={}/build", data.display()), format!("--root={}", install.display())]);
    }

    #[test]
    fn a_games_own_args_get_the_players_copy() {
        let install = Path::new("/games/blue");
        let copy = Path::new("/roms/blue.gb");
        let game = Game { id: "blue".into(), name: "Blue".into(), args: vec!["{game}".into(), "--rom={game}".into()], ..Default::default() };
        let mut args = vec![];
        add_args(&mut args, &game, &at("/games/blue"), Some(copy), &BTreeMap::new(), false);
        assert_eq!(args, [copy.display().to_string(), format!("--rom={}", copy.display())]);
    }

    #[test]
    fn a_games_copy_and_files_are_windows_paths_under_proton_as_in_start_args() {
        let install = Path::new("/games/blue");
        let copy = Path::new("/roms/blue.gb");
        let paths = BTreeMap::from([("save".to_string(), std::path::PathBuf::from("/saves/blue.sav"))]);
        let written = ["{game}", "--save={input:save}", "--data={data}", "--root={install}"];
        let game = Game { id: "blue".into(), name: "Blue".into(), args: written.iter().map(|a| a.to_string()).collect(), ..Default::default() };
        let mut args = vec![];
        add_args(&mut args, &game, &at("/games/blue"), Some(copy), &paths, true);
        // {game} and {input:...} become Z:\ paths; {data} and {install} stay as they are.
        let data = crate::profile::data_dir(install);
        assert_eq!(args, [r"Z:\roms\blue.gb".to_string(), r"--save=Z:\saves\blue.sav".to_string(), format!("--data={}", data.display()), format!("--root={}", install.display())]);
        // The same args written as start.args come out the same: filled under WineFill, then their files.
        let start: Vec<String> = {
            let _w = crate::profile::WineFill::new(true);
            written.iter().map(|a| crate::profile::fill(a, install, Some(copy), None)).collect()
        };
        assert_eq!(args, crate::inputs::arguments(&start, &paths, true));
        // Filling is back to native paths once the game's args are done.
        assert_eq!(crate::profile::fill("{game}", install, Some(copy), None), copy.display().to_string());
    }

    #[test]
    fn older_launchers_ignore_the_list() {
        // An unknown key at the top of the file never fails the profile (what an older launcher
        // does with "games"), and the list sits beside everything else.
        let p: crate::profile::Profile = serde_json::from_value(json!({ "format": 1, "games": two(), "something_new": { "x": 1 } })).unwrap();
        assert_eq!(p.format, 1);
        assert_eq!(of(p.games.as_ref(), &Value::Null).len(), 2);
    }

    #[test]
    fn play_time_is_kept_per_game() {
        let mut p = Played::default();
        p.add(100, 5, 105);
        p.add(200, 60, 260);
        assert_eq!(p.played_secs, 65);
        assert_eq!(p.last_played, 260);
        assert_eq!(p.sessions, vec![[200, 60]]);
    }

    #[test]
    fn a_session_is_kept_from_ten_seconds_on() {
        let mut p = Played::default();
        p.add(100, 9, 109);
        assert!(p.sessions.is_empty());
        p.add(200, 10, 210);
        assert_eq!(p.sessions, vec![[200, 10]]);
    }

    /// `n` sessions of a minute each, one every hundred seconds.
    fn played_times(n: u64) -> Played {
        let mut p = Played::default();
        for i in 1..=n {
            p.add(i * 100, 60, i * 100 + 60);
        }
        p
    }

    #[test]
    fn one_session_too_many_drops_the_oldest() {
        let full = played_times(500);
        assert_eq!((full.sessions.len(), full.sessions[0]), (500, [100, 60]));
        let p = played_times(501);
        assert_eq!((p.sessions.len(), p.sessions[0], p.sessions[499]), (500, [200, 60], [50100, 60]));
        assert_eq!(p.played_secs, 501 * 60, "the dropped session's time still counts");
    }

    #[test]
    fn time_kept_from_an_uninstall_keeps_to_the_same_limit() {
        let mut p = played_times(500);
        p.absorb(Played { sessions: vec![[50, 20]], ..Default::default() });
        assert_eq!((p.sessions.len(), p.sessions[0]), (500, [100, 60]));
    }

    /// A Switch copy and a PS4 copy of one game, as its developer lists them.
    fn two_editions() -> Value {
        json!([
            { "id": "switch", "name": "Diablo III: Eternal Collection", "console": "switch", "inputs": ["switch"] },
            { "id": "ps4", "name": "Diablo III: Reaper of Souls", "console": "ps4", "inputs": ["ps4"], "edition_of": "switch" }
        ])
    }

    #[test]
    fn editions_of_one_game_are_one_group_and_a_game_on_its_own_is_its_own() {
        let mut list = two_editions();
        list.as_array_mut().unwrap().push(json!({ "id": "other", "name": "Another game" }));
        let all = of(Some(&list), &Value::Null);
        assert_eq!(group(&all, "switch").iter().map(|g| g.id.as_str()).collect::<Vec<_>>(), ["switch", "ps4"]);
        assert!(is_edition(&all, "switch") && is_edition(&all, "ps4") && !is_edition(&all, "other"));
        assert_eq!((lead(&all[1]), lead(&all[2])), ("switch", "other"));
    }

    #[test]
    fn an_edition_of_that_does_not_fit_is_left_out_and_the_rest_of_the_list_stays() {
        let game = |id: &str, console: &str, of: &str| Game { id: id.into(), name: id.into(), console: console.into(), edition_of: of.into(), ..Default::default() };
        let mut list = vec![
            game("a", "switch", ""),
            game("b", "ps4", "a"),
            // The same console as another edition of "a".
            game("c", "ps4", "a"),
            // No console of its own.
            game("d", "", "a"),
            // Names an edition, not the first entry.
            game("e", "xbox", "b"),
            // Names nothing in the list, and itself.
            game("f", "pc", "zz"),
            game("g", "pc", "g"),
            // Its first entry has no console.
            game("h", "", ""),
            game("i", "ps4", "h"),
        ];
        let problems = edition_problems(&list);
        settle_editions(&mut list);
        let kept: Vec<(&str, &str)> = list.iter().map(|g| (g.id.as_str(), g.edition_of.as_str())).collect();
        assert_eq!(kept, [("a", ""), ("b", "a"), ("c", ""), ("d", ""), ("e", ""), ("f", ""), ("g", ""), ("h", ""), ("i", "")]);
        assert_eq!(problems.len(), 6);
        assert!(edition_problems(&list).is_empty());
        let no_console = of(Some(&json!([{ "id": "a", "name": "A" }, { "id": "b", "name": "B", "edition_of": "a" }])), &Value::Null);
        assert!(edition_problems(&serde_json::from_value::<Vec<Game>>(json!([{ "id": "a", "name": "A" }, { "id": "b", "name": "B", "edition_of": "a" }])).unwrap())[0].contains("its own console"));
        assert_eq!(no_console.len(), 2);
        assert!(!is_edition(&no_console, "b"));
    }

    #[test]
    fn editions_come_only_from_the_developers_file() {
        // The catalog's list (used when the developer's file has none) never groups games.
        let entry = json!({ "games": two_editions() });
        assert!(of(None, &entry).iter().all(|g| g.edition_of.is_empty()));
        // An edition's console is the developer's: the catalog's doesn't make a group fit.
        let mine = json!([{ "id": "switch", "name": "S" }, { "id": "ps4", "name": "P", "console": "ps4", "edition_of": "switch" }]);
        let cat = json!({ "games": [{ "id": "switch", "name": "S", "origin": "switch" }, { "id": "ps4", "name": "P" }] });
        let all = of(Some(&mine), &cat);
        assert_eq!(all[0].console, "switch");
        assert!(!is_edition(&all, "ps4"));
    }

    #[test]
    fn the_edition_played_is_the_one_picked_else_the_first_set_up_on_its_own() {
        let all = of(Some(&two_editions()), &Value::Null);
        let mut played = BTreeMap::new();
        assert_eq!(shown_edition(&all, "switch", None, &played), None);
        played.insert("ps4".to_string(), Played { set_up: "v1".into(), ..Default::default() });
        assert_eq!(shown_edition(&all, "switch", None, &played).as_deref(), Some("ps4"));
        // Set up both (before editions): the first in the list's order.
        played.insert("switch".to_string(), Played { set_up: "v1".into(), ..Default::default() });
        assert_eq!(shown_edition(&all, "switch", None, &played).as_deref(), Some("switch"));
        // The pick wins; a pick that isn't an edition of it doesn't count.
        assert_eq!(shown_edition(&all, "switch", Some("ps4"), &played).as_deref(), Some("ps4"));
        assert_eq!(shown_edition(&all, "switch", Some("gone"), &played).as_deref(), Some("switch"));
        // A game in one edition has none to pick.
        let single = of(Some(&json!([{ "id": "a", "name": "A" }, { "id": "b", "name": "B" }])), &Value::Null);
        assert_eq!(shown_edition(&single, "a", Some("a"), &played), None);
    }

    /// The four shapes a list takes: one game, a pack, one game in editions, a pack with a game in
    /// editions. Only the third is one game.
    #[test]
    fn a_wrong_achievements_of_keeps_the_game() {
        let list = parse(&json!([{ "id": "one", "name": "One", "achievements_of": 7 }, { "id": "two", "name": "Two", "achievements_of": "two-recomp" }]));
        let said: Vec<&str> = list.iter().map(|g| g.achievements_of.as_str()).collect();
        assert_eq!(said, ["", "two-recomp"]);
    }

    #[test]
    fn whose_achievements_a_game_shares_never_comes_from_the_catalog() {
        let entry = json!({ "games": [{ "id": "one", "name": "One", "achievements_of": "x" }, { "id": "two", "name": "Two" }] });
        assert!(of(None, &entry).iter().all(|g| g.achievements_of.is_empty()));
    }

    #[test]
    fn a_list_is_one_game_only_when_every_entry_is_an_edition_of_it() {
        let list = |v: Value| of(Some(&v), &Value::Null);
        assert_eq!(one_game(&list(json!([{ "id": "a", "name": "A" }]))), None);
        let pack = list(json!([{ "id": "a", "name": "A" }, { "id": "b", "name": "B" }]));
        assert_eq!(one_game(&pack), None);
        assert!(is_pack(&pack));
        assert!(!is_edition(&pack, "a"));
        let eds = list(two_editions());
        assert_eq!(one_game(&eds), Some("switch"));
        assert!(!is_pack(&eds) && !is_pack(&[]));
        let mixed = list(json!([
            { "id": "one", "name": "One", "console": "switch" },
            { "id": "oneps4", "name": "One (PS4)", "console": "ps4", "edition_of": "one" },
            { "id": "two", "name": "Two" },
        ]));
        assert_eq!(one_game(&mixed), None);
        assert!(is_edition(&mixed, "oneps4") && is_edition(&mixed, "one") && !is_edition(&mixed, "two"));
        assert_eq!(group(&mixed, "one").len(), 2);
    }
}
