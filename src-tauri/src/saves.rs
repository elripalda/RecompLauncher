//! Save backups. Where each game keeps its saves (the player picked it, or the developer's
//! recomplauncher.json says, or the catalog does; nothing is guessed), a copy after every session
//! (the newest ten on this PC), and putting one back.
//!
//! A copy is a zip: the files under `<n>/<path>` for the n-th save place, and `rlsave.json` saying
//! what the places were (as `{local}/Game/saves`, not this PC's own path, so a copy made on one PC
//! goes to the right place on another), each file's checksum, and a checksum of the whole set.

use crate::library::Installed;
use crate::Error;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// The newest copies kept on this PC, per game.
pub const KEEP: usize = 10;
/// Nothing bigger than this is a save (it's a disc image, a video, a mod pack).
const MAX_FILE: u64 = 64 * 1024 * 1024;
/// No save place is bigger than this.
const SPOT_MAX: u64 = 1024 * 1024 * 1024;
/// More saves than this in a save place means it isn't one.
const MAX_FILES: usize = 20_000;
/// Entries and seconds a save place may take to look through before it counts as too big.
const WALK_MAX: usize = 250_000;
const WALK_SECS: u64 = 20;
/// Never in a save copy, as well as every ROM and disc file (roms::is_rom_type): game files,
/// programs, archives, logs.
const NOT_SAVES: [&str; 20] = [
    ".cso", ".wad", ".xex", ".xbe", ".elf", ".rpx", ".exe", ".dll", ".so", ".pdb", ".msi", ".zip", ".7z", ".rar", ".appimage",
    ".log", ".tmp", ".dmp", ".mp4", ".mkv",
];
/// Amiga and Famicom disks: ROM files too, but their games write their saves on them.
const DISKS_WITH_SAVES: [&str; 3] = ["adf", "hdf", "fds"];
/// Folders that are never saves: a game's caches (`{data}/cache`) and temp folders, and the
/// launcher's own work folders in a game's folder (its setup temp folder, the old release an update
/// sets aside), which a save place around them would otherwise take in.
const NOT_SAVE_DIRS: [&str; 19] = [
    "mods", "shadercache", "shader_cache", "shaders", "cache", "caches", "logs", "log", "crashdumps", "dumps", "screenshots", ".backups",
    "texture_packs", "textures", "packs", "temp", "tmp", crate::setup_temp::FOLDER, ".recomplauncher-game-update",
];

/// A place a game keeps its saves.
#[derive(Debug, Clone, Serialize)]
pub struct Spot {
    /// As written: `{local}/Zelda64Recompiled/saves`, `{install}/save/*.sav`.
    pub template: String,
    /// "player", "developer" or "catalog" (and "copy" for the places a copy itself names).
    pub from: &'static str,
}

/// Where a game's saves are: the developer's file, else the catalog, else the player's folders.
/// A folder the developer or RecompLauncher named is the right one (the launcher never moves where
/// a game saves, it only reads that folder), so a folder the player picked before one was named
/// isn't used anymore. Empty when nobody says: the launcher doesn't know where this game saves.
pub fn spots(dev: &[String], catalog: &[String], g: &Installed) -> Vec<Spot> {
    let list = |v: &[String], from: &'static str| v.iter().filter(|t| !t.trim().is_empty()).map(|t| Spot { template: no_slash(t.trim()).to_string(), from }).collect::<Vec<_>>();
    let named = list(dev, "developer");
    if !named.is_empty() {
        return named;
    }
    let ours = list(catalog, "catalog");
    if !ours.is_empty() {
        return ours;
    }
    // The player's own folders: one, or several (a launcher with more than one game in it). Not a
    // guess (the whole game folder, or files it was seen writing): that backed up caches and build
    // folders as saves, and could put the wrong files back.
    let mut mine: Vec<String> = vec![];
    for t in g.save_place.iter().chain(g.more_save_places.iter()).map(|t| t.trim()).filter(|t| !t.is_empty()) {
        if !mine.iter().any(|m| m == t) {
            mine.push(t.to_string());
        }
    }
    mine.into_iter().map(|template| Spot { template, from: "player" }).collect()
}

/// A save place without the slash at its end, which only says that the launcher makes the folder: copies
/// know a place by its text, and it's the same place with and without.
pub(crate) fn no_slash(t: &str) -> &str {
    if t.starts_with('{') { t.trim_end_matches('/') } else { t }
}

/// Makes the save folders of a game about to start, those written with a slash at their end: some
/// programs save only in a folder that's there. Only in the game's own folder. One that can't be made
/// doesn't keep the game from starting.
pub fn make_folders<'a>(places: impl Iterator<Item = &'a String>, g: &Installed) {
    let ours = |t: &&str| (t.starts_with("{install}/") || t.starts_with("{data}/")) && !t.contains('*') && !crate::profile::climbs(t);
    for place in places.map(|t| t.trim()).filter(|t| t.ends_with('/')).filter(ours) {
        let _ = fs::create_dir_all(resolve_for(place, g));
    }
}

/// The player may put their own folder in place of the one the developer or RecompLauncher named
/// (a recomplauncher.json that names an old folder) only for a game they set up themselves: Easy
/// Setup is hands-off. Only over one named folder: restore matches a copy's folders by position,
/// so one folder standing in for several would put files in the wrong place.
pub fn can_override(named: &[Spot], sets_up: bool) -> bool {
    let [one] = named else { return false };
    sets_up && matches!(one.from, "developer" | "catalog")
}

/// The game's save places with the player's override (`over`) in place of the named folder, when
/// `can_override` allows it. A "player" place: it's the player's folder, and restore and sharing
/// treat it as one.
pub fn with_override(named: Vec<Spot>, over: Option<&str>, sets_up: bool) -> Vec<Spot> {
    let Some(over) = over.map(str::trim).filter(|t| !t.is_empty()) else { return named };
    if !can_override(&named, sets_up) {
        return named;
    }
    vec![Spot { template: over.to_string(), from: "player" }]
}

/// The player's save folders with `dir` added to `now` (the ones it has): refused when it's one of
/// them already, or inside one or around one (its files would be in two places).
pub fn add_place(now: &[String], dir: &Path, g: &Installed) -> Result<Vec<String>, String> {
    let t = templatize_for(dir, g);
    let new = resolve_for(&t, g);
    for old in now {
        let o = resolve_for(old, g);
        if *old == t || o == new {
            return Err("That folder is already one of its save folders.".into());
        }
        if new.starts_with(&o) || o.starts_with(&new) {
            return Err("That folder is inside one of its save folders, or holds one. Pick folders side by side.".into());
        }
    }
    let mut out = now.to_vec();
    out.push(t);
    Ok(out)
}

/// Android: the phone's shared storage (the folder a file manager opens at, `/storage/emulated/0`),
/// known once the player has allowed All files access. None on a PC, and on a phone without it.
static STORAGE: std::sync::RwLock<Option<PathBuf>> = std::sync::RwLock::new(None);

pub fn set_storage(p: Option<PathBuf>) {
    *STORAGE.write().unwrap_or_else(|e| e.into_inner()) = p.filter(|p| p.is_absolute());
}

pub fn storage() -> Option<PathBuf> {
    STORAGE.read().unwrap_or_else(|e| e.into_inner()).clone()
}

/// A save place an Android build can have: in shared storage, nowhere above it, and not in
/// `Android/data` or `obb`, which Android keeps from other apps. The website checks the same.
pub fn storage_place_ok(t: &str) -> bool {
    let Some(rest) = t.strip_prefix("{storage}/") else { return false };
    let parts: Vec<&str> = rest.split('/').collect();
    let hidden = parts.len() >= 2 && parts[0].eq_ignore_ascii_case("android") && (parts[1].eq_ignore_ascii_case("data") || parts[1].eq_ignore_ascii_case("obb"));
    !rest.is_empty() && !hidden && !rest.contains('{') && !rest.contains('\\') && parts.iter().all(|p| !p.is_empty() && *p != "." && *p != "..")
}

/// `{storage}` in a template, as `root`. Left as it is without one: no such folder exists, so it's
/// never read as a place with no saves in it (the caller asks for access first).
fn fill_storage(t: &str, root: Option<&Path>) -> String {
    match (t.strip_prefix("{storage}"), root) {
        (Some(rest), Some(r)) => format!("{}{rest}", r.to_string_lossy().trim_end_matches('/')),
        _ => t.to_string(),
    }
}

/// A template on this PC, for a game in `install` (`user`: see `prefix_user`).
pub fn resolve(template: &str, install: &Path, user: Option<&Path>) -> PathBuf {
    if let Some(rest) = template.strip_prefix("{door}") {
        return door_copy(install, rest);
    }
    let t = fill_storage(template, storage().as_deref());
    let p = crate::profile::path_in(&t, install, user);
    if cfg!(windows) { PathBuf::from(p.to_string_lossy().replace('/', "\\")) } else { p }
}

/// Where the launcher keeps its copy of a game's saves that it reaches through the game's save door
/// (door.rs): in the game's folder in the launcher's own storage, one folder per save folder.
fn door_copy(install: &Path, rest: &str) -> PathBuf {
    let mut p = install.join(".savedoor");
    for part in rest.split('/').filter(|x| !x.is_empty()) {
        p.push(part);
    }
    p
}

/// A Windows game on Linux, started through Proton (or Wine): its AppData and Documents are the
/// prefix's, not Linux's. The one answer for everything of a game: its saves, settings, logs and mods.
fn in_prefix(g: &Installed) -> bool {
    let windows_program = g.exe.as_ref().is_some_and(|e| crate::profile::plays_through_proton(&g.path.join(e)));
    !cfg!(windows) && (g.proton || windows_program)
}

/// The Windows user folder in the prefix that such a game keeps its files in. None for a game that
/// uses this PC's own folders. This looks for the Protons on this PC, so it's asked once for a
/// game's setup file and handed along, not for every path in it.
pub fn prefix_user(g: &Installed) -> Option<PathBuf> {
    in_prefix(g).then(crate::proton::windows_user).flatten()
}

/// Windows' own folders, as they are under a Windows user folder. Documents written the long way
/// comes before {home}: a new Wine prefix has it somewhere else (proton::documents_in).
const WIN_PLACES: [(&str, &str); 6] = [("{appdata}", "AppData/Roaming"), ("{local}", "AppData/Local"), ("{config}", "AppData/Roaming"), ("{documents}", "Documents"), ("{home}/Documents", "Documents"), ("{home}", "")];

/// Whether a template names one of them.
pub fn names_user_folder(t: &str) -> bool {
    WIN_PLACES.iter().any(|(k, _)| t.contains(k))
}

/// Each of them in the prefix's Windows user folder (`user`).
pub fn prefix_folders(user: &Path) -> [(&'static str, PathBuf); 6] {
    let at = |sub: &str| match sub {
        "" => user.to_path_buf(),
        "Documents" => crate::proton::documents_in(user, crate::profile::documents()),
        _ => user.join(sub),
    };
    WIN_PLACES.map(|(k, sub)| (k, at(sub)))
}

/// A template on this PC, for this game: the same place on Windows and in the Proton prefix on
/// Linux for a Windows game, so cloud saves go between a Windows PC and a Linux handheld.
pub fn resolve_for(template: &str, g: &Installed) -> PathBuf {
    resolve(template, &g.path, prefix_user(g).as_deref())
}

/// This PC's path as a template, for this game (see `resolve_for`).
pub fn templatize_for(p: &Path, g: &Installed) -> String {
    templatize(p, &g.path, prefix_user(g).as_deref())
}

/// This PC's path as a template that works on any PC: `C:\Users\Ruben\AppData\Local\X` -> `{local}/X`.
pub fn templatize(p: &Path, install: &Path, user: Option<&Path>) -> String {
    let user = user.filter(|_| !p.starts_with(install));
    for (k, base) in user.into_iter().flat_map(prefix_folders) {
        if let Ok(rest) = p.strip_prefix(&base) {
            let r = rest.to_string_lossy().replace('\\', "/");
            return if r.is_empty() { k.to_string() } else { format!("{k}/{r}") };
        }
    }
    // `{data}` before `{install}`: it's inside it, and the narrower name is the one the game uses.
    let bases: Vec<(&str, Option<PathBuf>)> = vec![
        // Android only: a game's folder in the phone's shared storage.
        ("{storage}", storage()),
        ("{data}", Some(crate::profile::data_dir(install))),
        ("{install}", Some(install.to_path_buf())),
        ("{local}", dirs::data_local_dir()),
        ("{config}", dirs::config_dir()),
        ("{documents}", crate::profile::documents()),
        ("{home}", dirs::home_dir()),
    ];
    for (name, base) in bases {
        let Some(b) = base else { continue };
        if user.is_some_and(|u| names_user_folder(name) && crate::same_file(&resolve(name, install, Some(u))) != crate::same_file(&b)) {
            continue; // for this game the name means the prefix's folder, not this one
        }
        if let Ok(rest) = p.strip_prefix(&b) {
            let r = rest.to_string_lossy().replace('\\', "/");
            return if r.is_empty() { name.to_string() } else { format!("{name}/{r}") };
        }
    }
    p.to_string_lossy().replace('\\', "/")
}

fn lower(p: &Path) -> String {
    p.to_string_lossy().to_lowercase()
}

/// A .bin bigger than this is a disc image's track, not a save (Xbox and many PC ports keep saves
/// in small .bin files).
const BIN_SAVE_MAX: u64 = 16 * 1024 * 1024;

/// A folder with programs in it (a runtime a game downloads on its first start, like Java or
/// Python, or its own tools): never a save place, even when the game writes small files there.
pub fn holds_programs(dir: &Path) -> bool {
    programs_in(dir).unwrap_or(false)
}

/// Whether `dir` has programs in it, or None when it holds too much to look through (a home
/// folder, a drive). holds_programs takes that as no; a folder the player picks doesn't.
fn programs_in(dir: &Path) -> Option<bool> {
    programs_within(dir, 4000)
}

/// programs_in, looking at no more than `most` entries.
fn programs_within(dir: &Path, most: usize) -> Option<bool> {
    const PROGRAMS: [&str; 7] = [".exe", ".dll", ".so", ".dylib", ".jar", ".jmod", ".pyd"];
    let mut stack = vec![(dir.to_path_buf(), 0usize)];
    let mut seen = 0usize;
    while let Some((d, depth)) = stack.pop() {
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            seen += 1;
            if seen > most {
                return None;
            }
            let Ok(t) = e.file_type() else { continue };
            let n = e.file_name().to_string_lossy().to_lowercase();
            if t.is_dir() {
                if depth < 3 {
                    stack.push((e.path(), depth + 1));
                }
            } else if PROGRAMS.iter().any(|x| n.ends_with(x)) || n.contains(".so.") || crate::proton::elf_arch(&e.path()).is_some() {
                return Some(true);
            }
        }
    }
    Some(false)
}

/// Why a folder the player picks can't stand in for the named save folder, or None when it can.
/// Backups, cloud uploads and restore's clearing would take everything in it for saves, so not
/// the game's folder or one around it, a home folder, a drive, one with programs, or one too big
/// to look through.
pub fn override_refused(dir: &Path, game: &Path, home: Option<&Path>) -> Option<&'static str> {
    let dir = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    let game = game.canonicalize().unwrap_or_else(|_| game.to_path_buf());
    // A home folder or a drive holds the game's folder too: said as too big, which it is.
    let is_home = home.and_then(|h| h.canonicalize().ok()).is_some_and(|h| h == dir);
    if is_home || dir.parent().is_none() {
        return Some(OVERRIDE_TOO_BIG);
    }
    if game.starts_with(&dir) {
        return Some(OVERRIDE_GAME_FOLDER);
    }
    match programs_in(&dir) {
        Some(false) => None,
        Some(true) => Some(OVERRIDE_GAME_FOLDER),
        None => Some(OVERRIDE_TOO_BIG),
    }
}

/// Folders every app shares, under the home folder: a save folder picked there would have backups
/// and cloud saves sweep up everyone's settings. A game's own folder inside one is fine.
const SHARED_IN_HOME: [&str; 8] = ["", ".local", ".config", ".var", ".steam", ".local/share", ".local/state", ".var/app"];

/// Why `dir` can't be a save folder the player picks, when it's the home folder, a folder all apps
/// share (~/.config, ~/.local/share and the like) or the Steam root.
pub fn shared_refused(dir: &Path, home: Option<&Path>, steam: Option<&Path>) -> Option<&'static str> {
    let dir = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    let homes = home.map(crate::files::both_forms).unwrap_or_default();
    let in_home = homes.iter().flat_map(|h| SHARED_IN_HOME.iter().flat_map(|s| crate::files::both_forms(&h.join(s))));
    let mut shared = in_home.chain(steam.map(crate::files::both_forms).unwrap_or_default());
    shared.any(|s| s == dir).then_some(OVERRIDE_TOO_BIG)
}

/// Fixed texts, so the window can translate them.
pub(crate) const OVERRIDE_GAME_FOLDER: &str = "That's the game's own folder, or it holds programs. Pick the folder its saves are in.";
pub(crate) const OVERRIDE_TOO_BIG: &str = "That folder holds far too much to be a save folder, like your home folder or a whole drive. Pick the folder its saves are in.";

/// What a file being put back is called until it's whole. One is left behind when that's cut off.
const UNFINISHED: &str = "rl-part";

fn is_unfinished(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(_, ext)| ext == UNFINISHED)
}

/// The biggest a save with this name can be.
fn size_limit(name: &str) -> u64 {
    if name.to_lowercase().ends_with(".bin") { BIN_SAVE_MAX } else { MAX_FILE }
}

fn is_save_file(name: &str, size: u64) -> bool {
    if is_unfinished(name) { return false; }
    let n = name.to_lowercase();
    if n.starts_with(".recomplauncher-input-") { return false; }
    let ext = n.rsplit_once('.').map_or("", |(_, ext)| ext);
    let rom = crate::roms::is_rom_type(ext) && !DISKS_WITH_SAVES.contains(&ext);
    size <= size_limit(name) && !rom && !NOT_SAVES.iter().any(|e| n.ends_with(e))
}

fn skip_dir(name: &str) -> bool {
    // An update's old files, set aside while it goes in, are never the player's saves.
    name == crate::swap::FOLDER || NOT_SAVE_DIRS.contains(&name.to_lowercase().as_str())
}

/// `*.sav` against a file name.
fn wild(pat: &str, name: &str) -> bool {
    let (p, n) = (pat.to_lowercase(), name.to_lowercase());
    let parts: Vec<&str> = p.split('*').collect();
    if parts.len() == 1 {
        return p == n;
    }
    let mut rest = n.as_str();
    for (i, part) in parts.iter().enumerate() {
        if i == 0 {
            if !rest.starts_with(part) {
                return false;
            }
            rest = &rest[part.len()..];
        } else if i == parts.len() - 1 {
            return rest.ends_with(part);
        } else if let Some(k) = rest.find(part) {
            rest = &rest[k + part.len()..];
        } else {
            return false;
        }
    }
    true
}

/// One file of a save: which place it's in, and its path inside it.
#[derive(Debug, Clone)]
pub struct Entry {
    pub spot: usize,
    pub rel: String,
    pub abs: PathBuf,
    pub size: u64,
}

/// Every save file under a folder. Gives up (false) on a folder far too big to be a save place:
/// more than MAX_FILES saves or WALK_MAX entries, or longer than WALK_SECS to look through (a slow or network drive).
/// Links aren't followed, so a folder that links back into itself can't loop forever.
/// The game folders in the player's copies folder (`copies`) are left out: they hold no saves.
fn walk(root: &Path, out: &mut Vec<(String, PathBuf, u64)>, release: &HashSet<String>, copies: Option<&Path>, budget: u64, secs: u64, strict: bool) -> bool {
    let start = std::time::Instant::now();
    let mut seen = 0usize;
    let mut total = 0u64;
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((d, depth)) = stack.pop() {
        let entries = fs::read_dir(&d);
        if strict && entries.is_err() { return false; }
        for e in entries.into_iter().flatten() {
            let Ok(e) = e else {
                if strict { return false; }
                continue;
            };
            seen += 1;
            if seen > WALK_MAX || total > budget || (seen % 256 == 0 && start.elapsed().as_secs() > secs) {
                return false;
            }
            if e.file_type().map(|t| t.is_symlink()).unwrap_or(true) {
                if strict { return false; }
                continue;
            }
            let p = e.path();
            let Ok(m) = fs::symlink_metadata(&p) else {
                if strict { return false; }
                continue;
            };
            if strict && is_save_link(&m) { return false; }
            let name = e.file_name().to_string_lossy().to_string();
            if m.is_dir() {
                let ours = copies.is_some_and(|c| holds_copies_in(&p, c));
                if !skip_dir(&name) && !ours && depth < 16 {
                    stack.push((p, depth + 1));
                } else if strict {
                    return false;
                }
                continue;
            }
            let Ok(rel) = p.strip_prefix(root) else { continue };
            let rel = rel.to_string_lossy().replace('\\', "/");
            if is_save_file(&name, m.len()) && !release.contains(&rel.to_lowercase()) {
                if strict && (!m.is_file() || !plain_save_path(&rel) || root.join(&rel) != p || total + m.len() > budget) {
                    return false;
                }
                if out.len() >= MAX_FILES {
                    return false;
                }
                total += m.len();
                out.push((rel, p, m.len()));
            } else if strict && !is_unfinished(&name) {
                return false;
            }
        }
    }
    true
}

fn is_save_link(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Junctions and other reparse points can lead outside the selected folder.
        if m.file_attributes() & 0x400 != 0 { return true; }
    }
    m.file_type().is_symlink()
}

/// Only plain names: nothing that climbs out, or that Windows reads as a drive or a root. Elsewhere
/// a ":" is a letter like any other ("Save 12:30.sav").
fn plain_save_path(rel: &str) -> bool {
    !rel.split('/').any(|c| matches!(c, "" | "." | "..") || c.contains('\\') || (cfg!(windows) && c.contains(':')))
}

/// Every file in the save places, as they are now.
pub fn collect(spots: &[Spot], g: &Installed) -> Vec<Entry> {
    look(spots, g, &[]).0
}

/// The save files inside the game's own folder, as paths in it: what the backup before an update
/// keeps. An update only replaces the release's files, so saves elsewhere stay as they are, and
/// nothing outside the known save places is copied (build caches, work folders, game data).
/// With them the reason when a place in the folder was too big to look through: saves can be there
/// that aren't in the list. The same for a save there that's too big to copy (`had`: see `look`).
pub fn files_inside(spots: &[Spot], g: &Installed, had: &[SaveName]) -> (Vec<PathBuf>, Option<Error>) {
    let (entries, too_big) = look(spots, g, had);
    inside(&entries, &too_big, spots, g)
}

/// `files_inside`, from a look that was already done (`look` or `current`).
pub fn inside(entries: &[Entry], too_big: &[LeftOut], spots: &[Spot], g: &Installed) -> (Vec<PathBuf>, Option<Error>) {
    let mut files: Vec<PathBuf> = entries.iter().filter_map(|e| e.abs.strip_prefix(&g.path).ok().map(Path::to_path_buf)).collect();
    files.sort();
    files.dedup();
    // A place around the game's folder has the folder's files in it too.
    let in_folder = |place: &Path| place == g.path || crate::library::inside(place, &g.path) || crate::library::inside(&g.path, place);
    let missing = |l: &&LeftOut| match &l.file {
        Some(file) => crate::library::inside(&file.path, &g.path),
        None => in_folder(&resolve_for(&spots[l.spot].template, g)),
    };
    let not_seen: Vec<LeftOut> = too_big.iter().filter(missing).cloned().collect();
    let why = (!not_seen.is_empty()).then(|| too_big_error(g, spots, &not_seen));
    (files, why)
}

/// A save by its place, as that's written, and its path inside it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SaveName {
    pub place: String,
    pub rel: String,
}

/// What a look at the save places left out: a whole place that's too big to be just saves, or one
/// save in it (`file`) that's too big to copy.
#[derive(Debug, Clone, PartialEq)]
pub struct LeftOut {
    pub spot: usize,
    pub file: Option<BigFile>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BigFile {
    pub path: PathBuf,
    pub rel: String,
    limit: u64,
}

impl BigFile {
    /// Fixed texts with the name and the limit filled in: the window translates them (FILLED_IN in
    /// i18n.js).
    pub fn said(&self) -> String {
        let (name, size) = self.name_and_limit();
        if cfg!(target_os = "android") {
            return format!("{name} is too big to back up (over {size}). It's only on this phone.");
        }
        format!("{name} is too big to back up (over {size}). It's only on this PC.")
    }

    pub fn said_paused(&self) -> String {
        let (name, size) = self.name_and_limit();
        if cfg!(target_os = "android") {
            return format!("{name} is too big to back up (over {size}). It's only on this phone, and cloud saves for this game are paused until it's smaller.");
        }
        format!("{name} is too big to back up (over {size}). It's only on this PC, and cloud saves for this game are paused until it's smaller.")
    }

    fn name_and_limit(&self) -> (String, String) {
        let name = self.path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        (name, format!("{} MB", self.limit / (1024 * 1024)))
    }
}

/// The saves of a game that the launcher has copied or put back before: the newest copy's, and the
/// ones its note adds (`State::also_saves`). Only these count when they're too big to copy, as many
/// games keep videos and caches beside their saves.
pub fn had(app_dir: &Path, id: &str, g: &Installed) -> Vec<SaveName> {
    let newest = list(app_dir, id, g).into_iter().next();
    let copy = newest.and_then(|c| read_manifest(&dir_of(app_dir, id, g).join(c.name)));
    let mut names = copy.map(|m| names_in(&m.files, &m.spots)).unwrap_or_default();
    names.extend(state(app_dir, id).also_saves);
    names
}

fn names_in(files: &[FileInfo], places: &[String]) -> Vec<SaveName> {
    files.iter().filter_map(|f| Some(SaveName { place: places.get(f.spot)?.clone(), rel: f.rel.clone() })).collect()
}

/// The saves at `spots[i]` that are too big to copy: ones the launcher `had` before, and the file
/// itself when the place names one file, which is a save whatever its size.
fn big_files(i: usize, spots: &[Spot], g: &Installed, had: &[SaveName]) -> Vec<LeftOut> {
    let place = &spots[i];
    let root = resolve_for(&place.template, g);
    let whole_folder = place.template.trim_end_matches(['/', '\\']) == "{install}";
    let from_release = |rel: &str| whole_folder && g.files.iter().any(|f| f.to_string_lossy().replace('\\', "/").eq_ignore_ascii_case(rel));
    // An older copy can have files from folders that aren't looked through anymore (caches, logs).
    let in_skipped_dir = |rel: &str| rel.rsplit_once('/').is_some_and(|(folders, _)| folders.split('/').any(skip_dir));
    let is_known = |n: &&SaveName| n.place == place.template && plain_save_path(&n.rel) && !in_skipped_dir(&n.rel);
    let known = had.iter().filter(is_known).map(|n| n.rel.clone());
    let itself = root.file_name().filter(|_| root.is_file()).map(|n| n.to_string_lossy().to_string());
    let names: std::collections::BTreeSet<String> = known.chain(itself).collect();
    let mut out = vec![];
    for rel in names {
        let path = file_place(place, &root, &rel);
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        let limit = size_limit(&name);
        let too_big = fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() > limit);
        if too_big && is_save_file(&name, 0) && !from_release(&rel) && !crate::inputs::excluded(g, &path) {
            out.push(LeftOut { spot: i, file: Some(BigFile { path, rel, limit }) });
        }
    }
    out
}

/// The first save that's too big to copy, without looking through the save places.
pub fn first_big_file(app_dir: &Path, id: &str, spots: &[Spot], g: &Installed) -> Option<BigFile> {
    let had = had(app_dir, id, g);
    (0..spots.len()).flat_map(|i| big_files(i, spots, g, &had)).find_map(|l| l.file)
}

/// Every file in the save places, and what was left out for being too big. Nothing found in a place
/// that was left out doesn't mean it has no saves: they weren't looked at. `had`: the game's saves
/// from before (see `had`), so one that grew past the limit is said instead of missed.
pub fn look(spots: &[Spot], g: &Installed, had: &[SaveName]) -> (Vec<Entry>, Vec<LeftOut>) {
    let release: HashSet<String> = g.files.iter().map(|f| f.to_string_lossy().replace('\\', "/").to_lowercase()).collect();
    let none = HashSet::new();
    let mut out = vec![];
    let mut too_big = vec![];
    for (i, s) in spots.iter().enumerate() {
        let p = resolve_for(&s.template, g);
        let last = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let mut found: Vec<(String, PathBuf, u64)> = vec![];
        if last.contains('*') {
            let dir = p.parent().map(Path::to_path_buf).unwrap_or_default();
            for e in fs::read_dir(&dir).into_iter().flatten().flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if let Ok(m) = e.metadata() {
                    if m.is_file() && wild(&last, &name) && is_save_file(&name, m.len()) {
                        found.push((name, e.path(), m.len()));
                    }
                }
            }
        } else if p.is_file() {
            let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            if is_save_file(&last, size) {
                found.push((last.clone(), p.clone(), size));
            }
        } else if p.is_dir() {
            // The game's own folder: only what the release didn't put there.
            let rel_of_install = s.template.starts_with("{install}");
            // "{install}/" is the same folder as "{install}", so its release files aren't saves either.
            let place = lower(&p);
            let install = lower(&g.path);
            let is_install = place.trim_end_matches(['/', '\\']) == install.trim_end_matches(['/', '\\']);
            let skip = if rel_of_install && is_install { &release } else { &none };
            if !walk(&p, &mut found, skip, chosen_root().as_deref(), SPOT_MAX, WALK_SECS, false) {
                too_big.push(LeftOut { spot: i, file: None });
                found.clear();
            }
        }
        // No save place is ever this big.
        let total: u64 = found.iter().map(|f| f.2).sum();
        if total > SPOT_MAX {
            too_big.push(LeftOut { spot: i, file: None });
            found.clear();
        }
        if !too_big.iter().any(|l| l.spot == i) {
            too_big.extend(big_files(i, spots, g, had));
        }
        found.retain(|(_, abs, _)| !crate::inputs::excluded(g, abs));
        found.sort();
        out.extend(found.into_iter().map(|(rel, abs, size)| Entry { spot: i, rel, abs, size }));
    }
    (out, too_big)
}

