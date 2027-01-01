//! Where a save from another PC goes on this one.
//!
//! A game can save in a different folder on each system and list them all in `saves`. A copy has its
//! save in the folder of the PC that made it, and the game here may never read that one. Its
//! `folders.saves` says which of the places are the same save on another system.

use crate::library::Installed;
use crate::profile::{path_in, Profile};
use crate::saves::{build_of, no_slash, resolve_for, Spot};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// The folders a game can save in, from its `folders.saves`, without what all of them end with. Two
/// places with the same rest in two of these belong together: `{config}/Game/saves` and
/// `{local}/Game/saves`.
pub struct Folders {
    roots: Vec<String>,
    /// What all of them end with in the file, with its slash.
    end: String,
    /// For one game of several: only with what that game asks for.
    profile: Profile,
    /// Which one of several it is, and whether that's an edition.
    sub: Option<String>,
    edition: bool,
}

/// Where a Mac keeps what programs save: never a folder a Windows or Linux build uses.
const MAC_FOLDER: &str = "{home}/Library/Application Support";

impl Folders {
    /// None for a game that doesn't say it has more than one.
    pub fn of(app_dir: &Path, id: &str, g: &Installed) -> Option<Self> {
        let (recomp, sub) = crate::games::split(id).map_or((id, None), |(recomp, sub)| (recomp, Some(sub)));
        let entry = crate::cached_entry(app_dir, recomp);
        let mut folders = Self::new(crate::profile::find_for(g, &entry)?)?;
        if let Some(sub) = sub {
            let all = crate::installed_games(g, &entry);
            if let Some(game) = all.iter().find(|game| game.id == sub) {
                crate::games::scope(&mut folders.profile, game, &all);
            }
            folders.edition = crate::games::is_edition(&all, sub);
            folders.sub = Some(sub.into());
        }
        Some(folders)
    }

    fn new(profile: Profile) -> Option<Self> {
        let paths: BTreeSet<&str> = profile.folders.get("saves")?.iter().map(|p| no_slash(&p.path)).collect();
        if paths.len() < 2 {
            return None;
        }
        let paths: Vec<Vec<&str>> = paths.iter().map(|p| p.split('/').collect()).collect();
        let shortest = paths.iter().map(Vec::len).min()?;
        let from_end = |path: &Vec<&str>, n: usize| path[path.len() - n].to_string();
        let all_end_alike = |n: &usize| paths.iter().all(|p| from_end(p, *n) == from_end(&paths[0], *n));
        let shared = (1..shortest).take_while(all_end_alike).count();
        let mut roots: Vec<String> = paths.iter().map(|p| p[..p.len() - shared].join("/")).collect();
        // The longest first: one of them can be inside another.
        roots.sort_by_key(|r| std::cmp::Reverse(r.len()));
        let end = paths[0][paths[0].len() - shared..].iter().map(|part| format!("/{part}")).collect();
        Some(Self { roots, end, profile, sub: None, edition: false })
    }

