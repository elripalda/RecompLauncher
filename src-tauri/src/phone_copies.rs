//! Easy Setup on Android: the player's own copies of their games, found anywhere in the phone's
//! shared storage (Download, Documents, a ROMs folder...) and matched to the Android list's games
//! the way the PC matches the player's ROMs (`roms`). The games are apps of their own that the
//! launcher can't set up from the inside, so it does what works for any of them: the copies are
//! offered in Android's file picker (`CopiesProvider.kt`), under RecompLauncher in its menu, so a
//! game that asks for its file gets the player's copy in a tap. Nothing is moved, copied or sent.
//!
//! Only the looking and matching are here, so they're tested on every system; `android.rs` asks
//! for the files access, runs them and hands the list to Android.

#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use crate::roms::{self, RomFile};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

/// One file the player has, and the games in the list it's for.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Copy {
    pub path: String,
    pub name: String,
    /// The folder it's in, from the top of shared storage ("Download/ROMs"); "" right at the top.
    pub folder: String,
    pub size: u64,
    pub region: String,
    pub games: Vec<String>,
}

/// The folders to look through: every folder in shared storage but `Android` (apps' own data,
/// which other apps can't read, and their media) and hidden ones.
pub fn scan_dirs(root: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            !n.starts_with('.') && !n.eq_ignore_ascii_case("android")
        })
        .map(|e| e.path())
        .collect();
    out.sort();
    out
}

/// Every game file in shared storage: in its folders (`scan_dirs`) and right at its top.
pub fn look(root: &Path) -> Vec<RomFile> {
    let mut found = roms::scan(&scan_dirs(root));
    for e in std::fs::read_dir(root).into_iter().flatten().flatten() {
        let Ok(m) = e.metadata() else { continue };
        if m.is_file() {
            if let Some(r) = roms::identify(&e.path(), m.len()) {
                found.push(r);
            }
        }
    }
    found
}

/// The files the list's games can use, each with its games, by name. Only files: a game kept as a
/// folder (an extracted disc) can't be handed over in a file picker. `types`: only the file types each
/// game takes, as on the desktop.
pub(crate) fn copies(cat: &Value, found: &[RomFile], root: &Path, types: &crate::CopyTypes) -> Vec<Copy> {
    let files: Vec<RomFile> = found.iter().filter(|r| r.path.is_file() && !roms::is_extra_package(r)).cloned().collect();
    let mut picks: Vec<(String, RomFile)> = roms::match_catalog(cat, &files, &|a, r| types.takes(a, r)).into_iter().collect();
    picks.sort_by(|a, b| a.0.cmp(&b.0));
    let mut out: Vec<Copy> = vec![];
    for (id, r) in picks {
        let path = r.path.to_string_lossy().to_string();
        if let Some(c) = out.iter_mut().find(|c| c.path == path) {
            c.games.push(id);
            continue;
        }
        let size = if r.size > 0 { r.size } else { std::fs::metadata(&r.path).map(|m| m.len()).unwrap_or(0) };
        out.push(Copy {
            name: r.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
            folder: folder_of(&r.path, root),
            size,
            region: r.region.clone(),
            games: vec![id],
            path,
        });
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.path.cmp(&b.path)));
    out
}

fn folder_of(p: &Path, root: &Path) -> String {
    p.parent().and_then(|d| d.strip_prefix(root).ok()).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-phone-copies-{n}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    // An N64 ROM's first bytes: the big-endian mark, its title and its region.
    fn rom(title: &str) -> Vec<u8> {
        let mut h = vec![0u8; 4096];
        h[0..4].copy_from_slice(&[0x80, 0x37, 0x12, 0x40]);
        h[0x20..0x20 + title.len()].copy_from_slice(title.as_bytes());
        for b in &mut h[0x20 + title.len()..0x34] {
            *b = b' ';
        }
        h[0x3E] = b'E';
        h
    }

    #[test]
    fn copies_are_found_anywhere_but_androids_own_folder() {
        let root = tmp("look");
        fs::create_dir_all(root.join("Download/ROMs")).unwrap();
        fs::create_dir_all(root.join("Android/media/app")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::write(root.join("Download/ROMs/mm.z64"), rom("ZELDA MAJORA'S MASK")).unwrap();
        fs::write(root.join("Banjo-Kazooie (USA).z64"), rom("Banjo-Kazooie")).unwrap();
        fs::write(root.join("Android/media/app/sm64.z64"), rom("SUPER MARIO 64")).unwrap();
        fs::write(root.join(".hidden/sm64.z64"), rom("SUPER MARIO 64")).unwrap();
        let dirs = scan_dirs(&root);
        assert_eq!(dirs, vec![root.join("Download")]);
        let found = look(&root);
        assert_eq!(found.len(), 2);
        let cat = serde_json::json!({ "apps": [
            { "id": "mm-android", "game": "Majora's Mask", "origin": "n64" },
            { "id": "mm-other", "game": "Majora's Mask", "origin": "n64" },
            { "id": "banjo-android", "game": "Banjo-Kazooie", "origin": "n64" },
            { "id": "sm64-android", "game": "Super Mario 64", "origin": "n64" }
        ] });
        let none = std::collections::HashMap::new();
        let list = copies(&cat, &found, &root, &crate::CopyTypes::new(&none, false));
        assert_eq!(list.len(), 2);
        // Sorted by name; one file serves every game it's for.
        assert_eq!(list[0].name, "Banjo-Kazooie (USA).z64");
        assert_eq!(list[0].folder, "");
        assert_eq!(list[0].games, vec!["banjo-android".to_string()]);
        assert_eq!(list[1].name, "mm.z64");
        assert_eq!(list[1].folder, "Download/ROMs");
        assert_eq!(list[1].games, vec!["mm-android".to_string(), "mm-other".to_string()]);
        assert_eq!(list[1].size, 4096);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_game_kept_as_a_folder_isnt_offered() {
        let root = tmp("folder");
        let x = root.join("Games/Skate 3");
        fs::create_dir_all(&x).unwrap();
        let found = vec![RomFile { path: x, system: "x360".into(), title: "Skate 3".into(), region: String::new(), size: 0 }];
        let cat = serde_json::json!({ "apps": [{ "id": "skate3", "game": "Skate 3", "origin": "x360" }] });
        let none = std::collections::HashMap::new();
        assert!(copies(&cat, &found, &root, &crate::CopyTypes::new(&none, false)).is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn nothing_to_look_through_finds_nothing() {
        let root = tmp("none").join("missing");
        assert!(scan_dirs(&root).is_empty());
        assert!(look(&root).is_empty());
    }
}
