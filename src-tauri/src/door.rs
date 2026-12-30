//! Save doors on Android. Most Android builds keep their saves in their own private folders, which
//! Android keeps from every other app. A game can carry RecompLauncher's save door
//! (docs/android/RecompSaveDoor.java): it answers only this launcher, and reads and writes the save
//! folders the game names. Such a game's save places are `{door}/0`, `{door}/1`, ... (one per
//! folder), which `saves::resolve` puts in a copy the launcher keeps in the game's folder in its own
//! storage. The copy is brought up to date before the saves are looked at (`pull`) and sent back
//! after a copy is put back (`push`), so backups, the cloud and restore work on plain files as on a
//! PC. `SaveDoors.kt` does the Android side.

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

/// The game's save places through its door, or none when it has no door.
pub fn templates(id: &str) -> Vec<String> {
    let Some(d) = of(id) else { return vec![] };
    (0..d.places).map(|i| format!("{{door}}/{i}")).collect()
}

/// Brings the launcher's copy of the game's saves up to date. Waits for Android, so never on the
/// async threads. A door that can't be reached is an error, never a game with no saves: an empty
/// copy would be backed up over the real saves.
pub fn pull(g: &Installed, spots: &[Spot]) -> Res<()> {
    if !spots.iter().any(|s| is_door(&s.template)) {
        return Ok(());
    }
    let d = of(&g.id).ok_or_else(gone)?;
    run("doorPull", &d, g)
}

/// Sends the launcher's copy back to the game, after a copy was put back into it.
pub fn push(g: &Installed, spots: &[Spot]) -> Res<()> {
    if !spots.iter().any(|s| is_door(&s.template)) {
        return Ok(());
    }
    let d = of(&g.id).ok_or_else(gone)?;
    run("doorPush", &d, g)
}

/// A fixed text, so the window can translate it.
pub const DOOR_GONE: &str = "The launcher couldn't reach this game's saves. Try again in a moment.";

fn gone() -> crate::Error {
    crate::Error::Msg(DOOR_GONE.into())
}

#[cfg(target_os = "android")]
fn run(cmd: &str, d: &Door, g: &Installed) -> Res<()> {
    let dir = crate::saves::resolve_for("{door}", g);
    // What went wrong is said in English, by Android or the game: that's for the log.
    let failed = |e: &dyn std::fmt::Display| {
        crate::trail::note(format!("The saves of {}: {e}", d.pkg));
        gone()
    };
    std::fs::create_dir_all(&dir).map_err(|e| failed(&e))?;
    crate::android::door_call(cmd, &d.pkg, &dir).map_err(|e| failed(&e))
}

#[cfg(not(target_os = "android"))]
fn run(_cmd: &str, _d: &Door, _g: &Installed) -> Res<()> {
    Err(gone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_door_place_is_named_by_its_folder_number() {
        assert!(is_door("{door}/0"));
        assert!(is_door("{door}"));
        assert!(!is_door("{doors}/0"));
        assert!(!is_door("{storage}/door/0"));
    }

    #[test]
    fn a_game_with_a_door_has_one_place_per_save_folder() {
        set(HashMap::from([("door-test-game".to_string(), ("com.example.game".to_string(), 2))]));
        assert_eq!(templates("door-test-game"), vec!["{door}/0", "{door}/1"]);
        assert!(templates("door-test-other").is_empty());
    }

    #[test]
    fn places_that_arent_doors_need_nothing_from_android() {
        let g = Installed { id: "no-door".into(), ..Default::default() };
        let spots = vec![Spot { template: "{storage}/Game/saves".into(), from: "catalog" }];
        assert!(pull(&g, &spots).is_ok());
        assert!(push(&g, &spots).is_ok());
    }
}
