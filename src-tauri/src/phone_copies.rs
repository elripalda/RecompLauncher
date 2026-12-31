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

use crate::profile::{self, GameCopy};
use crate::roms::{self, RomFile};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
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

/// The files the list's games can use, each with its games, sorted by file name. Which file is whose
/// is `copies_for`'s answer, as on the desktop. Only files: a game kept as a folder (an extracted
/// disc) can't be handed over in a file picker. A game without a copy gets an archive with its name:
/// Check My Copy then says to unpack it.
pub(crate) fn copies(cat: &Value, found: &[RomFile], root: &Path, installed: &HashMap<String, crate::library::Installed>, proton: bool) -> Vec<Copy> {
    let files: Vec<RomFile> = found.iter().filter(|r| r.path.is_file()).cloned().collect();
    let mut mine = crate::copies_for(cat, &files, installed, proton);
    let archives: Vec<RomFile> = files.into_iter().filter(|r| roms::is_archive(&r.path)).collect();
    let types = crate::CopyTypes::new(installed, proton);
    for (id, r) in roms::match_catalog(cat, &archives, &|a, r| types.takes(a, r)) {
        mine.entry(id).or_insert(r);
    }
    let mut picks: Vec<(String, RomFile)> = mine.into_iter().collect();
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

/// What Check My Copy found out about a file.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Checked {
    /// One of the versions the developer lists (its `dumps`), whole and unchanged.
    Right { name: String },
    /// The game by its ID or its contents; the developer lists no exact versions.
    Game,
    /// Not one of the versions listed (`names`), or not the file the developer asks for.
    Other { names: Vec<String> },
    /// In an archive the game isn't said to read: what's inside wasn't looked at.
    Packed,
    /// Nothing the developer lists says anything about this file.
    Unsure,
}

/// Check My Copy: the player's file against what the project's recomplauncher.json says of the copy
/// it takes. The file is only read. One with known dumps listed is read whole, which takes a while
/// for a disc image, so never on the async threads.
pub fn check(app: &Value, p: &Path) -> std::io::Result<Checked> {
    std::fs::File::open(p)?;
    let boxes = copy_boxes(app);
    let mut names: Vec<String> = vec![];
    // Read once, however many boxes (a recomp of several games) list dumps.
    let mut sums: Option<(u64, Vec<String>)> = None;
    let (mut game, mut packed, mut other, mut doubt) = (false, false, false, false);
    // Only a part of the disc is there, or its bytes aren't the disc's: that it's none of the
    // versions listed then says nothing about it.
    let (short, squeezed) = (roms::tracks_missing(p), roms::data_files(p).iter().any(|f| profile::squeezed(f)));
    for need in &boxes {
        if profile::packed(need, p).is_some() {
            packed = true;
            continue;
        }
        let refused = profile::check_copy(need, p).err();
        if short && (refused.is_some() || !need.dumps.is_empty()) {
            doubt = true;
        } else if !need.dumps.is_empty() {
            let (size, crcs) = match &sums {
                Some(s) => s,
                None => sums.insert(read_sums(p)?),
            };
            if let Some(d) = need.dumps.iter().find(|d| (d.size == 0 || d.size == *size) && crcs.iter().any(|c| c.eq_ignore_ascii_case(&d.crc32))) {
                return Ok(Checked::Right { name: d.name.clone() });
            }
            if squeezed {
                doubt = true;
                continue;
            }
            names.extend(need.dumps.iter().map(|d| d.name.clone()).filter(|n| !n.is_empty() && !names.contains(n)).collect::<Vec<_>>());
            other = true;
        } else if let Some(why) = refused {
            // A compressed image this one doesn't read isn't the wrong game.
            if why.starts_with("CONVERT|") {
                doubt = true;
            } else {
                other = true;
            }
        } else if need.proves(p) {
            game = true;
        }
    }
    Ok(if game {
        Checked::Game
    } else if packed {
        Checked::Packed
    } else if other && !doubt {
        Checked::Other { names }
    } else {
        Checked::Unsure
    })
}

/// The rules of each copy the project's file asks for: its games and discs, not keys, updates or DLC.
fn copy_boxes(app: &Value) -> Vec<GameCopy> {
    let Some(prof) = profile::listed(app) else { return vec![] };
    prof.inputs.iter().filter(|i| i.picked() && (i.role == "game" || i.role == "disc")).map(|i| i.as_copy()).collect()
}

