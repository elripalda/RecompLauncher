//! Where a save from another PC goes on this one.
//!
//! A game can save in a different folder on each system and list them all in `saves`. A copy has its
//! save in the folder of the PC that made it, and the game here may never read that one. Its
//! `folders.saves` says which of the places are the same save on another system.

use crate::library::Installed;
use crate::profile::Place;
use crate::saves::{no_slash, resolve_for, Spot};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// The folders a game can save in, from its `folders.saves`, without what all of them end with. Two
/// places with the same rest in two of these belong together: `{config}/Game/saves` and
/// `{local}/Game/saves`.
pub struct Folders {
    roots: Vec<String>,
}

impl Folders {
    /// None for a game that doesn't say it has more than one.
    pub fn of(app_dir: &Path, id: &str, g: &Installed) -> Option<Self> {
        let recomp = crate::games::split(id).map_or(id, |(recomp, _)| recomp);
        let profile = crate::profile::find_for(g, &crate::cached_entry(app_dir, recomp))?;
        Self::new(profile.folders.get("saves")?)
    }

    fn new(list: &[Place]) -> Option<Self> {
        let paths: BTreeSet<&str> = list.iter().map(|p| no_slash(&p.path)).collect();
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
        Some(Self { roots })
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
}
