//! Save doors on Android. Most Android builds keep their saves in their own private folders, which
//! Android keeps from every other app. A game can carry RecompLauncher's save door
//! (docs/android/RecompSaveDoor.java): it answers only this launcher, and reads and writes the save
//! folders the game names. Such a game's save places are `{door}/0`, `{door}/1`, ... (one per
//! folder), which `saves::resolve` puts in a copy the launcher keeps in the game's folder in its own
//! storage. The copy is brought up to date before the saves are looked at (`pull`) and sent back
//! after a copy is put back (`push`), so backups, the cloud and restore work on plain files as on a
//! PC. `SaveDoors.kt` does the Android side.
//!
//! A game without a door can still have its folder linked by the player, once, in Android's folder
//! picker: when the game shares its files there itself, or on Android 12 and older, where the picker
//! still opens `Android/data/<package>`. A linked folder is the game's one save place, `{door}/0`,
//! kept and copied the same way (`SaveLinks.kt`). A door wins over a link: the game named its folders.

use crate::library::Installed;
use crate::saves::Spot;
use crate::Res;
use std::collections::HashMap;
use std::sync::RwLock;

/// A save place reached through the game's door.
pub fn is_door(template: &str) -> bool {
    template == "{door}" || template.starts_with("{door}/")
}

#[derive(Clone, Debug, PartialEq)]
struct Door {
    pkg: String,
    places: usize,
}

/// The installed games that have a door, by game id, as Android last said (`android::sync`).
static DOORS: RwLock<Option<HashMap<String, Door>>> = RwLock::new(None);

/// What Android said this time: game id to (package, number of save folders).
pub fn set(found: HashMap<String, (String, usize)>) {
    let doors = found.into_iter().map(|(id, (pkg, places))| (id, Door { pkg, places })).collect();
    *DOORS.write().unwrap_or_else(|e| e.into_inner()) = Some(doors);
}

fn of(id: &str) -> Option<Door> {
    DOORS.read().unwrap_or_else(|e| e.into_inner()).as_ref()?.get(id).cloned()
}

/// How the player can link a game's folder in Android's picker.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkKind {
    /// The game shares its own files in the picker.
    App,
    /// The picker opens the game's folder in `Android/data` (Android 12 and older).
    Storage,
}

#[derive(Clone, Debug, PartialEq)]
struct Linkable {
    pkg: String,
    kind: LinkKind,
    linked: bool,
}

/// The installed games whose folder can be linked, by game id, as Android last said (`android::sync`).
static LINKS: RwLock<Option<HashMap<String, Linkable>>> = RwLock::new(None);

/// What Android said this time: game id to (package, how it's linked, linked now).
pub fn set_links(found: HashMap<String, (String, LinkKind, bool)>) {
    let links = found.into_iter().map(|(id, (pkg, kind, linked))| (id, Linkable { pkg, kind, linked })).collect();
    *LINKS.write().unwrap_or_else(|e| e.into_inner()) = Some(links);
}

fn link_of(id: &str) -> Option<Linkable> {
    LINKS.read().unwrap_or_else(|e| e.into_inner()).as_ref()?.get(id).cloned()
}

/// Android's answer to `links` (`SaveLinks.kt`): `{linkable: {package: "app"|"storage"}, linked:
/// [package]}`, by game id from `ids` (package to game id). None when it isn't that answer.
pub fn links_from(v: &serde_json::Value, ids: &HashMap<String, String>) -> Option<HashMap<String, (String, LinkKind, bool)>> {
    use serde_json::Value;
    let can = v.get("linkable")?.as_object()?;
    let now: Vec<&str> = v.get("linked").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let found = can
        .iter()
        .filter_map(|(pkg, kind)| {
            let kind = match kind.as_str()? {
                "app" => LinkKind::App,
                "storage" => LinkKind::Storage,
                _ => return None,
            };
            let id = ids.get(pkg)?.clone();
            Some((id, (pkg.clone(), kind, now.contains(&pkg.as_str()))))
        })
        .collect();
    Some(found)
}

/// The player linked (or unlinked) the game's folder just now.
pub fn set_linked(id: &str, linked: bool) {
    let mut all = LINKS.write().unwrap_or_else(|e| e.into_inner());
    if let Some(l) = all.as_mut().and_then(|m| m.get_mut(id)) {
        l.linked = linked;
    }
}