/// The size and CRC32 of a copy's data, read whole. An N64 ROM in another byte order is the same
/// ROM, so it also gets its CRC32 as a .z64, the one developers list.
fn read_sums(p: &Path) -> std::io::Result<(u64, Vec<String>)> {
    use std::io::Read;
    let (mut plain, mut z64) = (crc32fast::Hasher::new(), crc32fast::Hasher::new());
    let (mut size, mut order, mut first) = (0u64, 0u8, true);
    let mut buf = vec![0u8; 1 << 20];
    for file in roms::data_files(p) {
        let mut f = std::fs::File::open(file)?;
        loop {
            // Filled to the end of the buffer, so a ROM's bytes are swapped in whole groups.
            let mut n = 0;
            while n < buf.len() {
                match f.read(&mut buf[n..])? {
                    0 => break,
                    k => n += k,
                }
            }
            if n == 0 {
                break;
            }
            if std::mem::take(&mut first) {
                order = profile::n64_order(&buf[..n]).unwrap_or(0);
            }
            plain.update(&buf[..n]);
            if order != 0 {
                profile::n64_to_z64(&mut buf[..n], order);
                z64.update(&buf[..n]);
            }
            size += n as u64;
        }
    }
    let hex = |h: crc32fast::Hasher| format!("{:08x}", h.finalize());
    let mut sums = vec![hex(plain)];
    if order != 0 {
        sums.push(hex(z64));
    }
    Ok((size, sums))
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
        let list = copies(&cat, &found, &root, &HashMap::new(), false);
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

    /// A list with Banjo-Kazooie, which takes the cartridge with the ID NBKE.
    fn banjo_by_id() -> Value {
        let inputs = serde_json::json!([{ "id": "game", "label": "Your ROM (.z64)", "role": "game", "formats": [{ "type": "file", "extensions": ["z64"] }], "check": { "ids": ["NBKE"] } }]);
        serde_json::json!({ "apps": [{ "id": "banjo", "game": "Banjo-Kazooie", "origin": "n64", "repo": "example/banjo", "tag": "v1",
            "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["game"] }, "inputs": inputs } }] })
    }

    #[test]
    fn a_copy_under_another_name_is_found_by_its_id() {
        let root = tmp("other-name");
        fs::create_dir_all(root.join("Download")).unwrap();
        let mut b = rom("MY DUMP");
        b[0x3B..0x3F].copy_from_slice(b"NBKE");
        fs::write(root.join("Download/backup 3.z64"), b).unwrap();
        let list = copies(&banjo_by_id(), &look(&root), &root, &HashMap::new(), false);
        let _ = fs::remove_dir_all(&root);
        assert_eq!(list.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["backup 3.z64"]);
    }

    #[test]
    fn an_archive_with_the_games_name_is_still_shown() {
        let root = tmp("archive");
        let path = root.join("Banjo-Kazooie.zip");
        fs::write(&path, b"PK").unwrap();
        let found = vec![RomFile { path, system: "n64".into(), title: "Banjo-Kazooie".into(), region: String::new(), size: 2 }];
        let list = copies(&banjo_by_id(), &found, &root, &HashMap::new(), false);
        let _ = fs::remove_dir_all(&root);
        assert_eq!(list.len(), 1);
    }

    fn crc(b: &[u8]) -> String {
        format!("{:08x}", crc32fast::hash(b))
    }

    fn app(input: Value) -> Value {
        serde_json::json!({ "id": "g", "launcher": { "start": { "program": ["g.exe"] }, "inputs": [input] } })
    }

    #[test]
    fn a_listed_version_is_the_right_one_in_any_byte_order() {
        let d = tmp("right");
        let z64 = rom("BANJO");
        let a = app(serde_json::json!({ "id": "game", "label": "Your ROM (.z64, .n64 or .v64)", "dumps": [{ "name": "USA", "size": z64.len(), "crc32": crc(&z64).to_uppercase() }] }));
        fs::write(d.join("a.z64"), &z64).unwrap();
        let mut v64 = z64.clone();
        v64.chunks_exact_mut(2).for_each(|c| c.swap(0, 1));
        fs::write(d.join("a.v64"), &v64).unwrap();
        for f in ["a.z64", "a.v64"] {
            assert_eq!(check(&a, &d.join(f)).unwrap(), Checked::Right { name: "USA".into() }, "{f}");
        }
        // One byte off (a hack, a bad dump, a revision that isn't listed): not one of them.
        let mut hack = z64.clone();
        hack[4000] = 1;
        fs::write(d.join("hack.z64"), &hack).unwrap();
        assert_eq!(check(&a, &d.join("hack.z64")).unwrap(), Checked::Other { names: vec!["USA".into()] });
        assert!(check(&a, &d.join("gone.z64")).is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn an_id_alone_says_which_game_never_which_version() {
        let d = tmp("ids");
        let mut b = rom("BANJO");
        b[0x3B..0x3F].copy_from_slice(b"NBKE");
        fs::write(d.join("a.z64"), &b).unwrap();
        let ids = |id: &str| app(serde_json::json!({ "id": "game", "label": "Your ROM (.z64)", "check": { "ids": [id] } }));
        assert_eq!(check(&ids("NBKE"), &d.join("a.z64")).unwrap(), Checked::Game);
        assert_eq!(check(&ids("NSME"), &d.join("a.z64")).unwrap(), Checked::Other { names: vec![] });
        // An ID that can't be read says nothing, and is never called right.
        fs::write(d.join("a.sfc"), vec![0u8; 0x8000]).unwrap();
        assert_eq!(check(&ids("NBKE"), &d.join("a.sfc")).unwrap(), Checked::Unsure);
        let _ = fs::remove_dir_all(&d);
    }

    /// What only this game has says it's the game. A file every game of the console has, a region or
    /// a build that can't be read doesn't.
    #[test]
    fn a_file_is_called_the_game_only_by_what_only_the_game_has() {
        let d = tmp("told-apart");
        let mut b = rom("BANJO");
        b[0x3B..0x3F].copy_from_slice(b"NBKE");
        fs::write(d.join("a.z64"), &b).unwrap();
        fs::write(d.join("a.iso"), roms::tests::x360_iso(&roms::tests::xex_disc_of(0x4D53_07E6, 1, 1))).unwrap();
        fs::write(d.join("a.nsp"), [0u8; 0x200]).unwrap();
        fs::write(d.join("a.pkg"), b"a package").unwrap();
        let says = |check: Value, file: &str| {
            let input = serde_json::json!({ "id": "game", "label": "Your copy", "formats": [{ "type": "file" }, { "type": "folder" }], "check": check });
            super::check(&app(input), &d.join(file)).unwrap()
        };
        assert_eq!(says(serde_json::json!({ "n64_id": "BK" }), "a.z64"), Checked::Game);
        assert_eq!(says(serde_json::json!({ "n64_region": "E" }), "a.z64"), Checked::Unsure);
        assert_eq!(says(serde_json::json!({ "ids": ["4D5307E6"] }), "a.iso"), Checked::Game);
        assert_eq!(says(serde_json::json!({ "xdvdfs": "default.xex" }), "a.iso"), Checked::Unsure);
        assert_eq!(says(serde_json::json!({ "nup_build_id": "e0f3ccfa" }), "a.nsp"), Checked::Unsure);
        assert_eq!(says(serde_json::json!({ "file": "hopper.dat" }), "a.pkg"), Checked::Unsure);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn nothing_listed_and_archives_are_never_called_right_or_wrong() {
        let d = tmp("unsure");
        fs::write(d.join("a.z64"), rom("BANJO")).unwrap();
        fs::write(d.join("a.zip"), b"PK").unwrap();
        let bare = app(serde_json::json!({ "id": "game", "label": "Your ROM (.z64)" }));
        assert_eq!(check(&bare, &d.join("a.z64")).unwrap(), Checked::Unsure);
        assert_eq!(check(&serde_json::json!({ "id": "g" }), &d.join("a.z64")).unwrap(), Checked::Unsure);
        let dumps = app(serde_json::json!({ "id": "game", "label": "Your ROM (.z64)", "dumps": [{ "name": "USA", "crc32": "00000000" }] }));
        assert_eq!(check(&dumps, &d.join("a.zip")).unwrap(), Checked::Packed);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_compressed_or_incomplete_disc_is_never_called_the_wrong_version() {
        let d = tmp("disc");
        let input = |more: Value| {
            let mut i = serde_json::json!({ "id": "game", "label": "Your disc (.iso or .cue)", "role": "game" });
            i.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            app(i)
        };
        let dumps = |b: &[u8]| input(serde_json::json!({ "dumps": [{ "name": "USA", "crc32": crc(b) }] }));
        let ids = input(serde_json::json!({ "check": { "ids": ["GZLE01"] } }));
        fs::write(d.join("a.chd"), b"MComprHD").unwrap();
        for a in [&dumps(b"disc"), &ids] {
            assert_eq!(check(a, &d.join("a.chd")).unwrap(), Checked::Unsure);
        }
        // So is one an .m3u names, and a .ciso.
        fs::write(d.join("chd.m3u"), "a.chd\n").unwrap();
        fs::write(d.join("a.ciso"), b"CISO").unwrap();
        for f in ["chd.m3u", "a.ciso"] {
            assert_eq!(check(&dumps(b"disc"), &d.join(f)).unwrap(), Checked::Unsure, "{f}");
        }
        // A version listed as a compressed file is still told.
        assert_eq!(check(&dumps(b"MComprHD"), &d.join("a.chd")).unwrap(), Checked::Right { name: "USA".into() });
        // Two data tracks, one of them gone: unsure. A gone music track isn't part of the check.
        fs::write(d.join("1.bin"), b"one").unwrap();
        let cue = |second: &str| format!("FILE \"1.bin\" BINARY\n  TRACK 01 MODE1/2352\nFILE \"2.bin\" BINARY\n  TRACK 02 {second}\n");
        fs::write(d.join("data.cue"), cue("MODE1/2352")).unwrap();
        fs::write(d.join("music.cue"), cue("AUDIO")).unwrap();
        assert_eq!(check(&dumps(b"onetwo"), &d.join("data.cue")).unwrap(), Checked::Unsure);
        assert_eq!(check(&dumps(b"one"), &d.join("music.cue")).unwrap(), Checked::Right { name: "USA".into() });
        fs::write(d.join("2.bin"), b"two").unwrap();
        assert_eq!(check(&dumps(b"onetwo"), &d.join("data.cue")).unwrap(), Checked::Right { name: "USA".into() });
        assert_eq!(check(&dumps(b"other"), &d.join("data.cue")).unwrap(), Checked::Other { names: vec!["USA".into()] });
        // None of its tracks there, and a .gdi and an .m3u with one gone.
        fs::write(d.join("none.cue"), "FILE \"x.bin\" BINARY\n  TRACK 01 MODE1/2352\n").unwrap();
        fs::write(d.join("a.gdi"), "2\n1 0 4 2352 1.bin 0\n2 100 4 2352 x.bin 0\n").unwrap();
        fs::write(d.join("a.m3u"), "data.cue\nnone.cue\n").unwrap();
        // One too big to be a sheet isn't read as the disc.
        fs::write(d.join("big.cue"), vec![b' '; 2 << 20]).unwrap();
        for f in ["none.cue", "a.gdi", "a.m3u", "big.cue"] {
            assert_eq!(check(&dumps(b"onetwo"), &d.join(f)).unwrap(), Checked::Unsure, "{f}");
        }
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_recomp_of_several_games_takes_any_of_theirs() {
        let d = tmp("pack");
        let (one, two) = (rom("ONE"), rom("TWO"));
        fs::write(d.join("two.z64"), &two).unwrap();
        let input = |id: &str, b: &[u8]| serde_json::json!({ "id": id, "label": "ROM (.z64)", "role": "game", "dumps": [{ "name": id, "crc32": crc(b) }] });
        let a = serde_json::json!({ "launcher": { "start": { "program": ["g.exe"] }, "inputs": [input("one", &one), input("two", &two), { "id": "k", "label": "Key", "role": "key" }] } });
        assert_eq!(check(&a, &d.join("two.z64")).unwrap(), Checked::Right { name: "two".into() });
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_kept_as_a_folder_isnt_offered() {
        let root = tmp("folder");
        let x = root.join("Games/Skate 3");
        fs::create_dir_all(&x).unwrap();
        let found = vec![RomFile { path: x, system: "x360".into(), title: "Skate 3".into(), region: String::new(), size: 0 }];
        let cat = serde_json::json!({ "apps": [{ "id": "skate3", "game": "Skate 3", "origin": "x360" }] });
        assert!(copies(&cat, &found, &root, &HashMap::new(), false).is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn nothing_to_look_through_finds_nothing() {
        let root = tmp("none").join("missing");
        assert!(scan_dirs(&root).is_empty());
        assert!(look(&root).is_empty());
    }
}