/// Why saves weren't backed up when a place was too big to look through, or a save too big to copy.
pub fn too_big_error(g: &Installed, spots: &[Spot], too_big: &[LeftOut]) -> Error {
    let places: Vec<&str> = too_big.iter().filter(|l| l.file.is_none()).filter_map(|l| spots.get(l.spot)).map(|s| s.template.as_str()).collect();
    if let (true, Some(file)) = (places.is_empty(), too_big.iter().find_map(|l| l.file.as_ref())) {
        return Error::Msg(file.said());
    }
    Error::Msg(format!("{}'s save folder is too big to be just saves ({}), so it wasn't backed up.", g.name, places.join(", ")))
}

fn sha_file(p: &Path) -> io::Result<String> {
    let mut f = fs::File::open(p)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// The checksum of a whole set of files: the same files with the same contents, the same checksum.
pub fn set_hash(files: &[FileInfo]) -> String {
    let mut lines: Vec<String> = files.iter().map(|f| format!("{}\t{}\t{}", f.spot, f.rel, f.sha256)).collect();
    lines.sort();
    hex::encode(Sha256::digest(lines.join("\n").as_bytes()))
}

/// The checksum of the saves in one place of a set, the same whichever place they're in. Empty when
/// it has none.
fn place_hash(files: &[FileInfo], spot: usize) -> String {
    let saves: Vec<FileInfo> = files.iter().filter(|f| f.spot == spot).map(|f| FileInfo { spot: 0, ..f.clone() }).collect();
    if saves.is_empty() { String::new() } else { set_hash(&saves) }
}

/// `place_hash`, and which place of the set it is: the same saves in another place give another one.
fn hash_in_its_place(files: &[FileInfo], spot: usize) -> String {
    let saves: Vec<FileInfo> = files.iter().filter(|f| f.spot == spot).cloned().collect();
    set_hash(&saves)
}

/// `place_hash` of every place that has saves.
fn place_hashes(files: &[FileInfo]) -> Vec<String> {
    let places: std::collections::BTreeSet<usize> = files.iter().map(|f| f.spot).collect();
    places.into_iter().map(|i| place_hash(files, i)).collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileInfo {
    pub spot: usize,
    pub rel: String,
    pub size: u64,
    pub sha256: String,
}

/// What `rlsave.json` in a copy says.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Manifest {
    pub format: u32,
    pub game: String,
    pub made: u64,
    #[serde(default)]
    pub device: String,
    /// The kind of build that made the saves (`build_of`). Empty in a copy from an older launcher.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub build: String,
    #[serde(default)]
    pub played: u64,
    pub hash: String,
    pub spots: Vec<String>,
    pub files: Vec<FileInfo>,
    /// The places of `spots` with saves that aren't in this copy (see `not_whole`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub left_out: Vec<usize>,
}

/// The kind of build a game is here: the same kind saves in the same folder on every PC. "windows"
/// through Proton too, and "flatpak" for a game that is one: it has folders of its own on Linux.
pub fn build_of(g: &Installed) -> &'static str {
    let is_flatpak = |exe: &PathBuf| exe.extension().is_some_and(|x| x.eq_ignore_ascii_case("flatpak"));
    if g.exe.as_ref().is_some_and(is_flatpak) { "flatpak" } else { crate::build_os(g) }
}

/// The saves, each file's checksum, the set's, and what was left out for being too big (see `look`).
pub type Current = (Vec<Entry>, Vec<FileInfo>, String, Vec<LeftOut>);

/// The saves as they are now. Ones that lie here just as a copy held them, but in another folder, are
/// that copy's saves: they get its checksum, or two PCs would send the same save back and forth.
pub fn current(app_dir: &Path, id: &str, spots: &[Spot], g: &Installed) -> Current {
    let mut now = found(app_dir, id, spots, g);
    let elsewhere = state(app_dir, id).lies_elsewhere.filter(|e| !now.2.is_empty() && e.here == now.2);
    if let Some(e) = elsewhere {
        now.2 = e.copy;
    }
    now
}

/// `current`, with the checksum the saves have where they are.
fn found(app_dir: &Path, id: &str, spots: &[Spot], g: &Installed) -> Current {
    let (entries, too_big) = look(spots, g, &had(app_dir, id, g));
    let infos: Vec<FileInfo> = entries
        .iter()
        .filter_map(|e| Some(FileInfo { spot: e.spot, rel: e.rel.clone(), size: e.size, sha256: sha_file(&e.abs).ok()? }))
        .collect();
    let hash = if infos.is_empty() { String::new() } else { set_hash(&infos) };
    (entries, infos, hash, too_big)
}

/// The saves that were found but couldn't be read, such as one the game still holds open.
fn unread(now: &Current) -> Vec<&Entry> {
    let (found, read, ..) = now;
    let read: HashSet<(usize, &str)> = read.iter().map(|f| (f.spot, f.rel.as_str())).collect();
    found.iter().filter(|e| !read.contains(&(e.spot, e.rel.as_str()))).collect()
}

/// An error that names the first save that couldn't be read: a copy made now would be without it.
pub fn all_read(now: &Current) -> Result<(), Error> {
    match unread(now).first() {
        Some(file) => Err(Error::Msg(format!("Some save files couldn't be read.\n{}", file.abs.display()))),
        None => Ok(()),
    }
}

/// The save places a copy made now would hold only in part: too big to look through, or with a save
/// that's too big to copy or couldn't be read.
fn not_whole(now: &Current) -> Vec<usize> {
    let mut places: Vec<usize> = now.3.iter().map(|l| l.spot).collect();
    places.extend(unread(now).iter().map(|e| e.spot));
    places.sort_unstable();
    places.dedup();
    places
}

/// The name the player gave this PC (Settings → Account), kept here so the many places that stamp a
/// copy or link the account don't each need the settings. Empty: the system's name is used.
static CHOSEN_DEVICE: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

const DEVICE_NAME_MAX: usize = 40;

/// Reads the chosen name out of the settings' `ui` (called at start and whenever settings are saved).
pub fn use_chosen_device(ui: &serde_json::Value) {
    let said = ui.get("device_name").and_then(|v| v.as_str()).unwrap_or("");
    let name: String = said.trim().chars().take(DEVICE_NAME_MAX).collect();
    *CHOSEN_DEVICE.lock().unwrap_or_else(|e| e.into_inner()) = name;
}

/// Android: the phone's own name ("samsung SM-S921B"), told by Android once the window starts.
static PHONE_NAME: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

pub fn set_phone_name(name: &str) {
    *PHONE_NAME.lock().unwrap_or_else(|e| e.into_inner()) = name.trim().chars().take(DEVICE_NAME_MAX).collect();
}

pub fn system_device_name() -> String {
    if cfg!(target_os = "android") {
        let n = PHONE_NAME.lock().unwrap_or_else(|e| e.into_inner()).clone();
        return if n.is_empty() { "Android".into() } else { n };
    }
    // Read once: it's asked for every copy and cloud call, and the computer's name doesn't change
    // while the launcher runs.
    static SYSTEM: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    SYSTEM.get_or_init(|| first_name(computer_name_sources())).clone()
}

/// The first source that gives a name, trimmed and capped like a chosen one; "This PC" when none do.
/// "localhost" (some Linux installs leave the host name at it) tells PCs apart no better than nothing.
fn first_name(sources: impl IntoIterator<Item = Option<String>>) -> String {
    sources
        .into_iter()
        .flatten()
        .map(|n| n.trim().chars().take(DEVICE_NAME_MAX).collect::<String>())
        .find(|n| !n.is_empty() && !n.eq_ignore_ascii_case("localhost") && !n.eq_ignore_ascii_case("localhost.localdomain"))
        .unwrap_or_else(|| "This PC".into())
}

/// A name file's first line (Linux keeps the host name in /proc/sys/kernel/hostname and
/// /etc/hostname, both readable inside Flatpak).
fn name_from_file(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    text.lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with('#')).map(String::from)
}

/// Where each system keeps the computer's name, best first. HOSTNAME is a shell variable that
/// apps started from Steam or the desktop usually don't get, so it only comes last.
fn computer_name_sources() -> Vec<Option<String>> {
    let env = |k: &str| std::env::var(k).ok();
    if cfg!(windows) {
        return vec![env("COMPUTERNAME")];
    }
    let mut out = Vec::new();
    if cfg!(target_os = "macos") {
        // The name the Mac shows in Sharing settings ("Ana's MacBook Air"), then the host name.
        let run = |cmd: &str, args: &[&str]| {
            let o = std::process::Command::new(cmd).args(args).output().ok()?;
            if o.status.success() { String::from_utf8(o.stdout).ok() } else { None }
        };
        out.push(run("/usr/sbin/scutil", &["--get", "ComputerName"]));
        out.push(run("/bin/hostname", &[]));
    } else {
        out.push(name_from_file(Path::new("/proc/sys/kernel/hostname")));
        out.push(name_from_file(Path::new("/etc/hostname")));
    }
    out.push(env("HOSTNAME"));
    out
}

/// Shown next to each save copy ("from DESKTOP-ABC"), so a player can tell their PCs apart. Copies
/// already made keep the name they were made under: it's written into each copy.
pub fn device_name() -> String {
    let chosen = CHOSEN_DEVICE.lock().unwrap_or_else(|e| e.into_inner()).clone();
    if chosen.is_empty() {
        return system_device_name();
    }
    chosen
}

/// A copy of a game's saves, on this PC.
#[derive(Debug, Clone, Serialize)]
pub struct Copy {
    pub name: String,
    pub when: u64,
    pub size: u64,
    pub files: usize,
    pub hash: String,
    pub device: String,
    pub played: u64,
    /// It has every save of every place. One that isn't whole stays on this PC: put back somewhere
    /// else, it would say that the saves it's without aren't there.
    #[serde(skip_serializing)]
    pub whole: bool,
}

/// A folder the player picked for the copies (another drive, a NAS, a folder Drive or OneDrive
/// keeps in sync): each game's copies in a folder of their own inside it.
static ROOT: std::sync::RwLock<Option<PathBuf>> = std::sync::RwLock::new(None);

pub fn set_root(p: Option<PathBuf>) {
    *ROOT.write().unwrap() = p.filter(|p| !p.as_os_str().is_empty());
}

/// The player's folder, when they picked one.
pub fn chosen_root() -> Option<PathBuf> {
    ROOT.read().unwrap().clone()
}

/// Where a game's copies go when the player hasn't picked a folder, or it can't be reached right
/// now (a drive that's unplugged, a network folder that's offline): with the backups made before
/// its updates (`crate::backups_dir`, the copies in `saves` inside). That's in its library for a
/// game installed there, so everything of it stays in the player's own folders and the cloud is
/// the copy off the drive; the launcher's folder for one kept anywhere else. A developer's own
/// build and a game that isn't installed anymore keep theirs in the launcher's folder too.
fn home(app_dir: &Path, id: &str, g: Option<&Installed>) -> PathBuf {
    let own = app_dir.join("saves").join(id);
    let Some(g) = g.filter(|g| !g.local) else { return own };
    in_recomp(id, g, crate::backups_dir(app_dir, g).join("saves"))
}

/// One game of several with saves of its own: a folder of its own inside the recomp's.
fn in_recomp(id: &str, g: &Installed, saves: PathBuf) -> PathBuf {
    match crate::games::split(id) {
        Some((recomp, sub)) if recomp == g.id => saves.join(sub),
        _ => saves,
    }
}

/// The game's folder has a folder around it, for the .backups beside it.
fn has_parent(g: &Installed) -> bool {
    g.path.parent().is_some_and(|p| !p.as_os_str().is_empty()) && g.path.file_name().is_some()
}

/// Where a game's copies may have been kept before, only to move them from: beside its folder
/// (every game's were, before a game outside the libraries kept them in the launcher's folder), and
/// the launcher's folder (a game that has joined a library since).
fn earlier(app_dir: &Path, id: &str, g: Option<&Installed>) -> Vec<PathBuf> {
    let Some(g) = g.filter(|g| !g.local) else { return vec![] };
    let mut out = vec![in_recomp(id, g, app_dir.join("backups").join(&g.id).join("saves"))];
    if has_parent(g) {
        out.push(in_recomp(id, g, crate::beside_backups(g).join("saves")));
    }
    out
}

/// The player's folder (each game's copies in a folder of their own inside it), else `home`.
pub(crate) fn place(app_dir: &Path, id: &str, g: Option<&Installed>) -> PathBuf {
    match chosen_root() {
        Some(p) if p.is_dir() => p.join(id),
        _ => home(app_dir, id, g),
    }
}

/// Where a game's copies are.
pub fn dir_of(app_dir: &Path, id: &str, g: &Installed) -> PathBuf {
    place(app_dir, id, Some(g))
}

/// The completed copies in a folder: the timestamp-named ZIPs `list` reads. Not state.json (this
/// PC's notes) or a .part a backup may still be writing.
fn copy_files(dir: &Path) -> io::Result<Vec<fs::DirEntry>> {
    let mut out = vec![];
    for f in fs::read_dir(dir)? {
        let f = f?;
        let stamp = f.file_name().to_str().and_then(|n| n.strip_suffix(".zip")).is_some_and(|n| n.parse::<u64>().is_ok());
        if stamp && f.file_type()?.is_file() {
            out.push(f);
        }
    }
    Ok(out)
}

/// A game's folder of copies in the player's folder for them (`copies`).
fn holds_copies_in(dir: &Path, copies: &Path) -> bool {
    let beside_others = dir.parent().is_some_and(|p| crate::library::same_path(p, copies));
    beside_others && copy_files(dir).is_ok_and(|f| !f.is_empty())
}

/// Whether `dir` is where the launcher keeps its own copies, so it can't be where the game `id`
/// saves. The copies change with every sync: taken for saves, they'd never match what was checked.
pub fn launchers_own(dir: &Path, app_dir: &Path, id: &str) -> bool {
    is_launchers_own(dir, app_dir, id, &crate::library::libraries(), chosen_root().as_deref())
}

fn is_launchers_own(dir: &Path, app_dir: &Path, id: &str, libraries: &[PathBuf], chosen: Option<&Path>) -> bool {
    use crate::files::{real_so_far, within};
    let mut kept_in = libraries.iter().map(|l| l.join(".backups")).chain([app_dir.join("backups"), app_dir.join("saves")]);
    // A folder around the launcher's data folder (all of AppData) has its notes in it as well.
    if kept_in.any(|k| within(dir, &k)) || within(app_dir, dir) {
        return true;
    }
    // Only each game's own folder in the one the player chose: that can be a folder like Documents,
    // with real saves in it too.
    let Some(chosen) = chosen else { return false };
    let in_chosen = |a: &Path| a.parent().is_some_and(|p| within(p, chosen) && within(chosen, p));
    let own_in = |d: &Path| d.ancestors().find(|a| in_chosen(a)).is_some_and(|a| within(a, &chosen.join(id)) || copy_files(a).is_ok_and(|f| !f.is_empty()));
    own_in(dir) || own_in(&real_so_far(dir))
}

/// Why `dir` can't be picked as the game's save folder, when it's the launcher's own.
pub fn own_refused(dir: &Path, app_dir: &Path, id: &str) -> Option<&'static str> {
    let every_games = chosen_root().is_some_and(|c| crate::library::same_path(&crate::files::real_so_far(dir), &crate::files::real_so_far(&c)));
    (every_games || launchers_own(dir, app_dir, id)).then_some(OWN_COPIES)
}

/// Fixed texts, so the window can translate them.
pub(crate) const OWN_COPIES: &str = "That's where the launcher keeps its own copies of your saves. Pick the folder the game itself saves in.";
pub(crate) const FROM_COPIES: &str = "The newest cloud save comes from the launcher's own backup folder, not from the folder this game saves in, so it wasn't put in place. You can still restore it on the game's Saves tab.";

/// A copy made while a launcher's own folder was picked as the save folder, on this PC or another:
/// what's in it may not be saves. Another PC's library isn't known here, so any .backups counts.
fn is_of_copies(man: &Manifest, app_dir: &Path, g: &Installed) -> bool {
    let in_backups = |t: &str| t.split('/').any(|part| part.eq_ignore_ascii_case(".backups"));
    man.spots.iter().any(|t| in_backups(t) || launchers_own(&resolve_for(t, g), app_dir, &g.id))
}

/// `is_of_copies` for a copy's archive.
pub fn made_from_copies(zip_file: &Path, app_dir: &Path, g: &Installed) -> bool {
    read_manifest(zip_file).is_some_and(|m| is_of_copies(&m, app_dir, g))
}

/// Moves games' copies (`pairs`: a game's folder of copies, and where they go), each removed only
/// after every one has been checked by checksum. Conflicting names never overwrite history, and a
/// failed copy leaves all originals in place. How many folders it moved copies out of.
pub fn move_copies(pairs: &[(PathBuf, PathBuf)]) -> io::Result<usize> {
    let mut verified = Vec::new();
    let mut games = Vec::new();
    for (src, dst) in pairs {
        // Nothing there to move: no folder made for it either.
        let files = match copy_files(src) {
            Ok(f) if !f.is_empty() => f,
            Ok(_) => continue,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e),
        };
        fs::create_dir_all(dst)?;
        if fs::symlink_metadata(dst)?.file_type().is_symlink() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "A game's destination folder is a link. Pick another backup folder."));
        }
        let (from, to) = (fs::canonicalize(src)?, fs::canonicalize(dst)?);
        if from == to {
            continue;
        }
        if to.starts_with(&from) {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Pick a backup folder outside the current backup folder."));
        }
        for f in files {
            let (a, b) = (f.path(), to.join(f.file_name()));
            let hash = sha_file(&a)?;
            match fs::symlink_metadata(&b) {
                Ok(m) => {
                    if !m.is_file() || sha_file(&b)? != hash {
                        return Err(io::Error::new(io::ErrorKind::AlreadyExists, format!("{} already contains a different backup. Both copies were kept; pick another backup folder.", b.display())));
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    // create_new also prevents a copy from replacing a file created since the check.
                    let mut out = fs::OpenOptions::new().write(true).create_new(true).open(&b)?;
                    let copied = (|| -> io::Result<()> {
                        out.set_permissions(fs::metadata(&a)?.permissions())?;
                        io::copy(&mut fs::File::open(&a)?, &mut out)?;
                        out.sync_all()?;
                        if sha_file(&b)? != hash {
                            return Err(io::Error::new(io::ErrorKind::InvalidData, "The copied backup didn't match its original."));
                        }
                        Ok(())
                    })();
                    drop(out);
                    if let Err(e) = copied {
                        let _ = fs::remove_file(&b);
                        return Err(e);
                    }
                }
                Err(e) => return Err(e),
            }
            verified.push((a, b, hash));
        }
        games.push(from);
    }
    // A later conflict or write failure must not leave an earlier original missing. Check the
    // entire batch again before deleting anything, including sources a sync tool may have changed.
    for (a, b, hash) in &verified {
        if sha_file(a)? != *hash || sha_file(b)? != *hash {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "A backup changed during the move. The originals were kept; try again."));
        }
    }
    for (a, _, _) in verified {
        fs::remove_file(a)?;
    }
    for src in &games {
        let _ = fs::remove_dir(src);
    }
    Ok(games.len())
}

/// Every game whose copies may have to move, with the installed game they belong to (none for one
/// that isn't installed anymore: its copies stay put unless the player's folder changes). The
/// installed games, the games with saves of their own beside them, and the folders of copies in
/// the launcher's folder and the player's.
fn copy_sets(app_dir: &Path, installed: &[Installed]) -> Vec<(String, Option<Installed>)> {
    let folder_names = |d: &Path| -> Vec<String> {
        fs::read_dir(d).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.file_name().to_string_lossy().to_string()).collect()
    };
    let mut ids: Vec<String> = installed.iter().map(|g| g.id.clone()).collect();
    for g in installed {
        let subs = folder_names(&home(app_dir, &g.id, Some(g)));
        ids.extend(subs.iter().map(|sub| crate::games::full(&g.id, sub)).filter(|id| crate::games::split(id).is_some()));
    }
    ids.extend(folder_names(&app_dir.join("saves")));
    if let Some(root) = chosen_root().filter(|p| p.is_dir()) {
        ids.extend(folder_names(&root));
    }
    // An empty id would name the folder that holds every game's copies.
    ids.retain(|id| !id.is_empty());
    ids.sort();
    ids.dedup();
    let find =|id: &str| installed.iter().find(|g| g.id == id).cloned();
    let owner = |id: &str| find(id).or_else(|| crate::games::split(id).and_then(|(recomp, _)| find(recomp)));
    ids.into_iter().map(|id| {
        let g = owner(&id);
        (id, g)
    }).collect()
}

/// Moves every game's copies to `to` (the player's folder, a folder per game inside it), or to
/// each game's own place (`home`) when None. Copies from before, in the launcher's folder or beside
/// a game kept outside the libraries, go too. How many folders it moved copies out of.
pub fn move_all(app_dir: &Path, installed: &[Installed], to: Option<&Path>) -> io::Result<usize> {
    let mut pairs = vec![];
    for (id, g) in copy_sets(app_dir, installed) {
        let target = match to {
            Some(root) => root.join(&id),
            None => home(app_dir, &id, g.as_ref()),
        };
        let mut from = vec![place(app_dir, &id, g.as_ref()), app_dir.join("saves").join(&id), home(app_dir, &id, g.as_ref())];
        from.extend(earlier(app_dir, &id, g.as_ref()));
        from.sort();
        from.dedup();
        pairs.extend(from.into_iter().filter(|f| *f != target).map(|f| (f, target.clone())));
    }
    move_copies(&pairs)
}

/// What the launcher remembers about a game's saves and its cloud copies.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct State {
    /// The set's checksum when the last copy was made.
    #[serde(default)]
    pub last_hash: String,
    /// The set's checksum this PC and the cloud last agreed on.
    #[serde(default)]
    pub synced_hash: String,
    /// A copy that still has to go up (the upload failed or the PC was offline).
    #[serde(default)]
    pub pending: Option<String>,
    /// When this PC and the cloud last agreed, and when and where that save was made. Kept here
    /// so the game page can say "in the cloud since 14:02" without asking the website.
    #[serde(default)]
    pub synced_at: u64,
    #[serde(default)]
    pub synced_made: u64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub synced_device: String,
    /// The cloud copy that changed while this PC's save changed too. Kept until the player
    /// picks one, because the toast that says so is gone after a few seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conflict: Option<String>,
    /// Why the last sync didn't go through. Kept until one does.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<Problem>,
    /// The checksum of the cloud's newest save when it turned out to be made from the launcher's own
    /// copies (`FROM_COPIES`): Play doesn't bring that one in, so the page doesn't say it will.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub not_saves: String,
    /// A session started and its save hasn't been copied since: set at Play, cleared once the
    /// copy after it is made. Still set when the launcher closed (or crashed) before that, so the
    /// next start makes the copy and sends it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub after_play: bool,
    /// Saves the newest copy doesn't have: too big for it, or put back since it was made. Without
    /// them a save that's too big would be forgotten with the first copy made without it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub also_saves: Vec<SaveName>,
    /// The last copy from another PC that was put back here (see `leftovers`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_put_back: Option<PutBack>,
    /// Set when the copy last put back lies here in another folder than it came from (see `current`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lies_elsewhere: Option<Elsewhere>,
    /// The saves here that came from another PC and nothing has changed since, in a place with no save
    /// of this PC's own. They don't say where the game here saves.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub from_others: Vec<Untouched>,
    /// The sign-in this note was read under (see `state`): a note read under one sign-in is never
    /// written under another, so work that ends after a switch can't stamp the old account's
    /// cloud news on the new one. None for a note made in code: it's written under the sign-in now.
    #[serde(skip)]
    pub(crate) read_under: Option<String>,
}

/// A copy that was put back, as checksums: its set's, and one for each place in it (`place_hash`). A
/// cloud copy is deleted once it's in place, and the next one is compared with what it held.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PutBack {
    pub hash: String,
    pub saves: Vec<String>,
    /// The ones that were left out for being old, as `hash_in_its_place`: the same save in another
    /// place of a later copy can be one the player went back to.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub old: Vec<String>,
}

/// The same saves by two checksums: the one of the copy they came in, and the one they have here.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Elsewhere {
    pub copy: String,
    pub here: String,
}

/// A place of the game and the `place_hash` of what another PC's copy left in it.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Untouched {
    pub place: String,
    pub hash: String,
}

/// Why a game's saves didn't reach the cloud. `kind` is one of: offline, full, paused,
/// too-big-copy, too-big-folder, error. A save that's too big to copy is never kept here, only
/// looked at when it's shown (cloud::state_now): BIG_FILE_PAUSED or BIG_FILE.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Problem {
    pub kind: String,
    pub text: String,
    pub at: u64,
}

/// The problem's kind when a save is too big to copy, for a game that syncs and for one that doesn't.
pub const BIG_FILE_PAUSED: &str = "too-big-file";
pub const BIG_FILE: &str = "too-big-file-here";

impl State {
    /// This PC and the cloud hold the same save now: whatever was in the way is over.
    pub fn mark_synced(&mut self, hash: &str, made: u64, device: &str) {
        self.synced_hash = hash.to_string();
        self.synced_at = crate::library::now();
        self.synced_made = made;
        self.synced_device = device.to_string();
        self.conflict = None;
        self.problem = None;
    }

    /// A copy was put back here, one of this PC's or a cloud one. It counts as a change on this PC,
    /// so what was last synced stays as it was: the upload after playing then only goes over that
    /// save, and a newer one from another PC still makes Play ask. When the copy is the last synced
    /// save itself, this PC would look unchanged and Play would replace it without asking, so the
    /// sync is forgotten.
    pub fn put_back(&mut self, hash: &str) {
        self.last_hash = hash.to_string();
        // The restore replaced the save that was queued. Its archive stays in local history, but a
        // retry must not send it over the player's pick.
        self.pending = None;
        if self.synced_hash == hash {
            self.synced_hash.clear();
        }
    }

    /// Another account (or nobody signed in): nothing the note says about the cloud holds for it
    /// (what was synced, the queue, a conflict, a problem). What this PC knows about its own
    /// saves stays, so changes to them are still noticed.
    pub fn forget_cloud(&mut self) {
        self.synced_hash.clear();
        self.pending = None;
        self.synced_at = 0;
        self.synced_made = 0;
        self.synced_device.clear();
        self.conflict = None;
        self.problem = None;
    }

    fn knows_cloud(&self) -> bool {
        let synced = !self.synced_hash.is_empty() || self.synced_at != 0 || self.synced_made != 0 || !self.synced_device.is_empty();
        synced || self.pending.is_some() || self.conflict.is_some() || self.problem.is_some()
    }

    fn take_cloud_from(&mut self, other: &State) {
        self.synced_hash = other.synced_hash.clone();
        self.pending = other.pending.clone();
        self.synced_at = other.synced_at;
        self.synced_made = other.synced_made;
        self.synced_device = other.synced_device.clone();
        self.conflict = other.conflict.clone();
        self.problem = other.problem.clone();
    }

    /// The newest copy on this PC isn't the one in the cloud: it's queued, or it goes up after
    /// the next session. A copy put back from the cloud sets both hashes, so it isn't behind.
    pub fn behind(&self) -> bool {
        self.pending.is_some() || (!self.last_hash.is_empty() && self.last_hash != self.synced_hash)
    }

    /// One word for where this game's saves stand, from what this PC knows (no website asked):
    /// signed-out, off, conflict, problem, waiting, none or up-to-date. Live work (checking,
    /// uploading, downloading) comes from the save-sync event instead.
    pub fn sync_state(&self, cloud_on: bool, signed_in: bool) -> &'static str {
        let kind = self.problem.as_ref().map(|p| p.kind.as_str()).unwrap_or("");
        // Not in the copies on this PC either, so it's said with cloud saves off as well.
        if kind == BIG_FILE || kind == BIG_FILE_PAUSED {
            return "problem";
        }
        if !signed_in {
            return "signed-out";
        }
        if !cloud_on {
            return "off";
        }
        if self.conflict.is_some() {
            return "conflict";
        }
        // A folder too big to look through stops every sync, whether or not a copy waits.
        if kind == "too-big-folder" {
            return "problem";
        }
        // A session whose save hasn't been copied yet may have changed it: not up to date until the
        // copy after it is made.
        if !self.behind() && !self.after_play {
            return if self.synced_hash.is_empty() && self.last_hash.is_empty() { "none" } else { "up-to-date" };
        }
        // No connection is only waiting: it goes up by itself once the website answers.
        if kind.is_empty() || kind == "offline" {
            return "waiting";
        }
        "problem"
    }
}

/// This PC's notes about a game's saves stay in the launcher's own folder, even with the copies
/// somewhere else: a folder other PCs keep in sync too would mix up theirs.
fn state_file(app_dir: &Path, id: &str) -> PathBuf {
    app_dir.join("saves").join(id).join("state.json")
}

/// The key in state.json naming the sign-in its cloud fields belong to. Same name and form as the
/// Google Drive draft (PR #228) uses, "<provider>:<account id>", so the two read each other's notes.
const SCOPE_KEY: &str = "cloud_scope";