    /// The folder a place is in, and the rest of it.
    fn split<'a>(&'a self, place: &'a str) -> Option<(&'a str, &'a str)> {
        self.roots.iter().find_map(|root| {
            let rest = place.strip_prefix(root.as_str())?;
            (rest.is_empty() || rest.starts_with('/')).then_some((root.as_str(), rest))
        })
    }

    /// The place here for a save that another PC has in `place`, when that's another folder. `today`:
    /// the game's places, `own`: which of them have a save of this PC's own. The game reads the folder
    /// it saves in, so the save goes there. None when nothing says which folder that is.
    pub fn place_here(&self, place: &str, today: &[Spot], own: &[bool], g: &Installed) -> Option<String> {
        // {data} is the same folder on every system: a game with saves there reads them there.
        if place.starts_with("{data}") || !today.iter().any(|s| s.template == place) {
            return None;
        }
        let (_, rest) = self.split(place)?;
        let root_here = |s: &Spot| self.split(&s.template).map(|(root, _)| resolve_for(root, g));
        let same_save = |s: &&Spot| self.split(&s.template).is_some_and(|(_, r)| r == rest);
        let together: Vec<&Spot> = today.iter().filter(same_save).collect();
        let has_own = |s: &Spot| today.iter().zip(own).any(|(t, own)| *own && t.template == s.template);
        let used: BTreeSet<PathBuf> = today.iter().filter(|s| has_own(s)).filter_map(root_here).collect();
        let mut here: Vec<&Spot> = together.iter().copied().filter(|s| has_own(s)).collect();
        if here.is_empty() {
            // It has none of this kind yet (no save states, say), but the game's other saves.
            here = together.iter().copied().filter(|s| root_here(s).is_some_and(|root| used.contains(&root))).collect();
        }
        let folders: BTreeSet<PathBuf> = here.iter().map(|s| resolve_for(&s.template, g)).collect();
        let only_one = folders.len() == 1 && !folders.contains(&resolve_for(place, g));
        only_one.then(|| here[0].template.clone())
    }

    /// The place here for a save of another kind of build, when this PC has none of its own yet: the
    /// one in the folder `folders.saves` picks. None when that can't be relied on.
    pub fn place_for_this_build(&self, place: &str, today: &[Spot], app_dir: &Path, g: &Installed) -> Option<String> {
        if place.starts_with("{data}") || !today.iter().any(|s| s.template == place) || !self.set_up(app_dir, g) {
            return None;
        }
        let (_, rest) = self.split(place)?;
        let there = format!("{}{rest}", self.picked(today, g)?);
        let here = today.iter().find(|s| s.template == there)?;
        (resolve_for(&there, g) != resolve_for(place, g)).then(|| here.template.clone())
    }

    /// Easy Setup is done. Before that, what an `if` tests can be something the setup still makes.
    fn set_up(&self, app_dir: &Path, g: &Installed) -> bool {
        crate::status_as_picked(app_dir, g, &self.profile, self.sub.as_deref(), self.edition).ready
    }

    /// The folder `folders.saves` picks for the game as it is now: the first whose `if` exists, else
    /// the one without `if`.
    fn picked(&self, today: &[Spot], g: &Installed) -> Option<&str> {
        for entry in &self.profile.folders["saves"] {
            // Not there before the first start, whichever system this is: it says nothing yet.
            if !entry.when.is_empty() && self.made_by_the_game(&entry.when, today) {
                return None;
            }
            if !entry.when.is_empty() && !path_in(&entry.when, &g.path, self.profile.prefix_user.as_deref()).exists() {
                continue;
            }
            if entry.path.starts_with(MAC_FOLDER) && build_of(g) != "macos" {
                return None;
            }
            return no_slash(&entry.path).strip_suffix(self.end.as_str());
        }
        None
    }

    /// Whether what an `if` tests is in a folder the game keeps its saves in.
    fn made_by_the_game(&self, tested: &str, today: &[Spot]) -> bool {
        let folder = |path: &str| path.split('/').take(2).map(String::from).collect::<Vec<_>>();
        let listed = self.profile.folders["saves"].iter().map(|entry| entry.path.as_str());
        let mut places = today.iter().map(|s| s.template.as_str()).chain(listed);
        places.any(|place| place.contains('/') && folder(place) == folder(tested))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn folders(saves: serde_json::Value) -> Option<Folders> {
        Folders::new(serde_json::from_value(json!({"format": 1, "folders": {"saves": saves}})).unwrap())
    }

    #[test]
    fn places_belong_together_by_what_follows_the_folder() {
        let f = folders(json!([{"path": "{config}/Game/saves", "if": "{install}/game.exe"}, {"path": "{local}/game/saves"}])).unwrap();
        assert_eq!(f.split("{config}/Game/saves"), Some(("{config}/Game", "/saves")));
        assert_eq!(f.split("{local}/game/states/1.sav"), Some(("{local}/game", "/states/1.sav")));
        assert_eq!(f.split("{local}/game2/saves"), None);
    }

    #[test]
    fn one_folder_on_every_system_has_nothing_to_line_up() {
        assert!(folders(json!([{"path": "{data}/saves"}])).is_none());
    }

    #[test]
    fn one_game_of_several_is_set_up_by_its_own_files() {
        let dir = std::env::temp_dir().join(format!("recomp-save-places-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let input = |id: &str| json!({"id": id, "label": id, "role": "game", "formats": [{"type": "file"}]});
        let game = |id: &str| json!({"id": id, "name": id, "inputs": [id]});
        let saves = json!([{"path": "{config}/game", "if": "{install}/game.exe"}, {"path": "{local}/game"}]);
        let file = json!({"format": 1, "start": {"program": ["game"]}, "inputs": [input("a"), input("b")], "games": [game("a"), game("b")], "folders": {"saves": saves}});
        std::fs::write(dir.join("recomplauncher.json"), file.to_string()).unwrap();
        std::fs::write(dir.join("a.bin"), "a").unwrap();
        let mut g = Installed { path: dir.clone(), ..Default::default() };
        g.setup_inputs.insert("a".into(), dir.join("a.bin"));
        let set_up = |id: &str| Folders::of(&dir, id, &g).unwrap().set_up(&dir, &g);
        assert!(set_up("g--a"));
        assert!(!set_up("g--b"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_mac_folder_is_never_the_one_on_windows_or_linux() {
        let f = folders(json!([{"path": "{config}/game", "if": "{install}/game.exe"}, {"path": "{home}/Library/Application Support/game"}])).unwrap();
        let g = Installed { path: "/nowhere".into(), proton: true, ..Default::default() };
        assert_eq!(build_of(&g), "windows");
        assert_eq!(f.picked(&[], &g), None);
    }
}
