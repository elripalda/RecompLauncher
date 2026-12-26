//! Android: a game's finished download, kept while Android asks the player about it and writes the
//! app. The launcher can be closed at any point of that (Android frees its memory while its own
//! installer is in front): the download is still there for the next Get, and an install Android
//! finished meanwhile is noticed the next time the Library follows the device.
//!
//! Only the notes and the files are here, so they're tested on every system; `android.rs` asks
//! Android and changes the Library.

#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use crate::library;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// What's kept of a download: which file, from which release, and what Android was asked.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Kept {
    #[serde(default)]
    pub id: String,
    pub asset: String,
    pub tag: String,
    pub file: PathBuf,
    pub sha256: String,
    pub verified: bool,
    #[serde(default)]
    pub size: u64,
    /// The release's version as the Library shows it, and whether the player picked that release over
    /// the one updates go to (`Installed::pinned`).
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub picked: bool,
    /// The app in the file, and when Android was asked to install it (milliseconds, the phone's clock).
    #[serde(default)]
    pub pkg: String,
    #[serde(default)]
    pub version_code: i64,
    #[serde(default)]
    pub asked: u64,
}

/// An installed app, as Android has it: its version code and when it was last installed or updated
/// (milliseconds, the phone's clock).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OnDevice {
    pub version_code: i64,
    pub updated: u64,
}

fn note(cache: &Path, id: &str) -> PathBuf {
    cache.join(format!("{}.kept.json", library::folder_name(id)))
}

pub fn keep(cache: &Path, k: &Kept) {
    if let Ok(j) = serde_json::to_vec(k) {
        let _ = std::fs::write(note(cache, &k.id), j);
    }
}

/// The player said no at Android's question: the download stays for the next Get, but an install of
/// the game from now on isn't this one.
pub fn called_off(cache: &Path, id: &str) {
    if let Some(k) = read(&note(cache, id)) {
        keep(cache, &Kept { asked: 0, ..k });
    }
}

/// Lets go of a game's kept download, the file with it.
pub fn drop(cache: &Path, id: &str) {
    let n = note(cache, id);
    if let Some(k) = read(&n) {
        if k.file.starts_with(cache) {
            let _ = std::fs::remove_file(&k.file);
        }
    }
    let _ = std::fs::remove_file(n);
}

/// Lets go of this very download: one kept for the game since (asked again, then cancelled) stays.
pub fn release(cache: &Path, k: &Kept) {
    if read(&note(cache, &k.id)).as_ref() == Some(k) {
        drop(cache, &k.id);
    }
}

fn read(note: &Path) -> Option<Kept> {
    serde_json::from_slice(&std::fs::read(note).ok()?).ok()
}

/// The kept download for this release's file, if it's still whole and still that file: a release
/// that's built again under the same name (a nightly) has another checksum. One that isn't is let
/// go of. The install checks it against the list again, as it does a fresh one.
pub fn find(cache: &Path, id: &str, asset: &crate::assets::Asset, tag: &str) -> Option<Kept> {
    let k = read(&note(cache, id))?;
    let same_sum = asset.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")).is_none_or(|d| d.eq_ignore_ascii_case(&k.sha256));
    let whole = std::fs::metadata(&k.file).map(|m| asset.size == 0 || m.len() == asset.size).unwrap_or(false);
    if k.asset == asset.name && crate::same_tag(&k.tag, tag) && k.file.starts_with(cache) && same_sum && whole {
        return Some(k);
    }
    drop(cache, id);
    None
}

/// Every download Android was asked to install and the launcher never heard about again.
pub fn waiting(cache: &Path) -> Vec<Kept> {
    let files = std::fs::read_dir(cache).into_iter().flatten().flatten().map(|e| e.path());
    files.filter(|p| p.to_string_lossy().ends_with(".kept.json")).filter_map(|p| read(&p)).filter(|k| !k.id.is_empty() && !k.pkg.is_empty() && k.asked > 0).collect()
}

/// Whether Android installed it after all. The version code alone doesn't say: many games never
/// change theirs, so the app also has to have been installed or updated since Android was asked.
pub fn landed(k: &Kept, now: Option<OnDevice>) -> bool {
    now.is_some_and(|d| d.version_code == k.version_code && d.updated >= k.asked)
}

/// The Library's records take what Android installed without the launcher. Gives the games that did:
/// their downloads can go once the Library is saved. One the Library doesn't have yet waits for the
/// next look, and one that's being installed again (`busy`) is that install's.
pub fn settle(waiting: &[Kept], on_device: impl Fn(&str) -> Option<OnDevice>, busy: impl Fn(&str) -> bool, installed: &mut BTreeMap<String, library::Installed>) -> Vec<Kept> {
    let mut done = Vec::new();
    for k in waiting.iter().filter(|k| landed(k, on_device(&k.pkg)) && !busy(&k.id)) {
        if let Some(g) = installed.get_mut(&k.id) {
            into_record(k, g);
            done.push(k.clone());
        }
    }
    done
}