/// The sign-in a note's cloud fields are written under now. Read from account.json without
/// opening the sealed token, so it costs no trip to Windows' Credential Manager.
fn scope_now(app_dir: &Path) -> String {
    format!("recompstore:{}", crate::cloud::account_uid(app_dir))
}

/// A scope with no account id after the colon is nobody's: nothing in the cloud belongs to it.
fn owned(scope: &str) -> bool {
    scope.split_once(':').is_some_and(|(_, who)| !who.is_empty())
}

/// The note as written, with the scope it was written under (None: from before notes had one).
fn read_note(app_dir: &Path, id: &str) -> Option<(State, Option<String>)> {
    let read = |p: PathBuf| fs::read(p).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());
    // One from before the notes moved, beside the copies in the player's folder.
    let beside = || chosen_root().and_then(|r| read(r.join(id).join("state.json")));
    let value = read(state_file(app_dir, id)).or_else(beside)?;
    let scope = value.get(SCOPE_KEY).and_then(|v| v.as_str()).map(String::from);
    let state = serde_json::from_value(value).unwrap_or_default();
    Some((state, scope))
}

fn write_note(app_dir: &Path, id: &str, s: &State, scope: &str) {
    let f = state_file(app_dir, id);
    if let Some(d) = f.parent() {
        let _ = fs::create_dir_all(d);
    }
    let mut value = serde_json::to_value(s).unwrap_or_default();
    value[SCOPE_KEY] = scope.into();
    let _ = fs::write(f, serde_json::to_vec_pretty(&value).unwrap_or_default());
}

/// What this PC knows about a game's saves, for whoever is signed in now. The cloud fields only
/// count for the account they were written under: after a switch (or signed out) the game has
/// nothing synced, nothing queued, no conflict and no problem, so another account's upload is
/// never sent and its sync point never decides a restore. The account's own notes come back if
/// it signs in again before the other one syncs this game.
///
/// A note from before notes had an account belongs to the account signed in when this version
/// first reads it: an account switch was rare, and dropping every player's queue and sync point
/// at the update would turn their next sync into a "which save?" question. Read with nobody
/// signed in, it belongs to no account, since who wrote it can't be known.
pub fn state(app_dir: &Path, id: &str) -> State {
    let now = scope_now(app_dir);
    let Some((mut s, written)) = read_note(app_dir, id) else {
        return State { read_under: Some(now), ..Default::default() };
    };
    s.read_under = Some(now.clone());
    let Some(written) = written else {
        if !owned(&now) {
            s.forget_cloud();
        }
        write_note(app_dir, id, &s, &now);
        return s;
    };
    if written != now || !owned(&now) {
        s.forget_cloud();
    }
    s
}

pub fn set_state(app_dir: &Path, id: &str, s: &State) {
    write_state(app_dir, id, s, |_| {});
}

/// The player picked the game's real save folder after one of the launcher's own: what was copied and
/// synced from that one says nothing about these saves, so the next sync asks instead of sending them
/// over the cloud's.
pub fn forget_synced(app_dir: &Path, id: &str) {
    set_state_saves_replaced(app_dir, id, &state(app_dir, id), |s| {
        s.forget_cloud();
        s.last_hash.clear();
    });
}

/// After the saves here were replaced (a restore, a shared save). `replaced` is what that changes
/// in the note, whichever account the note belongs to: signing in to it again must not send the
/// copy it had queued, or take the restored save for one that's still synced.
fn set_state_saves_replaced(app_dir: &Path, id: &str, s: &State, replaced: impl Fn(&mut State)) {
    let mut s = s.clone();
    replaced(&mut s);
    write_state(app_dir, id, &s, replaced);
}

fn write_state(app_dir: &Path, id: &str, s: &State, replaced: impl Fn(&mut State)) {
    let now = scope_now(app_dir);
    if s.read_under.as_ref().is_some_and(|r| *r != now) {
        crate::trail::note(format!("Saves: {id}'s sync note wasn't kept, the account changed meanwhile"));
        return;
    }
    // A note that says nothing about the cloud (signed out, or an account that hasn't synced this
    // game) keeps what the file says for the account it belongs to: playing signed out, or a
    // look from another account, doesn't cost that account its sync point.
    let mut keep = s.clone();
    let mut scope = now.clone();
    if !s.knows_cloud() {
        if let Some((written, Some(owner))) = read_note(app_dir, id) {
            if owner != now && owned(&owner) {
                keep.take_cloud_from(&written);
                replaced(&mut keep);
                scope = owner;
            }
        }
    }
    write_note(app_dir, id, &keep, &scope);
}

/// Copies go where they belong now: from the launcher's own folder (where they were kept before
/// they moved into each game's library), from beside a game kept outside the libraries (into the
/// launcher's folder), and the ones made beside each game while the player's folder couldn't be
/// reached go to it once it's back. This PC's notes stay. The backups made before updates follow
/// `crate::backups_dir` the same way, each game's on its own: one that can't move stays put.
pub fn gather(app_dir: &Path, installed: &[Installed]) {
    let to = chosen_root().filter(|p| p.is_dir());
    match move_all(app_dir, installed, to.as_deref()) {
        Ok(0) => {}
        Ok(n) => crate::trail::note(format!("Saves: copies moved to where they're kept now ({n} folders)")),
        Err(e) => crate::trail::note(format!("Saves: couldn't move copies to where they're kept now ({e})")),
    }
    for g in installed.iter().filter(|g| !g.local && has_parent(g)) {
        let to = crate::backups_dir(app_dir, g);
        let from = [crate::beside_backups(g), app_dir.join("backups").join(&g.id)];
        let pairs: Vec<(PathBuf, PathBuf)> = from.into_iter().filter(|f| *f != to).map(|f| (f, to.clone())).collect();
        if let Err(e) = move_copies(&pairs) {
            crate::trail::note(format!("Saves: {}'s backups stayed where they were, not {} ({e})", g.id, to.display()));
        }
    }
}

fn read_manifest(zip_file: &Path) -> Option<Manifest> {
    let mut z = zip::ZipArchive::new(fs::File::open(zip_file).ok()?).ok()?;
    let mut e = z.by_name("rlsave.json").ok()?;
    let mut s = String::new();
    e.read_to_string(&mut s).ok()?;
    let mut m: Manifest = serde_json::from_str(&s).ok()?;
    // Launchers before 0.95 Beta 4 kept a slash at the end of a place.
    m.spots.iter_mut().for_each(|t| *t = no_slash(t).to_string());
    Some(m)
}

/// Whether a copy is of these folders. Its checksum is of the files alone: the same ones from other
/// folders would go back there.
fn is_of(zip_file: &Path, folders: &[Spot]) -> bool {
    read_manifest(zip_file).is_some_and(|m| m.spots.iter().eq(folders.iter().map(|s| &s.template)))
}

/// A game's copies on this PC, newest first.
pub fn list(app_dir: &Path, id: &str, g: &Installed) -> Vec<Copy> {
    let mut out: Vec<Copy> = fs::read_dir(dir_of(app_dir, id, g))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let name = p.file_name()?.to_str()?.to_string();
            let when: u64 = name.strip_suffix(".zip")?.parse().ok()?;
            let m = read_manifest(&p)?;
            Some(Copy { name, when, size: e.metadata().ok()?.len(), files: m.files.len(), hash: m.hash, device: m.device, played: m.played, whole: m.left_out.is_empty() })
        })
        .collect();
    out.sort_by(|a, b| b.when.cmp(&a.when));
    out
}

/// The save as it is now has a copy (or there is none to copy): no session waits on it anymore.
/// Every copy clears it, whatever made it (after a session, Sync Now, Back Up Now, before a restore
/// or a cloud save), so "Waiting to upload" can't outlive the copy. All of those run with the game
/// closed, so none ends a session that's still going.
fn copied(app_dir: &Path, id: &str) {
    let mut st = state(app_dir, id);
    if !st.after_play {
        return;
    }
    st.after_play = false;
    set_state(app_dir, id, &st);
}

/// Writes a copy of the saves as they are now. None when there are none, or nothing changed since
/// the last copy.
pub fn backup(app_dir: &Path, id: &str, spots: &[Spot], g: &Installed) -> Result<Option<Copy>, Error> {
    backup_current(app_dir, id, spots, g, &current(app_dir, id, spots, g), &[])
}

/// `backup` of the saves `current` gave, for who decides something by them: a second look at a slow
/// drive can find less. A restore still needs the copies `in_use` (see `write_copy`).
pub fn backup_current(app_dir: &Path, id: &str, spots: &[Spot], g: &Installed, now: &Current, in_use: &[PathBuf]) -> Result<Option<Copy>, Error> {
    let (entries, _, hash, too_big) = now;
    // Nothing looked at is said as such, not as "nothing changed": the saves may well have.
    if entries.is_empty() && !too_big.is_empty() {
        return Err(too_big_error(g, spots, too_big));
    }
    if entries.is_empty() {
        copied(app_dir, id);
        return Ok(None);
    }
    let mut st = state(app_dir, id);
    let all = list(app_dir, id, g);
    // In a restore the newest copy can be the one just made of a folder the game doesn't use anymore.
    let d = dir_of(app_dir, id, g);
    let whole = not_whole(now).is_empty();
    let has_it = |c: &Copy| c.hash == *hash && c.whole == whole && (in_use.is_empty() || is_of(&d.join(&c.name), spots));
    if st.last_hash == *hash && all.first().is_some_and(has_it) {
        copied(app_dir, id);
        return Ok(None);
    }
    // Before the new copy is the newest: a place too big to look through keeps the names it had.
    let not_seen = |n: &SaveName| too_big.iter().any(|l| l.file.is_none() && spots[l.spot].template == n.place);
    let kept: Vec<SaveName> = had(app_dir, id, g).into_iter().filter(not_seen).collect();
    let copy = write_copy(app_dir, id, spots, g, now, in_use)?;
    st.last_hash = hash.clone();
    st.after_play = false;
    let left = too_big.iter().filter_map(|l| Some((l.spot, l.file.as_ref()?)));
    st.also_saves = left.map(|(i, file)| SaveName { place: spots[i].template.clone(), rel: file.rel.clone() }).chain(kept).collect();
    set_state(app_dir, id, &st);
    Ok(Some(copy))
}

/// Writes these saves (as `current` gave them) into a new copy. The oldest copies past KEEP go, but
/// never one in `in_use`: the copy being put back may be the oldest of all. The game's note is left
/// alone, as what's copied doesn't have to be the save the game reads now.
fn write_copy(app_dir: &Path, id: &str, spots: &[Spot], g: &Installed, now: &Current, in_use: &[PathBuf]) -> Result<Copy, Error> {
    let (entries, infos, hash, _) = now;
    let all = list(app_dir, id, g);
    let d = dir_of(app_dir, id, g);
    fs::create_dir_all(&d)?;
    // Always after the newest, so the names keep their order.
    let when = crate::library::now().max(all.first().map(|c| c.when + 1).unwrap_or(0));
    let man = Manifest {
        format: 1,
        game: id.into(),
        made: when,
        device: device_name(),
        build: build_of(g).into(),
        played: g.played_secs,
        hash: hash.into(),
        spots: spots.iter().map(|s| s.template.clone()).collect(),
        files: infos.to_vec(),
        left_out: not_whole(now),
    };
    let file = d.join(format!("{when}.zip"));
    let part = d.join(format!("{when}.part"));
    crate::manage::clear_broken_off(&d);
    let _unfinished = crate::manage::Unfinished(part.clone());
    {
        let mut z = zip::ZipWriter::new(fs::File::create(&part)?);
        let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        z.start_file("rlsave.json", o).map_err(|e| Error::Msg(e.to_string()))?;
        z.write_all(&serde_json::to_vec_pretty(&man).unwrap_or_default())?;
        let shas: HashMap<(usize, &str), &str> = infos.iter().map(|f| ((f.spot, f.rel.as_str()), f.sha256.as_str())).collect();
        for e in entries {
            if !shas.contains_key(&(e.spot, e.rel.as_str())) {
                continue;
            }
            z.start_file(format!("{}/{}", e.spot, e.rel), o).map_err(|er| Error::Msg(er.to_string()))?;
            io::copy(&mut fs::File::open(&e.abs)?, &mut z)?;
        }
        crate::manage::finish_copy(z)?;
    }
    fs::rename(&part, &file)?;
    let all: Vec<PathBuf> = list(app_dir, id, g).into_iter().map(|c| d.join(c.name)).collect();
    let too_many = all.len().saturating_sub(KEEP);
    for old in all.iter().rev().filter(|p| !in_use.contains(p)).take(too_many) {
        let _ = fs::remove_file(old);
    }
    let size = fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    Ok(Copy { name: format!("{when}.zip"), when, size, files: infos.len(), hash: hash.into(), device: man.device, played: man.played, whole: man.left_out.is_empty() })
}

/// The game's save folders now, when its developer or the catalog moved them since the copy was
/// made (Hookshot's saves going from {home}/Games into its library folder): the copy's folder N
/// goes into folder N now. Only for folders the developer or the catalog named (the player's own
/// folders are matched before this). Not when the count differs, when a
/// folder only changed places in the list, or when a folder is the game's whole folder.
fn moved_places(copy: &[String], now: &[Spot]) -> Option<Vec<Spot>> {
    if now.is_empty() || now.len() != copy.len() {
        return None;
    }
    if !now.iter().all(|s| matches!(s.from, "developer" | "catalog")) {
        return None;
    }
    if now.iter().any(|s| s.template.trim_end_matches(['/', '\\']) == "{install}") {
        return None;
    }
    let moved = copy.iter().zip(now).any(|(t, s)| *t != s.template);
    if !moved {
        return None;
    }
    let reordered = copy.iter().enumerate().any(|(i, t)| now.iter().enumerate().any(|(j, s)| i != j && s.template == *t));
    if reordered {
        return None;
    }
    // A pattern's files sit beside it and a folder's files inside it: the two don't map onto
    // each other.
    let same_kind = copy.iter().zip(now).all(|(t, s)| t.contains('*') == s.template.contains('*'));
    same_kind.then(|| now.to_vec())
}

/// A copy made on the other kind of device: a phone keeps a game's saves in its shared storage
/// (`{storage}`) or reaches them through the game's save door (`{door}`), a PC never does.
fn made_elsewhere(copy: &[String], android: bool) -> bool {
    let phone = |t: &String| t.starts_with("{storage}") || crate::door::is_door(t);
    if android { copy.iter().any(|t| !phone(t)) } else { copy.iter().any(phone) }
}

/// Said when a save file can't be written where the game reads it. The folder and the system's
/// reason go on the line under it: "Read-only file system (os error 30)" alone named neither.
pub const SAVE_NOT_WRITTEN: &str = "The save couldn't be written to its folder.";

fn not_written(path: &Path, e: io::Error) -> Error {
    Error::Msg(format!("{SAVE_NOT_WRITTEN}\n{}: {e}", path.display()))
}

/// Said when the saves here now couldn't be copied, so nothing was put over them.
pub(crate) const CURRENT_NOT_KEPT: &str = "The existing save could not be backed up. It was kept in place.";

/// Where a copy's file goes in the place it's from, which is at `root` on this PC.
fn file_place(place: &Spot, root: &Path, rel: &str) -> PathBuf {
    // The picker always selects a folder, even if it doesn't exist on this PC yet.
    if place.from == "player" {
        return root.join(rel);
    }
    // A file place (`{install}/game.sav`) is the file itself; a pattern's files sit beside it.
    let last = Path::new(&place.template).file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default();
    if last.contains('*') {
        return root.parent().unwrap_or(root).join(rel);
    }
    if rel == last && !root.is_dir() {
        return root.to_path_buf();
    }
    root.join(rel)
}

/// A save the copy would go over that nothing else holds: it differs from the copy's and isn't in
/// `here`, what can be copied now (it's too big for a save, or its folder is, or it can't be read).
fn lost_for_good(man: &Manifest, places: &[Spot], skip: &HashSet<usize>, here: &[FileInfo], g: &Installed) -> Option<PathBuf> {
    let held: HashSet<&str> = man.files.iter().chain(here).map(|f| f.sha256.as_str()).collect();
    let release: HashSet<String> = g.files.iter().map(|f| f.to_string_lossy().replace('\\', "/").to_lowercase()).collect();
    let roots: Vec<PathBuf> = places.iter().map(|s| resolve_for(&s.template, g)).collect();
    man.files.iter().filter(|f| !skip.contains(&f.spot)).find_map(|f| {
        let place = places.get(f.spot)?;
        // Not the player's saves, though an old copy can have them: logs and caches, and files the
        // release puts in the game's folder itself.
        let (folders, name) = f.rel.rsplit_once('/').unwrap_or(("", &f.rel));
        let a_save = is_save_file(name, 0) && !folders.split('/').any(skip_dir);
        let whole = place.template.trim_end_matches(['/', '\\']) == "{install}";
        if !a_save || !plain_save_path(&f.rel) || (whole && release.contains(&f.rel.to_lowercase())) {
            return None;
        }
        let file = file_place(place, &roots[f.spot], &f.rel);
        // Key files are never written over.
        if crate::inputs::excluded(g, &file) {
            return None;
        }
        let size = match fs::metadata(&file) {
            Ok(m) if m.is_file() => m.len(),
            Ok(_) => return None,
            Err(e) if matches!(e.kind(), io::ErrorKind::NotFound | io::ErrorKind::NotADirectory) => return None,
            Err(_) => return Some(file),
        };
        // A file that grew past the limit can't be in either copy. Don't read the whole thing.
        let kept = size <= MAX_FILE && sha_file(&file).is_ok_and(|sha| held.contains(sha.as_str()));
        (!kept).then_some(file)
    })
}

/// Keeps a copy of what's in a copy's own folders before that copy goes back into them, when they
/// hold something it doesn't, and says which copy that is. One made before does as well: putting the
/// same copy back again and again would push the others out. Nothing is written over saves that
/// couldn't be copied.
fn keep_whats_in_its_folders(app_dir: &Path, id: &str, zip_file: &Path, man: &Manifest, places: &[Spot], skip: &HashSet<usize>, g: &Installed) -> Result<Option<PathBuf>, Error> {
    let written: Vec<usize> = (0..places.len()).filter(|i| !skip.contains(i)).collect();
    let folders: Vec<Spot> = written.iter().map(|&i| places[i].clone()).collect();
    let now = current(app_dir, id, &folders, g);
    all_read(&now).map_err(|why| Error::Msg(format!("{CURRENT_NOT_KEPT}\n{why}")))?;
    let (_, here, hash, _) = &now;
    if let Some(file) = lost_for_good(man, places, skip, here, g) {
        return Err(Error::Msg(format!("{CURRENT_NOT_KEPT}\n{}", file.display())));
    }
    let copied: HashMap<(usize, &str), &str> = man.files.iter().map(|f| ((f.spot, f.rel.as_str()), f.sha256.as_str())).collect();
    let not_in_copy = here.iter().any(|f| copied.get(&(written[f.spot], f.rel.as_str())) != Some(&f.sha256.as_str()));
    if !not_in_copy {
        return Ok(None);
    }
    let d = dir_of(app_dir, id, g);
    let made_before = list(app_dir, id, g).into_iter().find(|c| c.hash == *hash && is_of(&d.join(&c.name), &folders));
    let copy = match made_before {
        Some(copy) => copy,
        None => write_copy(app_dir, id, &folders, g, &now, &[zip_file.to_path_buf()]).map_err(|why| Error::Msg(format!("{CURRENT_NOT_KEPT}\n{why}")))?,
    };
    Ok(Some(d.join(copy.name)))
}

/// Said when a copy has two different saves for one folder here and neither is known to be old. The
/// folder goes on the line under it.
pub const TWO_SAVES: &str = "This copy has two different saves for the same folder, and the launcher can't tell which one is newer. Nothing was changed.";

/// The places of a copy whose save is an old one, because another of its places has the newer save for
/// the same folder. Two places can be one folder here and two on the PC that made the copy: on a Mac
/// {local} and {config} are the same, so a Windows PC keeps the Mac's last save beside its own and sends
/// both. The save this PC has now, or had when it last synced, is the old one. One already known to be
/// old goes first: when the newer one is here, taking that out would leave the old one to be written
/// over it. An error when that doesn't leave one save: writing both would let the order of the places
/// decide which one stays.
fn leftovers(app_dir: &Path, id: &str, man: &Manifest, roots: &[PathBuf], skip: &HashSet<usize>, spots_now: &[Spot], here: &[FileInfo], g: &Installed) -> Result<HashSet<usize>, Error> {
    let has_saves = |i: &usize| !skip.contains(i) && man.files.iter().any(|f| f.spot == *i);
    let mut by_folder: std::collections::BTreeMap<&Path, Vec<usize>> = Default::default();
    for i in (0..roots.len()).filter(has_saves) {
        by_folder.entry(&roots[i]).or_default().push(i);
    }
    let mut old = HashSet::new();
    let (known_old, synced) = last_synced(app_dir, id, &man.hash, g);
    for (folder, places) in by_folder {
        let different = |places: &[usize]| -> std::collections::BTreeSet<String> { places.iter().map(|&i| place_hash(&man.files, i)).collect() };
        if different(&places).len() < 2 {
            continue;
        }
        let not_old: Vec<usize> = places.iter().copied().filter(|&i| !known_old.contains(&hash_in_its_place(&man.files, i))).collect();
        let mut saves: Vec<String> = different(if not_old.is_empty() { &places } else { &not_old }).into_iter().collect();
        let is_here = |i: &usize| resolve_for(&spots_now[*i].template, g) == folder;
        let now: Vec<String> = (0..spots_now.len()).filter(is_here).map(|i| place_hash(here, i)).collect();
        for known in [&now, &synced] {
            let rest: Vec<String> = saves.iter().filter(|s| !known.contains(s)).cloned().collect();
            if !rest.is_empty() {
                saves = rest;
            }
        }
        let [newest] = saves.as_slice() else {
            return Err(Error::Msg(format!("{TWO_SAVES}\n{}", folder.display())));
        };
        old.extend(places.into_iter().filter(|&i| place_hash(&man.files, i) != *newest));
    }
    Ok(old)
}

/// What this PC knows of the saves in the copy `putting_back`: those known to be old, as
/// `hash_in_its_place`, and all of the copy it last synced, as `place_hash`es. That one came from the
/// cloud, or it's one of this PC's own that went up. The old ones are known from the copy last put
/// back, and count when that is the last synced one or this very copy. In any other copy such a save
/// can be one the player went back to.
fn last_synced(app_dir: &Path, id: &str, putting_back: &str, g: &Installed) -> (Vec<String>, Vec<String>) {
    let st = state(app_dir, id);
    let is_synced = |hash: &str| !st.synced_hash.is_empty() && hash == st.synced_hash;
    let put_back = st.last_put_back.clone().unwrap_or_default();
    if is_synced(&put_back.hash) {
        return (put_back.old, put_back.saves);
    }
    let old = if put_back.hash == putting_back { put_back.old } else { vec![] };
    let sent = list(app_dir, id, g).into_iter().find(|c| is_synced(&c.hash));
    let sent = sent.and_then(|c| read_manifest(&dir_of(app_dir, id, g).join(c.name)));
    (old, sent.map(|m| place_hashes(&m.files)).unwrap_or_default())
}

/// Which of these places have a save of this PC's own: one that isn't just what another PC's copy left
/// there. `here`: the saves in them now.
fn with_own_saves(st: &State, spots: &[Spot], here: &[FileInfo], g: &Installed) -> Vec<bool> {
    let untouched = |i: usize| st.from_others.iter().any(|u| u.hash == place_hash(here, i) && resolve_for(&u.place, g) == resolve_for(&spots[i].template, g));
    (0..spots.len()).map(|i| here.iter().any(|f| f.spot == i) && !untouched(i)).collect()
}

/// The places of another PC's copy (`same`), with each one it has saves for where the game saves on this
/// PC (see `save_places`). The ones nothing is known about stay as they are.
#[allow(clippy::too_many_arguments)]
fn where_the_game_saves(app_dir: &Path, id: &str, man: &Manifest, same: &[Spot], skip: &HashSet<usize>, spots_now: &[Spot], now: &Current, own: &[bool], g: &Installed) -> Vec<Spot> {
    // With a place too big to look through, nobody knows where this PC's save is.
    let folders = if now.3.is_empty() { crate::save_places::Folders::of(app_dir, id, g) } else { None };
    let Some(folders) = folders else { return same.to_vec() };
    let has_saves = |i: usize| !skip.contains(&i) && man.files.iter().any(|f| f.spot == i);
    let first_from_another_build = !own.contains(&true) && !man.build.is_empty() && man.build != build_of(g);
    let place_here = |place: &str| {
        if first_from_another_build {
            return folders.place_for_this_build(place, spots_now, app_dir, g);
        }
        folders.place_here(place, spots_now, own, g)
    };
    let mut here = same.to_vec();
    for (i, spot) in here.iter_mut().enumerate().filter(|(i, _)| has_saves(*i)) {
        if let Some(template) = place_here(&same[i].template) {
            spot.template = template;
        }
    }
    here
}

/// Takes away the saves in these places that aren't in the copy being put back (`wanted`). Only what
/// one of the copies `kept` holds: a save the look before them missed (a slow drive) stays.
fn clear_the_rest(places: &[Spot], may_clear: &[bool], wanted: &HashSet<(usize, String)>, kept: &[PathBuf], g: &Installed) {
    let held: HashSet<String> = kept.iter().filter_map(|c| read_manifest(c)).flat_map(|m| m.files).map(|f| f.sha256).collect();
    for e in collect(places, g) {
        let extra = may_clear.get(e.spot).copied().unwrap_or(false) && !wanted.contains(&(e.spot, e.rel.clone()));
        if extra && sha_file(&e.abs).is_ok_and(|sha| held.contains(&sha)) {
            let _ = fs::remove_file(&e.abs);
        }
    }
}

/// Writes the files of a copy into its places, all but the ones in `skip`. `written` has the ones that
/// were, also when it fails on one.
fn write_saves(z: &mut zip::ZipArchive<fs::File>, places: &[Spot], roots: &[PathBuf], skip: &HashSet<usize>, g: &Installed, written: &mut HashSet<PathBuf>) -> Result<usize, Error> {
    let mut n = 0;
    for i in 0..z.len() {
        let mut e = z.by_index(i).map_err(|e| Error::Msg(e.to_string()))?;
        if e.is_dir() || e.name() == "rlsave.json" {
            continue;
        }
        let name = e.name().to_string();
        let Some((spot, rel)) = name.split_once('/') else { continue };
        let Ok(spot) = spot.parse::<usize>() else { continue };
        let (Some(place), Some(root)) = (places.get(spot), roots.get(spot)) else { continue };
        if skip.contains(&spot) {
            continue;
        }
        if !plain_save_path(rel) {
            continue;
        }
        let dest = file_place(place, root, rel);
        if let Some(d) = dest.parent() {
            fs::create_dir_all(d).map_err(|why| not_written(d, why))?;
        }
        if crate::inputs::excluded(g, &dest) { continue; }
        let tmp = dest.with_extension(UNFINISHED);
        let mut out = fs::File::create(&tmp).map_err(|why| not_written(&dest, why))?;
        io::copy(&mut e, &mut out).map_err(|why| not_written(&dest, why))?;
        // Closed before the rename: Windows won't rename a file that's still open.
        drop(out);
        fs::rename(&tmp, &dest).map_err(|why| not_written(&dest, why))?;
        written.insert(dest);
        n += 1;
    }
    Ok(n)
}

