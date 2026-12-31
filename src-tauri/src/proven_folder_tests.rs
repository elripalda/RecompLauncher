//! A folder counts as the game only when something in it proves it. Until then no other folder
//! stands in for the one the player picked, and Free Up Space never offers it.

use super::*;

const TITLE: u32 = 0x5841_0989;
const OTHER_TITLE: u32 = 0x4D53_07E6;
const EMPTY: &str = "That folder is empty. Pick the folder with your copy of the game.";

/// The player's drive, with `game` as the launcher's install of the recomp, built from a copy.
struct Shelf {
    dir: PathBuf,
    app: App,
}

impl Shelf {
    fn new(test: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("rl-proven-{test}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let shelf = Shelf { app: tests::app_in(&dir.join("app"), Library::default()), dir };
        shelf.file("game/build/game.pak", b"built");
        shelf
    }

    fn at(&self, path: &str) -> PathBuf {
        self.dir.join(path)
    }

    fn file(&self, path: &str, holds: &[u8]) {
        std::fs::create_dir_all(self.at(path).parent().unwrap()).unwrap();
        std::fs::write(self.at(path), holds).unwrap();
    }

    fn empty(&self, path: &str) {
        std::fs::create_dir_all(self.at(path)).unwrap();
    }

    /// An extracted Xbox 360 game, with a folder of its own files.
    fn x360(&self, path: &str, title: u32) {
        self.file(&format!("{path}/default.xex"), &roms::tests::xex_disc_of(title, 1, 1));
        self.file(&format!("{path}/Media/level.dat"), b"level");
    }

    fn pick(&self, p: &profile::Profile, input: &str, path: &str) -> Result<PathBuf, String> {
        let i = p.inputs.iter().find(|i| i.id == input).unwrap();
        take_pick(&self.app, p, i, &self.set_up_with(&[]), self.at(path))
    }

    fn set_up_with(&self, picks: &[(&str, &str)]) -> Installed {
        let setup_inputs = picks.iter().map(|(id, path)| (id.to_string(), self.at(path))).collect();
        Installed { id: "game".into(), path: self.at("game"), tag: "v1".into(), set_up: "v1".into(), setup_inputs, ..Default::default() }
    }

    /// What Free Up Space offers for a game set up with these.
    fn offered(&self, p: &profile::Profile, picks: &[(&str, &str)]) -> Vec<PathBuf> {
        let g = self.set_up_with(picks);
        let Some(spare) = spare_copy(&g, p, std::slice::from_ref(&g)) else { return vec![] };
        std::iter::once(spare.path).chain(spare.more).collect()
    }
}

impl Drop for Shelf {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// A recomp whose setup keeps what it needs from the copy: a folder, or a file of any type.
fn recomp(check: Value) -> profile::Profile {
    serde_json::from_value(json!({
        "format": 1,
        "inputs": [
            { "id": "game", "role": "game", "label": "Your game", "formats": [{ "type": "folder" }, { "type": "file" }], "check": check },
            { "id": "dlc", "role": "dlc", "label": "DLC", "optional": true, "formats": [{ "type": "folder" }, { "type": "file" }], "check": { "ids": ["58410989"] } }
        ],
        "prepare": { "program": ["builder"], "args": ["--game={input:game}", "--dlc={input:dlc}"], "done": ["{install}/build/game.pak"], "keeps_copy": true },
        "folders": { "game": [{ "path": "{install}/build" }] },
        "start": { "program": ["game"] }
    }))
    .unwrap()
}

fn by_id() -> profile::Profile {
    recomp(json!({ "ids": ["58410989"] }))
}

fn by_file() -> profile::Profile {
    recomp(json!({ "file": "hopper.dat" }))
}

fn unchecked() -> profile::Profile {
    recomp(json!({}))
}

fn is_another_game(said: Result<PathBuf, String>) {
    assert_eq!(said, Err("That folder is a different game (its ID is 4D5307E6).".into()));
}

#[test]
fn an_empty_folder_isnt_swapped_for_the_folder_full_of_files_around_it() {
    let s = Shelf::new("empty");
    s.file("Downloads/invoice.dat", b"mine");
    s.empty("Downloads/empty");
    for p in [by_id(), unchecked()] {
        assert_eq!(s.pick(&p, "game", "Downloads/empty"), Err(EMPTY.into()));
    }
}

#[test]
fn an_empty_folder_beside_the_real_game_is_still_empty() {
    let s = Shelf::new("beside");
    s.x360("Games/Hopper", TITLE);
    s.empty("Games/empty");
    assert_eq!(s.pick(&by_id(), "game", "Games/empty"), Err(EMPTY.into()));
}

#[test]
fn a_folder_named_like_the_required_file_doesnt_pass_setup() {
    let s = Shelf::new("required-dir");
    s.empty("Hopper/default.xex");
    let p = recomp(json!({ "file": "default.xex", "ids": ["58410989"] }));
    assert!(s.pick(&p, "game", "Hopper").is_err());
}

#[test]
fn the_required_file_can_be_in_another_letter_case() {
    let s = Shelf::new("required-case");
    s.file("Hopper/Hopper.DAT", b"game");
    assert_eq!(s.pick(&by_file(), "game", "Hopper"), Ok(s.at("Hopper")));
}

#[test]
fn a_folder_inside_the_game_gives_the_game_by_its_file() {
    let s = Shelf::new("deep-file");
    s.file("Hopper/hopper.dat", b"game");
    s.file("Hopper/Media/level.dat", b"level");
    assert_eq!(s.pick(&by_file(), "game", "Hopper/Media"), Ok(s.at("Hopper")));
}

#[test]
fn a_folder_inside_the_game_gives_the_game_by_its_id() {
    let s = Shelf::new("deep-id");
    s.x360("Hopper", TITLE);
    assert_eq!(s.pick(&by_id(), "game", "Hopper/Media"), Ok(s.at("Hopper")));
}

#[test]
fn an_empty_folder_inside_the_game_gives_the_game() {
    let s = Shelf::new("deep-empty");
    s.x360("Hopper", TITLE);
    s.empty("Hopper/empty");
    assert_eq!(s.pick(&by_id(), "game", "Hopper/empty"), Ok(s.at("Hopper")));
}

#[test]
fn only_one_folder_up_is_looked_at() {
    let s = Shelf::new("two-up");
    s.x360("Hopper", TITLE);
    s.file("Hopper/Media/sound/one.dat", b"sound");
    assert_eq!(s.pick(&by_id(), "game", "Hopper/Media/sound"), Ok(s.at("Hopper/Media/sound")));
}

#[test]
fn a_dlc_folder_inside_the_game_isnt_swapped_for_the_game() {
    let s = Shelf::new("dlc-inside");
    s.x360("Hopper", TITLE);
    assert_eq!(s.pick(&by_id(), "dlc", "Hopper/Media"), Ok(s.at("Hopper/Media")));
}

#[test]
fn another_games_folder_is_refused_with_its_id() {
    let s = Shelf::new("another");
    s.x360("Skyracer", OTHER_TITLE);
    s.file("invoice.dat", b"mine");
    is_another_game(s.pick(&by_id(), "game", "Skyracer"));
}

/// The game takes a file of any type, so one in the other game's folder would pass.
#[test]
fn a_file_in_another_games_folder_isnt_taken() {
    let s = Shelf::new("another-file");
    s.x360("Skyracer", OTHER_TITLE);
    s.file("Skyracer/0123456789ABCDEF", b"a package");
    is_another_game(s.pick(&by_id(), "game", "Skyracer"));
}

#[test]
fn the_folder_around_the_game_gives_the_game() {
    let s = Shelf::new("around");
    s.file("My Games/Hopper/hopper.dat", b"game");
    assert_eq!(s.pick(&by_file(), "game", "My Games"), Ok(s.at("My Games/Hopper")));
}

/// A game on several discs can be given as the folder around them all.
#[test]
fn a_folder_that_passes_is_kept_with_the_game_inside_it() {
    let s = Shelf::new("discs");
    s.x360("Hopper/Disc 1", TITLE);
    s.x360("Hopper/Disc 2", TITLE);
    assert_eq!(s.pick(&by_id(), "game", "Hopper"), Ok(s.at("Hopper")));
}

fn zip(s: &Shelf, path: &str, files: &[(&str, Vec<u8>)]) {
    use std::io::Write;
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, holds) in files {
        z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(holds).unwrap();
    }
    s.file(path, &z.finish().unwrap().into_inner());
}

#[test]
fn an_archive_with_another_game_in_it_gives_nothing() {
    let s = Shelf::new("zip-another");
    let xex = roms::tests::xex_disc_of(OTHER_TITLE, 1, 1);
    zip(&s, "mine/Skyracer.zip", &[("default.xex", xex), ("Media/level.dat", b"level".to_vec())]);
    let said = s.pick(&by_id(), "game", "mine/Skyracer.zip").unwrap_err();
    assert!(said.contains("the game isn't in it"), "{said}");
}

#[test]
fn an_archive_with_the_game_in_a_folder_gives_that_folder() {
    let s = Shelf::new("zip-game");
    zip(&s, "mine/Backup.zip", &[("Hopper/hopper.dat", b"game".to_vec()), ("notes.txt", b"mine".to_vec())]);
    assert_eq!(s.pick(&by_file(), "game", "mine/Backup.zip"), Ok(s.at("mine/Backup/Hopper")));
}

#[test]
fn free_up_space_offers_a_folder_proven_by_its_id() {
    let s = Shelf::new("free-id");
    s.x360("Hopper", TITLE);
    assert_eq!(s.offered(&by_id(), &[("game", "Hopper")]), [s.at("Hopper")]);
}

#[test]
fn a_directory_named_like_the_required_file_doesnt_prove_the_game_for_free_up_space() {
    let s = Shelf::new("free-dir");
    s.file("Hopper/HOPPER.DAT/part.bin", b"mine");
    assert!(s.offered(&by_file(), &[("game", "Hopper")]).is_empty());
}

#[test]
fn free_up_space_offers_a_folder_proven_by_its_file() {
    let s = Shelf::new("free-file");
    s.file("Hopper/hopper.dat", b"game");
    assert_eq!(s.offered(&by_file(), &[("game", "Hopper")]), [s.at("Hopper")]);
}

/// As an older launcher recorded it: the folder around the empty one that was picked.
#[test]
fn free_up_space_never_offers_a_folder_nothing_proves() {
    let s = Shelf::new("free-unproven");
    s.file("Downloads/invoice.dat", b"mine");
    for p in [by_id(), unchecked()] {
        assert!(s.offered(&p, &[("game", "Downloads")]).is_empty());
    }
}

/// Picked with Change, and the setup step ended well without looking at it.
#[test]
fn free_up_space_never_offers_another_games_folder() {
    let s = Shelf::new("free-another");
    s.x360("Skyracer", OTHER_TITLE);
    assert!(s.offered(&by_id(), &[("game", "Skyracer")]).is_empty());
}

#[test]
fn free_up_space_stops_offering_a_folder_the_game_is_gone_from() {
    let s = Shelf::new("free-gone");
    s.x360("Hopper", TITLE);
    std::fs::remove_file(s.at("Hopper/default.xex")).unwrap();
    assert!(s.offered(&by_id(), &[("game", "Hopper")]).is_empty());
}

#[test]
fn free_up_space_still_offers_a_file_beside_an_unproven_folder() {
    let s = Shelf::new("free-file-beside");
    s.file("Hopper.pkg", b"game");
    s.file("Extras/level.dat", b"level");
    assert_eq!(s.offered(&unchecked(), &[("game", "Hopper.pkg"), ("dlc", "Extras")]), [s.at("Hopper.pkg")]);
}

#[test]
fn free_up_space_offers_the_game_and_leaves_an_unproven_dlc_folder() {
    let s = Shelf::new("free-dlc");
    s.x360("Hopper", TITLE);
    s.file("Extras/level.dat", b"level");
    assert_eq!(s.offered(&by_id(), &[("game", "Hopper"), ("dlc", "Extras")]), [s.at("Hopper")]);
}

/// Whether the game's folder may go when `kept` is one of the player's own folders.
fn can_go_beside(test: &str, kept: &str) -> bool {
    let s = Shelf::new(test);
    s.x360("home/Hopper", TITLE);
    s.empty(kept);
    folder_can_go(&by_id().main_copy().unwrap(), &s.at("home/Hopper"), &[s.at(kept)])
}

#[test]
fn a_game_in_downloads_can_go() {
    assert!(can_go_beside("in-downloads", "home"));
}

#[test]
fn a_game_unpacked_loose_into_downloads_cant_go() {
    assert!(!can_go_beside("loose", "home/Hopper"));
}

#[test]
fn a_game_folder_around_documents_cant_go() {
    assert!(!can_go_beside("around-documents", "home/Hopper/Documents"));
}

/// Free Up Space in the prefix that Windows games share on Linux.
fn can_go_in_the_prefix(test: &str, folder: &str) -> bool {
    let s = Shelf::new(test);
    s.x360(folder, TITLE);
    folder_can_go(&by_id().main_copy().unwrap(), &s.at(folder), &proton::shared_folders_in(&s.at("proton")))
}

#[test]
fn a_game_in_the_prefixs_documents_can_go() {
    assert!(can_go_in_the_prefix("prefix-game", "proton/pfx/drive_c/users/steamuser/Documents/Hopper"));
}

#[test]
fn a_game_unpacked_loose_into_the_prefixs_documents_cant_go() {
    assert!(!can_go_in_the_prefix("prefix-loose", "proton/pfx/drive_c/users/steamuser/Documents"));
}

#[cfg(unix)]
#[test]
fn a_link_to_downloads_counts_as_downloads() {
    let s = Shelf::new("link");
    s.empty("other-drive");
    std::os::unix::fs::symlink(s.at("other-drive"), s.at("Downloads")).unwrap();
    assert!(holds_one_of(&s.at("other-drive"), &[s.at("Downloads")]));
}

/// The files behind the link would stay, but the player's Documents would lead nowhere.
#[cfg(unix)]
#[test]
fn a_folder_around_the_link_to_documents_counts_too() {
    let s = Shelf::new("link-inside");
    s.empty("other-drive");
    s.empty("Hopper");
    std::os::unix::fs::symlink(s.at("other-drive"), s.at("Hopper/Documents")).unwrap();
    assert!(holds_one_of(&s.at("Hopper"), &[s.at("Hopper/Documents")]));
}

#[test]
fn a_whole_drive_cant_go() {
    let drive = std::env::temp_dir().ancestors().last().unwrap().to_path_buf();
    assert!(holds_one_of(&drive, &[]));
}

#[test]
fn the_home_folder_and_downloads_in_it_are_the_players() {
    let Some(home) = dirs::home_dir() else { return };
    let kept = players_folders();
    assert!(kept.contains(&home) && kept.contains(&home.join("Downloads")));
}

/// Every PS4 game has an eboot.bin: with IDs listed, the ID decides.
#[test]
fn a_file_every_game_has_proves_nothing_when_ids_are_listed() {
    let s = Shelf::new("common");
    s.file("Unknown/eboot.bin", b"");
    let need = recomp(json!({ "file": "eboot.bin", "ids": ["CUSA00242"] })).main_copy().unwrap();
    assert!(profile::check_copy(&need, &s.at("Unknown")).is_ok());
    assert!(!need.proves(&s.at("Unknown")));
}

#[test]
fn a_file_every_game_has_is_enough_when_its_all_there_is() {
    let s = Shelf::new("common-only");
    s.file("Hopper/default.xbe", b"XBEH");
    let need = recomp(json!({ "file": "default.xbe" })).main_copy().unwrap();
    assert!(need.proves(&s.at("Hopper")));
}