/// The game has a door of its own.
pub fn has_door(id: &str) -> bool {
    of(id).is_some()
}

/// The game's folder is linked, and that's how its saves are reached (no door).
pub fn linked(id: &str) -> bool {
    !has_door(id) && link_of(id).is_some_and(|l| l.linked)
}

/// How the player can link the game's folder, when it has no door: the Saves page offers it.
pub fn linkable(id: &str) -> Option<LinkKind> {
    if has_door(id) {
        return None;
    }
    link_of(id).map(|l| l.kind)
}

/// The game's package and how it's linked, for Android's picker.
pub fn link_target(id: &str) -> Option<(String, LinkKind)> {
    linkable(id)?;
    link_of(id).map(|l| (l.pkg, l.kind))
}

/// The game's save places through its door or its linked folder, or none.
pub fn templates(id: &str) -> Vec<String> {
    if let Some(d) = of(id) {
        return (0..d.places).map(|i| format!("{{door}}/{i}")).collect();
    }
    if linked(id) {
        return vec!["{door}/0".to_string()];
    }
    vec![]
}

/// Which Android command reaches the game's saves: its door's, or its linked folder's.
fn way(id: &str, door_cmd: &'static str, link_cmd: &'static str) -> Option<(&'static str, String)> {
    if let Some(d) = of(id) {
        return Some((door_cmd, d.pkg));
    }
    let l = link_of(id).filter(|l| l.linked)?;
    Some((link_cmd, l.pkg))
}

/// Brings the launcher's copy of the game's saves up to date. Waits for Android, so never on the
/// async threads. A door that can't be reached is an error, never a game with no saves: an empty
/// copy would be backed up over the real saves.
pub fn pull(g: &Installed, spots: &[Spot]) -> Res<()> {
    if !spots.iter().any(|s| is_door(&s.template)) {
        return Ok(());
    }
    let (cmd, pkg) = way(&g.id, "doorPull", "linkPull").ok_or_else(gone)?;
    run(cmd, &pkg, g)
}

/// Sends the launcher's copy back to the game, after a copy was put back into it.
pub fn push(g: &Installed, spots: &[Spot]) -> Res<()> {
    if !spots.iter().any(|s| is_door(&s.template)) {
        return Ok(());
    }
    let (cmd, pkg) = way(&g.id, "doorPush", "linkPush").ok_or_else(gone)?;
    run(cmd, &pkg, g)
}

/// What the player sees when Android's answer for a linked folder is one of `SaveLinks.kt`'s codes.
/// Fixed texts, so the window can translate them.
const LINK_NOT_GAMES: &str = "That folder isn't this game's. Pick the game's own folder.";
const LINK_TOO_BIG: &str = "That folder holds the whole game, not only its saves. Open its save folder and pick that one.";
const LINK_GONE: &str = "Android doesn't let the launcher into this game's folder anymore. Link it again from Saves.";

/// Android's answer as the player should read it: a linked folder's code as its text, anything
/// else as it came.
pub fn said(e: crate::Error) -> crate::Error {
    let crate::Error::Msg(m) = &e else { return e };
    let text = [("LINK_NOT_GAMES", LINK_NOT_GAMES), ("LINK_TOO_BIG", LINK_TOO_BIG), ("LINK_GONE", LINK_GONE)].into_iter().find(|(code, _)| m.contains(code)).map(|(_, text)| text);
    match text {
        Some(t) => crate::Error::Msg(t.into()),
        None => e,
    }
}

/// A fixed text, so the window can translate it.
pub const DOOR_GONE: &str = "The launcher couldn't reach this game's saves. Try again in a moment.";

fn gone() -> crate::Error {
    crate::Error::Msg(DOOR_GONE.into())
}

#[cfg(target_os = "android")]
fn run(cmd: &str, pkg: &str, g: &Installed) -> Res<()> {
    // A linked folder is one save place: its copy is the first folder, `{door}/0`.
    let place = if cmd.starts_with("link") { "{door}/0" } else { "{door}" };
    let dir = crate::saves::resolve_for(place, g);
    std::fs::create_dir_all(&dir)?;
    crate::android::door_call(cmd, pkg, &dir)
}