/// Puts a copy's files back where the game reads them, on this PC. Saves that are there now and
/// aren't in the copy are taken away, so the game sees exactly what was copied; what was there is
/// kept as a copy first, so this can be undone. A place that another PC's copy has nothing from keeps
/// its saves: the game there may save in another of its places. What that copy has goes where the
/// game here saves (see `save_places`).
pub fn restore(app_dir: &Path, id: &str, zip_file: &Path, spots_now: &[Spot], g: &Installed) -> Result<usize, Error> {
    let man = read_manifest(zip_file).ok_or_else(|| Error::Msg("That isn't a save copy.".into()))?;
    // A picked folder belongs to this PC: another PC may have a different user/profile ID in
    // its path. Copies already hold each folder's contents, so keep their indices and use this
    // PC's folders for both writing and clearing. Old copies need no format change.
    let same: Vec<Spot> = if !spots_now.is_empty() && spots_now.iter().all(|s| s.from == "player") {
        if man.spots.len() != spots_now.len() {
            return Err(Error::Msg(format!("This copy has {} save folders, but you picked {} on this PC. Pick the same number of folders in the same order as on the PC that made the copy, then try again.", man.spots.len(), spots_now.len())));
        }
        // A known folder at another index means these were reordered. Mapping by index would
        // swap saves; reordering the copy's indices would change its checksum for cloud sync.
        if man.spots.iter().enumerate().any(|(i, t)| spots_now.iter().enumerate().any(|(j, s)| i != j && s.template == *t)) {
            return Err(Error::Msg("These save folders are in a different order from the copy. Pick them in the same order as on the PC that made the copy, then try again.".into()));
        }
        spots_now.to_vec()
    } else if let Some(now) = moved_places(&man.spots, spots_now) {
        crate::trail::note(format!("Saves {id}: the copy's save folders moved ({} -> {}), restored into the new ones", man.spots.join(", "), now.iter().map(|s| s.template.as_str()).collect::<Vec<_>>().join(", ")));
        now
    } else if made_elsewhere(&man.spots, cfg!(target_os = "android")) {
        // A phone's copy on a PC, or a PC's on a phone (a game whose builds share saves): its folders
        // don't exist here, and only lining them up with this device's own says where its files go.
        let (made, here) = if cfg!(target_os = "android") { ("a PC", "this phone") } else { ("a phone", "this PC") };
        return Err(Error::Msg(format!("This copy was made on {made}, and its {} save folders don't line up with this game's {} on {here}, so it wasn't put back. Your saves here weren't changed.", man.spots.len(), spots_now.len())));
    } else if is_of_copies(&man, app_dir, g) {
        return Err(Error::Msg(OWN_COPIES.into()));
    } else {
        man.spots.iter().map(|t| Spot { template: t.clone(), from: "copy" }).collect()
    };
    let roots: Vec<PathBuf> = same.iter().map(|s| resolve_for(&s.template, g)).collect();
    let today: HashSet<&str> = spots_now.iter().map(|s| s.template.as_str()).collect();
    // A place in the game's folder that holds programs and isn't one of its save places anymore (a
    // runtime an older version mistook for saves): left as it is.
    let mut skip: HashSet<usize> = same.iter().enumerate().filter(|(i, s)| (s.template.starts_with("{install}/") || s.template.starts_with("{data}/")) && !today.contains(s.template.as_str()) && roots.get(*i).map(|r| holds_programs(r)).unwrap_or(false)).map(|(i, _)| i).collect();
    // Saves in a place that was too big to look through can't be kept, so nothing is written there.
    let now = current(app_dir, id, spots_now, g);
    all_read(&now).map_err(|why| Error::Msg(format!("{CURRENT_NOT_KEPT}\n{why}")))?;
    let writes_into = |place: &Path| man.files.iter().any(|f| !skip.contains(&f.spot) && roots.get(f.spot).is_some_and(|r| r == place));
    // One save that's too big only matters to a copy that has it: lost_for_good looks at that.
    let places = now.3.iter().filter(|l| l.file.is_none());
    let not_seen: Vec<LeftOut> = places.filter(|l| writes_into(&resolve_for(&spots_now[l.spot].template, g))).cloned().collect();
    if !not_seen.is_empty() {
        return Err(Error::Msg(format!("{CURRENT_NOT_KEPT}\n{}", too_big_error(g, spots_now, &not_seen))));
    }
    let from_another_pc = man.device != device_name();
    let st = state(app_dir, id);
    let own = with_own_saves(&st, spots_now, &now.1, g);
    let here = if from_another_pc { where_the_game_saves(app_dir, id, &man, &same, &skip, spots_now, &now, &own, g) } else { same.clone() };
    let moved: Vec<usize> = (0..same.len()).filter(|&i| here[i].template != same[i].template).collect();
    let roots_here: Vec<PathBuf> = here.iter().map(|s| resolve_for(&s.template, g)).collect();
    // Two saves of the copy can come together in one folder now. When nothing says which is newer,
    // each goes to its own place, as for a game that doesn't say which of its places belong together.
    let settled = if moved.is_empty() { None } else { leftovers(app_dir, id, &man, &roots_here, &skip, spots_now, &now.1, g).ok() };
    let came_from: Vec<Spot> = moved.iter().filter(|_| settled.is_some()).map(|&i| same[i].clone()).collect();
    let (same, roots, old) = match settled {
        Some(old) => (here, roots_here, old),
        None => {
            let old = leftovers(app_dir, id, &man, &roots, &skip, spots_now, &now.1, g)?;
            (same, roots, old)
        }
    };
    for s in &came_from {
        crate::trail::note(format!("Saves {id}: the copy's save in {} went where the game here saves", s.template));
    }
    let put_back = PutBack { hash: man.hash.clone(), saves: place_hashes(&man.files), old: old.iter().map(|&i| hash_in_its_place(&man.files, i)).collect() };
    skip.extend(old);
    // The copy goes back into its own folders when the game's have changed since (a new release, or
    // an old copy). Those aren't looked at with today's folders below, so what's in them now, and not
    // in the copy, is kept as well. First, so the newest copy stays the one of today's folders.
    let mut in_use = vec![zip_file.to_path_buf()];
    if same.iter().any(|s| s.from == "copy" && !today.contains(s.template.as_str())) {
        in_use.extend(keep_whats_in_its_folders(app_dir, id, zip_file, &man, &same, &skip, g)?);
    } else if let Some(file) = lost_for_good(&man, &same, &skip, &now.1, g) {
        // Today's folders can miss a save too. A folder we couldn't list can still take a write.
        return Err(Error::Msg(format!("{CURRENT_NOT_KEPT}\n{}", file.display())));
    }
    // What's there now, kept first.
    // Kept means a copy of it exists: a new one now, or the newest one already matches (backup
    // makes no new copy then). Nothing found is not kept.
    let found_now = !now.0.is_empty();
    let kept = match backup_current(app_dir, id, spots_now, g, &now, &in_use) {
        Ok(Some(_)) => true,
        Ok(None) => found_now,
        // Saves are here and no copy of them could be made (a full drive): the other save would
        // replace the only one there is, so they stay.
        Err(why) if found_now => return Err(Error::Msg(format!("{CURRENT_NOT_KEPT}\n{why}"))),
        Err(_) => false,
    };
    let mut z = zip::ZipArchive::new(fs::File::open(zip_file)?).map_err(|e| Error::Msg(e.to_string()))?;
    let wanted: HashSet<(usize, String)> = man.files.iter().map(|f| (f.spot, f.rel.clone())).collect();
    // Saves in the same places that the copy doesn't have: only once what's there now is safely
    // kept, and never in the game's own folder as a whole, where other files live too.
    if kept {
        // Where extra saves can go: places the game's developer, the catalog or the player named
        // (never the game's whole folder), and places outside the game's folder. Not a place inside
        // the game's folder that only the copy names (older launchers guessed those), or one that
        // holds programs: those can be part of the game (a runtime it downloaded).
        let named = |t: &str| spots_now.iter().any(|s| s.template == t && matches!(s.from, "developer" | "catalog" | "player"));
        let may_clear: Vec<bool> = same
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let t = &s.template;
                let whole = t.trim_end_matches(['/', '\\']) == "{install}";
                let in_game = t.starts_with("{install}") || t.starts_with("{data}");
                // The copy doesn't know which saves this place had.
                let not_in_copy = man.left_out.contains(&i);
                let maybe_unused_there = from_another_pc && !man.files.iter().any(|f| f.spot == i);
                !skip.contains(&i) && !maybe_unused_there && !whole && !not_in_copy && (!in_game || named(t)) && !roots.get(i).map(|r| holds_programs(r)).unwrap_or(true)
            })
            .collect();
        // The newest copy is the one of today's saves.
        in_use.extend(list(app_dir, id, g).first().map(|c| dir_of(app_dir, id, g).join(&c.name)));
        clear_the_rest(&same, &may_clear, &wanted, &in_use, g);
        // What an earlier copy left in the other PC's folder is older than this one. It would go up
        // with this PC's next save, and no PC could tell anymore which of the two is newer.
        let only_saves = |s: &Spot| no_slash(&s.template) != "{install}" && !holds_programs(&resolve_for(&s.template, g));
        let may_clear: Vec<bool> = came_from.iter().map(only_saves).collect();
        clear_the_rest(&came_from, &may_clear, &HashSet::new(), &in_use, g);
    }
    let mut written: HashSet<PathBuf> = HashSet::new();
    let put = write_saves(&mut z, &same, &roots, &skip, g, &mut written);
    // What was written when it fails is looked at below.
    if put.is_ok() {
        // A game reached through its save door gets the files only now. Before the copy counts as
        // put back: when the game didn't take them, its saves are as they were and must still be
        // seen so.
        crate::door::push(g, &same)?;
    }
    let places: Vec<String> = same.iter().map(|s| s.template.clone()).collect();
    let known: HashSet<SaveName> = had(app_dir, id, g).into_iter().collect();
    let new: Vec<SaveName> = names_in(&man.files, &places).into_iter().filter(|n| !known.contains(n)).collect();
    let after = found(app_dir, id, spots_now, g);
    let found_after: HashSet<&PathBuf> = after.0.iter().map(|e| &e.abs).collect();
    let just_the_copy = found_after == written.iter().collect();
    let lies_elsewhere = (just_the_copy && after.2 != man.hash).then(|| Elsewhere { copy: man.hash.clone(), here: after.2.clone() });
    // In a place without a save of this PC's own, the copy's is no sign that the game saves there.
    let still_untouched: Vec<bool> = with_own_saves(&st, spots_now, &after.1, g).into_iter().map(|own| !own).collect();
    let just_written = |i: usize| after.0.iter().any(|e| e.spot == i && written.contains(&e.abs));
    let from_others: Vec<Untouched> = (0..spots_now.len())
        .filter(|&i| after.1.iter().any(|f| f.spot == i))
        .filter(|&i| still_untouched[i] || (from_another_pc && !own[i] && just_written(i)))
        .map(|i| Untouched { place: spots_now[i].template.clone(), hash: place_hash(&after.1, i) })
        .collect();
    let n = match put {
        Ok(n) => n,
        // What it did write isn't this PC's own save either.
        Err(why) => {
            set_state_saves_replaced(app_dir, id, &state(app_dir, id), |s| s.from_others = from_others.clone());
            return Err(why);
        }
    };
    set_state_saves_replaced(app_dir, id, &state(app_dir, id), |s| {
        s.put_back(&man.hash);
        s.lies_elsewhere = lies_elsewhere.clone();
        s.from_others = from_others.clone();
        // This PC's own copies are in its list, so putting one back doesn't forget what the other PC sent.
        if from_another_pc {
            s.last_put_back = Some(put_back.clone());
        }
        s.also_saves.extend(new.iter().filter(|n| !s.also_saves.contains(n)).cloned().collect::<Vec<_>>());
    });
    Ok(n)
}

/// Said when the saves here changed after they were checked, so a cloud save wasn't put over them.
pub const CHANGED_SINCE_CHECK: &str = "Your saves on this PC changed while the cloud save was downloading, so they weren't replaced. Sync again to choose which one to keep.";

/// `restore`, but only over the saves that were checked: `checked` is their set's checksum as
/// `current` gave it. A game opened outside the launcher can save while a cloud save downloads,
/// and that newer save would be replaced without the player being asked. A save made in the
/// milliseconds between this check and `restore`'s own backup isn't seen: accepted, as that
/// backup still keeps what was there.
pub fn restore_if_unchanged(app_dir: &Path, id: &str, zip_file: &Path, spots_now: &[Spot], g: &Installed, checked: &str) -> Result<usize, Error> {
    let (_, _, now, _) = current(app_dir, id, spots_now, g);
    if now != checked {
        return Err(Error::Msg(CHANGED_SINCE_CHECK.into()));
    }
    restore(app_dir, id, zip_file, spots_now, g)
}