/// The Library's record of a game, for the release Android installed. What the player has for the
/// game (play time, its settings) stays.
pub fn into_record(k: &Kept, g: &mut library::Installed) {
    g.tag = k.tag.clone();
    g.version = k.version.clone();
    g.pinned = k.picked;
    g.asset = k.asset.clone();
    g.size = k.size;
    g.sha256 = k.sha256.clone();
    g.verified = k.verified;
    g.updated_at = library::now();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::Asset;
    use std::fs;

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-kept-apk-{n}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn kept(cache: &Path, id: &str) -> Kept {
        let file = cache.join(format!("{id}.apk"));
        fs::write(&file, b"the whole game").unwrap();
        Kept { id: id.into(), asset: "game.apk".into(), tag: "v1.2".into(), file, sha256: "ab12".into(), verified: true, size: 14, version: "1.2".into(), picked: false, pkg: "org.game".into(), version_code: 3, asked: 5_000 }
    }

    fn asset(size: u64, sum: Option<&str>) -> Asset {
        Asset { name: "game.apk".into(), size, digest: sum.map(|s| format!("sha256:{s}")), browser_download_url: String::new(), url: None }
    }

    #[test]
    fn a_kept_download_is_used_again_while_its_still_that_file() {
        let d = tmp("find");
        let k = kept(&d, "game");
        keep(&d, &k);
        assert_eq!(find(&d, "game", &asset(14, Some("AB12")), "v1.2"), Some(k.clone()));
        // A release without a checksum: its name, tag and size say.
        assert_eq!(find(&d, "game", &asset(14, None), "v1.2"), Some(k));
        assert_eq!(find(&d, "other", &asset(14, None), "v1.2"), None);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn one_that_isnt_that_file_anymore_is_let_go_of() {
        for (n, a, tag) in [("tag", asset(14, None), "v1.3"), ("size", asset(15, None), "v1.2"), ("sum", asset(14, Some("ffff")), "v1.2")] {
            let d = tmp(n);
            let k = kept(&d, "game");
            keep(&d, &k);
            assert_eq!(find(&d, "game", &a, tag), None, "{n}");
            assert!(!k.file.exists(), "{n}");
            assert!(waiting(&d).is_empty(), "{n}");
            let _ = fs::remove_dir_all(&d);
        }
    }

    #[test]
    fn a_file_outside_the_cache_is_never_used_or_removed() {
        let (d, out) = (tmp("in"), tmp("out"));
        let mut k = kept(&out, "game");
        k.id = "game".into();
        keep(&d, &k);
        assert_eq!(find(&d, "game", &asset(14, None), "v1.2"), None);
        assert!(k.file.exists());
        let _ = fs::remove_dir_all(&d);
        let _ = fs::remove_dir_all(&out);
    }

    #[test]
    fn a_note_from_an_older_launcher_still_gives_its_download() {
        let d = tmp("older");
        let k = kept(&d, "game");
        let old = serde_json::json!({ "asset": k.asset, "tag": k.tag, "file": k.file, "sha256": k.sha256, "verified": true });
        fs::write(note(&d, "game"), old.to_string()).unwrap();
        assert!(find(&d, "game", &asset(14, None), "v1.2").is_some());
        // It never said what Android was asked, so nothing is guessed from it.
        assert!(waiting(&d).is_empty());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn an_install_finished_without_the_launcher_is_noticed() {
        let d = tmp("landed");
        let k = kept(&d, "game");
        keep(&d, &k);
        assert_eq!(waiting(&d), vec![k.clone()]);
        let app = |version_code, updated| Some(OnDevice { version_code, updated });
        assert!(landed(&k, app(3, 6_000)));
        // The version that was there before, with the same code: Android wasn't told yes.
        assert!(!landed(&k, app(3, 4_000)));
        assert!(!landed(&k, app(2, 6_000)));
        assert!(!landed(&k, None));
        drop(&d, "game");
        assert!(waiting(&d).is_empty() && !k.file.exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_cancelled_one_keeps_its_download_and_a_later_install_isnt_it() {
        let d = tmp("called-off");
        let k = kept(&d, "game");
        keep(&d, &k);
        called_off(&d, "game");
        assert!(waiting(&d).is_empty());
        assert_eq!(find(&d, "game", &asset(14, None), "v1.2").map(|k| k.file), Some(k.file));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn only_a_game_in_the_library_that_nothing_else_installs_is_settled() {
        let d = tmp("settle");
        let ks: Vec<Kept> = ["done", "new", "busy", "no"].iter().map(|id| Kept { pkg: format!("org.{id}"), ..kept(&d, id) }).collect();
        let mut lib: BTreeMap<String, library::Installed> = ["done", "busy", "no"].iter().map(|id| (id.to_string(), library::Installed { tag: "v1.1".into(), ..Default::default() })).collect();
        let on_device = |pkg: &str| Some(OnDevice { version_code: 3, updated: if pkg == "org.no" { 4_000 } else { 6_000 } });
        assert_eq!(settle(&ks, on_device, |id| id == "busy", &mut lib), [ks[0].clone()]);
        assert_eq!((lib["done"].tag.as_str(), lib["busy"].tag.as_str(), lib["no"].tag.as_str()), ("v1.2", "v1.1", "v1.1"));
        assert!(!lib.contains_key("new"));
        // The downloads stay until the Library is saved.
        assert!(ks.iter().all(|k| k.file.exists()));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn only_the_settled_download_is_released() {
        let d = tmp("release");
        let k = kept(&d, "game");
        keep(&d, &k);
        called_off(&d, "game");
        release(&d, &k);
        assert!(k.file.exists());
        keep(&d, &k);
        release(&d, &k);
        assert!(!k.file.exists() && waiting(&d).is_empty());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn the_record_takes_the_new_release_and_keeps_whats_the_players() {
        let d = tmp("record");
        let k = kept(&d, "game");
        let mut g = library::Installed { id: "game".into(), tag: "v1.1".into(), version: "1.1".into(), played_secs: 90, installed_at: 7, ..Default::default() };
        into_record(&k, &mut g);
        assert_eq!((g.tag.as_str(), g.version.as_str(), g.sha256.as_str(), g.verified, g.size), ("v1.2", "1.2", "ab12", true, 14));
        assert_eq!((g.played_secs, g.installed_at), (90, 7));
        let _ = fs::remove_dir_all(&d);
    }
}