#[cfg(not(target_os = "android"))]
fn run(_cmd: &str, _pkg: &str, _g: &Installed) -> Res<()> {
    Err(gone())
}

#[cfg(test)]
mod tests {
    use super::*;

    // The tests run side by side and share the lists: each adds its own game instead of replacing them.
    fn add_door(id: &str, pkg: &str, places: usize) {
        let mut all = DOORS.write().unwrap_or_else(|e| e.into_inner());
        all.get_or_insert_with(HashMap::new).insert(id.into(), Door { pkg: pkg.into(), places });
    }

    fn add_link(id: &str, pkg: &str, kind: LinkKind, linked: bool) {
        let mut all = LINKS.write().unwrap_or_else(|e| e.into_inner());
        all.get_or_insert_with(HashMap::new).insert(id.into(), Linkable { pkg: pkg.into(), kind, linked });
    }

    #[test]
    fn a_door_place_is_named_by_its_folder_number() {
        assert!(is_door("{door}/0"));
        assert!(is_door("{door}"));
        assert!(!is_door("{doors}/0"));
        assert!(!is_door("{storage}/door/0"));
    }

    #[test]
    fn a_game_with_a_door_has_one_place_per_save_folder() {
        add_door("door-test-game", "com.example.game", 2);
        assert_eq!(templates("door-test-game"), vec!["{door}/0", "{door}/1"]);
        assert!(templates("door-test-other").is_empty());
    }

    #[test]
    fn a_linked_folder_is_one_save_place() {
        add_link("link-test-game", "com.example.linked", LinkKind::App, true);
        assert_eq!(templates("link-test-game"), vec!["{door}/0"]);
        assert!(linked("link-test-game"));
    }

    #[test]
    fn a_folder_not_linked_yet_has_no_save_place_but_can_be_linked() {
        add_link("link-test-open", "com.example.open", LinkKind::Storage, false);
        assert!(templates("link-test-open").is_empty());
        assert_eq!(linkable("link-test-open"), Some(LinkKind::Storage));
        set_linked("link-test-open", true);
        assert_eq!(templates("link-test-open"), vec!["{door}/0"]);
    }

    #[test]
    fn a_door_wins_over_a_linked_folder() {
        add_door("link-test-both", "com.example.both", 2);
        add_link("link-test-both", "com.example.both", LinkKind::App, true);
        assert_eq!(templates("link-test-both"), vec!["{door}/0", "{door}/1"]);
        assert!(!linked("link-test-both"));
        assert_eq!(linkable("link-test-both"), None);
    }

    #[test]
    fn androids_answer_names_each_game_by_its_id() {
        let ids = HashMap::from([("com.example.a".to_string(), "game-a".to_string()), ("com.example.b".to_string(), "game-b".to_string())]);
        let v = serde_json::json!({ "linkable": { "com.example.a": "app", "com.example.b": "storage", "com.example.c": "app" }, "linked": ["com.example.a"] });
        let found = links_from(&v, &ids).unwrap();
        assert_eq!(found.get("game-a"), Some(&("com.example.a".to_string(), LinkKind::App, true)));
        assert_eq!(found.get("game-b"), Some(&("com.example.b".to_string(), LinkKind::Storage, false)));
        assert_eq!(found.len(), 2);
    }

    #[test]
    fn an_unknown_way_to_link_is_left_out() {
        let ids = HashMap::from([("com.example.a".to_string(), "game-a".to_string())]);
        let v = serde_json::json!({ "linkable": { "com.example.a": "shizuku" }, "linked": [] });
        assert!(links_from(&v, &ids).unwrap().is_empty());
    }

    #[test]
    fn a_linked_folders_code_reads_as_its_text() {
        let e = said(crate::Error::Msg("java.lang.IllegalStateException: LINK_TOO_BIG".into()));
        assert_eq!(e.to_string(), LINK_TOO_BIG);
        let other = said(crate::Error::Msg("The game didn't answer.".into()));
        assert_eq!(other.to_string(), "The game didn't answer.");
    }

    #[test]
    fn places_that_arent_doors_need_nothing_from_android() {
        let g = Installed { id: "no-door".into(), ..Default::default() };
        let spots = vec![Spot { template: "{storage}/Game/saves".into(), from: "catalog" }];
        assert!(pull(&g, &spots).is_ok());
        assert!(push(&g, &spots).is_ok());
    }
}