pub fn manifest(zip_file: &Path) -> Option<Manifest> {
    read_manifest(zip_file)
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ShareFile {
    path: PathBuf,
    hash: String,
    pub modified: Option<std::time::SystemTime>,
    #[serde(default)]
    pub is_dir: bool,
}

impl ShareFile {
    pub fn when(&self) -> Option<u64> {
        self.modified.map(|t| t.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs())
    }
}

fn share_dir_files(path: &Path) -> Option<Vec<(String, PathBuf, u64)>> {
    let mut files = Vec::new();
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() && !is_save_link(&m) => {
            if !walk(path, &mut files, &HashSet::new(), chosen_root().as_deref(), SPOT_MAX, WALK_SECS, true) { return None; }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        _ => return None,
    }
    Some(files)
}

fn share_path_allowed(g: &Installed, path: &Path) -> bool {
    !crate::inputs::excluded(g, path) && !g.files.iter().any(|f| lower(&g.path.join(f)) == lower(path))
}

/// Compare a save at one known location. A selected folder is a save set even when it has one slot.
pub fn share_file(spot: &Spot, g: &Installed, peer: Option<&ShareFile>) -> Option<ShareFile> {
    if !matches!(spot.from, "developer" | "catalog" | "player") { return None; }
    let place = resolve_for(&spot.template, g);
    let name = place.file_name()?.to_str()?;
    if name.contains('*') || lower(&place) == lower(&g.path) { return None; }
    if let Ok(install) = g.path.canonicalize() {
        if place.canonicalize().is_ok_and(|p| p == install) { return None; }
    }
    // A version that never ran hasn't made its save folder yet: an empty folder, when the save
    // that would go in it is a folder too.
    let not_made = peer.is_some_and(|p| p.is_dir) && fs::symlink_metadata(&place).is_err_and(|e| e.kind() == io::ErrorKind::NotFound);
    let folder = spot.from == "player" || place.is_dir() || not_made;
    if !folder || peer.is_some_and(|p| !p.is_dir) {
        if peer.is_some_and(|p| p.is_dir) { return None; }
        let path = if folder {
            let name = peer?.path.file_name()?;
            let files = share_dir_files(&place)?;
            if !files.is_empty() && (files.len() != 1 || files[0].1 != place.join(name)) { return None; }
            place.join(name)
        } else {
            place
        };
        let name = path.file_name()?.to_str()?;
        if !share_path_allowed(g, &path) { return None; }
        return match fs::symlink_metadata(&path) {
            Ok(m) if m.is_file() && !is_save_link(&m) && is_save_file(name, m.len()) => {
                Some(ShareFile { hash: sha_file(&path).ok()?, modified: Some(m.modified().ok()?), path, is_dir: false })
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound && peer.is_some() && is_save_file(name, 0) => {
                if peer?.path.file_name()? != name { return None; }
                Some(ShareFile { path, hash: String::new(), modified: None, is_dir: false })
            }
            _ => None,
        };
    }
    if holds_programs(&place) { return None; }
    let files = share_dir_files(&place)?;
    if files.is_empty() && peer.is_none() { return None; }
    let mut modified = None;
    let mut infos = Vec::new();
    for (rel, abs, size) in files {
        if !share_path_allowed(g, &place.join(&rel)) { return None; }
        modified = modified.max(Some(fs::metadata(&abs).ok()?.modified().ok()?));
        infos.push(FileInfo { spot: 0, rel, size, sha256: sha_file(&abs).ok()? });
    }
    let hash = if infos.is_empty() { String::new() } else { set_hash(&infos) };
    Some(ShareFile { path: place, hash, modified, is_dir: true })
}

pub fn share_pair(spot: &Spot, g: &Installed, mut source: ShareFile) -> Option<(ShareFile, ShareFile)> {
    if let Some(target) = share_file(spot, g, Some(&source)) {
        return Some((source, target));
    }
    let place = resolve_for(&spot.template, g);
    if !source.is_dir || spot.from == "player" || place.is_dir() { return None; }
    let files = share_dir_files(&source.path)?;
    let [(rel, path, _)] = files.as_slice() else { return None };
    if Path::new(rel).file_name()? != rel.as_str() { return None; }
    source = ShareFile { path: path.clone(), hash: sha_file(path).ok()?, modified: source.modified, is_dir: false };
    let target = share_file(spot, g, Some(&source))?;
    Some((source, target))
}

pub fn newer_save(source: &ShareFile, target: &ShareFile) -> bool {
    lower(&source.path) != lower(&target.path) && source.hash != target.hash && source.modified > target.modified
}

pub fn share_save(app_dir: &Path, id: &str, spot: &Spot, g: &Installed, source: &ShareFile, target: &ShareFile) -> Result<(), Error> {
    let changed = || Error::Msg("The saves changed. Check them again before copying.".into());
    if !newer_save(source, target) || share_file(spot, g, Some(source)).as_ref() != Some(target) {
        return Err(changed());
    }
    // Check the contents of the recovery copy before replacing the live save.
    if target.modified.is_some() {
        backup(app_dir, id, std::slice::from_ref(spot), g)?;
        let saved = list(app_dir, id, g).into_iter().next().ok_or_else(changed)?;
        let zip_path = dir_of(app_dir, id, g).join(saved.name);
        if !target.is_dir {
            let mut zip = zip::ZipArchive::new(fs::File::open(&zip_path)?)
                .map_err(|e| Error::Msg(e.to_string()))?;
            let entry = format!("0/{}", target.path.file_name().unwrap().to_string_lossy());
            let mut copy = Vec::new();
            zip.by_name(&entry).map_err(|e| Error::Msg(e.to_string()))?.take(MAX_FILE + 1).read_to_end(&mut copy)?;
            if copy.len() as u64 > MAX_FILE || hex::encode(Sha256::digest(&copy)) != target.hash {
                return Err(Error::Msg(CURRENT_NOT_KEPT.into()));
            }
        } else {
            let man = read_manifest(&zip_path).ok_or_else(changed)?;
            let mut zip = zip::ZipArchive::new(fs::File::open(&zip_path)?)
                .map_err(|e| Error::Msg(e.to_string()))?;
            // Not `man.hash`: that can be the checksum these saves have on another PC (see `current`).
            if set_hash(&man.files) != target.hash {
                return Err(Error::Msg(CURRENT_NOT_KEPT.into()));
            }
            for file in &man.files {
                let mut bytes = Vec::new();
                let name = format!("0/{}", file.rel);
                zip.by_name(&name).map_err(|e| Error::Msg(e.to_string()))?.take(MAX_FILE + 1).read_to_end(&mut bytes)?;
                if bytes.len() as u64 != file.size || hex::encode(Sha256::digest(&bytes)) != file.sha256 {
                    return Err(Error::Msg(CURRENT_NOT_KEPT.into()));
                }
            }
        }
    }

    if !source.is_dir && !target.is_dir {
        let mut bytes = Vec::new();
        fs::File::open(&source.path)?.take(MAX_FILE + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_FILE || hex::encode(Sha256::digest(&bytes)) != source.hash {
            return Err(changed());
        }
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let parent = target.path.parent().ok_or_else(changed)?;
        // A version that never saved may not have its save folder yet.
        fs::create_dir_all(parent)?;
        // Not inside a folder the player picked: checked again below, it must hold only the save.
        let place = resolve_for(&spot.template, g);
        let beside = if parent == place { place.parent().ok_or_else(changed)? } else { parent };
        let temp = beside.join(format!(".recomplauncher-save-{}-{n}.tmp", std::process::id()));
        let mut file = fs::File::create_new(&temp)?;
        let staged = (|| -> Result<(), Error> {
            file.write_all(&bytes)?;
            file.set_modified(source.modified.ok_or_else(changed)?)?;
            file.sync_all()?;
            drop(file);
            if share_file(spot, g, Some(source)).as_ref() != Some(target) {
                return Err(changed());
            }
            fs::rename(&temp, &target.path)?;
            Ok(())
        })();
        if staged.is_err() {
            let _ = fs::remove_file(temp);
        }
        staged?;
    } else if source.is_dir && target.is_dir {
        let src_found = share_dir_files(&source.path).ok_or_else(changed)?;
        let parent = target.path.parent().ok_or_else(changed)?;
        fs::create_dir_all(parent)?;
        let source_root = source.path.canonicalize()?;
        let target_root = match target.path.canonicalize() {
            Ok(path) => path,
            Err(e) if e.kind() == io::ErrorKind::NotFound => parent.canonicalize()?.join(target.path.file_name().ok_or_else(changed)?),
            Err(e) => return Err(e.into()),
        };
        if source_root.starts_with(&target_root) || target_root.starts_with(&source_root) { return Err(changed()); }
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let temp_dir = target.path.with_file_name(format!(".recomplauncher-savedir-{}-{n}.tmp", std::process::id()));
        fs::create_dir(&temp_dir)?;
        let mut keep_previous = false;
        let staged = (|| -> Result<(), Error> {
            let incoming = temp_dir.join("incoming");
            let previous = temp_dir.join("previous");
            fs::create_dir(&incoming)?;
            let mut staged_infos = Vec::new();
            for (rel, abs_src, size) in &src_found {
                if !share_path_allowed(g, &target.path.join(rel)) { return Err(changed()); }
                let temp_dest = incoming.join(rel);
                if let Some(parent) = temp_dest.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut bytes = Vec::new();
                fs::File::open(abs_src)?.take(MAX_FILE + 1).read_to_end(&mut bytes)?;
                if bytes.len() as u64 != *size {
                    return Err(changed());
                }
                let sha256 = hex::encode(Sha256::digest(&bytes));
                staged_infos.push(FileInfo {
                    spot: 0,
                    rel: rel.clone(),
                    size: *size,
                    sha256,
                });
                let mut f = fs::File::create_new(&temp_dest)?;
                f.write_all(&bytes)?;
                f.set_modified(fs::metadata(abs_src)?.modified()?)?;
                f.sync_all()?;
            }
            if set_hash(&staged_infos) != source.hash {
                return Err(changed());
            }

            if share_file(spot, g, Some(source)).as_ref() != Some(target) {
                return Err(changed());
            }
            let moved = target.path.try_exists()?;
            if moved { fs::rename(&target.path, &previous)?; }
            if let Err(e) = fs::rename(&incoming, &target.path) {
                if moved && fs::rename(&previous, &target.path).is_err() {
                    keep_previous = true;
                    return Err(Error::Msg(format!("The save could not be copied. The original is at {}.", previous.display())));
                }
                return Err(e.into());
            }
            Ok(())
        })();
        if !keep_previous {
            let _ = fs::remove_dir_all(&temp_dir);
        }
        staged?;
    } else {
        return Err(changed());
    }

    set_state_saves_replaced(app_dir, id, &state(app_dir, id), |s| s.pending = None);
    Ok(())
}

/// What switching completely to another version did with the old version's save (switch_save).
#[derive(Debug, PartialEq, Eq)]
pub enum SwitchSave {
    /// The old version's save is in the new one now.
    Copied,
    /// The new version has a save of its own already, so it was kept.
    KeptOwn,
    /// Nothing to bring: the old version has no save, or both have the same one.
    Nothing,
}

/// The old version's save isn't one file or one folder the launcher can copy.
pub const SWITCH_SAVE_CANT: &str = "The launcher can't copy the saves of the version you're switching from.";
/// The two versions keep their saves in different ways.
pub const SWITCH_SAVE_LAYOUT: &str = "The two versions keep their saves in different ways, so the old one's can't go in the new one.";

/// Whether the save at `from_spot` could go to `to`, a place the catalog names for a version that
/// isn't installed yet: `switch_save`'s rules, as far as they can be told without its folder. True
/// when there's no save to bring.
pub fn switch_fits(from_spot: &Spot, from_g: &Installed, to: &Spot) -> bool {
    match share_file(from_spot, from_g, None) {
        // One file only goes to a file of the same name (share_file).
        Some(save) if !save.is_dir => save.path.file_name() == Path::new(&to.template).file_name(),
        Some(_) => true,
        None => no_save_at(&resolve_for(&from_spot.template, from_g)),
    }
}

/// Switching completely from one version of a game (`from_spot`, `from_g`) to another (`spot`,
/// `g`, under `id`): the old version's save goes into the new one only when the new one has none
/// yet. One it already has is never written over, even when it's older: on a second PC, the new
/// version's save may have just come back from the cloud, and the old one written over it would
/// then go up to the cloud in its place.
pub fn switch_save(app_dir: &Path, id: &str, spot: &Spot, g: &Installed, from_spot: &Spot, from_g: &Installed) -> Result<SwitchSave, Error> {
    if from_spot.template.contains('*') {
        return Err(Error::Msg(SWITCH_SAVE_CANT.into()));
    }
    let Some(source) = share_file(from_spot, from_g, None) else {
        let place = resolve_for(&from_spot.template, from_g);
        if no_save_at(&place) {
            return Ok(SwitchSave::Nothing);
        }
        return Err(Error::Msg(SWITCH_SAVE_CANT.into()));
    };
    let Some((source, target)) = share_pair(spot, g, source) else {
        return Err(Error::Msg(SWITCH_SAVE_LAYOUT.into()));
    };
    if lower(&source.path) == lower(&target.path) || source.hash == target.hash {
        return Ok(SwitchSave::Nothing);
    }
    if target.modified.is_some() {
        return Ok(SwitchSave::KeptOwn);
    }
    share_save(app_dir, id, spot, g, &source, &target)?;
    Ok(SwitchSave::Copied)
}

/// Nothing is saved at `place` yet: it isn't there, or it's an empty folder.
fn no_save_at(place: &Path) -> bool {
    match fs::read_dir(place) {
        Ok(mut entries) => entries.next().is_none(),
        Err(e) => e.kind() == io::ErrorKind::NotFound,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    #[test]
    fn several_save_folders_the_player_picked() {
        let d = std::env::temp_dir().join(format!("rl-saves-many-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        for sub in ["TT-Xbox/saves", "ROTK-Xbox/saves"] {
            fs::create_dir_all(d.join(sub)).unwrap();
        }
        fs::write(d.join("TT-Xbox/saves/slot1.sav"), b"tt").unwrap();
        fs::write(d.join("ROTK-Xbox/saves/slot1.sav"), b"rotk").unwrap();
        let mut g = game(&d);
        let one = add_place(&[], &d.join("TT-Xbox/saves"), &g).unwrap();
        let two = add_place(&one, &d.join("ROTK-Xbox/saves"), &g).unwrap();
        assert_eq!(two, vec!["{install}/TT-Xbox/saves".to_string(), "{install}/ROTK-Xbox/saves".to_string()]);
        assert!(add_place(&two, &d.join("TT-Xbox/saves"), &g).is_err());
        assert!(add_place(&two, &d.join("TT-Xbox"), &g).is_err());
        g.save_place = Some(two[0].clone());
        g.more_save_places = vec![two[1].clone()];
        let s = spots(&[], &[], &g);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{install}/TT-Xbox/saves", "player"), ("{install}/ROTK-Xbox/saves", "player")]);
        // Both folders' files go in the backup, kept apart.
        let mut from: Vec<usize> = collect(&s, &g).iter().map(|e| e.spot).collect();
        from.sort();
        assert_eq!(from, vec![0, 1]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn small_bin_files_are_saves() {
        assert!(super::is_save_file("SaveData.bin", 300_000));
        assert!(super::is_save_file("profile.BIN", 64));
        assert!(!super::is_save_file("Track 01.bin", 400 * 1024 * 1024));
        assert!(!super::is_save_file("game.iso", 10));
    }

    use super::*;

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-saves-{n}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn game(dir: &Path) -> Installed {
        Installed { id: "g".into(), name: "Test Game".into(), path: dir.to_path_buf(), files: vec![PathBuf::from("game.exe"), PathBuf::from("data/a.bin")], played_secs: 60, ..Default::default() }
    }

    // A game installed in a library of the player's (the test's own `lib` folder).
    fn lib_game(d: &Path) -> Installed {
        crate::library::add_library_for_tests(&d.join("lib"));
        game(&d.join("lib/Game"))
    }

    // A game whose saves are in {install}/save, with one save file in it.
    fn game_with_a_save(d: &Path) -> (Installed, Vec<Spot>, PathBuf) {
        let g = lib_game(&d);
        fs::create_dir_all(d.join("lib/Game/save")).unwrap();
        fs::write(d.join("lib/Game/save/slot.sav"), b"one").unwrap();
        let s = spots(&["{install}/save".into()], &[], &g);
        (g, s, d.join("app"))
    }

    #[test]
    fn a_copy_of_the_save_ends_the_open_session() {
        let d = tmp("copy-ends-session");
        let (g, s, app) = game_with_a_save(&d);
        set_state(&app, "g", &State { after_play: true, ..Default::default() });
        backup(&app, "g", &s, &g).unwrap();
        assert!(!state(&app, "g").after_play);
    }

    #[test]
    fn a_save_already_copied_ends_the_open_session_too() {
        let d = tmp("copied-ends-session");
        let (g, s, app) = game_with_a_save(&d);
        backup(&app, "g", &s, &g).unwrap();
        let mut st = state(&app, "g");
        st.after_play = true;
        set_state(&app, "g", &st);
        assert!(backup(&app, "g", &s, &g).unwrap().is_none());
        assert!(!state(&app, "g").after_play);
    }

    #[test]
    fn a_folder_in_data_is_named_by_data() {
        let d = tmp("data-name");
        assert_eq!(templatize(&d.join("recompdata").join("saves"), &d, None), "{data}/saves");
        assert_eq!(templatize(&d.join("recompdata"), &d, None), "{data}");
        assert_eq!(templatize(&d.join("save"), &d, None), "{install}/save");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn data_as_a_save_place_leaves_out_caches_and_the_launchers_work_folders() {
        let d = tmp("data-skip");
        let data = d.join("recompdata");
        for sub in ["saves", "cache/shaders", ".recomplauncher-tmp", ".recomplauncher-game-update/old", "tmp"] {
            fs::create_dir_all(data.join(sub)).unwrap();
        }
        fs::write(data.join("saves/slot1.sav"), b"save").unwrap();
        fs::write(data.join("settings.toml"), b"x = 1").unwrap();
        fs::write(data.join("cache/shaders/a.bin"), b"cache").unwrap();
        fs::write(data.join(".recomplauncher-tmp/part.bin"), b"temp").unwrap();
        fs::write(data.join(".recomplauncher-game-update/old/old.sav"), b"old").unwrap();
        fs::write(data.join("tmp/x.sav"), b"temp").unwrap();
        let g = game(&d);
        let s = vec![Spot { template: "{data}".into(), from: "developer" }];
        let mut got: Vec<String> = collect(&s, &g).into_iter().map(|e| e.rel).collect();
        got.sort();
        assert_eq!(got, vec!["saves/slot1.sav", "settings.toml"]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn the_whole_game_folder_as_a_save_place_leaves_out_the_setup_temp_folder() {
        let d = tmp("install-skip");
        fs::create_dir_all(d.join(".recomplauncher-tmp")).unwrap();
        fs::write(d.join(".recomplauncher-tmp/half.sav"), b"temp").unwrap();
        fs::write(d.join("slot1.sav"), b"save").unwrap();
        let g = game(&d);
        let s = vec![Spot { template: "{install}".into(), from: "player" }];
        let got: Vec<String> = collect(&s, &g).into_iter().map(|e| e.rel).collect();
        assert_eq!(got, vec!["slot1.sav"]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_folder_written_with_a_slash_still_skips_release_files() {
        let d = tmp("install-slash");
        fs::write(d.join("level.dat"), b"release").unwrap();
        fs::write(d.join("slot.sav"), b"save").unwrap();
        let g = Installed { files: vec![PathBuf::from("level.dat")], ..game(&d) };
        let s = vec![Spot { template: "{install}/".into(), from: "developer" }];
        assert_eq!(files_inside(&s, &g, &[]).0, vec![PathBuf::from("slot.sav")]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn saves_in_data_are_kept_beside_the_library() {
        // What uninstalling with "keep a copy of its saves" relies on: the copy is outside the game.
        let d = tmp("data-keep");
        let app = d.join("app");
        let inst = d.join("lib").join("Game");
        fs::create_dir_all(inst.join("recompdata/saves")).unwrap();
        fs::write(inst.join("recompdata/saves/slot1.sav"), b"save").unwrap();
        let g = game(&inst);
        let s = vec![Spot { template: "{data}/saves".into(), from: "developer" }];
        assert_eq!(files_inside(&s, &g, &[]).0, vec![PathBuf::from("recompdata").join("saves").join("slot1.sav")]);
        let copy = backup(&app, "g", &s, &g).unwrap().unwrap();
        let kept = dir_of(&app, "g", &g).join(&copy.name);
        assert!(kept.is_file() && !kept.starts_with(&inst), "{}", kept.display());
        fs::remove_dir_all(&inst).unwrap();
        assert!(kept.is_file(), "the copy outlives the game's folder");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn nothing_known_means_no_save_places() {
        let g = game(Path::new("/games/test"));
        assert!(spots(&[], &[], &g).is_empty());
    }

    #[test]
    fn the_catalog_says_when_the_developer_does_not() {
        let g = game(Path::new("/games/test"));
        let s = spots(&[], &["{local}/Test/saves".into()], &g);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{local}/Test/saves", "catalog")]);
    }

    #[test]
    fn the_backup_before_an_update_keeps_only_saves_in_the_game_folder() {
        let d = tmp("files-inside");
        let inst = d.join("inst");
        fs::create_dir_all(inst.join("save")).unwrap();
        fs::create_dir_all(inst.join("build/cache")).unwrap();
        fs::create_dir_all(d.join("elsewhere")).unwrap();
        fs::write(inst.join("save/slot1.sav"), "one").unwrap();
        fs::write(inst.join("build/cache/obj.o"), "not a save").unwrap();
        fs::write(inst.join("settings.toml"), "a=1").unwrap();
        fs::write(d.join("elsewhere/slot2.sav"), "two").unwrap();
        let g = game(&inst);
        let elsewhere = d.join("elsewhere").to_string_lossy().replace('\\', "/");
        let s = spots(&["{install}/save".into(), elsewhere], &[], &g);
        assert_eq!(files_inside(&s, &g, &[]).0, vec![PathBuf::from("save").join("slot1.sav")]);
        assert!(files_inside(&[], &g, &[]).0.is_empty());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn copies_go_beside_the_game_in_its_library() {
        let d = tmp("copies-home");
        let app = d.join("app");
        let g = lib_game(&d);
        assert_eq!(dir_of(&app, "g", &g), d.join("lib/.backups/Game/saves"));
        let full = crate::games::full("g", "two");
        assert_eq!(dir_of(&app, &full, &g), d.join("lib/.backups/Game/saves/two"));
        let own_build = Installed { local: true, ..g.clone() };
        assert_eq!(dir_of(&app, "g", &own_build), app.join("saves/g"));
    }

    #[test]
    fn copies_from_the_launchers_folder_move_beside_the_game_once() {
        let d = tmp("copies-gather");
        let app = d.join("app");
        let g = lib_game(&d);
        fs::create_dir_all(app.join("saves/g")).unwrap();
        fs::write(app.join("saves/g/100.zip"), b"old copy").unwrap();
        fs::write(app.join("saves/g/state.json"), b"{}").unwrap();
        assert_eq!(move_all(&app, std::slice::from_ref(&g), None).unwrap(), 1);
        assert_eq!(fs::read(d.join("lib/.backups/Game/saves/100.zip")).unwrap(), b"old copy");
        assert!(!app.join("saves/g/100.zip").exists());
        // This PC's notes stay in the launcher's folder.
        assert!(app.join("saves/g/state.json").is_file());
        assert_eq!(move_all(&app, std::slice::from_ref(&g), None).unwrap(), 0);
    }

    #[test]
    fn a_game_with_saves_of_its_own_moves_into_its_own_folder() {
        let d = tmp("copies-gather-sub");
        let app = d.join("app");
        let g = lib_game(&d);
        let full = crate::games::full("g", "two");
        fs::create_dir_all(app.join("saves").join(&full)).unwrap();
        fs::write(app.join("saves").join(&full).join("100.zip"), b"its copy").unwrap();
        move_all(&app, std::slice::from_ref(&g), None).unwrap();
        assert_eq!(fs::read(d.join("lib/.backups/Game/saves/two/100.zip")).unwrap(), b"its copy");
    }

    #[test]
    fn copies_go_to_the_players_folder() {
        let d = tmp("copies-root");
        let app = d.join("app");
        let g = lib_game(&d);
        let home = d.join("lib/.backups/Game/saves");
        fs::create_dir_all(&home).unwrap();
        fs::write(home.join("100.zip"), b"copy").unwrap();
        let mine = d.join("mine");
        assert_eq!(move_all(&app, std::slice::from_ref(&g), Some(&mine)).unwrap(), 1);
        assert_eq!(fs::read(mine.join("g/100.zip")).unwrap(), b"copy");
        assert!(!home.join("100.zip").exists());
    }

    #[test]
    fn a_game_brought_in_from_its_own_folder_keeps_its_copies_in_the_launchers_folder() {
        let d = tmp("copies-brought-in");
        let app = d.join("app");
        let g = game(&d.join("mine/Game"));
        fs::create_dir_all(d.join("mine/Game/save")).unwrap();
        fs::write(d.join("mine/Game/save/slot.sav"), b"one").unwrap();
        let s = spots(&["{install}/save".into()], &[], &g);
        let made = backup(&app, "g", &s, &g).unwrap().unwrap();
        assert!(app.join("backups/g/saves").join(&made.name).is_file());
        assert!(!d.join("mine/.backups").exists());
        assert_eq!(crate::backups_dir(&app, &g), app.join("backups/g"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_library_games_copies_stay_beside_it() {
        let d = tmp("copies-library");
        let (g, s, app) = game_with_a_save(&d);
        let made = backup(&app, "g", &s, &g).unwrap().unwrap();
        assert!(d.join("lib/.backups/Game/saves").join(&made.name).is_file());
        assert!(!app.join("backups").exists());
        assert_eq!(crate::backups_dir(&app, &g), d.join("lib/.backups/Game"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn copies_beside_a_brought_in_game_move_to_the_launchers_folder_once() {
        let d = tmp("copies-brought-in-move");
        let app = d.join("app");
        let g = game(&d.join("mine/Game"));
        let old = d.join("mine/.backups/Game");
        fs::create_dir_all(old.join("saves")).unwrap();
        fs::write(old.join("saves/100.zip"), b"cloud copy").unwrap();
        fs::write(old.join("200.zip"), b"update backup").unwrap();
        gather(&app, std::slice::from_ref(&g));
        assert_eq!(fs::read(app.join("backups/g/saves/100.zip")).unwrap(), b"cloud copy");
        assert_eq!(fs::read(app.join("backups/g/200.zip")).unwrap(), b"update backup");
        assert!(!old.exists());
        assert_eq!(move_all(&app, std::slice::from_ref(&g), None).unwrap(), 0);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn copies_that_cant_move_stay_where_they_were() {
        let d = tmp("copies-brought-in-stuck");
        let app = d.join("app");
        let g = game(&d.join("mine/Game"));
        let old = d.join("mine/.backups/Game");
        fs::create_dir_all(old.join("saves")).unwrap();
        fs::write(old.join("saves/100.zip"), b"cloud copy").unwrap();
        fs::write(old.join("200.zip"), b"update backup").unwrap();
        // Different files of the same names already where they'd go: nothing is replaced.
        fs::create_dir_all(app.join("backups/g/saves")).unwrap();
        fs::write(app.join("backups/g/saves/100.zip"), b"another copy").unwrap();
        fs::write(app.join("backups/g/200.zip"), b"another backup").unwrap();
        gather(&app, std::slice::from_ref(&g));
        assert_eq!(fs::read(old.join("saves/100.zip")).unwrap(), b"cloud copy");
        assert_eq!(fs::read(old.join("200.zip")).unwrap(), b"update backup");
        assert_eq!(fs::read(app.join("backups/g/saves/100.zip")).unwrap(), b"another copy");
        assert_eq!(fs::read(app.join("backups/g/200.zip")).unwrap(), b"another backup");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_moved_out_of_its_library_and_back_takes_its_copies_along() {
        let d = tmp("copies-move-out");
        let (g, s, app) = game_with_a_save(&d);
        let made = backup(&app, "g", &s, &g).unwrap().unwrap();
        let out = Installed { path: d.join("mine/Game"), ..g.clone() };
        crate::move_backups(&app, &g, &out);
        assert!(app.join("backups/g/saves").join(&made.name).is_file());
        assert!(list(&app, "g", &out).iter().any(|c| c.name == made.name));
        crate::move_backups(&app, &out, &g);
        assert!(d.join("lib/.backups/Game/saves").join(&made.name).is_file());
        let _ = fs::remove_dir_all(&d);
    }

    /// The `.part` files in a game's folder of copies.
    fn parts(app: &Path, g: &Installed) -> usize {
        fs::read_dir(dir_of(app, "g", g)).unwrap().flatten().filter(|f| f.path().extension().is_some_and(|x| x == "part")).count()
    }

    #[test]
    fn a_copy_that_breaks_off_leaves_nothing_behind() {
        let d = tmp("copy-broke-off");
        let (g, s, app) = game_with_a_save(&d);
        let first = backup(&app, "g", &s, &g).unwrap().unwrap();
        let copies = dir_of(&app, "g", &g);
        // The next copy is named one after the newest, and a folder is in the way of that name.
        fs::rename(copies.join(first.name), copies.join("5000000000.zip")).unwrap();
        fs::create_dir_all(copies.join("5000000001.zip/in-the-way")).unwrap();
        fs::write(g.path.join("save/slot.sav"), b"played on").unwrap();
        assert!(backup(&app, "g", &s, &g).is_err());
        assert_eq!(parts(&app, &g), 0);
        assert_eq!(list(&app, "g", &g).len(), 1);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn the_next_copy_clears_one_that_broke_off_long_ago() {
        let d = tmp("copy-clears");
        let (g, s, app) = game_with_a_save(&d);
        let old = dir_of(&app, "g", &g).join("100.part");
        fs::create_dir_all(old.parent().unwrap()).unwrap();
        fs::write(&old, b"half").unwrap();
        let two_days_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(2 * 24 * 60 * 60);
        fs::File::options().write(true).open(&old).unwrap().set_modified(two_days_ago).unwrap();
        backup(&app, "g", &s, &g).unwrap().unwrap();
        assert!(!old.exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn the_developer_comes_before_the_catalog() {
        let g = game(Path::new("/games/test"));
        let s = spots(&["{install}/save".into()], &["{local}/Test/saves".into()], &g);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{install}/save", "developer")]);
    }

    #[test]
    fn the_developers_folder_comes_before_one_the_player_picked() {
        let mut g = game(Path::new("/games/test"));
        g.save_place = Some("{install}/mine".into());
        let s = spots(&["{install}/save".into()], &[], &g);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{install}/save", "developer")]);
    }

    #[test]
    fn recomplaunchers_folder_comes_before_one_the_player_picked() {
        let mut g = game(Path::new("/games/test"));
        g.save_place = Some("{install}/mine".into());
        let s = spots(&[], &["{local}/Test/saves".into()], &g);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{local}/Test/saves", "catalog")]);
    }

    #[test]
    fn the_players_folder_counts_when_nobody_named_one() {
        let mut g = game(Path::new("/games/test"));
        g.save_place = Some("{install}/mine".into());
        let s = spots(&[], &[], &g);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{install}/mine", "player")]);
    }

    #[test]
    fn the_override_replaces_the_developers_folder_when_the_player_sets_up() {
        let g = game(Path::new("/games/test"));
        let named = spots(&["{install}/save".into()], &[], &g);
        let s = with_override(named, Some("{install}/real"), true);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{install}/real", "player")]);
    }

    #[test]
    fn the_override_replaces_recomplaunchers_folder_when_the_player_sets_up() {
        let g = game(Path::new("/games/test"));
        let named = spots(&[], &["{local}/Test/saves".into()], &g);
        let s = with_override(named, Some("{install}/real"), true);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{install}/real", "player")]);
    }

    #[test]
    fn easy_setup_ignores_a_left_over_override() {
        let g = game(Path::new("/games/test"));
        let named = spots(&["{install}/save".into()], &[], &g);
        let s = with_override(named, Some("{install}/real"), false);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{install}/save", "developer")]);
    }

    #[test]
    fn the_override_is_not_used_over_several_named_folders() {
        let g = game(Path::new("/games/test"));
        let named = spots(&["{install}/one".into(), "{install}/two".into()], &[], &g);
        let s = with_override(named, Some("{install}/real"), true);
        assert_eq!(s.len(), 2);
    }

    #[test]
    fn an_override_can_be_a_plain_save_folder() {
        let d = tmp("override-plain");
        fs::create_dir_all(d.join("game")).unwrap();
        fs::create_dir_all(d.join("saves")).unwrap();
        fs::write(d.join("saves/slot.sav"), "save").unwrap();
        assert_eq!(override_refused(&d.join("saves"), &d.join("game"), None), None);
    }

    #[test]
    fn an_override_is_not_the_games_own_folder() {
        let d = tmp("override-game");
        assert_eq!(override_refused(&d, &d, None), Some(OVERRIDE_GAME_FOLDER));
    }

    #[test]
    fn an_override_is_not_a_folder_around_the_game() {
        let d = tmp("override-around");
        fs::create_dir_all(d.join("lib/game")).unwrap();
        assert_eq!(override_refused(&d.join("lib"), &d.join("lib/game"), None), Some(OVERRIDE_GAME_FOLDER));
    }

    #[test]
    fn an_override_is_not_the_home_folder() {
        let d = tmp("override-home");
        fs::create_dir_all(d.join("home")).unwrap();
        assert_eq!(override_refused(&d.join("home"), &d.join("game"), Some(&d.join("home"))), Some(OVERRIDE_TOO_BIG));
    }

    #[test]
    fn a_save_folder_is_not_the_shared_config_folder() {
        let d = tmp("shared-config");
        fs::create_dir_all(d.join(".config")).unwrap();
        assert_eq!(shared_refused(&d.join(".config"), Some(&d), None), Some(OVERRIDE_TOO_BIG));
    }

    #[test]
    fn a_save_folder_can_be_a_game_s_own_folder_in_config() {
        let d = tmp("shared-game");
        fs::create_dir_all(d.join(".config/Game")).unwrap();
        assert_eq!(shared_refused(&d.join(".config/Game"), Some(&d), None), None);
    }

    #[test]
    fn a_save_folder_is_not_the_steam_folder() {
        let d = tmp("shared-steam");
        fs::create_dir_all(d.join("Steam")).unwrap();
        assert_eq!(shared_refused(&d.join("Steam"), None, Some(&d.join("Steam"))), Some(OVERRIDE_TOO_BIG));
    }

    #[test]
    fn an_override_is_not_a_whole_drive() {
        let root = Path::new(if cfg!(windows) { "C:\\" } else { "/" });
        assert_eq!(override_refused(root, Path::new("/nowhere/game"), None), Some(OVERRIDE_TOO_BIG));
    }

    #[test]
    fn a_folder_too_big_to_look_through_is_not_said_to_be_free_of_programs() {
        // A small limit, not 4000 files: writing that many slows the tests that time a restart.
        let d = tmp("override-big");
        for i in 0..4 {
            fs::write(d.join(format!("{i}.txt")), "").unwrap();
        }
        assert_eq!(programs_within(&d, 3), None);
    }

    #[test]
    fn an_override_is_not_a_folder_with_programs() {
        let d = tmp("override-programs");
        fs::write(d.join("tool.dll"), "").unwrap();
        assert_eq!(override_refused(&d, Path::new("/nowhere/game"), None), Some(OVERRIDE_GAME_FOLDER));
    }

    #[test]
    fn the_override_is_not_used_when_nobody_named_a_folder() {
        assert!(!can_override(&[Spot { template: "{install}/mine".into(), from: "player" }], true));
    }

    #[test]
    fn an_old_pick_does_not_come_back_without_an_override() {
        let mut g = game(Path::new("/games/test"));
        g.save_place = Some("{install}/mine".into());
        let named = spots(&["{install}/save".into()], &[], &g);
        let s = with_override(named, None, true);
        assert_eq!(s.iter().map(|x| (x.template.as_str(), x.from)).collect::<Vec<_>>(), vec![("{install}/save", "developer")]);
    }

    #[test]
    fn sharing_keeps_the_previous_save_and_the_source() {
        let d = tmp("sharing-copy");
        let source = game(&d.join("source"));
        let target = game(&d.join("target"));
        let spot = Spot { template: "{install}/saves/slot.sav".into(), from: "developer" };
        for (g, data, seconds) in [(&source, b"new", 2000), (&target, b"old", 1000)] {
            fs::create_dir_all(g.path.join("saves")).unwrap();
            let mut file = fs::File::create(g.path.join("saves/slot.sav")).unwrap();
            file.write_all(data).unwrap();
            file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(seconds)).unwrap();
        }
        let from = share_file(&spot, &source, None).unwrap();
        let to = share_file(&spot, &target, Some(&from)).unwrap();
        let folder = Spot { template: "{install}/saves".into(), from: "player" };
        assert_eq!(share_file(&folder, &target, Some(&from)).as_ref(), Some(&to));
        let folder_source = share_file(&folder, &source, None).unwrap();
        let (paired_from, paired_to) = share_pair(&spot, &target, folder_source).unwrap();
        assert_eq!((&paired_from, &paired_to), (&from, &to));
        share_save(&d, "target", &spot, &target, &from, &to).unwrap();
        assert_eq!(fs::read(&from.path).unwrap(), b"new");
        assert_eq!(fs::read(&to.path).unwrap(), b"new");
        assert_eq!(share_file(&spot, &target, Some(&from)).unwrap().modified, from.modified);
        let copy = dir_of(&d, "target", &target).join(&list(&d, "target", &target)[0].name);
        restore(&d, "target", &copy, &[spot], &target).unwrap();
        assert_eq!(fs::read(&to.path).unwrap(), b"old");
        let _ = fs::remove_dir_all(&d);
    }

    // A save at `{install}/saves/slot.sav` of `g`, written `seconds` after 1970.
    fn put_slot(g: &Installed, data: &[u8], seconds: u64) {
        fs::create_dir_all(g.path.join("saves")).unwrap();
        let mut file = fs::File::create(g.path.join("saves/slot.sav")).unwrap();
        file.write_all(data).unwrap();
        file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(seconds)).unwrap();
    }

    fn slot_spot() -> Spot {
        Spot { template: "{install}/saves/slot.sav".into(), from: "developer" }
    }

    #[test]
    fn a_switch_brings_the_old_save_when_the_new_version_has_none() {
        let d = tmp("switch-copy");
        let old = game(&d.join("old"));
        let new = game(&d.join("new"));
        put_slot(&old, b"old progress", 1000);
        let r = switch_save(&d, "new", &slot_spot(), &new, &slot_spot(), &old).unwrap();
        assert_eq!(r, SwitchSave::Copied);
        assert_eq!(fs::read(new.path.join("saves/slot.sav")).unwrap(), b"old progress");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch_never_writes_over_a_newer_save_from_the_cloud() {
        // A second PC: the new version's save just came back from the cloud, newer than the old one's.
        let d = tmp("switch-cloud");
        let old = game(&d.join("old"));
        let new = game(&d.join("new"));
        put_slot(&old, b"older", 1000);
        put_slot(&new, b"from the cloud", 5000);
        let r = switch_save(&d, "new", &slot_spot(), &new, &slot_spot(), &old).unwrap();
        assert_eq!(r, SwitchSave::KeptOwn);
        assert_eq!(fs::read(new.path.join("saves/slot.sav")).unwrap(), b"from the cloud");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch_keeps_the_new_versions_save_even_when_it_is_older() {
        let d = tmp("switch-older");
        let old = game(&d.join("old"));
        let new = game(&d.join("new"));
        put_slot(&old, b"newer", 5000);
        put_slot(&new, b"played once", 1000);
        let r = switch_save(&d, "new", &slot_spot(), &new, &slot_spot(), &old).unwrap();
        assert_eq!(r, SwitchSave::KeptOwn);
        assert_eq!(fs::read(new.path.join("saves/slot.sav")).unwrap(), b"played once");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch_from_a_version_with_no_save_brings_nothing() {
        let d = tmp("switch-none");
        let old = game(&d.join("old"));
        let new = game(&d.join("new"));
        let r = switch_save(&d, "new", &slot_spot(), &new, &slot_spot(), &old).unwrap();
        assert_eq!(r, SwitchSave::Nothing);
        assert!(!new.path.join("saves/slot.sav").exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch_between_versions_with_the_same_save_brings_nothing() {
        let d = tmp("switch-same");
        let old = game(&d.join("old"));
        let new = game(&d.join("new"));
        put_slot(&old, b"same", 1000);
        put_slot(&new, b"same", 2000);
        let r = switch_save(&d, "new", &slot_spot(), &new, &slot_spot(), &old).unwrap();
        assert_eq!(r, SwitchSave::Nothing);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch_from_saves_it_cant_copy_says_so() {
        let d = tmp("switch-cant");
        let old = game(&d.join("old"));
        let new = game(&d.join("new"));
        let wild = Spot { template: "{install}/saves/*.sav".into(), from: "developer" };
        put_slot(&old, b"old", 1000);
        let r = switch_save(&d, "new", &slot_spot(), &new, &wild, &old);
        assert!(r.is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch_brings_a_save_folder_into_a_version_that_never_ran() {
        // Both declare `{install}/saves`; the new version hasn't made its folder yet.
        let d = tmp("switch-folder");
        let old = game(&d.join("old"));
        let new = game(&d.join("new"));
        let spot = Spot { template: "{install}/saves".into(), from: "developer" };
        fs::create_dir_all(old.path.join("saves")).unwrap();
        fs::write(old.path.join("saves/a.sav"), b"first").unwrap();
        fs::write(old.path.join("saves/b.sav"), b"second").unwrap();
        let r = switch_save(&d, "new", &spot, &new, &spot, &old).unwrap();
        assert_eq!(r, SwitchSave::Copied);
        assert_eq!(fs::read(new.path.join("saves/a.sav")).unwrap(), b"first");
        assert_eq!(fs::read(new.path.join("saves/b.sav")).unwrap(), b"second");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_save_file_copies_into_an_empty_folder_the_player_picked() {
        // The copy's temp file sits in that folder while it's checked again.
        let d = tmp("share-player-folder");
        let old = game(&d.join("old"));
        let new = game(&d.join("new"));
        let picked = Spot { template: "{install}/mine".into(), from: "player" };
        put_slot(&old, b"old progress", 1000);
        fs::create_dir_all(new.path.join("mine")).unwrap();
        let r = switch_save(&d, "new", &picked, &new, &slot_spot(), &old).unwrap();
        assert_eq!(r, SwitchSave::Copied);
        assert_eq!(fs::read(new.path.join("mine/slot.sav")).unwrap(), b"old progress");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn sharing_multi_file_directory_save() {
        let d = tmp("sharing-multi");
        let source = game(&d.join("source"));
        let target = game(&d.join("target"));
        let spot = Spot { template: "{install}/save".into(), from: "player" };
        let src_dir = source.path.join("save");
        let tgt_dir = target.path.join("save");
        fs::create_dir_all(src_dir.join("slot_00")).unwrap();
        fs::create_dir_all(tgt_dir.join("slot_00")).unwrap();

        fs::write(src_dir.join("account.sav"), b"account-new").unwrap();
        fs::File::options().write(true).open(src_dir.join("account.sav")).unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(3000)).unwrap();
        fs::write(src_dir.join("slot_00/progress.sav"), b"progress-new").unwrap();
        fs::File::options().write(true).open(src_dir.join("slot_00/progress.sav")).unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(3000)).unwrap();

        fs::write(tgt_dir.join("account.sav"), b"account-old").unwrap();
        fs::File::options().write(true).open(tgt_dir.join("account.sav")).unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1000)).unwrap();
        fs::write(tgt_dir.join("slot_00/progress.sav"), b"progress-old").unwrap();
        fs::File::options().write(true).open(tgt_dir.join("slot_00/progress.sav")).unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1000)).unwrap();
        fs::write(tgt_dir.join("deleted.sav"), b"deleted-slot").unwrap();
        fs::File::options().write(true).open(tgt_dir.join("deleted.sav")).unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1000)).unwrap();

        let from = share_file(&spot, &source, None).unwrap();
        assert!(from.is_dir);
        let to = share_file(&spot, &target, Some(&from)).unwrap();
        assert!(to.is_dir);
        assert!(newer_save(&from, &to));

        share_save(&d, "target", &spot, &target, &from, &to).unwrap();
        assert_eq!(fs::read(tgt_dir.join("account.sav")).unwrap(), b"account-new");
        assert_eq!(fs::read(tgt_dir.join("slot_00/progress.sav")).unwrap(), b"progress-new");
        assert!(!tgt_dir.join("deleted.sav").exists());

        // previous target save was backed up
        let copy = dir_of(&d, "target", &target).join(&list(&d, "target", &target)[0].name);
        restore(&d, "target", &copy, &[spot], &target).unwrap();
        assert_eq!(fs::read(tgt_dir.join("account.sav")).unwrap(), b"account-old");
        assert_eq!(fs::read(tgt_dir.join("slot_00/progress.sav")).unwrap(), b"progress-old");
        assert_eq!(fs::read(tgt_dir.join("deleted.sav")).unwrap(), b"deleted-slot");

        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn sharing_multi_file_directory_to_empty_destination() {
        let d = tmp("sharing-multi-empty");
        let source = game(&d.join("source"));
        let target = game(&d.join("target"));
        let spot = Spot { template: "{install}/save".into(), from: "player" };
        let src_dir = source.path.join("save");
        let tgt_dir = target.path.join("save");
        fs::create_dir_all(src_dir.join("slot_00")).unwrap();
        fs::write(src_dir.join("account.sav"), b"account-new").unwrap();
        fs::write(src_dir.join("slot_00/progress.sav"), b"progress-new").unwrap();

        let from = share_file(&spot, &source, None).unwrap();
        let to = share_file(&spot, &target, Some(&from)).unwrap();
        assert_eq!(to.modified, None);
        assert!(newer_save(&from, &to));

        share_save(&d, "target", &spot, &target, &from, &to).unwrap();
        assert_eq!(fs::read(tgt_dir.join("account.sav")).unwrap(), b"account-new");
        assert_eq!(fs::read(tgt_dir.join("slot_00/progress.sav")).unwrap(), b"progress-new");

        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn sharing_one_slot_can_replace_a_directory_with_more_slots() {
        let d = tmp("sharing-one-slot");
        let source = game(&d.join("source"));
        let target = game(&d.join("target"));
        let spot = Spot { template: "{install}/save".into(), from: "player" };
        for (g, slots, time) in [(&source, 1, 2000), (&target, 2, 1000)] {
            let dir = g.path.join("save");
            fs::create_dir_all(&dir).unwrap();
            for slot in 0..slots {
                let mut file = fs::File::create(dir.join(format!("{slot}.sav"))).unwrap();
                file.write_all(&[slots]).unwrap();
                file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(time)).unwrap();
            }
        }
        let from = share_file(&spot, &source, None).unwrap();
        let to = share_file(&spot, &target, Some(&from)).unwrap();
        fs::write(target.path.join("settings.ini"), b"local settings").unwrap();
        share_save(&d, "target", &spot, &target, &from, &to).unwrap();
        assert_eq!(fs::read(to.path.join("0.sav")).unwrap(), [1]);
        assert!(!to.path.join("1.sav").exists());
        assert_eq!(fs::read(target.path.join("settings.ini")).unwrap(), b"local settings");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn sharing_rejects_a_directory_backup_with_wrong_file_bytes() {
        let d = tmp("sharing-bad-backup");
        let source = game(&d.join("source"));
        let target = game(&d.join("target"));
        let spot = Spot { template: "{install}/save".into(), from: "player" };
        for (g, bytes, time) in [(&source, b"new", 2000), (&target, b"old", 1000)] {
            let dir = g.path.join("save");
            fs::create_dir_all(&dir).unwrap();
            let mut file = fs::File::create(dir.join("slot.sav")).unwrap();
            file.write_all(bytes).unwrap();
            file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(time)).unwrap();
        }
        let copy = backup(&d, "target", std::slice::from_ref(&spot), &target).unwrap().unwrap();
        let path = dir_of(&d, "target", &target).join(copy.name);
        let manifest = read_manifest(&path).unwrap();
        let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file("rlsave.json", options).unwrap();
        serde_json::to_writer(&mut zip, &manifest).unwrap();
        zip.start_file("0/slot.sav", options).unwrap();
        zip.write_all(b"bad").unwrap();
        zip.finish().unwrap();

        let from = share_file(&spot, &source, None).unwrap();
        let to = share_file(&spot, &target, Some(&from)).unwrap();
        assert!(share_save(&d, "target", &spot, &target, &from, &to).is_err());
        assert_eq!(fs::read(to.path.join("slot.sav")).unwrap(), b"old");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn sharing_rejects_a_save_changed_since_the_prompt() {
        let d = tmp("sharing-stale");
        let inst = d.join("game");
        fs::create_dir_all(&inst).unwrap();
        let source = game(&inst);
        let target = game(&inst);
        let from_spot = Spot { template: "{install}/from.sav".into(), from: "developer" };
        let to_spot = Spot { template: "{install}/to.sav".into(), from: "developer" };
        fs::write(inst.join("from.sav"), b"new").unwrap();
        fs::write(inst.join("to.sav"), b"old").unwrap();
        fs::File::options().write(true).open(inst.join("to.sav")).unwrap().set_modified(UNIX_EPOCH).unwrap();
        let from = share_file(&from_spot, &source, None).unwrap();
        let to = share_file(&to_spot, &target, Some(&from)).unwrap();
        fs::write(&from.path, b"changed").unwrap();
        assert!(share_save(&d, "target", &to_spot, &target, &from, &to).is_err());
        assert_eq!(fs::read(&to.path).unwrap(), b"old");
        let _ = fs::remove_dir_all(&d);
    }

    /// Copies a save folder with `file` in it, deletes that file and puts the copy back: whether
    /// the file was in the copy, and whether it's in the folder again.
    fn copied_and_back(name: &str, file: &str) -> (bool, bool) {
        let d = tmp(name);
        let (app, inst) = (d.join("app"), d.join("inst"));
        fs::create_dir_all(inst.join("save")).unwrap();
        fs::write(inst.join("save/slot1.sav"), "one").unwrap();
        fs::write(inst.join("save").join(file), "two").unwrap();
        let g = game(&inst);
        let s = vec![Spot { template: "{install}/save".into(), from: "developer" }];
        let copy = dir_of(&app, "g", &g).join(backup(&app, "g", &s, &g).unwrap().unwrap().name);
        let copied = read_manifest(&copy).unwrap().files.iter().any(|f| f.rel == file);
        fs::remove_file(inst.join("save").join(file)).unwrap();
        restore(&app, "g", &copy, &s, &g).unwrap();
        let back = inst.join("save").join(file).is_file();
        fs::remove_dir_all(d).unwrap();
        (copied, back)
    }

    // Windows has no file names with a ":".
    #[cfg(not(windows))]
    #[test]
    fn a_save_with_a_colon_in_its_name_comes_back() {
        assert_eq!(copied_and_back("colon", "Save 12:30.sav"), (true, true));
    }

    #[test]
    fn a_folder_with_too_many_files_is_left_out_not_cut_short() {
        let d = tmp("too-many");
        fs::create_dir_all(d.join("save")).unwrap();
        for n in 0..=MAX_FILES {
            fs::File::create(d.join(format!("save/{n}.sav"))).unwrap();
        }
        let s = vec![Spot { template: "{install}/save".into(), from: "developer" }];
        let (entries, too_big) = look(&s, &game(&d), &[]);
        assert_eq!((entries.len(), too_big), (0, vec![LeftOut { spot: 0, file: None }]));
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_file_that_isnt_a_save_doesnt_count_toward_the_limit() {
        let d = tmp("full-and-ignored");
        for n in 0..MAX_FILES {
            fs::File::create(d.join(format!("{n}.sav"))).unwrap();
        }
        fs::File::create(d.join("slot.rl-part")).unwrap();
        let s = vec![Spot { template: "{install}".into(), from: "developer" }];
        let (entries, too_big) = look(&s, &game(&d), &[]);
        assert_eq!((entries.len(), too_big), (MAX_FILES, vec![]));
        fs::remove_dir_all(d).unwrap();
    }

    /// More than any save place holds, in files each small enough to be a save. Sparse, so they
    /// take no room on the disk.
    pub(crate) fn fill_past_the_limit(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        for n in 0..=SPOT_MAX / MAX_FILE {
            fs::File::create(dir.join(format!("part-{n}.dat"))).unwrap().set_len(MAX_FILE).unwrap();
        }
    }

    #[test]
    fn a_place_too_big_to_look_through_is_said_with_the_files_in_the_folder() {
        let d = tmp("inside-too-big");
        let g = game(&d.join("game"));
        fill_past_the_limit(&g.path.join("big"));
        fs::create_dir_all(g.path.join("save")).unwrap();
        fs::write(g.path.join("save/slot.sav"), "one").unwrap();
        let (files, why) = files_inside(&spots(&["{install}/save".into(), "{install}/big".into()], &[], &g), &g, &[]);
        assert_eq!(files, vec![PathBuf::from("save").join("slot.sav")]);
        assert!(why.unwrap().to_string().contains("({install}/big)"));
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_place_too_big_outside_the_folder_isnt_missing_from_it() {
        let d = tmp("outside-too-big");
        let g = game(&d.join("game"));
        fill_past_the_limit(&d.join("elsewhere"));
        let elsewhere = Spot { template: d.join("elsewhere").to_string_lossy().to_string(), from: "player" };
        let (files, why) = files_inside(&[elsewhere], &g, &[]);
        assert!(files.is_empty() && why.is_none(), "{why:?}");
        fs::remove_dir_all(d).unwrap();
    }

    /// A copy of one save in {install}/save, and today's newer save there.
    fn played_on_since_the_copy(name: &str) -> (PathBuf, Installed, Vec<Spot>, PathBuf, PathBuf) {
        let d = tmp(name);
        let g = game(&d.join("game"));
        let slot = g.path.join("save/slot.sav");
        fs::create_dir_all(slot.parent().unwrap()).unwrap();
        fs::write(&slot, "older").unwrap();
        let s = spots(&["{install}/save".into(), "{install}/more".into()], &[], &g);
        let made = backup(&d.join("app"), "g", &s, &g).unwrap().unwrap();
        fs::write(&slot, "newer").unwrap();
        let archive = dir_of(&d.join("app"), "g", &g).join(made.name);
        (d, g, s, archive, slot)
    }

    #[test]
    fn restore_stops_when_todays_saves_were_too_big_to_look_through() {
        let (d, g, s, archive, slot) = played_on_since_the_copy("restore-too-big");
        fill_past_the_limit(&g.path.join("save"));
        let why = restore(&d.join("app"), "g", &archive, &s, &g).unwrap_err().to_string();
        assert_eq!(fs::read_to_string(&slot).unwrap(), "newer");
        assert_eq!(why.lines().next(), Some(CURRENT_NOT_KEPT));
        assert!(why.contains("({install}/save)"), "{why}");
        fs::remove_dir_all(d).unwrap();
    }

    /// Makes `file` that long, or shorter (sparse: it takes no room on the disk).
    pub(crate) fn resize(file: &Path, len: u64) {
        fs::OpenOptions::new().create(true).truncate(false).write(true).open(file).unwrap().set_len(len).unwrap();
    }

    fn big_file(d: &Path, s: &[Spot], g: &Installed) -> Option<String> {
        first_big_file(&d.join("app"), "g", s, g).map(|f| f.said())
    }

    #[test]
    fn a_save_that_grew_past_the_limit_is_said() {
        let (d, g, s, _, slot) = played_on_since_the_copy("grew");
        resize(&slot, MAX_FILE + 1);
        let left = current(&d.join("app"), "g", &s, &g).3;
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].file.as_ref().unwrap().path, slot);
        let said = "slot.sav is too big to back up (over 64 MB). It's only on this PC.";
        assert_eq!(big_file(&d, &s, &g).as_deref(), Some(said));
        assert_eq!(backup(&d.join("app"), "g", &s, &g).unwrap_err().to_string(), said);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_bin_save_is_too_big_sooner() {
        let (d, g, s, _, slot) = played_on_since_the_copy("grew-bin");
        let bin = slot.with_file_name("memory.bin");
        fs::write(&bin, "one").unwrap();
        backup(&d.join("app"), "g", &s, &g).unwrap().unwrap();
        resize(&bin, BIN_SAVE_MAX + 1);
        assert!(big_file(&d, &s, &g).unwrap().starts_with("memory.bin is too big to back up (over 16 MB)."));
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_big_file_beside_the_saves_that_never_was_one_isnt_said() {
        let (d, g, s, _, slot) = played_on_since_the_copy("big-video");
        resize(&slot.with_file_name("intro.dat"), MAX_FILE + 1);
        assert!(current(&d.join("app"), "g", &s, &g).3.is_empty());
        assert!(backup(&d.join("app"), "g", &s, &g).unwrap().unwrap().whole);
        assert!(big_file(&d, &s, &g).is_none());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_big_file_in_a_cache_that_an_older_copy_had_isnt_said() {
        let (d, g, s, _, slot) = played_on_since_the_copy("big-cache");
        let cache = slot.with_file_name("cache");
        fs::create_dir_all(&cache).unwrap();
        resize(&cache.join("state.dat"), MAX_FILE + 1);
        let had = [SaveName { place: s[0].template.clone(), rel: "cache/state.dat".into() }];
        assert_eq!(look(&s, &g, &had).1, vec![]);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_save_thats_too_big_is_still_known_after_its_folder_was_too_big_too() {
        let (d, g, s, _, slot) = played_on_since_the_copy("grew-with-folder");
        resize(&slot, MAX_FILE + 1);
        fill_past_the_limit(slot.parent().unwrap());
        fs::create_dir_all(g.path.join("more")).unwrap();
        fs::write(g.path.join("more/other.sav"), "other").unwrap();
        assert!(!backup(&d.join("app"), "g", &s, &g).unwrap().unwrap().whole);
        assert!(big_file(&d, &s, &g).is_some());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_save_thats_too_big_is_still_known_when_every_copy_with_it_is_gone() {
        let (d, g, s, _, slot) = played_on_since_the_copy("grew-long-ago");
        resize(&slot, MAX_FILE + 1);
        for n in 0..=KEEP {
            fs::write(slot.with_file_name("other.sav"), n.to_string()).unwrap();
            assert!(!backup(&d.join("app"), "g", &s, &g).unwrap().unwrap().whole);
        }
        assert!(big_file(&d, &s, &g).is_some());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_save_that_came_from_another_pc_and_grew_before_its_first_copy_is_said() {
        let (d, there, s, archive, _) = played_on_since_the_copy("grew-from-cloud");
        let here = Installed { path: d.join("here"), ..there };
        restore(&d.join("here-app"), "g", &archive, &s, &here).unwrap();
        assert!(list(&d.join("here-app"), "g", &here).is_empty());
        resize(&here.path.join("save/slot.sav"), MAX_FILE + 1);
        assert!(first_big_file(&d.join("here-app"), "g", &s, &here).is_some());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_save_thats_small_enough_again_is_copied_and_no_longer_said() {
        let (d, g, s, _, slot) = played_on_since_the_copy("shrunk");
        fs::write(slot.with_file_name("other.sav"), "other").unwrap();
        resize(&slot, MAX_FILE + 1);
        assert!(!backup(&d.join("app"), "g", &s, &g).unwrap().unwrap().whole);
        resize(&slot, 5);
        assert!(big_file(&d, &s, &g).is_none());
        let copy = backup(&d.join("app"), "g", &s, &g).unwrap().unwrap();
        assert_eq!((copy.files, copy.whole), (2, true));
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_save_thats_too_big_and_then_deleted_is_no_longer_said() {
        let (d, g, s, _, slot) = played_on_since_the_copy("big-deleted");
        resize(&slot, MAX_FILE + 1);
        assert!(big_file(&d, &s, &g).is_some());
        fs::remove_file(&slot).unwrap();
        assert!(big_file(&d, &s, &g).is_none());
        fs::remove_dir_all(d).unwrap();
    }

    /// What's said about a world.sav that was too big from the first day, in this save place.
    fn too_big_from_the_first_day(name: &str, place: &str) -> Option<String> {
        let d = tmp(name);
        let g = game(&d.join("game"));
        fs::create_dir_all(&g.path).unwrap();
        resize(&g.path.join("world.sav"), MAX_FILE + 1);
        let said = big_file(&d, &spots(&[place.into()], &[], &g), &g);
        fs::remove_dir_all(d).unwrap();
        said
    }

    #[test]
    fn the_one_file_a_place_names_is_said_from_the_first_day() {
        assert!(too_big_from_the_first_day("first-day-file", "{install}/world.sav").is_some());
    }

    #[test]
    fn a_big_file_in_a_pattern_isnt_said_from_the_first_day() {
        assert!(too_big_from_the_first_day("first-day-pattern", "{install}/*.sav").is_none());
    }

    #[test]
    fn a_big_file_in_a_folder_isnt_said_from_the_first_day() {
        assert!(too_big_from_the_first_day("first-day-folder", "{install}").is_none());
    }

    #[test]
    fn a_copy_without_the_save_thats_too_big_can_still_be_put_back() {
        let (d, g, s, _, slot) = played_on_since_the_copy("grew-other-slot");
        let other = slot.with_file_name("other.sav");
        fs::write(&other, "older").unwrap();
        resize(&slot, MAX_FILE + 1);
        let made = backup(&d.join("app"), "g", &s, &g).unwrap().unwrap();
        fs::write(&other, "newer").unwrap();
        restore(&d.join("app"), "g", &dir_of(&d.join("app"), "g", &g).join(made.name), &s, &g).unwrap();
        assert_eq!(fs::read_to_string(&other).unwrap(), "older");
        assert_eq!(fs::metadata(&slot).unwrap().len(), MAX_FILE + 1);
        assert!(big_file(&d, &s, &g).is_some());
        fs::remove_dir_all(d).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn restore_leaves_a_save_in_a_folder_it_cant_list() {
        use std::os::unix::fs::PermissionsExt;
        let (d, g, s, archive, slot) = played_on_since_the_copy("restore-cant-list");
        let folder = slot.parent().unwrap();
        // The file can still be replaced by name. An administrator can still list the folder.
        let permissions = fs::metadata(folder).unwrap().permissions();
        fs::set_permissions(folder, fs::Permissions::from_mode(0o300)).unwrap();
        let result = fs::read_dir(folder).is_err().then(|| restore(&d.join("app"), "g", &archive, &s, &g));
        fs::set_permissions(folder, permissions).unwrap();
        if let Some(result) = result {
            assert_eq!(fs::read_to_string(&slot).unwrap(), "newer");
            let why = result.unwrap_err().to_string();
            assert_eq!(why.lines().collect::<Vec<_>>(), [CURRENT_NOT_KEPT, &slot.display().to_string()]);
        }
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn cloud_restore_leaves_a_save_that_grew_past_the_file_limit() {
        let (d, g, s, archive, slot) = played_on_since_the_copy("restore-file-limit");
        let app = d.join("app");
        fs::OpenOptions::new().write(true).open(&slot).unwrap().set_len(MAX_FILE + 1).unwrap();
        // Another save can be copied, but it wouldn't bring the bigger one back.
        let other = slot.with_file_name("other.sav");
        fs::write(&other, "another").unwrap();
        let checked = current(&app, "g", &s, &g).2;
        assert!(!checked.is_empty());
        let result = restore_if_unchanged(&app, "g", &archive, &s, &g, &checked);
        assert_eq!(fs::metadata(&slot).unwrap().len(), MAX_FILE + 1);
        assert_eq!(fs::read_to_string(other).unwrap(), "another");
        assert_eq!(result.unwrap_err().to_string().lines().next(), Some(CURRENT_NOT_KEPT));
        assert_eq!(list(&app, "g", &g).len(), 1);
        fs::remove_dir_all(d).unwrap();
    }

    /// Runs `check` while `file` can't be read. The system's own administrator reads everything, so
    /// there's nothing to check as one.
    #[cfg(unix)]
    pub(crate) fn while_unreadable(file: &Path, check: impl FnOnce()) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(file, fs::Permissions::from_mode(0o200)).unwrap();
        if fs::read(file).is_err() {
            check();
        }
        fs::set_permissions(file, fs::Permissions::from_mode(0o600)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn restore_stops_and_names_the_save_of_today_that_cant_be_read() {
        let (d, g, s, archive, slot) = played_on_since_the_copy("restore-unreadable");
        while_unreadable(&slot, || {
            let why = restore(&d.join("app"), "g", &archive, &s, &g).unwrap_err().to_string();
            let file = slot.display().to_string();
            assert_eq!(why.lines().collect::<Vec<_>>(), [CURRENT_NOT_KEPT, "Some save files couldn't be read.", &file]);
        });
        assert_eq!(fs::read_to_string(&slot).unwrap(), "newer");
        fs::remove_dir_all(d).unwrap();
    }

    /// The game's developer moved its saves since the copy was made, and the copy goes back into the
    /// folder it came from. A save in there that isn't in the copy can't be read.
    #[cfg(unix)]
    #[test]
    fn restore_stops_when_a_save_in_the_copys_own_folder_cant_be_read() {
        let (d, g, _, archive, slot) = played_on_since_the_copy("restore-former-unreadable");
        let extra = slot.with_file_name("extra.sav");
        fs::write(&extra, "extra").unwrap();
        // One folder now, two then: the copy can only go back where it was made.
        let moved = spots(&["{install}/new".into()], &[], &g);
        while_unreadable(&extra, || {
            let why = restore(&d.join("app"), "g", &archive, &moved, &g).unwrap_err().to_string();
            assert_eq!(why.lines().last(), Some(extra.display().to_string().as_str()));
            assert_eq!(fs::read_to_string(&slot).unwrap(), "newer");
        });
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn restore_goes_on_when_the_place_too_big_isnt_one_it_writes_into() {
        let (d, g, s, archive, slot) = played_on_since_the_copy("restore-other-too-big");
        fill_past_the_limit(&g.path.join("more"));
        assert_eq!(restore(&d.join("app"), "g", &archive, &s, &g).unwrap(), 1);
        assert_eq!(fs::read_to_string(&slot).unwrap(), "older");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn restore_takes_no_saves_away_from_a_place_the_copy_was_made_without() {
        let (d, g, s, _, slot) = played_on_since_the_copy("restore-left-out");
        let more = g.path.join("more");
        fill_past_the_limit(&more);
        let made = backup(&d.join("app"), "g", &s, &g).unwrap().unwrap();
        fs::remove_dir_all(&more).unwrap();
        fs::create_dir_all(&more).unwrap();
        fs::write(more.join("other.sav"), "other").unwrap();
        fs::write(&slot, "newest").unwrap();
        let archive = dir_of(&d.join("app"), "g", &g).join(made.name);
        assert_eq!(restore(&d.join("app"), "g", &archive, &s, &g).unwrap(), 1);
        assert_eq!(fs::read_to_string(&slot).unwrap(), "newer");
        assert_eq!(fs::read_to_string(more.join("other.sav")).unwrap(), "other");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn restore_goes_into_a_place_that_is_empty() {
        let (d, g, s, archive, slot) = played_on_since_the_copy("restore-empty");
        fs::remove_file(&slot).unwrap();
        assert_eq!(restore(&d.join("app"), "g", &archive, &s, &g).unwrap(), 1);
        assert_eq!(fs::read_to_string(&slot).unwrap(), "older");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn what_a_cut_off_restore_left_isnt_copied() {
        assert_eq!(copied_and_back("unfinished", "slot2.rl-part"), (false, false));
    }

    #[test]
    fn no_rom_goes_into_a_save_copy() {
        let roms = ["z64", "sfc", "nes", "gb", "gbc", "md", "gen", "gg", "sms", "cia", "nsp", "nsz", "xcz", "wua", "wux", "wia", "ciso", "gdi"];
        let copied: Vec<&str> = roms.into_iter().filter(|ext| is_save_file(&format!("Game.{ext}"), 10)).collect();
        assert!(copied.is_empty(), "{copied:?}");
    }

    /// Types the file picker or the file browser knows, but a game can keep its saves in.
    #[test]
    fn a_type_that_isnt_only_a_games_copy_is_copied() {
        let others = ["bin", "img", "app", "nca", "cdi", "pbp", "nfs", "tgc", "gcz", "zso", "nkit", "xiso", "unif", "dms", "rom"];
        let left: Vec<&str> = others.into_iter().filter(|ext| !is_save_file(&format!("Game.{ext}"), 10)).collect();
        assert!(left.is_empty(), "{left:?}");
    }

    #[test]
    fn a_disk_with_saves_on_it_is_copied() {
        assert!(is_save_file("Saves.adf", 901_120));
        assert!(is_save_file("Game.fds", 65_500));
    }

    #[test]
    fn wildcards() {
        assert!(wild("*.sav", "slot1.SAV"));
        assert!(wild("slot*.sav", "slot1.sav"));
        assert!(!wild("slot*.sav", "x1.sav"));
        assert!(wild("a*b*c", "aXXbYYc"));
    }

    #[test]
    fn a_named_save_folder_too_big_is_named_in_the_error() {
        let g = game(Path::new("/games/test"));
        let s = vec![Spot { template: "{install}/save".into(), from: "developer" }];
        let e = too_big_error(&g, &s, &[LeftOut { spot: 0, file: None }]);
        assert_eq!(e.to_string(), "Test Game's save folder is too big to be just saves ({install}/save), so it wasn't backed up.");
    }

    /// Cloud sync stops on any place left out, so it has to be reported even when another place
    /// had saves in it.
    #[test]
    fn a_place_too_big_next_to_one_with_saves_is_still_reported() {
        let d = tmp("big-next-to-saves");
        fs::create_dir_all(d.join("saves")).unwrap();
        fs::write(d.join("saves/slot1.sav"), "one").unwrap();
        // More than any save place holds, in files each small enough to be a save. Sparse, so
        // they take no room on the disk.
        fs::create_dir_all(d.join("extra")).unwrap();
        for n in 0..20 {
            fs::File::create(d.join("extra").join(format!("part-{n}.dat"))).unwrap().set_len(60 * 1024 * 1024).unwrap();
        }
        let g = game(&d);
        let s = spots(&["{install}/extra".into(), "{install}/saves".into()], &[], &g);
        let (entries, too_big) = look(&s, &g, &[]);
        assert_eq!(entries.len(), 1);
        assert_eq!(too_big, vec![LeftOut { spot: 0, file: None }]);
    }

    #[test]
    fn copies_skip_unchanged_and_restore_exactly() {
        let d = tmp("copy");
        let app = d.join("app");
        let inst = d.join("inst");
        fs::create_dir_all(inst.join("save")).unwrap();
        fs::write(inst.join("save/slot1.sav"), "one").unwrap();
        let g = game(&inst);
        let s = vec![Spot { template: "{install}/save".into(), from: "developer" }];
        let a = backup(&app, "g", &s, &g).unwrap().unwrap();
        assert_eq!(a.files, 1);
        assert!(backup(&app, "g", &s, &g).unwrap().is_none(), "nothing changed: no new copy");
        fs::write(inst.join("save/slot1.sav"), "two").unwrap();
        fs::write(inst.join("save/slot2.sav"), "new").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let b = backup(&app, "g", &s, &g).unwrap().unwrap();
        assert_ne!(a.hash, b.hash);
        assert_eq!(list(&app, "g", &g).len(), 2);
        // Back to the first: slot2 goes, slot1 is "one" again, and what was there is kept.
        std::thread::sleep(std::time::Duration::from_millis(1100));
        restore(&app, "g", &dir_of(&app, "g", &g).join(&a.name), &s, &g).unwrap();
        assert_eq!(fs::read_to_string(inst.join("save/slot1.sav")).unwrap(), "one");
        assert!(!inst.join("save/slot2.sav").exists());
        let (_, _, now, _) = current(&app, "g", &s, &g);
        assert_eq!(now, a.hash);
    }

    #[test]
    fn restoring_a_save_cancels_its_superseded_upload_but_keeps_history() {
        let d = tmp("restore-pending");
        let app = d.join("app");
        let inst = d.join("inst");
        fs::create_dir_all(inst.join("save")).unwrap();
        let path = inst.join("save/slot1.sav");
        let g = game(&inst);
        let spots = vec![Spot { template: "{install}/save".into(), from: "developer" }];
        fs::write(&path, "chosen save").unwrap();
        let chosen = backup(&app, "g", &spots, &g).unwrap().unwrap();
        fs::write(&path, "newer local save waiting to upload").unwrap();
        let queued = backup(&app, "g", &spots, &g).unwrap().unwrap();
        assert!(queued.when > chosen.when);
        let queued_path = dir_of(&app, "g", &g).join(&queued.name);
        let queued_bytes = fs::read(&queued_path).unwrap();
        crate::cloud::sign_in_for_tests(&app, "A");
        set_state(&app, "g", &State { last_hash: queued.hash.clone(), synced_hash: "previous cloud".into(), pending: Some(queued.name.clone()), ..Default::default() });
        set_state(&app, "other", &State { pending: Some("123.zip".into()), ..Default::default() });

        restore(&app, "g", &dir_of(&app, "g", &g).join(&chosen.name), &spots, &g).unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "chosen save");
        let state = state(&app, "g");
        assert!(state.pending.is_none(), "the superseded local archive must not upload after a restore");
        assert_eq!(state.last_hash, chosen.hash);
        assert_eq!(state.synced_hash, "previous cloud", "a local restore does not claim a cloud upload");
        assert_eq!(super::state(&app, "other").pending.as_deref(), Some("123.zip"));
        assert_eq!(fs::read(&queued_path).unwrap(), queued_bytes, "the superseded save remains in local history");
        // A later session can still back up and upload the restored selection normally.
        let next = backup(&app, "g", &spots, &g).unwrap().unwrap();
        assert_eq!(next.hash, chosen.hash);
        assert!(next.when > queued.when);
        fs::remove_dir_all(d).unwrap();
    }

    // Account A queues the newest copy; the older one is restored with `who` signed in (None:
    // nobody); then A signs in again and looks at what's queued.
    fn restored_while_away(name: &str, who: Option<&str>) -> Option<String> {
        let d = tmp(name);
        let app = d.join("app");
        let inst = d.join("inst");
        fs::create_dir_all(&inst).unwrap();
        let g = game(&inst);
        let spots = vec![Spot { template: "{install}/slot.sav".into(), from: "developer" }];
        fs::write(inst.join("slot.sav"), "older save").unwrap();
        let older = backup(&app, "g", &spots, &g).unwrap().unwrap();
        fs::write(inst.join("slot.sav"), "newer save queued for A").unwrap();
        let queued = backup(&app, "g", &spots, &g).unwrap().unwrap();
        crate::cloud::sign_in_for_tests(&app, "A");
        set_state(&app, "g", &State { last_hash: queued.hash, synced_hash: "a-cloud".into(), pending: Some(queued.name), ..Default::default() });
        match who {
            Some(uid) => crate::cloud::sign_in_for_tests(&app, uid),
            None => crate::cloud::sign_out_for_tests(&app),
        }
        restore(&app, "g", &dir_of(&app, "g", &g).join(&older.name), &spots, &g).unwrap();
        crate::cloud::sign_in_for_tests(&app, "A");
        let pending = state(&app, "g").pending;
        fs::remove_dir_all(d).unwrap();
        pending
    }

    #[test]
    fn restoring_signed_out_cancels_the_accounts_queued_upload() {
        assert_eq!(restored_while_away("restore-signed-out", None), None);
    }

    #[test]
    fn restoring_as_another_account_cancels_the_first_accounts_queued_upload() {
        assert_eq!(restored_while_away("restore-as-b", Some("B")), None);
    }

    #[test]
    fn a_failed_restore_keeps_the_pending_upload() {
        let d = tmp("restore-pending-error");
        let app = d.join("app");
        let inst = d.join("inst");
        fs::create_dir_all(&inst).unwrap();
        fs::write(inst.join("slot.sav"), "local save").unwrap();
        let g = game(&inst);
        let spots = vec![Spot { template: "{install}/slot.sav".into(), from: "developer" }];
        let queued = backup(&app, "g", &spots, &g).unwrap().unwrap();
        crate::cloud::sign_in_for_tests(&app, "A");
        set_state(&app, "g", &State { last_hash: queued.hash, pending: Some(queued.name.clone()), ..Default::default() });
        let invalid = d.join("broken.zip");
        fs::write(&invalid, b"not a save archive").unwrap();
        assert!(restore(&app, "g", &invalid, &spots, &g).is_err());
        assert_eq!(state(&app, "g").pending.as_deref(), Some(queued.name.as_str()));
        // Even a valid archive can fail after restore has begun (the destination is unwritable).
        fs::create_dir(inst.join("slot.rl-part")).unwrap();
        assert!(restore(&app, "g", &dir_of(&app, "g", &g).join(&queued.name), &spots, &g).is_err());
        assert_eq!(state(&app, "g").pending.as_deref(), Some(queued.name.as_str()));
        assert_eq!(fs::read_to_string(inst.join("slot.sav")).unwrap(), "local save");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn moving_copies_preserves_conflicting_backups() {
        for (suffix, previous) in [("same-size", b"other save".as_slice()), ("different-size", b"older save with more bytes".as_slice())] {
            let d = tmp(&format!("move-conflict-{suffix}"));
            let (from, to) = (d.join("from"), d.join("to"));
            fs::create_dir_all(from.join("g")).unwrap();
            fs::create_dir_all(to.join("g")).unwrap();
            fs::write(from.join("g/123.zip"), b"first save").unwrap();
            fs::write(from.join("g/124.zip"), b"another backup").unwrap();
            fs::write(to.join("g/123.zip"), previous).unwrap();
            assert!(move_copies(&[(from.join("g"), to.join("g"))]).is_err(), "a different backup must not be replaced or mistaken for a duplicate");
            assert_eq!(fs::read(from.join("g/123.zip")).unwrap(), b"first save");
            assert_eq!(fs::read(from.join("g/124.zip")).unwrap(), b"another backup");
            assert_eq!(fs::read(to.join("g/123.zip")).unwrap(), previous);
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn moving_copies_reuses_identical_backups_and_keeps_local_state() {
        let d = tmp("move-identical");
        let (from, to) = (d.join("from"), d.join("to"));
        fs::create_dir_all(from.join("g")).unwrap();
        fs::create_dir_all(to.join("g")).unwrap();
        fs::write(from.join("g/123.zip"), b"same backup").unwrap();
        fs::write(to.join("g/123.zip"), b"same backup").unwrap();
        fs::write(from.join("g/124.zip"), b"new backup").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(from.join("g/124.zip"), fs::Permissions::from_mode(0o600)).unwrap();
        }
        fs::write(from.join("g/state.json"), b"local notes").unwrap();
        fs::write(from.join("g/125.part"), b"still being written").unwrap();
        assert_eq!(move_copies(&[(from.join("g"), to.join("g"))]).unwrap(), 1);
        assert!(!from.join("g/123.zip").exists());
        assert!(!from.join("g/124.zip").exists());
        assert_eq!(fs::read(to.join("g/123.zip")).unwrap(), b"same backup");
        assert_eq!(fs::read(to.join("g/124.zip")).unwrap(), b"new backup");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(to.join("g/124.zip")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert_eq!(fs::read(from.join("g/state.json")).unwrap(), b"local notes");
        assert_eq!(fs::read(from.join("g/125.part")).unwrap(), b"still being written");
        assert!(!to.join("g/state.json").exists());
        assert!(!to.join("g/125.part").exists());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn moving_copies_keeps_sources_when_the_destination_fails() {
        let d = tmp("move-failed");
        let (from, to) = (d.join("from"), d.join("to"));
        fs::create_dir_all(from.join("g")).unwrap();
        fs::create_dir_all(to.join("g/124.zip")).unwrap();
        fs::write(from.join("g/123.zip"), b"first backup").unwrap();
        fs::write(from.join("g/124.zip"), b"second backup").unwrap();
        assert!(move_copies(&[(from.join("g"), to.join("g"))]).is_err());
        assert_eq!(fs::read(from.join("g/123.zip")).unwrap(), b"first backup");
        assert_eq!(fs::read(from.join("g/124.zip")).unwrap(), b"second backup");
        assert!(to.join("g/124.zip").is_dir());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn moving_copies_into_the_same_folder_keeps_every_backup() {
        let d = tmp("move-same");
        fs::create_dir_all(d.join("g")).unwrap();
        fs::write(d.join("g/123.zip"), b"our only backup").unwrap();
        assert_eq!(move_copies(&[(d.join("g"), d.join(".").join("g"))]).unwrap(), 0);
        assert_eq!(fs::read(d.join("g/123.zip")).unwrap(), b"our only backup");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn moving_copies_rejects_a_nested_destination() {
        let d = tmp("move-nested");
        fs::create_dir_all(d.join("g")).unwrap();
        fs::write(d.join("g/123.zip"), b"original backup").unwrap();
        assert!(move_copies(&[(d.join("g"), d.join("g").join("nested"))]).is_err());
        assert_eq!(fs::read(d.join("g/123.zip")).unwrap(), b"original backup");
        assert!(!d.join("g/nested/123.zip").exists());
        fs::remove_dir_all(d).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn moving_copies_rejects_a_destination_game_folder_link() {
        let d = tmp("move-linked-game");
        let (from, to) = (d.join("from"), d.join("to"));
        fs::create_dir_all(from.join("g")).unwrap();
        fs::create_dir_all(&to).unwrap();
        fs::write(from.join("g/123.zip"), b"original backup").unwrap();
        std::os::unix::fs::symlink(from.join("g"), to.join("g")).unwrap();
        assert!(move_copies(&[(from.join("g"), to.join("g"))]).is_err());
        assert_eq!(fs::read(from.join("g/123.zip")).unwrap(), b"original backup");
        assert!(fs::symlink_metadata(to.join("g")).unwrap().file_type().is_symlink());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn the_folders_the_launcher_keeps_copies_in_are_its_own() {
        let (lib, app) = (Path::new("/games"), Path::new("/data/app"));
        let own = |dir: &str| is_launchers_own(Path::new(dir), app, "g", &[lib.to_path_buf()], None);
        assert!(own("/games/.backups"));
        assert!(own("/games/.backups/g/saves"));
        assert!(own("/data/app/backups/g"));
        assert!(own("/data/app/saves"));
        assert!(own("/data"), "it holds the launcher's whole data folder");
        assert!(!own("/games/g/saves"));
        assert!(!own("/games/.backups-of-mine"));
    }

    #[test]
    fn only_a_games_own_folder_in_the_chosen_one_is_the_launchers() {
        let d = tmp("own-in-chosen");
        let chosen = d.join("Documents");
        fs::create_dir_all(chosen.join("other")).unwrap();
        fs::write(chosen.join("other/100.zip"), "a copy").unwrap();
        fs::create_dir_all(chosen.join("My Game/saves")).unwrap();
        let own = |dir: PathBuf| is_launchers_own(&dir, &d.join("app"), "g", &[], Some(&chosen));
        assert!(own(chosen.join("g")));
        assert!(own(chosen.join("other")));
        assert!(!own(chosen.join("My Game/saves")));
        assert!(!own(chosen.clone()));
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_a_games_own_folder_in_the_chosen_one_is_the_launchers() {
        let d = tmp("own-by-link");
        let chosen = d.join("Copies");
        fs::create_dir_all(chosen.join("g")).unwrap();
        std::os::unix::fs::symlink(chosen.join("g"), d.join("link")).unwrap();
        assert!(is_launchers_own(&d.join("link"), &d.join("app"), "g", &[], Some(&chosen)));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn copies_kept_inside_a_save_place_arent_saves() {
        let d = tmp("copies-inside");
        let copies = d.join("save/Copies");
        fs::create_dir_all(copies.join("g")).unwrap();
        fs::write(copies.join("g/100.zip"), "a copy").unwrap();
        fs::write(copies.join("g/state.json"), "{}").unwrap();
        fs::write(d.join("save/slot.sav"), "one").unwrap();
        let mut found = vec![];
        assert!(walk(&d.join("save"), &mut found, &HashSet::new(), Some(&copies), SPOT_MAX, WALK_SECS, false));
        let names: Vec<&str> = found.iter().map(|f| f.0.as_str()).collect();
        assert_eq!(names, ["slot.sav"]);
        let _ = fs::remove_dir_all(&d);
    }

    // A copy of the saves holding `text`, as a cloud save would bring it; the save is put back to
    // "one" afterwards.
    fn copy_holding(app: &Path, g: &Installed, s: &[Spot], save: &Path, text: &str) -> PathBuf {
        fs::write(save, text).unwrap();
        let copy = backup(app, "g", s, g).unwrap().unwrap();
        fs::write(save, "one").unwrap();
        dir_of(app, "g", g).join(copy.name)
    }

    #[test]
    fn restore_if_unchanged_leaves_a_save_made_after_the_check() {
        let d = tmp("restore-changed-after-check");
        let (g, s, app) = game_with_a_save(&d);
        let save = d.join("lib/Game/save/slot.sav");
        let cloud = copy_holding(&app, &g, &s, &save, "cloud");
        let checked = current(&app, "g", &s, &g).2;
        // The game, opened outside the launcher, saves while the cloud save downloads.
        fs::write(&save, "newer").unwrap();

        let err = restore_if_unchanged(&app, "g", &cloud, &s, &g, &checked).unwrap_err();

        assert_eq!(err.to_string(), CHANGED_SINCE_CHECK);
        assert_eq!(fs::read_to_string(&save).unwrap(), "newer");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_if_unchanged_puts_the_copy_over_the_checked_save() {
        let d = tmp("restore-unchanged-since-check");
        let (g, s, app) = game_with_a_save(&d);
        let save = d.join("lib/Game/save/slot.sav");
        let cloud = copy_holding(&app, &g, &s, &save, "cloud");
        let checked = current(&app, "g", &s, &g).2;

        assert_eq!(restore_if_unchanged(&app, "g", &cloud, &s, &g, &checked).unwrap(), 1);

        assert_eq!(fs::read_to_string(&save).unwrap(), "cloud");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_uses_this_devices_selected_folder_and_keeps_previous_saves() {
        let d = tmp("restore-selected");
        let source = d.join("source");
        let target = d.join("target");
        let source_save = source.join("profile/save/source-id");
        let target_save = target.join("profile/save/target-id");
        fs::create_dir_all(source_save.join("slot1")).unwrap();
        fs::create_dir_all(&target_save).unwrap();
        fs::write(source_save.join("slot1/progress.sav"), "cloud progress").unwrap();
        fs::write(target_save.join("previous.sav"), "local progress").unwrap();
        let mut from = game(&source);
        from.save_place = Some("{install}/profile/save/source-id".into());
        let mut to = game(&target);
        to.save_place = Some("{install}/profile/save/target-id".into());
        let source_spots = spots(&[], &[], &from);
        let target_spots = spots(&[], &[], &to);
        let copy = backup(&d.join("source-app"), "g", &source_spots, &from).unwrap().unwrap();
        let archive = dir_of(&d.join("source-app"), "g", &from).join(copy.name);
        let target_app = d.join("target-app");

        assert_eq!(restore(&target_app, "g", &archive, &target_spots, &to).unwrap(), 1);
        assert_eq!(fs::read_to_string(target_save.join("slot1/progress.sav")).unwrap(), "cloud progress");
        assert!(!target.join("profile/save/source-id").exists());
        assert!(!target_save.join("previous.sav").exists());
        assert_eq!(current(&d.join("target-app"), "g", &target_spots, &to).2, copy.hash);
        let kept = list(&target_app, "g", &to);
        assert_eq!(kept.len(), 1);
        let mut kept_zip = zip::ZipArchive::new(fs::File::open(dir_of(&target_app, "g", &to).join(&kept[0].name)).unwrap()).unwrap();
        let mut previous = String::new();
        kept_zip.by_name("0/previous.sav").unwrap().read_to_string(&mut previous).unwrap();
        assert_eq!(previous, "local progress");
    }

    #[test]
    fn restore_selected_folder_is_a_directory_even_when_missing() {
        let d = tmp("restore-missing-selected");
        let source = d.join("source");
        fs::create_dir_all(&source).unwrap();
        fs::write(source.join("new-folder"), "progress").unwrap();
        // Older copies may contain an absolute path from a different PC.
        let source_spots = vec![Spot { template: source.to_string_lossy().into(), from: "player" }];
        let from = game(&d.join("source-install"));
        let copy = backup(&d.join("source-app"), "g", &source_spots, &from).unwrap().unwrap();
        fs::write(source.join("new-folder"), "source is left alone").unwrap();
        let to = game(&d.join("target"));
        let target_spots = vec![Spot { template: "{install}/new-folder".into(), from: "player" }];
        let archive = dir_of(&d.join("source-app"), "g", &from).join(copy.name);

        assert_eq!(restore(&d.join("target-app"), "g", &archive, &target_spots, &to).unwrap(), 1);
        assert_eq!(fs::read_to_string(to.path.join("new-folder/new-folder")).unwrap(), "progress");
        assert_eq!(fs::read_to_string(source.join("new-folder")).unwrap(), "source is left alone");
    }

    #[test]
    fn restore_does_not_guess_when_selected_folder_counts_differ() {
        let d = tmp("restore-count");
        let g = game(&d.join("game"));
        fs::create_dir_all(g.path.join("one")).unwrap();
        fs::create_dir_all(g.path.join("two")).unwrap();
        fs::write(g.path.join("one/progress.sav"), "one").unwrap();
        fs::write(g.path.join("two/progress.sav"), "two").unwrap();
        let source_spots = vec![Spot { template: "{install}/one".into(), from: "player" }, Spot { template: "{install}/two".into(), from: "player" }];
        let copy = backup(&d.join("app"), "g", &source_spots, &g).unwrap().unwrap();
        fs::write(g.path.join("one/progress.sav"), "new one").unwrap();
        fs::write(g.path.join("two/progress.sav"), "new two").unwrap();
        let archive = dir_of(&d.join("app"), "g", &g).join(copy.name);

        assert!(restore(&d.join("app"), "g", &archive, &source_spots[..1], &g).is_err());
        assert_eq!(fs::read_to_string(g.path.join("one/progress.sav")).unwrap(), "new one");
        assert_eq!(fs::read_to_string(g.path.join("two/progress.sav")).unwrap(), "new two");
    }

    #[test]
    fn restore_rejects_reordered_selected_folders_before_changing_saves() {
        let d = tmp("restore-order");
        let g = game(&d.join("game"));
        fs::create_dir_all(g.path.join("one")).unwrap();
        fs::create_dir_all(g.path.join("two")).unwrap();
        fs::write(g.path.join("one/progress.sav"), "one").unwrap();
        fs::write(g.path.join("two/progress.sav"), "two").unwrap();
        let source_spots = vec![Spot { template: "{install}/one".into(), from: "player" }, Spot { template: "{install}/two".into(), from: "player" }];
        let copy = backup(&d.join("app"), "g", &source_spots, &g).unwrap().unwrap();
        fs::write(g.path.join("one/progress.sav"), "new one").unwrap();
        fs::write(g.path.join("two/progress.sav"), "new two").unwrap();
        let archive = dir_of(&d.join("app"), "g", &g).join(copy.name);
        let target_spots = vec![source_spots[1].clone(), source_spots[0].clone()];

        assert!(restore(&d.join("app"), "g", &archive, &target_spots, &g).is_err());
        assert_eq!(fs::read_to_string(g.path.join("one/progress.sav")).unwrap(), "new one");
        assert_eq!(fs::read_to_string(g.path.join("two/progress.sav")).unwrap(), "new two");
        assert_eq!(list(&d.join("app"), "g", &g).len(), 1);
    }

    #[test]
    fn restore_maps_several_selected_folders_in_order() {
        let d = tmp("restore-several");
        let from = game(&d.join("source"));
        let to = game(&d.join("target"));
        fs::create_dir_all(from.path.join("one")).unwrap();
        fs::create_dir_all(from.path.join("two")).unwrap();
        fs::write(from.path.join("one/progress.sav"), "first game").unwrap();
        fs::write(from.path.join("two/progress.sav"), "second game").unwrap();
        let source_spots = vec![Spot { template: "{install}/one".into(), from: "player" }, Spot { template: "{install}/two".into(), from: "player" }];
        let target_spots = vec![Spot { template: "{install}/first".into(), from: "player" }, Spot { template: "{install}/second".into(), from: "player" }];
        let copy = backup(&d.join("source-app"), "g", &source_spots, &from).unwrap().unwrap();
        let archive = dir_of(&d.join("source-app"), "g", &from).join(copy.name);

        assert_eq!(restore(&d.join("target-app"), "g", &archive, &target_spots, &to).unwrap(), 2);
        assert_eq!(fs::read_to_string(to.path.join("first/progress.sav")).unwrap(), "first game");
        assert_eq!(fs::read_to_string(to.path.join("second/progress.sav")).unwrap(), "second game");
        assert_eq!(current(&d.join("target-app"), "g", &target_spots, &to).2, copy.hash);
        assert!(!to.path.join("one").exists());
        assert!(!to.path.join("two").exists());
    }

    /// A copy of `{install}/old/progress.sav`, made while the developer's file named that folder.
    fn copy_from_old_folder(d: &Path) -> (Installed, PathBuf) {
        let g = game(&d.join("game"));
        fs::create_dir_all(g.path.join("old")).unwrap();
        fs::write(g.path.join("old/progress.sav"), "progress").unwrap();
        let old = spots(&["{install}/old".into()], &[], &g);
        let copy = backup(&d.join("app"), "g", &old, &g).unwrap().unwrap();
        fs::remove_dir_all(g.path.join("old")).unwrap();
        let archive = dir_of(&d.join("app"), "g", &g).join(copy.name);
        (g, archive)
    }

    /// The saves in the game's copies, whatever folder of the copy they're in.
    fn saves_in_copies(app: &Path, g: &Installed, file: &str) -> Vec<String> {
        let read = |c: &Copy| {
            let mut z = zip::ZipArchive::new(fs::File::open(dir_of(app, "g", g).join(&c.name)).unwrap()).unwrap();
            let name = z.file_names().find(|n| n.ends_with(file)).map(String::from)?;
            let mut text = String::new();
            z.by_name(&name).unwrap().read_to_string(&mut text).unwrap();
            Some(text)
        };
        list(app, "g", g).iter().filter_map(read).collect()
    }

    /// The developer's folders went from one to two, so the copy goes back into its own old one, where
    /// the game was played on since (from its own folder, say).
    #[test]
    fn restore_keeps_newer_saves_in_a_folder_only_the_copy_names() {
        let d = tmp("restore-old-newer");
        let app = d.join("app");
        let (g, archive) = copy_from_old_folder(&d);
        fs::create_dir_all(g.path.join("old")).unwrap();
        fs::write(g.path.join("old/progress.sav"), "newer").unwrap();
        fs::write(g.path.join("old/second.sav"), "only here").unwrap();
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);

        restore(&app, "g", &archive, &now, &g).unwrap();

        assert_eq!(fs::read_to_string(g.path.join("old/progress.sav")).unwrap(), "progress");
        assert_eq!(saves_in_copies(&app, &g, "progress.sav"), ["newer", "progress"]);
        assert_eq!(saves_in_copies(&app, &g, "second.sav"), ["only here"]);
        let _ = fs::remove_dir_all(&d);
    }

    /// Play and Sync Now put the same cloud save back each time while today's folders stay empty. A
    /// save only the old folder has stays in it, so the folder never matches the copy.
    #[test]
    fn restoring_the_same_copy_again_makes_no_more_copies() {
        let d = tmp("restore-old-again");
        let app = d.join("app");
        let (g, archive) = copy_from_old_folder(&d);
        fs::create_dir_all(g.path.join("old")).unwrap();
        fs::write(g.path.join("old/progress.sav"), "newer").unwrap();
        fs::write(g.path.join("old/second.sav"), "only here").unwrap();
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);

        for _ in 0..KEEP + 2 {
            restore(&app, "g", &archive, &now, &g).unwrap();
        }

        assert_eq!(saves_in_copies(&app, &g, "progress.sav"), ["progress", "newer", "progress"]);
        let _ = fs::remove_dir_all(&d);
    }

    /// The copy that already holds the old folder can be the oldest one: today's saves are copied
    /// next, and that must not push it out just before its save is written over.
    #[test]
    fn the_only_copy_of_an_old_folder_isnt_deleted_before_its_written_over() {
        let d = tmp("restore-old-only-copy");
        let app = d.join("app");
        let (g, archive) = copy_from_old_folder(&d);
        let from_the_cloud = d.join("cloud.zip");
        fs::rename(&archive, &from_the_cloud).unwrap();
        fs::create_dir_all(g.path.join("old")).unwrap();
        fs::write(g.path.join("old/progress.sav"), "newer").unwrap();
        backup(&app, "g", &spots(&["{install}/old".into()], &[], &g), &g).unwrap().unwrap();
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);
        fs::create_dir_all(g.path.join("new")).unwrap();
        for n in 1..KEEP {
            fs::write(g.path.join("new/today.sav"), format!("today {n}")).unwrap();
            backup(&app, "g", &now, &g).unwrap().unwrap();
        }
        fs::write(g.path.join("new/today.sav"), "today").unwrap();

        restore(&app, "g", &from_the_cloud, &now, &g).unwrap();

        assert_eq!(fs::read_to_string(g.path.join("old/progress.sav")).unwrap(), "progress");
        assert_eq!(saves_in_copies(&app, &g, "progress.sav"), ["newer"]);
        let _ = fs::remove_dir_all(&d);
    }

    /// The same files copied from today's folder would go back into today's folder.
    #[test]
    fn a_copy_of_the_same_files_from_another_folder_isnt_the_old_folders() {
        let d = tmp("restore-old-same-files");
        let app = d.join("app");
        let (g, archive) = copy_from_old_folder(&d);
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);
        for folder in ["old", "new"] {
            fs::create_dir_all(g.path.join(folder)).unwrap();
            fs::write(g.path.join(folder).join("progress.sav"), "newer").unwrap();
        }
        backup(&app, "g", &now, &g).unwrap().unwrap();

        restore(&app, "g", &archive, &now, &g).unwrap();

        let copies = dir_of(&app, "g", &g);
        let of_old = |c: &Copy| c.hash != read_manifest(&archive).unwrap().hash && read_manifest(&copies.join(&c.name)).unwrap().spots == ["{install}/old"];
        assert_eq!(list(&app, "g", &g).iter().filter(|c| of_old(c)).count(), 1);
        let _ = fs::remove_dir_all(&d);
    }

    /// The old folder and today's hold the same save. The newest copy is what Upload Now sends, so it
    /// has to be the one of today's folders.
    #[test]
    fn todays_saves_are_copied_also_when_the_old_folder_has_the_same() {
        let d = tmp("restore-old-same-today");
        let app = d.join("app");
        let (g, archive) = copy_from_old_folder(&d);
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);
        for folder in ["old", "new"] {
            fs::create_dir_all(g.path.join(folder)).unwrap();
            fs::write(g.path.join(folder).join("progress.sav"), "newer").unwrap();
        }
        backup(&app, "g", &now, &g).unwrap().unwrap();

        restore(&app, "g", &archive, &now, &g).unwrap();

        let newest = dir_of(&app, "g", &g).join(&list(&app, "g", &g)[0].name);
        assert_eq!(read_manifest(&newest).unwrap().spots, ["{install}/new", "{install}/more"]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_save_place_is_the_same_with_and_without_a_slash_at_its_end() {
        let g = Installed::default();
        let named = |t: &str| spots(&[t.into()], &[], &g).remove(0).template;
        assert_eq!(named("{data}/saves/"), named("{data}/saves"));
    }

    /// A launcher before 0.95 Beta 4 wrote the slash into the copy.
    #[test]
    fn a_copy_made_with_a_slash_at_the_end_of_its_place_is_still_of_that_place() {
        let d = tmp("copy-with-slash");
        let (app, g) = (d.join("app"), game(&d.join("game")));
        fs::create_dir_all(g.path.join("save")).unwrap();
        fs::write(g.path.join("save/slot.sav"), "old").unwrap();
        let before = [Spot { template: "{install}/save/".into(), from: "developer" }];
        let copy = backup(&app, "g", &before, &g).unwrap().unwrap();
        let zip = dir_of(&app, "g", &g).join(copy.name);
        let now = spots(&["{install}/save/".into()], &[], &g);
        assert!(is_of(&zip, &now));

        fs::write(g.path.join("save/slot.sav"), "new").unwrap();
        restore(&app, "g", &zip, &now, &g).unwrap();
        assert_eq!(fs::read_to_string(g.path.join("save/slot.sav")).unwrap(), "old");
        let _ = fs::remove_dir_all(&d);
    }

    /// The folder of a game in `d` after a start with this save place.
    fn started(d: &Path, place: &str) -> Installed {
        let g = Installed { path: d.join("game"), ..Default::default() };
        make_folders([place.to_string()].iter(), &g);
        g
    }

    #[test]
    fn a_save_place_that_ends_with_a_slash_is_a_folder_made_before_the_start() {
        let d = tmp("save-folder");
        let made = started(&d, "{data}/saves/abc/").path.join("recompdata/saves/abc").is_dir();
        let _ = fs::remove_dir_all(&d);
        assert!(made);
    }

    #[test]
    fn a_save_folder_with_spaces_around_it_is_made_too() {
        let d = tmp("save-spaces");
        let made = started(&d, " {data}/saves/abc/ ").path.join("recompdata/saves/abc").is_dir();
        let _ = fs::remove_dir_all(&d);
        assert!(made);
    }

    #[test]
    fn a_save_place_without_a_slash_is_left_to_the_game() {
        let d = tmp("save-file");
        let made = started(&d, "{data}/abc.ps2").path.exists();
        let _ = fs::remove_dir_all(&d);
        assert!(!made);
    }

    #[test]
    fn a_save_folder_outside_the_games_own_is_not_made() {
        let d = tmp("save-outside");
        for place in ["{data}/../../beside/", "{install}/../beside/", "../beside/", &format!("{}/beside/", d.display())] {
            started(&d, place);
        }
        let made = fs::read_dir(&d).unwrap().count();
        let _ = fs::remove_dir_all(&d);
        assert_eq!(made, 0);
    }

    #[test]
    fn a_save_folder_that_cant_be_made_stops_nothing() {
        let d = tmp("save-in-the-way");
        fs::create_dir_all(d.join("game")).unwrap();
        fs::write(d.join("game/recompdata"), b"a file where the folder would go").unwrap();
        let still_a_file = started(&d, "{data}/saves/").path.join("recompdata").is_file();
        let _ = fs::remove_dir_all(&d);
        assert!(still_a_file);
    }

    /// The look that made the copies can miss a save the next one finds: on a slow drive it stops
    /// after a while.
    #[test]
    fn a_save_no_copy_holds_isnt_taken_away() {
        let d = tmp("restore-missed-save");
        let app = d.join("app");
        let g = game(&d.join("game"));
        let places = spots(&["{install}/saves".into()], &[], &g);
        let folder = g.path.join("saves");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("copied.sav"), "copied").unwrap();
        let copy = backup(&app, "g", &places, &g).unwrap().unwrap();
        fs::write(folder.join("missed.sav"), "missed").unwrap();

        clear_the_rest(&places, &[true], &HashSet::new(), &[dir_of(&app, "g", &g).join(copy.name)], &g);

        assert!(!folder.join("copied.sav").exists());
        assert!(folder.join("missed.sav").exists());
        let _ = fs::remove_dir_all(&d);
    }

    /// A save file past the size any copy takes can't be kept, so it isn't written over.
    #[test]
    fn restore_leaves_a_file_in_an_old_folder_thats_too_big_to_copy() {
        let d = tmp("restore-old-big-file");
        let app = d.join("app");
        let g = game(&d.join("game"));
        let save = g.path.join("old/slot.bin");
        fs::create_dir_all(save.parent().unwrap()).unwrap();
        fs::write(&save, "small").unwrap();
        let copy = backup(&app, "g", &spots(&["{install}/old".into()], &[], &g), &g).unwrap().unwrap();
        let archive = dir_of(&app, "g", &g).join(copy.name);
        fs::OpenOptions::new().write(true).open(&save).unwrap().set_len(BIN_SAVE_MAX + 1).unwrap();
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);

        let result = restore(&app, "g", &archive, &now, &g);

        assert_eq!(fs::metadata(&save).unwrap().len(), BIN_SAVE_MAX + 1);
        assert_eq!(result.unwrap_err().to_string().lines().next(), Some(CURRENT_NOT_KEPT));
        let _ = fs::remove_dir_all(&d);
    }

    /// Nothing in a folder this big is copied, so the save in it stays. One that's the same as the
    /// copy's loses nothing: such a folder doesn't stop the copy for good.
    #[test]
    fn restore_leaves_a_save_in_an_old_folder_thats_too_big_to_copy() {
        let d = tmp("restore-old-big-folder");
        let app = d.join("app");
        let (g, archive) = copy_from_old_folder(&d);
        let save = g.path.join("old/progress.sav");
        fs::create_dir_all(save.parent().unwrap()).unwrap();
        fs::write(&save, "newer").unwrap();
        // More than any save place holds, in files each small enough to be a save.
        for n in 0..=SPOT_MAX / MAX_FILE {
            fs::File::create(g.path.join(format!("old/part-{n}.dat"))).unwrap().set_len(MAX_FILE).unwrap();
        }
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);

        let result = restore(&app, "g", &archive, &now, &g);

        assert_eq!(fs::read_to_string(&save).unwrap(), "newer");
        assert_eq!(result.unwrap_err().to_string().lines().next(), Some(CURRENT_NOT_KEPT));
        fs::write(&save, "progress").unwrap();
        assert_eq!(restore(&app, "g", &archive, &now, &g).unwrap(), 1);
        let _ = fs::remove_dir_all(&d);
    }

    /// An old copy of the game's whole folder can have a log, or a file the release brings itself
    /// now. Neither is a save, so neither can be kept, nor has to be.
    #[test]
    fn files_that_arent_saves_are_no_reason_to_stop() {
        let d = tmp("restore-old-not-saves");
        let app = d.join("app");
        let mut g = game(&d.join("game"));
        fs::create_dir_all(&g.path).unwrap();
        let whole = spots(&["{install}".into()], &[], &g);
        let names = ["game.log", "settings.ini"];
        names.iter().for_each(|n| fs::write(g.path.join(n), "then").unwrap());
        let entries = names.map(|n| Entry { spot: 0, rel: n.into(), abs: g.path.join(n), size: 4 });
        let infos: Vec<FileInfo> = entries.iter().map(|e| FileInfo { spot: 0, rel: e.rel.clone(), size: 4, sha256: sha_file(&e.abs).unwrap() }).collect();
        let hash = set_hash(&infos);
        let copy = write_copy(&app, "g", &whole, &g, &(entries.to_vec(), infos, hash, vec![]), &[]).unwrap();
        let archive = dir_of(&app, "g", &g).join(copy.name);
        names.iter().for_each(|n| fs::write(g.path.join(n), "now").unwrap());
        g.files.push("settings.ini".into());
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);

        assert_eq!(restore(&app, "g", &archive, &now, &g).unwrap(), 2);
        let _ = fs::remove_dir_all(&d);
    }

    /// The old folder is copied, then today's saves can't be: that copy isn't today's save, and the
    /// session still waiting for its copy goes on waiting.
    #[test]
    fn a_copy_of_an_old_folder_says_nothing_about_todays_save() {
        let d = tmp("restore-old-note");
        let app = d.join("app");
        let (g, archive) = copy_from_old_folder(&d);
        fs::create_dir_all(g.path.join("old")).unwrap();
        fs::write(g.path.join("old/progress.sav"), "newer").unwrap();
        fs::create_dir_all(g.path.join("new")).unwrap();
        fs::write(g.path.join("new/today.sav"), "today").unwrap();
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);
        // Copies are named by their time, always after the newest: the second one made now gets a
        // name a folder already has.
        let copies = dir_of(&app, "g", &g);
        let latest = copies.join("5000000000.zip");
        fs::rename(&archive, &latest).unwrap();
        fs::create_dir_all(copies.join("5000000002.zip/in-the-way")).unwrap();
        set_state(&app, "g", &State { last_hash: "today's".into(), after_play: true, ..Default::default() });

        assert!(restore(&app, "g", &latest, &now, &g).is_err());

        assert_eq!(saves_in_copies(&app, &g, "progress.sav"), ["newer", "progress"]);
        let note = state(&app, "g");
        assert_eq!((note.last_hash.as_str(), note.after_play), ("today's", true));
        let _ = fs::remove_dir_all(&d);
    }

    /// The safety copy made first is one more than the launcher keeps: the oldest goes, but not when
    /// that's the one being put back.
    #[test]
    fn restoring_the_oldest_copy_doesnt_delete_it_first() {
        let d = tmp("restore-oldest");
        let app = d.join("app");
        let g = game(&d.join("game"));
        let places = spots(&["{install}/saves".into()], &[], &g);
        let save = g.path.join("saves/progress.sav");
        fs::create_dir_all(save.parent().unwrap()).unwrap();
        for n in 0..KEEP {
            fs::write(&save, format!("save {n}")).unwrap();
            backup(&app, "g", &places, &g).unwrap().unwrap();
        }
        fs::write(&save, "today").unwrap();
        let oldest = dir_of(&app, "g", &g).join(list(&app, "g", &g).pop().unwrap().name);

        restore(&app, "g", &oldest, &places, &g).unwrap();

        assert_eq!(fs::read_to_string(&save).unwrap(), "save 0");
        assert!(oldest.is_file());
        let kept = saves_in_copies(&app, &g, "progress.sav");
        assert_eq!((kept.len(), kept[0].as_str()), (KEEP, "today"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_follows_a_save_folder_the_developer_moved() {
        let d = tmp("restore-moved");
        let (g, archive) = copy_from_old_folder(&d);
        let now = spots(&["{install}/new".into()], &[], &g);

        assert_eq!(restore(&d.join("app"), "g", &archive, &now, &g).unwrap(), 1);
        assert_eq!(fs::read_to_string(g.path.join("new/progress.sav")).unwrap(), "progress");
        assert!(!g.path.join("old").exists());
    }

    /// A copy made on a phone: its save folders are in the phone's shared storage.
    fn phone_copy(d: &Path, places: &[&str], files: &[(usize, &str, &[u8])]) -> PathBuf {
        let path = d.join("phone.zip");
        fs::create_dir_all(d).unwrap();
        let man = Manifest {
            format: 1,
            game: "g".into(),
            made: 1,
            device: "Phone".into(),
            build: String::new(),
            played: 0,
            hash: "x".into(),
            spots: places.iter().map(|p| p.to_string()).collect(),
            files: files.iter().map(|(spot, rel, b)| FileInfo { spot: *spot, rel: rel.to_string(), size: b.len() as u64, sha256: String::new() }).collect(),
            left_out: vec![],
        };
        let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        zip.start_file("rlsave.json", o).unwrap();
        serde_json::to_writer(&mut zip, &man).unwrap();
        for (spot, rel, b) in files {
            zip.start_file(format!("{spot}/{rel}"), o).unwrap();
            zip.write_all(b).unwrap();
        }
        zip.finish().unwrap();
        path
    }

    #[test]
    fn a_copy_made_on_the_other_kind_of_device_is_told_apart() {
        let phone = vec!["{storage}/Game/saves".to_string()];
        let pc = vec!["{local}/Game/saves".to_string()];
        assert!(made_elsewhere(&phone, false));
        assert!(!made_elsewhere(&pc, false));
        assert!(made_elsewhere(&pc, true));
        assert!(!made_elsewhere(&phone, true));
    }

    #[test]
    fn a_phones_copy_goes_into_the_pcs_save_folder_in_the_same_place() {
        let d = tmp("restore-from-phone");
        let g = game(&d.join("game"));
        let archive = phone_copy(&d, &["{storage}/Game/saves"], &[(0, "slot1.sav", b"from the phone")]);
        let now = spots(&[], &["{install}/saves".into()], &g);

        assert_eq!(restore(&d.join("app"), "g", &archive, &now, &g).unwrap(), 1);
        assert_eq!(fs::read_to_string(g.path.join("saves/slot1.sav")).unwrap(), "from the phone");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_phones_copy_that_doesnt_line_up_leaves_the_pcs_saves_alone() {
        let d = tmp("restore-from-phone-mismatch");
        let g = game(&d.join("game"));
        fs::create_dir_all(g.path.join("saves")).unwrap();
        fs::write(g.path.join("saves/slot1.sav"), "on this pc").unwrap();
        let archive = phone_copy(&d, &["{storage}/Game/saves", "{storage}/Game/config"], &[(0, "slot1.sav", b"from the phone")]);
        let now = spots(&[], &["{install}/saves".into()], &g);

        let why = restore(&d.join("app"), "g", &archive, &now, &g).unwrap_err().to_string();
        assert!(why.contains("made on a phone"), "{why}");
        assert_eq!(fs::read_to_string(g.path.join("saves/slot1.sav")).unwrap(), "on this pc");
        assert!(!d.join("game").join("{storage}").exists());
        let _ = fs::remove_dir_all(&d);
    }

    /// A copy of `{install}/sub/saves`, whose folder can't be made anymore: `sub` is a file now,
    /// which stops it the way a read-only drive does.
    fn copy_into_unwritable_folder(d: &Path) -> (Installed, PathBuf, Vec<Spot>) {
        let g = game(&d.join("game"));
        fs::create_dir_all(g.path.join("sub/saves")).unwrap();
        fs::write(g.path.join("sub/saves/progress.sav"), "progress").unwrap();
        let place = spots(&["{install}/sub/saves".into()], &[], &g);
        let copy = backup(&d.join("app"), "g", &place, &g).unwrap().unwrap();
        fs::remove_dir_all(g.path.join("sub")).unwrap();
        fs::write(g.path.join("sub"), "not a folder").unwrap();
        let archive = dir_of(&d.join("app"), "g", &g).join(copy.name);
        (g, archive, place)
    }

    /// A save to put back, and a game whose own copies can't be written anymore: a file sits where
    /// their folder goes, which stops them the way a full drive does.
    fn copy_with_no_room_for_another(d: &Path) -> (Installed, PathBuf, Vec<Spot>) {
        let (g, s, app) = game_with_a_save(d);
        let copy = backup(&app, "g", &s, &g).unwrap().unwrap();
        let copies = dir_of(&app, "g", &g);
        let archive = d.join("earlier.zip");
        fs::rename(copies.join(copy.name), &archive).unwrap();
        fs::remove_dir_all(&copies).unwrap();
        fs::write(&copies, "not a folder").unwrap();
        (g, archive, s)
    }

    #[test]
    fn restore_leaves_saves_it_couldnt_copy_first() {
        let d = tmp("restore-not-kept");
        let (g, archive, s) = copy_with_no_room_for_another(&d);
        let save = d.join("lib/Game/save/slot.sav");
        fs::write(&save, "newer").unwrap();

        let result = restore(&d.join("app"), "g", &archive, &s, &g);

        assert_eq!(fs::read_to_string(&save).unwrap(), "newer");
        let why = result.unwrap_err().to_string();
        assert_eq!(why.lines().next(), Some(CURRENT_NOT_KEPT));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_with_no_saves_here_needs_no_copy_first() {
        let d = tmp("restore-nothing-to-keep");
        let (g, archive, s) = copy_with_no_room_for_another(&d);
        let save = d.join("lib/Game/save/slot.sav");
        fs::remove_file(&save).unwrap();

        assert_eq!(restore(&d.join("app"), "g", &archive, &s, &g).unwrap(), 1);

        assert_eq!(fs::read_to_string(&save).unwrap(), "one");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_that_cant_write_says_so_first() {
        let d = tmp("restore-unwritable-first");
        let (g, archive, place) = copy_into_unwritable_folder(&d);
        let why = restore(&d.join("app"), "g", &archive, &place, &g).unwrap_err().to_string();
        assert_eq!(why.lines().next(), Some(SAVE_NOT_WRITTEN));
    }

    #[test]
    fn restore_that_cant_write_names_the_folder() {
        let d = tmp("restore-unwritable-folder");
        let (g, archive, place) = copy_into_unwritable_folder(&d);
        let why = restore(&d.join("app"), "g", &archive, &place, &g).unwrap_err().to_string();
        let second = why.lines().nth(1).unwrap_or_default();
        assert!(second.starts_with(&g.path.display().to_string()), "{why}");
        assert!(second.contains("saves"), "{why}");
    }

    #[test]
    fn restore_puts_a_copy_of_the_developers_folder_into_the_override() {
        let d = tmp("restore-override");
        let (g, archive) = copy_from_old_folder(&d);
        let named = spots(&["{install}/old".into()], &[], &g);
        let now = with_override(named, Some("{install}/real"), true);

        assert_eq!(restore(&d.join("app"), "g", &archive, &now, &g).unwrap(), 1);
        assert_eq!(fs::read_to_string(g.path.join("real/progress.sav")).unwrap(), "progress");
    }

    #[test]
    fn restore_keeps_the_copys_folder_when_the_folder_count_changed() {
        let d = tmp("restore-moved-count");
        let (g, archive) = copy_from_old_folder(&d);
        let now = spots(&["{install}/new".into(), "{install}/more".into()], &[], &g);

        assert_eq!(restore(&d.join("app"), "g", &archive, &now, &g).unwrap(), 1);
        assert_eq!(fs::read_to_string(g.path.join("old/progress.sav")).unwrap(), "progress");
        assert!(!g.path.join("new").exists());
    }

    #[test]
    fn restore_keeps_the_copys_folders_when_they_were_only_reordered() {
        let d = tmp("restore-moved-order");
        let g = game(&d.join("game"));
        fs::create_dir_all(g.path.join("one")).unwrap();
        fs::create_dir_all(g.path.join("two")).unwrap();
        fs::write(g.path.join("one/progress.sav"), "one").unwrap();
        fs::write(g.path.join("two/progress.sav"), "two").unwrap();
        let before = spots(&["{install}/one".into(), "{install}/two".into()], &[], &g);
        let copy = backup(&d.join("app"), "g", &before, &g).unwrap().unwrap();
        let archive = dir_of(&d.join("app"), "g", &g).join(copy.name);
        fs::write(g.path.join("one/progress.sav"), "new one").unwrap();
        let now = spots(&["{install}/two".into(), "{install}/one".into()], &[], &g);

        assert_eq!(restore(&d.join("app"), "g", &archive, &now, &g).unwrap(), 2);
        assert_eq!(fs::read_to_string(g.path.join("one/progress.sav")).unwrap(), "one");
        assert_eq!(fs::read_to_string(g.path.join("two/progress.sav")).unwrap(), "two");
    }

    #[test]
    fn keeps_the_newest_ten() {
        let d = tmp("ten");
        let app = d.join("app");
        let inst = d.join("inst");
        fs::create_dir_all(&inst).unwrap();
        let g = game(&inst);
        let s = vec![Spot { template: "{install}/s.sav".into(), from: "developer" }];
        for i in 0..13 {
            fs::write(inst.join("s.sav"), format!("v{i}")).unwrap();
            backup(&app, "g", &s, &g).unwrap();
        }
        assert_eq!(list(&app, "g", &g).len(), KEEP);
        restore(&app, "g", &dir_of(&app, "g", &g).join(&list(&app, "g", &g).last().unwrap().name), &s, &g).unwrap();
        assert_eq!(fs::read_to_string(inst.join("s.sav")).unwrap(), "v3");
    }

    #[test]
    fn windows_places_inside_a_prefix() {
        let u = PathBuf::from("/data/proton/pfx/drive_c/users/steamuser");
        let inst = Path::new("/games/x");
        let at = |t: &str| resolve(t, inst, Some(&u));
        assert_eq!(at("{local}/Game/saves"), u.join("AppData/Local").join("Game/saves"));
        assert_eq!(at(r"{local}\Game\saves"), u.join("AppData/Local").join("Game/saves"));
        assert_eq!(at("{config}/Game"), u.join("AppData/Roaming").join("Game"));
        assert_eq!(at("{appdata}/Game"), u.join("AppData/Roaming").join("Game"));
        assert_eq!(at("{documents}/My Games/X"), u.join("Documents").join("My Games/X"));
        assert_eq!(at("{home}"), u);
        assert_eq!(at("{install}/save"), inst.join("save"));
    }

    /// Wine links Documents to the player's own on its first start: saves put back before it go there.
    #[test]
    fn saves_put_back_before_wines_first_start_go_to_the_players_documents() {
        let Some(own) = crate::profile::documents().filter(|d| d.is_dir()) else { return };
        let user = tmp("wine-first").join("wine/drive_c/users/player");
        let at = |t: &str| resolve(t, Path::new("/games/x"), Some(&user));
        assert_eq!(at("{documents}/Game"), own.join("Game"));
        assert_eq!(at("{home}/Documents/Game"), own.join("Game"));
        assert_eq!(templatize(&own.join("Game"), Path::new("/games/x"), Some(&user)), "{documents}/Game");
    }

    #[test]
    fn a_folder_in_the_prefix_is_named_as_on_windows() {
        let u = PathBuf::from("/data/proton/pfx/drive_c/users/steamuser");
        assert_eq!(templatize(&u.join("AppData/Local/Game/mods"), Path::new("/games/x"), Some(&u)), "{local}/Game/mods");
    }

    #[test]
    fn a_folder_of_this_pc_isnt_named_as_one_in_the_prefix() {
        let Some(own) = dirs::data_local_dir().map(|d| d.join("Game/mods")) else { return };
        let (inst, user) = (Path::new("/games/x"), Path::new("/data/proton/pfx/drive_c/users/steamuser"));
        let named = templatize(&own, inst, Some(user));
        assert_eq!(resolve(&named, inst, Some(user)), own, "{named}");
    }

    #[test]
    #[cfg(unix)]
    fn a_folder_in_the_documents_wine_links_to_keeps_its_name() {
        let Some(own) = crate::profile::documents().filter(|d| d.is_dir()) else { return };
        let user = tmp("wine-linked").join("wine/drive_c/users/player");
        fs::create_dir_all(&user).unwrap();
        std::os::unix::fs::symlink(&own, user.join("Documents")).unwrap();
        assert_eq!(templatize(&own.join("Game"), Path::new("/games/x"), Some(&user)), "{documents}/Game");
    }

    #[test]
    fn only_a_windows_game_on_linux_keeps_its_files_in_the_prefix() {
        let kept = |proton: bool, exe: &str| in_prefix(&Installed { proton, exe: Some(exe.into()), ..Default::default() });
        let on_linux = !cfg!(windows);
        assert_eq!(kept(true, "Game.exe"), on_linux);
        assert_eq!(kept(false, "Play.bat"), on_linux);
        assert!(!kept(false, "Game.AppImage"));
        assert!(!kept(false, "game"));
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn a_windows_script_with_a_linux_one_beside_it_keeps_its_files_on_this_pc() {
        let path = tmp("script-twin");
        fs::write(path.join("Launcher.cmd"), "").unwrap();
        let g = Installed { path: path.clone(), exe: Some("Launcher.cmd".into()), ..Default::default() };
        assert!(in_prefix(&g));
        fs::write(path.join("launcher.sh"), "#!/bin/sh\n").unwrap();
        fs::copy("/proc/self/exe", path.join("game")).unwrap();
        assert!(!in_prefix(&g));
    }

    #[test]
    fn templates_round_trip() {
        let inst = PathBuf::from("/games/x");
        assert_eq!(templatize(&inst.join("save"), &inst, None), "{install}/save");
        if let Some(h) = dirs::home_dir() {
            let t = templatize(&h.join("Some Game"), &inst, None);
            assert!(t.starts_with('{'), "{t}");
            assert_eq!(resolve(&t, &inst, None), h.join("Some Game"));
        }
    }

    #[test]
    fn linux_host_name_is_read_from_its_file() {
        let d = std::env::temp_dir().join(format!("rl-hostname-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let f = d.join("hostname");
        fs::write(&f, "steamdeck\n").unwrap();
        assert_eq!(name_from_file(&f).as_deref(), Some("steamdeck"));
        // /etc/hostname may start with a comment or blank lines.
        fs::write(&f, "# set by the installer\n\n  living-room \n").unwrap();
        assert_eq!(name_from_file(&f).as_deref(), Some("living-room"));
        fs::write(&f, "\n").unwrap();
        assert_eq!(name_from_file(&f), None);
        assert_eq!(name_from_file(&d.join("missing")), None);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn the_first_source_with_a_name_wins() {
        let s = |v: &str| Some(v.to_string());
        assert_eq!(first_name([s("steamdeck"), s("etc-name"), s("shell")]), "steamdeck");
        // A missing or empty source is skipped, not taken.
        assert_eq!(first_name([None, s("  \n"), s("etc-name")]), "etc-name");
        assert_eq!(first_name([s("localhost"), s("LocalHost.LocalDomain\n"), s("etc-name")]), "etc-name");
        assert_eq!(first_name([s("localhost")]), "This PC");
        assert_eq!(first_name([s(&"x".repeat(60))]), "x".repeat(DEVICE_NAME_MAX));
        assert_eq!(first_name([None, s(""), None]), "This PC");
        assert_eq!(first_name(Vec::<Option<String>>::new()), "This PC");
    }
}

#[cfg(test)]
mod sync_state_tests {
    use super::{Problem, State};

    fn problem(kind: &str) -> Option<Problem> {
        Some(Problem { kind: kind.into(), text: String::new(), at: 1 })
    }

    #[test]
    fn a_session_not_copied_yet_is_waiting_not_up_to_date() {
        let s = State { last_hash: "a".into(), synced_hash: "a".into(), after_play: true, ..Default::default() };
        assert_eq!(s.sync_state(true, true), "waiting");
    }

    #[test]
    fn a_first_session_not_copied_yet_is_waiting_not_none() {
        let s = State { after_play: true, ..Default::default() };
        assert_eq!(s.sync_state(true, true), "waiting");
    }

    #[test]
    fn a_session_not_copied_yet_is_left_out_of_the_file_when_there_is_none() {
        let s = State { last_hash: "a".into(), ..Default::default() };
        assert!(!serde_json::to_string(&s).unwrap().contains("after_play"));
    }

    #[test]
    fn signed_out_comes_first() {
        let s = State { last_hash: "a".into(), synced_hash: "a".into(), ..Default::default() };
        assert_eq!(s.sync_state(true, false), "signed-out");
    }

    #[test]
    fn cloud_saves_off_is_off() {
        let s = State { last_hash: "a".into(), ..Default::default() };
        assert_eq!(s.sync_state(false, true), "off");
    }

    #[test]
    fn nothing_backed_up_or_synced_is_none() {
        assert_eq!(State::default().sync_state(true, true), "none");
    }

    #[test]
    fn the_same_save_here_and_in_the_cloud_is_up_to_date() {
        let s = State { last_hash: "a".into(), synced_hash: "a".into(), ..Default::default() };
        assert_eq!(s.sync_state(true, true), "up-to-date");
    }

    #[test]
    fn a_newer_copy_here_is_waiting() {
        let s = State { last_hash: "b".into(), synced_hash: "a".into(), ..Default::default() };
        assert_eq!(s.sync_state(true, true), "waiting");
    }

    #[test]
    fn a_queued_copy_is_waiting() {
        let s = State { last_hash: "a".into(), synced_hash: "a".into(), pending: Some("1.zip".into()), ..Default::default() };
        assert_eq!(s.sync_state(true, true), "waiting");
    }

    #[test]
    fn no_connection_is_still_only_waiting() {
        let s = State { last_hash: "b".into(), synced_hash: "a".into(), problem: problem("offline"), ..Default::default() };
        assert_eq!(s.sync_state(true, true), "waiting");
    }

    #[test]
    fn a_copy_too_big_to_send_is_a_problem_not_waiting() {
        // Its upload clears pending without moving synced_hash; without the stored problem the
        // page would say it's waiting to go up for good.
        let s = State { last_hash: "big".into(), synced_hash: "a".into(), problem: problem("too-big-copy"), ..Default::default() };
        assert_eq!(s.sync_state(true, true), "problem");
    }

    #[test]
    fn a_folder_too_big_to_read_is_a_problem_even_when_nothing_waits() {
        let s = State { last_hash: "a".into(), synced_hash: "a".into(), problem: problem("too-big-folder"), ..Default::default() };
        assert_eq!(s.sync_state(true, true), "problem");
    }

    #[test]
    fn a_problem_left_from_before_an_upload_does_not_show_once_synced() {
        let s = State { last_hash: "a".into(), synced_hash: "a".into(), problem: problem("full"), ..Default::default() };
        assert_eq!(s.sync_state(true, true), "up-to-date");
    }

    #[test]
    fn a_conflict_shows_over_everything_but_off_and_signed_out() {
        let s = State { last_hash: "b".into(), synced_hash: "a".into(), conflict: Some("v9".into()), problem: problem("full"), ..Default::default() };
        assert_eq!(s.sync_state(true, true), "conflict");
    }

    #[test]
    fn syncing_clears_a_conflict_and_a_problem() {
        let mut s = State { conflict: Some("v9".into()), problem: problem("full"), ..Default::default() };
        s.mark_synced("a", 100, "Steam Deck");
        assert!(s.conflict.is_none());
        assert!(s.problem.is_none());
    }

    #[test]
    fn syncing_remembers_when_and_where_the_save_was_made() {
        let mut s = State::default();
        s.mark_synced("a", 100, "Steam Deck");
        assert_eq!((s.synced_hash.as_str(), s.synced_made, s.synced_device.as_str()), ("a", 100, "Steam Deck"));
        assert!(s.synced_at > 0);
    }

    #[test]
    fn a_state_file_from_before_reads_with_the_new_fields_empty() {
        let s: State = serde_json::from_str(r#"{"last_hash":"a","synced_hash":"a","pending":null}"#).unwrap();
        assert_eq!((s.synced_at, s.conflict.is_none(), s.problem.is_none()), (0, true, true));
    }
}

#[cfg(test)]
mod account_scope_tests {
    use super::{set_state, state, state_file, State};
    use crate::cloud::{sign_in_for_tests as sign_in, sign_out_for_tests as sign_out};
    use std::path::PathBuf;

    struct AppDir(PathBuf);

    impl AppDir {
        fn new(name: &str) -> Self {
            let d = std::env::temp_dir().join(format!("rl-saves-scope-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            std::fs::create_dir_all(&d).unwrap();
            Self(d)
        }
    }

    impl Drop for AppDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    // What account A left behind: a copy queued, a sync point, and where it was made.
    fn synced_under_a(app: &std::path::Path) {
        sign_in(app, "A");
        let mut s = State { last_hash: "local".into(), pending: Some("200.zip".into()), ..Default::default() };
        s.mark_synced("a-cloud", 100, "Desk-PC");
        set_state(app, "g", &s);
    }

    #[test]
    fn a_copy_queued_under_one_account_is_not_queued_for_the_next() {
        let d = AppDir::new("queue");
        synced_under_a(&d.0);
        sign_in(&d.0, "B");
        assert_eq!(state(&d.0, "g").pending, None);
    }

    #[test]
    fn after_switching_accounts_nothing_shows_as_synced() {
        let d = AppDir::new("status");
        synced_under_a(&d.0);
        sign_in(&d.0, "B");
        let s = state(&d.0, "g");
        assert_eq!((s.synced_hash.as_str(), s.synced_at, s.synced_device.as_str()), ("", 0, ""));
    }

    #[test]
    fn after_switching_accounts_this_pcs_own_save_is_still_known() {
        let d = AppDir::new("local");
        synced_under_a(&d.0);
        sign_in(&d.0, "B");
        assert_eq!(state(&d.0, "g").last_hash, "local");
    }

    #[test]
    fn signed_out_nothing_shows_as_synced() {
        let d = AppDir::new("signed-out");
        synced_under_a(&d.0);
        sign_out(&d.0);
        let s = state(&d.0, "g");
        assert_eq!((s.synced_hash.as_str(), s.pending.as_deref()), ("", None));
    }

    #[test]
    fn switching_back_finds_the_first_accounts_notes_when_the_other_did_not_sync() {
        let d = AppDir::new("back");
        synced_under_a(&d.0);
        sign_in(&d.0, "B");
        let mut looked = state(&d.0, "g");
        looked.after_play = true;
        set_state(&d.0, "g", &looked);
        sign_in(&d.0, "A");
        assert_eq!(state(&d.0, "g").pending.as_deref(), Some("200.zip"));
    }

    #[test]
    fn switching_back_finds_nothing_once_the_other_account_synced() {
        let d = AppDir::new("replaced");
        synced_under_a(&d.0);
        sign_in(&d.0, "B");
        let mut s = state(&d.0, "g");
        s.mark_synced("b-cloud", 300, "Laptop");
        set_state(&d.0, "g", &s);
        sign_in(&d.0, "A");
        let s = state(&d.0, "g");
        assert_eq!((s.synced_hash.as_str(), s.pending.as_deref()), ("", None));
    }

    #[test]
    fn playing_signed_out_keeps_the_accounts_sync_point() {
        let d = AppDir::new("offline-play");
        synced_under_a(&d.0);
        sign_out(&d.0);
        let mut s = state(&d.0, "g");
        s.last_hash = "played signed out".into();
        set_state(&d.0, "g", &s);
        sign_in(&d.0, "A");
        let s = state(&d.0, "g");
        assert_eq!((s.synced_hash.as_str(), s.last_hash.as_str()), ("a-cloud", "played signed out"));
    }

    #[test]
    fn an_account_signed_in_without_an_id_keeps_its_queue() {
        let d = AppDir::new("no-id");
        sign_in(&d.0, "");
        set_state(&d.0, "g", &State { pending: Some("200.zip".into()), ..Default::default() });
        assert_eq!(state(&d.0, "g").pending.as_deref(), Some("200.zip"));
    }

    #[test]
    fn an_account_signed_in_without_an_id_is_not_nobody() {
        let d = AppDir::new("no-id-vs-nobody");
        sign_in(&d.0, "");
        set_state(&d.0, "g", &State { pending: Some("200.zip".into()), ..Default::default() });
        sign_out(&d.0);
        assert_eq!(state(&d.0, "g").pending, None);
    }

    #[test]
    fn a_note_read_before_a_switch_is_not_written_after_it() {
        let d = AppDir::new("late-write");
        synced_under_a(&d.0);
        let mut s = state(&d.0, "g");
        sign_in(&d.0, "B");
        s.mark_synced("a-cloud-newer", 400, "Desk-PC");
        set_state(&d.0, "g", &s);
        assert_eq!(state(&d.0, "g").synced_hash, "");
    }

    fn old_note(app: &std::path::Path) {
        let f = state_file(app, "g");
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, br#"{"last_hash":"local","synced_hash":"old-cloud","pending":"100.zip"}"#).unwrap();
    }

    #[test]
    fn a_note_from_before_accounts_belongs_to_the_account_signed_in() {
        let d = AppDir::new("old-signed-in");
        old_note(&d.0);
        sign_in(&d.0, "A");
        assert_eq!(state(&d.0, "g").pending.as_deref(), Some("100.zip"));
    }

    #[test]
    fn a_note_from_before_accounts_stays_with_that_account_after_a_switch() {
        let d = AppDir::new("old-then-switch");
        old_note(&d.0);
        sign_in(&d.0, "A");
        let _ = state(&d.0, "g");
        sign_in(&d.0, "B");
        assert_eq!(state(&d.0, "g").pending, None);
    }

    #[test]
    fn a_note_from_before_accounts_read_signed_out_belongs_to_nobody() {
        let d = AppDir::new("old-signed-out");
        old_note(&d.0);
        let _ = state(&d.0, "g");
        sign_in(&d.0, "B");
        let s = state(&d.0, "g");
        assert_eq!((s.synced_hash.as_str(), s.pending.as_deref(), s.last_hash.as_str()), ("", None, "local"));
    }
}

#[cfg(test)]
mod storage_tests {
    use super::*;

    #[test]
    fn a_phone_save_place_is_filled_with_the_shared_storage_folder() {
        let root = Path::new("/storage/emulated/0");
        assert_eq!(fill_storage("{storage}/srb2kart", Some(root)), "/storage/emulated/0/srb2kart");
    }

    #[test]
    fn without_all_files_access_the_place_stays_unfilled() {
        assert_eq!(fill_storage("{storage}/srb2kart", None), "{storage}/srb2kart");
    }

    #[test]
    fn only_places_inside_shared_storage_are_taken() {
        assert!(storage_place_ok("{storage}/srb2kart"));
        assert!(storage_place_ok("{storage}/Games/X/*.sav"));
        for bad in ["{storage}/../etc", "/data/data/com.x", "{storage}/Android/data/com.x", "{storage}/android/OBB/x", "{storage}/", "{storage}/a//b", "{storage}/a/{install}", "{local}/x"] {
            assert!(!storage_place_ok(bad), "{bad}");
        }
    }
}
