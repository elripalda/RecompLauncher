//! RecompLauncher: discover, install and play PC recomps, in one window.
//!
//! The window (ui/) asks for things through the commands at the bottom; long jobs (downloads,
//! games running) report back through events: `install` with a Progress, `game` when one starts
//! or closes.
// Android builds leave out the Windows, Linux and macOS ways of unpacking and setting up games.
#![cfg_attr(mobile, allow(dead_code, unused_assignments))]

pub mod ach;
#[cfg(target_os = "android")]
pub mod android;
pub mod adopt;
pub mod xex;
mod appimage;
mod convert;
#[cfg(target_os = "linux")]
mod appimage_update;
pub mod art;
pub mod assets;
pub mod boot;
pub mod catalog;
pub mod clock;
pub mod cloud;
mod crypto_start;
pub mod devtools;
pub mod display;
pub mod door;
pub mod dllcheck;
pub mod discord;
pub mod dlss;
mod ech;
pub mod extract;
pub mod files;
pub mod gamefiles;
pub mod games;
pub mod flatpak;
pub mod gamebanana;
pub mod get_plugins;
pub mod info;
pub mod inputs;
pub mod ingame;
pub mod install;
pub mod launch_options;
pub mod launchbox;
pub mod library;
pub mod pc_like;
pub mod library_convert;
pub mod logs_zip;
pub mod looks;
pub mod mac_update;
pub mod manage;
pub mod macos;
pub mod media;
pub mod mods;
pub mod net;
pub mod nup;
#[cfg(desktop)]
pub mod pads;
#[cfg(mobile)]
#[path = "pads_mobile.rs"]
pub mod pads;
#[cfg(mobile)]
pub mod mobile;
#[cfg(mobile)]
#[allow(unused_imports)]
use mobile::*;
#[cfg(target_os = "linux")]
pub mod plain;
#[cfg(target_os = "linux")]
mod webkit_pads;
mod repick;
pub mod ghinfo;
pub mod ping;
pub mod plugins;
pub mod push;
pub mod prof;
pub mod profile;
pub mod proton;
pub mod secret;
pub mod setup_state;
#[cfg(test)]
mod setup_window_tests;
#[cfg(test)]
mod play_program_tests;
pub mod sysenv;
mod play_host;
mod game_tree;
pub mod sysneeds;
mod test_control;
mod emus;
pub mod roms;
pub mod phone_copies;
pub mod saves;
mod scans;
pub mod setup_temp;
pub mod shortcuts;
mod start_wait;
pub mod steam_sync;
pub mod swap;
pub mod trail;
#[cfg(desktop)]
pub mod tray;
#[cfg(mobile)]
#[path = "tray_mobile.rs"]
pub mod tray;
mod update_download;
mod update_launch;
#[cfg(all(test, unix))]
mod update_rollback_tests;
#[cfg(test)]
mod update_check_tests;
pub mod usage;
pub mod webview_crash;
mod webview_end;
mod wrong_info;
pub mod win;
pub mod autostart;
#[cfg(windows)]
mod game_window;

use catalog::Release;
use install::Progress;
use library::{folder_name, now, Installed, Library, Settings};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Msg(String),
    #[error("Cancelled")]
    Cancelled,
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Net(String),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
}

impl Error {
    /// A site that took too long to answer, or stopped partway through, as the window says it.
    pub(crate) fn too_long(site: Option<&str>) -> Self {
        match site.map(|h| h.trim_start_matches("www.")) {
            Some(h) => Error::Net(format!("{h} took too long to answer. Try again in a minute.")),
            None => Error::Net("A site took too long to answer. Try again in a minute.".into()),
        }
    }
}

impl From<reqwest::Error> for Error {
    fn from(e: reqwest::Error) -> Self {
        // Which site didn't answer, when it's known: one site being down isn't the player's internet.
        let site = e.url().and_then(|u| u.host_str()).map(|h| h.trim_start_matches("www.").to_string());
        if e.is_timeout() {
            Error::too_long(site.as_deref())
        } else if e.is_connect() && net::tls_failed(&e) {
            // Something answered, but not with a secure connection: whatever stepped in between
            // the player and the site (a proxy too, when there is one) is what to look at.
            // Checking their connection or waiting wouldn't help.
            let h = site.unwrap_or_else(|| "the site".into());
            Error::Net(format!("Couldn't open a secure connection to {h}. Something on your network or PC may be blocking it: a router's security filter, an antivirus or a VPN."))
        } else if e.is_connect() && net::proxy_shown().is_some() {
            // Through a proxy that didn't answer: that's what to check, not the site.
            Error::Net(format!("Couldn't reach the proxy {}. Check it in Settings → Networking, or turn the proxy off.", net::proxy_shown().unwrap_or_default()))
        } else if e.is_connect() {
            match site {
                Some(h) => Error::Net(format!("Couldn't reach {h}. Check your connection, or try again in a minute.")),
                None => Error::Net("Couldn't reach the internet. Check your connection and try again.".into()),
            }
        } else if e.is_decode() {
            Error::Net("recomplauncher.com sent something unexpected.".into())
        } else {
            Error::Net(format!("The download stopped: {e}"))
        }
    }
}

impl Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

type Res<T> = Result<T, Error>;

/// Windows Security stopped a file ("the file contains a virus or potentially unwanted software").
fn is_blocked(e: &std::io::Error) -> bool {
    matches!(e.raw_os_error(), Some(225) | Some(226))
}

/// Smart App Control (or a work or school app control policy) stopped a program because it isn't
/// signed: ERROR_SYSTEM_INTEGRITY_POLICY_VIOLATION (4551), or 4556 from an app control policy.
/// Windows has no list of allowed programs for it: its developer signs it, or the player turns it off.
fn is_unsigned_block(e: &std::io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(4551) | Some(4556))
}

/// The message for a file Windows Security blocked. It starts with BLOCKED| and the file's name, so
/// the window can explain it properly.
pub(crate) fn defender_msg(e: std::io::Error, what: &str) -> Error {
    if is_blocked(&e) {
        Error::Msg(format!("BLOCKED|{what}|Windows Security blocked {what}: it thinks the file is harmful."))
    } else {
        Error::Io(e)
    }
}

/// A downloaded release unpacked into `staging`, beside the game's folder (see install::stage).
async fn stage_release(file: &Path, staging: &Path, name: &str) -> Res<install::Staged> {
    let (file, s2, what) = (file.to_path_buf(), staging.to_path_buf(), name.to_string());
    let staged = tokio::task::spawn_blocking(move || install::stage(&file, &s2)).await.map_err(|e| Error::Msg(e.to_string()))?;
    staged.map_err(|e| match e {
        Error::Io(e) => defender_msg(e, &what),
        e => e,
    })
}

/// Said while a game's AppImage is unpacked at Play, before it starts.
#[cfg(target_os = "linux")]
const UNPACKING_NOTE: &str = "Unpacking the game into your Recomp Library. This happens once; it starts when it's done.";

/// A game's record, ready to run its programs. On Linux every game plays from a plain folder: one
/// that still starts an AppImage (the player's, brought in before this version, or one an older
/// launcher installed) is unpacked into the Recomp Library first, once, and the window says where
/// it went (see plain.rs).
fn in_plain_folder(st: &App, id: &str) -> Res<Installed> {
    let g = st.lib.lock().unwrap().installed.get(id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    #[cfg(target_os = "linux")]
    if let Some(image) = plain::image_of(&g) {
        if let Some(app) = net::app() {
            let _ = app.emit("note", UNPACKING_NOTE);
        }
        plain::tell(&block_here(|| plain::bring_in(st, id, &image))?);
        return st.lib.lock().unwrap().installed.get(id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()));
    }
    Ok(g)
}

/// Long work that blocks (a game's one-time unpack, gigabytes) where it may be on one of the async
/// runtime's workers: Play runs there, and so do the sync commands marked async (setup_copy,
/// setup_inputs_run). The runtime moves its other tasks to another thread while it waits, so
/// downloads and the window's calls keep going. Off a multi-threaded runtime (a plain thread, a
/// test) it just runs, since block_in_place would panic on a single-threaded one.
#[cfg(target_os = "linux")]
fn block_here<T>(work: impl FnOnce() -> T) -> T {
    use tokio::runtime::{Handle, RuntimeFlavor};
    let multi = Handle::try_current().is_ok_and(|h| h.runtime_flavor() == RuntimeFlavor::MultiThread);
    if !multi {
        return work();
    }
    tokio::task::block_in_place(work)
}

/// What the player sees when Play gets to an AppImage anyway (a program picked for one start).
const APPIMAGE_NOT_RUN: &str = "That's an AppImage, and on Linux the launcher plays games only from a plain folder. Bring it in with Bring Your Recomps, and it's unpacked into your Recomp Library.";

/// What the player sees when a release's AppImage won't unpack and it has no tarball either.
const NO_PLAIN_BUILD: &str = "The launcher couldn't unpack this game's AppImage, and its release has no other Linux build to use instead. On Linux the launcher plays games only from a plain folder. Pick another version on the game's page, or tell its developer.";

/// A release's tarball the install can take when its AppImage won't unpack: one of its own
/// project's files, and for SourceForge one the site has checked (as for the first pick).
fn plain_fallback(a: &assets::Asset, repo: &str, project_id: Option<u64>, sf: bool) -> bool {
    let tarball = assets::kind(&a.name).is_some_and(|k| k.starts_with("tar."));
    let checked = a.digest.as_deref().is_some_and(|d| d.starts_with("sha256:"));
    tarball && (!sf || checked) && catalog::own_download(repo, &a.browser_download_url, project_id)
}

/// The tarball an install takes when the release's AppImage won't unpack. The list's name isn't
/// used: it names the AppImage, so it matches no tarball. Which files are the game's tools (its
/// server) is told by the whole release: a lone server tarball would look like the game.
fn plain_build(rel: &Release, repo: &str, arch: &str, sf: bool) -> Option<assets::Asset> {
    let games = assets::guessable(&rel.assets).into_iter();
    let tarballs: Vec<assets::Asset> = games.filter(|a| plain_fallback(a, repo, rel.project_id, sf)).cloned().collect();
    assets::pick(&tarballs, "linux", arch, None).cloned()
}

pub struct App {
    dir: PathBuf,
    http: reqwest::Client,
    lib: Mutex<Library>,
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    running: Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>,
    pids: Mutex<HashMap<String, u32>>,
    started: Mutex<HashMap<String, u64>>,
    /// One download at a time; the rest wait their turn.
    download_slot: Arc<tokio::sync::Semaphore>,
    /// Games being moved to another drive (their folder is briefly in two places).
    moving: Mutex<HashSet<String>>,
    /// Games whose files are being deleted right now (see `uninstall`). Nothing else may touch
    /// their folder until that's done: not a sync, a download, a move or a start.
    uninstalling: Mutex<HashSet<String>>,
    overlay_open: AtomicBool,
    /// Games running with a look on (their screenshots show it).
    looked: Mutex<HashSet<String>>,
    /// Started by a shortcut (`--play`): no window, and the launcher closes with the game.
    headless: AtomicBool,
    /// Whether library.json could be saved the last time (see `try_save`).
    saving: SaveState,
}

/// Saving library.json: why it failed the last time, while it can't be saved, and whether the task
/// that tries again is running. Its own locks: `written` may be taken while the library's is held,
/// never the other way round.
#[derive(Default)]
pub(crate) struct SaveState {
    error: Mutex<Option<String>>,
    retrying: AtomicBool,
    /// Failures so far, each counted once: the window says each one once (`n` in its notice).
    failures: AtomicU64,
    /// Each copy of the library taken to be saved gets the next number, while the library's lock is
    /// held, so a copy with a higher number has every change one with a lower number has.
    taken: AtomicU64,
    /// The newest copy written or tried. Held while writing, so copies go to disk one at a time.
    written: Mutex<Written>,
}

/// The newest copy of the library that went to disk or failed to (`n` of SaveState::taken), and
/// why it failed.
#[derive(Default)]
struct Written {
    n: u64,
    failed: Option<String>,
}

impl App {
    fn save(&self) {
        let _ = self.try_save();
    }

    /// Writes the whole library, so every save is also a retry of one that failed before. A failed
    /// save is said once, from here, for every command: the window's notice (library-unsaved), and
    /// a task that tries again until it works.
    fn try_save(&self) -> std::io::Result<()> {
        let (l, n) = {
            let l = self.lib.lock().unwrap();
            (l.clone(), self.saving.taken.fetch_add(1, Ordering::SeqCst) + 1)
        };
        self.write(&l, n)
    }

    /// try_save for a caller that holds the library's lock (`l`): one that undoes its change when
    /// it can't be saved.
    fn save_held(&self, l: &library::Library) -> std::io::Result<()> {
        let n = self.saving.taken.fetch_add(1, Ordering::SeqCst) + 1;
        self.write(l, n)
    }

    /// Writes copy `n` of the library, unless a newer one went first: that one has this one's
    /// changes, so an older copy never takes the place of a newer one on disk, and only the newest
    /// copy's outcome counts (a retry that took its copy before a newer save failed can't say it
    /// was saved).
    fn write(&self, l: &library::Library, n: u64) -> std::io::Result<()> {
        let mut written = self.saving.written.lock().unwrap();
        if n <= written.n {
            return match &written.failed {
                None => Ok(()),
                Some(why) => Err(std::io::Error::other(why.clone())),
            };
        }
        let saved = l.save(&self.dir);
        *written = Written { n, failed: saved.as_ref().err().map(ToString::to_string) };
        // Not read at start: saving is refused on purpose, and libraryUnreadNotice says why.
        if l.unread {
            return saved;
        }
        match &saved {
            Ok(()) => *self.saving.error.lock().unwrap() = None,
            Err(e) => self.not_saved(e),
        }
        saved
    }

    fn not_saved(&self, e: &std::io::Error) {
        if !self.newly_unsaved(e) {
            return;
        }
        trail::note(format!("The library couldn't be saved ({e}). Trying again every 30 seconds."));
        if let Some(on) = ON_UNSAVED.get() {
            on(self, true);
        }
    }

    /// Notes why it can't be saved. True only the first time, not for each retry that fails too.
    fn newly_unsaved(&self, e: &std::io::Error) -> bool {
        let mut was = self.saving.error.lock().unwrap();
        let first = was.is_none();
        *was = Some(e.to_string());
        if first {
            self.saving.failures.fetch_add(1, Ordering::SeqCst);
        }
        first
    }

    /// What the window says while the library can't be saved, and where it is. Null when it can.
    fn unsaved_notice(&self) -> Value {
        // The number is read under the error's lock, which newly_unsaved holds while it counts, so
        // the two belong together.
        let error = self.saving.error.lock().unwrap();
        let n = self.saving.failures.load(Ordering::SeqCst);
        error.as_ref().map(|e| json!({ "error": e, "file": self.dir.join("library.json"), "n": n })).unwrap_or(Value::Null)
    }

    /// True when no retry task runs yet, and this one is it.
    fn claim_retrying(&self) -> bool {
        !self.saving.retrying.swap(true, Ordering::SeqCst)
    }
}

/// What the running launcher does about a save that failed: tells the window, the first time
/// (`first`), and starts the task that tries again. Set at start (run). Tests never set it, so their
/// program links nothing of the window's: on Windows one that did couldn't start (see
/// second_launch_tests).
static ON_UNSAVED: std::sync::OnceLock<fn(&App, bool)> = std::sync::OnceLock::new();

fn on_unsaved(st: &App, first: bool) {
    if first {
        if let Some(app) = net::app() {
            let _ = app.emit("library-unsaved", st.unsaved_notice());
        }
    }
    // One task at a time tries again every 30 seconds, until a save works.
    if !st.claim_retrying() {
        return;
    }
    let Some(app) = net::app().cloned() else {
        st.saving.retrying.store(false, Ordering::SeqCst);
        return;
    };
    std::thread::spawn(move || keep_saving(&app.state::<App>(), std::time::Duration::from_secs(30)));
}

/// Tries to save every `every` until it works. A save that failed again right as this one stopped
/// starts the next task, so a failure is never left without one.
fn keep_saving(st: &App, every: std::time::Duration) {
    loop {
        std::thread::sleep(every);
        if st.try_save().is_ok() {
            break;
        }
    }
    trail::note("The library could be saved again.");
    st.saving.retrying.store(false, Ordering::SeqCst);
    let failed_again = st.saving.error.lock().unwrap().is_some();
    if let (true, Some(on)) = (failed_again, ON_UNSAVED.get()) {
        on(st, false);
    }
}

fn str_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// Where a game's backups go (the copies of its saves in `saves` inside): beside it, in its
/// library's .backups folder. A game kept anywhere else (a folder the player brought it in from,
/// Program Files, a read-only drive) can sit where the launcher may not write, so its backups go
/// in the launcher's own folder, which it always can.
pub(crate) fn backups_dir(app_dir: &Path, g: &Installed) -> PathBuf {
    if library::in_library(&g.path) {
        return beside_backups(g);
    }
    app_dir.join("backups").join(&g.id)
}

/// The .backups folder beside a game's folder: a library game's, and where every game's were
/// kept before (saves::move_all brings them from there).
pub(crate) fn beside_backups(g: &Installed) -> PathBuf {
    g.path.parent().unwrap_or(Path::new(".")).join(".backups").join(g.path.file_name().unwrap_or_default())
}

/// Every save place of an installed game: its own, and those of each of its games that keep their
/// own saves (one recomp with several games in it).
fn all_save_spots(st: &App, g: &Installed) -> Vec<saves::Spot> {
    let mut spots = cloud::spots_of(st, &g.id, g);
    for game in games_of(st, &g.id, g).iter().filter(|x| !x.saves.is_empty()) {
        spots.extend(cloud::spots_of(st, &games::full(&g.id, &game.id), g));
    }
    spots
}

// ---------- installing ----------

/// "Getting ready": asking the website for the list and the recomp's releases. Cancel works while it
/// waits, and it never waits more than a minute.
async fn getting_ready<T>(f: impl std::future::Future<Output = Result<T, Error>>, cancel: &AtomicBool) -> Result<T, Error> {
    tokio::pin!(f);
    let start = Instant::now();
    let mut told = false;
    loop {
        tokio::select! {
            r = &mut f => return r,
            _ = tokio::time::sleep(std::time::Duration::from_millis(300)) => {
                if cancel.load(Ordering::Relaxed) {
                    return Err(Error::Cancelled);
                }
                if !told && start.elapsed() > std::time::Duration::from_secs(10) {
                    told = true;
                    trail::note("Getting ready: still waiting for the website after 10 s");
                }
                if start.elapsed() > std::time::Duration::from_secs(60) {
                    trail::note("Getting ready: gave up after 60 s");
                    return Err(Error::Msg("recomplauncher.com or GitHub didn't answer in time. Try again in a moment.".into()));
                }
            }
        }
    }
}

/// An Xbox 360 game's title id from the list: its "title_id", the one under "achievements", or (for
/// Easy Setup) the id its disc files must have. The first that is one (8 hex digits) counts, so a
/// mistyped title_id doesn't hide a good disc id. In capitals, as the unlock file is named.
/// The listing a game the player added themselves is a copy of: the same repo name (whoever's it
/// is, in any case), else the same title id as its disc. With what matched, for the trail.
fn listing_for_copy(cat: &Value, repo: &str, disc: impl FnOnce() -> Option<String>) -> Option<(String, &'static str)> {
    let name = |r: &str| r.trim().trim_end_matches('/').trim_end_matches(".git").rsplit('/').next().unwrap_or("").to_ascii_lowercase();
    let apps = cat.get("apps").and_then(Value::as_array)?;
    let want = name(repo);
    if !want.is_empty() {
        let hits: Vec<&Value> = apps.iter().filter(|a| name(str_of(a, "repo")) == want).collect();
        if let [one] = hits.as_slice() {
            return Some((str_of(one, "id").to_string(), "repo name"));
        }
    }
    // Only worth reading the disc when some listing has a title id to match.
    if !apps.iter().any(|a| catalog_title(a).is_some()) {
        return None;
    }
    let t = disc()?.to_ascii_uppercase();
    let hits: Vec<&Value> = apps.iter().filter(|a| catalog_title(a).as_deref() == Some(t.as_str())).collect();
    if let [one] = hits.as_slice() { Some((str_of(one, "id").to_string(), "title id")) } else { None }
}

fn catalog_title(entry: &Value) -> Option<String> {
    let ok = |t: &&str| t.trim().len() == 8 && t.trim().chars().all(|c| c.is_ascii_hexdigit());
    ["/title_id", "/achievements/title_id"].iter().filter_map(|k| entry.pointer(k).and_then(Value::as_str)).find(ok).map(|t| t.trim().to_ascii_uppercase())
}

/// The release the store checked and let out for a recomp (its "tag" in the list), if it says.
fn catalog_tag(entry: &Value) -> Option<String> {
    entry.get("tag").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(str::to_string)
}

/// The release a system's build comes from: a Linux or Mac build can be in a release of its own
/// (`linux_tag`, `macos_tag`: a project that puts its ports out as separate preview releases; see the
/// site's docs/backend/35-os-port-updates.md). Otherwise the list's "tag", as for Windows.
fn catalog_tag_for(entry: &Value, os: &str) -> Option<String> {
    let own = match os {
        "linux" => "linux_tag",
        "macos" => "macos_tag",
        _ => "",
    };
    (!own.is_empty())
        .then(|| entry.get(own).and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(str::to_string))
        .flatten()
        .or_else(|| catalog_tag(entry))
}

/// Whether an install of `tag` is a version the player picked (`Installed::pinned`: no update is
/// offered until they go back). The same version again (Reinstall, Change Build) stays as it was
/// (`have`: the installed tag, and whether it was picked). The newest release, one the launcher
/// fell back to, or the one the store let out (`store`) is where updates go anyway, so never.
fn picked_by_player(tag: &str, newest: &str, fell_back: bool, store: Option<&str>, have: (&str, bool)) -> bool {
    let (have_tag, have_pinned) = have;
    // The installed tag can lack the release's "v" (imported from another launcher).
    if !have_tag.is_empty() && same_tag(tag, have_tag) {
        return have_pinned;
    }
    if fell_back || tag == newest {
        return false;
    }
    store != Some(tag)
}

/// The same release name, give or take a leading "v" and letter case.
fn same_tag(a: &str, b: &str) -> bool {
    let n = |s: &str| s.trim().trim_start_matches(['v', 'V']).trim_start_matches('.').to_ascii_lowercase();
    !a.trim().is_empty() && n(a) == n(b)
}

/// The release an installed or saved tag names, give or take a "v": a game imported from another
/// launcher can say 1.0.0 for the release v1.0.0.
fn release_on<'a>(rels: &'a [Release], tag: &str) -> Option<&'a Release> {
    rels.iter().find(|r| same_tag(&r.tag_name, tag))
}

/// A tag as its release spells it, when that's spelled differently (1.0.0 for v1.0.0). None when
/// it already matches exactly or no release has it.
fn exact_tag(rels: &[Release], tag: &str) -> Option<String> {
    release_on(rels, tag).map(|r| r.tag_name.clone()).filter(|t| t != tag)
}

/// The same file as `old` in GitHub's fresh list (`fresh`), when its developer replaced it under
/// the same name: same release, same name, a SHA-256 that's there and different from `old`'s.
fn swapped_file(fresh: &[Release], tag: &str, old: &assets::Asset) -> Option<assets::Asset> {
    let sha = |a: &assets::Asset| a.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")).map(str::to_lowercase);
    let new = fresh.iter().find(|r| r.tag_name == tag)?.assets.iter().find(|a| a.name == old.name)?;
    let new_sha = sha(new)?;
    (Some(&new_sha) != sha(old).as_ref()).then(|| new.clone())
}

/// The release to install instead of one that was taken down: the newest with a build for this PC
/// (`fits`), stable unless the one taken down was a pre-release, and never the one installed.
fn replacement<'a>(fresh: &'a [Release], was_pre: bool, have: &str, fits: impl Fn(&Release) -> bool) -> Option<&'a Release> {
    let r = fresh.iter().filter(|r| !r.draft && (!r.prerelease || was_pre)).find(|r| fits(r))?;
    (!same_tag(&r.tag_name, have)).then_some(r)
}

/// The file an install downloads from a release (see `pick_build`).
struct BuildPick {
    os: &'static str,
    /// The file it gets, or the Linux one while the player still has to choose (`ask`).
    asset: assets::Asset,
    /// The question to ask first, when the release has a build for Linux and one for Windows:
    /// "PICK_BUILD|<release>|<the Linux file>|<the Windows file>", as the window reads it.
    ask: Option<String>,
}

/// Which file of `rel` an install or update of `id` downloads: the one for this system, never a
/// list to choose from (one file per system is the developer's job). The one place that decides
/// it, so the store's check shown before a download (`scan_info`) is about the file that comes.
/// `system`: "linux" or "windows", the player's answer on Linux when the release has both.
fn pick_build(st: &App, entry: &Value, rel: &Release, id: &str, system: Option<&str>) -> Res<BuildPick> {
    let first_time = !st.lib.lock().unwrap().installed.contains_key(id);
    if let Some(picked) = linux_or_windows(linux_and_windows(st, entry, rel), &rel.tag_name, system, first_time) {
        return Ok(picked);
    }
    // An answer about a release that hasn't both anymore still means that system: never the other one.
    let os = match system {
        Some("linux") => "linux",
        Some("windows") => "windows",
        _ => os_for(st, entry, id),
    };
    let os_name = match os {
        "windows" => "Windows",
        "macos" => "Mac",
        _ => "Linux",
    };
    if let Some(asset) = file_for(entry, &rel.assets, os, assets::arch_now()) {
        return Ok(BuildPick { os, asset, ask: None });
    }
    if !runs_here(entry, os) {
        return Err(Error::Msg(format!("This recomp has no {os_name} version yet.")));
    }
    Err(Error::Msg(format!("The latest release ({}) has no {os_name} version.", rel.tag_name)))
}

/// What a release with a build for Linux and one for Windows (`both`) comes to: the one the player
/// answered, or the question, asked the first time only. Updates and Reinstall stay on the system
/// they picked (`os_for`): None.
fn linux_or_windows(both: Option<(assets::Asset, assets::Asset)>, tag: &str, system: Option<&str>, first_time: bool) -> Option<BuildPick> {
    let (linux, windows) = both?;
    match system {
        Some("linux") => Some(BuildPick { os: "linux", asset: linux, ask: None }),
        Some("windows") => Some(BuildPick { os: "windows", asset: windows, ask: None }),
        _ if first_time => {
            let ask = Some(format!("PICK_BUILD|{tag}|{}|{}", linux.name, windows.name));
            Some(BuildPick { os: "linux", asset: linux, ask })
        }
        _ => None,
    }
}

/// The one file of a release for `os`, or None when it has none.
/// The list says which systems a recomp is for: one that isn't for this one isn't installed, even
/// when its release has a file that looks like it could be. A build the list doesn't know about yet
/// (the developer just added one): the release itself says so, when its file names the system. The
/// list stays the source of truth for Windows; for Linux and macOS the release's own file names
/// decide, since listings often lag behind a new build.
fn file_for(entry: &Value, files: &[assets::Asset], os: &str, arch: &str) -> Option<assets::Asset> {
    if runs_here(entry, os) {
        let pattern = entry.get("assets").and_then(|a| a.get(os)).and_then(Value::as_str);
        return assets::pick(files, os, arch, pattern).cloned();
    }
    if os == "windows" {
        return None;
    }
    // Told apart from the whole release: alone, a server's file would look like the game.
    let games: Vec<assets::Asset> = assets::guessable(files).into_iter().cloned().collect();
    assets::pick(&named_for(&games, os), os, arch, None).cloned()
}

#[cfg_attr(target_os = "android", allow(unreachable_code, unused_variables))]
async fn do_install(app: &AppHandle, st: &App, id: &str, dir: Option<PathBuf>, tag: Option<String>, system: Option<String>, cancel: Arc<AtomicBool>) -> Res<()> {
    // Android installs the game's app through Android itself.
    #[cfg(target_os = "android")]
    return android::install(app, st, id, tag, cancel).await;
    let picked_tag = tag.is_some();
    let report = |p: Progress| tell_install(app, p);
    report(Progress::new(id, "prepare", 0, 0));
    trail::note(format!("Install {id}: getting ready{}", tag.as_deref().map(|t| format!(" ({t})")).unwrap_or_default()));
    let cat = getting_ready(catalog::catalog(&st.http, &st.dir, false), &cancel).await?.data;
    let entry = catalog::app(&cat, id).ok_or_else(|| Error::Msg("This recomp isn't listed anymore.".into()))?.clone();
    let repo = str_of(&entry, "repo").to_string();
    // Its project is down and the list says so: the release from the RecompLauncher backup (each
    // file checked against its SHA-256). When the backup can't help, its own releases as usual.
    let backup_ok = catalog::backup_on(&entry);
    let mut from_backup = false;
    let from_bk = if backup_ok && tag.is_none() {
        match getting_ready(catalog::backup_release(&st.http, id, os_for(st, &entry, id)), &cancel).await {
            Ok(r) => Some(r),
            Err(Error::Cancelled) => return Err(Error::Cancelled),
            Err(e) => {
                trail::note(format!("Install {id}: the backup couldn't help ({e}), so its own releases"));
                None
            }
        }
    } else {
        None
    };
    let rels: Vec<Release> = match from_bk {
        Some(r) => {
            trail::note(format!("Install {id}: {} from the RecompLauncher backup", r.tag_name));
            from_backup = true;
            vec![r]
        }
        None => {
            trail::note(format!("Install {id}: list read, asking {repo} for its releases"));
            serde_json::from_value(getting_ready(catalog::releases_within(&st.http, &st.dir, &repo, 600), &cancel).await?.data)?
        }
    };
    trail::note(format!("Install {id}: {} releases", rels.len()));
    let have = st.lib.lock().unwrap().installed.get(id).map(|g| g.tag.clone()).unwrap_or_default();
    let newest = catalog::latest_for(&rels, &have).ok_or_else(|| Error::Msg("This recomp hasn't put out a release yet.".into()))?;
    // A version the player picked (an older one, to go back to), or the newest. A newest release
    // with nothing for this system in it (only an updater's files, say): the newest one that has.
    let os0 = os_for(st, &entry, id);
    let pattern0 = entry.get("assets").and_then(|a| a.get(os0)).and_then(Value::as_str);
    // The list is the source of truth for Windows. A Linux or Mac build the list doesn't name yet
    // (the developer just added one): the release's own file names decide.
    let named_build = |r: &Release| {
        os0 != "windows"
            && !runs_here(&entry, os0)
            && assets::pick(&named_for(&r.assets, os0), os0, assets::arch_now(), None).is_some()
    };
    let has_build = |r: &Release| assets::pick(&r.assets, os0, assets::arch_now(), pattern0).is_some() || named_build(r);
    let mut fell_back = false;
    // The release the store checked and let out (the list's "tag"): that one, unless the player
    // picked a version. When it's gone from GitHub or has nothing for this system, the usual rules.
    let listed = catalog_tag_for(&entry, os0).filter(|_| !from_backup).and_then(|t| rels.iter().find(|r| !r.draft && same_tag(&r.tag_name, &t))).filter(|r| has_build(r));
    if let (None, Some(r)) = (&tag, listed) {
        if r.tag_name != newest.tag_name {
            trail::note(format!("Install {id}: {} is the version the store let out", r.tag_name));
        }
    }
    let rel = match &tag {
        // Change Build sends the installed tag, which can lack the release's "v".
        Some(t) => release_on(&rels, t).ok_or_else(|| Error::Msg(format!("{t} isn't one of its releases.")))?,
        None if listed.is_some() => {
            fell_back = true;
            listed.unwrap()
        }
        None if !has_build(newest) => match catalog::with_build(&rels, newest, &has_build) {
            Some(r) => {
                trail::note(format!("Install {id}: {} has no build for this PC, so {} instead", newest.tag_name, r.tag_name));
                fell_back = true;
                r
            }
            None => newest,
        },
        None => newest,
    };
    let have_pinned = st.lib.lock().unwrap().installed.get(id).is_some_and(|g| g.pinned);
    let store = listed.map(|r| r.tag_name.as_str());
    let pinned = picked_by_player(&rel.tag_name, &newest.tag_name, fell_back, store, (have.as_str(), have_pinned));
    let arch = assets::arch_now();
    let BuildPick { os, asset: picked_asset, ask } = pick_build(st, &entry, rel, id, system.as_deref())?;
    if let Some(question) = ask {
        return Err(Error::Msg(question));
    }
    let mut asset = picked_asset;

    let (lib_dir, keep, backup_first, prev) = {
        let l = st.lib.lock().unwrap();
        let lib_dir = dir.clone().unwrap_or_else(|| l.settings.library_dir.clone());
        (lib_dir, l.settings.keep_downloads, l.settings.backup_before_update, l.installed.get(id).cloned())
    };
    if prev.as_ref().map(|p| p.local).unwrap_or(false) {
        return Err(Error::Msg("That's your local build. Take it out of the Library first to install the release.".into()));
    }
    let target = prev.as_ref().map(|p| p.path.clone()).unwrap_or_else(|| lib_dir.join(folder_name(id)));
    let home = target.parent().map(Path::to_path_buf).unwrap_or(lib_dir.clone());
    std::fs::create_dir_all(&home).map_err(|e| {
        // The drive it's on isn't there (unplugged, or a letter that changed): said plainly.
        let drive = home.ancestors().last().filter(|r| !r.as_os_str().is_empty() && !r.exists());
        match drive {
            Some(r) => Error::Msg(format!("The drive your library is on ({}) isn't connected. Connect it, or pick another library folder in Settings → Games and folders.", r.display())),
            None => Error::Msg(format!("Couldn't use the library folder {}: {e}", home.display())),
        }
    })?;
    if let Some(free) = manage::free_space(&home) {
        if free < asset.size.saturating_mul(3) {
            return Err(Error::Msg(format!("There isn't enough space on that drive ({} free).", human(free))));
        }
    }
    // A Linux game on a drive that can't keep its run permission and links would never start:
    // said before anything downloads. (A Windows build through Proton doesn't need them.)
    #[cfg(target_os = "linux")]
    if os == "linux" {
        plain::check_drive(&home)?;
    }

    // A SourceForge file is only ever installed once the site has checked it: its SHA-256 comes
    // with the release, and the download must match it.
    let sf = catalog::is_sourceforge(&repo);
    let checked = asset.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")).map(|h| h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).unwrap_or(false);
    if sf && !checked {
        trail::note(format!("Install {id}: {} has no checked SHA-256 yet, so it wasn't downloaded", asset.name));
        return Err(Error::Msg("This file hasn't been checked yet. Try again later.".into()));
    }
    // A GitLab project's files come only from that project on gitlab.com; a SourceForge one's
    // only from its project on sourceforge.net.
    if !from_backup && !catalog::own_download(&repo, &asset.browser_download_url, rel.project_id) {
        trail::note(format!("Install {id}: {} isn't one of its own project's files, so it wasn't downloaded", asset.name));
        return Err(Error::Msg("That file isn't in this recomp's own releases, so it wasn't downloaded.".into()));
    }
    // One download at a time; this one waits its turn.
    let permit = match st.download_slot.clone().try_acquire_owned() {
        Ok(p) => p,
        Err(_) => {
            report(Progress::new(id, "queued", 0, 0));
            // Waiting its turn: cancelling (or pausing) answers at once, not when its turn comes.
            let slot = st.download_slot.clone();
            let wait = slot.acquire_owned();
            tokio::pin!(wait);
            loop {
                tokio::select! {
                    p = &mut wait => break p.map_err(|e| Error::Msg(e.to_string()))?,
                    _ = tokio::time::sleep(std::time::Duration::from_millis(300)) => {
                        if cancel.load(Ordering::Relaxed) {
                            return Err(Error::Cancelled);
                        }
                    }
                }
            }
        }
    };
    let started = std::time::Instant::now();
    if cancel.load(Ordering::Relaxed) {
        return Err(Error::Cancelled);
    }
    // The release it ends up from: the one picked, or a newer one when that was taken down.
    let mut tag_got = rel.tag_name.clone();
    let first = install::download(&st.http, &asset, &home.join(".downloads"), id, cancel.clone(), &report).await;
    // The file didn't match the checksum in the release list: its developer may have swapped it
    // for a new one under the same name after the list was read (the site keeps its copy for a
    // while). GitHub's own list is asked once, and only a file there with a different checksum is
    // downloaded again. It is checked against that new checksum, so a bad download still stops.
    let first = match first {
        Err(Error::Msg(m)) if !sf && !from_backup && m.contains("checksum doesn't match") => {
            trail::note(format!("Install {id}: {} didn't match the release list's checksum, asking GitHub for {} again", asset.name, rel.tag_name));
            let fresh: Vec<Release> = catalog::from_github(&st.http, &st.dir, &repo).await.ok().and_then(|f| serde_json::from_value(f.data).ok()).unwrap_or_default();
            match swapped_file(&fresh, &rel.tag_name, &asset) {
                Some(a) => {
                    trail::note(format!("Install {id}: {} was replaced on GitHub, downloading the new one", a.name));
                    asset = a;
                    install::download(&st.http, &asset, &home.join(".downloads"), id, cancel.clone(), &report).await
                }
                None => Err(Error::Msg(m)),
            }
        }
        other => other,
    };
    let mut got = match first {
        // The file isn't there anymore (the release was changed after its list was read): the
        // release asked for straight from GitHub, and its file for this PC tried once more.
        Err(Error::Msg(m)) if sf && m.contains("checksum doesn't match") => {
            trail::note(format!("Install {id}: {} didn't match its checked SHA-256", asset.name));
            return Err(Error::Msg("The download didn't match the checked file, so it wasn't installed. Try again.".into()));
        }
        Err(Error::Msg(m)) if !sf && (m.contains("anymore (error 404)") || m.contains("anymore (error 410)")) => {
            trail::note(format!("Install {id}: {} is gone, asking GitHub for {} again", asset.name, rel.tag_name));
            // A developer swapping a release's files: give it a moment to finish.
            tokio::time::sleep(std::time::Duration::from_secs(4)).await;
            // GitHub's own list, or the site's freshest copy when GitHub won't answer (its hourly
            // limit for this PC, say).
            let fresh_from = match catalog::from_github(&st.http, &st.dir, &repo).await {
                Ok(f) => Some(f),
                Err(_) => catalog::releases(&st.http, &st.dir, &repo, true).await.ok().filter(|f| !f.offline),
            };
            let fresh: Vec<Release> = fresh_from.and_then(|f| serde_json::from_value(f.data).ok()).unwrap_or_default();
            // The release itself gone (taken down and put up again under a new name): the newest
            // one with a build for this PC.
            // Not for a version the player picked, and never the one they already have.
            let same = fresh.iter().find(|r| r.tag_name == rel.tag_name);
            let have_tag = st.lib.lock().unwrap().installed.get(id).map(|g| g.tag.clone()).unwrap_or_default();
            let newest_now = if same.is_none() && !pinned && !fresh.is_empty() {
                replacement(&fresh, rel.prerelease, &have_tag, |r| file_for(&entry, &r.assets, os, arch).is_some())
            } else {
                None
            };
            if let Some(r) = newest_now {
                trail::note(format!("Install {id}: {} isn't there anymore, so {} instead", rel.tag_name, r.tag_name));
            }
            let again = same
                .or(newest_now)
                .inspect(|r| tag_got = r.tag_name.clone())
                .and_then(|r| file_for(&entry, &r.assets, os, arch));
            match again {
                Some(a) => {
                    asset = a;
                    install::download(&st.http, &asset, &home.join(".downloads"), id, cancel.clone(), &report).await.map_err(|e| match e {
                        Error::Msg(m) if m.contains("anymore (error 404)") || m.contains("anymore (error 410)") => Error::Msg(format!("{m} Its developer took that file down or renamed it. Try again in a few minutes, or pick another version on the game's page.")),
                        e => e,
                    })?
                }
                None => {
                    trail::note(format!("Install {id}: {m}"));
                    return Err(Error::Msg(format!("{m} Its developer took that file down or renamed it. Try again in a few minutes, or pick another version on the game's page.")));
                }
            }
        }
        Ok(g) => g,
        Err(Error::Cancelled) => return Err(Error::Cancelled),
        // Its own download failed, and the list says the RecompLauncher backup has it: from there.
        Err(e) if backup_ok && !from_backup && !install::paused(id) => {
            trail::note(format!("Install {id}: {} didn't download ({e}), trying the RecompLauncher backup", asset.name));
            let bk = catalog::backup_release(&st.http, id, os).await.map_err(|_| e)?;
            // The backup can hold the file under another name than the list's.
            let a = file_for(&entry, &bk.assets, os, arch).or_else(|| assets::pick(&bk.assets, os, arch, None).cloned())
                .ok_or_else(|| Error::Msg("The RecompLauncher backup has no file for this PC.".into()))?;
            asset = a;
            tag_got = bk.tag_name.clone();
            from_backup = true;
            install::download(&st.http, &asset, &home.join(".downloads"), id, cancel.clone(), &report).await?
        }
        Err(e) => return Err(e),
    };
    if from_backup {
        trail::note(format!("Install {id}: {} came from the RecompLauncher backup", asset.name));
    }
    drop(permit);
    // A pause that came just as the download finished: there's nothing left to pause, so the
    // install carries on.
    if install::paused(id) {
        install::unpause(id);
        cancel.store(false, Ordering::Relaxed);
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(Error::Cancelled);
    }

    // An update: keep a copy of its saves in its folder first (only the known save folders).
    if let (Some(p), true) = (&prev, backup_first) {
        report(Progress::new(id, "backup", 0, 0));
        let (g, spots, bdir) = (p.clone(), all_save_spots(st, p), backups_dir(&st.dir, p));
        let _ = tokio::task::spawn_blocking(move || manage::backup(&g.path, &saves::files_inside(&spots, &g), &bdir, 5)).await;
    }

    // The settings the player picked on the game's page, put back after the update's files.
    let kept = prev.as_ref().and_then(|p| profile::find_for(p, &entry).map(|prof| prof.kept(&p.path))).unwrap_or_default();

    // Unpacked beside the game's folder first: a full drive or a bad download stops here, with the
    // game untouched.
    report(Progress::step(id, "unpack"));
    let staging = home.join(".staging").join(folder_name(id));
    let staged = match stage_release(&got.file, &staging, &asset.name).await {
        // On Linux a game plays only from a plain folder, and its AppImage didn't unpack: the
        // release's tarball, when it has one. Never the AppImage as it is.
        Err(Error::Msg(m)) if m.starts_with(install::APPIMAGE_UNPACK) => {
            trail::note(format!("Install {id}: {}", m.trim_start_matches(install::APPIMAGE_UNPACK)));
            let tarball = plain_build(rel, &repo, arch, sf).ok_or_else(|| Error::Msg(NO_PLAIN_BUILD.into()))?;
            trail::note(format!("Install {id}: its AppImage didn't unpack, so {} instead", tarball.name));
            let _ = std::fs::remove_file(&got.file);
            asset = tarball;
            got = install::download(&st.http, &asset, &home.join(".downloads"), id, cancel.clone(), &report).await?;
            report(Progress::step(id, "unpack"));
            stage_release(&got.file, &staging, &asset.name).await?
        }
        other => other?,
    };
    let (staged, old_app_files) = staged.for_game(&target, assets::os_now())?;
    let files = staged.files.clone();

    // What of the old release goes with it: the files the new one no longer has, and a single-file
    // build of another one picked (one region for another), so the new one is the one that starts.
    let mut dropped = vec![];
    if let Some(p) = prev.as_ref() {
        dropped = install::dropped(&target, &p.files, &files, p.updated_at, program_to_keep(p, os).as_deref());
        let low = p.asset.to_lowercase();
        let single_file = low.ends_with(".appimage") || low.ends_with(".exe");
        let other_build = PathBuf::from(&p.asset);
        if single_file && p.asset != asset.name && !files.contains(&other_build) {
            dropped.push(other_build);
        }
    }
    // Counted before the program to keep is worked out: the old app's program may be one of them.
    dropped.extend(old_app_files);

    // Keep the program the player picked, unless the update replaced it with a differently named one
    // (an AppImage carries its version in its name). Worked out before the files move, while the old
    // one is still there to follow.
    let names = [str_of(&entry, "name"), repo.rsplit(['/', ':']).next().unwrap_or(""), str_of(&entry, "game")];
    let kept_program = prev.as_ref().and_then(|p| program_to_keep(p, os));
    let picked = kept_program.is_some() && prev.as_ref().is_some_and(|p| p.exe_rules == u8::MAX);
    let exe = install::kept_exe(kept_program, &target, os, &dropped, picked, &names);
    let (exe, replaced) = install::updated_exe(id, &target, exe, &files, picked);
    dropped.extend(replaced);

    // All of the new release in, or none of it (see swap). An update the launcher was closed in the
    // middle of is settled first.
    let gone = dropped.len();
    report(Progress::step(id, if prev.is_some() { "swap" } else { "place" }));
    let (t2, files2, sha, record) = (target.clone(), files.clone(), got.sha256.clone(), prev.clone());
    let update = tokio::task::spawn_blocking(move || {
        if let Some(what) = swap::recover(&t2, record.as_ref()) {
            trail::note(format!("Install: {what} ({})", t2.display()));
        }
        let old_release = record.as_ref().map(|r| r.files.as_slice()).unwrap_or_default();
        let placed = swap::put_in_place(&t2, &staged.root, &files2, &sha, &dropped, old_release);
        let _ = std::fs::remove_dir_all(&staging);
        placed
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))??;
    if let Some(p) = prev.as_ref().filter(|_| gone > 0) {
        trail::note(format!("Install {id}: {gone} files of {} that {tag_got} no longer has, taken away", p.tag));
    }
    if !kept.is_empty() {
        report(Progress::step(id, "settings"));
        if let Some(prof) = profile::find(&target, &tag_got, &entry, os) {
            prof.restore(&target, &kept);
        }
    }

    let exe = exe.or_else(|| install::find_game_exe(&target, os, &names));

    // What was set up, and on which release, stays through an update: a new release is told apart
    // from the one it was set up on, and builds again on the next Play.
    let new_profile = profile::find(&target, &tag_got, &entry, os);
    let set_up = prev.as_ref().map(|p| setup_state::set_up_after_update(p, new_profile.as_ref())).unwrap_or_default();
    let file_sha = got.sha256.clone();
    let mut rec = Installed {
        id: id.into(),
        name: str_of(&entry, "name").into(),
        game: prev.as_ref().map(|p| p.game.clone()).unwrap_or_default(),
        files_in_place: prev.as_ref().map(|p| p.files_in_place).unwrap_or(false),
        repo,
        tag: tag_got.clone(),
        version: str_of(&entry, "version").into(),
        path: target,
        exe,
        asset: asset.name.clone(),
        size: asset.size,
        sha256: got.sha256,
        verified: got.verified,
        installed_at: prev.as_ref().map(|p| p.installed_at).unwrap_or_else(now),
        updated_at: now(),
        played_secs: prev.as_ref().map(|p| p.played_secs).unwrap_or(0),
        last_played: prev.as_ref().map(|p| p.last_played).unwrap_or(0),
        files,
        pinned,
        sessions: prev.as_ref().map(|p| p.sessions.clone()).unwrap_or_default(),
        // Each of its games' own time and setup (a recomp that carries several) stays through updates.
        games: prev.as_ref().map(|p| p.games.clone()).unwrap_or_default(),
        editions: prev.as_ref().map(|p| p.editions.clone()).unwrap_or_default(),
        runtime_off: prev.as_ref().map(|p| p.runtime_off.clone()).unwrap_or_default(),
        prepare_opts: prev.as_ref().map(|p| p.prepare_opts.clone()).unwrap_or_default(),
        from_backup,
        set_up,
        // A build cut short before the update still has to be built again after it.
        build_cut: prev.as_ref().is_some_and(|p| p.build_cut),
        upgrade: prev.as_ref().and_then(|p| p.upgrade.clone()),
        setup_inputs: prev.as_ref().map(|p| p.setup_inputs.clone()).unwrap_or_default(),
        unpacked_from: prev.as_ref().map(|p| p.unpacked_from.clone()).unwrap_or_default(),
        freed_inputs: prev.as_ref().map(|p| p.freed_inputs.clone()).unwrap_or_default(),
        input_staged: prev.as_ref().map(|p| p.input_staged.clone()).unwrap_or_default(),
        input_stamps: prev.as_ref().map(|p| p.input_stamps.clone()).unwrap_or_default(),
        proton: os == "windows" && assets::os_now() == "linux",
        picks: prev.as_ref().map(|p| p.picks.clone()).unwrap_or_default(),
        screen_fit: prev.as_ref().map(|p| p.screen_fit.clone()).unwrap_or_default(),
        screen_size: prev.as_ref().map(|p| p.screen_size.clone()).unwrap_or_default(),
        slider_vals: prev.as_ref().map(|p| p.slider_vals.clone()).unwrap_or_default(),
        args: prev.as_ref().map(|p| p.args.clone()).unwrap_or_default(),
        auto_update: prev.as_ref().map(|p| p.auto_update).unwrap_or(false),
        rebuild_after_update: prev.as_ref().map(|p| p.rebuild_after_update).unwrap_or(false),
        // Read again as the record goes in (below): the switch can change during the download.
        mods_auto: false,
        local: false,
        look: prev.as_ref().map(|p| p.look.clone()).unwrap_or_default(),
        look_amount: prev.as_ref().map(|p| p.look_amount).unwrap_or(50),
        cloud: prev.as_ref().and_then(|p| p.cloud),
        save_place: prev.as_ref().and_then(|p| p.save_place.clone()),
        save_override: prev.as_ref().and_then(|p| p.save_override.clone()),
        more_save_places: prev.as_ref().map(|p| p.more_save_places.clone()).unwrap_or_default(),
        cover_file: prev.as_ref().and_then(|p| p.cover_file.clone()),
        hero_file: prev.as_ref().and_then(|p| p.hero_file.clone()),
        logo_file: prev.as_ref().and_then(|p| p.logo_file.clone()),
        icon_file: prev.as_ref().and_then(|p| p.icon_file.clone()),
        art_edit: prev.as_ref().map(|p| p.art_edit.clone()).unwrap_or_default(),
        setup_checked: true,
        exe_rules: if picked { u8::MAX } else { install::EXE_RULES },
        mode: prev.as_ref().map(|p| p.mode).unwrap_or_default(),
        // An update remembers the version it came from; installing the same version again keeps
        // what was remembered before.
        // The version it came from, for "go back" after a bad update. A version the player picked
        // (going back, or an older one on purpose) isn't an update, so there's nothing to go back to.
        prev_tag: if picked_tag { String::new() } else { prev.as_ref().map(|p| if !p.tag.is_empty() && p.tag != tag_got { p.tag.clone() } else { p.prev_tag.clone() }).unwrap_or_default() },
        // A new release: the copies kept for the old one don't apply (kept again from the catalog).
        release_file: None,
        release_file_for: String::new(),
        ours_file: None,
        unpacked: prev.as_ref().map(|p| p.unpacked).unwrap_or(false),
        from_appimage: prev.as_ref().map(|p| p.from_appimage.clone()).unwrap_or_default(),
        input_checks: prev.as_ref().map(|p| p.input_checks.clone()).unwrap_or_default(),
    };
    if prev.as_ref().is_some_and(|p| build_os(p) != os) {
        setup_state::set_up_for_other_system(&mut rec);
    }
    {
        let mut l = st.lib.lock().unwrap();
        // Skip Easy Setup ticked before it was installed, or on for every game in Settings: from
        // now on it's the game's own mode. A game installed under the Settings switch then stays
        // the player's when the switch goes off, instead of asking for their copy.
        if prev.is_none() && fresh_install_skips(&mut l.settings.ui, id) {
            rec.mode = library::SetupMode::Own;
        }
        rec.mods_auto = l.installed.get(id).is_some_and(|g| g.mods_auto);
        l.put(id, rec);
        l.settings.asked_location = true;
    }
    // The update counts once the saved library has its files. Until then both releases' files stay,
    // and the next start keeps the ones the saved library has.
    match st.try_save() {
        Ok(()) => {
            if prev.is_some() {
                report(Progress::step(id, "tidy"));
            }
            let _ = tokio::task::spawn_blocking(move || update.finish()).await;
        }
        Err(e) => {
            trail::note(format!("Install {id}: the library couldn't be saved ({e}), so its old files wait for the next start"));
            update.leave_for_next_start();
        }
    }
    if !keep {
        let _ = std::fs::remove_file(&got.file);
    }
    note_download(
        &st.dir,
        json!({"id": id, "name": str_of(&entry, "name"), "tag": tag_got, "from": prev.as_ref().map(|p| p.tag.clone()).unwrap_or_default(), "repo": str_of(&entry, "repo"), "file": asset.name, "sha256": file_sha, "size": asset.size, "secs": started.elapsed().as_secs(), "when": now(), "update": prev.is_some(), "verified": got.verified}),
    );
    let mut p = Progress::new(id, "done", 1, 1);
    let gh = !catalog::site_only(str_of(&entry, "repo"));
    p.msg = Some(match (got.verified, gh) {
        (true, true) => "Checked against GitHub's checksum".into(),
        (true, false) => "Checked against its release's checksum".into(),
        (false, true) => "GitHub has no checksum for this file".into(),
        (false, false) => "Its release had no checksum for this file".into(),
    });
    // Off the list of jobs before the window hears it's done: the window asks for the state right
    // away, and a job still listed then would show as "Getting ready" for good.
    st.jobs.lock().unwrap().remove(id);
    report(p);
    Ok(())
}

/// Whether the list says this recomp runs on this system. An entry that names no systems at all is
/// left to its releases.
/// Whose build a game uses here: this system's, or on Linux with Proton on, the Windows one for a
/// recomp that has no Linux version (and for one already installed that way).
fn os_for(st: &App, entry: &Value, id: &str) -> &'static str {
    let here = assets::os_now();
    if here != "linux" {
        return here;
    }
    let l = st.lib.lock().unwrap();
    // Installed: the system of the build the player has. A Linux build stays Linux for updates and
    // the versions list, whatever the list says the recomp is for (it may not know about the
    // Linux build yet).
    if let Some(g) = l.installed.get(id) {
        if g.proton {
            return "windows";
        }
        if looks_linux(&g.asset) {
            return "linux";
        }
    }
    first_build_os(here, l.settings.proton, entry)
}

/// The system of the build a first install gets here (see `os_for`).
fn first_build_os(here: &'static str, proton: bool, entry: &Value) -> &'static str {
    if here == "linux" && proton && !runs_here(entry, "linux") && runs_here(entry, "windows") {
        "windows"
    } else {
        here
    }
}

/// The system of the build a recomp's setup is for: the installed one's, or the one Install gets.
fn setup_os(g: Option<&Installed>, proton: bool, entry: &Value) -> &'static str {
    match g {
        Some(g) => build_os(g),
        None => first_build_os(assets::os_now(), proton, entry),
    }
}

/// Whether the installed build is the Windows one (on Windows, or through Proton). A native build
/// prefers a native program with the Windows one's name, even when an old `.exe` is still there.
fn is_windows_build(g: &Installed) -> bool {
    crate::boot::windows_build(g.proton)
}

/// A release file that says it's for Linux (its name, or an AppImage).
fn looks_linux(asset: &str) -> bool {
    let n = asset.to_lowercase();
    !n.is_empty() && (n.contains("linux") || n.ends_with(".appimage") || n.ends_with(".flatpak"))
}

/// A folder in `dir` (or `dir` itself), up to `depth` levels down, that has every one of `want`
/// (lowercase names) right in it.
fn folder_with(dir: &Path, want: &[String], depth: usize) -> Option<PathBuf> {
    if want.is_empty() || !dir.is_dir() {
        return None;
    }
    let mut level = vec![dir.to_path_buf()];
    for _ in 0..=depth {
        let mut next = vec![];
        for d in &level {
            let names: Vec<String> = std::fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().to_lowercase()).collect();
            if want.iter().all(|w| names.contains(w)) {
                return Some(d.clone());
            }
            next.extend(std::fs::read_dir(d).into_iter().flatten().flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.path()).take(40));
        }
        level = next;
    }
    None
}

/// On Linux with Proton: the release's Linux build and its Windows one, when it has both. Each is
/// the file an install for that system takes.
fn linux_and_windows(st: &App, entry: &Value, rel: &Release) -> Option<(assets::Asset, assets::Asset)> {
    if assets::os_now() != "linux" || !st.lib.lock().unwrap().settings.proton || proton::runner().is_none() {
        return None;
    }
    both_builds(entry, &rel.assets, assets::arch_now())
}

/// The Linux file and the Windows file of a release, or None when it hasn't both. One file that
/// names no system (Game.zip) can be the pick for each: that's one build, not two.
/// A Windows installer (Game-Setup.exe, an .msi) is no build to choose either: it's never run here,
/// so the player would get nothing to play.
fn both_builds(entry: &Value, files: &[assets::Asset], arch: &str) -> Option<(assets::Asset, assets::Asset)> {
    let linux = file_for(entry, files, "linux", arch)?;
    let windows = file_for(entry, files, "windows", arch)?;
    if install::is_installer_file(Path::new(&windows.name)) {
        return None;
    }
    (linux.name != windows.name).then_some((linux, windows))
}

/// The files of a release whose names (or kinds) say they are for `os`.
fn named_for(assets: &[assets::Asset], os: &str) -> Vec<assets::Asset> {
    assets.iter().filter(|a| assets::says_os(&a.name, os)).cloned().collect()
}

fn runs_here(entry: &Value, os: &str) -> bool {
    let systems: Vec<&str> = entry.get("systems").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let has_assets = entry.get("assets").and_then(Value::as_object).map(|o| !o.is_empty()).unwrap_or(false);
    if systems.is_empty() && !has_assets {
        return true;
    }
    systems.contains(&os) || entry.get("assets").and_then(|a| a.get(os)).is_some()
}

/// How each recomp plays, by the players' word (counts only), for the lists and the versions menu.
#[tauri::command]
async fn report_counts(st: State<'_, App>, force: Option<bool>) -> Res<Value> {
    Ok(catalog::report_counts(&st.http, &st.dir, force.unwrap_or(false)).await?.data.get("counts").cloned().unwrap_or(Value::Null))
}

/// The one player score each recomp shows, picked and worked out by the site (catalog::shown_scores).
#[tauri::command]
async fn shown_scores(st: State<'_, App>, force: Option<bool>) -> Res<Value> {
    Ok(catalog::shown_scores(&catalog::play_scores(&st.http, &st.dir, force.unwrap_or(false)).await?.data))
}

/// Steam Deck players' scores for each recomp (id -> {score, n}), for "Great on Deck".
#[tauri::command]
async fn deck_scores(st: State<'_, App>, force: Option<bool>) -> Res<Value> {
    Ok(catalog::deck_scores(&catalog::play_scores(&st.http, &st.dir, force.unwrap_or(false)).await?.data))
}

/// The RecompStore team's notes for the top of Discover (none when the site can't be reached).
#[tauri::command]
async fn team_notes(st: State<'_, App>) -> Res<Vec<Value>> {
    Ok(catalog::team_notes(&st.http).await)
}

/// This week's chart of the most played recomps (Discover's Trending row).
#[tauri::command]
async fn trending(st: State<'_, App>) -> Res<Value> {
    Ok(catalog::trending(&st.http, &st.dir).await?.data)
}

/// The partner card's data for this launch (none when the site can't be reached).
#[tauri::command]
async fn ig_info(st: State<'_, App>) -> Res<Value> {
    Ok(catalog::ig_info(&st.http).await.unwrap_or(Value::Null))
}

/// The partner card was seen on a game's page.
#[tauri::command]
async fn ig_view(st: State<'_, App>, id: String, variant: String, round: u64) -> Res<()> {
    let ok = |s: &str| !s.is_empty() && s.len() <= 80 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.');
    if ok(&id) && ok(&variant) {
        let http = st.http.clone();
        tauri::async_runtime::spawn(async move { catalog::ig_view(&http, &id, &variant, round).await });
    }
    Ok(())
}

/// How the store checked one exact file of a release: `{check, link}` (see scans.rs), for the label
/// beside it everywhere. `file` and `sha256`: the file the player has, as its record says. With
/// `next`, the file an install of that release would get (or `file`, the Linux or the Windows build
/// to choose from), looked up in the release itself. An error when it can't be told (offline with nothing
/// kept): the window shows no label then.
#[tauri::command]
async fn scan_info(st: State<'_, App>, id: String, tag: String, file: Option<String>, sha256: Option<String>, next: Option<bool>, force: Option<bool>) -> Res<Value> {
    let said = |v: scans::Verdict, link: String| json!({ "check": v.word(), "link": link });
    // Off the async side: the first look after a new list reads the whole file.
    let (dir, wanted) = (st.dir.clone(), id.clone());
    let entry = tokio::task::spawn_blocking(move || cached_entry(&dir, &wanted)).await.unwrap_or_default();
    // Added by the player from a link: the store doesn't know it, so there's nothing to ask.
    if entry.get("custom").and_then(Value::as_bool).unwrap_or(false) {
        return Ok(said(scans::Verdict::None, String::new()));
    }
    let scan = catalog::scan(&st.http, &st.dir, &id, &tag, force.unwrap_or(false)).await?.data;
    let (mut name, mut sha) = (file.unwrap_or_default(), sha256.unwrap_or_default());
    if next.unwrap_or(false) {
        let named = Some(name.as_str()).filter(|n| !n.is_empty());
        let coming = next_file(&st, &entry, &id, &tag, named).await;
        // One of the builds to choose from still has its name when its release can't be read.
        if named.is_none() || coming.is_ok() {
            let coming = coming?;
            sha = coming.digest.as_deref().and_then(|d| d.strip_prefix("sha256:")).unwrap_or("").to_string();
            name = coming.name;
        }
    }
    // The list's `files` are its own release's.
    let listed = entry.get("files").filter(|_| catalog_tag(&entry).is_some_and(|t| same_tag(&t, &tag)));
    let (verdict, link) = scans::check(&scan, listed, &name, &sha);
    Ok(said(verdict, link))
}

/// The file an install of the release `tag` would download, or the one named `file` in it. Read
/// from the kept release list when there is one: the label never makes a page wait for it.
async fn next_file(st: &App, entry: &Value, id: &str, tag: &str, file: Option<&str>) -> Res<assets::Asset> {
    let backup = if catalog::backup_on(entry) { catalog::backup_release(&st.http, id, os_for(st, entry, id)).await.ok() } else { None };
    let rels: Vec<Release> = match backup.filter(|r| same_tag(&r.tag_name, tag)) {
        Some(r) => vec![r],
        None => serde_json::from_value(catalog::releases(&st.http, &st.dir, str_of(entry, "repo"), false).await?.data)?,
    };
    file_of_release(st, entry, &rels, id, tag, file).ok_or_else(|| Error::Msg(format!("{tag} isn't one of its releases.")))
}

fn file_of_release(st: &App, entry: &Value, rels: &[Release], id: &str, tag: &str, file: Option<&str>) -> Option<assets::Asset> {
    let rel = release_on(rels, tag)?;
    if let Some(name) = file {
        return rel.assets.iter().find(|a| a.name == name).cloned();
    }
    usual_file(st, entry, rel, id)
}

#[cfg(target_os = "android")]
fn usual_file(_: &App, entry: &Value, rel: &Release, _: &str) -> Option<assets::Asset> {
    let pattern = entry.pointer("/assets/android").and_then(Value::as_str)?;
    catalog::android_asset(&rel.assets, pattern).cloned()
}

#[cfg(not(target_os = "android"))]
fn usual_file(st: &App, entry: &Value, rel: &Release, id: &str) -> Option<assets::Asset> {
    pick_build(st, entry, rel, id, None).ok().map(|p| p.asset)
}

/// One recomp's player reports, for its page: those from PCs like this one first (pc_like).
#[tauri::command]
async fn play_reports(st: State<'_, App>, id: String, force: Option<bool>) -> Res<Value> {
    let f = catalog::reports(&st.http, &st.dir, &id, force.unwrap_or(false)).await?;
    let mut v = f.data;
    let dir = st.dir.clone();
    let pc = tokio::task::spawn_blocking(move || usage::pc_info(&dir)).await.unwrap_or_default();
    pc_like::put_first(&mut v, &usage::specs_line(&pc), usage::sys_now());
    if let Some(o) = v.as_object_mut() {
        o.insert("offline".into(), Value::Bool(f.offline));
    }
    Ok(v)
}

/// How many people want a recomp (saved it, or wait for its Notify Me email), for the buttons on its
/// page. 0 when the website can't say: it can't be reached and nothing is kept yet, it's an older site
/// without the count, or it doesn't list that recomp.
#[tauri::command]
async fn want_count(st: State<'_, App>, id: String) -> Res<u64> {
    let got = catalog::interest(&st.http, &st.dir, &id).await;
    Ok(got.map(|f| catalog::interest_n(&f.data)).unwrap_or(0))
}

/// Finished downloads, newest first, for the Downloads page.
fn note_download(dir: &Path, rec: Value) {
    let p = dir.join("downloads.json");
    let mut list: Vec<Value> = std::fs::read(&p).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    list.insert(0, rec);
    list.truncate(200);
    if let Ok(b) = serde_json::to_vec(&list) {
        let _ = std::fs::write(&p, b);
    }
}

#[tauri::command]
async fn download_history(st: State<'_, App>) -> Res<Vec<Value>> {
    Ok(std::fs::read(st.dir.join("downloads.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default())
}

fn human(b: u64) -> String {
    let gb = b as f64 / 1_073_741_824.0;
    if gb >= 1.0 {
        format!("{gb:.1} GB")
    } else {
        format!("{} MB", b / 1_048_576)
    }
}

/// The last thing each install told the page, and when: the page asks for it again (install_jobs)
/// when it has heard nothing for a while, so a message it missed (Big Picture in Steam's Game Mode,
/// #716) doesn't leave it on "Getting ready" for good.
static INSTALL_SEEN: Mutex<Option<HashMap<String, (Progress, Instant)>>> = Mutex::new(None);

/// How long an install's ending is kept for a page that missed it.
const INSTALL_ENDED_KEPT: std::time::Duration = std::time::Duration::from_secs(120);

/// Tells the page how an install is getting on, and keeps it for install_jobs.
fn tell_install(app: &AppHandle, p: Progress) {
    INSTALL_SEEN.lock().unwrap().get_or_insert_with(HashMap::new).insert(p.id.clone(), (p.clone(), Instant::now()));
    let _ = app.emit("install", p);
}

/// Where each install is: the last word of each running one ("prepare" before it has said any), and
/// how each that ended in the last two minutes ended.
fn install_states(live: &[String], seen: &HashMap<String, (Progress, Instant)>) -> Vec<Progress> {
    let mut out: Vec<Progress> = live.iter().map(|id| seen.get(id).map(|(p, _)| p.clone()).unwrap_or_else(|| Progress::new(id, "prepare", 0, 0))).collect();
    out.extend(seen.iter().filter(|(id, (_, at))| !live.contains(id) && at.elapsed() < INSTALL_ENDED_KEPT).map(|(_, (p, _))| p.clone()).filter(|p| matches!(p.phase, "done" | "error" | "cancelled" | "paused")));
    out
}

#[tauri::command]
fn install_jobs(st: State<'_, App>) -> Vec<Progress> {
    let live: Vec<String> = st.jobs.lock().unwrap().keys().cloned().collect();
    let mut seen = INSTALL_SEEN.lock().unwrap();
    let seen = seen.get_or_insert_with(HashMap::new);
    seen.retain(|id, (_, at)| live.contains(id) || at.elapsed() < INSTALL_ENDED_KEPT);
    install_states(&live, seen)
}

#[tauri::command]
async fn install(app: AppHandle, st: State<'_, App>, id: String, dir: Option<String>, tag: Option<String>, system: Option<String>) -> Res<()> {
    if let Some(why) = files_busy(&st, &id) {
        return Err(Error::Msg(why.into()));
    }
    // A setup going or waiting its turn works on the release it was started with: another release
    // put in under it would be marked set up without being built.
    if setup_busy(&id) {
        return Err(Error::Msg("Finish the setup that's running first.".into()));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = st.jobs.lock().unwrap();
        if jobs.contains_key(&id) {
            return Ok(());
        }
        install::unpause(&id);
        install::resumed(&id);
        jobs.insert(id.clone(), cancel.clone());
        // How the last install of it ended is old news now.
        if let Some(seen) = INSTALL_SEEN.lock().unwrap().as_mut() {
            seen.remove(&id);
        }
    }
    let dir = dir.filter(|d| !d.is_empty()).map(PathBuf::from);
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let st = app2.state::<App>();
        // In a task of its own: one that panics ends as an error the page hears about, not as a job
        // that stays "Getting ready" until the launcher closes (#716).
        let inner = {
            let (app3, id) = (app2.clone(), id.clone());
            tauri::async_runtime::spawn(async move {
                let st = app3.state::<App>();
                do_install(&app3, &st, &id, dir, tag.filter(|t| !t.is_empty()), system.filter(|s| !s.is_empty()), cancel).await
            })
        };
        let r = inner.await.unwrap_or_else(|e| {
            trail::note(format!("Install {id}: stopped unexpectedly ({e})"));
            Err(Error::Msg("The install stopped unexpectedly. Try again, and if it happens again, report it with launcher-trail.log attached.".into()))
        });
        // Windows refusing a file (access denied) says only that: what it usually means, and what
        // to do about it.
        let r = r.map_err(|e| match e {
            Error::Io(io) => {
                let code = io.raw_os_error();
                let win = cfg!(windows);
                // The drive itself failing to read or write (a failing or unplugged drive, a bad
                // memory card), out of room, or a folder that vanished part way.
                let drive = if win { matches!(code, Some(23) | Some(483) | Some(1117) | Some(1392) | Some(1393) | Some(55) | Some(21)) } else { matches!(code, Some(5) | Some(30)) };
                let full = if win { matches!(code, Some(39) | Some(112)) } else { code == Some(28) };
                let gone = win && matches!(code, Some(3) | Some(53) | Some(67));
                if setup_temp::io_too_long(&io) {
                    trail::note(format!("Install {id}: {io}"));
                    Error::Msg(setup_temp::TOO_LONG.into())
                } else if (win && code == Some(5)) || io.kind() == std::io::ErrorKind::PermissionDenied {
                    trail::note(format!("Install {id}: {io}"));
                    Error::Msg(if win {
                        "Windows didn't let the launcher write the game's files (access denied). An antivirus may be checking them, or the library folder is one Windows protects. Try again in a minute, or pick another library folder in Settings → Games and Folders.".into()
                    } else {
                        "The launcher isn't allowed to write to the library folder. Pick one in your home folder in Settings → Games and Folders.".into()
                    })
                } else if drive {
                    trail::note(format!("Install {id}: {io}"));
                    Error::Msg("The drive couldn't read or write the game's files (a drive error, not the download). Check the drive or memory card is plugged in and healthy, or pick a library folder on another drive in Settings → Games and Folders.".into())
                } else if full {
                    trail::note(format!("Install {id}: {io}"));
                    Error::Msg("The drive ran out of space while installing. Free some up, or pick a library folder on another drive in Settings → Games and Folders.".into())
                } else if gone {
                    trail::note(format!("Install {id}: {io}"));
                    Error::Msg("A folder the install was using isn't there anymore (a drive was unplugged or renamed, or a network folder dropped). Check the library folder in Settings → Games and Folders and try again.".into())
                } else {
                    Error::Io(io)
                }
            }
            e => e,
        });
        st.jobs.lock().unwrap().remove(&id);
        // Paused (while downloading, or still waiting its turn): stopped with what came kept.
        let r = match r {
            Err(_) if install::paused(&id) => Err(Error::Msg("PAUSED".into())),
            r => r,
        };
        install::unpause(&id);
        match r {
            Ok(()) => trail::note(format!("Install {id}: done")),
            Err(Error::Msg(m)) if m == "PAUSED" => {
                trail::note(format!("Install {id}: paused"));
                tell_install(&app2, Progress::new(&id, "paused", 0, 0));
            }
            Err(Error::Cancelled) => {
                trail::note(format!("Install {id}: cancelled"));
                tell_install(&app2, Progress::new(&id, "cancelled", 0, 0));
            }
            Err(e) => {
                trail::note(format!("Install {id}: {e}"));
                let mut p = Progress::new(&id, "error", 0, 0);
                p.msg = Some(e.to_string());
                tell_install(&app2, p);
            }
        }
    });
    Ok(())
}

/// Change Build, on Linux with Proton: the Linux and the Windows file of the release a game is on,
/// or null when that release hasn't both (the window shows no Change Build then).
#[tauri::command]
async fn release_builds(st: State<'_, App>, id: String) -> Res<Value> {
    let Some(tag) = st.lib.lock().unwrap().installed.get(&id).filter(|g| !g.local).map(|g| g.tag.clone()) else { return Ok(Value::Null) };
    // The release list is only read where there can be a choice.
    if assets::os_now() != "linux" || !st.lib.lock().unwrap().settings.proton {
        return Ok(Value::Null);
    }
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let Some(entry) = catalog::app(&cat, &id) else { return Ok(Value::Null) };
    let rels: Vec<Release> = serde_json::from_value(catalog::releases(&st.http, &st.dir, str_of(entry, "repo"), false).await?.data)?;
    let both = release_on(&rels, &tag).and_then(|rel| linux_and_windows(&st, entry, rel));
    Ok(both.map(|(linux, windows)| json!({ "linux": linux.name, "windows": windows.name })).unwrap_or(Value::Null))
}

#[tauri::command(async)]
fn cancel(st: State<'_, App>, id: String) {
    if let Some(c) = st.jobs.lock().unwrap().get(&id) {
        // Cancelled, even if Pause was pressed a moment before: the part file goes too.
        install::unpause(&id);
        c.store(true, Ordering::Relaxed);
    } else {
        // Paused, so nothing's running: what it had downloaded goes.
        install::discard(&id);
    }
}

/// Stops a download where it got to, keeping what came, so Resume carries on from there.
#[tauri::command(async)]
fn pause(st: State<'_, App>, id: String) {
    if let Some(c) = st.jobs.lock().unwrap().get(&id) {
        install::pause(&id);
        c.store(true, Ordering::Relaxed);
    }
}

/// The player's download speed limit (MB a second, 0 for none) and whether downloads slow down
/// while a game is running.
#[tauri::command(async)]
fn download_limits(mb: f64, slow_playing: bool) {
    install::set_limits((mb.max(0.0) * 1048576.0) as u64, slow_playing);
}

/// Holds a game in `App::uninstalling` while `uninstall` runs. Dropped on every way out of it,
/// an error or a panic included, so the game is never left marked as going.
struct Uninstalling<'a>(&'a App, String);

impl Drop for Uninstalling<'_> {
    fn drop(&mut self) {
        self.0.uninstalling.lock().unwrap().remove(&self.1);
    }
}

/// Marks a game as being uninstalled, or None when it already is (a second Uninstall while the
/// first one still deletes its folder).
fn start_uninstalling<'a>(st: &'a App, id: &str) -> Option<Uninstalling<'a>> {
    let fresh = st.uninstalling.lock().unwrap().insert(id.to_string());
    fresh.then(|| Uninstalling(st, id.to_string()))
}

/// Whether a game (or the recomp that one game of several belongs to) is being uninstalled.
pub(crate) fn uninstalling(st: &App, id: &str) -> bool {
    let recomp = games::split(id).map(|(r, _)| r);
    let set = st.uninstalling.lock().unwrap();
    set.contains(id) || recomp.is_some_and(|r| set.contains(r))
}

/// Why a game's folder can't be used right now: it's being moved to another drive, or being
/// uninstalled. None when it's free.
pub(crate) fn files_busy(st: &App, id: &str) -> Option<&'static str> {
    if st.moving.lock().unwrap().contains(id) {
        return Some(MOVING);
    }
    if uninstalling(st, id) {
        return Some(UNINSTALLING);
    }
    None
}

/// Android: the Library brought in line with the games installed on the device. True when it changed.
#[tauri::command(async)]
fn android_sync(st: State<'_, App>) -> bool {
    #[cfg(target_os = "android")]
    return android::sync(&st);
    #[cfg(not(target_os = "android"))]
    {
        let _ = st;
        false
    }
}

/// Android: whether All files access is allowed, which cloud saves need for games that keep their
/// saves in shared storage: `{granted}`. Never on a PC, which needs no such thing.
#[tauri::command(async)]
fn android_files_access() -> Res<Value> {
    #[cfg(target_os = "android")]
    return android::files_access();
    #[cfg(not(target_os = "android"))]
    Ok(json!({ "granted": true }))
}

/// Android, Easy Setup: the player's own copies of the list's games found on the phone, offered
/// in Android's file picker (`android::copies`). `look`: look through the phone again. Never on a
/// PC, whose Easy Setup is the game's own.
#[tauri::command]
async fn android_copies(st: State<'_, App>, look: bool) -> Res<Value> {
    #[cfg(target_os = "android")]
    return android::copies(&st, look).await;
    #[cfg(not(target_os = "android"))]
    {
        let _ = (st, look);
        Ok(json!({ "access": false, "looked": false, "files": [] }))
    }
}

/// Android, the Saves tab: what the account keeps in cloud saves, a PC's copies too, which the
/// phone only shows (`cloud::account_saves`). Never on a PC, whose Saves page is its own.
#[tauri::command]
async fn android_cloud_saves(app: AppHandle) -> Res<Value> {
    #[cfg(target_os = "android")]
    return cloud::account_saves(&app).await;
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(json!({ "games": [] }))
    }
}

/// Android, Settings > Copy Logs: the newest part of the launcher's own record of what it did
/// (`trail`), for the player to paste to the developer. A test build writes nothing to Android's
/// log, so this is what shows where something stopped. Never on a PC, whose reports carry it.
#[tauri::command(async)]
fn android_log() -> Res<String> {
    #[cfg(target_os = "android")]
    return Ok(trail::tail(120_000).unwrap_or_default());
    #[cfg(not(target_os = "android"))]
    Ok(String::new())
}

/// Android: opens Android's All files access page for the launcher.
#[tauri::command(async)]
fn android_ask_files_access() -> Res<Value> {
    #[cfg(target_os = "android")]
    return android::ask_files_access();
    #[cfg(not(target_os = "android"))]
    Ok(json!({ "granted": true }))
}

/// Android: the launcher is back in front, maybe after a game. Android doesn't say when another app
/// closes, so this is when the sessions of the games it opened are finished: their saves copied,
/// and sent with cloud saves on. Nothing on a PC, where the launcher sees each game end.
#[tauri::command]
async fn android_back(app: AppHandle) -> Res<()> {
    #[cfg(target_os = "android")]
    {
        let _ = tokio::task::spawn_blocking(android::files_access).await;
        cloud::finish_open_sessions(&app).await;
    }
    #[cfg(not(target_os = "android"))]
    let _ = app;
    Ok(())
}

/// Android: which way the window turns (Big Picture mode sideways, the phone layout either way).
#[tauri::command(async)]
fn android_orientation(landscape: bool) -> Res<()> {
    #[cfg(target_os = "android")]
    return android::orientation(landscape);
    #[cfg(not(target_os = "android"))]
    {
        let _ = landscape;
        Ok(())
    }
}

/// Android: the phone layout draws under the clock bar and beside the camera hole itself, with
/// dark or light icons on the bar; Big Picture mode hides the bars and keeps clear of the hole.
#[tauri::command(async)]
fn android_edges(phone: bool, light: bool) -> Res<()> {
    #[cfg(target_os = "android")]
    return android::edges(phone, light);
    #[cfg(not(target_os = "android"))]
    {
        let _ = (phone, light);
        Ok(())
    }
}

/// Android: how much room the clock bar, the camera hole and the system's bottom strip take at
/// each edge of the window: `{top, right, bottom, left}`. All zero on a PC.
#[tauri::command(async)]
fn android_insets() -> Res<Value> {
    #[cfg(target_os = "android")]
    return android::insets();
    #[cfg(not(target_os = "android"))]
    Ok(json!({ "top": 0, "right": 0, "bottom": 0, "left": 0 }))
}

/// Android: whether this is a phone, a tablet or a handheld with a controller built in, which decides
/// which Big Picture mode it gets. `{sw, pad}`; nothing on a PC.
#[tauri::command(async)]
fn android_device() -> Res<Value> {
    #[cfg(target_os = "android")]
    return android::device();
    #[cfg(not(target_os = "android"))]
    Ok(Value::Null)
}

/// Android: the page for a handheld's second, smaller screen (the AYN Thor's lower one), which
/// ui/second.js builds. `html` is the page itself, sent once; `body` is what it shows now; `off` takes
/// it down. Answers `{screen, shown}`: whether there is such a screen and whether the page is on it.
/// Nothing on a PC.
#[tauri::command]
async fn android_second(html: Option<String>, body: Option<String>, off: Option<bool>) -> Res<Value> {
    #[cfg(target_os = "android")]
    return android::second(html, body, off.unwrap_or(false)).await;
    #[cfg(not(target_os = "android"))]
    {
        let _ = (html, body, off);
        Ok(Value::Null)
    }
}

/// Android: a light tick under the finger ("tick" for scrolling past something, "tap", "ok").
#[tauri::command(async)]
fn android_haptic(kind: String) -> Res<()> {
    #[cfg(target_os = "android")]
    return android::haptic(&kind);
    #[cfg(not(target_os = "android"))]
    {
        let _ = kind;
        Ok(())
    }
}

/// Android: whether the launcher may install games' apps yet (with `ask`, Android's page to allow it
/// opens when not). Always yes on a PC.
#[tauri::command(async)]
fn android_install_allowed(ask: Option<bool>) -> Res<bool> {
    #[cfg(target_os = "android")]
    return android::install_allowed(ask.unwrap_or(false));
    #[cfg(not(target_os = "android"))]
    {
        let _ = ask;
        Ok(true)
    }
}

/// Android: a game's session, timed by the launcher (from opening the game to coming back to the
/// launcher, since it can't see the game close), counted as a PC counts one. Nothing on a PC.
#[tauri::command(async)]
fn android_played(st: State<'_, App>, id: String, secs: u64) -> Res<()> {
    #[cfg(target_os = "android")]
    return android::played(&st, &id, secs);
    #[cfg(not(target_os = "android"))]
    {
        let _ = (st, id, secs);
        Ok(())
    }
}

/// Android, Bring Your Own Recomps: the apps on the phone the player can add to the Library.
#[tauri::command]
async fn android_apps() -> Res<Value> {
    #[cfg(target_os = "android")]
    return android::apps().await;
    #[cfg(not(target_os = "android"))]
    Ok(json!([]))
}

/// Android, Bring Your Own Recomps: one of the phone's apps into the Library. Gives its id.
#[tauri::command]
async fn android_add_app(st: State<'_, App>, pkg: String) -> Res<String> {
    #[cfg(target_os = "android")]
    return android::add_app(&st, &pkg).await;
    #[cfg(not(target_os = "android"))]
    {
        let _ = (st, pkg);
        Err(Error::Msg("Only on Android.".into()))
    }
}

/// Android: the launcher to the background, as the back button does in other apps.
#[tauri::command(async)]
fn android_to_back() -> Res<()> {
    #[cfg(target_os = "android")]
    return android::to_back();
    #[cfg(not(target_os = "android"))]
    Ok(())
}

#[tauri::command(async)]
fn uninstall(st: State<'_, App>, id: String, delete_files: bool, keep_saves: Option<bool>) -> Res<Value> {
    uninstall_game(&st, id, delete_files, keep_saves)
}

#[cfg_attr(target_os = "android", allow(unreachable_code, unused_variables))]
fn uninstall_game(st: &App, id: String, delete_files: bool, keep_saves: Option<bool>) -> Res<Value> {
    // Android uninstalls the game's app, after its own question.
    #[cfg(target_os = "android")]
    return android::uninstall(st, &id);
    // Marked first, so a second call (test control, another window) can't start on the same folder.
    let Some(_uninstalling) = start_uninstalling(st, &id) else { return Err(Error::Msg(UNINSTALLING.into())) };
    // Asked once it's marked: a mod that takes its turn from now on sees the uninstall
    // (mods_blocked), and one that took it already, an automatic update say, finishes first.
    if mods_busy_under(&id) {
        return Err(Error::Msg(MODS_BUSY.into()));
    }
    if st.running.lock().unwrap().contains_key(&id) {
        return Err(Error::Msg("Close the game first.".into()));
    }
    if st.moving.lock().unwrap().contains(&id) || st.jobs.lock().unwrap().contains_key(&id) {
        return Err(Error::Msg(MOVING.into()));
    }
    let libs = st.lib.lock().unwrap().settings.all_libraries();
    let Some(g) = st.lib.lock().unwrap().installed.get(&id).cloned() else { return Ok(json!({})) };
    // Still open outside the launcher (or still closing): Windows won't let its files go.
    if delete_files && g.exe.as_ref().map(|e| already_open(&if e.is_absolute() { e.clone() } else { g.path.join(e) })).unwrap_or(false) {
        return Err(Error::Msg(format!("{} is still open. Close it, then uninstall it.", g.name)));
    }
    // A local build's folder is the developer's: it only leaves the Library. Unless the launcher
    // unpacked the player's AppImage into it: that folder is the launcher's own.
    let delete_files = delete_files && (!g.local || g.unpacked);
    let mut left: Vec<String> = vec![];
    let mut kept = false;
    let mut kept_copy: Option<PathBuf> = None;
    let mut copy_stuck = false;
    let mut saves_kept = false;
    let mut saves_stuck = false;
    let mut deleted = false;
    if delete_files {
        // A Flatpak the launcher installed from the game's bundle goes with it.
        if !cfg!(windows) && flatpak::available() {
            let bundle = g.exe.as_ref().map(|e| if e.is_absolute() { e.clone() } else { g.path.join(e) }).filter(|e| e.extension().map(|x| x.eq_ignore_ascii_case("flatpak")).unwrap_or(false));
            if let Some(app_id) = bundle.and_then(|b| flatpak::app_id(&b)).or_else(|| flatpak::bundle_in(&g.path).map(|(_, a)| a)) {
                flatpak::remove(&app_id);
            }
        }
        // Only ever a game's own folder right inside a library. A game the player brought over
        // from somewhere else keeps its folder, and so does anything shared like Downloads.
        // Or a folder the launcher made for it (named after it) in a library folder since removed.
        let in_lib = g.path.parent().map(|p| libs.iter().any(|l| library::same_path(l, p))).unwrap_or(false);
        let made_here = !g.asset.is_empty() && g.path.file_name().map(|n| n.to_string_lossy().eq_ignore_ascii_case(&library::folder_name(&id))).unwrap_or(false);
        let ok = (in_lib || made_here) && !library::shared_folder(&g.path, &libs) && g.path.is_dir();
        // The player's own files (their copy of the game, its update) kept inside the game's
        // folder are theirs: moved out to "Game Copies" beside it first, and if one can't be, the
        // folder stays. Only files: a folder there is the launcher's unpack of their disc.
        let mut keep_failed = false;
        // Its saves inside the folder ({data}/saves, say): a copy beside the library first, which
        // uninstalling leaves and the Saves tab puts back after a reinstall. Asked for unless the
        // player said not to; if it can't be made, the folder stays.
        if ok && keep_saves != Some(false) {
            match keep_saves_inside(st, &g) {
                Ok(n) => saves_kept = n > 0,
                Err(e) => {
                    trail::note(format!("Uninstall {id}: its saves couldn't be copied first ({e}), the folder stays"));
                    keep_failed = true;
                    saves_stuck = true;
                }
            }
        }
        if ok && !keep_failed {
            for c in g.setup_inputs.values() {
                if !(library::inside(c, &g.path) && c.is_file() && !c.is_symlink()) {
                    continue;
                }
                match save_copy_out(&g.path, &id, c) {
                    Some(to) => {
                        trail::note(format!("Uninstall {id}: kept the player's file in {}", to.display()));
                        kept_copy.get_or_insert(to);
                    }
                    None => keep_failed = true,
                }
            }
        }
        if ok && !keep_failed {
            left = remove_game_folder(&g.path);
            deleted = left.is_empty();
        } else if g.path.is_dir() {
            copy_stuck = keep_failed && !saves_stuck;
            kept = true;
        }
    }
    // Only when the launcher deleted the game's folder itself is a shortcut straight to the game
    // broken. Kept files, a local build's, ones left behind, or a folder that wasn't there to
    // delete (an unplugged drive) may still start it: a broken shortcut left is harmless, a
    // working one deleted isn't.
    let files_stay = !deleted;
    leave_library(st, &id, files_stay);
    Ok(json!({"left": left.len(), "path": g.path, "kept": kept, "kept_copy": kept_copy, "copy_stuck": copy_stuck, "saves_kept": saves_kept, "saves_stuck": saves_stuck}))
}

/// A copy of the saves a game keeps inside its own folder, for it and each of its games with saves
/// of their own, made before the folder is deleted. Copies go beside the library (or to the
/// player's chosen folder), never inside the game's folder. How many games had saves to keep.
fn keep_saves_inside(st: &App, g: &Installed) -> Result<usize, Error> {
    let mut own: Vec<(String, Vec<saves::Spot>)> = vec![];
    for game in games_of(st, &g.id, g).iter().filter(|x| !x.saves.is_empty()) {
        let id = games::full(&g.id, &game.id);
        let spots = cloud::spots_of(st, &id, g);
        own.push((id, spots));
    }
    let recomp = cloud::spots_of(st, &g.id, g);
    keep_saves_of(&st.dir, g, &recomp, &own)
}

/// `keep_saves_inside` once the save places are known: each game with saves of its own first, then
/// the recomp's own places. A recomp that lists its saves and lets each game list its own too
/// usually names the same files twice (the recomp's list is what its developer tab asks for), so
/// the recomp's copy is made only when it holds a file in the folder that no game's copy has.
/// Then it's made whole: a restore clears what the copy doesn't have from its folders, so a copy
/// of just the files left over would take the games' saves away when it's put back.
fn keep_saves_of(app_dir: &Path, g: &Installed, recomp: &[saves::Spot], own: &[(String, Vec<saves::Spot>)]) -> Result<usize, Error> {
    let mut kept = 0;
    let mut covered: HashSet<PathBuf> = HashSet::new();
    for (id, spots) in own {
        let files = saves::files_inside(spots, g);
        if files.is_empty() {
            continue;
        }
        keep_save_copy(app_dir, id, spots, g)?;
        covered.extend(files.iter().map(|f| same_file(&g.path.join(f))));
        kept += 1;
    }
    let files = saves::files_inside(recomp, g);
    let left_over = files.iter().any(|f| !covered.contains(&same_file(&g.path.join(f))));
    if !left_over {
        return Ok(kept);
    }
    keep_save_copy(app_dir, &g.id, recomp, g)?;
    Ok(kept + 1)
}

/// One save copy made before the game's folder goes, never inside that folder.
fn keep_save_copy(app_dir: &Path, id: &str, spots: &[saves::Spot], g: &Installed) -> Result<(), Error> {
    let copies = saves::dir_of(app_dir, id, g);
    if library::inside(&copies, &g.path) {
        return Err(Error::Msg("its copies would be inside the folder being deleted".into()));
    }
    // None: nothing changed since the newest copy, which already holds them.
    saves::backup(app_dir, id, spots, g)?;
    Ok(())
}

/// The file as the system sees it, so two save places written differently ({install}/saves and
/// {data}/saves on a game whose data is its folder, other letter case on Windows) match.
fn same_file(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

/// Move the player's copy out of a game folder that's about to go, to "Game Copies/<id>" beside
/// it (same drive, so it's a quick rename). Where it went, or None if it couldn't move.
fn save_copy_out(game: &Path, id: &str, copy: &Path) -> Option<PathBuf> {
    let dir = game.parent()?.join("Game Copies").join(library::folder_name(id));
    std::fs::create_dir_all(&dir).ok()?;
    let name = copy.file_name()?;
    let mut to = dir.join(name);
    let mut n = 2;
    while to.exists() {
        let p = Path::new(name);
        let stem = p.file_stem().unwrap_or(name).to_string_lossy();
        to = dir.join(match p.extension().filter(|_| copy.is_file()) {
            Some(x) => format!("{stem} ({n}).{}", x.to_string_lossy()),
            None => format!("{} ({n})", name.to_string_lossy()),
        });
        n += 1;
    }
    if std::fs::rename(copy, &to).is_err() {
        // Nothing moved: leave no empty folders behind.
        let _ = std::fs::remove_dir(&dir);
        let _ = std::fs::remove_dir(dir.parent()?);
        return None;
    }
    Some(to)
}

/// Deletes a game's folder, sturdier than one remove_dir_all: files marked read-only (as some zips
/// unpack them) are made writable first, and a file still being let go of (an antivirus scan, a
/// game that just closed) gets a few more tries. Links inside (to the player's own game files) are
/// removed as links, never followed. Returns what couldn't be deleted.
fn remove_game_folder(dir: &Path) -> Vec<String> {
    for attempt in 0..4 {
        if !dir.exists() || std::fs::remove_dir_all(dir).is_ok() {
            return vec![];
        }
        clear_read_only(dir);
        std::thread::sleep(std::time::Duration::from_millis(300 * (attempt + 1)));
    }
    if std::fs::remove_dir_all(dir).is_ok() || !dir.exists() {
        return vec![];
    }
    // What's left: the files that are still there.
    let mut out = vec![];
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let link = e.file_type().map(|t| t.is_symlink()).unwrap_or(false);
            if !link && e.path().is_dir() {
                stack.push(e.path());
            } else {
                out.push(e.path().to_string_lossy().to_string());
            }
            if out.len() > 50 {
                return out;
            }
        }
    }
    if out.is_empty() {
        out.push(dir.to_string_lossy().to_string());
    }
    out
}

fn clear_read_only(dir: &Path) {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let Ok(t) = e.file_type() else { continue };
            if t.is_symlink() {
                continue;
            }
            if t.is_dir() {
                stack.push(e.path());
            }
            if let Ok(m) = e.metadata() {
                let mut perm = m.permissions();
                if perm.readonly() {
                    #[allow(clippy::permissions_set_readonly_false)]
                    perm.set_readonly(false);
                    let _ = std::fs::set_permissions(e.path(), perm);
                }
            }
        }
    }
}

// ---------- libraries, moving, backups ----------

const MOVING: &str = "It's busy being moved or updated. Try again once that's done.";
const UNINSTALLING: &str = "It's being uninstalled right now.";

#[derive(Serialize)]
struct LibInfo {
    path: PathBuf,
    free: Option<u64>,
    games: usize,
    default: bool,
}

#[tauri::command(async)]
fn libraries(st: State<'_, App>) -> Vec<LibInfo> {
    let l = st.lib.lock().unwrap();
    l.settings
        .all_libraries()
        .into_iter()
        .map(|p| LibInfo {
            free: manage::free_space(&p),
            games: l.installed.values().filter(|g| g.path.parent() == Some(p.as_path())).count(),
            default: p == l.settings.library_dir,
            path: p,
        })
        .collect()
}

/// How much room each installed game takes (its folder, when the launcher can see it), for the
/// Storage page in Big Picture mode.
#[tauri::command]
async fn game_sizes(st: State<'_, App>) -> Res<serde_json::Value> {
    let games: Vec<(String, PathBuf)> = st.lib.lock().unwrap().installed.iter().map(|(id, g)| (id.clone(), g.path.clone())).collect();
    let out = tokio::task::spawn_blocking(move || {
        let mut sizes = serde_json::Map::new();
        let mut drives: Vec<(String, u64)> = Vec::new();
        for (id, p) in games {
            if !p.is_dir() {
                continue;
            }
            sizes.insert(id, json!(manage::game_size(&p)));
            let root = p.components().next().map(|c| c.as_os_str().to_string_lossy().to_string()).unwrap_or_default();
            if !drives.iter().any(|(r, _)| *r == root) {
                if let Some(f) = manage::free_space(&p) {
                    drives.push((root, f));
                }
            }
        }
        json!({ "sizes": sizes, "drives": drives.into_iter().map(|(r, f)| json!({ "drive": r, "free": f })).collect::<Vec<_>>() })
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    Ok(out)
}

/// How much room one installed game takes (its folder without the old files an update set aside),
/// for the On Disk box on its page. None when the launcher can't see its folder.
#[tauri::command]
async fn game_size(st: State<'_, App>, id: String) -> Res<Option<u64>> {
    let p = st.lib.lock().unwrap().installed.get(&id).map(|g| g.path.clone());
    let Some(p) = p else { return Ok(None) };
    tokio::task::spawn_blocking(move || if p.is_dir() { Some(manage::game_size(&p)) } else { None })
        .await
        .map_err(|e| Error::Msg(e.to_string()))
}

#[tauri::command]
async fn move_game(app: AppHandle, st: State<'_, App>, id: String, to: String, use_there: Option<bool>) -> Res<Installed> {
    if st.running.lock().unwrap().contains_key(&id) {
        return Err(Error::Msg("Close the game first.".into()));
    }
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    if g.local {
        return Err(Error::Msg("A local build stays in its own folder.".into()));
    }
    if let Some(why) = files_busy(&st, &id) {
        return Err(Error::Msg(why.into()));
    }
    if st.jobs.lock().unwrap().contains_key(&id) {
        return Err(Error::Msg(MOVING.into()));
    }
    // Marked as moving before its mods are looked at: a mod that takes its turn from now on sees the
    // move (mods_blocked), and one that took it already is seen here, so a mod never lands in the
    // folder as it moves. Held until the library has the new folder.
    let Some(_moving) = start_moving(&st, &id) else {
        return Err(Error::Msg(MOVING.into()));
    };
    if mods_busy_under(&id) {
        return Err(Error::Msg(MODS_BUSY.into()));
    }
    if library::shared_folder(&g.path, &st.lib.lock().unwrap().settings.all_libraries()) {
        return Err(Error::Msg("Its folder holds more than the game, so it stays where it is. Install it into a library to be able to move it.".into()));
    }
    let dest = PathBuf::from(&to).join(g.path.file_name().unwrap_or_default());
    if dest == g.path {
        return Ok(g);
    }
    // The player copied it there already: the launcher can use that copy, and the old folder stays
    // for them to delete once the game starts from its new place.
    if holds_same_game(&g, &dest) {
        if use_there != Some(true) {
            return Err(Error::Msg(format!("SAME_THERE|{}", dest.display())));
        }
        let mut out = g.clone();
        out.path = dest;
        out.args = launch_options::rebase(&out.args, &g.path, &out.path); // a place inside its folder goes with it
        move_backups(&st.dir, &g, &out);
        st.lib.lock().unwrap().installed.insert(id.clone(), out.clone());
        st.save();
        trail::note(format!("{id}: uses the copy already at {} (the old folder stays at {})", out.path.display(), g.path.display()));
        return Ok(out);
    }
    looks::tidy(&st.dir, &id);
    let (from, d2, app2, id2) = (g.path.clone(), dest.clone(), app.clone(), id.clone());
    let r = tokio::task::spawn_blocking(move || {
        let last = std::cell::Cell::new(Instant::now());
        manage::move_dir(&from, &d2, &|done, total| {
            if last.get().elapsed().as_millis() > 150 || done == total {
                last.set(Instant::now());
                let _ = app2.emit("move", json!({"id": id2, "done": done, "total": total}));
            }
        })
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    r.map_err(|e| match e {
        Error::Io(io) if setup_temp::io_too_long(&io) => Error::Msg(setup_temp::TOO_LONG.into()),
        e => e,
    })?;
    // Its backups go with it (its {data}, caches and all, is inside its folder and went too).
    let mut out = g.clone();
    out.path = dest;
    out.args = launch_options::rebase(&out.args, &g.path, &out.path); // a place inside its folder goes with it
    move_backups(&st.dir, &g, &out);
    st.lib.lock().unwrap().installed.insert(id.clone(), out.clone());
    st.save();
    let _ = app.emit("move", json!({"id": id, "done": 1, "total": 1, "finished": true}));
    Ok(out)
}

/// Holds a game in `App::moving` while `move_game` runs. Dropped on every way out of it, an error
/// included, so the game is never left marked as moving.
struct Moving<'a>(&'a App, String);

impl Drop for Moving<'_> {
    fn drop(&mut self) {
        self.0.moving.lock().unwrap().remove(&self.1);
    }
}

/// Marks a game as moving, or None when it already is (a second Move while the first one still
/// copies): that one's mark stays, so the game stays refused until the first move is done.
fn start_moving<'a>(st: &'a App, id: &str) -> Option<Moving<'a>> {
    let fresh = st.moving.lock().unwrap().insert(id.to_string());
    fresh.then(|| Moving(st, id.to_string()))
}

/// A moved game's backups (the copies of its saves inside) go where they belong now: along to its
/// new library, into the launcher's folder when it leaves the libraries, back when it joins one.
/// Ones that can't move stay where they were, said in the log.
fn move_backups(app_dir: &Path, was: &Installed, now: &Installed) {
    let (from, to) = (backups_dir(app_dir, was), backups_dir(app_dir, now));
    if from == to || !from.is_dir() {
        return;
    }
    if let Err(e) = manage::move_dir(&from, &to, &|_, _| {}) {
        trail::note(format!("{}: its backups stayed in {} ({e})", now.id, from.display()));
    }
}

/// A folder that already holds this game's files: its program at the same place inside, or, when
/// the launcher doesn't know its program, everything the game's folder has at its top.
fn holds_same_game(g: &Installed, dest: &Path) -> bool {
    if !dest.is_dir() || !g.path.is_dir() || dest == g.path {
        return false;
    }
    if let Some(exe) = g.exe.as_ref().filter(|e| !e.as_os_str().is_empty() && e.is_relative()) {
        return dest.join(exe).is_file() && g.path.join(exe).is_file();
    }
    // Old files an update set aside aren't the game's, and a copy elsewhere doesn't have them.
    let names: Vec<std::ffi::OsString> = std::fs::read_dir(&g.path).into_iter().flatten().flatten().map(|e| e.file_name()).filter(|n| n != swap::FOLDER).collect();
    !names.is_empty() && names.iter().all(|n| dest.join(n).exists())
}

#[tauri::command(async)]
fn backups(st: State<'_, App>, id: String) -> Res<Vec<manage::Backup>> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    Ok(manage::list_backups(&backups_dir(&st.dir, &g)))
}

#[tauri::command]
async fn backup_now(st: State<'_, App>, id: String) -> Res<Option<manage::Backup>> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    if g.local {
        return Ok(None);
    }
    let spots = all_save_spots(&st, &g);
    if spots.is_empty() {
        return Err(Error::Msg(cloud::SAVES_UNKNOWN.into()));
    }
    let bdir = backups_dir(&st.dir, &g);
    tokio::task::spawn_blocking(move || manage::backup(&g.path, &saves::files_inside(&spots, &g), &bdir, 5)).await.map_err(|e| Error::Msg(e.to_string()))?
}

#[tauri::command]
async fn restore_backup(st: State<'_, App>, id: String, name: String) -> Res<usize> {
    if st.running.lock().unwrap().contains_key(&id) {
        return Err(Error::Msg("Close the game first.".into()));
    }
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    if name.contains('/') || name.contains('\\') || !name.ends_with(".zip") {
        return Err(Error::Msg("That isn't one of its backups.".into()));
    }
    let file = backups_dir(&st.dir, &g).join(&name);
    tokio::task::spawn_blocking(move || manage::restore(&file, &g.path)).await.map_err(|e| Error::Msg(e.to_string()))?
}

/// What a Text Size of 100% zooms the window to on a computer: a little under the web engine's own
/// size, so text, buttons and covers sit closer to other desktop apps. Phones and tablets size
/// themselves, and Big Picture fits its stage to the screen, so neither changes.
const TEXT_SIZE_BASE: f64 = if cfg!(mobile) { 1.0 } else { 0.93 };

/// The Text Size for someone who never picked one: 110% on a computer, 100% on phones and tablets.
/// Someone who picked a size (100% too) keeps it.
const TEXT_SIZE_DEFAULT: f64 = if cfg!(mobile) { 1.0 } else { 1.1 };

/// The window's zoom for a Text Size choice (1.0 is 100%).
fn window_zoom(scale: f64) -> f64 {
    (scale * TEXT_SIZE_BASE * 1000.0).round() / 1000.0
}

/// Text Size: the launcher's window zoomed (0.9 to 1.5).
#[tauri::command]
fn set_ui_scale(app: AppHandle, scale: f64) -> Res<()> {
    if !(0.5..=2.0).contains(&scale) {
        return Err(Error::Msg("That size isn't one of the choices.".into()));
    }
    let w = app.get_webview_window("main").ok_or_else(|| Error::Msg("The launcher's window isn't open.".into()))?;
    w.set_zoom(window_zoom(scale)).map_err(|e| Error::Msg(e.to_string()))
}

#[tauri::command(async)]
fn pc_check() -> manage::PcCheck {
    manage::pc_check()
}

// ---------- your games (ROMs) ----------

#[tauri::command]
async fn scan_roms(st: State<'_, App>) -> Res<Vec<roms::RomFile>> {
    let dirs = st.lib.lock().unwrap().settings.rom_dirs.clone();
    let found = tokio::task::spawn_blocking(move || roms::scan(&dirs)).await.map_err(|e| Error::Msg(e.to_string()))?;
    st.lib.lock().unwrap().roms = found.clone();
    st.save();
    Ok(found)
}

#[tauri::command]
async fn rom_matches(st: State<'_, App>) -> Res<HashMap<String, roms::RomFile>> {
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let (found, installed, proton) = {
        let l = st.lib.lock().unwrap();
        (l.roms.clone(), by_id(&l), l.settings.proton)
    };
    Ok(tokio::task::spawn_blocking(move || copies_for(&cat, &found, &installed, proton)).await.unwrap_or_default())
}

#[derive(Serialize)]
struct CopyFile {
    path: String,
    name: String,
    folder: String,
    size: u64,
    region: String,
    /// "game", "update" or "dlc".
    kind: &'static str,
    disc: Option<u32>,
    /// One of the catalog's known dumps of this game.
    verified: bool,
    /// The one the launcher uses for the game.
    picked: bool,
}

#[derive(Serialize)]
struct CopyFiles {
    files: Vec<CopyFile>,
    /// Discs of a set that weren't found (2 when Disc 1 and Disc 3 are there).
    missing_discs: Vec<u32>,
}

/// Everything found in the player's folders for one game, for the "Your copy" list: its discs in
/// order, then updates, then extra content. `picked` is the copy the launcher uses (or the one the
/// player chose); `dropped` are the ones they said aren't theirs.
#[tauri::command]
async fn copy_files(st: State<'_, App>, id: String, picked: Option<String>, dropped: Vec<String>) -> Res<CopyFiles> {
    let cat = cached_catalog(&st);
    let entry = catalog::app(&cat, &id).cloned().ok_or_else(|| Error::Msg("That game isn't in the list.".into()))?;
    let roms = st.lib.lock().unwrap().roms.clone();
    tokio::task::spawn_blocking(move || {
        let mut found = roms::files_of(&entry, &roms);
        // The one the launcher picked counts even when its name didn't match (a folder found by its check).
        if let Some(p) = picked.as_deref().filter(|p| !p.is_empty()) {
            if !found.iter().any(|r| r.path.to_string_lossy() == p) {
                let path = PathBuf::from(p);
                let size = std::fs::metadata(&path).map(|m| if m.is_file() { m.len() } else { 0 }).unwrap_or(0);
                found.push(roms::RomFile { path, system: String::new(), title: String::new(), region: String::new(), size });
            }
        }
        let mut files: Vec<CopyFile> = found
            .into_iter()
            .filter(|r| !dropped.iter().any(|d| r.path.to_string_lossy() == d.as_str()))
            .map(|r| {
                let name = r.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                let part = roms::part_of_file(&r.path);
                let path = r.path.to_string_lossy().to_string();
                CopyFile {
                    folder: r.path.parent().map(|f| f.to_string_lossy().to_string()).unwrap_or_default(),
                    verified: roms::known_dump(&entry, &r.path),
                    picked: picked.as_deref() == Some(path.as_str()),
                    kind: part.kind,
                    disc: part.disc,
                    size: r.size,
                    region: r.region,
                    name,
                    path,
                }
            })
            .collect();
        let rank = |k: &str| match k { "game" => 0, "update" => 1, _ => 2 };
        files.sort_by(|a, b| (rank(a.kind), a.disc.unwrap_or(0), a.name.to_lowercase()).cmp(&(rank(b.kind), b.disc.unwrap_or(0), b.name.to_lowercase())));
        let discs: Vec<u32> = files.iter().filter_map(|f| f.disc).collect();
        let of = files.iter().filter_map(|f| roms::part_of(&f.name).of).max().unwrap_or(0);
        let top = discs.iter().copied().max().unwrap_or(0).max(of);
        let missing_discs = if discs.is_empty() { vec![] } else { (1..=top.min(20)).filter(|n| !discs.contains(n)).collect() };
        CopyFiles { files, missing_discs }
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))
}

/// Launcher Support by id: the core's one answer, which the window only shows (desktop and Big
/// Picture), never works out itself. `ids`: only these games (the ones whose installed copy
/// changed); without it, every game in the catalog or the Library.
#[tauri::command(async)]
fn game_support(st: State<'_, App>, ids: Option<Vec<String>>) -> HashMap<String, Value> {
    let (installed, proton) = {
        let l = st.lib.lock().unwrap();
        (by_id(&l), l.settings.proton)
    };
    support_answers(&cached_catalog(&st), &installed, proton, ids)
}

/// The installed games by id.
fn by_id(l: &library::Library) -> HashMap<String, Installed> {
    l.installed.values().map(|g| (g.id.clone(), g.clone())).collect()
}

/// An installed game is asked about the release it has, in the catalog or not (a local build); one
/// that isn't installed, about the one it'd get (`proton` as in support_for). Games nothing sets up
/// are left out.
fn support_answers(cat: &Value, installed: &HashMap<String, Installed>, proton: bool, ids: Option<Vec<String>>) -> HashMap<String, Value> {
    let apps = cat.get("apps").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let entries: HashMap<&str, &Value> = apps.iter().filter_map(|x| Some((x.get("id")?.as_str()?, x))).collect();
    let every_id = || entries.keys().map(|id| id.to_string()).chain(installed.keys().cloned()).collect();
    let asked: HashSet<String> = ids.map(HashSet::from_iter).unwrap_or_else(every_id);
    asked
        .into_iter()
        .filter_map(|id| {
            let entry = entries.get(id.as_str()).copied().unwrap_or(&Value::Null);
            let found = support_for(installed.get(&id), entry, proton)?;
            Some((id, found))
        })
        .collect()
}

/// One game's Launcher Support, from the profile Install and Play use (profile::find). An
/// installed release's own file the launcher can't read sets nothing up (Play and Easy Setup skip
/// it): `{"problem": …}` says why, for the box to show instead. `proton`: the setting that has
/// Linux play Windows recomps, which decides the build a first install gets. `file`: the catalog's
/// copy of the project's file when it's for that build alone (`launcher_for`), only while the game
/// isn't installed: the window then reads the copy it asks for and its games from it, as from
/// `launcher`. An installed game's come from its own release (game_sets, game_setup), and the
/// catalog's copy can be a newer release's.
fn support_for(g: Option<&Installed>, entry: &Value, proton: bool) -> Option<Value> {
    let build_os = setup_os(g, proton, entry);
    let p = match g {
        Some(g) => profile::find_for(g, entry),
        None => profile::find(Path::new(""), "", entry, build_os),
    };
    if let Some(g) = g {
        if p.as_ref().map(|p| p.origin) != Some(profile::Origin::Folder) && profile::release_profile(&g.path).is_none() {
            if let Some(problem) = profile::release_file_problem(&g.path) {
                return Some(json!({ "problem": problem }));
            }
        }
    }
    // Only ours' mods parts set nothing up: Launcher Support says what it says with no profile.
    let p = p.filter(|p| p.origin.sets_up())?;
    let mut answer = support_answer(&p);
    let own_build = profile::catalog_file(entry, build_os).filter(|f| g.is_none() && !f.only_for.is_empty());
    if let Some(f) = own_build {
        answer["file"] = f.file.clone();
    }
    Some(answer)
}

/// What a game's profile sets up, and whose each part is. `from`: "folder" or "release" (the
/// project's own file, in the installed folder or the catalog's copy of the release's), "ours"
/// (our profile, turned on for this game by hand). `easy`: Install sets the player's copy up (the one rule, Profile::easy_setup).
/// `tag`: shown as an Easy Setup game, which needs the project's own file or our profile turned
/// on by hand, never an older one of ours. Each feature: "p" the project's file, "l" ours (our
/// profile, or a part ours fills in that the project's file leaves out), "" nobody.
fn support_answer(p: &profile::Profile) -> Value {
    use profile::Origin;
    let from = match p.origin {
        Origin::Folder => "folder",
        Origin::Release => "release",
        Origin::Ours => "ours",
        Origin::None => "",
    };
    // Ours only fills top-level parts the project's file leaves out, and keys inside `mods` (profile::with_ours).
    let who = |part: &str, has: bool| match (has, p.origin.project() && !p.ours_parts.iter().any(|k| k == part)) {
        (false, _) => "",
        (true, true) => "p",
        (true, false) => "l",
    };
    // The copy's rules: lifted into the main input by profile::find.
    let game = p.main_copy();
    let easy = p.easy_setup();
    json!({
        "from": from,
        "easy": easy,
        "tag": easy && (p.origin.project() || p.origin == Origin::Ours),
        "ours": p.ours_parts,
        "easy_setup": who("start", easy),
        "settings": who("settings", !p.settings.is_empty()),
        "prepare": who("prepare", p.prepare.is_some()),
        "verified": who("game", game.is_some_and(|g| g.knows_the_copy())),
        "saves": who("saves", !p.saves.is_empty()),
    })
}

// ---------- the launcher's own file browser ----------

#[derive(Serialize)]
struct Places {
    quick: Vec<files::Place>,
    drives: Vec<files::Place>,
    /// The player's game folders (the ones the launcher looks through).
    games: Vec<files::Place>,
    /// Where recomps get installed.
    library: Vec<files::Place>,
}

#[tauri::command]
async fn fs_places(st: State<'_, App>) -> Res<Places> {
    let (roms, libs) = {
        let l = st.lib.lock().unwrap();
        (l.settings.rom_dirs.clone(), l.settings.all_libraries())
    };
    tauri::async_runtime::spawn_blocking(move || Places { quick: files::quick(), drives: files::drives(), games: files::named("games", &roms), library: files::named("library", &libs) })
        .await
        .map_err(|e| Error::Msg(e.to_string()))
}

#[derive(Serialize)]
struct GameHere {
    id: String,
    name: String,
}

#[derive(Serialize)]
struct FolderView {
    #[serde(flatten)]
    listing: files::Listing,
    /// Disc images, ROMs and game folders here that are games with recomps: path -> the recomp.
    games: HashMap<String, GameHere>,
}

/// A zip, 7z or rar from the file browser, unpacked next to itself into a folder named after it
/// ("Game (2)" when that's taken). Returns the folder.
#[tauri::command]
async fn fs_extract(path: String) -> Res<String> {
    let file = PathBuf::from(&path);
    let low = path.to_lowercase();
    if !file.is_file() || !(low.ends_with(".zip") || low.ends_with(".7z") || low.ends_with(".rar")) {
        return Err(Error::Msg("That isn't a zip, 7z or rar.".into()));
    }
    let parent = file.parent().map(Path::to_path_buf).ok_or_else(|| Error::Msg("That file has no folder.".into()))?;
    let stem = file.file_stem().map(|s| s.to_string_lossy().trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| "Extracted".into());
    let mut dest = parent.join(&stem);
    let mut n = 2;
    while dest.exists() {
        dest = parent.join(format!("{stem} ({n})"));
        n += 1;
    }
    let size = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    if let Some(free) = manage::free_space(&parent) {
        if free < size.saturating_mul(2) {
            return Err(Error::Msg(format!("There isn't enough space on that drive to extract it ({} free).", human_size(free))));
        }
    }
    let d2 = dest.clone();
    let r = tauri::async_runtime::spawn_blocking(move || gamebanana::extract(&file, &d2)).await.map_err(|e| Error::Msg(e.to_string()))?;
    if let Err(e) = r {
        let _ = std::fs::remove_dir_all(&dest);
        return Err(e);
    }
    // A single folder inside: open that one.
    let items: Vec<_> = std::fs::read_dir(&dest).map(|r| r.flatten().collect()).unwrap_or_default();
    let open = if items.len() == 1 && items[0].path().is_dir() { items[0].path() } else { dest };
    Ok(open.to_string_lossy().to_string())
}

/// Where a paste puts `from` in `dir`, or why it can't go there.
fn paste_target(from: &Path, dir: &Path, cut: bool, guard: &files::Guard) -> Res<PathBuf> {
    if !from.exists() {
        return Err(Error::Msg("It isn't there anymore.".into()));
    }
    if !dir.is_dir() {
        return Err(Error::Msg("That folder isn't there.".into()));
    }
    let name = from.file_name().ok_or_else(|| Error::Msg("That can't be copied.".into()))?.to_os_string();
    // Big Picture doesn't offer these (the browser's flags come from the same Guard); this is the
    // guard behind it, for a call that didn't come from the menu.
    let allowed = if cut { guard.can_cut(from) } else { guard.can_copy(from) };
    if !allowed {
        return Err(Error::Msg("That can't be copied.".into()));
    }
    let to = dir.join(&name);
    if to == from {
        return Err(Error::Msg("It's already in this folder.".into()));
    }
    if to.exists() {
        return Err(Error::Msg(format!("There's already a {} in this folder.", name.to_string_lossy())));
    }
    if from.is_dir() && manage::goes_inside(&to, &from) {
        return Err(Error::Msg(manage::INTO_ITSELF.into()));
    }
    Ok(to)
}

/// Copy (or move, with `cut`) a file or folder the player picked in the browser into another folder:
/// a disc image into their games folder, say. Nothing already there is replaced.
#[tauri::command(async)]
async fn fs_paste(from: String, to_dir: String, cut: bool) -> Res<String> {
    let from = PathBuf::from(&from);
    let dir = PathBuf::from(&to_dir);
    let to = paste_target(&from, &dir, cut, &files::Guard::here())?;
    let (a, b) = (from.clone(), to.clone());
    tauri::async_runtime::spawn_blocking(move || -> std::io::Result<()> {
        // Moving on the same drive is instant.
        if cut && std::fs::rename(&a, &b).is_ok() {
            return Ok(());
        }
        fn copy(a: &Path, b: &Path) -> std::io::Result<()> {
            if a.is_dir() {
                std::fs::create_dir_all(b)?;
                for e in std::fs::read_dir(a)?.flatten() {
                    copy(&e.path(), &b.join(e.file_name()))?;
                }
                Ok(())
            } else {
                std::fs::copy(a, b).map(|_| ())
            }
        }
        if let Err(e) = copy(&a, &b) {
            // Half a copy is no use: what was made goes again.
            let _ = if b.is_dir() { std::fs::remove_dir_all(&b) } else { std::fs::remove_file(&b) };
            return Err(e);
        }
        if cut {
            if a.is_dir() { std::fs::remove_dir_all(&a)?; } else { std::fs::remove_file(&a)?; }
        }
        Ok(())
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(|e| Error::Msg(format!("Couldn't {} it: {e}", if cut { "move" } else { "copy" })))?;
    Ok(to.to_string_lossy().into())
}

/// What's in a folder, with the games in it that have recomps marked.
#[tauri::command]
async fn fs_list(st: State<'_, App>, path: String) -> Res<FolderView> {
    let cat = cached_catalog(&st);
    let (installed, proton) = {
        let l = st.lib.lock().unwrap();
        (by_id(&l), l.settings.proton)
    };
    tauri::async_runtime::spawn_blocking(move || {
        let listing = files::list(Path::new(&path));
        let found: Vec<roms::RomFile> = listing
            .entries
            .iter()
            .filter(|e| ["disc", "rom", "game"].contains(&e.kind.as_str()))
            .take(400)
            .filter_map(|e| if e.kind == "game" { roms::identify(&e.path.join("default.xex"), 0) } else { roms::identify(&e.path, e.size) })
            .collect();
        // A disc set's .m3u and the .cue files it lists sit side by side: the set is one game.
        let found = roms::fold_sets(found);
        let mut games = HashMap::new();
        if !found.is_empty() {
            for (id, r) in copies_for(&cat, &found, &installed, proton) {
                let name = catalog::app(&cat, &id).map(|a| str_of(a, "name").to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| id.clone());
                games.insert(r.path.display().to_string(), GameHere { id, name });
            }
        }
        FolderView { listing, games }
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))
}

/// The profile a game's found copy is judged by: an installed game's own release, as its setup
/// reads it, else the build it would install first.
fn copy_profile(a: &Value, games: &HashMap<String, Installed>, proton: bool) -> Option<profile::Profile> {
    let id = a.get("id").and_then(Value::as_str).unwrap_or("");
    match games.get(id) {
        Some(g) => profile::find_for(g, a),
        None => profile::find(&PathBuf::new(), "", a, setup_os(None, proton, a)),
    }
}

/// A found file of a type the game's copy box takes, as a pick by hand is (set_game_copy). A file
/// of another type (an .nsz for a game that takes .nsp) would only be refused once it's put there.
/// An archive is unpacked before that check, so it's judged by what's inside it then.
fn box_takes_type(i: &inputs::Input, need: &profile::GameCopy, p: &Path, is_dir: impl Fn(&Path) -> bool) -> bool {
    i.takes_file_named(p) || profile::packed_by_name(need, p).is_some() || is_dir(p)
}

/// Which found files each game's copy box takes, worked out once per game. The scan's matches
/// (copies_for), the owned-games notice and the phone's copies all go through it, so none of them
/// offers a file the game would refuse. A game without a box of its own (a `game` block, or no
/// copy at all) takes any type.
pub(crate) struct CopyTypes<'a> {
    games: &'a HashMap<String, Installed>,
    proton: bool,
    boxes: std::cell::RefCell<HashMap<String, Option<std::rc::Rc<(inputs::Input, profile::GameCopy)>>>>,
}

impl<'a> CopyTypes<'a> {
    pub(crate) fn new(games: &'a HashMap<String, Installed>, proton: bool) -> Self {
        CopyTypes { games, proton, boxes: Default::default() }
    }

    fn copy_box(&self, a: &Value) -> Option<std::rc::Rc<(inputs::Input, profile::GameCopy)>> {
        let id = a.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        if let Some(b) = self.boxes.borrow().get(&id) {
            return b.clone();
        }
        let prof = copy_profile(a, self.games, self.proton);
        let found = prof.and_then(|p| {
            let need = p.main_copy()?;
            let main = p.main_input().filter(|_| p.game.is_none())?.clone();
            Some(std::rc::Rc::new((main, need)))
        });
        self.boxes.borrow_mut().insert(id, found.clone());
        found
    }

    pub(crate) fn takes(&self, a: &Value, r: &roms::RomFile) -> bool {
        let Some(b) = self.copy_box(a) else { return true };
        box_takes_type(&b.0, &b.1, &r.path, |p| p.is_dir())
    }
}

/// The player's games that have recomps: by name, and for recomps the launcher sets up, by
/// looking inside each disc image or game folder for the files that game has. `games` are the
/// installed ones, `proton` as in support_for.
fn copies_for(cat: &Value, found: &[roms::RomFile], games: &HashMap<String, Installed>, proton: bool) -> HashMap<String, roms::RomFile> {
    // A game the launcher installed isn't anyone's copy of itself (its own programs are refused by
    // the copy's checks). An Xbox 360 update or DLC carries its game's title ID, so it would pass a
    // check by ID, but it's never the game.
    let installed = |r: &roms::RomFile| games.values().any(|g| !g.path.as_os_str().is_empty() && r.path == g.path);
    let found: Vec<roms::RomFile> = found.iter().filter(|r| !installed(r) && !roms::is_extra_package(r)).cloned().collect();
    let found = &found[..];
    // A name match is offered only when the game takes its type, so another file of the same name
    // (the .nsp beside an .nsz) is still found for a game that takes only that one.
    let types = CopyTypes::new(games, proton);
    let mut out = roms::match_catalog(cat, found, &|a, r| types.takes(a, r));
    // Each file's disc ID and kind, read once: every game with a disc ID would otherwise open every
    // disc image the player has, again for each game.
    let (dirs_seen, ids_seen): (std::cell::RefCell<HashMap<PathBuf, bool>>, std::cell::RefCell<HashMap<PathBuf, Option<String>>>) = Default::default();
    let is_dir = |p: &Path| *dirs_seen.borrow_mut().entry(p.to_path_buf()).or_insert_with(|| p.is_dir());
    let disc_id = |p: &Path| -> Option<String> {
        if let Some(r) = ids_seen.borrow().get(p) {
            return r.clone();
        }
        let r = roms::copy_id(p);
        ids_seen.borrow_mut().insert(p.to_path_buf(), r.clone());
        r
    };
    for a in cat.get("apps").and_then(Value::as_array).into_iter().flatten() {
        let Some(id) = a.get("id").and_then(Value::as_str) else { continue };
        let Some(prof) = copy_profile(a, games, proton) else { continue };
        let Some(need) = prof.main_copy() else { continue };
        // The copy box of a game on several discs is Disc 1's: another disc of the set has the
        // same ID, so its number keeps it out. And it takes only its own types (box_takes_type).
        let main_box = prof.main_input().filter(|_| prof.game.is_none());
        let box_ok = |p: &Path| {
            let Some(i) = main_box else { return true };
            box_takes_type(i, &need, p, is_dir) && i.takes_disc(p).is_ok()
        };
        // A check that can't tell games apart (default.xex, which every game of its console has,
        // or just "a disc image"): matched by name only, unless the catalog lists its disc IDs.
        let want: Vec<String> = need.check.ids.iter().map(|i| roms::id_key(i)).filter(|i| i.len() >= 3).chain(roms::copy_ids(a)).collect();
        let named_ok = out.get(id).map(|r| profile::check_copy(&need, &r.path).is_ok() && box_ok(&r.path)).unwrap_or(false);
        if !need.identifies() && want.is_empty() {
            // Found by its name only: kept when its own check passes.
            if !named_ok {
                out.remove(id);
            }
            continue;
        }
        // By its disc ID: one that's this game's. One that can't be read (a folder, an Xbox disc)
        // counts only when there's another check that tells it apart.
        let id_fits = |p: &Path| {
            let by_contents = need.identifies_copy(p, is_dir(p));
            if want.is_empty() {
                by_contents
            } else {
                disc_id(p).map(|id| want.iter().any(|w| id.starts_with(w.as_str()))).unwrap_or(by_contents)
            }
        };
        if named_ok {
            continue;
        }
        out.remove(id);
        let origin = a.get("origin").and_then(Value::as_str).unwrap_or("");
        // Recognized PlayStation and Switch folders are matched by title. Shared files
        // such as eboot.bin or main.npdm can't identify another game.
        if let Some(r) = found.iter().find(|r| {
            // Listed IDs can cover discs from another console. Keep that exception to loose
            // disc files so a scan doesn't open unrelated cartridges on a network drive.
            let skip_console = !roms::fits(r, origin) && (want.is_empty() || !roms::is_disc_file(&r.path));
            if skip_console || (profile::packed_by_name(&need, &r.path).is_some() && !is_dir(&r.path)) {
                return false;
            }
            // A build ID is the exception: it's read from the package or folder itself.
            let by_build = !need.check.nup_build_id.is_empty() && matches!(r.system.as_str(), "switch" | "switch2");
            // So is a listed title ID for a PlayStation folder: its param.sfo says which game it is.
            let by_title_id = !want.is_empty() && matches!(r.system.as_str(), "ps3" | "ps4" | "ps5");
            let matched_by_title = !by_build
                && !by_title_id
                && (matches!(r.system.as_str(), "ps3" | "ps4" | "ps5" | "switch2") || (r.system == "switch" && r.size == 0));
            !matched_by_title && id_fits(&r.path) && profile::check_copy(&need, &r.path).is_ok() && box_ok(&r.path)
        }) {
            out.insert(id.to_string(), r.clone());
        }
    }
    out
}

/// A game the player added by its link that the list now has itself (the same repo, under the
/// list's own id): their copy becomes the list's, where it is, with its version, settings, save
/// backups, play time, mods, favorites and pins, so nothing has to be installed again. Not while
/// it's playing, downloading or moving (next time), and not when the list's one is installed too
/// (both stay). Gives back the ones moved over: (their id, the list's id, its name).
pub(crate) fn merge_mine(st: &App, cat: &Value) -> Vec<(String, String, String)> {
    let _turn = catalog::MINE_TURN.lock().unwrap_or_else(|e| e.into_inner());
    let list = catalog::mine(&st.dir);
    if list.is_empty() {
        return vec![];
    }
    let apps: Vec<&Value> = cat.get("apps").and_then(Value::as_array).map(|a| a.iter().filter(|x| !x.get("custom").and_then(Value::as_bool).unwrap_or(false)).collect()).unwrap_or_default();
    let (mut keep, mut out) = (vec![], vec![]);
    for e in list {
        let old = str_of(&e, "id").to_string();
        let repo = str_of(&e, "repo").to_lowercase();
        let Some(o) = apps.iter().find(|a| !repo.is_empty() && str_of(a, "repo").to_lowercase() == repo && str_of(a, "id") != old) else {
            keep.push(e);
            continue;
        };
        let new = str_of(o, "id").to_string();
        // Not while either one is installing, updating, running, moving, being set up or getting
        // mods, nor while the chosen saves folder can't be reached (its backups would stay behind):
        // it's tried again the next time the list comes in.
        let busy = [&old, &new].iter().any(|i| st.jobs.lock().unwrap().contains_key(*i) || st.running.lock().unwrap().contains_key(*i) || files_busy(&st, i).is_some() || setup_busy(i) || mods_busy(i))
            || saves::chosen_root().is_some_and(|p| !p.is_dir());
        let had = {
            let mut l = st.lib.lock().unwrap();
            let had = l.installed.contains_key(&old);
            if busy || (had && l.installed.contains_key(&new)) {
                None
            } else {
                if let Some(a) = l.arts.remove(&old) {
                    l.arts.entry(new.clone()).or_insert(a);
                }
                l.move_play_history(&old, &new);
                l.move_shortcut_records(&old, &new);
                if let Some(mut g) = l.installed.remove(&old) {
                    g.id = new.clone();
                    l.put(&new, g);
                }
                for target in l.project_aliases.values_mut() {
                    if target == &old { *target = new.clone(); }
                }
                if let Some(m) = l.mods.remove(&old) {
                    l.mods.entry(new.clone()).or_insert(m);
                }
                if let Some(v) = l.seen_versions.remove(&old) {
                    l.seen_versions.entry(new.clone()).or_insert(v);
                }
                rename_id(&mut l.settings.ui, &old, &new);
                Some(had)
            }
        };
        let Some(had) = had else {
            keep.push(e);
            continue;
        };
        // Its save backups and this PC's notes about them, and its Look. What the official one
        // already has stays as it is.
        // Copies in the player's folder are kept by id. Beside the game they're kept by its
        // folder, which doesn't change: then both are the same folder and nothing moves.
        let renamed = st.lib.lock().unwrap().installed.get(&new).cloned();
        let copies = (saves::place(&st.dir, &old, renamed.as_ref()), saves::place(&st.dir, &new, renamed.as_ref()));
        let mut dirs = vec![copies, (st.dir.join("saves").join(&old), st.dir.join("saves").join(&new)), (st.dir.join("looks").join(&old), st.dir.join("looks").join(&new))];
        dirs.retain(|(from, to)| from != to);
        dirs.dedup();
        for (from, to) in dirs {
            if let Err(err) = move_into(&from, &to) {
                trail::note(format!("{new}: couldn't move all of {} to {} ({err})", from.display(), to.display()));
            }
        }
        trail::note(format!("{old}: the list has it now as {new}; {}", if had { "the copy here moved over to it" } else { "the list's one is used from now on" }));
        out.push((old, new, str_of(o, "name").to_string()));
    }
    if !out.is_empty() {
        // The library first: if the list can't be written, the next time finds it moved already.
        st.save();
        if let Err(err) = catalog::save_mine(&st.dir, &keep) {
            trail::note(format!("Couldn't save the list of games added by link ({err})"));
        }
    }
    out
}

/// A folder's things moved into another; ones the other already has stay where they were.
fn move_into(from: &Path, to: &Path) -> std::io::Result<()> {
    if !from.is_dir() {
        return Ok(());
    }
    if !to.exists() {
        return std::fs::rename(from, to);
    }
    let mut left = 0;
    for e in std::fs::read_dir(from)?.flatten() {
        let dest = to.join(e.file_name());
        if dest.exists() || std::fs::rename(e.path(), &dest).is_err() {
            left += 1;
        }
    }
    if left == 0 {
        let _ = std::fs::remove_dir(from);
        Ok(())
    } else {
        Err(std::io::Error::other(format!("{left} left where they were")))
    }
}

/// A game's id changed (`old` to `new`) in the player's own settings: lists of ids (favorites,
/// pins, hidden games) and maps keyed by id (covers, names, choices kept per game).
fn rename_id(v: &mut Value, old: &str, new: &str) {
    match v {
        Value::String(s) if s == old => *s = new.to_string(),
        Value::Array(a) => {
            a.iter_mut().for_each(|x| rename_id(x, old, new));
            // A list that had both keeps one.
            let mut seen = false;
            a.retain(|x| x.as_str() != Some(new) || !std::mem::replace(&mut seen, true));
        }
        Value::Object(o) => {
            if let Some(x) = o.remove(old) {
                o.entry(new.to_string()).or_insert(x);
            }
            o.values_mut().for_each(|x| rename_id(x, old, new));
        }
        _ => {}
    }
}

/// The catalog's ids that are new to the player: never seen, and not a listing that moved (the
/// catalog's `replaced`, old id to new) from one already seen. `seen` keeps every id it has been
/// given, so a listing that leaves the catalog for a while isn't news again when it comes back.
fn new_listings(cat: &Value, seen: &mut Vec<String>, ids: &[String]) -> Vec<String> {
    let known: std::collections::HashSet<&str> = seen.iter().map(String::as_str).collect();
    let moved: std::collections::HashSet<&str> = cat.get("replaced").and_then(Value::as_object).into_iter().flatten().filter(|(old, _)| known.contains(old.as_str())).filter_map(|(_, new)| new.as_str()).collect();
    let new: Vec<String> = ids.iter().filter(|i| !known.contains(i.as_str()) && !moved.contains(i.as_str())).cloned().collect();
    let unseen: Vec<String> = ids.iter().filter(|i| !known.contains(i.as_str())).cloned().collect();
    seen.extend(unseen);
    new
}

/// The list asked for again in the background: new recomps for games the player owns are noted and
/// the window is told ("catalog-fresh"). Nothing when the site can't be reached.
pub(crate) async fn catalog_in_background(app: &AppHandle) {
    let st = app.state::<App>();
    if let Ok(f) = catalog::catalog_refresh(&st.http, &st.dir).await {
        if !f.offline {
            note_new_apps(app, &st, &f.data);
            let _ = app.emit("catalog-fresh", ());
        }
    }
    // The plugin list is read with the catalog, not on a timer of its own, when the player lets the
    // launcher check for updates. On a task of its own: saves waiting to go up (back_online) don't
    // wait for a plugin's download.
    if st.lib.lock().unwrap().settings.check_updates {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { get_plugins::in_background(&app).await });
    }
}

/// After a fresh catalog: tell the player about new recomps for games they own.
pub(crate) fn note_new_apps(app: &AppHandle, st: &App, cat: &Value) {
    // The player's own (added by link) aren't news.
    let ids: Vec<String> = cat.get("apps").and_then(Value::as_array).map(|a| a.iter().filter(|x| !x.get("custom").and_then(Value::as_bool).unwrap_or(false)).filter_map(|x| x.get("id")?.as_str().map(str::to_string)).collect()).unwrap_or_default();
    if ids.is_empty() {
        return;
    }
    let (first_time, new_ids, notify, notify_owned, found, news, out_now, installed, proton) = {
        let mut l = st.lib.lock().unwrap();
        let first = l.seen_apps.is_empty();
        let new_ids = new_listings(cat, &mut l.seen_apps, &ids);
        let news = followed_news(cat, &mut l, &new_ids, first);
        let saved: Vec<String> = l.settings.ui.get("saved").and_then(Value::as_object).map(|o| o.keys().cloned().collect()).unwrap_or_default();
        let out_now = saved_out_now(cat, &saved, &l.seen_soon);
        l.seen_soon = soon_ids(cat);
        (first, new_ids, l.settings.notify, l.settings.notify_owned, l.roms.clone(), news, out_now, by_id(&l), l.settings.proton)
    };
    st.save();
    if notify {
        for (title, body, id) in &news {
            ingame::notify(app, title, body);
            let _ = app.emit("followed", id);
        }
        // Saved while it was Coming Soon (its Save button): now it can be installed.
        for id in &out_now {
            if let Some(a) = catalog::app(cat, id) {
                ingame::notify(app, &format!("{} is out", str_of(a, "name")), "A game you saved can be installed now. It's in your Library.");
            }
        }
    }
    // New recomps for games in the player's ROM folders: their own switch, off by default.
    if first_time || new_ids.is_empty() || !notify || !notify_owned {
        return;
    }
    let types = CopyTypes::new(&installed, proton);
    let owned = roms::match_catalog(cat, &found, &|a, r| types.takes(a, r));
    let fresh: Vec<&Value> = new_ids.iter().filter(|i| owned.contains_key(*i)).filter_map(|id| catalog::app(cat, id)).collect();
    if let Some((title, body)) = owned_news(&fresh) {
        ingame::notify(app, &title, &body);
    }
    for a in &fresh {
        let _ = app.emit("new-recomp", str_of(a, "id"));
    }
}

/// The one notification for new recomps of games the player owns: several at once (a big ROM
/// collection, or a catalog that grew a lot) are one notification, not one each.
fn owned_news(fresh: &[&Value]) -> Option<(String, String)> {
    match fresh {
        [] => None,
        [a] => Some(("New recomp for a game you own".into(), format!("{} is out, and you already have {}.", str_of(a, "name"), str_of(a, "game")))),
        [a, rest @ ..] => Some((format!("{} new recomps for games you own", fresh.len()), format!("{} and {} more are out.", str_of(a, "name"), rest.len()))),
    }
}

/// The catalog's Coming Soon recomps (not the player's own, added by link).
fn soon_ids(cat: &Value) -> Vec<String> {
    let apps = cat.get("apps").and_then(Value::as_array).into_iter().flatten();
    let soon = apps.filter(|a| a.get("soon").and_then(Value::as_bool).unwrap_or(false) && !a.get("custom").and_then(Value::as_bool).unwrap_or(false));
    soon.filter_map(|a| a.get("id")?.as_str().map(str::to_string)).collect()
}

/// Saved games that were Coming Soon in the last catalog and are out in this one: each is told about
/// once, as the next catalog no longer has it as Coming Soon. One that left the catalog isn't out.
fn saved_out_now(cat: &Value, saved: &[String], was_soon: &[String]) -> Vec<String> {
    let soon_now = soon_ids(cat);
    let listed = |id: &str| catalog::app(cat, id).is_some();
    saved.iter().filter(|id| was_soon.contains(id) && !soon_now.contains(id) && listed(id)).cloned().collect()
}

/// Developers the player follows (Settings: ui.follow): a new recomp of theirs, or a new version of
/// one, is worth a notification. Each version is told about once.
fn followed_news(cat: &Value, l: &mut Library, new_ids: &[String], first_time: bool) -> Vec<(String, String, String)> {
    let follow: Vec<String> = l.settings.ui.get("follow").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
    let mut out = Vec::new();
    if follow.is_empty() {
        return out;
    }
    let devs: HashMap<String, String> = cat.get("developers").and_then(Value::as_array).map(|a| a.iter().filter_map(|d| Some((d.get("slug")?.as_str()?.to_string(), d.get("name").and_then(Value::as_str).unwrap_or("").to_string()))).collect()).unwrap_or_default();
    for a in cat.get("apps").and_then(Value::as_array).into_iter().flatten() {
        let (Some(id), Some(dev)) = (a.get("id").and_then(Value::as_str), a.get("dev").and_then(Value::as_str)) else { continue };
        if !follow.iter().any(|f| f == dev) {
            continue;
        }
        let version = str_of(a, "version").to_string();
        let who = devs.get(dev).filter(|n| !n.is_empty()).cloned().unwrap_or_else(|| dev.to_string());
        let before = l.seen_versions.insert(id.to_string(), version.clone());
        if first_time || l.installed.contains_key(id) {
            continue;
        }
        if new_ids.iter().any(|n| n == id) {
            out.push((format!("New from {who}"), format!("{} is out.", str_of(a, "name")), id.to_string()));
        } else if let Some(b) = before.filter(|b| !b.is_empty() && *b != version && !version.is_empty()) {
            let _ = b;
            out.push((format!("New from {who}"), format!("{} {} is out.", str_of(a, "name"), version), id.to_string()));
        }
    }
    out.truncate(4);
    out
}

// ---------- shortcuts and Steam ----------

/// What a game's shortcut is made of: its name, icon, and the program it starts straight away
/// (None: through the launcher, the default).
struct ShortcutParts {
    name: String,
    icon: Option<PathBuf>,
    direct: Option<(PathBuf, Vec<String>)>,
}

async fn shortcut_parts(st: &App, id: &str) -> Res<ShortcutParts> {
    let g = installed_or_game(st, id)?;
    // The player's icon (Customize) or the list's, else the game's program.
    let icon = game_art(st, id, &g).await.icon;
    let name = shown_name(st, id, &g).await;
    let direct = shortcut_program(st, id, &g);
    Ok(ShortcutParts { name, icon, direct })
}

/// The program a new shortcut starts by itself. None, the default: it goes through the launcher, so
/// the game gets its setup check, cloud saves, play time and shader. Settings can make shortcuts
/// direct, for front ends like RetroBat.
fn shortcut_program(st: &App, id: &str, g: &Installed) -> Option<(PathBuf, Vec<String>)> {
    let direct_on = st.lib.lock().unwrap().settings.ui.get("shortcut_direct").and_then(Value::as_bool).unwrap_or(false);
    // One game of several always goes through the launcher (it picks the game, and counts its time).
    if !direct_on || game_of(st, id).is_some() {
        return None;
    }
    direct_start(st, id, g)
}

fn make_shortcut(id: &str, p: &ShortcutParts, menu: bool, menu_too: bool) -> Result<Vec<shortcuts::Made>, Error> {
    let direct = p.direct.as_ref().map(|(e, a)| (e.as_path(), a.as_slice()));
    shortcuts::desktop_shortcut(id, &p.name, p.icon.as_deref(), direct, menu, menu_too)
}

#[tauri::command]
async fn desktop_shortcut(st: State<'_, App>, id: String, menu: Option<bool>) -> Res<String> {
    let parts = shortcut_parts(&st, &id).await?;
    let made = make_shortcut(&id, &parts, menu.unwrap_or(false), true)?;
    // Kept, so uninstalling takes it away again (and only it).
    st.lib.lock().unwrap().note_shortcuts(&id, &made);
    st.save();
    Ok(made.first().map(|m| m.file.to_string_lossy().into_owned()).unwrap_or_default())
}

/// Switching completely to another version of a game: the shortcuts the launcher made for the
/// old one (desktop, app menu) become the new one's, in the same places. Only the ones it made:
/// the records #692 keeps. The new ones are made before the old ones go (shortcuts::move_made).
/// -> how many the new one has now.
#[tauri::command]
async fn move_shortcuts(st: State<'_, App>, from: String, to: String) -> Res<usize> {
    let old = st.lib.lock().unwrap().shortcuts_to_move(&from).ok_or_else(|| Error::Msg(GAMES_SHORTCUTS_STAY.into()))?;
    if old.is_empty() {
        return Ok(0);
    }
    let parts = shortcut_parts(&st, &to).await?;
    let to2 = to.clone();
    // Shortcut folders can be slow (a synced desktop): not on the async workers.
    let moved = tokio::task::spawn_blocking(move || shortcuts::move_made(&old, &to2, |menu| make_shortcut(&to2, &parts, menu, false)))
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
    let all_gone = st.lib.lock().unwrap().note_moved_shortcuts(&from, &to, &moved.new, &moved.left);
    st.save();
    trail::note(format!("Shortcuts: {} of {from}'s moved to {to}, {} left", moved.new.len(), moved.left.len()));
    // An old one still there would point at a version that's gone if its uninstall can't delete
    // it either: the old version stays, and the next start tries the ones left again.
    if !all_gone {
        return Err(Error::Msg(format!("SHORTCUTS_LEFT|{OLD_SHORTCUTS_STAY}")));
    }
    Ok(moved.new.len())
}

const GAMES_SHORTCUTS_STAY: &str = "The launcher made shortcuts for its games, and those can't move to another version.";
const OLD_SHORTCUTS_STAY: &str = "Some of the old version's shortcuts couldn't be deleted.";

/// Switching completely: the play time of the version switched from (kept when it was
/// uninstalled) counts for the new one, as Move to It keeps it for a replaced listing.
#[tauri::command]
fn take_play_time(st: State<'_, App>, from: String, to: String) -> Res<()> {
    let moved = st.lib.lock().unwrap().take_play_history(&from, &to);
    if moved {
        st.save();
        trail::note(format!("Play time of {from} now counts for {to}"));
    }
    Ok(())
}

/// A game leaves the Library: so do the shortcuts the launcher made for it (and for its games),
/// which can't start it any more. Only those: never one its own installer or the player made.
/// `files_stay`: the game's files are still there, so a shortcut straight to its program still
/// starts it and stays.
fn leave_library(st: &App, id: &str, files_stay: bool) {
    let made = {
        let mut l = st.lib.lock().unwrap();
        l.forget(id);
        l.take_shortcuts(id)
    };
    st.save();
    let n = shortcuts::remove_made(&made, files_stay);
    if n > 0 {
        trail::note(format!("Uninstall {id}: {n} of the launcher's shortcuts taken away"));
    }
}

/// The program Play starts for a game whose developer doesn't say what starts it: the one the
/// launcher picked (or the player did), relative to the game's folder or, for a game an earlier
/// launcher's installer support put somewhere else, absolute. RecompLauncher plays recomps that come
/// as portable files: a download that's only an installer or setup program is never run unless the
/// player picked it themselves.
pub(crate) fn own_program(g: &Installed) -> Res<PathBuf> {
    // A setup the launcher left as the program (an earlier one, on the release's own installer) is
    // refused; the player's own pick is theirs, whatever it's called.
    let players_pick = g.exe_rules == u8::MAX;
    let setup_picked = !players_pick && g.exe.as_ref().is_some_and(|e| !e.is_absolute() && install::looks_like_setup(e));
    let only_an_installer = g.exe.is_none() && install::find_installer(&g.path).is_some();
    if setup_picked || only_an_installer {
        return Err(Error::Msg("This release is an installer. Run its setup from Open Its Folder, then choose the game's program with Set Game Executable.".into()));
    }
    g.exe.clone().ok_or_else(|| Error::Msg("PICK_EXE|The launcher couldn't tell which program starts the game.".into()))
}

/// Set up, or for one that carries several games, any of them: its own menu starts that one, and
/// the player may never want the others.
fn something_set_up(st: &App, id: &str, g: &Installed) -> bool {
    if plays_as_set_up(st, id, g, None) {
        return true;
    }
    let all = games_of(st, id, g);
    all.iter().any(|game| plays_as_set_up(st, id, g, Some((game, &all))))
}

/// What a shortcut straight to the game runs: its program and arguments, as the launcher would start
/// it. None when only the launcher can start it for now: not set up yet, its copy still to pick or
/// put in place, or settings it takes from the environment, or a download that's only an installer.
fn direct_start(st: &App, id: &str, g: &Installed) -> Option<(PathBuf, Vec<String>)> {
    // A setup step still to run, or a build from another release or setup: Play sets it up first,
    // and a shortcut straight to the program would start the game without it. Same answer as a
    // Steam entry (steam_sync::ready).
    if !something_set_up(st, id, g) {
        return None;
    }
    let prof = profile_of(st, id, g);
    let dev_start = prof.as_ref().map(|p| p.start.is_some()).unwrap_or(false);
    // Set Up by You, or a program the player picked: Play starts the player's program (own_plan)
    // and nothing of the profile, so the shortcut does too.
    let road = own_road(st, id, g);
    let own_road = road.is_some();
    let picked = road.flatten();
    let own_start = own_road || !dev_start;
    if own_start {
        repick::look_again(st, id, g);
    }
    let fresh = st.lib.lock().unwrap().installed.get(id).cloned();
    let g = fresh.as_ref().unwrap_or(g);
    if own_start && own_program(g).is_err() {
        return None;
    }
    let (exe, mut args) = match &prof {
        _ if own_road => {
            // A copy chosen in Easy Setup before it was skipped still goes in a variable at Play
            // (files.how "env"): only the launcher can pass it.
            let by_env = prof.as_ref().is_some_and(|p| p.start.as_ref().is_some_and(|s| s.env.values().any(|v| v.contains("{game}"))) && p.main_input().is_some_and(|m| inputs::picked(g, &m.id).is_some()));
            if by_env {
                return None;
            }
            own_plan(g, picked.as_deref()).ok()??
        }
        Some(p) if p.start.is_some() => {
            if p.start.as_ref().map(|s| !s.env.is_empty()).unwrap_or(false) {
                return None;
            }
            // Started as it is: the copy it reads has to be there already, and placed.
            let copy = inputs::main_path(p, g);
            if p.start_uses_game() && copy.is_none() || !p.missing_after_place(&g.path).is_empty() {
                return None;
            }
            p.command_for(&g.path, copy.as_deref(), &g.picks, is_windows_build(g))?
        }
        Some(p) => (g.path.join(g.exe.as_ref()?), p.setting_args(&g.path, &g.picks)),
        None => (g.path.join(g.exe.as_ref()?), vec![]),
    };
    if !exe.is_file() {
        return None;
    }
    // A Windows game on Linux: only the launcher starts it through Proton, with its prefix and saves.
    if proton::needed_for(&exe) {
        return None;
    }
    // A shortcut can only carry arguments: variables or a wrapper command in the launch options need the launcher.
    let player = launch_options::parse(&g.args).ok()?;
    if !player.env.is_empty() || !player.wrapper.is_empty() {
        return None;
    }
    args.extend(player.args);
    Some((exe, args))
}

/// The game's own name for shortcuts and Steam ("NBA Street Vol. 2", not the recomp's name).
async fn game_name(st: &App, id: &str, fallback: &str) -> String {
    let cat = catalog::catalog(&st.http, &st.dir, false).await.map(|f| f.data).unwrap_or(Value::Null);
    catalog::app(&cat, id).map(|a| str_of(a, "game").trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| fallback.to_string())
}

async fn fetch_bytes(http: &reqwest::Client, url: &str) -> Vec<u8> {
    if url.is_empty() {
        return vec![];
    }
    let full = if url.starts_with("http") { url.to_string() } else { format!("{}{}", catalog::base(), url) };
    match net::send(http.get(&full).timeout(net::LONGER), &full, true).await {
        Ok(r) if r.status().is_success() => r.bytes().await.map(|b| b.to_vec()).unwrap_or_default(),
        _ => vec![],
    }
}

fn ext_of(url: &str) -> &'static str {
    if url.to_lowercase().contains(".png") {
        "png"
    } else {
        "jpg"
    }
}

/// A game's pictures for Steam and shortcuts: the player's own from Customize first, else the
/// list's. Each is (bytes, extension); empty when there's none.
struct GameArt {
    cover: (Vec<u8>, &'static str),
    hero: (Vec<u8>, &'static str),
    logo: (Vec<u8>, &'static str),
    /// The website's wide picture (920x430, the game's title in it). Empty when the player picked
    /// their own background or logo: Steam's wide picture is made from theirs then.
    grid: (Vec<u8>, &'static str),
    /// A picture file for the game's icon (an .ico on Windows when there is one).
    icon: Option<PathBuf>,
}

/// The catalog entry a game's pictures come from: its own, or for one game of several the recomp's
/// with that game's own pictures over it.
async fn art_entry(st: &App, id: &str, pk: Option<&GamePick>) -> Value {
    let cat = catalog::catalog(&st.http, &st.dir, false).await.map(|f| f.data).unwrap_or(Value::Null);
    match pk {
        Some(pk) => games::with_game_art(catalog::app(&cat, &pk.recomp).unwrap_or(&Value::Null), &pk.game),
        None => catalog::app(&cat, id).cloned().unwrap_or(Value::Null),
    }
}

/// A game's name and pictures from what's on this PC, with no question to the site: for the window a
/// slow start shows.
pub(crate) fn name_and_art_here(st: &App, id: &str) -> (String, start_wait::Art) {
    let Ok(g) = installed_or_game(st, id) else { return (String::new(), Default::default()) };
    let pick = game_of(st, id);
    let cat = cached_catalog(st);
    let entry = catalog::app(&cat, pick.as_ref().map_or(id, |p| p.recomp.as_str())).unwrap_or(&Value::Null);
    let art = pick.as_ref().map_or_else(|| entry.clone(), |p| games::with_game_art(entry, &p.game));
    let game_only = game_names_on(st);
    let web = ["hero", "cover", "logo"].map(|kind| catalog::art_url(&art, kind, game_only));
    // The player's own pictures are the recomp's, not one of its games'.
    let own = if pick.is_some() { [None; 3] } else { [g.hero_file.as_ref(), g.cover_file.as_ref(), g.logo_file.as_ref()] };
    let found = start_wait::art_here(&st.dir.join("cache/img"), own, web);
    let typed = st.lib.lock().unwrap().settings.ui.get("names").and_then(|n| n.get(id)).and_then(Value::as_str).map(str::trim).filter(|n| !n.is_empty()).map(String::from);
    let games_name = Some(str_of(entry, "game").trim().to_string()).filter(|n| game_only && !n.is_empty());
    let name = typed.or(pick.map(|p| p.game.name)).or(games_name).unwrap_or(g.name);
    (name, found)
}

/// Show Game Names: recomps show their game's pictures, not their project's (catalog::art_url).
fn game_names_on(st: &App) -> bool {
    st.lib.lock().unwrap().settings.ui.get("game_names").and_then(Value::as_bool).unwrap_or(false)
}

/// Whether an installed recomp, or one game of a pack (`pk`), shows only its game's pictures: with Show
/// Game Names on, unless it's a pack, which keeps its project's (as ui/app.js catalogArt).
fn game_art_only(st: &App, id: &str, g: &Installed, pk: Option<&GamePick>) -> bool {
    game_names_on(st) && (pk.is_some() || !games::is_pack(&games_of(st, id, g)))
}

/// The catalog's icon for a game, kept in the covers folder: the file its desktop shortcut and Steam
/// entry point at. Fetched again when the picture it should be changes (Show Game Names, a new one
/// from the website) and written over in place, so those shortcuts change with it. One that can't
/// be fetched stays as it was.
async fn list_icon(st: &App, id: &str, url: &str) -> Option<PathBuf> {
    let covers = st.dir.join("covers");
    let file = covers.join(format!("{}-icon-list.png", folder_name(id)));
    let from = file.with_extension("from");
    let kept = std::fs::read_to_string(&from).unwrap_or_default();
    if file.is_file() && kept == url {
        return Some(file);
    }
    let b = fetch_bytes(&st.http, url).await;
    if crate::media::mime(&b) == "image/png" {
        let _ = std::fs::create_dir_all(&covers);
        let _ = std::fs::write(&file, &b);
        let _ = std::fs::write(file.with_extension("ico"), art::ico_from_png(&b));
        let _ = std::fs::write(&from, url);
    } else if !b.is_empty() {
        // Not a picture shortcuts can use: the other set's old one would be wrong, the program's is not.
        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_file(file.with_extension("ico"));
        let _ = std::fs::remove_file(&from);
    }
    Some(file).filter(|f| f.is_file())
}

async fn game_art(st: &App, id: &str, g: &Installed) -> GameArt {
    // One game of several: its own pictures from the catalog, else the recomp's. The player's own
    // (Customize) are the recomp's, so they're left for the recomp.
    let sel = game_of(st, id);
    let a = art_entry(st, id, sel.as_ref()).await;
    let game_only = game_art_only(st, id, g, sel.as_ref());
    let url = |kind: &str| catalog::art_url(&a, kind, game_only).to_string();
    let plain;
    let g = match &sel {
        Some(_) => {
            plain = Installed { cover_file: None, hero_file: None, logo_file: None, icon_file: None, ..g.clone() };
            &plain
        }
        None => g,
    };
    async fn pick(st: &App, own: Option<&PathBuf>, url: &str) -> (Vec<u8>, &'static str) {
        if let Some(f) = own.filter(|f| f.is_file()) {
            let ext = if f.extension().map(|e| e.eq_ignore_ascii_case("png")).unwrap_or(false) { "png" } else { "jpg" };
            return (std::fs::read(f).unwrap_or_default(), ext);
        }
        (fetch_bytes(&st.http, url).await, ext_of(url))
    }
    let cover = pick(st, g.cover_file.as_ref(), &url("cover")).await;
    let hero = pick(st, g.hero_file.as_ref(), &url("hero")).await;
    let logo = pick(st, g.logo_file.as_ref(), &url("logo")).await;
    let own_look = g.hero_file.iter().chain(&g.logo_file).any(|f| f.is_file());
    let grid = if own_look { (vec![], "jpg") } else { pick(st, None, &url("grid")).await };
    // The icon: the player's, else the list's (kept in the covers folder), else (Windows) the
    // game's program.
    let mut icon = g.icon_file.clone().filter(|f| f.is_file());
    let icon_url = url("icon");
    if icon.is_none() && !icon_url.is_empty() {
        icon = list_icon(st, id, &icon_url).await;
    }
    let icon = match icon {
        Some(p) if cfg!(windows) => Some(Some(p.with_extension("ico")).filter(|i| i.is_file()).unwrap_or(p)),
        Some(p) => Some(p),
        None if cfg!(windows) => g.exe.as_ref().map(|e| g.path.join(e)),
        None => None,
    };
    GameArt { cover, hero, logo, grid, icon }
}

/// Steam's wide picture (920x430): the background filled to that shape, with the logo on it when
/// there is one. The background as it is when it can't be read.
fn wide_capsule(hero: &[u8], logo: &[u8]) -> Option<Vec<u8>> {
    use image::GenericImageView;
    let base = image::load_from_memory(hero).ok()?;
    let mut base = base.resize_to_fill(920, 430, image::imageops::FilterType::Triangle).to_rgba8();
    if let Ok(l) = image::load_from_memory(logo) {
        let (lw, lh) = l.dimensions();
        if lw > 0 && lh > 0 {
            let k = (920.0 * 0.62 / lw as f32).min(430.0 * 0.55 / lh as f32);
            let l = l.resize((lw as f32 * k).max(1.0) as u32, (lh as f32 * k).max(1.0) as u32, image::imageops::FilterType::Triangle).to_rgba8();
            let (x, y) = ((920 - l.width() as i64) / 2, (430 - l.height() as i64) / 2);
            image::imageops::overlay(&mut base, &l, x, y);
        }
    }
    let rgb = image::DynamicImage::ImageRgba8(base).to_rgb8();
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90).encode_image(&rgb).ok()?;
    Some(out)
}

/// Steam's wide picture (920x430): the website's Grid picture when there is one Steam can show,
/// else one made from the background and logo, else the background as it is.
fn steam_wide(grid: &(Vec<u8>, &'static str), hero: &(Vec<u8>, &'static str), logo: &[u8]) -> (Vec<u8>, &'static str) {
    match crate::media::mime(&grid.0) {
        "image/jpeg" => return (grid.0.clone(), "jpg"),
        "image/png" => return (grid.0.clone(), "png"),
        _ => {}
    }
    wide_capsule(&hero.0, logo).map(|b| (b, "jpg")).unwrap_or_else(|| hero.clone())
}

/// The name for Steam and shortcuts: the player's own (Rename), else the game's, else the recomp's.
async fn shown_name(st: &App, id: &str, g: &Installed) -> String {
    let own = st.lib.lock().unwrap().settings.ui.get("names").and_then(|n| n.get(id)).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    match own {
        Some(n) => n,
        None => match game_of(st, id) {
            Some(pk) => pk.game.name,
            None => game_name(st, id, &g.name).await,
        },
    }
}

/// An installed recomp, or the recomp one of its games is part of.
fn installed_or_game(st: &App, id: &str) -> Res<Installed> {
    let g = st.lib.lock().unwrap().installed.get(id).cloned();
    g.or_else(|| game_of(st, id).map(|p| p.g)).ok_or_else(|| Error::Msg("It isn't installed.".into()))
}

/// A game's pictures for Steam's grid folder, as (suffix, bytes, extension), and its icon file.
/// The player's own pictures (Customize) when they have them, else the list's.
async fn steam_art(st: &App, id: &str, g: &Installed) -> (Vec<(&'static str, Vec<u8>, &'static str)>, String) {
    let ga = game_art(st, id, g).await;
    let wide = steam_wide(&ga.grid, &ga.hero, &ga.logo.0);
    let icon = ga.icon.as_ref().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    let art = vec![("p", ga.cover.0, ga.cover.1), ("_hero", ga.hero.0, ga.hero.1), ("", wide.0, wide.1), ("_logo", ga.logo.0, ga.logo.1)];
    (art, icon)
}

/// Settings → Show Game Names changed which set of pictures recomps show: the desktop shortcuts and
/// Steam entries already made get the new set too. A desktop shortcut points at the game's icon
/// file, which list_icon writes over in place; Steam's pictures are written again in its grid
/// folders. How many Steam entries changed.
#[tauri::command]
async fn refresh_shortcut_art(st: State<'_, App>) -> Res<usize> {
    let installed: Vec<(String, Installed)> = st.lib.lock().unwrap().installed.iter().map(|(k, g)| (k.clone(), g.clone())).collect();
    let mut ids = vec![];
    for (rid, g) in &installed {
        ids.push((rid.clone(), g));
        ids.extend(games_of(&st, rid, g).iter().map(|x| (games::full(rid, &x.id), g)));
    }
    for (id, g) in &ids {
        // Only the games with a kept icon: the ones a shortcut or Steam entry was made for.
        let kept = st.dir.join("covers").join(format!("{}-icon-list.png", folder_name(id)));
        if !kept.is_file() {
            continue;
        }
        let sel = game_of(&st, id);
        let a = art_entry(&st, id, sel.as_ref()).await;
        let url = catalog::art_url(&a, "icon", game_art_only(&st, id, g, sel.as_ref()));
        if !url.is_empty() {
            list_icon(&st, id, url).await;
        }
    }
    Ok(steam_sync::refresh_art(&st).await)
}

/// Add the game to Steam. If Steam is open and `restart` is false, nothing changes and the answer
/// is "steam_running", so the window can ask first; with `restart`, Steam is closed, the game
/// added, and Steam started again.
#[tauri::command]
async fn add_to_steam(st: State<'_, App>, id: String, restart: bool) -> Res<String> {
    let steam = shortcuts::steam_dir().ok_or_else(|| Error::Msg("Steam isn't installed on this PC.".into()))?;
    let g = installed_or_game(&st, &id)?;
    let was_running = shortcuts::steam_running();
    if was_running {
        if let Some(why) = shortcuts::cant_restart_steam() {
            return Err(Error::Msg(why.into()));
        }
    }
    if was_running && !restart {
        return Ok("steam_running".into());
    }
    let (art, icon) = steam_art(&st, &id, &g).await;
    if was_running {
        if let Some(why) = shortcuts::cant_restart_steam() {
            return Err(Error::Msg(why.into()));
        }
        trail::note(format!("Add to Steam ({id}): closing Steam"));
        shortcuts::close_steam(&steam).await.inspect_err(|e| trail::note(format!("Add to Steam: {e}")))?;
    }
    let name = shown_name(&st, &id, &g).await;
    let want = steam_sync::want_for(&st.dir, &id, &name);
    let n = steam_sync::add_game(&steam, &st.dir, &want, art, icon).await.inspect_err(|e| trail::note(format!("Add to Steam ({id}): {e}")))?;
    trail::note(format!("Add to Steam ({id}): written for {n} account(s) in {}{}", dirs::home_dir().and_then(|h| steam.strip_prefix(h).ok().map(|r| format!("~/{}", r.display()))).unwrap_or_else(|| steam.display().to_string()), if was_running { "" } else { " (Steam was closed)" }));
    if was_running {
        shortcuts::start_steam(&steam);
    }
    Ok(format!("added:{n}"))
}

/// RecompLauncher itself in Steam, starting in Big Picture mode. Same Steam-is-open handling as a
/// game.
#[tauri::command]
async fn launcher_to_steam(st: State<'_, App>, restart: bool) -> Res<String> {
    let steam = shortcuts::steam_dir().ok_or_else(|| Error::Msg("Steam isn't installed on this PC.".into()))?;
    let was_running = shortcuts::steam_running();
    if was_running {
        if let Some(why) = shortcuts::cant_restart_steam() {
            return Err(Error::Msg(why.into()));
        }
    }
    if was_running && !restart {
        return Ok("steam_running".into());
    }
    let _ = &st;
    // Its own art in Steam's library: poster, banner, wide header and logo.
    let art = vec![
        ("p", include_bytes!("../steam-art/poster.jpg").to_vec(), "jpg"),
        ("_hero", include_bytes!("../steam-art/hero.jpg").to_vec(), "jpg"),
        ("", include_bytes!("../steam-art/header.jpg").to_vec(), "jpg"),
        ("_logo", include_bytes!("../steam-art/logo.png").to_vec(), "png"),
    ];
    if was_running {
        if let Some(why) = shortcuts::cant_restart_steam() {
            return Err(Error::Msg(why.into()));
        }
        trail::note("Add to Steam (launcher): closing Steam");
        shortcuts::close_steam(&steam).await.inspect_err(|e| trail::note(format!("Add to Steam: {e}")))?;
    }
    let n = shortcuts::launcher_to_steam(&steam, &art)?;
    trail::note(format!("Add to Steam (launcher): written for {n} account(s)"));
    if was_running {
        shortcuts::start_steam(&steam);
    }
    Ok(format!("added:{n}"))
}

/// A recomp's README from its GitHub, for its page: kept on disk for a day, and the copy on disk
/// when GitHub can't be reached. None when the repo has none.
#[tauri::command]
async fn repo_readme(st: State<'_, App>, repo: String) -> Res<Option<String>> {
    // GitHub's README, or a Forgejo project's from its own server. A GitLab or SourceForge project
    // shows the catalog's description instead.
    let fj = catalog::is_forgejo(&repo) && catalog::repo_ok(&repo);
    if catalog::site_only(&repo) && !fj {
        return Ok(None);
    }
    let ok = fj || (repo.split('/').count() == 2 && !repo.contains("..") && repo.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c)));
    if !ok {
        return Ok(None);
    }
    let file = st.dir.join("cache/readme").join(format!("{}.md", repo.replace(':', "_").replace('/', "__")));
    let age = std::fs::metadata(&file).and_then(|m| m.modified()).ok().and_then(|m| m.elapsed().ok()).map(|d| d.as_secs());
    let disk = || std::fs::read_to_string(&file).ok();
    if age.map(|a| a < 24 * 3600).unwrap_or(false) {
        return Ok(disk().filter(|t| !t.is_empty()));
    }
    let text = if fj {
        catalog::forgejo_readme(&st.http, &repo).await
    } else {
        let got = st
            .http
            .get(format!("https://api.github.com/repos/{repo}/readme"))
            .header("Accept", "application/vnd.github.raw")
            .timeout(std::time::Duration::from_secs(20))
            .send()
            .await;
        match got {
            Ok(r) if r.status() == reqwest::StatusCode::NOT_FOUND => Some(String::new()),
            Ok(r) if r.status().is_success() => r.text().await.ok(),
            _ => None,
        }
    };
    match text {
        Some(mut t) => {
            if t.len() > 200_000 {
                let mut cut = 200_000;
                while !t.is_char_boundary(cut) {
                    cut -= 1;
                }
                t.truncate(cut);
            }
            let _ = std::fs::create_dir_all(file.parent().unwrap());
            let _ = std::fs::write(&file, &t);
            Ok(Some(t).filter(|t| !t.is_empty()))
        }
        None => Ok(disk().filter(|t| !t.is_empty())),
    }
}

/// Microsoft's Visual C++ runtime (x64), which almost every Windows recomp needs: its official
/// installer downloaded from Microsoft and run with its own small progress window. "installed",
/// "restart" (Windows wants a restart to finish) or an error.
#[tauri::command]
async fn install_vcredist(st: State<'_, App>) -> Res<String> {
    #[cfg(not(windows))]
    {
        let _ = &st;
        Err(Error::Msg("The Visual C++ runtime is for Windows.".into()))
    }
    #[cfg(windows)]
    {
        trail::note("Visual C++ runtime: getting Microsoft's installer");
        let r = st
            .http
            .get("https://aka.ms/vs/17/release/vc_redist.x64.exe")
            .timeout(std::time::Duration::from_secs(300))
            .send()
            .await
            .map_err(|e| Error::Msg(format!("Couldn't download the Visual C++ runtime: {e}")))?;
        // Only from Microsoft, wherever the short link leads.
        let host = r.url().host_str().unwrap_or("").to_ascii_lowercase();
        if !(host.ends_with(".microsoft.com") || host == "microsoft.com") || !r.status().is_success() {
            return Err(Error::Msg("Microsoft's download didn't answer as expected. Try again later, or get it from microsoft.com.".into()));
        }
        let bytes = r.bytes().await.map_err(|e| Error::Msg(format!("Couldn't download the Visual C++ runtime: {e}")))?;
        if bytes.len() < 1 << 20 || &bytes[..2] != b"MZ" {
            return Err(Error::Msg("Microsoft's download didn't answer as expected. Try again later, or get it from microsoft.com.".into()));
        }
        let dir = st.dir.join("cache");
        let _ = std::fs::create_dir_all(&dir);
        let file = dir.join("vc_redist.x64.exe");
        std::fs::write(&file, &bytes)?;
        let f2 = file.clone();
        let code = tokio::task::spawn_blocking(move || -> Result<Option<i32>, Error> {
            let args = "/install /passive /norestart";
            let admin = |f: &Path| -> Result<Option<i32>, Error> {
                match win::run_as_admin(f, args, f.parent().unwrap_or(Path::new("."))) {
                    Ok(h) => Ok(h.wait()),
                    // 1223: the player said No when Windows asked.
                    Err(e) if e.raw_os_error() == Some(1223) => Ok(Some(1223)),
                    Err(e) => Err(Error::Msg(format!("Windows didn't start the installer: {e}"))),
                }
            };
            let mut c = std::process::Command::new(&f2);
            c.args(args.split(' '));
            match c.spawn() {
                // 5: Windows didn't let it install without asking first. Asked once, the way
                // Windows asks (the player presses Yes).
                Ok(mut child) => match child.wait().ok().and_then(|s| s.code()) {
                    Some(5) => {
                        trail::note("Visual C++ runtime: the installer needs Windows' permission; asking");
                        admin(&f2)
                    }
                    other => Ok(other),
                },
                Err(e) if e.raw_os_error() == Some(740) => admin(&f2),
                Err(e) => Err(Error::Msg(format!("Couldn't start the installer: {e}"))),
            }
        })
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
        let _ = std::fs::remove_file(&file);
        trail::note(format!("Visual C++ runtime: installer closed with {code:?}"));
        match code {
            Some(5) | Some(1223) => Err(Error::Msg("Windows needs your permission to install it. Press the button again and choose Yes when Windows asks.".into())),
            Some(0) => Ok("installed".into()),
            // 1638: it's already there (this one or a newer one): what's missing is something else.
            Some(1638) => Ok("already".into()),
            Some(3010) | Some(1641) => Ok("restart".into()),
            Some(1602) => Err(Error::Msg("The installer was cancelled.".into())),
            _ => Err(Error::Msg("The Visual C++ installer didn't finish. Run it from microsoft.com to see why.".into())),
        }
    }
}

/// GE-Proton, for Windows recomps on Linux (and for Steam's own games too): the newest one from
/// its GitHub. Progress comes as "ge_progress".
#[tauri::command]
async fn ge_proton_install(app: AppHandle, st: State<'_, App>) -> Res<String> {
    let cancel = Arc::new(AtomicBool::new(false));
    let a = app.clone();
    let report = move |p: install::Progress| {
        let _ = a.emit("ge_progress", &p);
    };
    trail::note("GE-Proton: getting the newest");
    let tag = proton::install_ge(&st.http, &st.dir.join("cache"), cancel, &report).await.inspect_err(|e| trail::note(format!("GE-Proton: {e}")))?;
    trail::note(format!("GE-Proton: {tag} in place"));
    Ok(tag)
}

/// What Windows recomps start through on this PC now: its name, and whether it's a GE-Proton.
#[tauri::command(async)]
fn proton_now() -> Value {
    let name = proton::runner().map(|r| r.name());
    let ge = name.as_deref().map(|n| proton::rank(n).0 == 2).unwrap_or(false);
    json!({ "runner": name, "ge": ge, "umu_broken": proton::umu_broken_runtime().is_some() })
}

/// NVIDIA DLSS (nvidia.dlss): fetches the shared file now (Easy Setup's row, Try Again), with its
/// progress as "dlss" events. A failure never stops setup: the game plays without it.
#[tauri::command]
async fn dlss_fetch(app: AppHandle, st: State<'_, App>) -> Res<String> {
    if !dlss::applies(&st.dir) {
        return Err(Error::Msg(dlss::FAILED.into()));
    }
    let a = app.clone();
    let path = dlss::ensure(&st.http, &st.dir, &move |done, total| {
        let _ = a.emit("dlss", json!({ "done": done, "total": total }));
    })
    .await
    .map_err(Error::Msg)?;
    let _ = app.emit("dlss", json!({ "ready": true }));
    Ok(path.to_string_lossy().into())
}

/// Turns DLSS off (or back on) for one game. Off: the game's own managed copy goes now.
#[tauri::command(async)]
fn dlss_set(st: State<'_, App>, id: String, input: String, on: bool) -> Res<()> {
    let id = recomp_of(&st, &id);
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    if on {
        g.runtime_off.remove(&input);
    } else {
        g.runtime_off.insert(input.clone());
        if let Some(rel) = g.input_staged.remove(&input) {
            let target = g.path.join(&rel);
            if inputs::relative(&rel) && target.is_file() {
                let _ = std::fs::remove_file(target);
            }
            g.input_stamps.remove(&input);
        }
    }
    st.save_held(&l)?;
    Ok(())
}

/// Settings: whether DLSS applies here and the shared file is kept, and removing it (every game
/// using it plays without it until it's downloaded again when one next needs it).
#[tauri::command(async)]
fn dlss_state(st: State<'_, App>) -> Value {
    json!({ "applies": dlss::applies(&st.dir), "have": dlss::current(&st.dir).is_some() })
}

#[tauri::command(async)]
fn dlss_remove(st: State<'_, App>) -> Res<()> {
    dlss::remove(&st.dir).map_err(Error::Msg)
}

/// Settings → Your PC: put umu-run's incomplete Steam runtime right (it downloads again).
#[tauri::command(async)]
fn umu_repair() -> Res<String> {
    proton::umu_repair().map_err(Error::Msg)
}

// ---------- playing ----------

/// A shell script run through bash (or sh where there's no bash).
fn shell_script(exe: &Path) -> tokio::process::Command {
    let bash = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).any(|d| d.join("bash").is_file())).unwrap_or(false);
    let mut c = tokio::process::Command::new(if bash { "bash" } else { "sh" });
    c.arg(exe);
    c
}

/// A text file to start that doesn't say what runs it (no "#!" line): a shell script, then. Not a
/// program (ELF), and not one that names its own interpreter.
fn headless_script(exe: &Path) -> bool {
    use std::io::Read;
    let mut head = [0u8; 512];
    let n = std::fs::File::open(exe).and_then(|mut f| f.read(&mut head)).unwrap_or(0);
    let head = &head[..n];
    n > 0 && !head.starts_with(b"\x7fELF") && !head.starts_with(b"#!") && !head.contains(&0)
}

/// A Windows start script (.bat, .cmd) that only starts one program in the game's folder: that
/// program and the arguments it's given. None for anything more (a loop, a choice, several steps).
fn bat_target(script: &Path) -> Option<(PathBuf, Vec<String>)> {
    let low = script.extension()?.to_string_lossy().to_ascii_lowercase();
    if low != "bat" && low != "cmd" {
        return None;
    }
    let dir = script.parent()?;
    let text = std::fs::read(script).ok().filter(|b| b.len() < 16_000).map(|b| String::from_utf8_lossy(&b).to_string())?;
    let mut found = None;
    for line in text.lines().map(str::trim) {
        let l = line.trim_start_matches('@');
        let w = l.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
        if l.is_empty() || l.starts_with("::") || ["rem", "echo", "title", "popd", "setlocal", "endlocal", "exit", "pause", "chcp", "cls"].contains(&w.as_str()) {
            continue;
        }
        // Into the script's own folder only ("cd /d %~dp0"); into another folder, the program
        // after it is somewhere else: not a plain start script.
        if w == "cd" || w == "pushd" || w.starts_with("cd/") || w.starts_with("cd\\") {
            let to: String = l[w.len()..].trim().trim_start_matches("/d").trim().trim_matches('"').to_string();
            if to.is_empty() || to.eq_ignore_ascii_case("%~dp0") || to == "." {
                continue;
            }
            return None;
        }
        // Output sent somewhere, or a second command on the line: more than a start.
        if l.contains(['>', '<', '|', '&']) {
            return None;
        }
        // Anything that decides or repeats: not a plain start script.
        if ["if", "for", "goto", "call", "set", "choice"].contains(&w.as_str()) || l.starts_with(':') || found.is_some() {
            return None;
        }
        // "start "" Game.exe" or "start /wait Game.exe": the program after it.
        let mut parts = split_args(l);
        if parts.first().map(|p| p.eq_ignore_ascii_case("start")).unwrap_or(false) {
            parts.remove(0);
            while parts.first().map(|p| p.starts_with('/') || p.is_empty()).unwrap_or(false) {
                parts.remove(0);
            }
        }
        let prog = parts.first()?.replace("%~dp0", "").replace("%cd%", "").replace('\\', "/");
        if !prog.to_ascii_lowercase().ends_with(".exe") {
            return None;
        }
        let path = dir.join(prog.trim_start_matches("./").trim_start_matches('/'));
        if prog.contains("..") || prog.contains(':') || !path.is_file() || !path.starts_with(dir) {
            return None;
        }
        // The script's folder (%~dp0) as the real folder; %* (what the script was given) dropped;
        // any other variable can't be known here.
        let here = format!("{}{}", dir.display(), std::path::MAIN_SEPARATOR);
        let mut args = vec![];
        for a in &parts[1..] {
            if a == "%*" {
                continue;
            }
            let a = a.replace("%~dp0", &here);
            if a.contains('%') {
                return None;
            }
            args.push(a);
        }
        found = Some((path, args));
    }
    found
}

/// A line of numbers a game prints about how it's running (frame times, shader and pipeline
/// counts): "shader libraries missing (left to a worker)" there is a count, not something it needs.
/// Lowercased already.
fn stats_line(l: &str) -> bool {
    const WORDS: [&str; 12] = ["vk_pipeline", "frametime", "fast links", "lookups", "pipelines swapped", "cache hits", "shader cache", "fps", "frames in", " ms,", "telemetry", "[stats]"];
    WORDS.iter().any(|w| l.contains(w))
}

/// A line from what runs a game on Linux, not from the game: Proton and its fixes, umu, Wine,
/// Steam's runtime, and the loader skipping Steam's 32-bit overlay ("ProtonFixes WARN: Game title
/// not found in CSV", "Proton: Error: unable to use parent for game drive"). Never the reason a
/// game didn't start. Takes a lowercased line.
fn runtime_line(l: &str) -> bool {
    const WORDS: [&str; 10] = ["protonfixes", "proton:", "umu-launcher", "umu:", "pressure-vessel", "steam-runtime", "steamrt", "gameoverlayrenderer", "wine: ", "fsync:"];
    WORDS.iter().any(|w| l.contains(w)) || (l.contains("ld.so: object") && l.contains("ignored"))
}

// Games being started right now, so a second Play while the first is still on its way does nothing.
static STARTING: Mutex<Vec<String>> = Mutex::new(Vec::new());
struct Starting(String);
impl Drop for Starting {
    fn drop(&mut self) {
        STARTING.lock().unwrap().retain(|x| x != &self.0);
    }
}
/// Marks the game as on its way, or None when it's starting or running already. Refused while a
/// mod goes in or comes out (an automatic update, say): that changes the files the game reads as it
/// starts. Asked once the mark is on: a mod that takes its turn from now on sees it (mods_blocked),
/// and one that took it already is seen here.
fn mark_starting(st: &App, id: &str) -> Res<Option<Starting>> {
    let starting = {
        let mut s = STARTING.lock().unwrap();
        if s.iter().any(|x| x == id) || st.running.lock().unwrap().contains_key(id) {
            return Ok(None);
        }
        s.push(id.to_string());
        Starting(id.to_string())
    };
    if mods_busy_under(id) {
        return Err(Error::Msg(MODS_BUSY.into()));
    }
    Ok(Some(starting))
}
// Each start of a game has its own number. When it closes, it only tidies up after itself: Play
// pressed again while the last one is still closing must not lose the new one.
static RUNS: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);
static RUN_NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Where a Play from a shortcut came from: Steam's launch context, handed over on Linux, and the
/// copy Steam started on Windows, which starts the program itself (see play_host).
#[derive(Default)]
struct PlayFrom {
    steam: Option<sysenv::SteamLaunch>,
    host: Option<play_host::Host>,
}

impl PlayFrom {
    fn handoff(args: &[String]) -> PlayFrom {
        PlayFrom { steam: sysenv::steam_launch_from_args(args), host: play_host::Host::from_args(args) }
    }
}

/// A start from the tray: the same start as a shortcut's, so it gets the launcher's mode now too.
pub(crate) fn start_game(app: &AppHandle, id: &str) -> Res<()> {
    start_game_from_shortcut(app, id, &PlayFrom::default())
}

/// The launcher is in Big Picture mode, or is starting in it. Set at startup, then by the page each
/// time it goes in or out (prepare_tv_mode, leave_tv_mode). BIG_PICTURE is only the last Play's.
static LAUNCHER_IN_TV: AtomicBool = AtomicBool::new(false);

/// Big Picture at start, as the launcher decides it for itself: `--desktop` wins, then Big Picture
/// at start or `--bigpicture`, and only once setup is done (the first-run setup is in a window).
fn launcher_starts_in_tv(args: &[String], start_in_tv: bool, setup_done: bool) -> bool {
    let desktop = args.iter().any(|a| a == "--desktop");
    let asked = start_in_tv || args.iter().any(|a| a == "--bigpicture");
    let tv = !desktop && asked && setup_done;
    LAUNCHER_IN_TV.store(tv, Ordering::Relaxed);
    tv
}

fn launcher_in_tv(on: bool) {
    LAUNCHER_IN_TV.store(on, Ordering::Relaxed);
}

/// A game started from a shortcut, a desktop shortcut, a second launch (`--play`) or the tray gets
/// the mode the launcher is in now, as Play does, and not the mode the last Play left behind.
fn shortcut_start_in_tv() -> bool {
    LAUNCHER_IN_TV.load(Ordering::Relaxed)
}

/// Games whose shortcut was pressed and that haven't started yet: the cloud save is looked at first,
/// which waits while the last session's save goes up.
static SHORTCUT_STARTS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// One of those, from the press until its game runs or the window says why it doesn't.
struct ShortcutStart(AppHandle, String);

impl ShortcutStart {
    /// None when the game is on its way already: a shortcut pressed twice starts it once.
    fn new(app: &AppHandle, id: &str) -> Option<Self> {
        let mut starts = SHORTCUT_STARTS.lock().unwrap();
        if starts.iter().any(|x| x == id) {
            return None;
        }
        starts.push(id.to_string());
        Some(Self(app.clone(), id.to_string()))
    }

    /// Cancelled: its shortcut can be pressed again, while the launcher stays until this is dropped.
    fn free(&mut self) {
        let mut starts = SHORTCUT_STARTS.lock().unwrap();
        if let Some(x) = starts.iter_mut().find(|x| **x == self.1) {
            x.clear();
        }
        self.1.clear();
    }
}

impl Drop for ShortcutStart {
    fn drop(&mut self) {
        let mut starts = SHORTCUT_STARTS.lock().unwrap();
        if let Some(at) = starts.iter().position(|x| *x == self.1) {
            starts.remove(at);
        }
        drop(starts);
        close_after_shortcut(&self.0);
    }
}

/// A shortcut's game, from the press until it runs: the launcher that was open and the one the
/// shortcut started go the same way. The window opens only when there's something to say.
async fn play_shortcut(app: AppHandle, id: String, from: PlayFrom) {
    let rid = recomp_of(&app.state::<App>(), &id);
    let Some(mut start) = ShortcutStart::new(&app, &rid) else { return };
    // Pressed again with the game open: it's there already, so nothing opens over it.
    if app.state::<App>().running.lock().unwrap().contains_key(&rid) {
        return;
    }
    if options_first(&app, &rid) {
        return;
    }
    let ready = async {
        ready_look(&app, &rid).await;
        cloud::sync_quiet(&app, &id).await
    };
    let cancel = start_wait::Cancel::new();
    let open = || if window_away(&app) { start_wait::open(&app, &id, &cancel) } else { None };
    let Some(sync) = start_wait::watched(ready, start_wait::SLOW, &cancel, cloud::writing_a_save, open, start_wait::close).await else {
        trail::note(format!("{id}: its shortcut's start was cancelled"));
        // Before its shortcut can be pressed again: written later, it would end that start's wait too.
        note_cancelled(&app.state::<App>().dir, &rid);
        start.free();
        cloud::settled().await;
        return;
    };
    if let Err(e) = sync.and_then(|()| start_game_from_shortcut(&app, &id, &from)) {
        let why = e.to_string();
        // The game as it was asked for, so one of several opens on its own page.
        if is_not_set_up(&why) {
            return play_in_window(&app, &id);
        }
        show_main(&app);
        tell_when_ready(&app, why).await;
    }
}

/// Play's answer for a game that isn't set up (not_set_up): the window can do something about it,
/// not only say it.
fn is_not_set_up(why: &str) -> bool {
    ["NEED_COPY|", "NEED_REBUILD|", "NEED_BUILD|"].iter().any(|tag| why.starts_with(tag))
}

/// Tells the process that waits for this game (wait_for_play) that it isn't coming.
fn note_cancelled(dir: &Path, id: &str) {
    let file = cancelled_file(dir, id);
    let _ = file.parent().map(std::fs::create_dir_all);
    let _ = std::fs::write(file, b"");
}

fn cancelled_file(dir: &Path, id: &str) -> PathBuf {
    dir.join("playing").join(format!("{}.cancelled", library::folder_name(id)))
}

/// The player cancelled this game's start after `since`. An older cancel is another start's.
fn cancelled_since(dir: &Path, id: &str, since: std::time::SystemTime) -> bool {
    std::fs::metadata(cancelled_file(dir, id)).and_then(|m| m.modified()).is_ok_and(|at| at >= since)
}

/// The launcher's own window can't tell the player anything now: closed, in the tray or minimized.
fn window_away(app: &AppHandle) -> bool {
    app.state::<App>().headless.load(Ordering::Relaxed) || AWAY.load(Ordering::Relaxed)
}

/// Started from a shortcut with no window: once no game runs and none is on its way, the launcher's
/// job is done and it closes. A shortcut pressed again while the last save goes up is on its way:
/// closing then would lose that start.
fn close_after_shortcut(app: &AppHandle) {
    let st = app.state::<App>();
    // The starts first: a game runs before its start is over, so one that goes from the one to the
    // other in between is still seen.
    let starts = SHORTCUT_STARTS.lock().unwrap().len();
    let games = st.running.lock().unwrap().len();
    if shortcut_job_done(st.headless.load(Ordering::Relaxed), games, starts) {
        app.exit(0);
    }
}

fn shortcut_job_done(headless: bool, games_running: usize, starts_on_their_way: usize) -> bool {
    headless && games_running == 0 && starts_on_their_way == 0
}

fn start_game_from_shortcut(app: &AppHandle, id: &str, from: &PlayFrom) -> Res<()> {
    let big_picture = shortcut_start_in_tv();
    // As play() does, so what reads the last start's mode (the problem report, an update) agrees.
    BIG_PICTURE.store(big_picture, Ordering::Relaxed);
    let monitor = if big_picture { big_picture_game_monitor(app) } else { None };
    start_game_with_monitor_context(app, id, from, big_picture, monitor)
}

/// The monitor a game started in Big Picture mode goes to: the one Big Picture uses (Windows).
#[cfg(windows)]
fn big_picture_game_monitor(app: &AppHandle) -> Option<display::MonitorInfo> {
    let preference = app.state::<App>().lib.lock().unwrap().settings.tv_monitor.clone();
    let monitors = display::enumerate_monitors(app);
    let target = display::resolve_target_monitor(&monitors, Some(&preference));
    if target.is_none() {
        trail::note("Big Picture game monitor targeting skipped: no monitor was available");
    }
    target
}

#[cfg(not(windows))]
fn big_picture_game_monitor(_app: &AppHandle) -> Option<display::MonitorInfo> {
    None
}

/// Wraps a game command with a prefix command from launch options (e.g. `gamemoderun %command%`).
fn wrap_command(cmd: tokio::process::Command, wrapper: &[String]) -> tokio::process::Command {
    let Some((prog, wrap_args)) = wrapper.split_first() else {
        return cmd;
    };
    let inner = cmd.as_std();
    let mut wrapped = tokio::process::Command::new(prog);
    wrapped.args(wrap_args).arg(inner.get_program()).args(inner.get_args());
    for (k, v) in inner.get_envs() {
        match v {
            Some(v) => wrapped.env(k, v),
            None => wrapped.env_remove(k),
        };
    }
    wrapped
}

/// Why the launch options' wrapper didn't start, named instead of the game, which never got to run:
/// a code, the wrapper and, for what has no text of its own, the system's words. The window says it
/// in the player's language (wrapperSaid in app.js).
fn wrapper_error(e: &std::io::Error, cmd: &std::process::Command) -> Error {
    let wrapper = cmd.get_program().to_string_lossy();
    if is_blocked(e) {
        return Error::Msg(format!("WRAPPER_BLOCKED|{wrapper}"));
    }
    if e.kind() == std::io::ErrorKind::NotFound && !wrapper_found(cmd) {
        return Error::Msg(format!("WRAPPER_MISSING|{wrapper}"));
    }
    if is_unsigned_block(e) {
        return Error::Msg(format!("WRAPPER_UNSIGNED|{wrapper}"));
    }
    match e.raw_os_error() {
        Some(1455) if cfg!(windows) => Error::Msg(format!("WRAPPER_MEMORY|{wrapper}")),
        Some(5) if cfg!(windows) => Error::Msg(format!("WRAPPER_DENIED|{wrapper}")),
        _ => Error::Msg(format!("WRAPPER_FAILED|{wrapper}|{e}")),
    }
}

/// Whether the wrapper's file is there, where the system looks for it. A script whose "#!" program is
/// missing gives "not found" too, and then installing the wrapper wouldn't help.
fn wrapper_found(cmd: &std::process::Command) -> bool {
    let program = Path::new(cmd.get_program());
    if program.components().count() > 1 {
        return cmd.get_current_dir().unwrap_or(Path::new("")).join(program).is_file();
    }
    // A PATH set for the game is the one the wrapper is looked up in.
    let own_path = cmd.get_envs().find(|(k, _)| k.eq_ignore_ascii_case("PATH")).and_then(|(_, v)| v.map(|v| v.to_os_string()));
    let path = own_path.or_else(|| std::env::var_os("PATH")).unwrap_or_default();
    std::env::split_paths(&path).any(|d| d.join(program).is_file())
}

/// The game's program started: by the copy a Steam shortcut started when it waits to (so Steam's
/// overlay and Steam Input reach the game), else here.
fn spawn_game(cmd: &mut tokio::process::Command, host: Option<&play_host::Host>, output: Option<&Path>, id: &str) -> std::io::Result<play_host::Game> {
    #[cfg(windows)]
    if let Some(h) = host {
        match play_host::start_through(h, cmd.as_std(), output) {
            Ok(g) => {
                trail::note(format!("Play {id}: started by the copy Steam started, for Steam's overlay and Steam Input"));
                return Ok(g);
            }
            Err(Some(e)) => return Err(e),
            Err(None) => trail::note(format!("Play {id}: the copy Steam started can't be reached, so it starts here")),
        }
    }
    let _ = (host, output, id);
    cmd.spawn().map(play_host::Game::Own)
}

/// Whether the launcher's window steps aside for a game (minimized while it plays, brought back when
/// it closes): in Big Picture mode, or when the player asks for it (While Playing). Never for a start
/// from a shortcut with no window (headless): there's no window to step aside, and bringing one back
/// would keep the launcher open after the game, when its job is done.
fn steps_aside(big_picture: bool, minimize: bool, headless: bool) -> bool {
    (big_picture || minimize) && !headless
}

#[cfg(test)]
mod steps_aside_tests {
    use super::*;

    #[test]
    fn a_shortcut_start_with_no_window_leaves_the_launcher_closed_after_the_game() {
        // Big Picture at start, or While Playing on: the launcher has no window to bring back.
        assert!(!steps_aside(true, false, true));
        assert!(!steps_aside(false, true, true));
    }

    #[test]
    fn a_shortcut_pressed_while_the_last_save_goes_up_keeps_the_launcher_open() {
        assert!(!shortcut_job_done(true, 0, 1));
    }

    #[test]
    fn the_launcher_closes_after_the_shortcuts_game() {
        assert!(shortcut_job_done(true, 0, 0));
    }

    #[test]
    fn a_launcher_with_its_window_open_stays_after_the_shortcuts_game() {
        assert!(!shortcut_job_done(false, 0, 0));
    }

    /// Steam shows the game as running until the process it started ends.
    #[test]
    fn the_process_waiting_for_the_game_hears_that_its_start_was_cancelled() {
        let dir = std::env::temp_dir().join(format!("rl-cancelled-{}", std::process::id()));
        let pressed = std::time::SystemTime::now() - std::time::Duration::from_secs(5);
        assert!(!cancelled_since(&dir, "example-game", pressed));
        note_cancelled(&dir, "example-game");
        assert!(cancelled_since(&dir, "example-game", pressed));
        assert!(!cancelled_since(&dir, "other-game", pressed));
        let pressed_again = std::time::SystemTime::now() + std::time::Duration::from_secs(5);
        assert!(!cancelled_since(&dir, "example-game", pressed_again));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_open_launcher_still_steps_aside_for_the_game() {
        assert!(steps_aside(true, false, false));
        assert!(steps_aside(false, true, false));
        assert!(!steps_aside(false, false, false));
    }
}

fn start_game_with_monitor_context(
    app: &AppHandle,
    id: &str,
    from: &PlayFrom,
    big_picture: bool,
    target_monitor: Option<display::MonitorInfo>,
) -> Res<()> {
    let st = app.state::<App>();
    // One game of a recomp that carries several: the recomp starts, with that game's options.
    let mut pick = game_of(&st, id);
    // An edition that isn't the one the player plays (a shortcut made before Change Edition): the
    // one they play.
    let mut full_id = id.to_string();
    // A release that is one game in several editions, by its own id (a shortcut or link made before
    // it had editions): the edition played, else its first, as the window's Play does.
    if pick.is_none() {
        if let Some(now) = release_edition(&st, id) {
            pick = game_of(&st, &now);
            full_id = now;
        }
    }
    if let Some(shown) = pick.as_ref().filter(|p| games::is_edition(&p.all, &p.game.id)).and_then(|p| edition_shown(&p.g, &p.all, games::lead(&p.game))) {
        let now = games::full(&pick.as_ref().unwrap().recomp, &shown);
        if now != full_id {
            pick = game_of(&st, &now);
            full_id = now;
        }
    }
    let id: &str = pick.as_ref().map(|p| p.recomp.as_str()).unwrap_or(id);
    read_screen(app);
    if let Some(why) = files_busy(&st, id) {
        return Err(Error::Msg(why.into()));
    }
    let Some(_starting) = mark_starting(&st, id)? else { return Ok(()) };
    let g = in_plain_folder(&st, id)?;
    // Skip Easy Setup: the program the player picked (Game Executable), or else the release's own,
    // with its launch options. The setup file's command line is for its own program, so neither
    // gets it, and nothing of Easy Setup is asked for.
    let road = own_road(&st, id, &g);
    let skipped = matches!(road, Some(None));
    let own_road = road.is_some();
    let picked = road.flatten();
    if let Some(mine) = picked.as_ref() {
        trail::note(format!("Play {id}: the program the player picked ({}), not its setup file's", mine.display()));
    }
    if skipped {
        trail::note(format!("Play {id}: Easy Setup skipped, it starts as its own setup leaves it"));
    }
    // A recomp the launcher knows how to set up: the player's copy goes where the game reads it,
    // and the game starts straight away instead of its own launcher.
    let whole = if own_road { None } else { profile_of(&st, id, &g) };
    // One game of several: only its inputs, and its own saves when it has them.
    let prof = whole.clone().map(|mut p| {
        if let Some(pk) = &pick {
            games::scope(&mut p, &pk.game, &pk.all);
        }
        p
    });
    if let Some(p) = prof.as_ref().filter(|p| !p.inputs.is_empty()) {
        inputs::validate(p).map_err(Error::Msg)?;
        // Set up, or why not: the answer the game's page shows. It comes before its settings are
        // written: the settings file often lives in the folder it built (hookshot_options.ini), and
        // writing it would make a missing build folder look present again. What the player picked
        // stays as it is: the setup that opens builds again from their files.
        let sub = pick.as_ref().map(|pk| pk.game.id.as_str());
        let status = game_status(&st, &g, p, sub);
        if !status.ready {
            trail::note(format!("Play {id}: not set up ({}) {}", status.reason, status.detail));
            return Err(not_set_up(&status));
        }
        if status.reason == "built" {
            trail::note(format!("Play {id}: its build is already on this PC, no copy needed"));
        }
        // Built: the files it no longer reads may be gone (Free Up Space), and aren't placed.
        let rows = inputs::rows(p, &g, &st.dir).map_err(Error::Msg)?;
        let now = without_freed(p, &rows);
        let mut staged = g.clone();
        inputs::stage(&now, &mut staged, &st.dir).map_err(Error::Msg)?;
        // DLSS wanted but not fetched yet (setup ran offline, or it was removed): fetched in the
        // background for next time. This start goes on without it.
        if p.inputs.iter().any(|i| i.role == "runtime" && !g.runtime_off.contains(&i.id)) && dlss::current(&st.dir).is_none() {
            let a = app.clone();
            tauri::async_runtime::spawn(async move {
                let st = a.state::<App>();
                let _ = dlss::ensure(&st.http, &st.dir, &|_, _| {}).await;
            });
        }
    }
    // The program the launcher picks, looked at again when its rules or the catalog's profile
    // changed. (A developer's own profile says what starts the game.)
    if picked.is_none() && !prof.as_ref().map(|p| p.start.is_some()).unwrap_or(false) {
        repick::look_again(&st, id, &g);
    }
    let g = st.lib.lock().unwrap().installed.get(id).cloned().unwrap_or(g);
    // A download that's only an installer is said as that further down (own_program), skipped or not.
    if skipped && g.exe.is_none() && install::find_installer(&g.path).is_none() {
        return Err(Error::Msg("Easy Setup is skipped for this game, and it doesn't have a program to start yet. Pick it with Set Game Executable in its Manage menu.".into()));
    }
    // Settings on Match My Screen: the monitor's size now, when the monitor changed since it was
    // last written (a size picked in the game's own menu stays otherwise).
    let monitor = screen_now().map(|(w, h)| format!("{w}x{h}")).unwrap_or_default();
    if let (Some(p), false, false) = (prof.as_ref(), g.screen_fit.is_empty(), monitor.is_empty() || monitor == g.screen_size) {
        for k in p.follow_screen(&g.path, &g.screen_fit) {
            trail::note(&format!("Settings: {k} set to this screen ({monitor})"));
        }
        if let Some(x) = st.lib.lock().unwrap().installed.get_mut(id) {
            x.screen_size = monitor.clone();
        }
        st.save();
    }
    let mut args: Vec<String> = vec![];
    let mut game_env: Vec<(String, String)> = vec![];
    note_pad();
    let planned = match &prof {
        _ if own_road => {
            // A game whose profile hands the copy over in a variable (files.how "env"): a copy
            // chosen in Easy Setup before it was skipped still goes in it. Otherwise the game
            // would start with nothing and say its data was not found.
            let p = profile_of(&st, id, &g);
            let by_env = p.as_ref().and_then(|p| p.start.as_ref()).is_some_and(|s| s.env.values().any(|v| v.contains("{game}")));
            let copy = p.as_ref().and_then(|p| inputs::picked(&g, p.main_input()?.id.as_str()));
            if let (Some(c), Some(p)) = (copy, p.filter(|_| by_env)) {
                game_env = p.env_vars(&g.path, Some(&c));
                trail::note(format!("Play {id}: Easy Setup skipped, its copy still goes in {}", game_env.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(", ")));
            }
            own_plan(&g, picked.as_deref())?
        }
        Some(p) if p.start.is_some() => {
            // (Set up: checked above, before anything was written.)
            let copy = inputs::main_path(p, &g);
            p.prepare(&g.path, copy.as_deref()).map_err(|e| Error::Msg(format!("Couldn't write its settings: {e}")))?;
            p.place(&g.path, copy.as_deref()).map_err(|e| Error::Msg(format!("Couldn't put your copy of the game where it reads it: {e}")))?;
            // Everything the game reads has to be there now; if not, the copy picked isn't the
            // right folder (the files are one level down, or it's a different disc): pick again.
            let mut missing = p.missing_after_place(&g.path);
            // The files a level or two down in the folder picked (the folder around them, or one
            // named after the game's ID): that inner folder is the copy, so the game isn't asked
            // for again and again.
            let main = p.main_input().cloned().unwrap_or_default();
            if let (Some(c), false) = (copy.as_deref(), missing.is_empty()) {
                let want: Vec<String> = main.contains.iter().filter(|x| !x.contains(['*', '/', '\\'])).map(|x| x.to_lowercase()).collect();
                if let Some(inner) = folder_with(c, &want, 3) {
                    trail::note(format!("Play {id}: the game's files are in {}, one level down", inner.display()));
                    if let Some(x) = st.lib.lock().unwrap().installed.get_mut(id) {
                        x.setup_inputs.insert(main.id.clone(), inner.clone());
                    }
                    st.save();
                    p.place(&g.path, Some(inner.as_path())).map_err(|e| Error::Msg(format!("Couldn't put your copy of the game where it reads it: {e}")))?;
                    missing = p.missing_after_place(&g.path);
                }
            }
            if copy.is_some() && !missing.is_empty() {
                trail::note(format!("Play {id}: still missing after placing the copy: {}", missing.join(", ")));
                // What wasn't in it goes along, so the setup can say which files to look for.
                return Err(Error::Msg(format!("NEED_COPY|{}|{}", main.label, missing.join(", "))));
            }
            // Its other files that go in a folder of its own (its update, say): put there too.
            place_others(p, &g)?;
            game_env = p.env_vars(&g.path, copy.as_deref());
            // Its program under another name than the profile's (a Linux build): the one the game
            // starts with, still given the copy and the rest of the profile's command line.
            p.command_for(&g.path, copy.as_deref(), &g.picks, is_windows_build(&g)).or_else(|| {
                let e = g.exe.as_ref().map(|e| g.path.join(e)).filter(|e| e.is_file())?;
                trail::note(format!("Play {id}: the profile's program isn't here, its arguments go to {}", e.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()));
                Some((e, p.args_for(&g.path, copy.as_deref(), &g.picks)))
            })
        }
        // Settings only: the program starts as usual, with the settings on the command line.
        Some(p) => {
            p.prepare(&g.path, None).map_err(|e| Error::Msg(format!("Couldn't write its settings: {e}")))?;
            args = p.setting_args(&g.path, &g.picks);
            None
        }
        _ => None,
    };
    // The program picked for this one start (held Play): as it is, no settings on its command line.
    let once = ONCE_EXE.lock().unwrap().as_mut().and_then(|m| m.remove(id));
    let picked_once = once.is_some();
    let planned = match once {
        Some(rel) => Some((g.path.join(rel), vec![])),
        None => planned,
    };
    let (exe, exe_rel) = match planned {
        Some((exe, a)) => {
            args = a;
            let rel = exe.strip_prefix(&g.path).map(Path::to_path_buf).unwrap_or(exe.clone());
            (exe, rel)
        }
        None => {
            let exe_rel = own_program(&g)?;
            (g.path.join(&exe_rel), exe_rel)
        }
    };
    if !exe.is_file() {
        return Err(Error::Msg(format!("{} is missing. Reinstall the game, or pick its program in the game's settings.", exe_rel.display())));
    }
    // Troubleshoot's Clean Start: this once, without the player's launch options and Look.
    let clean = {
        let mut c = CLEAN_START.lock().unwrap();
        let had = c.iter().any(|x| x == id);
        c.retain(|x| x != id);
        had
    };
    // The game picked in a recomp that carries several: its options come after the recomp's own.
    if let Some(pk) = pick.as_ref().filter(|_| !picked_once) {
        args.extend(picked_game_args(&pk.game, &g, prof.as_ref(), &exe, own_road));
    }
    // The player's launch options: their arguments go last, their variables are set after everyone
    // else's below, so what they typed wins.
    let player = if clean { launch_options::Options::default() } else { launch_options::parse(&g.args).map_err(|_| Error::Msg(launch_options::UNREADABLE.into()))? };
    args.extend(player.args.iter().cloned());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(m) = std::fs::metadata(&exe) {
            if m.permissions().mode() & 0o100 == 0 {
                let _ = std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(m.permissions().mode() | 0o755));
            }
        }
    }
    let cwd = exe.parent().map(Path::to_path_buf).unwrap_or(g.path.clone());
    let shown = exe_rel.display().to_string();
    // A Python game: Python has to be here before anything is put in place for this start.
    let python = if exe.extension().is_some_and(|e| e.eq_ignore_ascii_case("py")) {
        Some(python_here().ok_or_else(|| Error::Msg(format!("NEED_PYTHON|{shown}")))?)
    } else {
        None
    };
    // The player's look: ReShade where the game will load it, for this start only.
    let mut look_route: Option<&'static str> = None;
    let look_run = match if clean { Ok(None) } else { look_plan(&st, id, &g, prof.as_ref(), &exe) } {
        Ok(Some((look, lines, api))) => {
            // A game that can go either way: the way in that last worked for it.
            let (api, route) = looks::route_for(&st.dir, id, api);
            // "only": a game with one way in, looked at after the run all the same (did ReShade start?).
            look_route = if cfg!(windows) { Some(route.unwrap_or("only")) } else { None };
            match if cfg!(windows) { looks::prepare(&st.dir, id, &exe, look, g.look_amount, lines, api) } else { looks::prepare_vkbasalt(&st.dir, id, look, g.look_amount, lines) } {
                Ok(r) => Some(r),
                Err(e) => {
                    let _ = app.emit("toast", &e);
                    ingame::notify(app, "The shader is off this time", &e);
                    None
                }
            }
        }
        Ok(None) => {
            looks::tidy(&st.dir, id);
            None
        }
        Err(e) => {
            looks::tidy(&st.dir, id);
            if let Some(e) = e {
                let _ = app.emit("toast", &e);
            }
            None
        }
    };
    // Games that don't say where they save: what's in the likely places now, to see what changes.
    // A Mac app picked as the program (Game.app): the program inside it, as its Info.plist names it.
    let exe = if assets::os_now() == "macos" && macos::is_bundle(&exe) {
        match macos::bundle_executable(&exe, assets::arch_now()) {
            Some(inner) => inner,
            None => return Err(Error::Msg(format!("{} doesn't have a program this Mac can run. It may be built for another processor.", exe.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()))),
        }
    } else {
        exe
    };
    // The release's own menu picks the game: its saves, play time and achievements aren't the
    // pressed tile's.
    let menu = pick.as_ref().is_some_and(|p| picked_in_menu(&p.all, &p.game, own_road));
    if menu {
        trail::note(format!("Play {id}: its own menu picks the game, so the session is the release's, and every game's saves are copied after it"));
    }
    let save_ids = match pick.as_ref() {
        Some(p) => session_saves(id, &p.all, Some(&p.game), menu),
        None => session_saves(id, &[], None, false),
    };
    // The same program already open outside the launcher (started by hand, or still closing):
    // a second copy fights the first over its files (a first-run build fails to link, saves clash).
    if already_open(&exe) {
        let name = exe.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        return Err(Error::Msg(format!("{name} is already open. Close it (or wait for it to finish closing), then press Play.")));
    }
    // A Windows script (.cmd, .bat) on Linux: the build's own Linux start script beside it when it
    // has one (a profile written for Windows names Launcher.cmd; the Linux build has launcher.sh).
    let exe = if !cfg!(windows) && matches!(exe.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).as_deref(), Some("cmd" | "bat")) { linux_twin(&exe).unwrap_or(exe) } else { exe };
    // A Windows script that only starts the game's program (Play.bat: "Game.exe --flag"): on Linux
    // that program goes through Proton itself, with the script's arguments. A script through
    // Proton's own launcher doesn't always start.
    let exe = match (!cfg!(windows)).then(|| bat_target(&exe)).flatten() {
        Some((target, mut first)) => {
            trail::note(format!("Play {id}: {} starts {}; that goes through Proton itself", exe.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), target.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()));
            first.append(&mut args);
            args = first;
            target
        }
        None => exe,
    };
    // A Python script starts through its interpreter.
    let ext = exe.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    // On Linux every game plays from a plain folder (its AppImage was unpacked when it came in, or
    // at the top of this start): an AppImage is never run, even one picked for a single start.
    if cfg!(target_os = "linux") && ext == "appimage" {
        trail::note(format!("Play {id}: {} is an AppImage, which the launcher doesn't run", exe.display()));
        return Err(Error::Msg(APPIMAGE_NOT_RUN.into()));
    }
    let mut cmd = match ext.as_str() {
        // Windows' py launcher, else a python found on the PATH (found above).
        "py" if python.is_some() => {
            let (py, args) = python.clone().unwrap_or_default();
            let mut c = tokio::process::Command::new(py);
            c.args(args).arg(&exe);
            c
        }
        // A shell script on Linux (it may have lost its run permission in the zip). Through bash:
        // most start scripts use bash's own syntax, which plain sh (dash on many systems) can't read.
        // The same for a start script without a "#!" line (or an extension): Linux won't run one
        // on its own ("Exec format error").
        "sh" if !cfg!(windows) => shell_script(&exe),
        // A Windows script (.bat, .cmd) has no "#!" line either, but it's for Windows' own command
        // prompt: it goes through Proton below, never the shell.
        _ if !cfg!(windows) && !matches!(ext.as_str(), "exe" | "cmd" | "bat" | "flatpak") && headless_script(&exe) => {
            trail::note(format!("Play {id}: a start script without a #! line, through the shell"));
            shell_script(&exe)
        }
        // A Flatpak bundle: Linux can't run the file itself. Installed for this user the first
        // time (with what it needs from Flathub), then started through Flatpak.
        "flatpak" if !cfg!(windows) => {
            if flatpak::host_flatpak_blocked() {
                return Err(Error::Msg("This build comes as a Flatpak, and the RecompLauncher Flatpak is not allowed to install it. Allow it with: flatpak override --user --talk-name=org.freedesktop.Flatpak com.recomplauncher.RecompLauncher.".into()));
            }
            if !flatpak::available() {
                return Err(Error::Msg("This build comes as a Flatpak, and Flatpak isn't on this PC. Install Flatpak from your system's software center.".into()));
            }
            let app_id = flatpak::app_id(&exe).ok_or_else(|| Error::Msg("This Flatpak file doesn't say which app it holds, so it can't be installed. Tell its developer.".into()))?;
            if !flatpak::installed(&app_id) {
                trail::note(format!("Play {id}: installing its Flatpak ({app_id})"));
                let _ = app.emit("note", "Installing its Flatpak for the first time. It can take a few minutes; the game starts when it's done.");
                if let Err(e) = flatpak::install(&exe) {
                    trail::note(format!("Play {id}: its Flatpak didn't install: {e}"));
                    return Err(Error::Msg(format!("Flatpak couldn't install it: {e}")));
                }
                trail::note(format!("Play {id}: its Flatpak is installed"));
            }
            flatpak::command(&app_id)
        }
        // A Windows program (or script) on Linux: through Proton (or Wine).
        _ if proton::needed_for(&exe) => match proton::runner() {
            Some(r) => proton::command(&r, &st.dir, &exe),
            None => return Err(Error::Msg("This is a Windows version, and it needs Proton to play on Linux. Settings → General → GE-Proton installs it in one press, then press Play again.".into())),
        },
        _ => tokio::process::Command::new(&exe),
    };
    // The game's own program, by name, so a wrapper that fails before running it isn't taken for
    // the game (GameSeen): the program the wrapper is given (Proton, Flatpak...) and the game's file.
    let mut game_names = vec![];
    if !player.wrapper.is_empty() {
        trail::note(format!("Play {id}: wrapper from its launch options: {}", player.wrapper[0]));
        let program = cmd.as_std().get_program().to_string_lossy().to_string();
        let file = exe.to_string_lossy().to_string();
        game_names = vec![game_tree::program_name(&program).to_string(), game_tree::program_name(&file).to_string()];
        cmd = wrap_command(cmd, &player.wrapper);
    }
    sysenv::clean_tokio(&mut cmd);
    // Started from a Steam shortcut: Steam's overlay goes back for the game, so Steam Link and
    // Remote Play can stream its window.
    #[cfg(target_os = "linux")]
    if !proton::needed_for(&exe) {
        sysenv::steam_overlay_for_game(&mut cmd, from.steam.as_ref());
    }
    cmd.args(&args).current_dir(&cwd).kill_on_drop(false);
    // What the game prints, kept for this start: a game that closes right away usually says why
    // there, and the crash report takes it along.
    let mut output_to = None;
    if let Some(f) = game_output_file(&st.dir, id) {
        if let Ok(f2) = f.try_clone() {
            cmd.stdout(std::process::Stdio::from(f)).stderr(std::process::Stdio::from(f2));
            output_to = Some(game_output_path(&st.dir, id));
        }
    }
    // So a game can tell it was started from here, and from where: it can open full screen with
    // its controller menus in Big Picture mode, say. The game's own `start.env` comes after.
    cmd.env("RECOMPLAUNCHER", "1")
        .env("RECOMPLAUNCHER_VERSION", env!("CARGO_PKG_VERSION"))
        .env("RECOMPLAUNCHER_MODE", if big_picture { "bigpicture" } else { "desktop" })
        .env("RECOMPLAUNCHER_PAD", profile::pad_now());
    // The one folder a game writes everything to ({data}), for a game whose developer wrote it a
    // recomplauncher.json. Easy Setup skipped too: where its saves go mustn't change with how it
    // was set up.
    if let Some(data) = profile_of(&st, id, &g).map(|_| profile::data_dir(&g.path)) {
        let _ = std::fs::create_dir_all(&data);
        let shown = data.to_string_lossy().to_string();
        cmd.env("RECOMPLAUNCHER_DATA", if proton::needed_for(&exe) { profile::wine_path(&shown) } else { shown });
    }
    // The PC is older than the game says it needs: said, so a game that won't start isn't a mystery,
    // but it still starts (the developer may be wrong, or the PC may manage).
    let too_old = profile_of(&st, id, &g).and_then(|p| system_needs(&p, &g)).map(|(_, old)| old).unwrap_or_default();
    if !too_old.is_empty() {
        trail::note(format!("Play {id}: this PC is older than the game needs: {too_old:?}"));
        let _ = app.emit("system-old", json!({ "name": g.name, "old": too_old }));
    }
    // A Python set up elsewhere on the PC (PYTHONHOME, PYTHONPATH) breaks the Python some games
    // carry inside them ("No module named 'encodings'"). Games with their own Python never want them.
    if ext != "py" {
        cmd.env_remove("PYTHONHOME").env_remove("PYTHONPATH");
    }
    for (k, v) in &game_env {
        cmd.env(k, v);
    }
    if let Some(r) = &look_run {
        for (k, v) in &r.env {
            cmd.env(k, v);
        }
    }
    // A program in an unpacked AppImage: what its runtime would have set (APPDIR, OWD, ...).
    #[cfg(target_os = "linux")]
    appimage_env(&mut cmd, &exe, &g.path);
    if !player.env.is_empty() {
        let names: Vec<&str> = player.env.iter().map(|(k, _)| k.as_str()).collect();
        trail::note(format!("Play {id}: variables from its launch options: {}", names.join(", ")));
    }
    for (k, v) in &player.env {
        cmd.env(k, v);
    }
    // Recomp Achievements (test accounts): the game's channel, named in RL_SESSION.
    let mut ach_id = full_id.clone();
    let ach_session = {
        let cat = cached_catalog(&st);
        let mut entry = catalog::app(&cat, id);
        // A copy the player added of a listed game (a fork, another repo of the same developer):
        // its achievements go by the listing's id.
        if entry.is_none() && pick.is_none() {
            let disc = || crate::xex::table_for(&g.path, &[g.path.clone()], &[]).map(|t| t.title_id).filter(|t| !t.is_empty());
            if let Some((lid, how)) = listing_for_copy(&cat, &g.repo, disc) {
                trail::note(format!("Achievements {id}: a copy of the listing {lid} (the same {how}), so its achievements go by {lid}"));
                ach::set_alias(&st.dir, id, &lid);
                entry = catalog::app(&cat, &lid);
                ach_id = lid;
            }
        }
        let origin = entry.map(|e| str_of(e, "origin").to_string()).unwrap_or_default();
        let folder = entry.and_then(|e| e.get("achievements_folder").and_then(Value::as_str).or_else(|| e.pointer("/achievements/folder").and_then(Value::as_str))).map(str::to_string);
        let mut roots = vec![g.path.clone()];
        if let Some(p) = g.path.parent() {
            roots.push(p.join("Game Copies").join(library::folder_name(id)));
        }
        let title = entry.and_then(catalog_title);
        // One game of several: its own list (by its full id), and only its own unlock file.
        // Picked in the release's menu: no session, since one keyed to the pressed game would take
        // another game's unlocks as its own. An Xbox 360 game's unlock file is still read the next
        // time that game is played from its tile.
        match &pick {
            Some(_) if menu => None,
            Some(pk) => {
                let title = Some(pk.game.title_id.clone()).filter(|t| !t.is_empty());
                ach::start(app, ach::Start { id: &full_id, play_id: id, name: &pk.game.name, version: &g.tag, install: &g.path, origin: &origin, prof: prof.as_ref(), catalog_folder: folder, title, roots })
            }
            None => ach::start(app, ach::Start { id: &ach_id, play_id: id, name: &g.name, version: &g.tag, install: &g.path, origin: &origin, prof: prof.as_ref(), catalog_folder: folder, title, roots }),
        }
    };
    if let Some(p) = &ach_session {
        cmd.env("RL_SESSION", p);
    }
    note_run(&st, id, &g, &exe, &args, &cwd, prof.as_ref(), look_run.is_some());
    trail::note(format!("Play {id}: {}{}", exe.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), if look_run.is_some() { " with a Look" } else { "" }));
    // On Linux and macOS its program leads a process group of its own, so Close Game ends what it
    // starts too (#842).
    let own_group = cfg!(unix);
    #[cfg(unix)]
    if own_group {
        game_tree::lead_own_group(&mut cmd);
    }
    let spawned = spawn_game(&mut cmd, from.host.as_ref(), output_to.as_deref(), id);
    // A program that has to run as administrator (Windows says so, error 740): Windows asks the
    // player, then it starts.
    #[cfg(windows)]
    if let Err(e) = &spawned {
        if e.raw_os_error() == Some(740) && player.wrapper.is_empty() {
            trail::note(format!("Play {id}: needs administrator, asking Windows"));
            let line = args.iter().map(|a| if a.contains(' ') || a.is_empty() { format!("\"{a}\"") } else { a.clone() }).collect::<Vec<_>>().join(" ");
            return win::run_as_admin(&exe, &line, &cwd).map(|_| ()).map_err(|e| Error::Msg(format!("{shown} has to run as administrator, and Windows didn't start it: {e}")));
        }
    }
    if let Err(e) = &spawned {
        trail::note(format!("Play {id}: didn't start: {e}"));
    }
    if spawned.is_err() {
        if ach_session.is_some() {
            ach::abort(app, &ach_id);
        }
        if let Some(p) = look_run.as_ref().and_then(|r| r.placed.as_ref()) {
            looks::finish(&st.dir, id, p);
        }
    }
    let mut child = spawned.map_err(|e| {
        // A missing working folder gives "not found" too, and that isn't the wrapper's fault.
        if !player.wrapper.is_empty() && cwd.is_dir() {
            wrapper_error(&e, cmd.as_std())
        } else if is_blocked(&e) {
            defender_msg(e, &shown)
        } else if ext == "py" && e.kind() == std::io::ErrorKind::NotFound {
            // A Python game, and Python isn't on this PC (Windows' py launcher comes with it).
            Error::Msg(format!("{shown} is a Python program, and Python 3 isn't on this PC. Install it from python.org (on Windows, tick \"Add python.exe to PATH\" in its installer), then press Play again."))
        } else if is_unsigned_block(&e) {
            // A code: the window says it in the player's language (unsignedSaid in app.js).
            Error::Msg(format!("GAME_UNSIGNED|{shown}"))
        } else if e.raw_os_error() == Some(1455) && cfg!(windows) {
            // ERROR_COMMITMENT_LIMIT: memory and the page file together are full.
            Error::Msg(format!("Windows ran out of memory to start {shown}. Close other games and apps, and check that the page file is on (Advanced system settings → Performance → Virtual memory), then press Play again."))
        } else if e.raw_os_error() == Some(5) && cfg!(windows) {
            // Access denied on starting it: an antivirus holding the file, most often.
            Error::Msg(format!("Windows didn't let {shown} start. Your antivirus may be blocking it: allow the game's folder in it (or restore the file if it was quarantined), then press Play again."))
        } else if let Some(why) = not_a_program(&exe).filter(|_| matches!(e.raw_os_error(), Some(8) | Some(193))) {
            // A disc image, an archive or a document set as the program (by hand, most often).
            Error::Msg(why.into())
        } else if !cfg!(windows) && e.raw_os_error() == Some(8) {
            Error::Msg(format!("{shown} isn't built for this PC's processor (Exec format error). Pick the build for your system on the game's page, or choose another program in Troubleshoot."))
        } else {
            Error::Msg(format!("Couldn't start {shown}: {e}"))
        }
    })?;
    // Everything it starts from here on, for Close Game.
    let tree = Arc::new(game_tree::Tree::of(&child, own_group));
    if cfg!(windows) && !tree.followed() {
        trail::note(format!("Play {id}: Windows didn't put it in a job, so Close Game ends only its program"));
    }
    let wrapper = player.wrapper.first().cloned().unwrap_or_default();
    let wrapper_name = game_tree::program_name(&wrapper).to_string();
    let game_seen = if game_names.is_empty() { None } else { game_tree::GameSeen::watch(tree.clone(), game_names, wrapper_name) };
    #[cfg(windows)]
    {
        let tracked = child.raw_handle().is_some_and(|handle| win::track_game_process(id, handle));
        if !tracked {
            trail::note(format!("Play {id}: couldn't retain the launched process for game-window tracking"));
        }
        if let Some(monitor) = target_monitor.as_ref().filter(|_| tracked) {
            win::watch_game_window(
                id.to_string(),
                win::MonitorBounds { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height },
            );
        }
    }
    #[cfg(not(windows))]
    let _ = target_monitor;
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let id = id.to_string();
    let run = RUN_NEXT.fetch_add(1, Ordering::Relaxed);
    RUNS.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.clone(), run);
    st.running.lock().unwrap().insert(id.clone(), tx);
    pads::game_started();
    if let Some(pid) = child.id() {
        st.pids.lock().unwrap().insert(id.clone(), pid);
    }
    let started = now();
    st.started.lock().unwrap().insert(id.clone(), started);
    // Which of its games is being played (a recomp that carries several), for the window.
    let game_full = pick.as_ref().map(|_| full_id.clone());
    let ach_game = ach_id.clone();
    // Picked in the release's menu: the time is only the release's, which counts every session.
    let game_sub = pick.as_ref().filter(|_| !menu).map(|p| p.game.id.clone());
    PLAYING_GAME.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.clone(), full_id.clone());
    let placed = look_run.as_ref().and_then(|r| r.placed.clone());
    if look_run.is_some() {
        st.looked.lock().unwrap().insert(id.clone());
    } else {
        st.looked.lock().unwrap().remove(&id);
    }
    let (quick_menu, minimize) = {
        let lib = st.lib.lock().unwrap();
        (lib.settings.quick_menu, lib.settings.minimize_playing.unwrap_or_else(|| HANDHELD.load(Ordering::Relaxed)))
    };
    pads::QUICK_MENU.store(quick_menu, Ordering::Relaxed);
    let marker = playing_file(&st.dir, &id);
    let _ = std::fs::create_dir_all(marker.parent().unwrap_or(&st.dir));
    // The launcher's own process id: a marker whose process is gone is stale (see marker_alive).
    let _ = std::fs::write(&marker, std::process::id().to_string());
    // Its save may change from here: copied after the session, or at the next start if the
    // launcher closes before that.
    let own_marks = marks_to_set(&save_ids, |s| saves::state(&st.dir, s).after_play);
    for s in &own_marks {
        cloud::set_after_play(&st.dir, s, true);
    }
    ingame::set_hotkeys(app, true, quick_menu);
    let _ = app.emit("game", json!({"id": id, "game": game_full, "state": "running"}));
    // From Big Picture mode the launcher fills the screen, so it steps aside for the game (its first
    // window, or a dialog asking for the player's copy, would open behind it). It comes back when
    // the game closes.
    // The player can ask for the same on the desktop (Settings, While Playing).
    let from_bp = steps_aside(big_picture, minimize, st.headless.load(Ordering::Relaxed));
    if from_bp {
        let a = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(700)).await;
            if let Some(w) = a.get_webview_window("main") {
                let _ = w.minimize();
            }
        });
    }
    ping::game_start(app, &id);
    // The player's own icon (Customize) on the game's window and taskbar button, once its window
    // is up. Looked for a few times, since games take a while to open their window.
    #[cfg(windows)]
    if let Some(png) = g.icon_file.as_ref().filter(|f| f.extension().map(|e| e.eq_ignore_ascii_case("png")).unwrap_or(false)).and_then(|f| std::fs::read(f).ok()) {
        let dir = if exe.starts_with(&g.path) { g.path.clone() } else { exe.parent().map(Path::to_path_buf).unwrap_or_else(|| g.path.clone()) };
        let (a, idc) = (app.clone(), id.clone());
        std::thread::spawn(move || {
            for wait in [3u64, 5, 7, 15, 30] {
                std::thread::sleep(std::time::Duration::from_secs(wait));
                if !a.state::<App>().running.lock().unwrap().contains_key(&idc) {
                    break;
                }
                win::set_window_icon(&dir, &png);
            }
        });
    }
    // The first few times, say how to open the quick menu.
    let tips = {
        let mut l = st.lib.lock().unwrap();
        l.settings.menu_tips += 1;
        l.settings.menu_tips
    };
    st.save();
    if tips <= 3 {
        ingame::notify(app, "Quick menu", "Hold View on a controller (Create on PlayStation), or press Ctrl+F12, while you play.");
    }
    // Discord: what's being played. Said with the status off too, so turning it on during play
    // doesn't put the launcher's line over the game's own.
    if shows_own_discord(&st, &id, &g, &exe) {
        discord::send(discord::Msg::OwnPresence);
    } else if g_discord(&st) {
        let (app_id, game, cover) = discord_info(&st, &id);
        // One game of several: that game, by name.
        let (game, cover) = match &pick {
            Some(pk) => (pk.game.name.clone(), if pk.game.cover.starts_with('/') { format!("{}{}", catalog::base(), pk.game.cover) } else if pk.game.cover.is_empty() { cover } else { pk.game.cover.clone() }),
            None => (game, cover),
        };
        discord::send(discord::Msg::Playing { app_id, game, recomp: g.name.clone(), cover, start: started });
    } else {
        // An earlier game that shows its own status doesn't decide for this one.
        discord::send(discord::Msg::Clear);
    }
    // The folder its programs run from, for a game that hands off to another program and closes.
    let handoff_dir = if exe.starts_with(&g.path) { g.path.clone() } else { exe.parent().map(Path::to_path_buf).unwrap_or_else(|| g.path.clone()) };
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let start = Instant::now();
        let mut stopped = false;
        let mut rx = rx;
        let mut code = tokio::select! {
            c = child.wait() => c,
            _ = &mut rx => {
                stopped = true;
                end_game_programs(&id, &tree, None).await;
                // Its first program too, when it couldn't be followed (and it's waited for).
                child.kill().await;
                None
            }
        };
        // The launch options' wrapper ended before the game ever ran: its code is the wrapper's, so
        // it's said as that, and isn't the game's crash.
        let mut wrapper_failed = game_seen.as_ref().is_some_and(|w| w.wrapper_failed(code));
        // Some games start through a small program that opens the game and closes (a launcher, an
        // updater): it's still being played while a program from its folder runs. Play time, and
        // the game showing as running, last until the last one closes. Only when what was started
        // closed within a few minutes: that's a hand-off, not a game that was played and quit.
        let mut waited = false;
        if !stopped && start.elapsed().as_secs() < 180 {
            let dir = handoff_dir.clone();
            // macOS can't look in the folder, so there the game's own group says it runs on.
            let runs_on = |d: PathBuf, t: Arc<game_tree::Tree>| move || still_running_in(&d) || t.runs_on();
            while start.elapsed().as_secs() < 24 * 3600 && tokio::task::spawn_blocking(runs_on(dir.clone(), tree.clone())).await.unwrap_or(false) {
                if !waited {
                    waited = true;
                    trail::note(format!("{id}: its program closed, but the game runs on from its folder"));
                }
                // Close Game reaches it here too: the program it started has closed, so what it
                // handed off to is ended. Closed by the player, so its code isn't a crash's.
                tokio::select! {
                    _ = tokio::time::sleep(std::time::Duration::from_secs(5)) => {}
                    _ = &mut rx => {
                        code = None;
                        end_game_programs(&id, &tree, Some(dir.clone())).await;
                        break;
                    }
                }
            }
        }
        // A program from the game's folder ran on after the wrapper ended: the game did run.
        wrapper_failed &= !waited;
        if wrapper_failed {
            trail::note(format!("{id}: its wrapper {wrapper} stopped with code {} before the game started", code.unwrap_or_default()));
        }
        let secs = start.elapsed().as_secs();
        let st = app2.state::<App>();
        // From the game closing to its save copied, the status above Play says so, not an "Up to
        // date" the session may have made untrue. Said before the window hears the game stopped.
        let after_steps: Vec<_> = if secs >= 5 { save_ids.iter().map(|s| cloud::after_play_step(&app2, s)).collect() } else { vec![] };
        // A game that closes with the same code every time it's quit normally (its profile or the
        // catalog says which): that's a normal close, not a crash. A wrapper's code is its own.
        let code = code.map(|c| if !wrapper_failed && quit_code(prof.as_ref(), c) { 0 } else { c });
        // A wrapper that failed never ran the game, so it says nothing about the look's way in.
        if let Some(route) = look_route.filter(|_| !wrapper_failed) {
            looks::after_run(&st.dir, &id, route, secs, code);
        }
        if let Some(p) = &placed {
            let (dir, id2, p) = (st.dir.clone(), id.clone(), p.clone());
            let _ = tokio::task::spawn_blocking(move || looks::finish(&dir, &id2, &p)).await;
        }
        // Still this start's? Play may have been pressed again since Stop.
        let mine = {
            let mut r = RUNS.lock().unwrap();
            let m = r.get_or_insert_with(HashMap::new);
            let mine = m.get(&id) == Some(&run);
            if mine {
                m.remove(&id);
            }
            mine
        };
        if mine {
            st.running.lock().unwrap().remove(&id);
            st.pids.lock().unwrap().remove(&id);
            st.started.lock().unwrap().remove(&id);
            #[cfg(windows)]
            win::forget_game_process(&id);
            ach::end(&app2, &ach_game);
            if let Some(m) = PLAYING_GAME.lock().unwrap().as_mut() {
                m.remove(&id);
            }
        }
        pads::PLAYING.store(!st.running.lock().unwrap().is_empty(), Ordering::Relaxed);
        if !st.running.lock().unwrap().contains_key(&id) {
            let _ = std::fs::remove_file(playing_file(&st.dir, &id));
            // Under five seconds there's no copy after it (below): nothing left to finish.
            if secs < 5 {
                for s in &own_marks {
                    cloud::set_after_play(&st.dir, s, false);
                }
            }
        }
        if let Some(g) = st.lib.lock().unwrap().installed.get_mut(&id) {
            record_session(g, game_sub.as_deref(), started, secs, now());
        }
        st.save();
        if st.running.lock().unwrap().is_empty() {
            ingame::set_hotkeys(&app2, false, false);
            ingame::hide_overlay(&app2);
            discord::send(discord::Msg::Clear);
            // Minimized for the game, by the player's setting or because its web engine died
            // during play (see remake_main): open again now.
            let remade = webview_crash::take_minimized_for_play();
            if (from_bp && mine) || remade {
                show_main(&app2);
            }
        }
        // What the game's exit code means, when its profile says.
        let said = code.and_then(|c| prof.as_ref().and_then(|p| p.exit_codes.get(&(c as u32).to_string()).or_else(|| p.exit_codes.get(&c.to_string())).cloned()))
            .filter(|t| !t.trim().eq_ignore_ascii_case("ok") && !wrapper_failed);
        // The wrapper that failed, by name, for the window to say so instead of the game's crash.
        let failed_wrapper = wrapper_failed.then_some(wrapper.as_str());
        // Started from a shortcut with no window: the window opens to say so, as it does for a
        // wrapper that didn't start at all (tell_when_ready), instead of closing with nothing said.
        if wrapper_failed && st.headless.load(Ordering::Relaxed) {
            show_main(&app2);
            wait_for_ui().await;
        }
        if mine {
            let _ = app2.emit("game", json!({"id": id, "game": game_full, "state": "stopped", "secs": secs, "code": code, "started": started, "said": said, "wrapper": failed_wrapper}));
            ping::game_stop(&app2, &id, secs);
        }
        // Usage: the session, and a game that closed with an error right after starting.
        {
            let version = st.lib.lock().unwrap().installed.get(&id).map(|g| g.tag.clone()).unwrap_or_default();
            let e = |kind: &str| usage::Event { kind: kind.into(), at: now(), game: id.clone(), version: version.clone(), secs, code: code.map(|c| c as i64), ..Default::default() };
            if secs < 15 && code.map(|c| c != 0).unwrap_or(false) && !wrapper_failed {
                usage::event(&app2, e("crash")).await;
            } else if secs >= 30 {
                usage::event(&app2, e("session")).await;
            }
        }
        // One at a time: each takes the cloud's lock (busy) in turn anyway.
        for s in save_ids.iter().filter(|_| secs >= 5) {
            match cloud::after_session(&app2, s).await {
                Ok(Some(_)) => {
                    let _ = app2.emit("saves", json!({"id": s}));
                }
                Ok(None) => {}
                Err(e) => eprintln!("Save copy for {s}: {e}"),
            }
        }
        drop(after_steps);
        close_after_shortcut(&app2);
    });
    Ok(())
}

// ---------- setting a recomp up ----------

/// Launch options as typed: words, with "quoted words" kept together.
pub(crate) fn split_args(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let (mut quoted, mut any) = (false, false);
    for c in s.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any {
                    out.push(std::mem::take(&mut cur));
                    any = false;
                }
            }
            c => {
                cur.push(c);
                any = true;
            }
        }
    }
    if any {
        out.push(cur);
    }
    out
}

/// A path with spaces typed without quotes (`D:\Games\CTR Nitro-Fueled\boot.bin`) comes out of
/// split_args in pieces: put them back together when together they're a file or folder that's there
/// and the first piece alone isn't.
pub(crate) fn join_paths(args: Vec<String>) -> Vec<String> {
    let looks_path = |s: &str| {
        let p = s.rsplit_once('=').map(|(_, v)| v).filter(|_| s.starts_with('-')).unwrap_or(s);
        let b = p.as_bytes();
        (b.len() > 2 && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')) || p.starts_with("\\\\") || p.starts_with('/')
    };
    let exists = |s: &str| {
        let p = s.rsplit_once('=').map(|(_, v)| v).filter(|_| s.starts_with('-')).unwrap_or(s);
        Path::new(p).exists()
    };
    let mut out = vec![];
    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        if looks_path(a) && !exists(a) {
            let mut joined = a.clone();
            let mut found = None;
            for j in i + 1..args.len().min(i + 12) {
                joined.push(' ');
                joined.push_str(&args[j]);
                if exists(&joined) {
                    found = Some((j, joined.clone()));
                }
            }
            if let Some((j, s)) = found {
                out.push(s);
                i = j + 1;
                continue;
            }
        }
        out.push(a.clone());
        i += 1;
    }
    out
}

/// `{pad}` in profiles: the controller that's plugged in.
fn note_pad() {
    let ps = pads::connected().first().map(|p| p.kind == "ps").unwrap_or(false);
    profile::set_pad(if ps { "playstation" } else { "xbox" });
}

// Each setup run has its own number; cancelling, or starting another for the same game, ends it.
static SETUP_RUN: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);
static SETUP_NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
// A cancelled named-input worker may still be finishing a file copy. Keep its mutation lock
// until it actually exits, rather than allowing an immediate retry to race its staging journal.
static INPUT_WORKERS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static SETUP_STATUS: Mutex<Option<HashMap<String, SetupEv>>> = Mutex::new(None);

/// Setups take turns, one at a time, in the order they were started: two builds at once fight over
/// the drive and the processor. Every setup (Easy Setup's Set Up, a build after an update, Build Now,
/// a rebuild) goes through setup_run, which joins this line, so none can start beside another.
struct BuildLine(Mutex<std::collections::VecDeque<u64>>);

static BUILDS: BuildLine = BuildLine(Mutex::new(std::collections::VecDeque::new()));

impl BuildLine {
    /// A setup's place at the back of the line, kept until it ends.
    fn join(&self, run: u64) -> InLine<'_> {
        self.0.lock().unwrap().push_back(run);
        InLine { line: self, run }
    }

    fn first(&self) -> Option<u64> {
        self.0.lock().unwrap().front().copied()
    }
}

/// One setup's place in the line. Dropping it (the setup ended, failed or was stopped) lets the
/// next one go.
struct InLine<'a> {
    line: &'a BuildLine,
    run: u64,
}

impl InLine<'_> {
    /// Waits until it's first in line. `waiting` is called once if it has to wait, so its window
    /// and tile can say so. False: it was stopped while it waited.
    fn wait_turn(&self, waiting: &dyn Fn(), stopped: &dyn Fn() -> bool) -> bool {
        let mut said = false;
        loop {
            if stopped() {
                return false;
            }
            if self.line.first() == Some(self.run) {
                return true;
            }
            if !said {
                waiting();
                said = true;
            }
            std::thread::sleep(std::time::Duration::from_millis(60));
        }
    }
}

impl Drop for InLine<'_> {
    fn drop(&mut self) {
        self.line.0.lock().unwrap().retain(|r| *r != self.run);
    }
}

/// A setup is going for `id`. For a recomp's id that counts a run kept under one of its games'
/// ids too: every game of a recomp is set up in the same install, so two at once would each write
/// the record back and the last one would drop the other's picks.
pub(crate) fn setup_busy(id: &str) -> bool {
    let busy = |run: &str| run == id || games::split(run).is_some_and(|(recomp, _)| recomp == id);
    let running = SETUP_RUN.lock().unwrap().as_ref().is_some_and(|m| m.keys().any(|k| busy(k)));
    running || INPUT_WORKERS.lock().unwrap().iter().any(|x| busy(x))
}

fn setup_stopped(id: &str, run: u64) -> bool {
    SETUP_RUN.lock().unwrap().as_ref().and_then(|m| m.get(id).copied()) != Some(run)
}

fn setup_track(ev: &SetupEv) {
    if ev.step == "done" || ev.step == "error" {
        if let Some(m) = SETUP_STATUS.lock().unwrap().as_mut() {
            m.remove(&ev.id);
        }
    } else {
        SETUP_STATUS.lock().unwrap().get_or_insert_with(HashMap::new).insert(ev.id.clone(), ev.clone());
    }
}

/// Kills an entire process tree, terminating any compiler or script descendants.
fn kill_process_tree(child: &mut std::process::Child) {
    let pid = child.id();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid.to_string()]);
        cmd.creation_flags(0x0800_0000);
        let _ = cmd.output();
    }
    // Its own process group (run_prepare starts it in one), so everything it started goes too.
    #[cfg(unix)]
    {
        let _ = std::process::Command::new("kill").args(["-9", "--", &format!("-{pid}")]).output();
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Serialize, Clone, Default)]
struct SetupEv {
    id: String,
    /// "queued" (waiting for the setup before it, BuildLine), "read", "verify", "extras", "setup",
    /// "done" or "error".
    step: String,
    /// The step's progress, 0 to 1.
    pct: f32,
    done: u64,
    total: u64,
    /// What's happening, or what was found.
    text: String,
    /// The known dump it matched ("USA"), when it did.
    verified: String,
    /// Whether this setup has its own step (the recomp's prepare program).
    extras: bool,
    /// While several files are read whole (a game on discs): the one it's on, by its label
    /// ("Disc 2"), and that file's name. `pct` is then for all of them together.
    #[serde(skip_serializing_if = "String::is_empty")]
    part: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    file: String,
    /// The player's copy it sets up with (the main file), on every event: a window opened again
    /// while it runs names it, not the latest progress line. Empty: built from what it kept.
    #[serde(skip_serializing_if = "String::is_empty")]
    copy: String,
    /// Each step it has finished, with the last line that step said (StepLines).
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    said: BTreeMap<String, String>,
}

/// A setup run's finished steps and the last line each said, so a window opened again while it
/// runs shows them as they ended, not the step that's running now.
#[derive(Default)]
struct StepLines {
    step: String,
    last: String,
    done: BTreeMap<String, String>,
}

impl StepLines {
    /// One more event: when it starts another step, the one before is finished with its last line.
    fn note(&mut self, ev: &SetupEv) -> BTreeMap<String, String> {
        if self.step != ev.step {
            if !self.last.is_empty() {
                self.done.insert(self.step.clone(), std::mem::take(&mut self.last));
            }
            self.step.clone_from(&ev.step);
        }
        if !ev.text.is_empty() {
            self.last.clone_from(&ev.text);
        }
        self.done.clone()
    }
}

/// Easy Setup's one run, for every game: each file with known good dumps is read whole (the
/// verified badge; any other was checked when it was picked), a disc for a recomp that reads the
/// disc's files is unpacked, the files with a place in the game's folder go there, the recomp's own
/// setup step runs, and its settings are written. Only once all of that worked are the picks and
/// the release it finished on kept: a setup that fails or is stopped leaves the game as it was.
/// Progress comes back as `setup` events.
///
/// `path`: the main file picked on the setup screen (its box, or dropped there), checked as any
/// pick is. Empty: the one picked before, or, when that's gone, the setup step runs again from
/// what it kept (prepare.keeps_copy).
#[tauri::command(async)]
fn setup_copy(app: AppHandle, st: State<'_, App>, id: String, path: String) -> Res<()> {
    setup_run(app, &st, id, Some(path))
}

/// The same run, from the setup screen of a game with more files than its copy.
#[tauri::command(async)]
fn setup_inputs_run(app: AppHandle, st: State<'_, App>, id: String, copy: Option<String>) -> Res<()> {
    setup_run(app, &st, id, copy)
}

fn setup_run(app: AppHandle, st: &App, id: String, copy: Option<String>) -> Res<()> {
    // One game of several: only its files are set up, and the release it finished on is kept for
    // that game. `id` stays what the window asked for (its progress comes back under it); `rid` is
    // the install.
    let pick = game_of(st, &id);
    let rid = pick.as_ref().map(|p| p.recomp.clone()).unwrap_or_else(|| id.clone());
    let sub = pick.as_ref().map(|p| p.game.id.clone());
    if setup_busy(&id) || setup_busy(&rid) || st.running.lock().unwrap().contains_key(&rid) {
        return Err(Error::Msg("Close the game or stop setup first.".into()));
    }
    // The window whose picks it runs with: only that one is told what its step refuses.
    let (window, mut g) = window_picks(&rid, in_plain_folder(st, &rid)?);
    let mut p = profile_of(st, &rid, &g).ok_or_else(|| Error::Msg("The launcher can't set this game up yet.".into()))?;
    if let Some(pk) = &pick {
        games::scope(&mut p, &pk.game, &pk.all);
    }
    inputs::validate(&p).map_err(Error::Msg)?;
    let main = p.main_input().cloned();
    if let (Some(m), Some(path)) = (main.as_ref(), copy.filter(|c| !c.is_empty())) {
        let taken = take_pick(st, &p, m, &g, PathBuf::from(path)).map_err(Error::Msg)?;
        g.setup_inputs.insert(m.id.clone(), taken);
    }
    // The other discs the window showed as found in the player's folders, each in its own box.
    let roms = st.lib.lock().unwrap().roms.clone();
    for (input, found) in found_discs(&roms, &p, &g, &cleared_in_window(&rid)) {
        let Some(i) = p.inputs.iter().find(|i| i.id == input) else { continue };
        if let Ok(taken) = take_pick(st, &p, i, &g, found) {
            g.setup_inputs.insert(input, taken);
        }
    }
    // No main file now: built again from what its setup step kept, without it (the arguments
    // naming it are left out, which is why it has to be one argument: --game={game}).
    let main_gone = main.as_ref().is_some_and(|m| inputs::picked(&g, &m.id).is_none() && m.in_place(&g.path).is_none());
    // As Play reads its mark: an edition its own only, a game of several its own else the release's.
    let edition = pick.as_ref().is_some_and(|pk| games::is_edition(&pk.all, &pk.game.id));
    let from_kept = main_gone && setup_state::builds_from_kept(&p, &g, marks_of(&g, sub.as_deref(), edition).0);
    let copy = inputs::main_path(&p, &g).map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    let run_p = match main.as_ref().filter(|_| from_kept) {
        Some(m) => from_kept_run(&p, &g, &inputs::rows(&p, &g, &st.dir).map_err(Error::Msg)?, &m.id),
        None => p.clone(),
    };
    inputs::resolve(&run_p, &g, &st.dir).map_err(Error::Msg)?;
    if let Some(pr) = &p.prepare {
        required_ticked(&st.dir, pr, &g)?;
        settle_prepare_opts(st, &rid, pr);
    }
    INPUT_WORKERS.lock().unwrap().push(id.clone());
    let run = SETUP_NEXT.fetch_add(1, Ordering::Relaxed);
    SETUP_RUN.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.clone(), run);
    // Its place is taken now, not in the thread, so setups started one after another run in that order.
    let turn = BUILDS.join(run);
    let dir = st.dir.clone();
    std::thread::spawn(move || {
        let stopped = || setup_stopped(&id, run);
        let extras = run_p.prepare.is_some() || run_p.inputs.iter().any(|i| !i.extract.is_empty());
        let lines = Mutex::new(StepLines::default());
        let emit = |ev: SetupEv| {
            let said = lines.lock().unwrap().note(&ev);
            let ev = SetupEv { id: id.clone(), extras, copy: copy.clone(), said, ..ev };
            setup_track(&ev);
            let _ = app.emit("setup", ev);
        };
        let job = SetupJob { app: &app, id: &id, rid: &rid, sub: sub.as_deref(), p: &run_p, from_kept, dir: &dir, window };
        let waiting = || emit(SetupEv { step: "queued".into(), ..Default::default() });
        // Stopped while it waited: it never ran, so there's nothing to say.
        let result = turn.wait_turn(&waiting, &stopped).then(|| setup_work(&job, &mut g, &emit, &stopped));
        drop(turn);
        if let Some(result) = result.filter(|_| !stopped()) {
            match result {
                Ok((verified, text)) => emit(SetupEv { step: "done".into(), pct: 1.0, text, verified, ..Default::default() }),
                Err(why) => emit(SetupEv { step: "error".into(), text: why, ..Default::default() }),
            }
        }
        if let Some(m) = SETUP_RUN.lock().unwrap().as_mut() {
            if m.get(&id) == Some(&run) {
                m.remove(&id);
            }
        }
        if stopped() {
            if let Some(m) = SETUP_STATUS.lock().unwrap().as_mut() {
                m.remove(&id);
            }
        }
        INPUT_WORKERS.lock().unwrap().retain(|x| x != &id);
    });
    Ok(())
}

/// What one setup run works on.
struct SetupJob<'a> {
    app: &'a AppHandle,
    /// The game as the window knows it (its setup log is kept under this).
    id: &'a str,
    /// The install whose record it changes.
    rid: &'a str,
    /// One game of several: the one being set up.
    sub: Option<&'a str>,
    p: &'a profile::Profile,
    from_kept: bool,
    dir: &'a Path,
    /// The Easy Setup window it started under (window_of), if one was open.
    window: Option<u64>,
}

/// The run itself (setup_run). Ok: the known dump it matched, and what its last step says.
fn setup_work(job: &SetupJob, g: &mut Installed, emit: &dyn Fn(SetupEv), stopped: &dyn Fn() -> bool) -> Result<(String, String), String> {
    let (p, st) = (job.p, job.app.state::<App>());
    let kept_text = if job.from_kept { "What it kept from your copy" } else { "" };
    emit(SetupEv { step: "read".into(), text: kept_text.into(), ..Default::default() });
    // 1. Each file with known good dumps, read whole and compared with them. A game on several
    // discs: one bar for all of them, each line naming the disc it's on, and a result for every disc.
    let to_read: Vec<(&inputs::Input, PathBuf)> = p.inputs.iter().filter(|i| i.picked() && !i.dumps.is_empty()).filter_map(|i| inputs::picked(g, &i.id).filter(|x| x.is_file()).map(|x| (i, x))).collect();
    let all: u64 = to_read.iter().map(|(_, x)| whole_files(x).map_or(0, |f| whole_size(&f))).sum();
    let several = to_read.len() > 1;
    let mut before = 0u64;
    let mut results: Vec<(String, Option<String>)> = vec![];
    for (i, path) in &to_read {
        let part = ReadPart { label: if several { i.label.clone() } else { String::new() }, before, all };
        let (crc, total) = read_whole(&st, job.rid, i, path, g, &part, emit, stopped)?;
        before += total;
        let known = i.dumps.iter().find(|d| d.crc32.eq_ignore_ascii_case(&crc) && (d.size == 0 || d.size == total));
        results.push((i.label.clone(), known.map(|d| d.name.clone())));
    }
    let (verified, said) = dumps_said(&results);
    if stopped() {
        return Err("Stopped.".into());
    }
    // Right before the build is written over (a disc unpacked, the setup step started), and not
    // before: the game is marked as cut short (saved first) until all of it has worked, so a
    // Stop, the launcher closing or the PC going off partway leaves a game that builds again
    // instead of one that plays half a build. A setup that fails before then (no room, its
    // program missing) leaves the last build playable.
    let writing = || mark_cut(&st, job, true);
    let checked = if said.is_empty() { "Files selected.".to_string() } else { said.clone() };
    emit(SetupEv { step: "verify".into(), pct: 1.0, text: checked, verified: verified.clone(), ..Default::default() });
    // 2. A disc for a recomp that reads the disc's files: unpacked where it reads them.
    for i in p.inputs.iter().filter(|i| i.picked() && !i.extract.is_empty()) {
        let Some(image) = inputs::picked(g, &i.id).filter(|x| x.is_file()) else { continue };
        let dest = unpack_disc(i, &image, &g.path, emit, stopped, &writing)?;
        g.setup_inputs.insert(i.id.clone(), dest);
        g.unpacked_from.insert(i.id.clone(), image);
    }
    // 3. The files with a place in the game's folder. What was placed is kept even when what
    // follows fails, so trying again is safe.
    let placed = inputs::stage_cancellable(p, g, job.dir, stopped);
    if let Some(x) = st.lib.lock().unwrap().installed.get_mut(job.rid) {
        x.input_staged = g.input_staged.clone();
        x.input_stamps = g.input_stamps.clone();
    }
    st.save();
    placed?;
    let others_placed = place_others(p, g).map_err(|e| e.to_string())?;
    // 4. The recomp's own setup step, with every file it names.
    let copy = if job.from_kept { None } else { inputs::main_path(p, g) };
    if let Some(pr) = &p.prepare {
        emit(SetupEv { step: "extras".into(), text: pr.label.clone(), ..Default::default() });
        let pr = pr.with_inputs(&inputs::available(p, g, job.dir), pr.through_proton(&g.path));
        let extra = prepare_extra(job.dir, &pr, g);
        let handed = p.handed(copy.as_deref());
        let report = |pct, t| emit(SetupEv { step: "extras".into(), pct, text: t, ..Default::default() });
        let out = setup_output_file(job.dir, job.id);
        let done = run_prepare(&pr, &g.path, handed.as_deref(), &extra, &report, stopped, &writing, out.as_ref());
        // Built from what it kept and that didn't work: the player's copy builds it.
        // A file the step said is wrong is asked for again; anything else built from what it kept
        // asks for the copy.
        let done = done.map_err(|e| {
            let said = named_wrong(e.clone(), p);
            forget_refused(job.rid, job.window, &e, &said, &others_placed);
            said
        });
        // A setup program Windows blocked fails the same with the player's copy: not offered.
        done.map_err(|e| if job.from_kept && !e.starts_with(WRONG_INPUT) && !setup_blocked(&e) { kept_failed(&e) } else { e })?;
    }
    if stopped() {
        return Err("Stopped.".into());
    }
    // 5. Its settings, then what worked is kept: the picks, and the release it finished on.
    emit(SetupEv { step: "setup".into(), ..Default::default() });
    note_pad();
    p.prepare(&g.path, copy.as_deref()).map_err(|e| format!("Couldn't write its settings: {e}"))?;
    // An edition set up: the player plays it from now on, so its game's other editions give up
    // their setup (edition_pick only kept the pick, so a switch looked at and left costs nothing).
    let all = job.sub.map(|_| games_of(&st, job.rid, g)).unwrap_or_default();
    let mut l = st.lib.lock().unwrap();
    let x = l.installed.get_mut(job.rid).ok_or("The game was removed during setup.")?;
    // Checked before anything is written: a run that lost its release leaves the new one's record
    // as it was (its unpacked_from too), so the next setup starts clean.
    let tag = release_set_up(&x.tag, &g.tag)?;
    x.setup_inputs = g.setup_inputs.clone();
    x.unpacked_from = g.unpacked_from.clone();
    x.freed_inputs.retain(|id| !g.setup_inputs.contains_key(id));
    match job.sub {
        Some(s) => {
            let own = x.games.entry(s.to_string()).or_default();
            own.set_up = tag;
            own.build_cut = false;
            if games::is_edition(&all, s) {
                x.editions.insert(games::lead(all.iter().find(|e| e.id == s).unwrap()).to_string(), s.to_string());
                for to in drop_editions(x, &all, s) {
                    trail::note(format!("Edition of {}: kept the player's file in {}", job.rid, to.display()));
                }
            }
        }
        None => {
            x.set_up = tag;
            x.build_cut = false;
        }
    }
    x.mode = library::SetupMode::Easy;
    drop(l);
    clear_pending(job.rid);
    st.save();
    let text = match (said.is_empty(), job.from_kept) {
        (false, _) => said,
        (true, true) => "Built again from what it kept from your copy".to_string(),
        (true, false) => "Your files are set up.".to_string(),
    };
    Ok((verified, text))
}

/// The release a setup that worked is marked with: the one it started on. An update that put
/// another release in meanwhile (one already downloading when the setup started, say) means this
/// run set up the release before it, so the new one isn't marked as set up. The same release spelled
/// another way meanwhile (retag) is the one it set up, marked as it's spelled now.
fn release_set_up(installed_now: &str, started_on: &str) -> Result<String, String> {
    let same = installed_now == started_on || same_tag(installed_now, started_on);
    if !same {
        return Err("The game was updated during setup. Set it up again.".into());
    }
    Ok(installed_now.to_string())
}

/// Marks the game's build as cut short (or not), saved straight away.
fn mark_cut(st: &App, job: &SetupJob, cut: bool) {
    if let Some(x) = st.lib.lock().unwrap().installed.get_mut(job.rid) {
        match job.sub {
            Some(s) => x.games.entry(s.to_string()).or_default().build_cut = cut,
            None => x.build_cut = cut,
        }
    }
    st.save();
}

/// Where one file is among several read whole: its label ("Disc 2", empty when it's the only
/// one), and the bytes read before it out of all of them, so the bar fills once.
struct ReadPart {
    label: String,
    before: u64,
    all: u64,
}

/// What the check of the known dumps says: the dump all of them matched ("USA", else empty), and
/// the line the setup shows. `results`: each file's label and the dump it matched, in order.
fn dumps_said(results: &[(String, Option<String>)]) -> (String, String) {
    let Some(name) = results.iter().find_map(|(_, m)| m.clone()) else {
        let said = match results.len() {
            0 => String::new(),
            1 => "Read it all, no errors. It isn't a known clean dump, but it may still work.".into(),
            n => format!("Read all {n}, no errors. None is a known clean dump, but they may still work."),
        };
        return (String::new(), said);
    };
    if results.len() == 1 {
        return (name.clone(), format!("Matches the verified {name} disc"));
    }
    let off: Vec<&str> = results.iter().filter(|(_, m)| m.is_none()).map(|(l, _)| l.as_str()).collect();
    if off.is_empty() {
        return (name.clone(), format!("All {} discs match the verified {name} dumps", results.len()));
    }
    let on: Vec<&str> = results.iter().filter(|(_, m)| m.is_some()).map(|(l, _)| l.as_str()).collect();
    let bad = if off.len() == 1 { format!("{} isn't a known clean dump.", discs_named(&off)) } else { format!("{} aren't known clean dumps.", discs_named(&off)) };
    let good = if on.len() == 1 { format!("{} matches the {name} dump.", discs_named(&on)) } else { format!("{} match the {name} dumps.", discs_named(&on)) };
    (String::new(), format!("{bad} {good}"))
}

/// Files named for a line: "Disc 1", "Discs 2–4", "Discs 1 and 3" when they're all "Disc N";
/// else their labels ("Disc A, Disc B and the update").
fn discs_named(labels: &[&str]) -> String {
    let numbers: Vec<u32> = labels.iter().filter_map(|l| l.strip_prefix("Disc ").and_then(|n| n.trim().parse().ok())).collect();
    if numbers.len() != labels.len() {
        return and_list(&labels.iter().map(|l| l.to_string()).collect::<Vec<_>>());
    }
    if numbers.len() == 1 {
        return format!("Disc {}", numbers[0]);
    }
    // Runs of discs in a row read as a range: 2, 3, 4 is "2–4".
    let mut runs: Vec<String> = vec![];
    let mut at = 0;
    while at < numbers.len() {
        let mut end = at;
        while end + 1 < numbers.len() && numbers[end + 1] == numbers[end] + 1 {
            end += 1;
        }
        // Three or more in a row are a range; one or two are listed on their own.
        if end - at >= 2 {
            runs.push(format!("{}–{}", numbers[at], numbers[end]));
        } else {
            runs.extend(numbers[at..=end].iter().map(|n| n.to_string()));
        }
        at = end + 1;
    }
    format!("Discs {}", and_list(&runs))
}

/// "a", "a and b", "a, b and c".
fn and_list(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

/// The files a copy is read from when it's checked whole: a sheet's data tracks, in disc order,
/// or the file itself. None when a sheet has no data track beside it to read.
fn whole_files(path: &Path) -> Option<Vec<PathBuf>> {
    let files = roms::data_files(path);
    (!files.is_empty()).then_some(files)
}

/// The bytes those files hold together, as they are now.
fn whole_size(files: &[PathBuf]) -> u64 {
    files.iter().map(|f| std::fs::metadata(f).map(|m| m.len()).unwrap_or(0)).sum()
}

/// A copy read whole to check it's all there, its CRC32 for the known dumps: the one read before,
/// unchanged since (Set Up Again for a new option, say), isn't read again. What was read is kept
/// straight away: it's a fact about the files, not a choice a failed setup takes back.
///
/// A .cue, .gdi or .m3u is read through its data tracks, one after the other: that's the copy's
/// data, which `dumps` names, not the sheet that lists it.
fn read_whole(st: &App, rid: &str, i: &inputs::Input, path: &Path, g: &Installed, part: &ReadPart, emit: &dyn Fn(SetupEv), stopped: &dyn Fn() -> bool) -> Result<(String, u64), String> {
    // Which disc couldn't be read, when there are several.
    let which = if part.label.is_empty() { String::new() } else { format!("{}: ", part.label) };
    let Some(files) = whole_files(path) else { return Err(format!("{which}{}", roms::no_tracks_said(path))) };
    let total = whole_size(&files);
    if let Some(crc) = g.input_checks.get(&i.id).and_then(|c| c.still(&files)) {
        trail::note(format!("Set up {rid}: {} is the one read whole before, unchanged; not read again", i.id));
        return Ok((crc.to_string(), total));
    }
    let (crc, _) = hash_whole(&files, part, total, &which, emit, stopped)?;
    remember_check(st, rid, &i.id, &files, &crc);
    Ok((crc, total))
}

/// Reads files whole, one after the other as one stream, its CRC32 for the known dumps: hashing
/// as it goes and saying where the read is. Gives back the CRC32 and the bytes read.
fn hash_whole(files: &[PathBuf], part: &ReadPart, total: u64, which: &str, emit: &dyn Fn(SetupEv), stopped: &dyn Fn() -> bool) -> Result<(String, u64), String> {
    let mut h = crc32fast::Hasher::new();
    let mut buf = vec![0u8; 4 << 20];
    let (mut done, mut last) = (0u64, Instant::now());
    for file in files {
        let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let mut f = std::fs::File::open(file).map_err(|_| format!("{which}Couldn't open it."))?;
        loop {
            if stopped() {
                return Err("Stopped.".into());
            }
            let n = match std::io::Read::read(&mut f, &mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) => return Err(format!("{which}Part of it couldn't be read ({e}). The copy may be damaged.")),
            };
            h.update(&buf[..n]);
            done += n as u64;
            if last.elapsed().as_millis() >= 80 {
                last = Instant::now();
                // The bar is for every file read whole; done and total are this copy's.
                let pct = (part.before + done) as f32 / part.all.max(total).max(1) as f32;
                emit(SetupEv { step: "verify".into(), pct, done, total, part: part.label.clone(), file: name.clone(), ..Default::default() });
            }
        }
    }
    Ok((format!("{:08x}", h.finalize()), done))
}

fn remember_check(st: &App, rid: &str, input: &str, files: &[PathBuf], crc32: &str) {
    let Some(read) = files.iter().map(|f| library::CheckFile::stamp(f)).collect::<Option<Vec<_>>>() else { return };
    let check = library::CopyCheck { files: read, crc32: crc32.to_string() };
    if let Some(x) = st.lib.lock().unwrap().installed.get_mut(rid) {
        x.input_checks.insert(input.to_string(), check);
    }
    st.save();
}

/// A disc image unpacked for a recomp that reads the disc's files (`extract`): into its `into`
/// folder (or game-files), checked for the file it must have. Gives back that folder. `writing`
/// is called once its checks pass, right before it writes.
fn unpack_disc(i: &inputs::Input, image: &Path, install: &Path, emit: &dyn Fn(SetupEv), stopped: &dyn Fn() -> bool, writing: &dyn Fn()) -> Result<PathBuf, String> {
    let into = i.into.trim().trim_matches(['/', '\\']).to_string();
    let dest = if into == "." {
        install.to_path_buf()
    } else if !into.is_empty() && !into.contains("..") {
        install.join(&into)
    } else {
        install.join("game-files")
    };
    let say = "Unpacking your disc";
    emit(SetupEv { step: "extras".into(), text: say.into(), ..Default::default() });
    let need = extract::size(image, &i.extract).map_err(|e| format!("Couldn't read the disc image: {e}"))?;
    if let Some(free) = manage::free_space(install) {
        if free < need + (256 << 20) {
            return Err(format!("Unpacking it needs {} free on that drive ({} free).", human_size(need), human_size(free)));
        }
    }
    let progress = |d: u64, t: u64| emit(SetupEv { step: "extras".into(), pct: d as f32 / t.max(1) as f32, done: d, total: t, text: say.into(), ..Default::default() });
    writing();
    if let Err(e) = extract::unpack(image, &i.extract, &dest, &progress, stopped) {
        return Err(if stopped() { "Stopped.".into() } else { format!("Couldn't unpack the disc: {e}") });
    }
    let want = i.check.file.trim();
    // Any case: discs name it default.xex or Default.xex, and Linux tells them apart.
    let has = want.is_empty() || dest.join(want).is_file() || std::fs::read_dir(&dest).into_iter().flatten().flatten().any(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(want));
    if !has {
        return Err(format!("The disc unpacked, but it doesn't have {want}. It may be a different game."));
    }
    Ok(dest)
}

/// The files other than the main one that go in a folder of the game's (`into`: its update, a
/// disc it reads from there): put there, as Play does before each start. The main one is placed by
/// Profile::place, with the copy's own rules (a ROM's byte order, a sheet's tracks).
/// Answers what it put there, by input.
fn place_others(p: &profile::Profile, g: &Installed) -> Res<BTreeMap<String, Vec<PathBuf>>> {
    let mut placed = BTreeMap::new();
    let main = p.main_input().map(|i| i.id.as_str());
    let others = p.inputs.iter().filter(|i| i.picked() && Some(i.id.as_str()) != main && !i.into.trim().is_empty() && i.extract.is_empty());
    for i in others {
        let Some(path) = inputs::picked(g, &i.id) else { continue };
        let what = if i.role == "update" { "the update".to_string() } else { i.label.clone() };
        let put = i.as_extra().place(&g.path, &path).map_err(|e| Error::Msg(format!("Couldn't put {what} where the game reads it: {e}")))?;
        placed.insert(i.id.clone(), put);
    }
    Ok(placed)
}

#[tauri::command(async)]
fn setup_cancel(id: String) {
    if let Some(m) = SETUP_RUN.lock().unwrap().as_mut() {
        m.remove(&id);
    }
    if let Some(m) = SETUP_STATUS.lock().unwrap().as_mut() {
        m.remove(&id);
    }
    // INPUT_WORKERS is left alone: a cancelled worker may still be finishing a file copy, and
    // holds its lock until it has actually stopped.
}

/// The launcher is closing: every setup stops, its setup step and what that started with it.
/// Left running, a builder goes on writing the game's files with no launcher to see it end, and
/// can still be at it when the next build of the same game starts. Waits a moment (a step is
/// checked on every 60 ms) for them to be gone.
fn stop_setups() {
    if let Some(m) = SETUP_RUN.lock().unwrap().as_mut() {
        m.clear();
    }
    let until = Instant::now() + std::time::Duration::from_secs(3);
    while !INPUT_WORKERS.lock().unwrap().is_empty() && Instant::now() < until {
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
}

#[tauri::command]
fn setup_status() -> HashMap<String, SetupEv> {
    SETUP_STATUS.lock().unwrap().as_ref().cloned().unwrap_or_default()
}

/// Files picked in an Easy Setup window, by the game whose record they change (the recomp, for one
/// game of several): kept here, not in the library, until a setup with them works (setup_work
/// writes them). A window that closes without one, a webview that's gone, or the launcher closing
/// leaves the game set up as it was. None: the file was cleared in the window.
static PENDING: Mutex<Option<HashMap<String, BTreeMap<String, Option<PathBuf>>>>> = Mutex::new(None);

/// The copy in an open Easy Setup window's box (picked, dropped or found), before Set Up checks and
/// keeps it: only to tell which files its format asks for (a format's `requires`), never kept or
/// passed. Cleared with the window's picks.
static WINDOW_COPY: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);

/// The game's record with the files its open Easy Setup window picked on top.
fn with_pending(rid: &str, mut g: Installed) -> Installed {
    let all = PENDING.lock().unwrap();
    let Some(picks) = all.as_ref().and_then(|m| m.get(rid)) else { return g };
    for (k, v) in picks {
        match v {
            Some(path) => g.setup_inputs.insert(k.clone(), path.clone()),
            None => g.setup_inputs.remove(k),
        };
    }
    g
}

/// The inputs the player emptied in the game's open Easy Setup window.
fn cleared_in_window(rid: &str) -> Vec<String> {
    let all = PENDING.lock().unwrap();
    let Some(picks) = all.as_ref().and_then(|m| m.get(rid)) else { return vec![] };
    picks.iter().filter(|(_, v)| v.is_none()).map(|(k, _)| k.clone()).collect()
}

fn pend(rid: &str, input: &str, path: Option<PathBuf>) {
    let mut all = PENDING.lock().unwrap();
    all.get_or_insert_with(HashMap::new).entry(rid.to_string()).or_default().insert(input.to_string(), path);
}

/// The Easy Setup window open for each game, by a number of its own. A run takes the number of the
/// window it started under, so what its step refuses goes back only into that window's picks: one
/// minimized (or closed and opened again) since then doesn't own them any more.
/// Held while the window's picks are read, cleared or refused, so a window can't close (or another
/// open) between checking which window it is and touching its picks.
static SETUP_WINDOW: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);
static SETUP_WINDOW_NEXT: AtomicU64 = AtomicU64::new(1);

fn window_opened(rid: &str) {
    let mut windows = SETUP_WINDOW.lock().unwrap();
    clear_pending(rid);
    let n = SETUP_WINDOW_NEXT.fetch_add(1, Ordering::Relaxed);
    windows.get_or_insert_with(HashMap::new).insert(rid.to_string(), n);
}

fn window_closed(rid: &str) {
    let mut windows = SETUP_WINDOW.lock().unwrap();
    clear_pending(rid);
    if let Some(m) = windows.as_mut() {
        m.remove(rid);
    }
}

fn window_of(rid: &str) -> Option<u64> {
    SETUP_WINDOW.lock().unwrap().as_ref().and_then(|m| m.get(rid).copied())
}

/// `g` with the open window's picks on top, and that window's number: read together, so a run
/// never takes one window's picks under another's number.
fn window_picks(rid: &str, g: Installed) -> (Option<u64>, Installed) {
    let windows = SETUP_WINDOW.lock().unwrap();
    let window = windows.as_ref().and_then(|m| m.get(rid).copied());
    (window, with_pending(rid, g))
}

/// The refused input leaves the picks of the window the run started under, if that one is still
/// open: checked and written as one step, so a window closing meanwhile doesn't get it back.
fn pend_refused(rid: &str, window: Option<u64>, input: &str) {
    let windows = SETUP_WINDOW.lock().unwrap();
    let open = windows.as_ref().and_then(|m| m.get(rid).copied());
    if window.is_none() || open != window {
        return;
    }
    pend(rid, input, None);
}

fn clear_pending(rid: &str) {
    if let Some(m) = WINDOW_COPY.lock().unwrap().as_mut() {
        m.remove(rid);
    }
    if let Some(m) = PENDING.lock().unwrap().as_mut() {
        m.remove(rid);
    }
}

/// `g` with the copy in the open window's box as its main file, for telling which inputs its format
/// asks for. The box's copy is the one Set Up uses, so it stands over one picked before.
fn with_window_copy(rid: &str, p: &profile::Profile, mut g: Installed) -> Installed {
    let copy = WINDOW_COPY.lock().unwrap().as_ref().and_then(|m| m.get(rid).cloned());
    if let (Some(main), Some(copy)) = (p.main_input(), copy) {
        g.setup_inputs.insert(main.id.clone(), copy);
    }
    g
}

/// The copy in Easy Setup's box changed: the files its format asks for follow it. Empty: none.
#[tauri::command(async)]
fn setup_window_copy(st: State<'_, App>, id: String, path: String) {
    let rid = setup_record_id(&st, &id);
    let mut all = WINDOW_COPY.lock().unwrap();
    let copies = all.get_or_insert_with(HashMap::new);
    if path.is_empty() {
        copies.remove(&rid);
    } else {
        copies.insert(rid, PathBuf::from(path));
    }
}

/// The game whose library record a setup changes: the recomp, for one game of several.
fn setup_record_id(st: &App, id: &str) -> String {
    game_of(st, id).map(|p| p.recomp).unwrap_or_else(|| id.to_string())
}

/// Easy Setup's window opened: it starts from how the game is set up now.
#[tauri::command(async)]
fn setup_begin(st: State<'_, App>, id: String) {
    window_opened(&setup_record_id(&st, &id));
}

/// Easy Setup's window closed or minimized: what was picked in it and not set up goes. A run still
/// going keeps its own picks, and keeps them only if it works.
#[tauri::command(async)]
fn setup_end(st: State<'_, App>, id: String) {
    window_closed(&setup_record_id(&st, &id));
}

fn human_size(b: u64) -> String {
    let gb = b as f64 / 1_073_741_824.0;
    if gb >= 1.0 {
        format!("{gb:.1} GB")
    } else {
        format!("{:.0} MB", b as f64 / 1_048_576.0)
    }
}

/// A program in an AppImage unpacked at install gets what the AppImage's runtime would have set
/// (see `appimage_vars`).
#[cfg(target_os = "linux")]
fn appimage_env(cmd: &mut tokio::process::Command, exe: &Path, install: &Path) {
    for (k, v) in appimage_vars(exe, install, sysenv::for_games("LD_LIBRARY_PATH")) {
        cmd.env(k, v);
    }
}

/// The unpacked AppImage a program is in: the nearest folder above it, inside the game's folder,
/// that has an AppRun.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn appimage_root(exe: &Path, install: &Path) -> Option<PathBuf> {
    let mut folders = exe.ancestors().skip(1).take_while(|d| d.starts_with(install));
    folders.find(|d| d.join("AppRun").is_file()).map(Path::to_path_buf)
}

/// What the AppImage runtime sets for the program it starts, for a program in an unpacked
/// AppImage: APPDIR (the AppImage's folder, where programs look for their own files), OWD (the
/// folder it starts in) and, for its AppRun, ARGV0. A program named by itself instead of its
/// AppRun also gets the AppImage's libraries (`appimage_libs`). Nothing for a program in a plain
/// folder. APPIMAGE is never set: there's no AppImage file anymore.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn appimage_vars(exe: &Path, install: &Path, pc_libs: Option<std::ffi::OsString>) -> Vec<(&'static str, std::ffi::OsString)> {
    // These describe a Linux program inside an unpacked AppImage, and a Windows program is never
    // one. Under Proton they'd only reach umu-run, Wine or Proton: host programs that must not load
    // the AppImage's libraries (fefw-recomp's Ubuntu libzstd stopped umu-run's Python, #974).
    if crate::proton::is_windows_program(exe) {
        return vec![];
    }
    let apprun = exe.file_name().is_some_and(|n| n == "AppRun");
    let root = if apprun { exe.parent().map(Path::to_path_buf) } else { appimage_root(exe, install) };
    let Some(root) = root else { return vec![] };
    let starts_in = exe.parent().unwrap_or(&root).as_os_str().to_os_string();
    let mut vars = vec![("APPDIR", root.into_os_string()), ("OWD", starts_in)];
    if apprun {
        vars.push(("ARGV0", exe.as_os_str().to_os_string()));
    }
    if let Some(libs) = appimage_libs(exe, install, pc_libs) {
        vars.push(("LD_LIBRARY_PATH", libs));
    }
    vars
}

/// Where an AppImage keeps the libraries it brings, inside its folder.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const APPIMAGE_LIB_DIRS: [&str; 6] = ["lib", "lib64", "usr/lib", "usr/lib64", "usr/lib/x86_64-linux-gnu", "usr/lib/aarch64-linux-gnu"];

/// A program inside an unpacked AppImage, started by itself instead of through its AppRun (a
/// profile that names it, like mkw-recomp's `mkw`): the library folders the AppImage brings, which
/// its AppRun would have put first. Without them it stops at once ("libvpx.so.6: cannot open
/// shared object file", code 127). The PC's own list comes after them. None for its AppRun, which
/// sets its own, and for a program in a folder that isn't an AppImage's.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn appimage_libs(exe: &Path, install: &Path, pc: Option<std::ffi::OsString>) -> Option<std::ffi::OsString> {
    if exe.file_name().is_some_and(|n| n == "AppRun") {
        return None;
    }
    let root = appimage_root(exe, install)?;
    let mut dirs: Vec<PathBuf> = APPIMAGE_LIB_DIRS.iter().map(|d| root.join(d)).filter(|d| d.is_dir()).collect();
    if dirs.is_empty() {
        return None;
    }
    let pc = pc.unwrap_or_default();
    dirs.extend(std::env::split_paths(&pc).filter(|p| !p.as_os_str().is_empty()));
    std::env::join_paths(dirs).ok()
}

/// Run a recomp's prepare program, reading `progress 0.4 text` lines from it.
/// The arguments a game's setup step gets from the options ticked for it (prepare.options), as the
/// player last set them for that game. Options follow the system of the build the game plays
/// (`build_os`), not the PC's: a Windows build played through Proton gets its Windows options.
fn prepare_extra(dir: &Path, pr: &profile::Prepare, g: &Installed) -> Vec<String> {
    if pr.options.is_empty() {
        return vec![];
    }
    let (rtx, amd) = dlss::gpu_brands(dir);
    pr.option_args(build_os(g), rtx, amd, &g.prepare_opts)
}

/// The options a game's setup step offers on this PC, with how each is set for it now.
fn prepare_options_here(dir: &Path, pr: &profile::Prepare, g: &Installed) -> Vec<Value> {
    let (rtx, amd) = dlss::gpu_brands(dir);
    let picked = &g.prepare_opts;
    pr.options_here(build_os(g), rtx, amd)
        .into_iter()
        .map(|o| serde_json::json!({ "id": o.id, "label": o.label, "note": o.note, "license": o.license.as_ref().map(|l| serde_json::json!({ "name": l.name, "url": l.url })), "on": o.on(picked), "new": !picked.contains_key(&o.id), "required": o.required }))
        .collect()
}

/// The setup step doesn't start while a required option this PC is offered is unticked. The
/// screen holds its button too; this is for anything that asks without it.
fn required_ticked(dir: &Path, pr: &profile::Prepare, g: &Installed) -> Res<()> {
    if !pr.options.iter().any(|o| o.required) {
        return Ok(());
    }
    let (rtx, amd) = dlss::gpu_brands(dir);
    let missing = pr.unticked_required(build_os(g), rtx, amd, &g.prepare_opts);
    let Some(first) = missing.first() else { return Ok(()) };
    Err(Error::Msg(format!("Turn on \"{}\" on the setup screen to set this game up.", first.label)))
}

/// Starting a setup answers every option its screen showed: one the player left as it was counts
/// as answered too, so it isn't offered again as new after the next update.
fn settle_prepare_opts(st: &App, id: &str, pr: &profile::Prepare) {
    let (rtx, amd) = dlss::gpu_brands(&st.dir);
    let mut l = st.lib.lock().unwrap();
    let Some(g) = l.installed.get_mut(id) else { return };
    let answers: Vec<(String, bool)> = pr.unanswered(build_os(g), rtx, amd, &g.prepare_opts).into_iter().map(|o| (o.id.clone(), o.on(&g.prepare_opts))).collect();
    if answers.is_empty() {
        return;
    }
    g.prepare_opts.extend(answers);
    drop(l);
    st.save();
}

/// The setup step options this PC is offered that the player hasn't answered yet, on a game that's
/// already set up: what its project added after the player's setup (NVIDIA DLSS in an update).
fn new_prepare_options(st: &App, id: &str) -> Vec<String> {
    // Skip Easy Setup: the player sets this game up their own way, so nothing is asked.
    if player_sets_up(&st, id) {
        return vec![];
    }
    let Some(g) = st.lib.lock().unwrap().installed.get(id).cloned() else { return vec![] };
    let Some(p) = profile_of(st, id, &g) else { return vec![] };
    let Some(pr) = p.prepare.as_ref().filter(|pr| !pr.options.is_empty()) else { return vec![] };
    // Set up before (on any release): an option an update added is asked about, even with the
    // copy gone since (prepare.keeps_copy builds again from what it kept).
    let set_up = !g.set_up.is_empty() || g.games.values().any(|x| !x.set_up.is_empty()) || inputs::main_path(&p, &g).is_some();
    if !set_up {
        return vec![];
    }
    let (rtx, amd) = dlss::gpu_brands(&st.dir);
    pr.unanswered(build_os(&g), rtx, amd, &g.prepare_opts).into_iter().map(|o| o.id.clone()).collect()
}

// ---------- plain copies of compressed images ----------

static CONVERT_STOP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(Clone, Serialize)]
struct ConvertEv {
    done: u64,
    total: u64,
}

/// Where the plain copy of a compressed image would go, and how big it gets.
#[tauri::command(async)]
fn convert_plan(path: String) -> Res<Value> {
    let (dest, size) = convert::plan(Path::new(&path)).map_err(Error::Msg)?;
    let free = manage::free_space(dest.parent().unwrap_or(Path::new("."))).unwrap_or(u64::MAX);
    Ok(json!({ "dest": dest, "size": size, "free": free, "exists": dest.exists() }))
}

/// Make a plain copy of a compressed image beside it (convert.rs), with `convert` events as it
/// goes. Returns the file to pick.
#[tauri::command(async)]
async fn convert_copy(app: AppHandle, path: String) -> Res<String> {
    CONVERT_STOP.store(false, Ordering::Relaxed);
    trail::note(format!("Convert: {path}"));
    let a = app.clone();
    let out = tokio::task::spawn_blocking(move || {
        let last = std::sync::Mutex::new(Instant::now() - std::time::Duration::from_secs(1));
        convert::convert(
            Path::new(&path),
            &|done, total| {
                let mut l = last.lock().unwrap();
                if done >= total || l.elapsed().as_millis() >= 150 {
                    *l = Instant::now();
                    let _ = a.emit("convert", ConvertEv { done, total });
                }
            },
            &|| CONVERT_STOP.load(Ordering::Relaxed),
        )
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
    .map_err(Error::Msg)?;
    trail::note(format!("Convert: done, {}", out.display()));
    Ok(out.to_string_lossy().into_owned())
}

#[tauri::command]
fn convert_cancel() {
    CONVERT_STOP.store(true, Ordering::Relaxed);
}

/// The ticks the player set for a game's setup step options, kept for its next setup or rebuild.
/// Added to the ones kept: an answer to one new option (Not now) leaves the others as they were.
#[tauri::command(async)]
fn set_prepare_opts(st: State<'_, App>, id: String, opts: BTreeMap<String, bool>) -> Res<()> {
    let ok = |k: &str| !k.is_empty() && k.len() <= 40 && k.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    g.prepare_opts.extend(opts.into_iter().filter(|(k, _)| ok(k)));
    drop(l);
    st.save();
    Ok(())
}

/// A build from what the setup step kept that didn't work: its first line, then that the player's
/// copy builds it instead, then what the step printed, on lines of their own as before.
fn kept_failed(said: &str) -> String {
    let (head, printed) = said.split_once('\n').unwrap_or((said, ""));
    let head = head.trim_end();
    let stop = if head.ends_with(['.', '!', '?']) { "" } else { "." };
    let line = format!("{head}{stop} You can also choose your copy of the game to build it from that.");
    if printed.is_empty() {
        return line;
    }
    format!("{line}\n{printed}")
}

/// What the setup step is run with: its own arguments, then those of the options the player
/// ticked. Without the copy (run again from what it kept, prepare.keeps_copy), every argument
/// that names it ({game}) is left out, which is why it has to be one argument (--game={game}).
fn prepare_args(pr: &profile::Prepare, install: &Path, copy: Option<&Path>, extra: &[String]) -> Vec<String> {
    let all = pr.args.iter().chain(extra.iter());
    let named = all.filter(|a| copy.is_some() || !a.contains("{game}"));
    named.map(|a| profile::fill(a, install, copy)).collect()
}

#[cfg(target_os = "linux")]
extern "C" {
    // Variadic in C, so declared as it is there.
    fn prctl(option: std::ffi::c_int, ...) -> std::ffi::c_int;
    fn getppid() -> std::ffi::c_int;
}

/// The setup step is sent SIGKILL when the thread that started it ends, the launcher killed
/// with it. (That thread waits for the step, so it never ends first otherwise.) prctl and
/// getppid are async-signal-safe, as pre_exec requires.
#[cfg(target_os = "linux")]
fn die_with_launcher(c: &mut std::process::Command) {
    use std::os::unix::process::CommandExt;
    const PR_SET_PDEATHSIG: std::ffi::c_int = 1;
    const SIGKILL: std::ffi::c_ulong = 9;
    let launcher = std::process::id() as std::ffi::c_int;
    unsafe {
        c.pre_exec(move || {
            prctl(PR_SET_PDEATHSIG, SIGKILL);
            // The launcher already gone between the fork and here (the signal only comes for a
            // death after it's asked for): the step doesn't start. Its parent is then init (1),
            // or the session's reaper (systemd, Flatpak, a container): either way not the launcher.
            if getppid() != launcher {
                return Err(std::io::Error::other("the launcher is gone"));
            }
            Ok(())
        });
    }
}

/// A process put in a job of its own that Windows ends, with what it started, when the job's
/// last handle closes without being let go: when the launcher is killed or crashes and Windows
/// closes its handles. Dropped while the launcher runs (the step ended or was stopped), the job
/// is let go first, so what the step left running on purpose (a runtime installer it started
/// without waiting, a helper) goes on as it did before.
#[cfg(windows)]
mod win_job {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE};

    pub struct Job(HANDLE);

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                let _ = set_limits(self.0, JOB_OBJECT_LIMIT(0));
                let _ = CloseHandle(self.0);
            }
        }
    }

    unsafe fn set_limits(job: HANDLE, flags: JOB_OBJECT_LIMIT) -> windows::core::Result<()> {
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = flags;
        let size = std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const std::ffi::c_void, size)
    }

    /// Whether a process is still in the job: one the step started and left running, after the
    /// step itself ended.
    pub fn has_processes(job: &Job) -> bool {
        accounting(job).is_some_and(|info| info.ActiveProcesses > 0)
    }

    /// The CPU time every process in the job has used so far, ended ones too (in 100 ns ticks): when
    /// it grows, what the step left running is still working.
    pub fn cpu_time(job: &Job) -> u64 {
        let Some(info) = accounting(job) else { return 0 };
        let total = info.TotalUserTime.saturating_add(info.TotalKernelTime);
        u64::try_from(total).unwrap_or(0)
    }

    /// Ends every process in the job, those whose parent has already ended too (which
    /// `taskkill /T` can't find).
    pub fn end_all(job: &Job) {
        use windows::Win32::System::JobObjects::TerminateJobObject;
        unsafe {
            let _ = TerminateJobObject(job.0, 1);
        }
    }

    fn accounting(job: &Job) -> Option<windows::Win32::System::JobObjects::JOBOBJECT_BASIC_ACCOUNTING_INFORMATION> {
        use windows::Win32::System::JobObjects::{JobObjectBasicAccountingInformation, QueryInformationJobObject, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION};
        let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        let size = std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32;
        let asked = unsafe { QueryInformationJobObject(Some(job.0), JobObjectBasicAccountingInformation, &mut info as *mut _ as *mut std::ffi::c_void, size, None) };
        asked.ok().map(|_| info)
    }

    /// None when Windows won't make the job: the process then runs as it did before, outside one.
    pub fn kill_on_close(child: &std::process::Child) -> Option<Job> {
        use std::os::windows::io::AsRawHandle;
        unsafe {
            let job = Job(CreateJobObjectW(None, windows::core::PCWSTR::null()).ok()?);
            set_limits(job.0, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE).ok()?;
            AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle())).ok()?;
            Some(job)
        }
    }

    #[cfg(test)]
    mod tests {
        fn ping() -> std::process::Child {
            std::process::Command::new("cmd").args(["/c", "ping -n 30 127.0.0.1 > nul"]).spawn().unwrap()
        }

        fn ended(step: &mut std::process::Child) -> bool {
            let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
            while step.try_wait().unwrap().is_none() && std::time::Instant::now() < until {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            step.try_wait().unwrap().is_some()
        }

        /// The launcher gone (Windows closes its handle to the job, nothing let go): the step ends.
        #[test]
        fn a_step_ends_when_the_launcher_is_gone() {
            let mut step = ping();
            let job = super::kill_on_close(&step).expect("a job");
            std::thread::sleep(std::time::Duration::from_millis(300));
            assert!(step.try_wait().unwrap().is_none(), "still running while the job is held");
            let handle = job.0;
            std::mem::forget(job);
            unsafe {
                let _ = windows::Win32::Foundation::CloseHandle(handle);
            }
            assert!(ended(&mut step), "ended with the launcher");
        }

        /// The job dropped while the launcher runs: what's still in it goes on.
        #[test]
        fn a_dropped_job_leaves_what_runs_in_it() {
            let mut step = ping();
            let job = super::kill_on_close(&step).expect("a job");
            drop(job);
            std::thread::sleep(std::time::Duration::from_millis(500));
            assert!(step.try_wait().unwrap().is_none(), "still running after the drop");
            // The whole tree, ping too: it's out of the job now, so nothing else would end it.
            crate::kill_process_tree(&mut step);
        }
    }
}

/// How long a setup step may print nothing before it's given up on.
const SILENT_FOR: std::time::Duration = std::time::Duration::from_secs(60 * 60);

/// How long what a setup step handed its build to may go without printing anything or using the
/// CPU, while the step's `done` files are still missing, before it's taken as stuck.
const HANDOFF_IDLE_FOR: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// How long the `done` files of a step that ended well with nothing left running are still looked
/// for: a builder it started that the launcher can't see (out of its group or job) may write them a
/// few seconds after the step's program closed.
const DONE_GRACE: std::time::Duration = std::time::Duration::from_secs(20);

/// How often they are looked for meanwhile.
const DONE_LOOK_EVERY: std::time::Duration = std::time::Duration::from_millis(250);

/// How often the CPU time of what a setup step left running is read (Linux reads every process's
/// /proc entry for it).
const CPU_EVERY: std::time::Duration = std::time::Duration::from_secs(2);

/// The step's own program ended well and left a build running, which then ended (or went idle)
/// without leaving the step's `done` files.
const HANDOFF_UNFINISHED: &str = "Its setup step's program finished, but the files it was building never appeared.";

/// What the setup shows while the step's own program has ended and what it handed off to builds.
const STILL_BUILDING: &str = "Still building…";

/// How many of its last lines a setup step that failed shows the player: enough for a reason that
/// runs over a few lines (an install hint, the top of a stack trace), never the whole output.
const SAID_LINES: usize = 10;

/// What a setup step printed last, progress lines left out: its last SAID_LINES lines, each as
/// a terminal would show it.
#[derive(Default)]
struct LastSaid(std::collections::VecDeque<String>);

impl LastSaid {
    fn push(&mut self, line: &str) {
        let line = plain_line(line);
        if line.is_empty() {
            return;
        }
        if self.0.len() == SAID_LINES {
            self.0.pop_front();
        }
        self.0.push_back(line);
    }

    fn text(&self) -> String {
        Vec::from(self.0.clone()).join("\n")
    }
}

/// A line a program printed, as a terminal shows it: colour codes taken out, and only what came
/// after its last carriage return (a progress bar drawn over itself). Long lines are cut.
fn plain_line(line: &str) -> String {
    let shown = line.rsplit('\r').next().unwrap_or(line);
    without_codes(shown).trim().chars().take(300).collect()
}

/// Text a program printed, each line without the codes it meant for a terminal.
fn plain_text(text: &str) -> String {
    let lines: Vec<String> = text.lines().map(without_codes).collect();
    lines.join("\n")
}

/// A line without its terminal codes (colours, cursor moves, window titles, links), which a log
/// file would show as junk.
fn without_codes(line: &str) -> String {
    let mut out = String::new();
    let mut rest = line;
    while let Some(at) = rest.find('\u{1b}') {
        out.push_str(&rest[..at]);
        rest = after_code(&rest[at + 1..]);
    }
    out.push_str(rest);
    out
}

/// What comes after a terminal code, given the text right after its ESC. An ESC that starts none
/// of the codes below goes alone, so no letter of the log is lost.
fn after_code(code: &str) -> &str {
    // ESC [ ... then one of @ to ~: a colour or cursor code.
    if let Some(csi) = code.strip_prefix('[') {
        let end = csi.find(|c| ('@'..='~').contains(&c));
        return end.map_or("", |i| &csi[i + 1..]);
    }
    // ESC ] ... then BEL or ESC \: a window title or a link.
    if let Some(osc) = code.strip_prefix(']') {
        return after_osc(osc);
    }
    // ESC ( and one letter: which character set the terminal uses.
    if let Some(set) = code.strip_prefix(['(', ')']) {
        let mut chars = set.chars();
        chars.next();
        return chars.as_str();
    }
    code
}

/// What comes after a title or link code. One that never ends keeps its text: the rest of the
/// line may be what the game had to say.
fn after_osc(osc: &str) -> &str {
    let Some(end) = osc.find(['\u{7}', '\u{1b}']) else { return osc };
    let rest = &osc[end..];
    rest.strip_prefix('\u{7}').or_else(|| rest.strip_prefix("\u{1b}\\")).unwrap_or(rest)
}

/// A setup step that stopped with an error code: the launcher's line, then what it printed last
/// on lines of their own. The UI translates the first line and shows the rest as it was printed.
/// How a failed setup step that said one of its inputs is wrong comes back: `WRONG_INPUT|<id>|<reason>`
/// on a line of its own, then the failure as it reads without it. Easy Setup marks that row wrong.
const WRONG_INPUT: &str = "WRONG_INPUT|";

fn wrong_input(id: &str, reason: &str, failed: &str) -> String {
    format!("{WRONG_INPUT}{id}|{reason}\n{failed}")
}

/// A wrong input is kept only when it names a file the player picks for this game (the copy is
/// said as `game`, its box on the setup screen). Any other id is dropped: the failure reads as before.
fn named_wrong(e: String, p: &profile::Profile) -> String {
    let Some(rest) = e.strip_prefix(WRONG_INPUT) else { return e };
    let (line, failed) = rest.split_once('\n').unwrap_or((rest, ""));
    let (id, reason) = line.split_once('|').unwrap_or((line, ""));
    if !p.inputs.iter().any(|i| i.id == id && i.picked()) {
        return failed.to_string();
    }
    let main = p.main_input().is_some_and(|m| m.id == id);
    wrong_input(if main { "game" } else { id }, reason, failed)
}

/// The file a setup step said is wrong leaves the window's picks, so nothing counts it as given:
/// not the window's rows, not a disc found in the player's folders filling that box again, and not
/// the next Set Up. What this setup put in the game's folder for it (place_others) is taken out
/// too, or it would read as already in place, and a file chosen next wouldn't replace it. What a
/// setup that worked kept stays until another one works.
/// `step_said` is the step's own failure, with the input's real id; `said` is it after named_wrong,
/// which drops ids that aren't a file the player picks (a shared key).
/// `window` is the Easy Setup window the run started under (window_of). Once it's gone (minimized,
/// closed, opened again), nothing shows the refusal or asks about it, so the picks aren't touched:
/// a later setup would read the cleared file as one the player removed, and keep the game without it.
fn forget_refused(rid: &str, window: Option<u64>, step_said: &str, said: &str, placed: &BTreeMap<String, Vec<PathBuf>>) {
    if !said.starts_with(WRONG_INPUT) {
        return;
    }
    let Some(rest) = step_said.strip_prefix(WRONG_INPUT) else { return };
    let input = rest.split('|').next().unwrap_or("");
    if let Some(put) = placed.get(input) {
        profile::unplace(put);
    }
    pend_refused(rid, window, input);
}

fn step_failed(code: &str, said: &str) -> String {
    let head = format!("Its setup step stopped with code {code}.");
    with_said(&head, said)
}

/// The launcher's line, then what the step printed last on lines of their own (when it did).
fn with_said(head: &str, said: &str) -> String {
    if said.is_empty() {
        return head.to_string();
    }
    format!("{head}\n{said}")
}

/// A setup step's `done` files as they were before it started: when each was last written, or
/// None when it wasn't there.
struct DoneBefore(Vec<(PathBuf, Option<std::time::SystemTime>)>);

impl DoneBefore {
    fn note(pr: &profile::Prepare, install: &Path) -> Self {
        let written = |p: &Path| std::fs::metadata(p).and_then(|m| m.modified()).ok();
        DoneBefore(pr.done_paths(install).into_iter().map(|p| (p.clone(), written(&p))).collect())
    }

    /// Whether this run finished the build: every `done` file there and written since it started
    /// (the last build's files don't count: they're there before an update's build has begun), or
    /// all there and the step said it was already built (`progress 1`). None: the step lists none.
    fn finished(&self, already_built: bool) -> Option<bool> {
        if self.0.is_empty() {
            return None;
        }
        let written = |p: &Path| std::fs::metadata(p).and_then(|m| m.modified()).ok();
        let all_there = self.0.iter().all(|(p, _)| p.exists());
        let all_new = self.0.iter().all(|(p, before)| written(p).is_some_and(|w| before.is_none_or(|b| w != b)));
        Some(all_new || (all_there && already_built))
    }
}

/// Start a program that may have only just been written (unpacked with the game). On Linux,
/// another thread starting a program at that moment holds the new file open for a few
/// milliseconds, and starting it fails with "Text file busy": it's tried again for up to half a
/// second.
fn spawn_just_written(c: &mut std::process::Command) -> std::io::Result<std::process::Child> {
    for _ in 0..20 {
        match c.spawn() {
            Err(e) if e.kind() == std::io::ErrorKind::ExecutableFileBusy => std::thread::sleep(std::time::Duration::from_millis(25)),
            started => return started,
        }
    }
    c.spawn()
}

/// Windows Security blocked the recomp's setup program. A code, not a sentence: the setup window
/// says it in the player's language (setupBlocked in app.js), and a reworded sentence here can't
/// quietly send the player back to "That copy didn't work".
const SETUP_BLOCKED: &str = "SETUP_BLOCKED";
/// Smart App Control blocked the recomp's setup program: `SETUP_UNSIGNED|<program>`.
const SETUP_UNSIGNED: &str = "SETUP_UNSIGNED|";

/// Why a recomp's setup program didn't start. A block by Windows comes back as its code: every
/// copy of the game would fail the same, so the window doesn't send the player off to try another.
fn setup_spawn_error(e: &std::io::Error, exe: &Path) -> String {
    if is_blocked(e) {
        return SETUP_BLOCKED.to_string();
    }
    if is_unsigned_block(e) {
        let program = exe.file_name().unwrap_or(exe.as_os_str()).to_string_lossy();
        return format!("{SETUP_UNSIGNED}{program}");
    }
    format!("Couldn't run its setup program: {e}")
}

/// Whether a setup failed because Windows blocked its setup program.
fn setup_blocked(said: &str) -> bool {
    said == SETUP_BLOCKED || said.starts_with(SETUP_UNSIGNED)
}

/// Whether a process is left in a process group: the setup step's (process_group(0) made the
/// step's id the group's), after the step itself ended.
#[cfg(unix)]
fn group_has_processes(group: u32) -> bool {
    extern "C" {
        fn kill(pid: std::ffi::c_int, sig: std::ffi::c_int) -> std::ffi::c_int;
    }
    let Ok(group) = std::ffi::c_int::try_from(group) else { return false };
    // Signal 0 sends nothing: it only says whether the group still has a process in it.
    unsafe { kill(-group, 0) == 0 }
}

/// Ends every process in the setup step's group, those whose parent has already ended too.
#[cfg(unix)]
fn end_group(group: u32) {
    extern "C" {
        fn kill(pid: std::ffi::c_int, sig: std::ffi::c_int) -> std::ffi::c_int;
    }
    const SIGKILL: std::ffi::c_int = 9;
    let Ok(group) = std::ffi::c_int::try_from(group) else { return };
    unsafe {
        kill(-group, SIGKILL);
    }
}

/// The CPU time the processes in a group use now, in clock ticks: when it grows, what the setup
/// step left running is still working. Linux reads it from /proc.
#[cfg(target_os = "linux")]
fn group_cpu_time(group: u32) -> u64 {
    let Ok(dir) = std::fs::read_dir("/proc") else { return 0 };
    let mut total = 0u64;
    for e in dir.flatten() {
        let Ok(stat) = std::fs::read_to_string(e.path().join("stat")) else { continue };
        total += stat_cpu_in_group(&stat, group).unwrap_or(0);
    }
    total
}

/// A /proc/<pid>/stat line's CPU time (utime + stime, and cutime + cstime: the children it has
/// already waited for), when the process is in the group. Without the children's time the group's
/// total drops each time a short-lived child (a compiler run) ends, and a build made of many of
/// them reads as idle. The program's name, in brackets, can hold spaces: the fields are counted
/// after its last ')'.
#[cfg(any(target_os = "linux", test))]
fn stat_cpu_in_group(stat: &str, group: u32) -> Option<u64> {
    let (_, rest) = stat.rsplit_once(')')?;
    let fields: Vec<&str> = rest.split_whitespace().collect();
    // After the name: state, ppid, pgrp, ... utime is the 14th field of the line, stime the 15th,
    // cutime and cstime the 16th and 17th.
    if fields.get(2)?.parse::<u32>().ok()? != group {
        return None;
    }
    let mut total = 0u64;
    for f in 11..=14 {
        total += fields.get(f)?.parse::<u64>().ok()?;
    }
    Some(total)
}

/// The same on a Mac, which has no /proc: what `ps` says for the group, in hundredths of a second.
/// `-S` adds in the children each process has already waited for, as on Linux.
#[cfg(all(unix, not(target_os = "linux")))]
fn group_cpu_time(group: u32) -> u64 {
    let Ok(out) = std::process::Command::new("ps").args(["-A", "-S", "-o", "pgid=", "-o", "time="]).output() else { return 0 };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut total = 0u64;
    for line in text.lines() {
        let mut w = line.split_whitespace();
        let in_group = w.next().and_then(|g| g.parse::<u32>().ok()) == Some(group);
        if !in_group {
            continue;
        }
        total += w.next().map(ps_hundredths).unwrap_or(0);
    }
    total
}

/// A time as `ps` writes it ("1-02:03:04", "2:03.45", "0:00.03"), in hundredths of a second.
#[cfg(any(all(unix, not(target_os = "linux")), test))]
fn ps_hundredths(time: &str) -> u64 {
    let (days, clock) = time.split_once('-').unwrap_or(("0", time));
    let mut secs = 0f64;
    for part in clock.split(':') {
        secs = secs * 60.0 + part.parse::<f64>().unwrap_or(0.0);
    }
    let days: f64 = days.parse().unwrap_or(0.0);
    ((days * 86400.0 + secs) * 100.0).round() as u64
}

/// Sends each line a setup step prints, until it closes its output. Read as bytes, not with
/// `lines()`: that stops at the first line that isn't UTF-8 (a step printing in its Windows code
/// page, or Latin-1), and the pipe closing with it ends the step on its next write.
fn send_lines(from: impl std::io::Read, to: std::sync::mpsc::Sender<String>) {
    use std::io::BufRead;
    let mut from = std::io::BufReader::new(from);
    let mut line = Vec::new();
    loop {
        line.clear();
        // Its output closed (0 bytes), or broken.
        let read = from.read_until(b'\n', &mut line).unwrap_or(0);
        if read == 0 {
            return;
        }
        let text = line.strip_suffix(b"\n").unwrap_or(&line);
        let text = text.strip_suffix(b"\r").unwrap_or(text);
        // Still read when nobody listens: a helper the step left running keeps printing.
        let _ = to.send(String::from_utf8_lossy(text).into_owned());
    }
}

/// Runs the recomp's setup step. `writing` is called once the step has started, when it can
/// write over the last build; a step that can't start (its program missing, no room, no Proton)
/// never calls it. `out` gets every line it prints (the full log the player can open or send).
fn run_prepare(pr: &profile::Prepare, install: &Path, copy: Option<&Path>, extra: &[String], report: &dyn Fn(f32, String), stopped: &dyn Fn() -> bool, writing: &dyn Fn(), out: Option<&std::fs::File>) -> Result<(), String> {
    run_prepare_idle(pr, install, copy, extra, report, stopped, writing, out, HANDOFF_IDLE_FOR, DONE_GRACE)
}

/// `run_prepare`, with how long a build it handed off to may sit idle and how long its `done` files
/// are still looked for after it ended (tests give them seconds).
#[allow(clippy::too_many_arguments)]
fn run_prepare_idle(pr: &profile::Prepare, install: &Path, copy: Option<&Path>, extra: &[String], report: &dyn Fn(f32, String), stopped: &dyn Fn() -> bool, writing: &dyn Fn(), out: Option<&std::fs::File>, idle_for: std::time::Duration, done_grace: std::time::Duration) -> Result<(), String> {
    use std::io::Write;
    let exe = pr.program_in(install).ok_or("Its setup program is missing. Reinstall the game.")?;
    // On Linux an AppImage is never run, its setup step included: Play unpacks the game first.
    if cfg!(target_os = "linux") && exe.extension().is_some_and(|x| x.eq_ignore_ascii_case("appimage")) {
        return Err(APPIMAGE_NOT_RUN.into());
    }
    if !setup_temp::room_for_setup(manage::free_space(install)) {
        return Err(setup_temp::NO_ROOM.into());
    }
    // A temp folder of its own on the game's drive, taken away however this returns.
    let mut temp = setup_temp::SetupTemp::make(install)?;
    let data = profile::data_dir(install);
    let _ = std::fs::create_dir_all(&data);
    // A Windows step on Linux (a Windows-only game's builder): through the same Proton the game
    // plays with, its paths given the way Windows programs read them there (Z:\home\...).
    let wine = pr.through_proton(install);
    let _w = profile::WineFill::new(wine);
    let as_given = |p: &Path| if wine { profile::wine_path(&p.to_string_lossy()) } else { p.to_string_lossy().to_string() };
    let args = prepare_args(pr, install, copy, extra);
    let mut c = if wine {
        let r = proton::runner().ok_or("This game's setup step is a Windows program, and it needs Proton to run on Linux. Settings → General → GE-Proton installs it in one press, then set the game up again.")?;
        let shared = proton::data_dir().ok_or("Couldn't find the launcher's Proton prefix.")?;
        proton::std_command(&r, &shared, &exe)
    } else {
        std::process::Command::new(&exe)
    };
    sysenv::clean_std(&mut c);
    // As for Play: the step can tell it was started from here (so it never updates itself), and
    // where to write.
    c.env("RECOMPLAUNCHER", "1").env("RECOMPLAUNCHER_VERSION", env!("CARGO_PKG_VERSION")).env("RECOMPLAUNCHER_DATA", as_given(&data));
    for (k, v) in pr.env_vars(install, copy) {
        c.env(k, v);
    }
    // After the step's own: the temp folder is the launcher's to give.
    for (k, v) in temp.env() {
        c.env(k, as_given(v));
    }
    // A setup step in an unpacked AppImage (its AppRun, or a program named inside it): what the
    // AppImage's runtime would have set.
    #[cfg(target_os = "linux")]
    for (k, v) in appimage_vars(&exe, install, sysenv::for_games("LD_LIBRARY_PATH")) {
        c.env(k, v);
    }
    c.args(&args).current_dir(exe.parent().unwrap_or(install)).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    // A group of its own: stopping setup stops the compilers and tools it started as well.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        c.process_group(0);
    }
    // The launcher killed or crashing (no Exit to stop it): on Linux the step goes with it.
    #[cfg(target_os = "linux")]
    die_with_launcher(&mut c);
    // The last build's `done` files as they are now: only ones written again count as this run's.
    let done_before = DoneBefore::note(pr, install);
    let started = spawn_just_written(&mut c);
    // The system's own words, for the log: for a block by Windows the window gets only its code.
    // The program's name only, not its folder: the log can go out with a report, and a path can
    // carry the player's account name.
    if let Err(e) = &started {
        let program = exe.file_name().unwrap_or(exe.as_os_str()).to_string_lossy();
        trail::note(format!("Setup step didn't start ({program}): {e}"));
    }
    let mut child = started.map_err(|e| setup_spawn_error(&e, &exe))?;
    // Started: from here it can write over the last build. (Not before: a step Windows Security
    // blocked never ran.)
    writing();
    // On Windows the same, through a job that ends the step (and what it started) when the
    // launcher is gone. Held until the step is.
    #[cfg(windows)]
    let job = win_job::kill_on_close(&child);
    // Whether the launcher sees everything the step started: its group on Unix, its job on Windows
    // (when one could be made).
    #[cfg(unix)]
    let sees_all = true;
    #[cfg(windows)]
    let sees_all = job.is_some();
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    if let Some(o) = child.stdout.take() {
        let tx = tx.clone();
        std::thread::spawn(move || send_lines(o, tx));
    }
    if let Some(e) = child.stderr.take() {
        let tx = tx.clone();
        std::thread::spawn(move || send_lines(e, tx));
    }
    drop(tx);
    // What it said last (not progress lines): when it stops on an error, that's usually why.
    let mut said = LastSaid::default();
    // Whether it said Windows' path limit stopped it, on any line: the reason is usually followed
    // by a stack trace.
    let mut too_long = false;
    // When it last printed anything: a step that goes quiet for SILENT_FOR has stopped working.
    let mut heard = Instant::now();
    // How far its last progress line said it was, kept on the bar while a hand-off builds.
    let pct_said = std::cell::Cell::new(0.0f32);
    // The last input it said is wrong (`wrong-input <id> <reason>`): when it then fails, that's why.
    let wrong_said: std::cell::RefCell<Option<(String, String)>> = std::cell::RefCell::new(None);
    let read = |said: &mut LastSaid, too_long: &mut bool, heard: &mut Instant| {
        while let Ok(l) = rx.try_recv() {
            *heard = Instant::now();
            // Every line, progress ones too: the full log is for whoever reads it to fix it.
            if let Some(mut f) = out {
                let _ = writeln!(f, "{}", without_codes(&l));
            }
            let mut w = l.splitn(3, ' ');
            let first = w.next();
            if first == Some("wrong-input") {
                if let Some(id) = w.next().map(str::trim).filter(|id| !id.is_empty()) {
                    *wrong_said.borrow_mut() = Some((id.to_string(), plain_line(w.next().unwrap_or(""))));
                }
            } else if first == Some("progress") {
                let pct = w.next().and_then(|x| x.parse::<f32>().ok()).unwrap_or(0.0).clamp(0.0, 1.0);
                pct_said.set(pct);
                report(pct, w.next().unwrap_or("").trim().to_string());
            } else if !l.trim().is_empty() {
                said.push(&l);
                *too_long |= setup_temp::says_too_long(&l);
            }
        }
    };
    // Whether a process the step started is still running (in its job or group), and the CPU time
    // all of them have used.
    let pid = child.id();
    #[cfg(unix)]
    let left_running = || group_has_processes(pid);
    #[cfg(windows)]
    let left_running = || job.as_ref().is_some_and(win_job::has_processes);
    #[cfg(unix)]
    let cpu_time = || group_cpu_time(pid);
    #[cfg(windows)]
    let cpu_time = || job.as_ref().map(win_job::cpu_time).unwrap_or(0);
    // Whatever the step started, ended: its job on Windows (which reaches processes whose parent
    // has already ended), its group elsewhere, and the step itself when it still runs.
    let end_step = |child: &mut std::process::Child| {
        #[cfg(windows)]
        if let Some(j) = job.as_ref() {
            win_job::end_all(j);
        }
        #[cfg(unix)]
        end_group(pid);
        kill_process_tree(child);
    };
    // Set once the step's own program has ended well but left its build running (handed off to
    // another program) with its `done` files not written yet: the setup waits for them.
    let mut handoff: Option<Handoff> = None;
    // Whether this run has built it: its `done` files written again, or it said it was already built.
    let built = || done_before.finished(pct_said.get() >= 1.0);
    loop {
        read(&mut said, &mut too_long, &mut heard);
        if let Some(h) = handoff.as_mut() {
            if built() == Some(true) {
                // Built. Anything still running (a helper that stays) keeps its temp folder.
                if left_running() {
                    temp.leave();
                }
                return Ok(());
            }
            let gone = !left_running();
            let now = Instant::now();
            h.look(now, &cpu_time, heard);
            let idle = h.idle_for(now) > idle_for;
            // Its last program ended right after writing the last of them.
            if gone && built() == Some(true) {
                return Ok(());
            }
            if gone || idle {
                if idle {
                    end_step(&mut child);
                }
                // The last of what it printed, which can arrive just after it closed.
                std::thread::sleep(std::time::Duration::from_millis(150));
                read(&mut said, &mut too_long, &mut heard);
                let said = said.text();
                trail::note(format!("Setup step's hand-off ended without its done files ({}); it said last: {}", if idle { "idle" } else { "gone" }, said.replace('\n', " | ")));
                return Err(with_said(HANDOFF_UNFINISHED, &said));
            }
            h.show(&said, pct_said.get(), report);
        } else if let Ok(Some(s)) = child.try_wait() {
            let left = left_running();
            // A step that hands its build off (starts the builder and ends) is waited for, until its
            // `done` files are written again. A step with no `done` list can't be told finished: it's done
            // when its program is, as before.
            if s.success() && left && built() == Some(false) {
                trail::note("Setup step's program ended and left its build running: waiting for its done files.");
                handoff = Some(Handoff::new(cpu_time(), Instant::now()));
                continue;
            }
            // What the step started and left running (a helper) goes on with the temp folder it
            // was given, so the folder stays until the next setup run.
            if left {
                temp.leave();
            }
            // Ended well, nothing left running, and what it says it builds isn't there: set up as it
            // is, the next Play would only run it again, so it's said now with what it printed.
            // Without a job (Windows couldn't make one) it can't be told whether anything still runs,
            // so it's taken as set up, as before.
            let unbuilt = s.success() && !left && sees_all && pr.done_in(install) == Some(false);
            if s.success() && !unbuilt {
                return Ok(());
            }
            // The last of what it printed, which can arrive just after it closed.
            std::thread::sleep(std::time::Duration::from_millis(150));
            read(&mut said, &mut too_long, &mut heard);
            if unbuilt {
                let appeared = done_within(pr, install, done_grace, stopped, &mut || read(&mut said, &mut too_long, &mut heard))?;
                if appeared {
                    return Ok(());
                }
                let said = said.text();
                trail::note(format!("Setup step ended well without its done files; it said last: {}", said.replace('\n', " | ")));
                // A wrong-input line counts only with a non-zero exit (docs/SETUP-INPUTS.md): a
                // step that ended well keeps the player's pick.
                return Err(with_said(HANDOFF_UNFINISHED, &said));
            }
            let said = said.text();
            let code = s.code().map(|c| c.to_string()).unwrap_or_else(|| "a signal".into());
            trail::note(format!("Setup step stopped with code {code}; it said last: {}", said.replace('\n', " | ")));
            if let Some((id, reason)) = wrong_said.take() {
                return Err(wrong_input(&id, &reason, &step_failed(&code, &said)));
            }
            if cfg!(windows) && too_long {
                return Err(setup_temp::too_long_with(&said));
            }
            return Err(step_failed(&code, &said));
        }
        if let Some(why) = step_given_up(stopped(), handoff.is_some(), heard.elapsed()) {
            end_step(&mut child);
            return Err(why.into());
        }
        std::thread::sleep(std::time::Duration::from_millis(60));
    }
}

/// Whether a setup step's `done` files are there within `grace`, looked for every DONE_LOOK_EVERY;
/// `between` reads what it printed meanwhile. Cancel ends the wait.
fn done_within(pr: &profile::Prepare, install: &Path, grace: std::time::Duration, stopped: &dyn Fn() -> bool, between: &mut dyn FnMut()) -> Result<bool, String> {
    let until = Instant::now() + grace;
    loop {
        if pr.done_in(install) != Some(false) {
            return Ok(true);
        }
        // Before the deadline: Stop pressed during the last wait is still a stop.
        if stopped() {
            return Err("Stopped.".into());
        }
        if Instant::now() >= until {
            return Ok(false);
        }
        std::thread::sleep(DONE_LOOK_EVERY);
        between();
    }
}

/// Why the wait for a setup step ends now, if it does. No time limit: a full build on a Steam Deck
/// can take hours. Cancel stops it any time, and a step that has printed nothing for SILENT_FOR is
/// given up on. Not once it has handed off: a builder started with no output (like `pythonw`)
/// never prints while it works, so the hand-off's own check (nothing printed and no CPU used for
/// HANDOFF_IDLE_FOR) decides when it has stopped.
fn step_given_up(stopped: bool, handing_off: bool, quiet_for: std::time::Duration) -> Option<&'static str> {
    if stopped {
        Some("Stopped.")
    } else if !handing_off && quiet_for > SILENT_FOR {
        Some("Its setup step stopped answering: it printed nothing for an hour.")
    } else {
        None
    }
}

/// A setup step's build, handed off to a program the step started before it ended: whether it's
/// still working (printing, or using the CPU), and what the setup shows meanwhile.
struct Handoff {
    cpu: u64,
    /// When the CPU time last grew (or the wait started).
    busy: Instant,
    /// When the CPU time was last read.
    looked: Instant,
    /// When it last printed anything.
    heard: Instant,
    /// The line the setup shows now, so it's sent only when it changes.
    shown: Option<String>,
}

impl Handoff {
    fn new(cpu: u64, now: Instant) -> Self {
        Handoff { cpu, busy: now, looked: now, heard: now, shown: None }
    }

    /// Notes what it did since: printed (`heard`), or used more CPU time (read every CPU_EVERY).
    fn look(&mut self, now: Instant, cpu_time: &dyn Fn() -> u64, heard: Instant) {
        self.heard = self.heard.max(heard);
        if now.saturating_duration_since(self.looked) < CPU_EVERY {
            return;
        }
        self.looked = now;
        let cpu = cpu_time();
        if cpu > self.cpu {
            self.busy = now;
        }
        self.cpu = cpu;
    }

    /// How long it has done nothing: no line printed, no CPU time used.
    fn idle_for(&self, now: Instant) -> std::time::Duration {
        now.saturating_duration_since(self.busy.max(self.heard))
    }

    /// "Still building…", with the last line it printed under it, kept at the step's last %.
    fn show(&mut self, said: &LastSaid, pct: f32, report: &dyn Fn(f32, String)) {
        let last = said.0.back().map(String::as_str).unwrap_or("");
        let text = with_said(STILL_BUILDING, last);
        if self.shown.as_deref() == Some(text.as_str()) {
            return;
        }
        report(pct, text.clone());
        self.shown = Some(text);
    }
}

/// Easy Setup off for new games (the Settings switch, stored as `easy_skip_all`). A game takes it as
/// its own mode when it's installed; games already installed keep theirs, whichever way it goes.
fn easy_skipped_for_all(ui: &Value) -> bool {
    ui.get("easy_skip_all").and_then(Value::as_bool).unwrap_or(false)
}

/// Skip Easy Setup ticked in the menu of a game that isn't installed yet (the list in Settings).
fn easy_skipped(ui: &Value, id: &str) -> bool {
    easy_skipped_for_all(ui) || ui.get("easy_skip").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(id)))
}

/// A Skip Easy Setup tick made before the game was installed, taken off the list: true when there
/// was one. The installed game keeps it as its own mode.
fn take_skip_choice(ui: &mut Value, id: &str) -> bool {
    let Some(list) = ui.get_mut("easy_skip").and_then(Value::as_array_mut) else { return false };
    let before = list.len();
    list.retain(|x| x.as_str() != Some(id));
    list.len() != before
}

/// A game being installed for the first time skips Easy Setup: its own tick (taken off the list),
/// or Easy Setup off for new games in Settings.
fn fresh_install_skips(ui: &mut Value, id: &str) -> bool {
    let ticked = take_skip_choice(ui, id);
    ticked || easy_skipped_for_all(ui)
}

/// The player sets this game up their own way (Skip Easy Setup): its own mode once installed, or
/// its tick or the Settings switch before. A game of several in one recomp follows its recomp.
pub(crate) fn player_sets_up(st: &App, id: &str) -> bool {
    let rid = setup_record_id(st, id);
    let l = st.lib.lock().unwrap();
    match l.installed.get(&rid) {
        Some(g) => g.player_sets_up(),
        None => easy_skipped(&l.settings.ui, id),
    }
}

/// The player's own launch options and automatic updates for a game and its mods.
#[tauri::command(async)]
fn set_game_options(st: State<'_, App>, id: String, args: Option<String>, auto_update: Option<bool>, rebuild_after_update: Option<bool>, mods_auto: Option<bool>) -> Res<Installed> {
    let g = {
        let mut l = st.lib.lock().unwrap();
        let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        if auto_update == Some(true) && g.local {
            return Err(Error::Msg("Untracked installations don't get automatic updates. Choose a project first.".into()));
        }
        if let Some(a) = args {
            launch_options::parse(&a).map_err(Error::Msg)?;
            g.args = a.trim().to_string();
        }
        if let Some(a) = auto_update {
            g.auto_update = a;
        }
        if let Some(r) = rebuild_after_update {
            g.rebuild_after_update = r;
        }
        if let Some(m) = mods_auto {
            g.mods_auto = m;
        }
        g.clone()
    };
    st.save();
    Ok(g)
}

// ---------- looks ----------

#[derive(Serialize)]
struct LooksInfo {
    /// Looks can be used with this game here.
    ok: bool,
    /// Why not, when they can't.
    why: String,
    look: String,
    amount: u8,
    /// Lines for the CRT shaders.
    lines: u32,
    /// The ReShade the launcher has.
    reshade: Option<String>,
    /// The player's newest screenshot without a look on, for the preview.
    shot: Option<String>,
}

/// Data the program carries compressed (see build.rs), as text again.
pub fn unpack(z: &[u8]) -> String {
    use std::io::Read;
    let mut s = String::new();
    let _ = flate2::read::DeflateDecoder::new(z).read_to_string(&mut s);
    s
}

/// The window's own data files, for when it can't read them itself (a strict content policy):
/// the looks and each language's text.
const UI_LANGS: &[(&str, &[u8])] = &[
    ("ar", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-ar.json.z"))),
    ("bg", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-bg.json.z"))),
    ("de", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-de.json.z"))),
    ("en-GB", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-en-GB.json.z"))),
    ("el", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-el.json.z"))),
    ("es-419", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-es-419.json.z"))),
    ("es", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-es.json.z"))),
    ("fr-CA", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-fr-CA.json.z"))),
    ("fr", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-fr.json.z"))),
    ("id", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-id.json.z"))),
    ("it", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-it.json.z"))),
    ("ja", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-ja.json.z"))),
    ("ko", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-ko.json.z"))),
    ("nl", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-nl.json.z"))),
    ("pl", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-pl.json.z"))),
    ("pt-BR", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-pt-BR.json.z"))),
    ("pt", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-pt.json.z"))),
    ("ru", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-ru.json.z"))),
    ("th", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-th.json.z"))),
    ("tr", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-tr.json.z"))),
    ("uk", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-uk.json.z"))),
    ("vi", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-vi.json.z"))),
    ("zh-Hans", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-zh-Hans.json.z"))),
    ("zh-Hant", include_bytes!(concat!(env!("OUT_DIR"), "/i18n-zh-Hant.json.z"))),
];

#[tauri::command(async)]
fn ui_data(name: String) -> Res<Value> {
    let text = if name == "looks" {
        looks::LOOKS_JSON.to_string()
    } else {
        UI_LANGS.iter().find(|(c, _)| *c == name).map(|(_, t)| unpack(t)).ok_or_else(|| Error::Msg("Unknown file.".into()))?
    };
    serde_json::from_str(&text).map_err(|e| Error::Msg(e.to_string()))
}

#[tauri::command(async)]
fn looks_info(app: AppHandle, st: State<'_, App>, id: String) -> Res<LooksInfo> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let prof = profile_of(&st, &id, &g);
    let pl = prof.as_ref().and_then(|p| p.looks.clone());
    let why = if cfg!(target_os = "macos") {
        "Shaders work on Windows and Linux.".to_string()
    } else if !cfg!(windows) && !looks::vkbasalt_installed() {
        VKBASALT_MISSING.to_string()
    } else if let Some(pl) = pl.as_ref().filter(|p| !p.allowed) {
        if pl.reason.is_empty() { "This game doesn't work with shaders.".into() } else { pl.reason.clone() }
    } else {
        String::new()
    };
    let cat = cached_catalog(&st);
    let lines = pl.as_ref().map(|p| p.lines).filter(|&n| n > 0).unwrap_or_else(|| looks::lines_for(catalog::app(&cat, &id).map(|e| str_of(e, "origin")).unwrap_or("")));
    let skip = looks::shots_with_look(&st.dir, &id);
    let shot = shots_shown(&app, &g.name).into_iter().find(|p| !skip.iter().any(|s| p.file_name().and_then(|n| n.to_str()) == Some(s))).map(|p| p.display().to_string());
    Ok(LooksInfo { ok: why.is_empty(), why, look: g.look.clone(), amount: g.look_amount, lines, reshade: looks::have_version(&st.dir), shot })
}

#[tauri::command(async)]
fn set_look(st: State<'_, App>, id: String, look: String, amount: Option<u8>) -> Res<Installed> {
    if !look.is_empty() && looks::find(&look).is_none() {
        return Err(Error::Msg("That shader isn't one the launcher has.".into()));
    }
    let g = {
        let mut l = st.lib.lock().unwrap();
        let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        g.look = look;
        if let Some(a) = amount {
            g.look_amount = a.min(100);
        }
        g.clone()
    };
    st.save();
    Ok(g)
}

/// A screenshot as a picture the preview can draw on (a data address, so it's never off limits to it).
#[tauri::command]
async fn look_picture(path: String) -> Res<String> {
    let p = shot_ok(&path)?;
    tauri::async_runtime::spawn_blocking(move || -> Res<String> {
        let img = image::open(&p).map_err(|e| Error::Msg(e.to_string()))?;
        let img = if img.width() > 1920 { img.resize(1920, 1920 * img.height() / img.width().max(1), image::imageops::FilterType::Triangle) } else { img };
        let mut out = std::io::Cursor::new(Vec::new());
        img.to_rgb8().write_to(&mut out, image::ImageFormat::Jpeg).map_err(|e| Error::Msg(e.to_string()))?;
        Ok(format!("data:image/jpeg;base64,{}", media::base64(out.get_ref())))
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?
}

pub(crate) fn cached_catalog(st: &App) -> Value {
    catalog::with_mine(&st.dir, catalog_on_disk(&st.dir.join("cache/pc-catalog.json")))
}

/// The list on disk, read again only when the file changed (its size or time): a game page, the
/// Library and the scans as the window opens each ask for it, and it's a big file.
fn catalog_on_disk(file: &Path) -> Value {
    look_in_catalog(file, Value::clone)
}

/// `look` at the list on disk (Null when there isn't one) without copying it.
fn look_in_catalog<T>(file: &Path, look: impl FnOnce(&Value) -> T) -> T {
    static READ: Mutex<Option<(PathBuf, std::time::SystemTime, u64, Value)>> = Mutex::new(None);
    let Some((time, len)) = std::fs::metadata(file).ok().and_then(|m| Some((m.modified().ok()?, m.len()))) else { return look(&Value::Null) };
    if let Some((p, t, l, v)) = READ.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        if p == file && *t == time && *l == len {
            return look(v);
        }
    }
    let cat: Value = std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let out = look(&cat);
    if !cat.is_null() {
        *READ.lock().unwrap_or_else(|e| e.into_inner()) = Some((file.to_path_buf(), time, len, cat));
    }
    out
}

/// One recomp's entry as `cached_catalog` has it (Null when it isn't listed), without copying the
/// whole list: a page of labels asks for one entry each.
fn cached_entry(dir: &Path, id: &str) -> Value {
    let listed = look_in_catalog(&dir.join("cache/pc-catalog.json"), |list| catalog::app_in_list(list, id).cloned());
    let one = catalog::with_mine(dir, json!({ "apps": Vec::from_iter(listed) }));
    catalog::app(&one, id).cloned().unwrap_or(Value::Null)
}

/// Said for a link that isn't a project the launcher can read, or one with no release to install.
const CANT_READ: &str = "We couldn't read that project. Check the link, or make sure it has a release with your builds.";

/// The project a pasted link is: GitHub, GitLab or SourceForge by its address; any other server
/// only when it answers as a Forgejo or Gitea server does (their addresses are their own).
pub(crate) async fn repo_of_link(st: &App, link: &str) -> Res<String> {
    if let Some(r) = catalog::repo_from_link(link) {
        return Ok(r);
    }
    let Some((host, owner, name)) = catalog::forgejo_from_link(link) else { return Err(Error::Msg(CANT_READ.into())) };
    if !catalog::forgejo_server(&st.http, &host).await {
        return Err(Error::Msg(CANT_READ.into()));
    }
    let repo = format!("forgejo:{host}/{owner}/{name}");
    trail::note(format!("Add a Recomp: {host} is a Forgejo server, so {repo}"));
    Ok(repo)
}

/// What a GitHub repo is, read before it's added: the catalog's entry when it has one; else the
/// game and console its description, topics and README point at, a catalog game it looks like, and
/// art from SteamGridDB when the player gave their key.
#[tauri::command]
async fn github_lookup(st: State<'_, App>, link: String, sgdb_key: Option<String>) -> Res<Value> {
    let repo = repo_of_link(&st, &link).await?;
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let apps = cat.get("apps").and_then(Value::as_array).cloned().unwrap_or_default();
    if let Some(a) = apps.iter().find(|a| str_of(a, "repo").eq_ignore_ascii_case(&repo)) {
        return Ok(json!({"repo": repo, "known": {"id": str_of(a, "id"), "name": str_of(a, "name")}}));
    }
    let os = github_os(&st, &repo).await?;
    // A GitLab or SourceForge project: only its releases are read (through the site), so its name
    // stands in for what GitHub would say about it.
    let lab = catalog::site_only(&repo);
    let api = if lab { String::new() } else { format!("https://api.github.com/repos/{repo}") };
    let get = |url: String, raw: bool| {
        let mut r = st.http.get(url).timeout(std::time::Duration::from_secs(10));
        if raw {
            r = r.header("Accept", "application/vnd.github.raw");
        }
        r.send()
    };
    let fj = catalog::is_forgejo(&repo);
    let (info, readme) = if fj {
        catalog::forgejo_info(&st.http, &repo).await
    } else if lab {
        (Value::Null, String::new())
    } else {
        let (info, readme) = tokio::join!(get(api.clone(), false), get(format!("{api}/readme"), true));
        let info: Value = match info {
            Ok(r) if r.status().is_success() => r.json().await.unwrap_or(Value::Null),
            _ => Value::Null,
        };
        let readme = match readme {
            Ok(r) if r.status().is_success() => r.text().await.unwrap_or_default(),
            _ => String::new(),
        };
        (info, readme)
    };
    let path = catalog::host_path(&repo).to_string();
    let desc = str_of(&info, "description").to_string();
    let topics: Vec<String> = info.get("topics").and_then(Value::as_array).map(|l| l.iter().filter_map(|t| t.as_str().map(str::to_string)).collect()).unwrap_or_default();
    // The game: a catalog game the repo names in its own words first, then what its description,
    // README and name point at. With a SteamGridDB key, the first of those SteamGridDB knows,
    // under its name there.
    let cands = ghinfo::game_candidates(&path, &desc, &readme);
    let hay = format!(" {} ", ghinfo::norm(&format!("{} {} {}", path.replace(['/', '-', '_'], " "), desc, readme.chars().take(1500).collect::<String>())));
    let from_cat = apps
        .iter()
        .filter_map(|a| {
            let g = str_of(a, "game");
            let n = ghinfo::norm(g);
            (n.len() >= 6 && hay.contains(&format!(" {n} "))).then(|| g.to_string())
        })
        .max_by_key(|g| g.len());
    let mut game = from_cat.clone().or_else(|| cands.first().cloned());
    let origin = ghinfo::console_of(&topics, &desc, &readme);
    // A catalog game with the same name: likely the same game, maybe another recomp of it.
    let similar = game.as_ref().and_then(|g| {
        let want = ghinfo::norm(g);
        apps.iter().find(|a| {
            let (gn, nn) = (ghinfo::norm(str_of(a, "game")), ghinfo::norm(str_of(a, "name")));
            want.len() >= 3 && (gn == want || nn == want || (want.len() >= 6 && (nn.contains(&want) || (!gn.is_empty() && want.contains(&gn) && gn.len() >= 6))))
        })
    });
    let mut art = json!({"covers": [], "heroes": [], "logos": []});
    let mut art_error = String::new();
    if let Some(k) = sgdb_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        let tries: Vec<String> = from_cat.into_iter().chain(cands.iter().cloned()).take(5).collect();
        for t in tries {
            match ghinfo::find(&st.http, k, &t).await {
                Ok(Some((id, name))) => {
                    art = ghinfo::art_of(&st.http, k, id).await;
                    game = Some(name);
                    break;
                }
                Ok(None) => {}
                Err(e) => {
                    art_error = e;
                    break;
                }
            }
        }
    }
    Ok(json!({
        "repo": repo,
        "known": Value::Null,
        "os": os,
        // The project's own name; the game it's a recomp of goes in "game" (Show Game Names uses it).
        "name": catalog::name_from_repo(&path),
        "game": game.unwrap_or_default(),
        "origin": origin,
        "blurb": desc,
        "similar": similar.map(|a| json!({"id": str_of(a, "id"), "name": str_of(a, "name")})),
        "art": art,
        "art_error": art_error,
        "hero_default": if lab { String::new() } else { format!("https://opengraph.githubassets.com/1/{repo}") },
        "host": if fj { "forgejo" } else if lab { "gitlab" } else { "github" },
    }))
}

/// Art for a game from SteamGridDB, with the player's key.
#[tauri::command]
async fn github_art(st: State<'_, App>, game: String, sgdb_key: String) -> Res<Value> {
    ghinfo::art(&st.http, sgdb_key.trim(), &game).await.map_err(Error::Msg)
}

/// The system its releases have a version for: this PC's, or Windows through Proton.
async fn github_os(st: &App, repo: &str) -> Res<&'static str> {
    let rels: Vec<Release> = serde_json::from_value(catalog::releases(&st.http, &st.dir, repo, true).await.map_err(|_| Error::Msg(CANT_READ.into()))?.data).unwrap_or_default();
    if rels.is_empty() {
        return Err(Error::Msg(CANT_READ.into()));
    }
    let (here, arch) = (assets::os_now(), assets::arch_now());
    let has = |os: &str| rels.iter().any(|r| !r.draft && assets::pick(&r.assets, os, arch, None).is_some());
    if has(here) {
        Ok(here)
    } else if here == "linux" && (has("windows") || rels.iter().any(|r| !r.draft && assets::pick(&r.assets, "windows", "x64", None).is_some())) {
        // A Windows-only one on Linux: added as that, and it plays through Proton (its page offers
        // to turn Proton on when it's off).
        Ok("windows")
    } else {
        let name = match here {
            "windows" => "Windows",
            "macos" => "Mac",
            _ => "Linux",
        };
        Err(Error::Msg(format!("Its releases have no {name} version.")))
    }
}

/// What the player can set on a game they added themselves.
const MINE_FIELDS: &[&str] = &["name", "game", "origin", "blurb", "cover", "hero", "logo"];

/// Add a recomp by its GitHub link. One the catalog already lists is that one; another becomes the
/// player's own entry, with what its repo says about itself and what the player set (`info`: name,
/// game, origin, cover, hero, logo), once its releases have a version for this PC. Returns
/// { id, known, name }.
#[tauri::command]
async fn add_github(_app: AppHandle, st: State<'_, App>, link: String, info: Option<Value>) -> Res<Value> {
    let repo = repo_of_link(&st, &link).await?;
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let same = |a: &Value| str_of(a, "repo").eq_ignore_ascii_case(&repo);
    if let Some(a) = cat.get("apps").and_then(Value::as_array).and_then(|l| l.iter().find(|a| same(a))) {
        return Ok(json!({"id": str_of(a, "id"), "known": true, "name": str_of(a, "name")}));
    }
    let os = github_os(&st, &repo).await?;
    let rels: Vec<Release> = serde_json::from_value(catalog::releases(&st.http, &st.dir, &repo, false).await?.data).unwrap_or_default();
    // What the repo says about itself, when GitHub answers (it's fine without). A GitLab
    // project's (or a SourceForge one's) releases are all that's read of it.
    let lab = catalog::site_only(&repo);
    let fj = catalog::is_forgejo(&repo);
    let meta: Value = if fj {
        catalog::forgejo_info(&st.http, &repo).await.0
    } else if lab {
        Value::Null
    } else {
        match st.http.get(format!("https://api.github.com/repos/{repo}")).timeout(std::time::Duration::from_secs(10)).send().await {
            Ok(r) if r.status().is_success() => r.json().await.unwrap_or(Value::Null),
            _ => Value::Null,
        }
    };
    let path = catalog::host_path(&repo).to_string();
    let owner = path.split('/').next().unwrap_or("").to_string();
    let id: String = format!("{}-{}", if catalog::is_sourceforge(&repo) { "sf" } else if fj { "fj" } else if lab { "gl" } else { "gh" }, path.to_lowercase().replace('/', "-")).chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '-' }).collect();
    let newest = rels.iter().find(|r| !r.draft);
    let mut entry = json!({
        "id": id,
        "name": catalog::name_from_repo(&path),
        "repo": repo,
        "author": owner,
        "blurb": str_of(&meta, "description"),
        "systems": [os],
        "hero": if lab { String::new() } else { format!("https://opengraph.githubassets.com/1/{repo}") },
        "released": newest.and_then(|r| r.published_at.clone()).unwrap_or_default(),
        "stars": meta.get("stargazers_count").or_else(|| meta.get("stars_count")).cloned().unwrap_or(Value::Null),
        "custom": true,
    });
    if fj {
        entry["host"] = json!("forgejo");
    } else if lab {
        entry["host"] = json!("gitlab");
    }
    if let Some(i) = info.as_ref().and_then(Value::as_object) {
        set_mine_fields(&mut entry, i);
    }
    {
        let _turn = catalog::MINE_TURN.lock().unwrap_or_else(|e| e.into_inner());
        let mut list = catalog::mine(&st.dir);
        list.retain(|e| str_of(e, "id") != id);
        list.push(entry.clone());
        catalog::save_mine(&st.dir, &list)?;
    }
    Ok(json!({"id": id, "known": false, "name": str_of(&entry, "name")}))
}

fn set_mine_fields(entry: &mut Value, i: &serde_json::Map<String, Value>) {
    for k in MINE_FIELDS {
        if let Some(v) = i.get(*k).and_then(Value::as_str) {
            let v: String = v.trim().chars().take(if *k == "blurb" { 600 } else { 300 }).collect();
            // Pictures from the web only (https), or none.
            if ["cover", "hero", "logo"].contains(k) && !(v.is_empty() || v.starts_with("https://")) {
                continue;
            }
            if v.is_empty() && *k == "name" {
                continue;
            }
            entry[*k] = Value::String(v);
        }
    }
}

/// Edit Game Info: the player changes a game they added themselves.
#[tauri::command(async)]
fn update_mine(st: State<'_, App>, id: String, info: Value) -> Res<()> {
    let _turn = catalog::MINE_TURN.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = catalog::mine(&st.dir);
    let e = list.iter_mut().find(|e| str_of(e, "id") == id).ok_or_else(|| Error::Msg("Only games you added yourself can be changed.".into()))?;
    if let Some(i) = info.as_object() {
        set_mine_fields(e, i);
    }
    catalog::save_mine(&st.dir, &list)?;
    Ok(())
}

/// Take a recomp the player added by its link back out (when it isn't installed).
#[tauri::command(async)]
fn remove_github(st: State<'_, App>, id: String) -> Res<()> {
    let _turn = catalog::MINE_TURN.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = catalog::mine(&st.dir);
    list.retain(|e| str_of(e, "id") != id);
    catalog::save_mine(&st.dir, &list)?;
    art::drop_set(&st, &id);
    Ok(())
}

/// A recomp's games (games.rs): its developer's list (the file in its release, or the catalog's
/// copy of it), else the catalog entry's. Fewer than two: none.
pub(crate) fn games_of(st: &App, id: &str, g: &Installed) -> Vec<games::Game> {
    let cat = cached_catalog(st);
    installed_games(g, catalog::app(&cat, id).unwrap_or(&Value::Null))
}

fn installed_games(g: &Installed, entry: &Value) -> Vec<games::Game> {
    let own = profile::release_profile(&g.path).and_then(|r| r.profile.games).or_else(|| profile::catalog_games(g, entry));
    games::of(own.as_ref(), entry)
}

/// One game of a recomp that carries several, by its full id (cogbox--gow2): the recomp's id, its
/// install, the game and all its games. None for anything else (an installed id always wins).
pub(crate) struct GamePick {
    pub recomp: String,
    pub g: Installed,
    pub game: games::Game,
    pub all: Vec<games::Game>,
}

pub(crate) fn game_of(st: &App, full: &str) -> Option<GamePick> {
    let (recomp, sub) = games::split(full)?;
    let g = {
        let l = st.lib.lock().unwrap();
        if l.installed.contains_key(full) {
            return None;
        }
        l.installed.get(recomp).cloned()?
    };
    let all = games_of(st, recomp, &g);
    let game = all.iter().find(|x| x.id == sub)?.clone();
    Some(GamePick { recomp: recomp.to_string(), g, game, all })
}

/// The recomp a game id belongs to: itself for anything but one game of a recomp.
pub(crate) fn recomp_of(st: &App, id: &str) -> String {
    game_of(st, id).map(|p| p.recomp).unwrap_or_else(|| id.to_string())
}

/// The release a game's last setup that worked finished on: one game of several's own, else the
/// recomp's whole setup.
fn mark_of<'a>(g: &'a Installed, sub: Option<&str>) -> &'a str {
    let own = sub.and_then(|s| g.games.get(s)).map(|x| x.set_up.as_str()).filter(|m| !m.is_empty());
    own.unwrap_or(&g.set_up)
}

/// Whether a game's last build was cut short, read as mark_of reads its release: one game of
/// several's own once it has its own build (or its own cut short), else the whole recomp's. So a
/// game's own build that worked counts, whatever the recomp's says.
fn cut_of(g: &Installed, sub: Option<&str>) -> bool {
    let own = sub.and_then(|s| g.games.get(s)).filter(|x| !x.set_up.is_empty() || x.build_cut);
    own.map_or(g.build_cut, |x| x.build_cut)
}

/// A game's setup mark and whether its build was cut short (mark_of, cut_of). An edition goes by
/// its own only: the release's whole setup says nothing about which edition it set up.
fn marks_of<'a>(g: &'a Installed, sub: Option<&str>, edition: bool) -> (&'a str, bool) {
    match sub.filter(|_| edition) {
        Some(s) => g.games.get(s).map_or(("", false), |x| (x.set_up.as_str(), x.build_cut)),
        None => (mark_of(g, sub), cut_of(g, sub)),
    }
}

/// Set up, or why not, as Play gives it (`p` scoped to one game of several when it's that game's,
/// `sub` naming it): from what the library has picked. A setup from an older launcher is read
/// first, so the answer never comes before it.
fn game_status(st: &App, g: &Installed, p: &profile::Profile, sub: Option<&str>) -> setup_state::Status {
    let read;
    let g = if g.upgrade.is_some() {
        upgrade_setup(st, &g.id);
        read = st.lib.lock().unwrap().installed.get(&g.id).cloned().unwrap_or_else(|| g.clone());
        &read
    } else {
        g
    };
    let rows = inputs::rows(p, g, &st.dir).unwrap_or_default();
    let edition = sub.is_some_and(|s| games::is_edition(&games_of(st, &g.id, g), s));
    let (set_up, cut) = marks_of(g, sub, edition);
    let facts = setup_state::Facts { profile: p, game: g, rows: &rows, set_up, cut, own_program: false, skipped: false };
    setup_state::of(&facts)
}

/// Once, at startup (and before any game's answer, so none comes first): every game set up by a
/// launcher from before format 3 (see upgrade_setup).
fn upgrade_setups(st: &App) {
    let ids: Vec<String> = st.lib.lock().unwrap().installed.iter().filter(|(_, g)| g.upgrade.is_some()).map(|(k, _)| k.clone()).collect();
    for id in ids {
        upgrade_setup(st, &id);
    }
}

/// The release mark for a game set up by a launcher from before this one, when that setup is due a
/// new build: not the installed release, so it builds again on the next Play, in the Finish the
/// Update window, as after any new release.
const SET_UP_BEFORE: &str = "before";

/// A game set up by a launcher from before format 3 (library_convert keeps how in `upgrade`) gets
/// the release it's installed on as the one it was set up on, when its setup was current then:
/// named files set up, or a copy picked (or already where the game reads it, or built), with the
/// `prepare.version` the manifest still has. One that was set up and due a new build then is
/// marked as set up before (SET_UP_BEFORE), and builds again on the next Play. Never a build just
/// for this launcher.
fn upgrade_setup(st: &App, id: &str) {
    let Some(g) = st.lib.lock().unwrap().installed.get(id).cloned().filter(|g| g.upgrade.is_some()) else { return };
    let was = g.upgrade.clone().unwrap_or_default();
    let then = profile_of(st, id, &g).and_then(|p| old_setup(&p, &g, &was));
    let mut lib = st.lib.lock().unwrap();
    let Some(x) = lib.installed.get_mut(id).filter(|x| x.upgrade.is_some()) else { return };
    x.upgrade = None;
    if let Some(current) = then {
        let mark = if current { x.tag.clone() } else { SET_UP_BEFORE.to_string() };
        x.set_up = mark.clone();
        for sub in &was.games_ready {
            x.games.entry(sub.clone()).or_default().set_up = mark.clone();
        }
        let how = if current { format!("kept as set up on {mark}") } else { "due a new build, which the next Play makes".to_string() };
        trail::note(format!("Setup {id}: set up by an older launcher, {how}"));
    }
    drop(lib);
    st.save();
}

/// How a game was set up by a launcher from before format 3: None, not set up; Some(true), set up
/// and current (what that launcher's Play said); Some(false), set up and due a new build (another
/// `prepare.version` than the manifest has now).
fn old_setup(p: &profile::Profile, g: &Installed, was: &library::SetupUpgrade) -> Option<bool> {
    let lifted_only = p.inputs.iter().all(|i| i.lifted || !i.picked());
    let set_up = if lifted_only { inputs::main_path(p, g).is_some() || p.build_done(&g.path) == Some(true) } else { was.inputs_ready || !was.games_ready.is_empty() };
    if !set_up {
        return None;
    }
    let version = p.prepare.as_ref().map(|pr| pr.version.as_str()).unwrap_or("");
    Some(p.prepare.is_none() || version == was.prepare_version)
}

/// Every installed recomp that carries several games, with them: the Library's tiles.
#[derive(Serialize)]
struct GameSet {
    games: Vec<games::Game>,
    /// By game id: its inputs are set up (or it has none to set up).
    ready: std::collections::BTreeMap<String, bool>,
    /// A game in several editions, by its first entry's id: the edition the player plays (none
    /// picked or set up yet: no entry).
    editions: std::collections::BTreeMap<String, String>,
    /// The player sets it up (Easy Setup skipped, or a program they picked): Play sends no game's
    /// options, and every game is picked in the recomp's own menu.
    own: bool,
}

#[tauri::command(async)]
fn recomp_games(st: State<'_, App>) -> std::collections::BTreeMap<String, GameSet> {
    let list: Vec<(String, Installed)> = st.lib.lock().unwrap().installed.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    list.into_iter().filter_map(|(id, g)| Some((id.clone(), game_set(&st, &id, &g)?))).collect()
}

/// One installed recomp's games, or None when it carries one.
fn game_set(st: &App, id: &str, g: &Installed) -> Option<GameSet> {
    let all = games_of(st, id, g);
    if all.is_empty() {
        return None;
    }
    // Set up by the player, Play asks for nothing (see start_game_with_monitor_context), so no
    // game waits for setup either.
    let own = own_road(st, id, g).is_some();
    let whole = if own { None } else { profile_of(st, id, g) };
    let ready = all
        .iter()
        .map(|game| {
            let ok = match whole.as_ref().filter(|p| !p.inputs.is_empty()) {
                None => true,
                Some(p) => {
                    let mut scoped = p.clone();
                    games::scope(&mut scoped, game, &all);
                    scoped.inputs.is_empty() || game_status(st, g, &scoped, Some(&game.id)).ready
                }
            };
            (game.id.clone(), ok)
        })
        .collect();
    let editions = all.iter().filter(|x| x.edition_of.is_empty()).filter_map(|x| Some((x.id.clone(), edition_shown(g, &all, &x.id)?))).collect();
    Some(GameSet { games: all, ready, editions, own })
}

/// The edition the player plays of the game whose first entry is `lead`: see games::shown_edition.
pub(crate) fn edition_shown(g: &Installed, all: &[games::Game], lead: &str) -> Option<String> {
    games::shown_edition(all, lead, g.editions.get(lead).map(String::as_str), &g.games)
}

/// An installed release that is one game in several editions, by its own id: the full id of the
/// edition played, else of its first. None for anything else.
fn release_edition(st: &App, id: &str) -> Option<String> {
    let g = st.lib.lock().unwrap().installed.get(id).cloned()?;
    edition_to_play(id, &g, &games_of(st, id, &g))
}
fn edition_to_play(id: &str, g: &Installed, all: &[games::Game]) -> Option<String> {
    let lead = games::one_game(all)?;
    Some(games::full(id, &edition_shown(g, all, lead).unwrap_or_else(|| lead.to_string())))
}

/// The edition of a game the player plays from now on (Easy Setup's first page, Change Edition),
/// by its full id. Only the pick is kept here. One edition at a time: once the picked one is set
/// up, the others give up their setup (drop_editions: their mark, a build cut short, and the files
/// only they ask for), so going back to one is a new Easy Setup. Until then nothing is lost: picking
/// the old one again plays it as before. Saves, play time, achievements and built files stay, and
/// the player's own files are kept (a copy inside the game folder is moved out to Game Copies).
#[tauri::command(async)]
fn edition_pick(st: State<'_, App>, id: String) -> Res<()> {
    let pick = game_of(&st, &id).filter(|p| games::is_edition(&p.all, &p.game.id)).ok_or_else(|| Error::Msg("That isn't an edition of a game.".into()))?;
    let rid = pick.recomp.clone();
    if setup_busy(&rid) || pick.all.iter().any(|x| setup_busy(&games::full(&rid, &x.id))) || st.running.lock().unwrap().contains_key(&rid) {
        return Err(Error::Msg("Close the game or stop setup first.".into()));
    }
    let lead = games::lead(&pick.game).to_string();
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(&rid).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    g.editions.insert(lead, pick.game.id.clone());
    drop(l);
    st.save();
    Ok(())
}

/// Every other edition of `keep`'s game gives up its setup, once `keep` is set up (setup_work).
/// The files they alone asked for lose their link; one inside the game folder is the player's own
/// copy, which nothing would know of any more (uninstall finds them through the links), so it's
/// moved out to Game Copies first, as uninstall does; if it can't be, its link stays. Gives where
/// each one went.
fn drop_editions(g: &mut Installed, all: &[games::Game], keep: &str) -> Vec<PathBuf> {
    let mut moved = vec![];
    let Some(game) = all.iter().find(|x| x.id == keep) else { return moved };
    for other in games::group(all, games::lead(game)).into_iter().filter(|x| x.id != keep) {
        if let Some(own) = g.games.get_mut(&other.id) {
            own.set_up.clear();
            own.build_cut = false;
        }
        // Only the files no other game asks for: a shared one (an update both read) stays.
        for input in other.inputs.iter().filter(|i| !all.iter().any(|x| x.id != other.id && x.inputs.contains(i))) {
            if let Some(c) = g.setup_inputs.get(input).filter(|c| library::inside(c, &g.path) && c.is_file() && !c.is_symlink()) {
                match save_copy_out(&g.path, &g.id, c) {
                    Some(to) => moved.push(to),
                    None => continue,
                }
            }
            g.setup_inputs.remove(input);
            g.freed_inputs.remove(input);
        }
    }
    moved
}

/// The profile that sets an installed game up, for Play, Easy Setup, its settings and the rest. Only
/// ours' mods parts (Origin::None) set nothing up: then there's none, as before ours had them, and
/// only the Mods tab reads them (profile_with_mods).
fn profile_of(st: &App, id: &str, g: &Installed) -> Option<profile::Profile> {
    profile_with_mods(st, id, g).filter(|p| p.origin.sets_up())
}

/// An installed game's profile, also when it's only ours' mods parts: for its mods.
fn profile_with_mods(st: &App, id: &str, g: &Installed) -> Option<profile::Profile> {
    let cat = cached_catalog(st);
    let entry = catalog::app(&cat, id).cloned().unwrap_or(Value::Null);
    profile::find_for(g, &entry).map(|mut p| {
        p.windows_build = Some(is_windows_build(g));
        if let Some(pr) = p.prepare.as_mut() {
            pr.windows_build = p.windows_build;
        }
        // Optional inputs this launcher can't use (newer shared types, DLSS without an RTX card).
        inputs::prepare(&mut p, dlss::applies(&st.dir));
        p.input_paths = inputs::available(&p, g, &st.dir);
        p.slider_vals = g.slider_vals.clone();
        p.add_screen_choices(screen_now());
        p
    })
}

/// The main monitor's size in pixels, for Match My Screen: read when the launcher starts, when a
/// game's settings open, and before each Play.
static SCREEN: Mutex<Option<(u32, u32)>> = Mutex::new(None);

fn screen_now() -> Option<(u32, u32)> {
    *SCREEN.lock().unwrap()
}

fn read_screen(app: &AppHandle) {
    let m = app.primary_monitor().ok().flatten().or_else(|| app.get_webview_window("main").and_then(|w| w.current_monitor().ok().flatten())).or_else(|| app.available_monitors().ok().and_then(|l| l.into_iter().next()));
    if let Some(m) = m {
        let s = m.size();
        if s.width > 0 && s.height > 0 {
            *SCREEN.lock().unwrap() = Some((s.width, s.height));
        }
    }
}

/// Whether a code is how this game closes when it's quit normally: "ok" for it in the profile's
/// exit_codes.
fn quit_code(prof: Option<&profile::Profile>, c: i32) -> bool {
    let key = (c as u32).to_string();
    prof.and_then(|p| p.exit_codes.get(&key).or_else(|| p.exit_codes.get(&c.to_string()))).map(|s| s.trim().eq_ignore_ascii_case("ok")).unwrap_or(false)
}

/// A copy just picked (`fresh`) that's the game's own folder, or a folder around it (the folder
/// games are installed in), isn't the player's copy of the game: refused with a plain reason. Not
/// when the game reads its files from its own folder (`into: "."`, or a disc the launcher unpacks
/// there), and never for a copy set up before (an adopted game inside the player's copy). Then
/// the copy's own checks.
fn copy_ok(need: &profile::GameCopy, copy: &Path, install: &Path, fresh: bool) -> Result<(), String> {
    let canon = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let (c, i) = (canon(copy), canon(install));
    let reads_own = need.into.trim().trim_matches(['/', '\\']) == "." || !need.extract.is_empty();
    if fresh && !install.as_os_str().is_empty() {
        if c == i && !reads_own {
            return Err("That's the game's own folder, where the launcher installed it. Pick your copy of the game: the disc image or the folder with the original game's files.".into());
        }
        if c != i && i.starts_with(&c) {
            return Err("That's the folder the launcher installs games into. Pick your copy of the game: the disc image or the folder with the original game's files.".into());
        }
    }
    profile::check_copy(need, copy)
}

/// Easy Setup's answer for a game (`p` scoped to one game of several when it's that game's, `sub`
/// naming it): set up, or why not. The page and Play read the same one; this one also says the
/// player's own program and Skip Easy Setup.
fn easy_status(st: &App, id: &str, g: &Installed, p: &profile::Profile, sub: Option<&str>) -> setup_state::Status {
    if let Some(picked) = own_road(st, id, g) {
        let own_program = picked.is_some();
        let skipped = player_sets_up(st, id);
        let rows: Vec<inputs::Row> = vec![];
        return setup_state::of(&setup_state::Facts { profile: p, game: g, rows: &rows, set_up: "", cut: false, own_program, skipped });
    }
    game_status(st, g, p, sub)
}

/// Set up and ready to start as it is, by the same answer Play and the game's page give (one game
/// of several judged with its own files): for what starts it without the launcher, like Steam.
pub(crate) fn plays_as_set_up(st: &App, recomp: &str, g: &Installed, game: Option<(&games::Game, &[games::Game])>) -> bool {
    let Some(whole) = profile_of(st, recomp, g) else { return true };
    let mut p = whole.clone();
    if let Some((x, all)) = game {
        games::scope(&mut p, x, all);
    }
    let sub = game.map(|(x, _)| x.id.as_str());
    easy_status(st, recomp, g, &p, sub).ready
}

/// The game as Play starts it once it's built: the files it no longer reads (gone with Free Up
/// Space) are left out, and named as skipped, so their placeholders in the setup step's arguments
/// aren't taken for misspelled ones.
fn without_freed(p: &profile::Profile, rows: &[inputs::Row]) -> profile::Profile {
    let mut now = p.clone();
    inputs::leave_out(&mut now, &freed(p, rows));
    now
}

/// The files the player picks that aren't optional and have no file now.
fn freed(p: &profile::Profile, rows: &[inputs::Row]) -> Vec<String> {
    let has = |id: &str| rows.iter().any(|r| r.id == id && r.path.is_some());
    p.inputs.iter().filter(|i| i.picked() && !i.optional && !has(&i.id)).map(|i| i.id.clone()).collect()
}

/// The setup step run again from what it kept (prepare.keeps_copy): without the copy, and without
/// the files picked for an earlier setup and gone since (deleted, or moved to the trash by Free Up
/// Space), as Play leaves them out (Tera Recomp's update, keys and firmware, which its copy's
/// format asked for). One never picked, like a file a new release asks for, is still asked for.
fn from_kept_run(p: &profile::Profile, g: &Installed, rows: &[inputs::Row], main: &str) -> profile::Profile {
    let picked_before = |id: &String| g.setup_inputs.contains_key(id) || g.freed_inputs.contains(id);
    let mut gone = vec![main.to_string()];
    gone.extend(freed(p, rows).into_iter().filter(|id| id != main && picked_before(id)));
    let mut now = p.clone();
    inputs::leave_out(&mut now, &gone);
    now
}

/// What Play answers for a game that isn't set up: the page opens Easy Setup (or asks) for it.
fn not_set_up(s: &setup_state::Status) -> Error {
    let msg = match s.reason {
        "copy" => format!("NEED_COPY|{}", s.detail),
        "files" => "NEED_COPY|Finish choosing this game's files in Easy Setup.".to_string(),
        "rebuild" => format!("NEED_REBUILD|{}", s.detail),
        "build_missing" => format!("NEED_BUILD|{}", s.detail),
        _ => format!("NEED_COPY|{}", s.detail),
    };
    Error::Msg(msg)
}

#[derive(Serialize)]
struct SetupOption {
    id: String,
    label: String,
    help: String,
    choices: Vec<String>,
    current: usize,
    applies: bool,
    /// The heading it's under ("" for none).
    group: String,
    /// Hidden until the player shows advanced options.
    advanced: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    slider: Option<SliderNow>,
    /// A value the game wrote itself that isn't one of the choices, as written.
    #[serde(skip_serializing_if = "Option::is_none")]
    own: Option<String>,
    /// Key bindings: each action and the keys it's on now.
    #[serde(skip_serializing_if = "Option::is_none")]
    bindings: Option<BindNow>,
    /// Its last choice is the launcher's Match My Screen, writing this size or shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    screen: Option<String>,
}

#[derive(Serialize)]
struct BindNow {
    /// Keys one action can have.
    max: usize,
    /// Some action isn't on the game's own keys (Reset to Default does something).
    changed: bool,
    actions: Vec<BindRow>,
}

#[derive(Serialize)]
struct BindRow {
    label: String,
    key: String,
    keys: Vec<String>,
    pad: bool,
}

/// A slider as the window shows it: its range and step, and the value exactly as written now.
#[derive(Serialize)]
struct SliderNow {
    min: f64,
    max: f64,
    step: f64,
    value: String,
}

#[derive(Serialize)]
struct SetupAction {
    id: String,
    label: String,
    help: String,
    kind: String,
}

#[derive(Serialize)]
struct Setup {
    /// Every file it asks for but the main one (that one is `needs`, `kind` and `copy`, the big
    /// box): its update, discs, DLC, keys.
    inputs: Vec<inputs::Row>,
    /// Discs found in the player's folders for empty disc boxes, by input id: shown in their boxes,
    /// and used by Set Up unless the player picks another (found_discs).
    found: BTreeMap<String, PathBuf>,
    inputs_error: Option<String>,
    /// Set up with what's picked now: the setup screen can skip its run.
    inputs_ready: bool,
    /// Its setup step can run again without the copy, from what it kept (prepare.keeps_copy):
    /// with no copy picked, Set Up builds it from that.
    kept: bool,
    /// That folder, for the hint ("The game's own setup builds it into ..."), only when it's
    /// outside the game's own folder. One inside it is where Easy Setup builds, so there's
    /// nothing for the player to go and find.
    build_where: Option<PathBuf>,
    /// The program the player picked with Set Game Executable, when Play starts it as it is instead of
    /// the way the setup file says (player_program). Shown, so the player can tell Easy Setup is
    /// out of the way, and undo it.
    own_program: Option<PathBuf>,
    /// The main file is asked for, and how (its label).
    needs: Option<String>,
    /// "iso", "folder" or "iso_or_folder": what the main file can be.
    kind: String,
    /// The extensions the main file's formats name, for the file picker.
    copy_extensions: Vec<String>,
    /// Its setup does something Play doesn't (a setup step, a disc to unpack): a new release builds
    /// it again.
    rebuilds: bool,
    copy: Option<PathBuf>,
    settings: Vec<SetupOption>,
    actions: Vec<SetupAction>,
    /// Ticks for its setup step that apply on this PC (prepare.options), each with how it's set.
    prepare_options: Vec<Value>,
    /// What its setup step does (prepare.label), as the developer wrote it: Easy Setup's last step
    /// says it, so the player knows what Set Up starts.
    prepare_label: Option<String>,
    /// The player's files, when the game no longer needs them (Free Up Space).
    spare: Option<SpareCopy>,
    /// Set up, or why not: the answer Play gives too (setup_state).
    status: setup_state::Status,
    /// What the installed build needs from the PC (`system`), for the game page's list.
    system: Option<sysneeds::OsNeeds>,
    /// What of that this PC is too old for: shown in red, and said when it plays.
    system_old: Vec<sysneeds::TooOld>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
struct SpareCopy {
    /// The first of them, for the card.
    path: PathBuf,
    /// The rest: every file goes or none does, since a rebuild without one of them can't work.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    more: Vec<PathBuf>,
    /// Their size in bytes (folders aren't added up just to show the card).
    size: u64,
    /// "built": the game was built from them, starts without them, and its setup step keeps what
    /// it needs to build again (prepare.keeps_copy). "unpacked": the launcher unpacked the disc
    /// image into the game's folder, and builds again from that.
    why: &'static str,
}

/// Free Up Space: the player's files, when a new release can build the game again without them.
/// Every release builds again, so only a game whose setup step keeps what it needs
/// (prepare.keeps_copy), set up on the release installed and not reading the files when it
/// starts, or a disc image the launcher unpacked into the game's folder, offers it. Never a file
/// another game, or the game's own folder, uses.
fn spare_copy(g: &Installed, p: &profile::Profile, others: &[Installed]) -> Option<SpareCopy> {
    if g.local || p.start.is_none() {
        return None;
    }
    let keeps = p.prepare.as_ref().is_some_and(|pr| pr.keeps_copy) && p.kept_from_copy(&g.path).is_some();
    let built = keeps && g.set_up == g.tag && p.build_done(&g.path) == Some(true);
    let (files, why): (Vec<PathBuf>, &'static str) = if built {
        let mut picked = vec![];
        for i in p.inputs.iter().filter(|i| i.picked()) {
            let Some(path) = inputs::picked(g, &i.id) else { continue };
            // One the game reads when it starts can't go, and the rest are kept with it.
            if setup_state::start_needs(p, &i.id) {
                return None;
            }
            picked.push(path);
        }
        (picked, "built")
    } else {
        // Unpacked, and the unpacked files still all there.
        let unpacked = |id: &str| {
            let folder = inputs::picked(g, id).filter(|f| f.is_dir() && std::fs::read_dir(f).is_ok_and(|mut d| d.next().is_some()));
            let input = p.inputs.iter().find(|i| i.id == id);
            folder.is_some() && input.is_some_and(|i| profile::missing_in(&i.as_copy(), &g.path).is_empty())
        };
        let images: Vec<PathBuf> = g.unpacked_from.iter().filter(|(id, _)| unpacked(id)).map(|(_, x)| x.clone()).filter(|x| x.is_file()).collect();
        (images, "unpacked")
    };
    if files.is_empty() {
        return None;
    }
    let overlaps = |a: &Path, b: &Path| a.starts_with(b) || b.starts_with(a);
    let ours = |x: &Path| files.iter().any(|f| overlaps(f, x));
    if ours(&g.path) {
        return None;
    }
    let used_elsewhere = others.iter().filter(|o| o.id != g.id).any(|o| o.setup_inputs.values().chain(o.unpacked_from.values()).chain(std::iter::once(&o.path)).any(|x| ours(x)));
    if used_elsewhere {
        return None;
    }
    let size = files.iter().map(|f| std::fs::metadata(f).map(|m| if m.is_file() { m.len() } else { 0 }).unwrap_or(0)).sum();
    let mut files = files.into_iter();
    let path = files.next()?;
    Some(SpareCopy { path, more: files.collect(), size, why })
}

/// What the launcher can set up for a game: its files and its settings. None for games it can't.
/// With an Easy Setup window open, what it picked and hasn't set up yet is shown.
#[tauri::command(async)]
fn game_setup(app: AppHandle, st: State<'_, App>, id: String) -> Option<Setup> {
    read_screen(&app);
    // One game of several: Easy Setup asks only for its own inputs and the shared ones.
    let pick = game_of(&st, &id);
    let id = pick.as_ref().map(|p| p.recomp.clone()).unwrap_or(id);
    let sub = pick.as_ref().map(|p| p.game.id.clone());
    upgrade_setup(&st, &id);
    let kept = st.lib.lock().unwrap().installed.get(&id).cloned()?;
    let g = with_pending(&id, kept.clone());
    let whole = profile_of(&st, &id, &g)?;
    let mut p = whole.clone();
    if let Some(pk) = &pick {
        games::scope(&mut p, &pk.game, &pk.all);
    }
    let p = p;
    let cur = p.current(&g.path, &g.picks);
    let main = p.main_input().cloned();
    let picks_waiting = g.setup_inputs != kept.setup_inputs;
    // Picked in the window and not set up yet: its Set Up keeps them.
    let status = if picks_waiting { setup_state::picked_not_set_up() } else { easy_status(&st, &id, &g, &p, sub.as_deref()) };
    let copy = inputs::main_path(&p, &g);
    let system = system_needs(&whole, &g);
    // The copy in the window's box asks for the files its format names, before Set Up keeps it.
    let rows = inputs::rows(&p, &with_window_copy(&id, &p, g.clone()), &st.dir).unwrap_or_default();
    let roms = st.lib.lock().unwrap().roms.clone();
    let found = found_discs(&roms, &p, &g, &cleared_in_window(&id));
    Some(Setup {
        found,
        inputs: rows.into_iter().filter(|r| main.as_ref().map_or(true, |m| m.id != r.id)).collect(),
        inputs_error: inputs::validate(&p).err(),
        inputs_ready: status.ready,
        kept: setup_state::builds_from_kept(&p, &g, marks_of(&g, sub.as_deref(), pick.as_ref().is_some_and(|pk| games::is_edition(&pk.all, &pk.game.id))).0),
        build_where: if status.ready { None } else { whole.build_home(&g.path).filter(|h| !h.starts_with(&g.path)) },
        own_program: player_program(&st, &id, &g),
        needs: main.as_ref().map(|m| m.label.clone()).or_else(|| (!p.inputs.is_empty()).then(|| "Choose the files this game needs.".into())),
        kind: main.as_ref().map(|m| m.as_copy().kind).unwrap_or_default(),
        rebuilds: setup_state::needs_run(&p),
        copy_extensions: main.as_ref().map(|m| m.formats.iter().flat_map(|f| f.extensions.clone()).collect()).unwrap_or_default(),
        copy,
        settings: p
            .settings
            .iter()
            .zip(cur)
            .map(|(s, (i, applies))| {
                // On Match My Screen, and the screen's size is also one of the listed ones: Match My Screen.
                let last = s.choices.len().saturating_sub(1);
                let i = if s.screen.is_some() && g.screen_fit.contains(&s.id) && i != last && s.choices.get(i).map(|c| c.set == s.choices[last].set).unwrap_or(false) { last } else { i };
                SetupOption {
                    id: s.id.clone(),
                    label: s.label.clone(),
                    help: s.help.clone(),
                    choices: s.choices.iter().map(|c| c.label.clone()).collect(),
                    current: i,
                    applies,
                    group: s.group.trim().to_string(),
                    advanced: p.is_advanced(s),
                    slider: s.slider.as_ref().map(|sl| SliderNow { min: sl.min, max: sl.max, step: sl.step(), value: p.slider_now(s, &g.path).unwrap_or_default() }),
                    own: p.own_value(s, &g.path),
                    screen: s.screen.clone(),
                    bindings: s.bindings.as_ref().map(|b| BindNow {
                        max: b.max(),
                        changed: p.bindings_changed(s, &g.path),
                        actions: b.actions.iter().zip(p.bindings_now(s, &g.path)).map(|(a, keys)| BindRow { label: a.label.clone(), key: a.key.clone(), keys, pad: a.pad }).collect(),
                    }),
                }
            })
            .collect(),
        actions: p.actions.iter().map(|a| SetupAction { id: a.id.clone(), label: a.label.clone(), help: a.help.clone(), kind: if a.clear.is_empty() { "open".into() } else { "clear".into() } }).collect(),
        prepare_options: p.prepare.as_ref().map(|pr| prepare_options_here(&st.dir, pr, &g)).unwrap_or_default(),
        prepare_label: p.prepare.as_ref().map(|pr| pr.label.clone()).filter(|l| !l.trim().is_empty()),
        spare: if pick.is_some() || setup_busy(&id) || picks_waiting { None } else { spare_copy(&kept, &p, &st.lib.lock().unwrap().installed.values().cloned().collect::<Vec<_>>()) },
        status,
        system_old: system.as_ref().map(|(_, old)| old.clone()).unwrap_or_default(),
        system: system.map(|(n, _)| n),
    })
}

/// What the installed build needs from the PC (`system` in its recomplauncher.json), and what of it
/// this PC is too old for.
fn system_needs(p: &profile::Profile, g: &Installed) -> Option<(sysneeds::OsNeeds, Vec<sysneeds::TooOld>)> {
    let build_os = if is_windows_build(g) { "windows" } else { assets::os_now() };
    let needs = p.system.as_ref()?.for_build(build_os)?.clone();
    let old = sysneeds::too_old(&needs, build_os, assets::os_now(), sysneeds::os_version().as_deref(), sysneeds::glibc_version().as_deref());
    Some((needs, old))
}

/// The minimum and recommended PC a game gives (`system` in its recomplauncher.json), for its page:
/// the installed release's file, or before install the catalog's copy of the release it would get.
/// Only shown, as the developer wrote it: nothing of it is checked against this PC. None when the
/// file gives none, and on Android (a PC's needs say nothing about a phone).
#[tauri::command(async)]
fn system_requirements(st: State<'_, App>, id: String) -> Option<sysneeds::Requirements> {
    if cfg!(target_os = "android") {
        return None;
    }
    // One game of a recomp that carries several: the recomp's file says it for all of them.
    let id = games::split(&id).map(|(recomp, _)| recomp.to_string()).unwrap_or(id);
    let installed = st.lib.lock().unwrap().installed.get(&id).cloned();
    let mut req = match installed {
        Some(g) => {
            let p = profile_of(&st, &id, &g)?;
            // Only the developer's word: not a `system` from the profile we keep for a recomp.
            let ours = p.origin == profile::Origin::Ours || p.ours_parts.iter().any(|k| k == "system");
            if ours {
                return None;
            }
            sysneeds::requirements(&p.system?, build_os(&g))?
        }
        None => {
            let cat = cached_catalog(&st);
            let entry = catalog::app(&cat, &id)?;
            // The build Install would get, Proton setting and all.
            let os = os_for(&st, entry, &id);
            // The file of the release the catalog lists: the one an install would get, read only
            // in a format this launcher reads, as it would be once installed.
            let file = profile::catalog_file_at(entry, "", os)?.file;
            if file.get("format").and_then(Value::as_u64) != Some(1) {
                return None;
            }
            let needs: sysneeds::SystemNeeds = serde_json::from_value(file.get("system")?.clone()).ok()?;
            sysneeds::requirements(&needs, os)?
        }
    };
    // Beside them, this PC as the launcher knows it, so the player can compare for themselves.
    let pc = usage::pc_info(&st.dir);
    let os = pc.osver.trim().to_string();
    req.pc = sysneeds::YourPc { os, cpu: pc.cpu, gpu: pc.gpu, ram_gb: Some(pc.ram_gb).filter(|g| *g > 0) };
    // The pills: what the file asks for that this PC can be checked for.
    let (os_version, glibc) = (sysneeds::os_version(), sysneeds::glibc_version());
    let facts = sysneeds::PcFacts {
        os: assets::os_now(),
        os_version: os_version.as_deref(),
        glibc: glibc.as_deref(),
        vulkan: manage::has_vulkan(),
        feature: &sysneeds::pc_has,
    };
    sysneeds::check_pills(&mut req.pills, &facts);
    Some(req)
}

/// Free space on a drive, and the drive's name as the player knows it.
#[derive(Serialize)]
struct Room {
    free: u64,
    drive: String,
}

/// The free space beside a game's Storage requirement: on the drive the game is on once installed,
/// or before install on the drive an install would use today (the library folder). Read anew each
/// time the page asks, so it's never an old figure. None when the drive can't be read.
#[tauri::command(async)]
fn install_room(st: State<'_, App>, id: String) -> Option<Room> {
    let id = games::split(&id).map(|(recomp, _)| recomp.to_string()).unwrap_or(id);
    let place = {
        let l = st.lib.lock().unwrap();
        l.installed.get(&id).map(|g| g.path.clone()).unwrap_or_else(|| l.settings.library_dir.clone())
    };
    let free = manage::free_space(&place)?;
    Some(Room { free, drive: manage::drive_of(&place) })
}

/// Free Up Space: the player's files go to the Recycle Bin (the trash on Linux and macOS), once
/// it's checked again that a new release can build the game without them. Every one goes or none
/// does. Gives back what it freed, in bytes.
#[tauri::command]
async fn free_up_space(st: State<'_, App>, id: String) -> Res<u64> {
    if st.running.lock().unwrap().contains_key(&id) || st.jobs.lock().unwrap().contains_key(&id) || setup_busy(&id) || files_busy(&st, &id).is_some() {
        return Err(Error::Msg("Close the game or stop setup first.".into()));
    }
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = profile_of(&st, &id, &g).ok_or_else(|| Error::Msg("This game has no setup profile.".into()))?;
    let others: Vec<Installed> = st.lib.lock().unwrap().installed.values().cloned().collect();
    let spare = spare_copy(&g, &p, &others).ok_or_else(|| Error::Msg("This game still needs your files, so they stay.".into()))?;
    let all: Vec<PathBuf> = std::iter::once(spare.path.clone()).chain(spare.more.iter().cloned()).collect();
    let size: u64 = all.iter().map(|f| manage::size_of(f)).sum();
    let mut gone = vec![];
    for f in &all {
        let path = f.clone();
        let moved = tokio::task::spawn_blocking(move || files::to_trash(&path)).await.map_err(|e| Error::Msg(e.to_string()))?;
        if let Err(e) = moved {
            forget_files(&st, &id, &gone);
            return Err(Error::Msg(format!("Couldn't move it to the trash ({e}). You can delete it yourself: {}", f.display())));
        }
        gone.push(f.clone());
    }
    forget_files(&st, &id, &gone);
    let how = if spare.why == "built" { "it builds again from what its setup kept" } else { "it was unpacked from them" };
    trail::note(format!("Free Up Space {id}: {} files went to the trash ({size} bytes; {how})", gone.len()));
    Ok(size)
}

/// The files Free Up Space moved to the trash, no longer picked: a game set up without them. The
/// inputs they were picked for are remembered, for a setup step run again from what it kept.
fn forget_files(st: &App, id: &str, gone: &[PathBuf]) {
    if let Some(x) = st.lib.lock().unwrap().installed.get_mut(id) {
        forget_picks(x, gone);
    }
    st.save();
}

fn forget_picks(x: &mut Installed, gone: &[PathBuf]) {
    let freed: Vec<String> = x.setup_inputs.iter().filter(|(_, v)| gone.contains(v)).map(|(k, _)| k.clone()).collect();
    x.setup_inputs.retain(|_, v| !gone.contains(v));
    x.unpacked_from.retain(|_, v| !gone.contains(v));
    x.freed_inputs.extend(freed);
}

/// Pick or clear the file for one of a game's inputs. From an Easy Setup window (`pending`) it
/// waits there until a setup with it works; from the game's page it's kept now. Shared keys are
/// imported for every game that declares them, and never un-set another game: each uses the new
/// ones at its next setup.
#[tauri::command(async)]
fn setup_input_set(st: State<'_, App>, id: String, input: String, path: Option<String>, pending: Option<bool>) -> Res<()> {
    pick_file(&st, &id, Some(&input), path, pending.unwrap_or(false))
}

/// The player picked their copy of the game: the main input's file.
#[tauri::command(async)]
fn set_game_copy(st: State<'_, App>, id: String, path: String, pending: Option<bool>) -> Res<()> {
    pick_file(&st, &id, None, Some(path), pending.unwrap_or(false))
}

/// The player picked the game's update: its input with role update.
#[tauri::command(async)]
fn set_update_copy(st: State<'_, App>, id: String, path: String, pending: Option<bool>) -> Res<()> {
    let rid = setup_record_id(&st, &id);
    let g = st.lib.lock().unwrap().installed.get(&rid).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = profile_of(&st, &rid, &g).ok_or_else(|| Error::Msg("The launcher can't set this game up yet.".into()))?;
    let update = p.inputs.iter().find(|i| i.role == "update" && i.picked()).map(|i| i.id.clone()).ok_or_else(|| Error::Msg("This game doesn't need an update file.".into()))?;
    pick_file(&st, &id, Some(&update), Some(path), pending.unwrap_or(false))
}

/// One pick (see setup_input_set). `input` None: the main file.
fn pick_file(st: &App, id: &str, input: Option<&str>, path: Option<String>, pending: bool) -> Res<()> {
    let rid = setup_record_id(st, id);
    if setup_busy(id) || setup_busy(&rid) || st.running.lock().unwrap().contains_key(&rid) {
        return Err(Error::Msg("Close the game or stop setup first.".into()));
    }
    let kept = st.lib.lock().unwrap().installed.get(&rid).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let mut g = if pending { with_pending(&rid, kept.clone()) } else { kept.clone() };
    let p = profile_of(st, &rid, &g).ok_or_else(|| Error::Msg("The launcher can't set this game up yet.".into()))?;
    inputs::validate(&p).map_err(Error::Msg)?;
    let declared = match input {
        Some(want) => p.inputs.iter().find(|i| i.id == want),
        None => p.main_input(),
    };
    let declared = declared.cloned().ok_or_else(|| Error::Msg("Unknown setup input.".into()))?;
    let shown = with_window_copy(&rid, &p, g.clone());
    let row = inputs::rows(&p, &shown, &st.dir).map_err(Error::Msg)?.into_iter().find(|r| r.id == declared.id);
    if !row.is_some_and(|r| r.active) {
        return Err(Error::Msg("That input isn't required by the selected game files.".into()));
    }
    if !declared.shared.is_empty() {
        let Some(path) = path else { return Err(Error::Msg("Remove shared keys from the shared-key controls.".into())) };
        if !st.running.lock().unwrap().is_empty() || SETUP_RUN.lock().unwrap().as_ref().is_some_and(|m| !m.is_empty()) || !INPUT_WORKERS.lock().unwrap().is_empty() {
            return Err(Error::Msg("Close running games and stop setup before replacing shared keys.".into()));
        }
        return inputs::import_key(&st.dir, &declared.shared, Path::new(&path)).map_err(Error::Msg);
    }
    let picked = match path {
        Some(path) => {
            let path = PathBuf::from(path);
            if !path.is_absolute() {
                return Err(Error::Msg("Choose an absolute file or folder path.".into()));
            }
            let taken = take_pick(st, &p, &declared, &g, path).map_err(Error::Msg)?;
            g.setup_inputs.insert(declared.id.clone(), taken.clone());
            if !inputs::rows(&p, &g, &st.dir).map_err(Error::Msg)?.iter().any(|r| r.id == declared.id && r.path.is_some()) {
                return Err(Error::Msg("That file or folder isn't the kind this game asks for here.".into()));
            }
            // One file can't fill two slots (Disc 1 and Disc 2).
            let chosen = taken.canonicalize().map_err(|_| Error::Msg("Couldn't open that input.".into()))?;
            if g.setup_inputs.iter().any(|(k, v)| k != &declared.id && v.canonicalize().ok().as_ref() == Some(&chosen)) {
                return Err(Error::Msg("That file is already picked for another slot.".into()));
            }
            Some(taken)
        }
        None => None,
    };
    if pending {
        pend(&rid, &declared.id, picked);
        return Ok(());
    }
    let main = p.main_input().is_some_and(|m| m.id == declared.id);
    if let Some(x) = st.lib.lock().unwrap().installed.get_mut(&rid) {
        match &picked {
            Some(f) => x.setup_inputs.insert(declared.id.clone(), f.clone()),
            None => x.setup_inputs.remove(&declared.id),
        };
        // A game whose setup does more than Play sets up again with other files.
        if setup_state::needs_run(&p) {
            x.set_up.clear();
            x.games.values_mut().for_each(|s| s.set_up.clear());
        }
    }
    st.save();
    // Written now too, so the recomp's own launcher knows the copy as well.
    if main {
        let _ = p.prepare(&g.path, picked.as_deref());
    }
    Ok(())
}

/// A file picked for an input, as it's kept, or why not: the update's own check for an update;
/// for the main file and any file that says how to tell it's the right one, a .7z, .zip or .rar
/// unpacked first, a folder one level off put right, then the copy's checks. Any other file only
/// has to be the kind the input takes. The one picked before, picked again, was checked then.
fn take_pick(st: &App, p: &profile::Profile, i: &inputs::Input, g: &Installed, path: PathBuf) -> Result<PathBuf, String> {
    if inputs::picked(g, &i.id).as_ref() == Some(&path) {
        return Ok(path);
    }
    if !path.exists() {
        return Err("That file isn't there anymore.".into());
    }
    if i.role == "update" {
        i.as_extra().check(&path)?;
        return Ok(path);
    }
    let main = p.main_input().is_some_and(|m| m.id == i.id);
    if !main && i.check.is_empty() && i.dumps.is_empty() {
        i.takes_disc(&path)?;
        return Ok(path);
    }
    let need = i.as_copy();
    let mut copy = path;
    if matches!(profile::packed(&need, &copy).as_deref(), Some("7z" | "zip" | "rar")) {
        copy = unpack_copy(st, &need, i, &copy)?;
    }
    // A folder one level off (the one around the game's files, or one inside them): the right one
    // is used instead of turning the player away. copy_in only looks at files of a kind the input
    // takes: a dump's romfs or exefs is full of the game's own files, none of them one, and the
    // right pick there is the dump folder around it.
    let picked_mac_app = !need.check.mac_bundle_ids.is_empty() && macos::is_bundle(&copy);
    if !picked_mac_app && copy.is_dir() && copy.parent().is_some() && profile::check_copy(&need, &copy).is_err() {
        if let Some(inner) = copy_in(&need, i, &copy).filter(|c| c != &copy) {
            copy = inner;
        } else if let Some(up) = copy.parent().filter(|u| u.parent().is_some() && profile::check_copy(&need, u).is_ok()) {
            copy = up.to_path_buf();
        }
    }
    copy_ok(&need, &copy, &g.path, true)?;
    i.takes_disc(&copy)?;
    // Kept, a pick of another kind would show as not picked, and setup would ask for it again.
    if !i.fits(&copy) {
        return Err(i.not_its_kind());
    }
    Ok(copy)
}

/// The discs found in the player's folders for a game's empty disc boxes after the first (the
/// first is the copy box, which copies_for fills): one with the box's ID that says it's that
/// box's disc, so each disc goes in its own box. A disc that doesn't say its number is never
/// placed by itself: it could be any disc of the set. A box whose file is gone counts as empty;
/// one the player emptied in the window (`cleared`) stays empty.
fn found_discs(found: &[roms::RomFile], p: &profile::Profile, g: &Installed, cleared: &[String]) -> BTreeMap<String, PathBuf> {
    let main = p.main_input().map(|m| m.id.as_str());
    let filled = |i: &inputs::Input| g.setup_inputs.get(&i.id).is_some_and(|f| f.exists());
    let empty: Vec<&inputs::Input> = p.inputs.iter().filter(|i| i.disc().is_some() && Some(i.id.as_str()) != main && !filled(i) && !cleared.contains(&i.id)).collect();
    let mut out: BTreeMap<String, PathBuf> = BTreeMap::new();
    if empty.is_empty() {
        return out;
    }
    let box_ids = |i: &inputs::Input| -> Vec<String> { i.check.ids.iter().map(|x| roms::id_key(x)).filter(|x| x.len() >= 3).collect() };
    let wanted: Vec<String> = empty.iter().flat_map(|i| box_ids(i)).collect();
    if wanted.is_empty() {
        return out;
    }
    // Each disc opened once, from the consoles whose images carry a number: its ID first, and its
    // number only when the ID is one the boxes ask for. Other games' discs go no further.
    let numbered: Vec<(&PathBuf, String, u32)> = found
        .iter()
        .filter(|r| roms::DISC_NUMBERED.contains(&r.system.as_str()) && !g.setup_inputs.values().any(|v| v == &r.path))
        .filter_map(|r| {
            let (id, n) = roms::set_disc(&r.path, |id| wanted.iter().any(|w| id.starts_with(w.as_str())))?;
            Some((&r.path, id, n))
        })
        .collect();
    for i in empty {
        let ids = box_ids(i);
        let need = i.as_copy();
        // One file fills one box, as a pick by hand does: a disc placed already is passed over.
        let fits = |path: &PathBuf, id: &str, n: u32| Some(n) == i.disc() && ids.iter().any(|w| id.starts_with(w.as_str())) && i.fits(path) && profile::check_copy(&need, path).is_ok();
        let hit = numbered.iter().find(|(path, id, n)| !out.values().any(|v| v == *path) && fits(path, id, *n));
        if let Some((path, _, _)) = hit {
            out.insert(i.id.clone(), (*path).clone());
        }
    }
    out
}

/// Shared keys removed: from the launcher and from every game's folder it put them in. A game that
/// needs them asks for them again on its next Play; none is set up again for it.
#[tauri::command(async)]
fn setup_key_remove(st: State<'_, App>, id: String, input: String) -> Res<()> {
    if !st.running.lock().unwrap().is_empty() || SETUP_RUN.lock().unwrap().as_ref().is_some_and(|m| !m.is_empty()) || !INPUT_WORKERS.lock().unwrap().is_empty() {
        return Err(Error::Msg("Close running games and stop setup before removing shared keys.".into()));
    }
    let rid = setup_record_id(&st, &id);
    let g = st.lib.lock().unwrap().installed.get(&rid).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = profile_of(&st, &rid, &g).ok_or_else(|| Error::Msg("This game has no setup profile.".into()))?;
    let resource = p.inputs.iter().find(|i| i.id == input && !i.shared.is_empty()).ok_or_else(|| Error::Msg("Unknown shared key input.".into()))?.shared.clone();
    let games: Vec<_> = st.lib.lock().unwrap().installed.values().cloned().collect();
    for other in games {
        let Some(profile) = profile_of(&st, &other.id, &other) else { continue };
        for key in profile.inputs.iter().filter(|k| k.shared == resource) {
            inputs::remove_key(&profile, &other, &st.dir, &key.id).map_err(Error::Msg)?;
        }
    }
    Ok(())
}

/// A copy picked as a .7z or .zip: unpacked into a folder beside it (as "Extract here" would), or
/// into the launcher's own folder when that one can't be written to. The game inside it.
fn unpack_copy(st: &App, need: &profile::GameCopy, i: &inputs::Input, file: &Path) -> Result<PathBuf, String> {
    let stem = file.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "game".into());
    let beside = file.parent().map(|d| d.join(&stem)).filter(|t| std::fs::create_dir_all(t).is_ok());
    let target = beside.unwrap_or_else(|| st.dir.join("game-copies").join(&stem));
    // Unpacked before: used as it is.
    if let Some(found) = copy_in(need, i, &target) {
        return Ok(found);
    }
    let staging = st.dir.join("cache").join("unpack-copy");
    install::unpack(file, &target, &staging).map_err(|e| format!("Couldn't unpack it: {e}"))?;
    copy_in(need, i, &target).ok_or_else(|| format!("It's unpacked in {}, but the game isn't in it. Pick the game's file or folder from there.", target.display()))
}

/// The game in an unpacked folder: the folder itself or one inside it, or its biggest file of a
/// kind the input takes that passes the copy's checks. A bigger file of another kind (an .xci
/// beside the .nup it takes), or another disc of the set, is never the one.
fn copy_in(need: &profile::GameCopy, i: &inputs::Input, dir: &Path) -> Option<PathBuf> {
    if !need.check.mac_bundle_ids.is_empty() {
        // Game.app.zip unpacks to a folder named Game.app: when that is already the app, it's
        // the copy, and nothing is unpacked into it.
        if macos::is_bundle(dir) && profile::check_copy(need, dir).is_ok() {
            return Some(dir.to_path_buf());
        }
        // Only a folder read to the end rules out a second matching app.
        let entries = std::fs::read_dir(dir).ok()?.collect::<Result<Vec<_>, _>>().ok()?;
        let mut apps = entries.iter().map(|entry| entry.path())
            .filter(|path| macos::is_bundle(path) && profile::check_copy(need, path).is_ok());
        let app = apps.next()?;
        return apps.next().is_none().then_some(app);
    }
    if !dir.is_dir() || std::fs::read_dir(dir).map(|mut d| d.next().is_none()).unwrap_or(true) {
        return None;
    }
    let junk = ["txt", "nfo", "md", "url", "sfv", "jpg", "jpeg", "png", "html", "pdf", "lnk", "exe", "dll"];
    let mut level = vec![dir.to_path_buf()];
    let mut best: Option<(u64, PathBuf)> = None;
    for _ in 0..4 {
        let mut next = vec![];
        for d in &level {
            if need.kind != "iso" && profile::check_copy(need, d).is_ok() && i.takes_disc(d).is_ok() {
                return Some(d.clone());
            }
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    next.push(p);
                } else if need.kind != "folder" {
                    let ext = p.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
                    if junk.contains(&ext.as_str()) || !i.fits(&p) || profile::packed(need, &p).is_some() || profile::check_copy(need, &p).is_err() || i.takes_disc(&p).is_err() {
                        continue;
                    }
                    let size = e.metadata().map(|m| m.len()).unwrap_or(0);
                    if best.as_ref().map(|(s, _)| size > *s).unwrap_or(true) {
                        best = Some((size, p));
                    }
                }
            }
        }
        if best.is_some() {
            break;
        }
        level = next;
    }
    best.map(|(_, p)| p)
}


#[tauri::command(async)]
fn set_game_setting(app: AppHandle, st: State<'_, App>, id: String, setting: String, choice: usize) -> Res<()> {
    read_screen(&app);
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = profile_of(&st, &id, &g).ok_or_else(|| Error::Msg("The launcher can't set this game up yet.".into()))?;
    let s = p.settings.iter().find(|s| s.id == setting).ok_or_else(|| Error::Msg("That isn't one of its settings.".into()))?;
    // Match My Screen is remembered, so it follows the monitor; any other choice stops that.
    let fit = s.screen.is_some() && choice + 1 == s.choices.len();
    if fit != g.screen_fit.contains(&setting) || fit {
        if let Some(x) = st.lib.lock().unwrap().installed.get_mut(&id) {
            x.screen_fit.retain(|k| k != &setting);
            if fit {
                x.screen_fit.push(setting.clone());
                x.screen_size = screen_now().map(|(w, h)| format!("{w}x{h}")).unwrap_or_default();
            }
        }
        st.save();
    }
    if s.target == "args" {
        if let Some(x) = st.lib.lock().unwrap().installed.get_mut(&id) {
            x.picks.insert(setting.clone(), choice.min(s.choices.len().saturating_sub(1)));
        }
        st.save();
        return Ok(());
    }
    // The settings file may not exist before the first start: write what the game needs first.
    let _ = p.prepare(&g.path, inputs::main_path(&p, &g).as_deref());
    p.pick(&g.path, &setting, choice).map_err(Error::Msg)
}

/// The player moved a slider: written into the game's settings file, or kept for the command line.
/// Gives back the value as written.
#[tauri::command(async)]
fn set_game_slider(st: State<'_, App>, id: String, setting: String, value: f64) -> Res<String> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = profile_of(&st, &id, &g).ok_or_else(|| Error::Msg("The launcher can't set this game up yet.".into()))?;
    let s = p.settings.iter().find(|s| s.id == setting).ok_or_else(|| Error::Msg("That isn't one of its settings.".into()))?;
    if s.target != "args" {
        let _ = p.prepare(&g.path, inputs::main_path(&p, &g).as_deref());
    }
    let text = p.set_slider(&g.path, &setting, value).map_err(Error::Msg)?;
    if s.target == "args" {
        if let Some(x) = st.lib.lock().unwrap().installed.get_mut(&id) {
            x.slider_vals.insert(setting, text.clone());
        }
        st.save();
    }
    Ok(text)
}

/// The player set the keys of one action in a key bindings list. Gives back the keys as written.
#[tauri::command(async)]
fn set_game_binding(st: State<'_, App>, id: String, setting: String, action: String, keys: Vec<String>) -> Res<Vec<String>> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = profile_of(&st, &id, &g).ok_or_else(|| Error::Msg("The launcher can't set this game up yet.".into()))?;
    let _ = p.prepare(&g.path, inputs::main_path(&p, &g).as_deref());
    p.set_binding(&g.path, &setting, &action, &keys).map_err(Error::Msg)
}

/// Reset to Default for a key bindings list.
#[tauri::command(async)]
fn reset_game_bindings(st: State<'_, App>, id: String, setting: String) -> Res<()> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = profile_of(&st, &id, &g).ok_or_else(|| Error::Msg("The launcher can't set this game up yet.".into()))?;
    p.reset_bindings(&g.path, &setting).map_err(Error::Msg)
}

/// A profile's button: open a folder, or clear one (the shader cache).
#[tauri::command(async)]
fn game_action(app: AppHandle, st: State<'_, App>, id: String, action: String) -> Res<String> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = profile_of(&st, &id, &g).ok_or_else(|| Error::Msg("The launcher can't set this game up yet.".into()))?;
    let a = p.actions.iter().find(|a| a.id == action).ok_or_else(|| Error::Msg("That isn't one of its buttons.".into()))?;
    let resolve = |spec: &str| -> Option<PathBuf> {
        let (name, sub) = spec.split_once('/').unwrap_or((spec, ""));
        let base = p.folder(name, &g.path)?;
        Some(if sub.is_empty() { base } else { base.join(sub) })
    };
    if !a.clear.is_empty() {
        if st.running.lock().unwrap().contains_key(&id) {
            return Err(Error::Msg("Close the game first.".into()));
        }
        let dir = resolve(&a.clear).ok_or_else(|| Error::Msg("That folder couldn't be found.".into()))?;
        // Only a subfolder of one of the game's folders, never a drive, home or a system folder.
        let named = a.clear.split_once('/').map(|(_, sub)| !sub.trim_matches('/').is_empty()).unwrap_or(false);
        let system = [dirs::home_dir(), dirs::document_dir(), dirs::data_local_dir(), dirs::config_dir(), dirs::data_dir(), dirs::desktop_dir(), dirs::download_dir()];
        if !named || dir.components().count() < 4 || dir.components().any(|c| c.as_os_str() == "..") || system.iter().flatten().any(|s| s == &dir) {
            return Err(Error::Msg("That folder can't be cleared from here.".into()));
        }
        let _ = std::fs::remove_dir_all(&dir);
        return Ok("Cleared.".into());
    }
    let dir = resolve(&a.open).ok_or_else(|| Error::Msg("That folder couldn't be found.".into()))?;
    std::fs::create_dir_all(&dir)?;
    open_thing(&app, &dir.to_string_lossy(), false)?;
    Ok(String::new())
}

/// Discord for a game started outside the launcher (a desktop shortcut straight to its program):
/// while the launcher is open, it looks every 20 seconds for an installed game's program running
/// from that game's folder, and shows it in Discord as if it had started it.
#[cfg(windows)]
fn watch_outside(app: AppHandle) {
    std::thread::spawn(move || {
        let mut shown: Option<String> = None;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(20));
            let st = app.state::<App>();
            // Not on, or a game the launcher started itself (that one shows already).
            let on = g_discord(&st);
            let launcher_plays = !st.running.lock().unwrap().is_empty();
            if !on || launcher_plays {
                // The launcher's own game took over the status when it started, so it isn't cleared.
                if shown.take().is_some() && !launcher_plays {
                    discord::send(discord::Msg::Clear);
                }
                continue;
            }
            let games: Vec<(String, String, PathBuf)> = {
                let l = st.lib.lock().unwrap();
                l.installed
                    .values()
                    .filter_map(|g| {
                        let exe = g.exe.as_ref().map(|e| if e.is_absolute() { e.clone() } else { g.path.join(e) })?;
                        let name = exe.file_name()?.to_string_lossy().to_lowercase();
                        let common = ["launcher.exe", "game.exe", "start.exe", "main.exe", "setup.exe", "play.exe", "run.exe"].contains(&name.as_str());
                        (name.ends_with(".exe") && !common).then(|| (g.id.clone(), name, exe.parent().map(Path::to_path_buf).unwrap_or_else(|| g.path.clone())))
                    })
                    .collect()
            };
            if games.is_empty() {
                continue;
            }
            let procs = win::processes();
            let found = games.iter().find(|(_, name, dir)| {
                procs.iter().any(|(pid, n)| n.to_lowercase() == *name && win::process_file(*pid).map(|f| f.starts_with(dir)).unwrap_or(false))
            });
            match (found, &shown) {
                (Some((id, _, _)), Some(s)) if s == id => {}
                (Some((id, name, _)), _) => {
                    let installed = st.lib.lock().unwrap().installed.get(id).cloned();
                    if installed.as_ref().is_some_and(|g| shows_own_discord(&st, id, g, Path::new(name))) {
                        discord::send(discord::Msg::OwnPresence);
                    } else {
                        let (app_id, game, cover) = discord_info(&st, id);
                        let recomp = installed.map(|g| g.name).unwrap_or_default();
                        discord::send(discord::Msg::Playing { app_id, game, recomp, cover, start: now() });
                    }
                    trail::note(format!("Discord: {id} started outside the launcher"));
                    shown = Some(id.clone());
                }
                (None, Some(_)) => {
                    discord::send(discord::Msg::Clear);
                    shown = None;
                }
                (None, None) => {}
            }
        }
    });
}

/// Whether the game shows its own Discord status (its file's `handles_discord_presence`), with Easy
/// Setup skipped too: it's about the game, not its setup. Not through Proton, where a Windows game
/// can't reach Discord: the launcher's status shows there.
fn shows_own_discord(st: &App, id: &str, g: &Installed, exe: &Path) -> bool {
    let says_so = profile_of(st, id, g).is_some_and(|p| p.handles_discord_presence);
    own_discord_shows(says_so, proton::needed_for(exe))
}

fn own_discord_shows(says_so: bool, through_proton: bool) -> bool {
    says_so && !through_proton
}

#[cfg(test)]
mod own_discord_tests {
    use super::own_discord_shows;

    #[test]
    fn a_native_game_that_says_so_shows_its_own() {
        assert!(own_discord_shows(true, false));
    }

    #[test]
    fn through_proton_the_launcher_shows_it() {
        assert!(!own_discord_shows(true, true));
    }

    #[test]
    fn a_game_that_doesnt_say_so_is_the_launchers() {
        assert!(!own_discord_shows(false, false));
    }
}

fn g_discord(st: &App) -> bool {
    st.lib.lock().unwrap().settings.discord
}

/// The Discord application id, the game's own name and its cover's address, from the catalog on disk.
fn discord_info(st: &App, id: &str) -> (String, String, String) {
    let cat = cached_catalog(st);
    let app_id = cat.get("discord").and_then(Value::as_str).filter(|s| s.chars().all(|c| c.is_ascii_digit()) && !s.is_empty()).unwrap_or(discord::APP_ID).to_string();
    let a = catalog::app(&cat, id).cloned().unwrap_or(Value::Null);
    let game = Some(str_of(&a, "game").trim().to_string()).filter(|s| !s.is_empty()).or_else(|| st.lib.lock().unwrap().installed.get(id).map(|g| g.name.clone())).unwrap_or_default();
    let cover = str_of(&a, "cover");
    let cover = if cover.starts_with('/') { format!("{}{}", catalog::base(), cover) } else { cover.to_string() };
    (app_id, game, cover)
}

// Async so it runs inside the async runtime, which starting and watching a process needs.
// With `replace`, any other game that's running is closed first.
#[tauri::command]
#[cfg_attr(target_os = "android", allow(unreachable_code, unused_variables))]
async fn play(app: AppHandle, id: String, replace: Option<bool>, big_picture: Option<bool>, program: Option<String>) -> Res<()> {
    // Android opens the game's app.
    #[cfg(target_os = "android")]
    {
        let st = app.state::<App>();
        let id = recomp_of(&st, &id);
        return android::open(&app, &st, &id);
    }
    let from_big_picture = big_picture.unwrap_or(false);
    BIG_PICTURE.store(from_big_picture, Ordering::Relaxed);
    // One game of a recomp that carries several starts the recomp (start_game picks the game).
    let full = id.clone();
    let id = recomp_of(&app.state::<App>(), &id);
    // Another of the game's programs, this time only (held Play): one inside its folder.
    if let Some(rel) = program.filter(|p| !p.trim().is_empty()) {
        let st = app.state::<App>();
        let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        let rel = PathBuf::from(rel);
        if rel.is_absolute() || rel.components().any(|c| matches!(c, std::path::Component::ParentDir)) || !g.path.join(&rel).is_file() {
            return Err(Error::Msg("That program isn't in the game's folder.".into()));
        }
        ONCE_EXE.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.clone(), rel);
    }
    if replace.unwrap_or(false) {
        let st = app.state::<App>();
        let others: Vec<String> = st.running.lock().unwrap().keys().filter(|k| **k != id).cloned().collect();
        for o in &others {
            if let Some(tx) = st.running.lock().unwrap().remove(o) {
                let _ = tx.send(());
            }
        }
        // Give them a moment to close.
        for _ in 0..50 {
            if others.iter().all(|o| !st.pids.lock().unwrap().contains_key(o)) {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    }
    ready_look(&app, &id).await;
    let monitor = if from_big_picture { big_picture_game_monitor(&app) } else { None };
    start_game_with_monitor_context(&app, &full, &PlayFrom::default(), from_big_picture, monitor)
}

/// The game being played in each running recomp, by recomp id: its full id when it's one of
/// several, else the recomp's own.
pub(crate) static PLAYING_GAME: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// A program picked for one start (held Play), used instead of the game's usual one.
static ONCE_EXE: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);

/// A look needs ReShade: downloaded the first time, and kept up to date.
pub(crate) async fn ready_look(app: &AppHandle, id: &str) {
    let wants_look = {
        let st = app.state::<App>();
        let l = st.lib.lock().unwrap();
        cfg!(windows) && l.installed.get(id).map(|g| looks::find(&g.look).is_some()).unwrap_or(false)
    };
    if wants_look {
        let _doing = start_wait::Doing::begin(app, "shader");
        let st = app.state::<App>();
        let mirror = reshade_mirror(&st);
        let app2 = app.clone();
        // Started from a shortcut there's no window, so a notification says why it's taking a moment.
        let headless = st.headless.load(Ordering::Relaxed);
        let say = move |m: &str| {
            let _ = app2.emit("toast", m);
            if headless {
                ingame::notify(&app2, m, "Once, for the shader you picked. The game starts in a moment.");
            }
        };
        if let Err(e) = looks::ensure(&st.http, &st.dir, mirror, &say).await {
            let _ = app.emit("toast", format!("{e} The game starts without its shader."));
        }
    }
}

/// A copy of ReShade named by the catalog, for when reshade.me can't be reached.
fn reshade_mirror(st: &App) -> Option<looks::Source> {
    let cat = cached_catalog(st);
    let r = cat.get("tools")?.get("reshade")?;
    Some(looks::Source { version: str_of(r, "version").into(), url: str_of(r, "url").into(), sha256: str_of(r, "sha256").into() })
}

/// Why looks are off on a Linux PC without vkBasalt.
const VKBASALT_MISSING: &str = "Shaders on Linux use vkBasalt. Install it from your distro's packages (it's usually called vkbasalt), then start the game again.";

/// The look a game starts with: Ok(None) for none, Err with a reason when it has one that can't be used.
fn look_plan(st: &App, id: &str, g: &Installed, prof: Option<&profile::Profile>, exe: &Path) -> Result<Option<(&'static looks::LookDef, u32, looks::Api)>, Option<String>> {
    let Some(look) = looks::find(&g.look) else { return Ok(None) };
    if cfg!(target_os = "macos") {
        return Err(None);
    }
    if !cfg!(windows) && !looks::vkbasalt_installed() {
        return Err(Some(VKBASALT_MISSING.into()));
    }
    let pl = prof.and_then(|p| p.looks.clone()).unwrap_or_else(|| looks::ProfileLooks { allowed: true, r#in: "main".into(), ..Default::default() });
    if !pl.allowed {
        return Err(Some(if pl.reason.is_empty() { "This game doesn't work with shaders.".into() } else { pl.reason.clone() }));
    }
    if cfg!(windows) && looks::have_version(&st.dir).is_none() {
        return Err(None);
    }
    let lines = if pl.lines > 0 {
        pl.lines
    } else {
        let cat = cached_catalog(st);
        looks::lines_for(catalog::app(&cat, id).map(|e| str_of(e, "origin")).unwrap_or(""))
    };
    let from_setting = (!pl.graphics_key.is_empty())
        .then(|| prof.and_then(|p| p.config_file(&pl.r#in, &g.path)).and_then(|f| f.get(&pl.graphics_key)).and_then(|v| looks::Api::from_name(&v)))
        .flatten();
    let api = from_setting.or_else(|| looks::Api::from_name(&pl.graphics)).unwrap_or_else(|| looks::detect(exe));
    Ok(Some((look, lines, api)))
}

/// Back to the game: the launcher steps aside (the game is the window under it).
#[tauri::command(async)]
fn resume_game(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.minimize();
    }
}

#[tauri::command(async)]
fn stop(st: State<'_, App>, id: String) {
    stop_game(&st, &id);
}

/// Closes a running game. One game of a recomp that carries several runs as its recomp (Play starts
/// the recomp), so that's whose stop it takes, whichever id the window gives.
fn stop_game(st: &App, id: &str) {
    let id = recomp_of(st, id);
    if let Some(tx) = st.running.lock().unwrap().remove(&id) {
        let _ = tx.send(());
    }
}

/// Close Game, from any of its buttons (#842): every program the game started is ended, not only
/// the one the launcher started (the game a small launcher of its own or a start script opened, the
/// game Proton runs). After a hand-off, also what still runs from its folder, which is what kept it
/// showing as playing.
async fn end_game_programs(id: &str, tree: &Arc<game_tree::Tree>, handed_off_to: Option<PathBuf>) {
    let t = tree.clone();
    let ended = tokio::task::spawn_blocking(move || t.end()).await.unwrap_or(0);
    let from_folder = match handed_off_to {
        Some(dir) => tokio::task::spawn_blocking(move || game_tree::end_programs_in(&dir)).await.unwrap_or(0),
        None => 0,
    };
    trail::note(format!("{id}: Close Game: {ended} of the programs it started ended, and {from_folder} running from its folder"));
}

/// What the launcher started for a game last time, for reports: the program, its options and how the
/// game was set up. Kept on disk, so a report sent later still has it. The player's home folder is
/// written as %USERPROFILE%.
fn note_run(st: &App, id: &str, g: &Installed, exe: &Path, args: &[String], cwd: &Path, prof: Option<&profile::Profile>, look: bool) {
    let home = dirs::home_dir().map(|h| h.to_string_lossy().to_string()).unwrap_or_default();
    let hide = |s: String| if home.len() > 3 { s.replace(&home, "%USERPROFILE%") } else { s };
    let quote = |a: &String| if a.contains(' ') { format!("\"{a}\"") } else { a.clone() };
    let mut l: Vec<String> = vec![];
    l.push(format!("Started: {}", hide(exe.display().to_string())));
    l.push(format!("Options: {}", if args.is_empty() { "(none)".to_string() } else { hide(args.iter().map(quote).collect::<Vec<_>>().join(" ")) }));
    l.push(format!("In folder: {}", hide(cwd.display().to_string())));
    l.push(format!("Game folder: {}", hide(g.path.display().to_string())));
    l.push(format!("Release: {} {}", g.tag, g.asset));
    l.push(format!(
        "Set up by: {}",
        match prof {
            Some(_) => "its developer's launcher profile",
            None => "nothing (its program as it is)",
        }
    ));
    for (input, c) in &g.setup_inputs {
        let size = std::fs::metadata(c).ok().filter(|m| m.is_file()).map(|m| format!(", {} bytes", m.len())).unwrap_or_default();
        let what = match input.as_str() {
            "game" => "Player's copy".to_string(),
            "update" => "Update file".to_string(),
            other => format!("Picked for {other}"),
        };
        l.push(format!("{what}: {} ({}{size})", hide(c.display().to_string()), if c.is_dir() { "folder" } else { "file" }));
    }
    if !g.set_up.is_empty() {
        l.push(format!("Set up on: {}", g.set_up));
    }
    if g.exe_rules == u8::MAX {
        l.push("Program: picked by the player".into());
    }
    if look {
        l.push(format!("Look: {} at {}%", g.look, g.look_amount));
    }
    if !g.args.trim().is_empty() {
        l.push(format!("Player's launch options: {}", hide(g.args.clone())));
    }
    l.push(format!("Big Picture mode: {}", if BIG_PICTURE.load(Ordering::Relaxed) { "yes" } else { "no" }));
    let dir = st.dir.join("cache/runs");
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(dir.join(format!("{}.txt", run_file(id))), l.join("\n"));
}

fn run_file(id: &str) -> String {
    id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect()
}

/// What `note_run` wrote down for the game's last start.
pub(crate) fn last_run(dir: &Path, id: &str) -> Option<String> {
    std::fs::read_to_string(dir.join("cache/runs").join(format!("{}.txt", run_file(id)))).ok()
}

/// The newest log the game wrote since it started, for the crash screen: its last 60 lines.
#[tauri::command(async)]
fn recent_log(st: State<'_, App>, id: String, since: u64) -> Option<(String, String)> {
    recent_log_of(&st, &id, since)
}

fn recent_log_of(st: &App, id: &str, since: u64) -> Option<(String, String)> {
    let p = recent_log_path(st, id, since)?;
    let tail = last_lines(&p);
    Some((p.to_string_lossy().into(), tail))
}

/// A log's last 60 lines, as the crash screen and the reports show them: without the colour codes
/// a game prints for a terminal, which come out as junk anywhere else.
fn last_lines(p: &Path) -> String {
    let text = log_end(p);
    let text = plain_text(&String::from_utf8_lossy(&text));
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(60)..].join("\n")
}

/// How much later than the game's own newest log what it printed must have been written to be the
/// crash log instead. A game's own log can lag its console by a few seconds (written in blocks,
/// closed at exit), so a small gap keeps it; half a minute or more means its own log stopped while
/// it was getting ready (setup, preparing shaders) and what it printed went on to the end.
const OWN_LOG_STOPPED_SECS: u64 = 30;

/// The newest log the launcher knows for a game from its last session (or since `since`): the
/// game's own, what it printed, or ReShade's.
pub(crate) fn recent_log_path(st: &App, id: &str, since: u64) -> Option<PathBuf> {
    let since = session_start(st, id, since)?;
    let own = own_log(st, id, since);
    let printed = fresh_log(game_output_path(&st.dir, id), since);
    // What it printed, when that went on well after its own log stopped: a log it wrote while
    // getting ready (setup, preparing shaders) says nothing of what ended it.
    let best = match (own, printed) {
        (Some(o), Some(p)) if p.0.duration_since(o.0).is_ok_and(|d| d.as_secs() > OWN_LOG_STOPPED_SECS) => Some(p),
        (o, p) => o.or(p),
    };
    // Neither: ReShade's, when it ran with a look.
    let best = best.or_else(|| fresh_log(st.dir.join("looks").join(id).join("ReShade.log"), since));
    best.map(|(_, p)| p)
}

/// The log of a game's last session a report sends besides the one the crash screen shows
/// (`shown`), so the developer gets both: the game's own when it showed what the game printed, and
/// what it printed when it showed the game's own. None besides ReShade's.
pub(crate) fn other_log(st: &App, id: &str, shown: &Path) -> Option<PathBuf> {
    let since = session_start(st, id, 0)?;
    let printed = game_output_path(&st.dir, id);
    if shown == printed {
        return own_log(st, id, since).map(|(_, p)| p);
    }
    if shown == st.dir.join("looks").join(id).join("ReShade.log") {
        return None;
    }
    fresh_log(printed, since).map(|(_, p)| p)
}

/// When a game's last session started, unless told (`since`): an old log is never "the crash".
pub(crate) fn session_start(st: &App, id: &str, since: u64) -> Option<u64> {
    let g = st.lib.lock().unwrap().installed.get(id).cloned()?;
    Some(if since > 0 { since } else { g.sessions.last().map(|s| s[0]).unwrap_or(g.last_played) })
}

/// A log of the launcher's for a game (what it printed, ReShade's), when it was written since
/// `since` and has something in it, with when it was written.
fn fresh_log(p: PathBuf, since: u64) -> Option<(std::time::SystemTime, PathBuf)> {
    let t = std::fs::metadata(&p).ok()?.modified().ok()?;
    let secs = t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    (secs + 5 >= since && !says_nothing(&p)).then_some((t, p))
}

/// The newest log a game wrote itself since `since` (in its folder, or where its profile keeps
/// logs), with when it was written.
pub(crate) fn own_log(st: &App, id: &str, since: u64) -> Option<(std::time::SystemTime, PathBuf)> {
    let id = id.to_string();
    let g = st.lib.lock().unwrap().installed.get(&id).cloned()?;
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    let mut stack = vec![(g.path.clone(), 0)];
    // And where its launcher profile says it keeps logs, when that's outside its folder.
    if let Some(d) = profile_of(&st, &id, &g).and_then(|p| p.folder("logs", &g.path)).filter(|d| !d.starts_with(&g.path)) {
        stack.push((d, 1));
    }
    while let Some((d, depth)) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() {
                if depth < 3 {
                    stack.push((p, depth + 1));
                }
                continue;
            }
            let n = p.to_string_lossy().to_lowercase();
            if !(n.ends_with(".log") || n.ends_with("log.txt")) {
                continue;
            }
            // Timed as what it printed is: the folder listing's time can be stale on Windows for a
            // log the game still has open.
            let Ok(t) = std::fs::metadata(&p).and_then(|m| m.modified()) else { continue };
            let secs = t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            // A log that says nothing would hide what the game printed.
            if secs + 5 >= since && best.as_ref().map(|b| t > b.0).unwrap_or(true) && !old_inside(&p, since) && !says_nothing(&p) {
                best = Some((t, p));
            }
        }
    }
    best
}

/// A log with nothing in it to read: empty, or only blank lines, NULs and byte order marks, as a
/// game leaves when it makes its log at start and closes before writing a line, or when it sizes
/// the file ahead and never fills it.
fn says_nothing(p: &Path) -> bool {
    log_end(p).is_empty()
}

/// The end of a log as the player reads it: up to its last 64 KB of text, without the blank
/// lines, NULs and byte order marks after it (a game that sizes its log ahead leaves the rest
/// padding). Read from the end, so a big log costs no more than a small one; padding is looked
/// through for up to 8 MB. Empty when the log says nothing.
fn log_end(p: &Path) -> Vec<u8> {
    use std::io::{Read, Seek, SeekFrom};
    const WINDOW: u64 = 64 * 1024;
    const MAX_PADDING: u64 = 8 * 1024 * 1024;
    const BOM: &[u8] = b"\xef\xbb\xbf";
    let Ok(mut f) = std::fs::File::open(p) else { return Vec::new() };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let pad = |c: &u8| c.is_ascii_whitespace() || *c == 0;
    let mut read = |start: u64, end: u64| -> Option<Vec<u8>> {
        let mut buf = vec![0u8; (end - start) as usize];
        f.seek(SeekFrom::Start(start)).ok()?;
        f.read_exact(&mut buf).ok()?;
        Some(buf)
    };
    // Where the text ends: just after the last byte that isn't padding.
    let mut end = len;
    loop {
        if end == 0 || len - end > MAX_PADDING {
            return Vec::new();
        }
        let start = end.saturating_sub(WINDOW);
        let Some(buf) = read(start, end) else { return Vec::new() };
        match buf.iter().rposition(|c| !pad(c)) {
            Some(i) => {
                end = start + i as u64 + 1;
                break;
            }
            None => end = start,
        }
    }
    let start = end.saturating_sub(WINDOW);
    let Some(mut text) = read(start, end) else { return Vec::new() };
    // Byte order marks between the padding go too.
    loop {
        while text.last().is_some_and(pad) {
            text.pop();
        }
        if !text.ends_with(BOM) {
            break;
        }
        text.truncate(text.len() - BOM.len());
    }
    if start == 0 {
        if text.starts_with(BOM) {
            text.drain(..BOM.len());
        }
        if text.iter().all(pad) {
            text.clear();
        }
    } else if let Some(i) = text.iter().position(|&c| c == b'\n') {
        // Cut mid-line: start at the next whole one.
        text.drain(..=i);
    }
    text
}

// ---------- Troubleshoot ----------

/// One thing Troubleshoot looked at: "ok", "warn", "bad" or "info", what it found, and the fix
/// the window offers for it ("" for none).
#[derive(Serialize)]
struct Check {
    level: &'static str,
    /// English, with {name}-style blanks the window fills in from `v` after translating.
    title: &'static str,
    detail: String,
    fix: &'static str,
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    v: std::collections::BTreeMap<&'static str, String>,
}

fn check(level: &'static str, title: &'static str, detail: impl Into<String>, fix: &'static str) -> Check {
    Check { level, title, detail: detail.into(), fix, v: Default::default() }
}

impl Check {
    fn with(mut self, k: &'static str, val: impl Into<String>) -> Self {
        self.v.insert(k, val.into());
        self
    }
}

/// Starts that skip the player's Look and launch options, once each (Troubleshoot's Clean Start).
static CLEAN_START: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[tauri::command(async)]
fn clean_start_next(id: String) {
    CLEAN_START.lock().unwrap().push(id);
}

/// The program that starts the game: the player's own pick, the profile's, or the one installed.
fn started_exe(st: &App, id: &str, g: &Installed) -> Option<PathBuf> {
    // Easy Setup off (Skip Easy Setup, or a program the player picked): Play starts their program
    // or the release's own as it is (own_plan), not the setup file's, so these checks do too.
    if let Some(picked) = own_road(st, id, g) {
        return own_plan(g, picked.as_deref()).ok().flatten().map(|(e, _)| e).filter(|e| e.is_file());
    }
    let prof = profile_of(st, id, g);
    prof.as_ref().and_then(|p| p.command_for(&g.path, inputs::main_path(p, g).as_deref(), &g.picks, is_windows_build(g)).map(|(e, _)| e))
        .or_else(|| g.exe.as_ref().map(|e| g.path.join(e)))
        .filter(|e| e.is_file())
}

#[derive(Serialize)]
struct GpuChoice {
    /// Graphics cards in this PC (a laptop often has two: the built-in one and a faster one).
    cards: usize,
    /// The game is set to the faster one already.
    fast: bool,
}

/// For the crash window: whether "Use the Faster Graphics Card" can help this game.
#[tauri::command(async)]
fn gpu_choice(st: State<'_, App>, id: String) -> GpuChoice {
    #[cfg(windows)]
    {
        let exe = st.lib.lock().unwrap().installed.get(&id).cloned().and_then(|g| started_exe(&st, &id, &g));
        // A game started through a script: Windows' choice goes with a program, so it can't help.
        let script = exe.as_ref().map(|e| install::is_script(e)).unwrap_or(true);
        GpuChoice { cards: if script { 0 } else { win::gpus().len() }, fast: exe.map(|e| win::prefers_fast_gpu(&e)).unwrap_or(false) }
    }
    #[cfg(not(windows))]
    {
        let _ = (st, id);
        GpuChoice { cards: 0, fast: false }
    }
}

/// Windows starts the game on the faster graphics card from now on.
#[tauri::command(async)]
fn prefer_fast_gpu(st: State<'_, App>, id: String) -> Res<()> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let exe = started_exe(&st, &id, &g).ok_or_else(|| Error::Msg("The launcher couldn't tell which program starts the game.".into()))?;
    #[cfg(windows)]
    {
        win::prefer_fast_gpu(&exe).map_err(|e| Error::Msg(format!("Windows didn't save it: {e}")))?;
        trail::note(format!("{id}: set to the faster graphics card"));
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = exe;
        Err(Error::Msg("This is for Windows.".into()))
    }
}

/// The folders a game's DLLs are looked for in: its program's, and its own.
fn dll_dirs(st: &App, id: &str, g: &Installed) -> Vec<PathBuf> {
    let mut v = vec![];
    if let Some(d) = started_exe(st, id, g).and_then(|e| e.parent().map(Path::to_path_buf)) {
        v.push(d);
    }
    if !v.contains(&g.path) {
        v.push(g.path.clone());
    }
    v
}

/// What's old for this game: its folders against Windows' System32 and SysWOW64, by its program's
/// kind (64- or 32-bit).
fn dll_findings(st: &App, id: &str, g: &Installed) -> dllcheck::Findings {
    let root = PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into()));
    let dirs = dll_dirs(st, id, g);
    let x64 = started_exe(st, id, g).and_then(|e| dllcheck::pe_x64(&e)).unwrap_or(true);
    dllcheck::check(&dirs.iter().map(PathBuf::as_path).collect::<Vec<_>>(), &root.join("System32"), &root.join("SysWOW64"), x64)
}

/// The game sets itself up from the player's copy (the launcher's Easy Setup knows it): files it
/// can't find that its release never had are ones it makes then.
fn makes_its_files(st: &App, id: &str, g: &Installed) -> bool {
    profile_of(st, id, g).is_some_and(|p| p.main_input().is_some())
}

/// For "a DLL it needs is too old": old copies the game came with, an old Visual C++ runtime, an
/// old Vulkan loader (an old graphics driver). Windows only; empty elsewhere.
#[tauri::command(async)]
fn dll_check(st: State<'_, App>, id: String) -> dllcheck::Findings {
    if !cfg!(windows) {
        return dllcheck::Findings::default();
    }
    let Some(g) = st.lib.lock().unwrap().installed.get(&id).cloned() else { return dllcheck::Findings::default() };
    dll_findings(&st, &id, &g)
}

/// The old copies set aside (renamed .old), so the game uses Windows' newer ones. The ones moved.
#[tauri::command(async)]
fn dll_aside(st: State<'_, App>, id: String) -> Res<Vec<String>> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let moved = dllcheck::set_aside(&dll_findings(&st, &id, &g).old_paths);
    trail::note(format!("{id}: old copies set aside (renamed .old): {}", moved.join(", ")));
    Ok(moved)
}

/// The files it can't find, when they're all ones the game makes itself from the player's copy
/// (none came with its release, and it sets itself up from a copy). Empty otherwise.
#[tauri::command(async)]
fn missing_made(st: State<'_, App>, id: String) -> Vec<String> {
    let Some(g) = st.lib.lock().unwrap().installed.get(&id).cloned() else { return vec![] };
    if !makes_its_files(&st, &id, &g) {
        return vec![];
    }
    let Some(e) = started_exe(&st, &id, &g) else { return vec![] };
    dllcheck::made_by_game(&missing_libraries(&e, &g.path), &g.files)
}

/// The files a game's program loads that aren't on this PC (the DLLs it needs on Windows, the
/// libraries it links to on Linux): for the crash window, when Windows said one was missing.
#[tauri::command(async)]
fn missing_files(st: State<'_, App>, id: String) -> Vec<String> {
    let Some(g) = st.lib.lock().unwrap().installed.get(&id).cloned() else { return vec![] };
    match started_exe(&st, &id, &g) {
        Some(e) => missing_libraries(&e, &g.path).into_iter().take(8).collect(),
        None => vec![],
    }
}

/// Before a picked copy is set up: the ID read off the disc or cartridge when the catalog lists the
/// ones this recomp is made for and it isn't one of them, with those. None when it fits, when the
/// catalog lists none, or when the copy's ID can't be read.
#[tauri::command(async)]
fn copy_check(st: State<'_, App>, id: String, path: String) -> Option<Value> {
    let cat = cached_catalog(&st);
    let a = catalog::app(&cat, &id)?;
    let found = roms::fits_copy_ids(a, Path::new(&path)).err()?;
    Some(serde_json::json!({ "found": found, "want": roms::copy_ids(a) }))
}

/// What could be keeping a game from starting: its files, Windows, what it needs on the PC, the
/// player's copy, its setup, its folder, and what it printed last time.
#[tauri::command(async)]
fn troubleshoot(st: State<'_, App>, id: String, code: Option<i64>) -> Res<Vec<Check>> {
    troubleshoot_game(&st, id, code)
}

fn troubleshoot_game(st: &App, id: String, code: Option<i64>) -> Res<Vec<Check>> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let mut out: Vec<Check> = vec![];
    // Its folder.
    if !g.path.is_dir() {
        out.push(check("bad", "Its folder isn't there", "{path} can't be found. Maybe it's on a drive that isn't connected, or it was moved.", "locate").with("path", g.path.display().to_string()));
        return Ok(out);
    }
    out.push(check("ok", "Its folder is there", g.path.display().to_string(), ""));
    // Letters outside English in the path: many recomps on Windows can't open files there.
    if cfg!(windows) && !g.path.to_string_lossy().is_ascii() {
        out.push(check("warn", "Its folder's path has letters some games can't read", "Many recomps can't open files in a folder whose path has accents or letters outside English. Move it to a folder with plain letters, like C:\\Recomp Library.", "move"));
    }
    // The Windows user folder's name, where many keep saves and settings (AppData, Documents).
    if cfg!(windows) && g.path.to_string_lossy().is_ascii() {
        if let Some(home) = dirs::home_dir().filter(|h| !h.to_string_lossy().is_ascii()) {
            out.push(check("warn", "Your Windows user folder's name has letters some games can't read", "Some recomps keep saves and settings in your user folder ({folder}) and can't open it when its name has accents or letters outside English. If it closes right away, that may be why: tell its developer.", "").with("folder", home.display().to_string()));
        }
    }
    // The program it starts.
    let prof = profile_of(&st, &id, &g);
    let Some(exe) = started_exe(&st, &id, &g) else {
        out.push(check("bad", "The program it starts isn't there", "Antivirus may have taken it out, or the download was cut short.", "setexe"));
        return Ok(out);
    };
    let name = exe.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    // A program in a setup's working folder (temp\…\build) or one of the game's tools: what it
    // starts is probably not the finished game.
    let rel = exe.strip_prefix(&g.path).map(Path::to_path_buf).unwrap_or_else(|_| PathBuf::from(&name));
    let names: Vec<&str> = [g.name.as_str(), g.repo.rsplit(['/', ':']).next().unwrap_or("")].into_iter().filter(|n| !n.is_empty()).collect();
    if install::system_program(&exe) {
        out.push(check("bad", "It starts {name}, which isn't the game", "That's a program from Windows or another app ({folder}), not this game's. Choose the game's own program.", "setexe").with("name", &name).with("folder", exe.parent().map(|d| d.display().to_string()).unwrap_or_default()));
    } else if install::looks_like_tool(&rel, &names) {
        out.push(check("warn", "It starts {name}, which looks like one of the game's tools", "It sits in a folder for tools or a setup's leftovers ({folder}). Choose the game's own program, where its setup installed it.", "setexe").with("name", &name).with("folder", rel.parent().map(|d| d.display().to_string()).unwrap_or_default()));
    } else {
        out.push(check("ok", "It starts {name}", "", "").with("name", &name));
    }
    // The right build for this PC.
    let ext = exe.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if cfg!(windows) {
        if ext == "sh" || ext == "appimage" || ext.is_empty() {
            out.push(check("bad", "That's not a Windows program", "It looks like a Linux build. Reinstall the game to get its Windows build.", "reinstall"));
        }
    } else if matches!(ext.as_str(), "exe" | "cmd" | "bat") {
        let twin = if ext == "exe" { None } else { linux_twin(&exe) };
        if let Some(t) = twin {
            out.push(check("ok", "Its Linux start script is used", t.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), ""));
        } else if proton::runner().is_some() {
            out.push(check("info", "It's a Windows version, run through Proton", "If it won't start, a native Linux build (when there is one) usually runs better.", ""));
        } else {
            out.push(check("bad", "It's a Windows version and Proton isn't installed", "Install Steam with Proton, or umu-launcher, or Wine, then press Play again.", "proton"));
        }
    }
    // Files it needs that aren't on this PC: the DLLs it loads (Windows), the libraries it links
    // to (Linux). The most common reason a game closes the moment it starts.
    let lacking = missing_libraries(&exe, &g.path);
    if !lacking.is_empty() {
        let low: Vec<String> = lacking.iter().map(|d| d.to_lowercase()).collect();
        let vc = low.iter().any(|d| d.starts_with("msvcp") || d.starts_with("vcruntime") || d.starts_with("concrt") || d.starts_with("vcomp"));
        let dx = low.iter().any(|d| d.starts_with("d3dx9_") || d.starts_with("d3dx10_") || d.starts_with("d3dx11_") || d.starts_with("xinput1_3") || d.starts_with("x3daudio") || d.starts_with("xaudio2_7") || d.starts_with("d3dcompiler_4"));
        let made = if makes_its_files(&st, &id, &g) { dllcheck::made_by_game(&lacking, &g.files) } else { vec![] };
        let (detail, fix) = if !made.is_empty() {
            // Files the game makes from the player's copy (it translates the disc into them):
            // reinstalling won't bring them back; setting up the copy does.
            ("Missing: {files}. The game makes them itself from your copy of the game, with its setup. Set up your game copy (or run its setup), then press Play again.", "setup")
        } else if vc {
            ("Missing: {files}. It needs the Visual C++ runtime, and part of it is missing.", "vcredist")
        } else if dx {
            ("Missing: {files}. It needs the older DirectX runtime (June 2010), which Windows doesn't come with.", "dxruntime")
        } else if cfg!(windows) {
            ("Missing: {files}. They should come with the game. Reinstall it; if they're still missing, its developer needs to know.", "reinstall")
        } else {
            ("Missing: {files}. Install them with your system's package manager (the names are a good search), then press Play again.", "")
        };
        out.push(check("bad", "It needs files that aren't on this PC", detail, fix).with("files", lacking.iter().take(8).cloned().collect::<Vec<_>>().join(", ")));
    }
    // Old copies of runtime DLLs it came with, and an old Vulkan loader: "a DLL it needs is too old".
    // Old copies are often harmless (many games bring their own runtime), so they're only raised
    // when it last closed with "a DLL it needs is too old" (0xC0000139).
    if cfg!(windows) {
        let f = dll_findings(&st, &id, &g);
        let too_old = matches!(code, Some(-1073741511) | Some(3221225785));
        if too_old && !f.old_copies.is_empty() {
            out.push(check("warn", "It came with old copies of files Windows has newer ones of", "{files}: the game uses these instead of Windows' newer ones, and may close with \"a DLL it needs is too old\". Moving them aside fixes that.", "dllaside").with("files", f.old_copies.join(", ")));
        }
        if let Some(v) = f.vulkan_old {
            out.push(check("warn", "Your graphics driver is out of date", "Its Vulkan is version {version}; recomps need 1.3 or newer. Update your graphics driver from NVIDIA, AMD or Intel.", "driver").with("version", v));
        }
    }
    // A folder OneDrive keeps in sync: files can be online-only, and syncing locks them.
    if cfg!(windows) && g.path.to_string_lossy().to_lowercase().contains("\\onedrive") {
        out.push(check("warn", "Its folder is in OneDrive", "Games often can't run from a folder OneDrive syncs: some files may only be online, and syncing locks them while the game runs.", "move"));
    }
    // Windows holding it back.
    #[cfg(windows)]
    {
        if std::fs::metadata(format!("{}:Zone.Identifier", exe.display())).is_ok() {
            out.push(check("warn", "Windows marked it as downloaded from the internet", "Windows can block or slow down a program with that mark. Unblock takes it off this game's files.", "unblock"));
        }
    }
    // What it needs on the PC.
    let pc = manage::pc_check();
    if cfg!(windows) {
        match pc.vcredist {
            Some(false) => out.push(check("bad", "The Visual C++ runtime isn't installed", "Almost every Windows recomp needs it.", "vcredist")),
            // Installed, but older than recomps built with today's Visual Studio need: they close
            // with "a DLL it needs is too old".
            Some(true) if pc.vcredist_old.is_some() => out.push(check("warn", "The Visual C++ runtime is out of date", "Newer recomps need a newer one than this PC has. Updating it is quick.", "vcredist")),
            Some(true) => out.push(check("ok", "The Visual C++ runtime is installed", "", "")),
            None => {}
        }
    }
    if pc.vulkan == Some(false) {
        out.push(check("warn", "Your graphics driver doesn't have Vulkan", "Many recomps draw with Vulkan. Updating the graphics driver adds it.", "driver"));
    }
    // The player's copy of the game.
    if let Some((need, main)) = prof.as_ref().and_then(|p| Some((p.main_copy()?, p.main_input()?.id.clone()))) {
        match g.setup_inputs.get(&main) {
            Some(c) if !c.exists() => out.push(check("bad", "Your copy of the game isn't there anymore", c.display().to_string(), "copy")),
            Some(c) => match copy_ok(&need, c, &g.path, false) {
                Ok(()) if profile::odd_snes_size(c) => out.push(check("warn", "Your copy of the game may be incomplete", "Its size isn't one a full dump of the cartridge has. If the game won't start, try another copy of your own cartridge.", "copy")),
                Ok(()) if need.checks_copy(c) => out.push(check("ok", "Your copy of the game checks out", c.display().to_string(), "")),
                // Nothing in it is checked: it's there, and that's all the launcher can say.
                Ok(()) => out.push(check("info", "Your copy of the game is there", "The launcher can't check what's in it for this game. If the game says files are missing, pick the folder or file that holds the whole game.", "copy")),
                Err(why) => out.push(check("bad", "Your copy of the game isn't the one it reads", why, "copy")),
            },
            None if prof.as_ref().map(|p| p.already_in_place(&g.path).is_some()).unwrap_or(false) => out.push(check("ok", "The game's files are in its folder", "", "")),
            // A game its setup builds from the copy: nothing to start until that's done.
            None if prof.as_ref().map(|p| p.prepare.is_some()).unwrap_or(false) => out.push(check("bad", "It hasn't been built from your copy yet", "Press Play and pick your copy. The launcher builds the game from it before it starts.", "copy")),
            None => out.push(check("bad", "Your copy of the game isn't set yet", need.label.clone(), "copy")),
        }
    }
    // Built, but not where it starts from anymore.
    if let (Some(gone), Some(_)) = (prof.as_ref().and_then(|p| p.built_folder_missing(&g.path)), prof.as_ref().and_then(|p| p.main_input()).and_then(|m| g.setup_inputs.get(&m.id))) {
        out.push(check("bad", "The game built from your copy isn't there anymore", gone.display().to_string(), "copy"));
    }
    // Already open.
    if already_open(&exe) {
        out.push(check("warn", "{name} is already open", "Close it (check the taskbar and the tray), then press Play.", "").with("name", &name));
    }
    // The folder can be written to, with room to spare.
    let probe = g.path.join(".recomplauncher-write-test");
    match std::fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = std::fs::remove_file(&probe);
            out.push(check("ok", "The launcher can write to its folder", "", ""));
        }
        Err(e) => out.push(check("bad", "Its folder can't be written to", "{error}. Games often can't save or set up in protected folders like Program Files.", "move").with("error", e.to_string())),
    }
    if let Ok(free) = fs2::available_space(&g.path) {
        if free < 2 << 30 {
            out.push(check("warn", "The drive is nearly full", "{gb} GB free. Some games need room for saves and shader caches.", "move").with("gb", format!("{:.1}", free as f64 / 1_073_741_824.0)));
        }
    }
    // Extras on top of the game.
    let look_on = !g.look.is_empty() && g.look != "off";
    if look_on || !g.args.trim().is_empty() {
        let what = match (look_on, !g.args.trim().is_empty()) {
            (true, true) => "A shader (ReShade) and your own launch options are on. If it won't start, try once without them.",
            (true, false) => "A shader (ReShade) is on. If it won't start, try once without it.",
            _ => "Your own launch options are on. If it won't start, try once without them.",
        };
        out.push(check("info", "Extras are on", what, "clean"));
        // A Look kept to one way in after a start that crashed: when that's the wrong one for this
        // game, the Look never shows.
        if look_on {
            // ReShade didn't start at all last time: the Look never showed.
            if let Some(r) = looks::never_started(&st.dir, &id) {
                if r == "only" {
                    out.push(check("warn", "The shader didn't start last time", "ReShade didn't load in this game, so its shader can't show. Play it without the shader.", "clean"));
                } else {
                    out.push(check("warn", "The shader didn't start last time", "ReShade didn't load in this game. The next time it starts, the shader tries another way in.", ""));
                }
            }
            if let Some(r) = looks::kept_route(&st.dir, &id) {
                let way = if r == "layer" { "Vulkan" } else { "Direct3D" };
                out.push(check("info", "The shader only tries one way in", "Since a start that crashed, its shader goes in through {way} only. If the shader doesn't show, let it try both ways again.", "lookroute").with("way", way));
            }
        }
    }
    // What it printed last time.
    if let Ok(text) = std::fs::read_to_string(game_output_path(&st.dir, &id)) {
        let text = plain_text(&text);
        // It said it's missing something (its game files, most often).
        let missing = text.lines().rev().take(80).find(|l| {
            let l = l.to_lowercase();
            !stats_line(&l) && !runtime_line(&l) && (l.contains("status=missing") || l.contains("no executable found") || l.contains("could not find") || l.contains("couldn't find") || l.contains("not found") || l.contains("no such file") || l.contains(" missing"))
        });
        let needs_copy = prof.as_ref().is_some_and(|p| p.main_input().is_some());
        let said = |w: &str| text.lines().rev().take(120).any(|l| l.contains(w));
        if said("GLIBC_") && said("not found") {
            // A Linux build made on a newer Linux than this one (SteamOS, an older distro).
            out.push(check("bad", "Its Linux build needs a newer Linux", "It was built for a newer system library (glibc) than this Linux has. Its Windows version usually runs fine through Proton: switch to it from the game's page, or update your system.", ""));
        } else if said("Required extensions are missing") || said("Missing required extension: VK_") || said("Unable to create instance") {
            // Vulkan's own words for a graphics driver that can't run it: not a missing file.
            out.push(check("bad", "Your graphics driver can't run it", "Vulkan couldn't start with the parts this game needs. Update your graphics driver from NVIDIA, AMD or Intel; on a laptop, make sure it uses its faster graphics card.", "driver"));
        } else if let Some(line) = missing {
            out.push(check("bad", "It says something it needs is missing", line.trim().chars().take(300).collect::<String>(), if needs_copy { "copy" } else { "files" }));
        } else if let Some(line) = text.lines().rev().take(80).find(|l| wrong_copy_line(l)) {
            // It found game files, but not the right ones (another game, a bad dump, a folder one
            // level off): picked again in Easy Setup.
            out.push(check("bad", "It says your game files aren't the right ones", line.trim().chars().take(300).collect::<String>(), if needs_copy { "copy" } else { "" }));
        }
        let tail: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
        let tail = tail[tail.len().saturating_sub(12)..].join("\n");
        if !tail.is_empty() {
            out.push(check("info", "What it printed last time", tail, ""));
        }
    }
    Ok(out)
}

/// A line where a game says the files it was given aren't its own (wrong game or region, a bad
/// dump, a folder one level off).
fn wrong_copy_line(l: &str) -> bool {
    let l = l.to_lowercase();
    ["wrong game", "wrong rom", "wrong disc", "wrong region", "invalid rom", "bad rom", "bad dump", "unsupported rom", "unrecognized rom", "unrecognised rom", "checksum mismatch", "hash mismatch", "one level too"]
        .iter()
        .any(|w| l.contains(w))
        || (l.contains("is not the ") && l.contains(" disc"))
}

/// The libraries a program loads that this PC doesn't have, by name. Windows: its DLLs, looked
/// for beside it, in Windows' own folders and on the PATH. Linux (a native program): what ldd says
/// isn't found and isn't anywhere in the game's own folder either.
fn missing_libraries(exe: &Path, game_dir: &Path) -> Vec<String> {
    #[cfg(windows)]
    {
        let _ = game_dir;
        let Some(pe) = std::fs::read(exe).ok().and_then(|b| looks::read_pe(&b)) else { return vec![] };
        let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
        let wow = root.join("SysWOW64");
        let sys = if !pe.x64 && wow.is_dir() { wow } else { root.join("System32") };
        let mut dirs: Vec<PathBuf> = vec![exe.parent().map(Path::to_path_buf).unwrap_or_default(), sys, root.clone()];
        dirs.extend(std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).unwrap_or_default());
        pe.imports
            .iter()
            .filter(|d| !d.starts_with("api-ms-") && !d.starts_with("ext-ms-"))
            .filter(|d| !dirs.iter().any(|p| p.join(d.as_str()).is_file()))
            .cloned()
            .collect()
    }
    #[cfg(not(windows))]
    {
        let mut head = [0u8; 4];
        let elf = std::fs::File::open(exe).and_then(|mut f| std::io::Read::read_exact(&mut f, &mut head)).is_ok() && &head == b"\x7fELF";
        if !elf {
            return vec![];
        }
        let mut c = std::process::Command::new("ldd");
        sysenv::clean_std(&mut c);
        // ldd answers at once; one that doesn't is left behind rather than keeping Troubleshoot waiting.
        let Ok(mut ch) = c.arg(exe).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn() else { return vec![] };
        let started = std::time::Instant::now();
        loop {
            match ch.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if started.elapsed() < std::time::Duration::from_secs(8) => std::thread::sleep(std::time::Duration::from_millis(40)),
                _ => {
                    let _ = ch.kill();
                    let _ = ch.wait();
                    return vec![];
                }
            }
        }
        let mut text = String::new();
        if let Some(mut out) = ch.stdout.take() {
            let _ = std::io::Read::read_to_string(&mut out, &mut text);
        }
        let mut inside: Vec<String> = vec![];
        let mut walk = vec![(game_dir.to_path_buf(), 0)];
        while let Some((d, depth)) = walk.pop() {
            for e in std::fs::read_dir(&d).into_iter().flatten().flatten().take(2000) {
                let p = e.path();
                if p.is_dir() && depth < 3 {
                    walk.push((p, depth + 1));
                } else if let Some(n) = p.file_name() {
                    inside.push(n.to_string_lossy().to_string());
                }
            }
        }
        text.lines()
            .filter(|l| l.contains("=> not found"))
            .filter_map(|l| l.split("=>").next().map(|n| n.trim().to_string()))
            .filter(|n| !n.is_empty() && !inside.contains(n))
            .collect()
    }
}

/// How a Python game starts here: Windows' py launcher (asked for Python 3), or python3 / python
/// from the PATH. On Windows the copies in WindowsApps are left out: without a Python installed
/// from the Store they only open the Store.
fn python_here() -> Option<(PathBuf, Vec<&'static str>)> {
    let path = std::env::var_os("PATH")?;
    let find = |name: &str| std::env::split_paths(&path).map(|d| d.join(name)).find(|p| p.is_file() && !p.to_string_lossy().to_lowercase().contains("windowsapps"));
    if cfg!(windows) {
        if let Some(py) = find("py.exe") {
            return Some((py, vec!["-3"]));
        }
        return find("python3.exe").or_else(|| find("python.exe")).map(|p| (p, vec![]));
    }
    find("python3").or_else(|| find("python")).map(|p| (p, vec![]))
}

/// The program the player picked in the game's settings, when the game's setup file starts another
/// one: a moved game, or a program of their own. None when they didn't pick, picked the same, or
/// picked a file that can't start.
fn picked_program(st: &App, id: &str, g: &Installed) -> Option<(PathBuf, profile::Profile)> {
    if g.exe_rules != u8::MAX {
        return None;
    }
    let exe = g.exe.as_ref().map(|e| if e.is_absolute() { e.clone() } else { g.path.join(e) }).filter(|e| e.is_file() && not_a_program(e).is_none())?;
    let p = profile_of(st, id, g)?;
    (p.start.is_some() && !p.starts_program(&exe)).then_some((exe, p))
}

/// The player's picked program, when Play starts it as it is. On a game Easy Setup can do, only
/// while Easy Setup is off for it: Skip Easy Setup is the one switch for who sets a game up, so
/// the game's page and Play can't disagree (picking the program turns it off, in the UI).
fn player_program(st: &App, id: &str, g: &Installed) -> Option<PathBuf> {
    let (exe, p) = picked_program(st, id, g)?;
    let easy_on = p.easy_setup() && !player_sets_up(&st, id);
    (!easy_on).then_some(exe)
}

/// The Easy Setup switch of an installed game (its Manage tab, Skip Easy Setup in its menu, Use
/// Easy Setup Instead): who sets it up, "easy" or "own". Only the mode changes; the program or
/// build the player picked stays recorded, and Play uses it again when the switch goes back.
#[tauri::command(async)]
fn set_setup_mode(st: State<'_, App>, id: String, mode: library::SetupMode) -> Res<Installed> {
    let rid = setup_record_id(&st, &id);
    let out = {
        let mut l = st.lib.lock().unwrap();
        let g = l.installed.get_mut(&rid).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        g.mode = mode;
        g.clone()
    };
    st.save();
    trail::note(format!("{rid}: set up by {}", match mode { library::SetupMode::Easy => "Easy Setup", library::SetupMode::Own => "the player" }));
    Ok(out)
}

/// The road Play takes: Some when it starts the player's program or the release's own as it is
/// (own_plan: Skip Easy Setup, or a program the player picked), with the picked program if there
/// is one; None when Easy Setup sets it up. Play, shortcuts, Easy Setup's answer and the crash
/// window all ask this, so they can't disagree.
fn own_road(st: &App, id: &str, g: &Installed) -> Option<Option<PathBuf>> {
    let picked = player_program(st, id, g);
    (picked.is_some() || player_sets_up(st, id)).then_some(picked)
}

/// What Play adds for the game picked in a recomp that carries several: its options, filled in as
/// start.args are. On the player's own road (Easy Setup skipped, or a program they picked) none of
/// them, as no start.args go either: the recomp's own launcher opens and the player picks the game.
fn picked_game_args(game: &games::Game, g: &Installed, prof: Option<&profile::Profile>, exe: &Path, own_road: bool) -> Vec<String> {
    if own_road {
        return vec![];
    }
    let no_files = BTreeMap::new();
    let paths = prof.map_or(&no_files, |p| &p.input_paths);
    // A Windows program under Proton is given its files as Windows paths, as start.args are.
    let wine = !cfg!(windows) && exe.extension().is_some_and(|x| x.eq_ignore_ascii_case("exe"));
    // {game} in its options is the player's copy, as in start.args.
    let copy = prof.and_then(|p| p.handed(inputs::main_path(p, g).as_deref()));
    let mut args = vec![];
    games::add_args(&mut args, game, &g.path, copy.as_deref(), paths, wine);
    args
}

/// A start where the release's own menu picks the game: one game of a pack whose Play adds none of
/// its options (the player's own road, or an entry without `args`), the rule the tiles' "Pick the
/// game in its menu" follows. The launcher can't see which game is played then, so the session is
/// the release's, not the pressed tile's.
fn picked_in_menu(all: &[games::Game], game: &games::Game, own_road: bool) -> bool {
    games::is_pack(all) && (own_road || game.args.is_empty())
}

/// Whose saves a session can change, by save id: a game of several with saves of its own has its
/// own (its full id), any other the recomp's. A start in the release's menu may play any game of
/// the pack, so it's every game's: copies are made only of saves that changed, so the games not
/// played get nothing new.
fn session_saves(recomp: &str, all: &[games::Game], game: Option<&games::Game>, menu: bool) -> Vec<String> {
    let save_id = |x: &games::Game| if x.saves.is_empty() { recomp.to_string() } else { games::full(recomp, &x.id) };
    let Some(game) = game else { return vec![recomp.to_string()] };
    if !menu {
        return vec![save_id(game)];
    }
    let mut ids: Vec<String> = vec![];
    for x in all {
        let id = save_id(x);
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids
}

/// Before Play of a game picked in its release's menu: the pack's other games' newer cloud saves
/// are put in place when it needs no question (cloud::pull_if_clean). The game pressed had its own
/// check already: the window's (saves_check, which may ask) or a shortcut's (cloud::sync_quiet).
#[tauri::command]
async fn saves_pull_pack(app: AppHandle, id: String) {
    pull_pack_saves(&app, &id).await;
}

/// saves_pull_pack's work, for the window and for launches without one. Each save that came down
/// is told as any other save change ("saves"), so every page showing it reads it again.
pub(crate) async fn pull_pack_saves(app: &AppHandle, id: &str) {
    let others = {
        let st = app.state::<App>();
        let Some(p) = game_of(&st, id) else { return };
        let own = own_road(&st, &p.recomp, &p.g).is_some();
        if !picked_in_menu(&p.all, &p.game, own) {
            return;
        }
        let pressed = session_saves(&p.recomp, &p.all, Some(&p.game), false);
        let all = session_saves(&p.recomp, &p.all, Some(&p.game), true);
        all.into_iter().filter(|s| !pressed.contains(s)).collect::<Vec<_>>()
    };
    // One at a time, as every save check is (the cloud's lock is held across its request, so a
    // list can't go stale against this PC's own upload). So the wait is capped at the time one
    // request may take: no lock is waited for and no download begun after it, and Play starts.
    let by = std::time::Instant::now() + net::QUICK;
    for sid in others {
        if std::time::Instant::now() >= by {
            trail::note(format!("Cloud saves: no time left before Play to look at {sid}'s cloud save"));
            continue;
        }
        if cloud::pull_if_clean(app, &sid, by).await {
            trail::note(format!("Cloud saves: {sid}'s newer cloud save put in place before its release's menu opens"));
            let _ = app.emit("saves", json!({"id": sid}));
        }
    }
}

/// Whether a save may be changing now: its game runs, or the recomp it's one game of does (a start
/// in the release's menu may play any of its games, and runs under the recomp's id).
pub(crate) fn save_in_play(st: &App, save_id: &str) -> bool {
    let recomp = recomp_of(st, save_id);
    let running = st.running.lock().unwrap();
    running.contains_key(save_id) || running.contains_key(&recomp)
}

/// The save ids of a session that it marks open itself (cloud::set_after_play): those not marked
/// already. A mark left by an earlier copy that failed stays that copy's, so a session too short to
/// copy anything doesn't clear it.
fn marks_to_set(save_ids: &[String], marked: impl Fn(&str) -> bool) -> Vec<String> {
    save_ids.iter().filter(|s| !marked(s)).cloned().collect()
}

/// A session's play time: the recomp's, and the game's own when it's one of several (`sub`, None
/// when the release's menu picked the game).
fn record_session(g: &mut Installed, sub: Option<&str>, started: u64, secs: u64, at: u64) {
    g.played_secs += secs;
    g.last_played = at;
    if secs >= 10 {
        g.sessions.push([started, secs]);
        let n = g.sessions.len();
        if n > 500 {
            g.sessions.drain(..n - 500);
        }
    }
    if let Some(sub) = sub {
        g.games.entry(sub.to_string()).or_default().add(started, secs, at);
    }
}

/// Skip Easy Setup: the program the player picked, or the release's own, as it is.
fn own_plan(g: &Installed, picked: Option<&Path>) -> Res<Option<(PathBuf, Vec<String>)>> {
    let exe = picked
        .map(Path::to_path_buf)
        .or_else(|| g.exe.clone())
        .map(|e| if e.is_absolute() { e } else { g.path.join(e) })
        .ok_or_else(|| Error::Msg("It doesn't have a program to start yet. Pick it with Set Game Executable in its Manage menu.".into()))?;
    let name = exe.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let exe = install::program_choice(&exe, assets::os_now()).ok_or_else(|| Error::Msg(format!("{name} isn't an available program anymore (an update may have renamed it). Pick it again with Set Game Executable in its Manage menu.")))?;
    Ok(Some((exe, vec![])))
}

/// Troubleshoot: a Look tries both ways in again (Direct3D and Vulkan).
#[tauri::command(async)]
fn look_reset_route(st: State<'_, App>, id: String) {
    looks::reset_route(&st.dir, &id);
    trail::note(format!("Look for {id}: tries both ways in again"));
}

/// Unblock: takes Windows' "downloaded from the internet" mark off a game's files.
#[tauri::command(async)]
fn unblock_game(st: State<'_, App>, id: String) -> Res<u32> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut n = 0u32;
    #[cfg(windows)]
    {
        fn walk(d: &Path, n: &mut u32, depth: u32) {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    if depth < 6 {
                        walk(&p, n, depth + 1);
                    }
                } else if std::fs::remove_file(format!("{}:Zone.Identifier", p.display())).is_ok() {
                    *n += 1;
                }
            }
        }
        walk(&g.path, &mut n, 0);
    }
    #[cfg(not(windows))]
    let _ = g;
    Ok(n)
}

/// A Linux build's start script for a Windows one: the same name as .sh, or the usual names. Only
/// in a folder that has a Linux program in it, and not a script made for Macs: a Windows build can
/// carry a Mac launcher.sh, and then its .cmd plays through Proton instead.
fn linux_twin(win: &Path) -> Option<PathBuf> {
    let dir = win.parent()?;
    let stem = win.file_stem()?.to_string_lossy().to_string();
    let wanted = [format!("{stem}.sh"), format!("{}.sh", stem.to_lowercase()), "launcher.sh".into(), "Launcher.sh".into(), "run.sh".into(), "start.sh".into(), "play.sh".into()];
    let sh = wanted.iter().map(|n| dir.join(n)).find(|p| p.is_file())?;
    let text = std::fs::read(&sh).map(|b| String::from_utf8_lossy(&b[..b.len().min(64_000)]).to_lowercase()).unwrap_or_default();
    let mac_only = (text.contains("darwin") || text.contains("macos")) && !text.contains("linux");
    (!mac_only && has_linux_program(dir, 2)).then_some(sh)
}

/// Is there a Linux program (an ELF file) in this folder or the ones just inside it?
fn has_linux_program(dir: &Path, depth: u32) -> bool {
    let mut seen = 0;
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            // The old release an update set aside isn't what plays.
            if depth > 0 && e.file_name() != swap::FOLDER && has_linux_program(&p, depth - 1) {
                return true;
            }
            continue;
        }
        seen += 1;
        if seen > 600 {
            break;
        }
        let mut head = [0u8; 4];
        if std::fs::File::open(&p).and_then(|mut f| std::io::Read::read_exact(&mut f, &mut head)).is_ok() && &head == b"\x7fELF" {
            return true;
        }
    }
    false
}

/// Is a program with this file name running now? (Windows; elsewhere it's never asked.)
fn already_open(exe: &Path) -> bool {
    #[cfg(windows)]
    {
        let Some(name) = exe.file_name().map(|n| n.to_string_lossy().to_string()) else { return false };
        // Names too common to be sure it's this game.
        let low = name.to_lowercase();
        if !low.ends_with(".exe") || ["launcher.exe", "game.exe", "start.exe", "main.exe", "setup.exe", "play.exe", "run.exe"].contains(&low.as_str()) {
            return false;
        }
        win::is_running(&name)
    }
    #[cfg(not(windows))]
    {
        let _ = exe;
        false
    }
}

/// A log whose newest dated line is from more than a day before `since`: one a game renamed or
/// copied (log rotation keeps the old file's times), not the one from this start. A log the game
/// adds to on every start begins with its first session's date, so its end is read too.
fn old_inside(p: &Path, since: u64) -> bool {
    let Some(day) = newest_day_in(p) else { return false };
    day * 86400 + 86400 < since as i64
}

/// The newest date (days since 1970) written in a log's first 400 bytes or near its end. The end
/// is read back in 4 KB steps until a step holds a date, up to 256 KB, so a crash that ends in a
/// long undated backtrace or register dump still finds the dated line before it.
fn newest_day_in(p: &Path) -> Option<i64> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(p).ok()?;
    let mut head = [0u8; 400];
    let n = f.read(&mut head).unwrap_or(0);
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let floor = len.saturating_sub(256 * 1024);
    let mut end = len;
    let mut tail = None;
    while tail.is_none() && end > floor {
        let start = end.saturating_sub(4096).max(floor);
        // Each step also reads 9 bytes past its end, so a date cut by the step's edge is still whole.
        let mut step = vec![0u8; ((end + 9).min(len) - start) as usize];
        if f.seek(SeekFrom::Start(start)).is_err() || f.read_exact(&mut step).is_err() {
            break;
        }
        tail = days_in(&step).into_iter().max();
        end = start;
    }
    days_in(&head[..n]).into_iter().chain(tail).max()
}

/// Every date like 2026-11-25 in some bytes, as days since 1970.
fn days_in(b: &[u8]) -> Vec<i64> {
    let mut out = vec![];
    for i in 0..b.len().saturating_sub(9) {
        let d = &b[i..i + 10];
        let digits = |r: std::ops::Range<usize>| d[r].iter().all(u8::is_ascii_digit);
        if !(d[0] == b'2' && d[1] == b'0' && digits(0..4) && d[4] == b'-' && digits(5..7) && d[7] == b'-' && digits(8..10)) {
            continue;
        }
        let num = |r: std::ops::Range<usize>| std::str::from_utf8(&d[r]).ok().and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
        out.push(days_from_civil(num(0..4), num(5..7), num(8..10)));
    }
    out
}

/// Days since 1970-01-01 for a calendar date.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// Off Windows, a panic went only to stderr, which nobody sees in Steam's Game Mode or from a desktop
/// icon: it goes in launcher-trail.log too, with where it happened (#716).
#[cfg(not(windows))]
fn note_panics() {
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        before(info);
        let what = info.payload().downcast_ref::<String>().cloned().or_else(|| info.payload().downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
        let at = info.location().map(|l| format!(" at {}:{}", l.file(), l.line())).unwrap_or_default();
        let thread = std::thread::current().name().unwrap_or("a helper thread").to_string();
        trail::note_if_free(format!("Panic on {thread}{at}: {what}"));
    }));
}

/// The launcher stopping before its window opened (Windows without a working WebView2, say) said
/// nothing at all: a launcher without a console has nowhere to print. The reason shows in a box.
#[cfg(windows)]
fn say_why_it_stopped() {
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        before(info);
        // Only the main thread: a helper thread that stops doesn't take the launcher with it.
        if std::thread::current().name() != Some("main") {
            return;
        }
        let what = info.payload().downcast_ref::<String>().cloned().or_else(|| info.payload().downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
        trail::note(format!("The launcher stopped: {what}"));
        let text = start_box_text(&what, webview2_version());
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(hwnd: *mut std::ffi::c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
        }
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (t, c) = (wide(&text), wide("RecompLauncher"));
        // MB_OK | MB_ICONERROR | MB_SETFOREGROUND
        // SAFETY: both strings end with a zero and live until the call returns.
        unsafe { MessageBoxW(std::ptr::null_mut(), t.as_ptr(), c.as_ptr(), 0x0000_0010 | 0x0001_0000) };
    }));
}

/// WebView2's answer to which version it is, or None when it gave none. It asks from a thread of
/// its own: a panic inside the panic hook would end the launcher without the box, and a helper's
/// panic only fails the join.
#[cfg(windows)]
fn webview2_version() -> Option<Result<String, String>> {
    let asking = std::thread::Builder::new().spawn(tauri::webview_version).ok()?;
    asking.join().ok().map(|r| r.map_err(|e| e.to_string()))
}

/// The errors from creating WebView2 that installing or repairing its runtime fixes. "Access denied"
/// (0x80070005) and "server execution failed" (0x80080005) stay out: a locked data folder or a busy
/// PC gives them too.
#[cfg(any(windows, test))]
const WEBVIEW2_BROKEN: [&str; 4] = [
    "0x80070002", // File not found: its runtime isn't where it should be.
    "0x800700c1", // Not a valid Windows program: a file of its runtime is damaged.
    "0x800700d8", // Made for another kind of processor: the wrong runtime for this PC.
    "0x8007064e", // Product uninstalled: the version it was using is gone.
];

/// What the box says when the launcher stopped before its window opened. Every window that fails to
/// open reads "failed to create webview: WebView2 error", so the text alone can't tell a missing
/// WebView2 from anything else. WebView2 is missing or damaged when it says it isn't there (no
/// version, or an empty one), or when creating it failed with one of WEBVIEW2_BROKEN, even if the
/// version question still answers. Anything else is for a report.
#[cfg(any(windows, test))]
fn start_box_text(what: &str, version: Option<Result<String, String>>) -> String {
    let no_version = match &version {
        Some(Ok(v)) => v.trim().is_empty(),
        Some(Err(_)) => true,
        None => false,
    };
    let said = what.to_lowercase();
    let broken = said.contains("webview") && WEBVIEW2_BROKEN.iter().any(|code| said.contains(code));
    if no_version || broken {
        return format!("RecompLauncher couldn't open its window, because Microsoft Edge WebView2 is missing or damaged on this PC.\n\nIf it's missing, install it from https://developer.microsoft.com/microsoft-edge/webview2/consumer/\n\nIf it's damaged, repair it in Settings > Apps > Installed apps > Microsoft Edge WebView2 Runtime > Modify > Repair. If it isn't listed there, download it from the address above, right-click the file and choose Run as administrator. This needs the internet, and Windows may ask for administrator permission.\n\nThen open RecompLauncher again.\n\n{what}");
    }
    format!("RecompLauncher couldn't start.\n\n{what}\n\nPlease report this at https://github.com/elripalda/RecompLauncher/issues and attach launcher-trail.log from %APPDATA%\\com.recomplauncher.app.")
}

/// Where what a game printed on its last start is kept.
pub(crate) fn game_output_path(dir: &Path, id: &str) -> PathBuf {
    dir.join("game-output").join(log_name(id))
}

/// A game id as a log's file name.
fn log_name(id: &str) -> String {
    let safe: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    format!("{safe}.log")
}

/// A fresh file for what a game prints on this start (the last start's is replaced).
fn game_output_file(dir: &Path, id: &str) -> Option<std::fs::File> {
    fresh_file(&game_output_path(dir, id))
}

/// Where everything a game's setup step printed on its last run is kept: the full log behind
/// the few lines a failed setup shows.
pub(crate) fn setup_output_path(dir: &Path, id: &str) -> PathBuf {
    dir.join("setup-output").join(log_name(id))
}

/// A fresh file for what the setup step prints on this run (the last run's is replaced).
fn setup_output_file(dir: &Path, id: &str) -> Option<std::fs::File> {
    fresh_file(&setup_output_path(dir, id))
}

fn fresh_file(p: &Path) -> Option<std::fs::File> {
    std::fs::create_dir_all(p.parent()?).ok()?;
    std::fs::File::create(p).ok()
}

/// A failed setup's Open Full Log: everything its setup step printed, in the PC's text viewer.
#[tauri::command(async)]
fn open_setup_log(app: AppHandle, st: State<'_, App>, id: String) -> Res<()> {
    let p = setup_output_path(&st.dir, &id);
    if !p.is_file() {
        return Err(Error::Msg("There's no setup log for it yet.".into()));
    }
    open_thing(&app, &p.to_string_lossy(), false)
}

#[derive(Serialize)]
struct Shot {
    id: String,
    game: String,
    path: String,
    time: u64,
}

/// Every installed game's screenshots, newest first.
#[tauri::command(async)]
fn all_screenshots(app: AppHandle, st: State<'_, App>) -> Vec<Shot> {
    let games: Vec<(String, String)> = st.lib.lock().unwrap().installed.values().map(|g| (g.id.clone(), g.name.clone())).collect();
    let mut out = vec![];
    for (id, name) in games {
        for p in shots_shown(&app, &name) {
            let time = std::fs::metadata(&p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
            out.push(Shot { id: id.clone(), game: name.clone(), path: p.to_string_lossy().into(), time });
        }
    }
    out.sort_by(|a, b| b.time.cmp(&a.time));
    out
}

/// A game's screenshots, with the window allowed to show them: that game's folder only, no
/// deeper, so a screenshots folder the player picked never opens up what's around it.
fn shots_shown(app: &AppHandle, name: &str) -> Vec<PathBuf> {
    let _ = app.asset_protocol_scope().allow_directory(ingame::shots_dir(name), false);
    ingame::list_shots(name)
}

/// Only a screenshot: a PNG right in a game's folder in the screenshots folder.
fn shot_ok(path: &str) -> Res<PathBuf> {
    let p = PathBuf::from(path);
    if !ingame::is_shot(&ingame::shots_root(), &p) || !p.is_file() {
        return Err(Error::Msg("That isn't one of your screenshots.".into()));
    }
    Ok(p)
}

#[tauri::command(async)]
fn delete_screenshot(path: String) -> Res<()> {
    std::fs::remove_file(shot_ok(&path)?)?;
    Ok(())
}

#[tauri::command]
async fn copy_screenshot(path: String) -> Res<()> {
    let p = shot_ok(&path)?;
    tokio::task::spawn_blocking(move || media::copy_image(&p)).await.map_err(|e| Error::Msg(e.to_string()))?.map_err(|e| Error::Msg(format!("Couldn't copy it: {e}")))
}

#[tauri::command(async)]
fn show_screenshot(app: AppHandle, path: String) -> Res<()> {
    let p = shot_ok(&path)?;
    #[cfg(target_os = "linux")]
    return open_thing(&app, &p.parent().unwrap_or(&p).to_string_lossy(), false);
    #[cfg(not(target_os = "linux"))]
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener().reveal_item_in_dir(p).map_err(|e| Error::Msg(e.to_string()))
    }
}

#[tauri::command(async)]
fn controllers() -> Vec<pads::Pad> {
    pads::connected()
}

/// The window must leave controllers to the launcher (see pads::window_stays_off and
/// pads::core_reads).
#[tauri::command(async)]
fn pads_window_off() -> bool {
    pads::window_stays_off() || pads::core_reads()
}

/// The right stick, for Big Picture's box tilt.
#[tauri::command(async)]
fn pad_right_stick() -> [f32; 2] {
    pads::right_stick()
}

/// Keep these pictures on disk, so pages show at once and work offline.
#[tauri::command(async)]
fn prefetch_images(st: State<'_, App>, urls: Vec<String>) {
    let (http, dir) = (st.http.clone(), st.dir.join("cache/img"));
    tauri::async_runtime::spawn(media::prefetch(http, dir, urls));
}

#[tauri::command(async)]
fn screenshots(app: AppHandle, st: State<'_, App>, id: String) -> Vec<String> {
    let name = st.lib.lock().unwrap().installed.get(&id).map(|g| g.name.clone()).unwrap_or_default();
    if name.is_empty() {
        return vec![];
    }
    shots_shown(&app, &name).iter().map(|p| p.to_string_lossy().to_string()).collect()
}

#[tauri::command(async)]
fn open_shots(app: AppHandle, st: State<'_, App>, id: Option<String>) -> Res<()> {
    let id = id.unwrap_or_default();
    let d = if id.is_empty() {
        ingame::shots_root()
    } else {
        let name = st.lib.lock().unwrap().installed.get(&id).map(|g| g.name.clone()).unwrap_or_default();
        ingame::shots_dir(&name)
    };
    std::fs::create_dir_all(&d)?;
    open_thing(&app, &d.to_string_lossy(), false)
}

/// From the quick menu: "resume", "screenshot", "close" (the game), "launcher" (show the window).
#[tauri::command(async)]
fn overlay_action(app: AppHandle, action: String) {
    // Only from the quick menu while it's up: a hidden menu acting on a stray press must never
    // close a game or jump to the screenshots.
    if !app.state::<App>().overlay_open.load(Ordering::Relaxed) && action != "resume" {
        return;
    }
    match action.as_str() {
        "screenshot" => ingame::take_screenshot(&app),
        "close" => {
            ingame::hide_overlay(&app);
            let st = app.state::<App>();
            let ids: Vec<String> = st.running.lock().unwrap().keys().cloned().collect();
            for id in ids {
                if let Some(tx) = st.running.lock().unwrap().remove(&id) {
                    let _ = tx.send(());
                }
            }
        }
        "launcher" => {
            ingame::hide_overlay(&app);
            show_main(&app);
            // Straight to the game's screenshots; the game keeps running.
            let id = app.state::<App>().running.lock().unwrap().keys().next().cloned();
            let _ = app.emit("goto", json!({"view": "shots", "id": id}));
        }
        _ => ingame::hide_overlay(&app),
    }
}

/// What the quick menu should show, for a page that has only just loaded: the event sent when it
/// opened can arrive before its script does.
#[tauri::command]
fn overlay_state(app: AppHandle) -> Option<Value> {
    if !app.state::<App>().overlay_open.load(Ordering::Relaxed) {
        return None;
    }
    ingame::overlay_payload(&app)
}

const NOT_A_PROGRAM: &str = "That isn't a program. Pick the one that starts the game (usually an .exe, or on Linux the file without an extension or an .AppImage).";
// A Mac player has no .exe or Linux file to look for: a game there is an app.
const NOT_A_PROGRAM_MAC: &str = "That isn't a program. Pick the one that starts the game (usually the game's app).";
const DISC_IMAGE: &str = "That's your game's disc image or ROM, not the program that starts it. Pick the recomp's own program (usually an .exe in its folder); your copy of the game goes in its setup.";
const DISC_IMAGE_MAC: &str = "That's your game's disc image or ROM, not the program that starts it. Pick the recomp's own program (usually its app); your copy of the game goes in its setup.";

/// The program to start, picked by the player when the launcher's guess was wrong.
/// A file picked as the game's program that can't be one: a disc image, an archive, a save, a
/// picture. Why, for the player.
pub(crate) fn not_a_program(p: &Path) -> Option<&'static str> {
    not_a_program_on(p, assets::os_now())
}

fn not_a_program_on(p: &Path, os: &str) -> Option<&'static str> {
    let not_a_program = if os == "macos" { NOT_A_PROGRAM_MAC } else { NOT_A_PROGRAM };
    let disc_image = if os == "macos" { DISC_IMAGE_MAC } else { DISC_IMAGE };
    let ext = p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        e if roms::SWITCH_DUMPS.contains(&e) => Some(disc_image),
        "iso" | "img" | "mdf" | "nrg" | "gdi" | "pbp" | "cue" | "chd" | "cso" | "gcm" | "rvz" | "wbfs" | "wia" | "gcz" | "nup" | "nca" | "wad" | "wux" | "wud" | "rpx" | "xex" | "xbe" | "elf" | "z64" | "n64" | "v64" | "sfc" | "smc" | "gba" | "nds" | "3ds" | "cia" | "pkg" =>
            Some(disc_image),
        "zip" | "7z" | "rar" | "gz" | "xz" | "tar" =>
            Some("That's a compressed file, not a program. Unpack it first, then pick the program inside."),
        "dmg" => Some("That's a disk image. Install the application from it, then choose the application."),
        "txt" | "md" | "pdf" | "json" | "toml" | "ini" | "cfg" | "log" | "png" | "jpg" | "jpeg" | "dll" | "so" | "sav" | "dat" => Some(not_a_program),
        // Any other name (a console's eboot.bin, say): what's in it tells on a Mac, which starts
        // data through the shell. Windows and Linux refuse it themselves, and Play says so then.
        _ => (cfg!(target_os = "macos") && macos::is_data(p)).then_some(not_a_program),
    }
}

#[tauri::command(async)]
fn set_exe(st: State<'_, App>, id: String, path: String) -> Res<Installed> {
    set_program(&st, &id, &path)
}

/// Set Game Executable: the program Play starts from now on, the player's pick. One outside the
/// game's folder is kept as it is (absolute): what an installer the player ran themselves put
/// somewhere else.
fn set_program(st: &App, id: &str, path: &str) -> Res<Installed> {
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let p = install::program_choice(Path::new(path), assets::os_now()).ok_or_else(|| Error::Msg(if assets::os_now() == "macos" && macos::is_bundle(Path::new(path)) {
        "That app has no runnable program for this Mac. Choose an Apple Silicon or universal Mac app.".into()
    } else {
        "That file doesn't exist.".into()
    }))?;
    if let Some(why) = not_a_program(&p) {
        return Err(Error::Msg(why.into()));
    }
    if !p.starts_with(&g.path) && install::system_program(&p) {
        return Err(Error::Msg("That's a program from Windows or another app, not this game's. Choose the game's own program.".into()));
    }
    g.exe = Some(p.strip_prefix(&g.path).map(Path::to_path_buf).unwrap_or(p));
    // The player's pick: the launcher never picks again over it.
    g.exe_rules = u8::MAX;
    let out = g.clone();
    drop(l);
    st.save();
    Ok(out)
}

/// Set Game Executable undone (Use Default): the player's pick goes, and the launcher
/// picks the program again by its own rules, so Play starts the game its setup file's way.
#[tauri::command]
fn forget_program(st: State<'_, App>, id: String) -> Res<Installed> {
    let g = {
        let mut l = st.lib.lock().unwrap();
        let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        if g.exe_rules == u8::MAX {
            g.exe = None;
            g.exe_rules = 0;
        }
        g.clone()
    };
    st.save();
    // The same pick Play makes when the launcher's rules change, made now so the game's page
    // shows the program again straight away.
    repick::look_again(&st, &id, &g);
    trail::note(format!("{id}: the program the player picked is let go; the launcher starts it its own way again"));
    st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))
}

#[tauri::command(async)]
fn open_folder(app: AppHandle, st: State<'_, App>, id: Option<String>, path: Option<String>) -> Res<()> {
    #[cfg(not(target_os = "linux"))]
    use tauri_plugin_opener::OpenerExt;
    let p = {
        let l = st.lib.lock().unwrap();
        match (id, path) {
            (Some(id), _) => l.installed.get(&id).map(|g| g.path.clone()).ok_or_else(|| Error::Msg("It isn't installed.".into()))?,
            // Only folders the launcher knows about: libraries, their kept downloads and ROM folders.
            (None, Some(p)) => {
                let p = PathBuf::from(p);
                let named_downloads = p.file_name() == Some(std::ffi::OsStr::new(".downloads"));
                let in_library = p.parent().is_some_and(|lib| l.settings.all_libraries().iter().any(|x| x == lib));
                let kept_downloads = named_downloads && in_library;
                let known = l.settings.all_libraries().contains(&p)
                    || kept_downloads
                    || l.settings.rom_dirs.contains(&p)
                    || l.roms.iter().any(|r| r.path == p || r.path.parent() == Some(p.as_path()))
                    || p == st.dir
                    || PORTABLE_MADE.lock().unwrap().as_ref() == Some(&p);
                if !known {
                    return Err(Error::Msg("That folder isn't one of the launcher's.".into()));
                }
                if p.is_file() {
                    #[cfg(target_os = "linux")]
                    return open_thing(&app, &p.parent().unwrap_or(&p).to_string_lossy(), false);
                    #[cfg(not(target_os = "linux"))]
                    return app.opener().reveal_item_in_dir(&p).map_err(|e| Error::Msg(e.to_string()));
                }
                p
            }
            (None, None) => l.settings.library_dir.clone(),
        }
    };
    std::fs::create_dir_all(&p)?;
    open_thing(&app, &p.to_string_lossy(), false)
}

// ---------- the catalog ----------

/// Whether the server is resting after trouble (the window shows "Offline" while it is).
#[tauri::command(async)]
fn net_state() -> Value {
    json!({ "offline": net::offline(), "busy": net::busy() })
}

/// The site answered again after being Offline: the list asked for again (Discover and game
/// links see what's new) and saves waiting to go up are sent.
fn back_online(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        catalog_in_background(&app).await;
        cloud::upload_pending(&app).await;
    });
}

/// While the catalog is at an install's own release, its copies of that release's file (and of our
/// profile pinned to it) are kept with the install, for when a newer release is out.
fn keep_release_copies(st: &App, cat: &Value) {
    let mut changed = false;
    {
        let mut l = st.lib.lock().unwrap();
        for g in l.installed.values_mut() {
            let Some(entry) = catalog::app(cat, &g.id) else { continue };
            if let Some(kept) = profile::copies_to_keep(g, entry) {
                g.release_file = kept.release_file;
                g.release_file_for = kept.release_file_for;
                g.ours_file = kept.ours_file;
                changed = true;
            }
        }
    }
    if changed {
        st.save();
    }
}

/// The list for the window. Without `force`, the copy on disk comes back at once (the window never
/// waits on the network for it) and, when it's more than six hours old, a new one is asked for in
/// the background and sent as "catalog-fresh". `force`: the player pressed Refresh.
#[tauri::command]
async fn get_catalog(app: AppHandle, st: State<'_, App>, force: bool) -> Res<catalog::Fetched> {
    if !force {
        if let Some((mut f, stale)) = catalog::catalog_now(&st.dir) {
            merged_mine(&app, &st, &mut f.data);
            keep_release_copies(&st, &f.data);
            if stale {
                let app = app.clone();
                tauri::async_runtime::spawn(async move { catalog_in_background(&app).await });
            }
            return Ok(f);
        }
    }
    // Refresh, or a game link the list on disk doesn't have yet: asked straight away, resting or
    // not (one question, and the player's own doing).
    let mut f = if force { net::now(catalog::catalog(&st.http, &st.dir, true)).await? } else { catalog::catalog(&st.http, &st.dir, false).await? };
    merged_mine(&app, &st, &mut f.data);
    keep_release_copies(&st, &f.data);
    if !f.offline {
        note_new_apps(&app, &st, &f.data);
    }
    Ok(f)
}

/// PC Discovery on a phone: the PC list (catalog::pc_list), which the phone layout shows beside its
/// own games when the player switched it on.
#[tauri::command]
async fn pc_list(st: State<'_, App>, force: bool) -> Res<Value> {
    Ok(catalog::pc_list(&st.http, &st.dir, force).await?.data)
}

/// merge_mine, with the list sent to the window without the entries moved over, and the window
/// told ("mine-merged") so it reads the Library again and says so.
fn merged_mine(app: &AppHandle, st: &App, data: &mut Value) {
    let merged = merge_mine(st, data);
    if merged.is_empty() {
        return;
    }
    if let Some(a) = data.get_mut("apps").and_then(Value::as_array_mut) {
        a.retain(|x| !merged.iter().any(|(old, _, _)| str_of(x, "id") == old));
    }
    let _ = app.emit("mine-merged", merged.iter().map(|(from, to, name)| json!({ "from": from, "to": to, "name": name })).collect::<Vec<_>>());
}

/// The releases the store let out for a project's games (`repo`): each game's checked release for
/// this system, and its Windows one for a game played through Proton.
fn store_tags(cat: &Value, repo: &str) -> Vec<String> {
    let games = cat.get("apps").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let mut out = Vec::new();
    for e in games.iter().filter(|e| str_of(e, "repo") == repo) {
        out.extend(catalog_tag_for(e, assets::os_now()));
        out.extend(catalog_tag(e));
    }
    out
}

/// Whether a release list on disk is older than a release the store has let out (`approved`): the
/// list doesn't have it yet, so it's asked for again instead of hiding the release until the list
/// expires. Not when the list is under ten minutes old, so a tag the project took down isn't asked
/// for on every look.
fn behind_store(rels: &[Release], approved: &[String], age: u64) -> bool {
    age >= 600 && approved.iter().any(|t| !rels.iter().any(|r| same_tag(&r.tag_name, t)))
}

/// Whether a project's release list on disk (`data`, `age` seconds old) lacks a release the store
/// lists for it, by the games list on disk only, so it never waits on the store. A list under ten
/// minutes old isn't looked at (behind_store), and a list without a copy of the games list beside
/// it can't be.
fn lacks_store_release(dir: &Path, repo: &str, data: &Value, age: u64) -> bool {
    if age < 600 {
        return false;
    }
    let Some(mut cat) = catalog::list_on_disk(dir) else { return false };
    // The list as the site sends it: its groups opened, and its repos written as the page asks for them.
    catalog::take_newer(&mut cat, env!("CARGO_PKG_VERSION"));
    catalog::mark_hosts(&mut cat);
    let rels: Vec<Release> = serde_json::from_value(data.clone()).unwrap_or_default();
    behind_store(&rels, &store_tags(&cat, repo), age)
}

/// A recomp's releases for its page. Without `force`, the copy on disk comes back at once. In the
/// background, a copy more than six hours old is asked for again, and one that lacks a release the
/// store lists (`lacks_store_release`) is asked of the site itself, since a copy that young would
/// come back from disk. A newer copy is announced as "releases-fresh". With nothing on disk, it's
/// asked for now.
#[tauri::command]
async fn get_releases(app: AppHandle, st: State<'_, App>, repo: String, force: bool) -> Res<catalog::Fetched> {
    if !force {
        if let Some(f) = catalog::releases_on_disk(&st.dir, &repo) {
            // A Forgejo project's list comes from its own server, which rests on its own.
            let from = if catalog::is_forgejo(&repo) { catalog::releases_url(&repo) } else { format!("{}/api/gh.php", catalog::base()) };
            if f.age >= 600 && !net::resting(&from, false) {
                let (app, repo, data, age) = (app.clone(), repo.clone(), f.data.clone(), f.age);
                tauri::async_runtime::spawn(async move { releases_in_background(&app, repo, data, age).await });
            }
            return Ok(f);
        }
    }
    catalog::releases(&st.http, &st.dir, &repo, force).await
}

/// get_releases' look in the background at a release list on disk (`data`, `age` seconds old).
async fn releases_in_background(app: &AppHandle, repo: String, data: Value, age: u64) {
    let st = app.state::<App>();
    let expired = age >= catalog::RELEASES_FRESH;
    let behind = if expired {
        false
    } else {
        // Reading and parsing the games list is file work: off the async workers.
        let (dir, name) = (st.dir.clone(), repo.clone());
        tauri::async_runtime::spawn_blocking(move || lacks_store_release(&dir, &name, &data, age)).await.unwrap_or(false)
    };
    if !expired && !behind {
        return;
    }
    let got = if expired { catalog::releases(&st.http, &st.dir, &repo, false).await } else { catalog::releases_refresh(&st.http, &st.dir, &repo).await };
    if matches!(got, Ok(f) if !f.offline) {
        let _ = app.emit("releases-fresh", json!({ "repo": repo }));
    }
}

/// Installed games with a newer release than the one installed: id -> the new tag.
/// Release info comes from disk while it's younger than six hours, so this only asks the site
/// for games whose info is older (one at a time). `force`: the player pressed Check for Updates.
#[tauri::command]
async fn check_updates(app: AppHandle, st: State<'_, App>, force: Option<bool>) -> Res<HashMap<String, String>> {
    check_updates_for(&st, Some(&app), force.unwrap_or(false)).await
}

/// `app`: the window to tell when a game's release list was asked for again ("releases-fresh"), so
/// an open game page or Updates tab shows the newer list. None in tests.
async fn check_updates_for(st: &App, app: Option<&AppHandle>, force: bool) -> Res<HashMap<String, String>> {
    let games: Vec<Installed> = st.lib.lock().unwrap().installed.values().cloned().collect();
    let associations: HashMap<String, (String, PathBuf)> = games.iter().map(|g| (g.id.clone(), (g.repo.clone(), g.path.clone()))).collect();
    // Manual checks refresh the approved release too; a cached tag can otherwise hide a newly
    // approved update even when its release info was just fetched.
    let cat = catalog::catalog(&st.http, &st.dir, force).await.map(|f| f.data).unwrap_or(Value::Null);
    let same = |a: &str, b: &str| {
        let n = |s: &str| s.trim().trim_start_matches(['v', 'V']).to_ascii_lowercase();
        !a.trim().is_empty() && n(a) == n(b)
    };
    let mut out = HashMap::new();
    let (mut asked, mut failed) = (0, 0);
    for g in games.into_iter().filter(|g| !g.repo.is_empty() && !g.local) {
        asked += 1;
        let entry = catalog::app(&cat, &g.id);
        // The project the catalog names, as installing and the Updates tab read it: a project
        // that moved (Hookshot, to its own Forgejo server) puts new releases there, not in the old.
        let repo = listed_repo(&g, entry);
        let listed = entry.map(|a| str_of(a, "version").to_string()).unwrap_or_default();
        let on_disk = if !force && same(&listed, &g.tag) { catalog::releases_on_disk(&st.dir, &repo) } else { None };
        let got = match on_disk {
            Some(f) => Ok(f),
            None => catalog::releases(&st.http, &st.dir, &repo, force).await,
        };
        let Ok(f) = got else {
            failed += 1;
            continue;
        };
        let age = f.age;
        let Ok(mut rels) = serde_json::from_value::<Vec<Release>>(f.data) else { continue };
        // The store let out a release the list on disk doesn't have yet (behind_store): the release
        // checked for the build this game plays (a Linux or Mac build can have its own), as the
        // badge reads it below.
        let approved = checked_tag(&g, entry);
        let behind = behind_store(&rels, approved.as_slice(), age);
        if behind && !force {
            if let Some(newer) = catalog::releases_refresh(&st.http, &st.dir, &repo).await.ok().and_then(|f| serde_json::from_value(f.data).ok()) {
                rels = newer;
                if let Some(app) = app {
                    let _ = app.emit("releases-fresh", json!({ "repo": repo }));
                }
            }
        }
        // Added from the player's own folder without a version: the release out when its program
        // was made is the one they have, so an update isn't offered for the version they're on.
        // One with a tag spelled differently from its release (1.0.0 for v1.0.0, from another
        // launcher): saved as the release spells it, so every place that compares tags after
        // this, in the launcher and its window, sees the release it's on.
        let mut g = g;
        let found = if g.tag.is_empty() { version_from_files(&g, &rels) } else { exact_tag(&rels, &g.tag) };
        if let Some(tag) = found {
            keep_tag(st, &mut g, tag);
        }
        if let Some(tag) = offered_update(&g, entry, &rels) {
            out.insert(g.id.clone(), tag);
        }
    }
    // A project may have been corrected while its network requests were in flight. The game's own
    // repo is left as it is when its project moved: it says where the files on disk came from, and
    // the next install writes the catalog's.
    {
        let l = st.lib.lock().unwrap();
        out.retain(|id, _| l.installed.get(id).is_some_and(|g| !g.local && associations.get(id) == Some(&(g.repo.clone(), g.path.clone()))));
    }
    // Not one answer: GitHub can't be reached from here (offline, or blocked on this network).
    if asked > 0 && failed == asked {
        return Err(Error::Msg("Can't reach GitHub right now, so updates can't be checked. Check your connection (some networks block GitHub), then try again.".into()));
    }
    Ok(out)
}

/// The program a game goes on starting when a build for `os` goes over it. None when that's another
/// system than the build it has (Change Build): the old build's program goes with its files, or Play
/// would start the old build. A program of the player's own, outside the game's folder, stays.
fn program_to_keep(g: &Installed, os: &str) -> Option<PathBuf> {
    let exe = g.exe.clone()?;
    (build_os(g) == os || exe.is_absolute()).then_some(exe)
}

/// The system whose build an installed game plays: Windows for a game played through Proton.
fn build_os(g: &Installed) -> &'static str {
    if g.proton { "windows" } else { assets::os_now() }
}

/// The release the store checked for the build a game plays (`build_os`): the one the badge offers
/// and the Updates tab marks as checked.
fn checked_tag(g: &Installed, entry: Option<&Value>) -> Option<String> {
    entry.and_then(|e| catalog_tag_for(e, build_os(g)))
}

/// The one rule for whether a game has an update, used by the Library's badge, Settings > Check and
/// the Updates tab alike: the release the store has checked (the list's "tag") when it's newer than
/// the installed one and has a build for this system (Windows for a game played through Proton).
/// Without a checked release, the newest one GitHub has. Releases still being checked wait.
fn offered_update(g: &Installed, entry: Option<&Value>, rels: &[Release]) -> Option<String> {
    if g.pinned {
        return None;
    }
    let os_g = build_os(g);
    let pattern = entry.and_then(|e| e.get("assets")).and_then(|a| a.get(os_g)).and_then(Value::as_str);
    let builds = |r: &Release| assets::pick(&r.assets, os_g, assets::arch_now(), pattern).is_some();
    if let Some(t) = checked_tag(g, entry) {
        let at = |tag: &str| rels.iter().position(|r| same_tag(&r.tag_name, tag));
        if let Some(i) = at(&t) {
            let r = &rels[i];
            let newer = at(&g.tag).map(|j| i < j).unwrap_or_else(|| newer_than_gone(r, g));
            return (!same_tag(&r.tag_name, &g.tag) && newer && builds(r)).then(|| r.tag_name.clone());
        }
    }
    let r = catalog::update_for(rels, &g.tag, builds)?;
    let known = rels.iter().any(|x| same_tag(&x.tag_name, &g.tag));
    (!same_tag(&r.tag_name, &g.tag) && (known || newer_than_gone(r, g))).then(|| r.tag_name.clone())
}

/// Whether `r` is newer than the installed release when that one isn't in the list anymore (a
/// nightly its project deleted): by version when both tags are versions, else by date, published
/// after the game was installed. "nightly-680" against "v3.0.0" can't be told by its name, and
/// taking it for older sent Longshot players back to v3.0.0 (#393).
fn newer_than_gone(r: &Release, g: &Installed) -> bool {
    let version = |s: &str| s.trim().trim_start_matches(['v', 'V']).starts_with(|c: char| c.is_ascii_digit());
    if version(&r.tag_name) && version(&g.tag) {
        return !older_version(&r.tag_name, &g.tag);
    }
    let Some(out) = r.published_at.as_deref().and_then(released_secs) else { return false };
    out > g.updated_at as i64
}

/// A release's date ("2026-11-19T02:18:27Z", or with an offset like "+02:00", which a Forgejo
/// server may send) in seconds since 1970.
fn released_secs(s: &str) -> Option<i64> {
    let num = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let days = days_from_civil(num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, m, sec) = (num(11, 13).unwrap_or(0), num(14, 16).unwrap_or(0), num(17, 19).unwrap_or(0));
    // After the seconds (and any fraction of one): the offset from UTC, ahead of it with "+".
    let zone = s.get(19..).unwrap_or("").trim_start_matches(|c: char| c == '.' || c.is_ascii_digit());
    let sign = if zone.starts_with('+') { 1 } else if zone.starts_with('-') { -1 } else { 0 };
    let hours = zone.get(1..3).and_then(|x| x.parse::<i64>().ok()).unwrap_or(0);
    let minutes = zone.get(4..6).and_then(|x| x.parse::<i64>().ok()).unwrap_or(0);
    let offset = sign * (hours * 3600 + minutes * 60);
    Some(days * 86400 + h * 3600 + m * 60 + sec - offset)
}

/// The project whose releases a game's Updates tab lists and its update badge and news read, which
/// is also where installing takes them from: the one the catalog names, or the game's own when the
/// catalog doesn't list it. The two differ once a project moves (Hookshot, from GitHub to its own
/// Forgejo server): the installed game still names the old one, which never gets the new releases.
fn listed_repo(g: &Installed, entry: Option<&Value>) -> String {
    let listed = entry.map(|e| str_of(e, "repo")).unwrap_or_default();
    if listed.is_empty() {
        return g.repo.clone();
    }
    listed.to_string()
}

/// What the Updates tab shows for each release, by the same rule as the badge: the update on offer,
/// the release the store has checked, and which releases have a build for this system.
#[tauri::command]
async fn update_info(st: State<'_, App>, id: String) -> Res<Value> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let cat = catalog::catalog(&st.http, &st.dir, false).await.map(|f| f.data).unwrap_or(Value::Null);
    let entry = catalog::app(&cat, &id);
    let repo = listed_repo(&g, entry);
    let f = match catalog::releases_on_disk(&st.dir, &repo) {
        Some(f) => f,
        None => catalog::releases(&st.http, &st.dir, &repo, false).await?,
    };
    let rels: Vec<Release> = serde_json::from_value(f.data).unwrap_or_default();
    let os_g = build_os(&g);
    let pattern = entry.and_then(|e| e.get("assets")).and_then(|a| a.get(os_g)).and_then(Value::as_str);
    let builds: Vec<&str> = rels.iter().filter(|r| assets::pick(&r.assets, os_g, assets::arch_now(), pattern).is_some()).map(|r| r.tag_name.as_str()).collect();
    Ok(json!({ "offered": offered_update(&g, entry, &rels), "checked": checked_tag(&g, entry), "builds": builds }))
}

/// Saves the release a game is on as `tag`, unless it was moved or changed since `g` was read.
fn keep_tag(st: &App, g: &mut Installed, tag: String) {
    let old = g.tag.clone();
    if let Some(x) = st.lib.lock().unwrap().installed.get_mut(&g.id).filter(|x| !x.local && x.repo == g.repo && x.path == g.path) {
        retag(x, &old, &tag);
    }
    st.save();
    retag(g, &old, &tag);
}

/// A game's tag spelled as `new`, with every other field that names the same release (the release
/// its setup finished on, each game's own, the one before): left as `old`,
/// an Easy Setup game would read as a new release and build again for nothing.
fn retag(g: &mut Installed, old: &str, new: &str) {
    let fix = |t: &mut String| {
        if same_tag(t, old) {
            *t = new.to_string();
        }
    };
    g.tag = new.to_string();
    fix(&mut g.set_up);
    fix(&mut g.prev_tag);
    g.games.values_mut().for_each(|p| fix(&mut p.set_up));
}

/// Which release a game added from the player's folder is: the newest one published by the day its
/// program was last written (a day's grace for time zones).
fn version_from_files(g: &Installed, rels: &[Release]) -> Option<String> {
    let exe = g.path.join(g.exe.as_ref()?);
    let made = std::fs::metadata(&exe).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64 / 86400;
    let day = |s: &str| -> Option<i64> {
        let d = s.get(..10)?;
        Some(days_from_civil(d.get(..4)?.parse().ok()?, d.get(5..7)?.parse().ok()?, d.get(8..10)?.parse().ok()?))
    };
    rels.iter()
        .filter(|r| !r.draft)
        .filter_map(|r| Some((day(r.published_at.as_deref()?)?, r)))
        .filter(|(d, _)| *d <= made + 1)
        .max_by_key(|(d, _)| *d)
        .map(|(_, r)| r.tag_name.clone())
}

/// How often a running launcher looks for a newer RecompLauncher.
pub(crate) const LAUNCHER_CHECK_EVERY: u64 = 6 * 3600;

/// How often a running launcher asks for the list again (game updates let out since it opened).
pub(crate) const CATALOG_CHECK_EVERY: u64 = 30 * 60;

/// launcher/version.json, kept on disk. A copy younger than `max_age` seconds is used as it is;
/// otherwise the site is asked, and the copy on disk is used when it can't be reached.
pub(crate) async fn version_json(st: &App, max_age: u64, player: bool) -> Option<Value> {
    let file = st.dir.join("cache/version.json");
    let disk = || std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(Value::is_object);
    let age = std::fs::metadata(&file).ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).map(|d| d.as_secs());
    if age.map(|a| a < max_age).unwrap_or(false) {
        if let Some(v) = disk() {
            return Some(v);
        }
    }
    let url = format!("{}/launcher/version.json", catalog::base());
    match net::send(st.http.get(&url).timeout(net::QUICK), &url, player).await {
        Ok(r) if r.status().is_success() => match r.json::<Value>().await {
            Ok(v) if v.is_object() => {
                let _ = std::fs::create_dir_all(st.dir.join("cache"));
                let _ = std::fs::write(&file, serde_json::to_vec(&v).unwrap_or_default());
                Some(v)
            }
            Ok(_) => {
                net::bad_answer(&url, net::NOT_ASKED);
                disk()
            }
            Err(e) => {
                net::bad_answer(&url, &net::why_failed(&e));
                disk()
            }
        },
        _ => disk(),
    }
}

/// What's in launcher/version.json: for "What's new" after an update.
#[tauri::command]
async fn launcher_notes(st: State<'_, App>) -> Res<Value> {
    Ok(version_json(&st, LAUNCHER_CHECK_EVERY, false).await.unwrap_or(Value::Null))
}

/// A newer RecompLauncher, if there is one. Read from the copy on disk when it's younger than
/// `max_age` seconds.
pub(crate) async fn newer_launcher(st: &App, max_age: u64, player: bool) -> Option<Value> {
    // A Flatpak is updated by Flatpak (from wherever it was installed), and a Nix install by Nix,
    // never by the launcher itself.
    if flatpak::sandboxed() || nix_managed() {
        return None;
    }
    let v = version_json(st, max_age, player).await?;
    // Each non-Windows platform needs its own published build; never offer another OS's update.
    let v = launcher_platform_entry(&v, assets::os_now(), assets::arch_now()).unwrap_or(Value::Null);
    let newest = str_of(&v, "version").to_string();
    let mut v = v;
    // Older than the list's "min": the update isn't optional any more.
    let min = str_of(&v, "min").to_string();
    if !min.is_empty() && version_key(env!("CARGO_PKG_VERSION")) < version_key(&min) && v.is_object() {
        v["required"] = Value::Bool(true);
    }
    // An update file that turned out wrong isn't offered again; a fixed one (another checksum) is.
    if update_is_bad(&st.dir, &newest, str_of(&v, "url"), str_of(&v, "sha256")) {
        return None;
    }
    (!newest.is_empty() && version_key(&newest) > version_key(env!("CARGO_PKG_VERSION"))).then_some(v)
}

/// Programs a game leaves behind that aren't the game: crash reporters and the like.
fn leftover_helper(name: &str) -> bool {
    let n = name.to_lowercase();
    ["crash", "report", "helper", "subprocess", "webhelper", "updater", "update", "unins", "setup"].iter().any(|w| n.contains(w))
}

/// A program from this folder (or deeper) is running, other than RecompLauncher itself. Only for a
/// game's own folder: a drive or a folder near the top is too broad to tell anything.
pub(crate) fn still_running_in(dir: &Path) -> bool {
    program_running_in(dir).is_some()
}

/// The file name of a program running from this folder (or deeper), as `still_running_in` finds
/// it: so a message can say what to close, when it isn't the game itself (a mod tool, say).
pub(crate) fn program_running_in(dir: &Path) -> Option<String> {
    programs_from(dir).next().map(|(_, name)| name)
}

/// Every program running from this folder (or deeper), as `still_running_in` finds them: their
/// process id and file name. What Close Game ends after a hand-off.
pub(crate) fn programs_running_in(dir: &Path) -> Vec<(u32, String)> {
    programs_from(dir).collect()
}

/// The programs running from this folder (or deeper), other than RecompLauncher itself and the
/// helpers a game leaves behind (`leftover_helper`), looked at one by one as they're asked for.
fn programs_from(dir: &Path) -> Box<dyn Iterator<Item = (u32, String)> + '_> {
    if dir.components().count() < 3 {
        return Box::new(std::iter::empty());
    }
    let me = std::process::id();
    #[cfg(windows)]
    {
        let inside = move |pid: u32| win::process_file(pid).is_some_and(|f| runs_from(&f, dir));
        return Box::new(win::processes().into_iter().filter(move |(pid, name)| *pid != me && *pid != 0 && !leftover_helper(name) && inside(*pid)));
    }
    #[cfg(target_os = "linux")]
    {
        let Ok(rd) = std::fs::read_dir("/proc") else { return Box::new(std::iter::empty()) };
        let pids = rd.flatten().filter_map(|e| e.file_name().to_str().and_then(|n| n.parse::<u32>().ok())).filter(move |&p| p != me);
        let exes = pids.filter_map(|p| std::fs::read_link(format!("/proc/{p}/exe")).ok().map(|exe| (p, exe)));
        let named = exes.filter(move |(_, exe)| runs_from(exe, dir)).map(|(p, exe)| (p, exe.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()));
        return Box::new(named.filter(|(_, name)| !leftover_helper(name)));
    }
    #[allow(unreachable_code)]
    {
        let _ = me;
        Box::new(std::iter::empty())
    }
}

/// Whether a program's file is in this folder or deeper. Windows doesn't tell names apart by case.
pub(crate) fn runs_from(file: &Path, dir: &Path) -> bool {
    if !cfg!(windows) {
        return file.starts_with(dir);
    }
    let d = dir.to_string_lossy().trim_end_matches('\\').to_lowercase() + "\\";
    file.to_string_lossy().to_lowercase().starts_with(&d)
}

/// An update file that turned out wrong: another version inside it, or two installs from it that
/// didn't go in. { version, url, sha256, fails }. Two strikes and that exact file isn't offered
/// again; it's offered again when version.json changes it (a new version, url or sha256).
fn update_bad_file(dir: &Path) -> PathBuf {
    dir.join("update-bad.json")
}

fn update_same(v: &Value, version: &str, url: &str, sha: &str) -> bool {
    str_of(v, "version").trim_start_matches('v') == version.trim_start_matches('v') && str_of(v, "url") == url && str_of(v, "sha256").eq_ignore_ascii_case(sha)
}

fn update_is_bad(dir: &Path, version: &str, url: &str, sha: &str) -> bool {
    let Some(v) = std::fs::read(update_bad_file(dir)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { return false };
    update_same(&v, version, url, sha) && v.get("fails").and_then(Value::as_u64).unwrap_or(0) >= 2
}

/// One more strike against this update file (`fails` more); returns how many it has now.
fn update_strike(dir: &Path, version: &str, url: &str, sha: &str, fails: u64) -> u64 {
    let f = update_bad_file(dir);
    let old = std::fs::read(&f).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or(Value::Null);
    let n = if update_same(&old, version, url, sha) { old.get("fails").and_then(Value::as_u64).unwrap_or(0) } else { 0 } + fails;
    let _ = std::fs::write(&f, json!({"version": version.trim_start_matches('v'), "url": url, "sha256": sha.to_lowercase(), "fails": n}).to_string());
    n
}

/// A Windows installer names its own version in its version resource (UTF-16). An installer for
/// RecompLauncher `version` that doesn't is another build, published by mistake.
fn installer_is_version(bytes: &[u8], version: &str) -> bool {
    let version = version.trim_start_matches('v');
    if version.is_empty() {
        return false;
    }
    // NSIS surrounds each version value with UTF-16 nulls (the key's terminator/padding, then
    // the value's terminator). Match the whole value so beta.410 cannot pass for beta.41.
    let want: Vec<u8> = format!("\0{version}\0").encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    bytes.windows(want.len()).any(|w| w == want.as_slice())
}

/// The window asks as it opens (an answer from the last hour is reused, so opening it again and
/// again doesn't ask again), and with `force` when the player presses Check for Updates.
#[tauri::command]
async fn launcher_update(st: State<'_, App>, force: Option<bool>) -> Res<Option<Value>> {
    let force = force.unwrap_or(false);
    Ok(newer_launcher(&st, if force { 0 } else { 3600 }, force).await)
}

/// version.json's Linux build as an entry of its own: its version (or the shared one), url and sha256.
fn linux_entry(v: &Value) -> Option<Value> {
    let l = v.get("linux")?;
    let url = str_of(l, "url");
    if url.is_empty() {
        return None;
    }
    let mut out = v.clone();
    // A Linux download must never inherit the Windows checksum or required minimum.
    for k in ["linux", "macos", "url", "sha256", "min", "size"] {
        out.as_object_mut()?.remove(k);
    }
    for k in ["version", "url", "sha256", "notes", "min", "size"] {
        if let Some(x) = l.get(k) {
            out[k] = x.clone();
        }
    }
    Some(out)
}

/// The release on offer is an older version than the one the player has (a version from somewhere
/// else, like a game's own site, that isn't among its GitHub releases). Only when both read as
/// version numbers.
fn older_version(offer: &str, have: &str) -> bool {
    let num = |s: &str| s.trim().trim_start_matches(['v', 'V']).starts_with(|c: char| c.is_ascii_digit());
    num(offer) && num(have) && version_key(offer) < version_key(have)
}

fn launcher_platform_entry(v: &Value, os: &str, arch: &str) -> Option<Value> {
    match os {
        "windows" => Some(v.clone()),
        "linux" => linux_entry(v),
        "macos" => {
            let mac = v.get("macos")?;
            if str_of(mac, "url").is_empty() || ![arch, "universal"].contains(&str_of(mac, "arch")) {
                return None;
            }
            let mut out = v.clone();
            for key in ["linux", "macos", "url", "sha256", "min"] {
                out.as_object_mut()?.remove(key);
            }
            for key in ["version", "url", "sha256", "notes", "min"] {
                if let Some(value) = mac.get(key) {
                    out[key] = value.clone();
                }
            }
            Some(out)
        }
        // Android's APK, when one is published: the player downloads it and Android installs it over
        // this one (the launcher can't replace its own app).
        "android" => {
            let apk = v.get("android")?;
            if str_of(apk, "url").is_empty() {
                return None;
            }
            let mut out = v.clone();
            for key in ["linux", "macos", "android", "url", "sha256", "min", "size"] {
                out.as_object_mut()?.remove(key);
            }
            for key in ["version", "url", "sha256", "notes", "min", "size"] {
                if let Some(value) = apk.get(key) {
                    out[key] = value.clone();
                }
            }
            Some(out)
        }
        _ => None,
    }
}

/// How far along a pre-release's label is: an rc.1 is past a beta.5 whatever their numbers.
/// A label we don't know sits with beta, so it's never taken for older than an alpha or newer
/// than an rc.
fn prerelease_stage(label: &str) -> u64 {
    let label = label.to_ascii_lowercase();
    let starts = |prefixes: &[&str]| prefixes.iter().any(|p| label.starts_with(p));
    if starts(&["dev", "nightly", "snapshot"]) {
        return 0;
    }
    if starts(&["alpha"]) {
        return 1;
    }
    // Before "pre": "preview" starts with it.
    if starts(&["beta", "preview"]) {
        return 2;
    }
    if starts(&["rc", "pre"]) {
        return 3;
    }
    2
}

/// 0.5.0-beta.1 < 0.5.0-beta.2 < 0.5.0-rc.1 < 0.5.0 < 0.5.1: a pre-release comes before its release.
fn version_key(s: &str) -> (u64, u64, u64, u64, u64, u64, u64, u64) {
    let s = s.trim().trim_start_matches(['v', 'V']);
    let (core, pre) = s.split_once('-').unwrap_or((s, ""));
    // Each part's leading digits ("10a" is 10).
    let mut n = core.split('.').map(|p| p.trim().chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u64>().unwrap_or(0));
    let (a, b, c, d) = (n.next().unwrap_or(0), n.next().unwrap_or(0), n.next().unwrap_or(0), n.next().unwrap_or(0));
    if pre.is_empty() {
        return (a, b, c, d, 1, 0, 0, 0);
    }
    // beta.3.1: 3, then 1.
    let mut nums = pre.split(|ch: char| !ch.is_ascii_digit()).filter(|p| !p.is_empty()).map(|p| p.parse::<u64>().unwrap_or(0));
    (a, b, c, d, 0, prerelease_stage(pre), nums.next().unwrap_or(0), nums.next().unwrap_or(0))
}

/// A game's releases that have a version for this PC, newest first: for going back to an older
/// one (or forward again).
#[derive(Serialize)]
struct Version {
    tag: String,
    name: String,
    date: String,
    pre: bool,
    newest: bool,
}

#[tauri::command]
async fn versions(st: State<'_, App>, id: String) -> Res<Vec<Version>> {
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let entry = catalog::app(&cat, &id).cloned().unwrap_or(Value::Null);
    let repo = str_of(&entry, "repo").to_string();
    let repo = if repo.is_empty() { st.lib.lock().unwrap().installed.get(&id).map(|g| g.repo.clone()).unwrap_or_default() } else { repo };
    let rels: Vec<Release> = serde_json::from_value(catalog::releases(&st.http, &st.dir, &repo, false).await?.data)?;
    let newest = catalog::latest(&rels).map(|r| r.tag_name.clone()).unwrap_or_default();
    let (os, arch) = (os_for(&st, &entry, &id), assets::arch_now());
    let pattern = entry.get("assets").and_then(|a| a.get(os)).and_then(Value::as_str);
    Ok(rels
        .iter()
        .filter(|r| !r.draft && assets::pick(&r.assets, os, arch, pattern).is_some())
        .take(15)
        .map(|r| Version {
            tag: r.tag_name.clone(),
            name: r.name.clone().unwrap_or_default(),
            date: r.published_at.clone().unwrap_or_default(),
            pre: r.prerelease,
            newest: r.tag_name == newest,
        })
        .collect())
}

/// Recomps the catalog lists without a version for this system: does their latest release have
/// one after all? id -> true for the ones that do. Answered from the release info on disk (any
/// age); only recomps never looked at before are asked for, a few per launch, one at a time.
#[tauri::command]
async fn build_check(st: State<'_, App>, ids: Vec<String>) -> Res<HashMap<String, bool>> {
    const NEW_PER_LAUNCH: usize = 5;
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let (os, arch) = (assets::os_now(), assets::arch_now());
    let mut out = HashMap::new();
    let mut asked = 0;
    for id in ids.into_iter().take(80) {
        let Some(entry) = catalog::app(&cat, &id) else { continue };
        let repo = str_of(entry, "repo");
        if repo.is_empty() {
            continue;
        }
        let f = match catalog::releases_on_disk(&st.dir, repo) {
            Some(f) => f,
            None if asked < NEW_PER_LAUNCH && !net::offline() => {
                asked += 1;
                let Ok(f) = catalog::releases(&st.http, &st.dir, repo, false).await else { continue };
                f
            }
            None => continue,
        };
        let Ok(rels) = serde_json::from_value::<Vec<Release>>(f.data) else { continue };
        let pattern = entry.get("assets").and_then(|a| a.get(os)).and_then(Value::as_str);
        if let Some(r) = catalog::latest(&rels) {
            out.insert(id.clone(), assets::pick(&r.assets, os, arch, pattern).is_some());
        }
    }
    Ok(out)
}

/// What's new for the installed games: their releases from the last 60 days, newest first.
#[derive(Serialize)]
struct News {
    id: String,
    name: String,
    tag: String,
    title: String,
    date: String,
    notes: String,
    url: String,
    /// It's the version installed.
    have: bool,
}

#[tauri::command]
async fn news(st: State<'_, App>) -> Res<Vec<News>> {
    news_for(&st).await
}

async fn news_for(st: &App) -> Res<Vec<News>> {
    let games: Vec<Installed> = st.lib.lock().unwrap().installed.values().cloned().collect();
    let cat = catalog::catalog(&st.http, &st.dir, false).await.map(|f| f.data).unwrap_or(Value::Null);
    let cutoff = chrono::Utc::now() - chrono::Duration::days(60);
    let mut out = vec![];
    // From the release info on disk only (the update check keeps it current, for the project the
    // catalog names).
    for g in games.into_iter().filter(|g| !g.repo.is_empty() && !g.local) {
        let repo = listed_repo(&g, catalog::app(&cat, &g.id));
        let Some(f) = catalog::releases_on_disk(&st.dir, &repo) else { continue };
        let Ok(rels) = serde_json::from_value::<Vec<Release>>(f.data) else { continue };
        for r in rels.iter().filter(|r| !r.draft).take(3) {
            let date = r.published_at.clone().unwrap_or_default();
            let when = chrono::DateTime::parse_from_rfc3339(&date).map(|d| d.with_timezone(&chrono::Utc)).ok();
            if when.map(|w| w < cutoff).unwrap_or(true) {
                continue;
            }
            out.push(news_item(&g, r));
        }
    }
    out.sort_by(|a, b| b.date.cmp(&a.date));
    out.truncate(10);
    Ok(out)
}

/// A release's notes for the news on Home, whose card shows only their first words. The first
/// 1,200 letters are kept, counted once HTML comments and tags are gone: notes that open with a block
/// of HTML (download buttons, a banner picture), like Ship of Harkinian's, spent all 1,200 on it, so
/// the card had no words left to show and said there were no notes.
fn news_notes(body: &str) -> String {
    static COMMENT: std::sync::OnceLock<regex_lite::Regex> = std::sync::OnceLock::new();
    static TAG: std::sync::OnceLock<regex_lite::Regex> = std::sync::OnceLock::new();
    static BLANKS: std::sync::OnceLock<regex_lite::Regex> = std::sync::OnceLock::new();
    let comment = COMMENT.get_or_init(|| regex_lite::Regex::new(r"(?s)<!--.*?(?:-->|$)").unwrap());
    let tag = TAG.get_or_init(|| regex_lite::Regex::new(r"</?[A-Za-z][^>]*>").unwrap());
    let blanks = BLANKS.get_or_init(|| regex_lite::Regex::new(r"\n[ \t]*(?:\n[ \t]*)+").unwrap());
    let body = body.replace('\r', "");
    let text = tag.replace_all(&comment.replace_all(&body, ""), "").into_owned();
    blanks.replace_all(text.trim(), "\n\n").chars().take(1200).collect()
}

/// A release of an installed game, as news.
fn news_item(g: &Installed, r: &Release) -> News {
    let notes = news_notes(r.body.as_deref().unwrap_or_default());
    News {
        id: g.id.clone(),
        name: g.name.clone(),
        tag: r.tag_name.clone(),
        title: r.name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| r.tag_name.clone()),
        date: r.published_at.clone().unwrap_or_default(),
        notes,
        url: r.html_url.clone().unwrap_or_default(),
        // The installed tag can lack the release's "v" (imported from another launcher).
        have: same_tag(&r.tag_name, &g.tag),
    }
}

/// About the original game, from Wikipedia.
#[tauri::command]
async fn game_info(st: State<'_, App>, id: String) -> Res<Option<info::Info>> {
    let cat = catalog::catalog(&st.http, &st.dir, false).await.map(|f| f.data).unwrap_or(Value::Null);
    // One game of several: about that game, not the one its recomp's entry names.
    let pack = games::split(&id).filter(|_| catalog::app(&cat, &id).is_none());
    let Some(a) = catalog::app(&cat, pack.map_or(id.as_str(), |(r, _)| r)) else { return Ok(None) };
    let game = match pack {
        Some((_, sub)) => game_of(&st, &id).map(|p| p.game.name).or_else(|| games::of(None, a).into_iter().find(|g| g.id == sub).map(|g| g.name)),
        None => None,
    };
    let game = game.unwrap_or_else(|| str_of(a, "game").to_string());
    let console = cat
        .get("origins")
        .and_then(Value::as_array)
        .and_then(|o| o.iter().find(|x| x.get("id").and_then(Value::as_str) == Some(str_of(a, "origin"))))
        .map(|o| str_of(o, "name").to_string())
        .unwrap_or_default();
    Ok(info::game_info(&st.http, &st.dir, &game, &console).await)
}

// ---------- mods ----------

/// A game's setup file, whether it's installed or not: what its mods come from is in it.
fn mods_profile(st: &App, id: &str) -> Option<profile::Profile> {
    let installed = st.lib.lock().unwrap().installed.get(id).cloned();
    match installed {
        Some(g) => profile_with_mods(st, id, &g),
        None => {
            // Not installed: the file for the build an install would get here.
            let cat = cached_catalog(st);
            let entry = catalog::app(&cat, id)?;
            profile::find(Path::new(""), "", entry, os_for(st, entry, id))
        }
    }
}

/// An installed game's mods: where they come from, and where they go.
struct GameMods {
    src: mods::Source,
    install: PathBuf,
    /// The folder the game's program is in.
    exe_dir: PathBuf,
    dir: PathBuf,
}

fn game_mods(st: &App, id: &str) -> Res<GameMods> {
    let g = st.lib.lock().unwrap().installed.get(id).cloned().ok_or_else(|| Error::Msg("Install the game first.".into()))?;
    let none = || Error::Msg("This game doesn't take mods from the launcher.".into());
    let p = profile_with_mods(st, id, &g).ok_or_else(none)?;
    let src = mods::source(&p).ok_or_else(none)?;
    let exe_dir = exe_folder(&g);
    let dir = mods::folder(&p, &src.loader, &g.path, &exe_dir).ok_or_else(none)?;
    Ok(GameMods { src, install: g.path, exe_dir, dir })
}

/// The folder a game's program is in.
fn exe_folder(g: &library::Installed) -> PathBuf {
    g.exe.as_ref().and_then(|e| g.path.join(e).parent().map(Path::to_path_buf)).unwrap_or_else(|| g.path.clone())
}

/// How the game reads an installed mod, and the folder it's in: what its record says, so it comes
/// out even when the game no longer takes mods from there. A record from before that was kept goes
/// by the game's file.
fn mod_home(st: &App, id: &str, r: &mods::ModRec, install: &Path) -> Res<(Option<gamebanana::Loader>, PathBuf)> {
    if !r.place.is_empty() {
        return Ok((gamebanana::Loader::from_record(&r.loader), r.folder(install, install)));
    }
    let now = game_mods(st, id)?;
    Ok((Some(now.src.loader), now.dir))
}

#[derive(Serialize)]
struct ModsState {
    /// The Thunderstore community, when the game has one.
    community: String,
    /// The game's id on GameBanana, when it has a page there.
    gamebanana: u64,
    dir: PathBuf,
    installed: Vec<ShownMod>,
    /// Mods in the folder put there by hand.
    others: Vec<String>,
}

/// An installed mod as the Mods tab shows it: its record, and whether it's in only for another mod.
#[derive(Serialize)]
struct ShownMod {
    #[serde(flatten)]
    rec: mods::ModRec,
    /// ModRec::needed, so the window doesn't work it out again.
    needed: bool,
}

/// What the Mods tab shows. None: no tab. `install` and `dir`: the installed game's folder, and its
/// mods folder when its file says. `recs`: what the launcher installed for it.
fn mods_shown(src: Option<mods::Source>, install: &Path, dir: Option<PathBuf>, recs: Vec<mods::ModRec>) -> Option<ModsState> {
    let installed = mods::still_there(recs, install, dir.as_deref());
    // A game that no longer names a mod store keeps the tab while its mods can still be taken out.
    if src.is_none() && installed.is_empty() {
        return None;
    }
    let (community, gamebanana) = src.map(|s| (s.community, s.gamebanana)).unwrap_or_default();
    let by_hand = dir.as_ref().filter(|_| !community.is_empty());
    let others = by_hand.map(|d| mods::others(d, &installed)).unwrap_or_default();
    let dir = dir.or_else(|| installed.first()?.home(install, None)).unwrap_or_default();
    let installed = installed.into_iter().map(|rec| ShownMod { needed: rec.needed(), rec }).collect();
    Some(ModsState { community, gamebanana, dir, installed, others })
}

/// A game's mods: where they come from, the folder, and what's in it. None for games without.
#[tauri::command(async)]
fn mods_state(st: State<'_, App>, id: String) -> Option<ModsState> {
    let src = mods_profile(&st, &id).and_then(|p| mods::source(&p));
    let (g, recs) = {
        let l = st.lib.lock().unwrap();
        (l.installed.get(&id).cloned(), l.mods.get(&id).cloned().unwrap_or_default())
    };
    let Some(g) = g else { return mods_shown(src, Path::new(""), None, vec![]) };
    mods_shown(src, &g.path, game_mods(&st, &id).ok().map(|m| m.dir), recs)
}

/// A GameBanana mod as the window names it for an install: from the GameBanana plugin's page of it.
#[derive(Deserialize)]
struct GbMod {
    id: u64,
    name: String,
    #[serde(default)]
    icon: String,
}

/// Install one of a GameBanana mod's files. `plugin`: the plugin that adds GameBanana, whose page
/// described the mod and the file; the file's address is checked against that plugin's sites.
#[tauri::command]
async fn gb_install(app: AppHandle, st: State<'_, App>, id: String, plugin: String, gb: GbMod, file: gamebanana::File, variant: Option<String>) -> Res<mods::ModRec> {
    if let Some(why) = mods_blocked(&st, &id) {
        return Err(Error::Msg(why.into()));
    }
    let _using = plugins::Downloading::for_plugin(&plugin);
    let _turn = mod_turn(&id).await;
    // Asked again: while this waited its turn, the game may have started, or begun moving.
    if let Some(why) = mods_blocked(&st, &id) {
        return Err(Error::Msg(why.into()));
    }
    let GameMods { src, install, exe_dir, dir } = game_mods(&st, &id)?;
    if src.gamebanana == 0 {
        return Err(Error::Msg("This game doesn't take mods from GameBanana.".into()));
    }
    let mod_id = gb.id;
    let file_id = file.id;
    // Checked here too, not only on download: the second go after "which version?" uses the copy
    // unpacked the first time, and the file may no longer be one that installs from here.
    if !file.ok {
        return Err(Error::Msg(file.why.clone()));
    }
    let key = format!("gb:{mod_id}");
    let place = mods::place_of(&dir, &install);
    // What this mod put there before (it may be replaced), and what the game's other mods use.
    let (old, others) = mod_rec(&st, &id, &key);
    let owned = old.as_ref().filter(|o| o.shares(&place)).map(|o| o.files.clone()).unwrap_or_default();
    let work = st.dir.join("cache/gamebanana").join(format!("{id}-{file_id}"));
    // Asked which version: the mod unpacked last time is still here.
    let ready = variant.is_some() && work.join("unpacked.done").is_file();
    let archive = work.join("download");
    if !ready {
        let _ = std::fs::remove_dir_all(&work);
        let (app2, key2) = (app.clone(), key.clone());
        let say = move |done: u64, total: u64| {
            let _ = app2.emit("mod-progress", json!({"id": key2, "done": done, "total": total}));
        };
        let got = match plugins::store_download(&st.dir, &plugin, "gamebanana", &file.url, gamebanana::DOWNLOAD_TIME).await {
            Ok(r) => gamebanana::download(r, &file, &archive, &say).await,
            Err(e) => Err(e),
        };
        if let Err(e) = got {
            let _ = std::fs::remove_dir_all(&work);
            return Err(e);
        }
    }
    let name: String = gb.name.chars().take(200).collect();
    let loader = src.loader.clone();
    let name2 = name.clone();
    let (w2, d2, e2) = (work.clone(), dir.clone(), exe_dir.clone());
    let files = tauri::async_runtime::spawn_blocking(move || -> Res<Vec<String>> {
        let out = w2.join("unpacked");
        if !ready {
            gamebanana::extract(&archive, &out)?;
            let _ = std::fs::remove_file(&archive);
            let _ = std::fs::write(w2.join("unpacked.done"), b"");
        }
        gamebanana::install(&loader, &out, &d2, &e2, &name2, mod_id, &owned, variant.as_deref())
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    let asking = matches!(&files, Err(Error::Msg(m)) if m.starts_with("variants:"));
    if !asking {
        let _ = std::fs::remove_dir_all(&work);
    }
    let files = files?;
    let rec = mods::ModRec {
        full: key.clone(),
        name,
        version: if file.version.is_empty() { file.name.clone() } else { file.version.clone() },
        files,
        dep: false,
        place: place.clone(),
        loader: src.loader.record(),
        icon: gb.icon,
        needed_by: vec![],
        added: file.added,
    };
    {
        let mut l = st.lib.lock().unwrap();
        let list = l.mods.entry(id.clone()).or_default();
        list.retain(|m| m.full != key);
        list.push(rec.clone());
    }
    let saved = st.try_save().is_ok();
    // Installing again (another file, or an update): what the old one had and the new one doesn't
    // comes out. Not saved: the record on disk still names the old files, so they stay.
    if let Some(o) = old.as_ref().filter(|_| saved) {
        let was = gamebanana::Loader::from_record(&o.loader).unwrap_or_else(|| src.loader.clone());
        // Listed in the same ModsDB.ini as before, its entry there is the new copy's by now: it stays.
        let listed = if was.same_list(&src.loader, &exe_dir) { u64::MAX } else { mod_id };
        let gone = o.leftovers(&rec.files, &place);
        if !gone.is_empty() {
            gamebanana::remove(Some(&was), &o.folder(&install, &dir), &exe_dir, listed, &gone, &others);
        }
    }
    Ok(rec)
}

/// A game's mods change one at a time (installs and removals wait their turn), so two never
/// write the same files or the same ModsDB.ini at once.
static MOD_TURNS: std::sync::OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = std::sync::OnceLock::new();

async fn mod_turn(id: &str) -> tokio::sync::OwnedMutexGuard<()> {
    let m = MOD_TURNS.get_or_init(Default::default).lock().unwrap().entry(id.to_string()).or_default().clone();
    m.lock_owned().await
}

/// Why a game's mods can't change right now, or None: while the game runs, installs, updates,
/// sets up, moves or is uninstalled, its folder is in use or about to change.
fn mods_blocked(st: &App, id: &str) -> Option<&'static str> {
    // A game in a recomp with several installs with the recomp, under the recomp's id.
    let recomp = recomp_of(st, id);
    // Play was pressed and the game is on its way (STARTING holds the recomp's id). Asked before
    // running: a start goes in `running` before it leaves STARTING, so one of the two always sees
    // it, and a Play pressed after this mod took its turn waits for it (mark_starting).
    let starting = STARTING.lock().unwrap().iter().any(|k| k == id || *k == recomp);
    if starting || st.running.lock().unwrap().contains_key(id) {
        return Some("Close the game first.");
    }
    let installing = st.jobs.lock().unwrap().keys().any(|k| k == id || *k == recomp);
    if installing || mods_setup_busy(id, &recomp) {
        return Some("Wait until the game finishes installing or setting up, then try again.");
    }
    files_busy(st, id)
}

/// Setup runs for the game, or for its whole `recomp`: a recomp with several games sets up under
/// its own id, which `setup_busy` of one game's id doesn't see.
fn mods_setup_busy(id: &str, recomp: &str) -> bool {
    setup_busy(id) || setup_busy(recomp)
}

const MODS_BUSY: &str = "Wait until the mod finishes going in or coming out, then try again.";

/// A mod is going in or coming out for the game or, given a recomp's id, for any of its games.
fn mods_busy_under(id: &str) -> bool {
    let Some(turns) = MOD_TURNS.get() else { return false };
    let games: Vec<String> = turns.lock().unwrap().keys().cloned().collect();
    let under = |k: &String| k == id || games::split(k).is_some_and(|(r, _)| r == id);
    games.iter().filter(|k| under(k)).any(|k| mods_busy(k))
}

/// A mod is going in or coming out for this game right now.
fn mods_busy(id: &str) -> bool {
    MOD_TURNS.get().and_then(|t| t.lock().unwrap().get(id).cloned()).is_some_and(|m| m.try_lock().is_err())
}

/// A mod's record, and the files the game's other mods use in the same folder.
fn mod_rec(st: &App, id: &str, full: &str) -> (Option<mods::ModRec>, Vec<String>) {
    let l = st.lib.lock().unwrap();
    let list = l.mods.get(id).cloned().unwrap_or_default();
    let mine = list.iter().find(|m| m.full == full).cloned();
    let place = mine.as_ref().map(|m| m.place.clone()).unwrap_or_default();
    let others = mods::used_by_others(&list, full, &place);
    (mine, others)
}

/// Install a mod (and the mods it needs) from Thunderstore. `pkgs`: the mod and the ones it needs,
/// as the Thunderstore plugin (`plugin`) described them; their addresses are checked against that
/// plugin's sites.
#[tauri::command]
async fn mod_install(st: State<'_, App>, id: String, plugin: String, full: String, pkgs: Vec<mods::Pkg>, update: Option<bool>) -> Res<Vec<mods::ModRec>> {
    if let Some(why) = mods_blocked(&st, &id) {
        return Err(Error::Msg(why.into()));
    }
    let _using = plugins::Downloading::for_plugin(&plugin);
    let _turn = mod_turn(&id).await;
    // Asked again: while this waited its turn, the game may have started, or begun moving.
    if let Some(why) = mods_blocked(&st, &id) {
        return Err(Error::Msg(why.into()));
    }
    let GameMods { src, install, dir, .. } = game_mods(&st, &id)?;
    if src.community.is_empty() {
        return Err(Error::Msg("This game doesn't take mods from the launcher.".into()));
    }
    mods::pkgs_ok(&full, &pkgs)?;
    let have = st.lib.lock().unwrap().mods.get(&id).cloned().unwrap_or_default();
    // An update of a mod taken out while this waited its turn (with the mod that needed it, say)
    // would come back as one the player picked.
    if update == Some(true) && !have.iter().any(|m| m.full == full) {
        return Err(Error::Msg("That mod isn't installed anymore.".into()));
    }
    let done = mods::install(&pkgs, &full, &have, &dir, &install, |p| mod_download(st.dir.clone(), plugin.clone(), p)).await?;
    // The mods not installed before: who needs them is only what this install says.
    let fresh: Vec<String> = done.recs.iter().filter(|r| !have.iter().any(|h| h.full == r.full)).map(|r| r.full.clone()).collect();
    {
        let mut l = st.lib.lock().unwrap();
        let list = l.mods.entry(id.clone()).or_default();
        list.retain(|x| !done.recs.iter().any(|m| m.full == x.full));
        list.extend(done.recs.iter().cloned());
        mods::link(list, &done.needs, &pkgs, &fresh);
    }
    // Not saved: the records on disk still name the old files, so they stay.
    if st.try_save().is_ok() {
        for (folder, files) in &done.old {
            mods::remove(folder, files);
        }
    }
    Ok(done.recs)
}

/// One mod's zip from Thunderstore, from the address the plugin gave, checked against its sites.
async fn mod_download(dir: PathBuf, plugin: String, p: mods::Pkg) -> Res<Vec<u8>> {
    use futures_util::StreamExt;
    let r = plugins::store_download(&dir, &plugin, "thunderstore", &p.url, std::time::Duration::from_secs(30 * 60)).await?;
    if !r.status().is_success() {
        return Err(Error::Msg(format!("Thunderstore answered {} for {}", r.status().as_u16(), p.name)));
    }
    // The zip is unpacked from memory, so a size the site gives that's too big stops it at once,
    // and a stream that runs past the cap stops there.
    let too_big = || Error::Msg("That file is too big to install from here.".into());
    if r.content_length().is_some_and(|n| n > mods::MAX_ZIP) {
        return Err(too_big());
    }
    let mut out = Vec::new();
    let mut body = r.bytes_stream();
    while let Some(chunk) = body.next().await {
        let chunk = chunk?;
        if (out.len() + chunk.len()) as u64 > mods::MAX_ZIP {
            return Err(too_big());
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

/// Takes a mod out. Answers with the names of the mods that came out with it, so the window can say so.
#[tauri::command]
async fn mod_remove(st: State<'_, App>, id: String, full: String) -> Res<Vec<String>> {
    if let Some(why) = mods_blocked(&st, &id) {
        return Err(Error::Msg(why.into()));
    }
    let _turn = mod_turn(&id).await;
    // Asked again: while this waited its turn, the game may have started, or begun moving.
    if let Some(why) = mods_blocked(&st, &id) {
        return Err(Error::Msg(why.into()));
    }
    let list = st.lib.lock().unwrap().mods.get(&id).cloned().unwrap_or_default();
    // A mod that was in only for this one comes out with it.
    let gone = mods::taken_out(&list, &full);
    let left: Vec<mods::ModRec> = list.iter().filter(|m| !gone.contains(&m.full)).cloned().collect();
    // The mod clicked first, then down the line. One that doesn't come out stops the rest, so a
    // needed mod never goes while the mod that needs it is still there. It stays listed, to try again.
    let mut out: Vec<String> = vec![];
    let mut failed = None;
    for full in &gone {
        let Some(r) = list.iter().find(|m| &m.full == full) else {
            out.push(full.clone());
            continue;
        };
        match take_out_mod(&st, &id, r, &left) {
            Ok(()) => out.push(full.clone()),
            Err(e) => {
                failed = Some(e);
                break;
            }
        }
    }
    if let Some(list) = st.lib.lock().unwrap().mods.get_mut(&id) {
        mods::forget(list, &out);
    }
    st.save();
    if let Some(e) = failed {
        return Err(e);
    }
    let also = list.iter().filter(|m| m.full != full && out.contains(&m.full)).map(|m| m.name.clone()).collect();
    Ok(also)
}

/// One mod's files out of the game. Files a mod in `left` also uses stay. An error when one of its
/// files is still there afterwards (in use, say).
fn take_out_mod(st: &App, id: &str, r: &mods::ModRec, left: &[mods::ModRec]) -> Res<()> {
    let others = mods::used_by_others(left, &r.full, &r.place);
    let g = st.lib.lock().unwrap().installed.get(id).cloned().ok_or_else(|| Error::Msg("Install the game first.".into()))?;
    let (loader, dir) = mod_home(st, id, r, &g.path)?;
    let gb = r.full.strip_prefix("gb:").and_then(|x| x.parse::<u64>().ok());
    let all_out = match gb {
        Some(mid) => gamebanana::remove(loader.as_ref(), &dir, &exe_folder(&g), mid, &r.files, &others),
        None => {
            let mine: Vec<String> = r.files.iter().filter(|f| !mods::has(&others, f)).cloned().collect();
            mods::remove(&dir, &mine)
        }
    };
    if !all_out {
        return Err(Error::Msg("A file in its folder is in use. Close the game and anything that has its folder open, then try again.".into()));
    }
    Ok(())
}

#[tauri::command(async)]
fn open_mods(app: AppHandle, st: State<'_, App>, id: String) -> Res<()> {
    let dir = mods_state(st, id).map(|m| m.dir).filter(|d| !d.as_os_str().is_empty());
    let dir = dir.ok_or_else(|| Error::Msg("This game doesn't take mods from the launcher.".into()))?;
    std::fs::create_dir_all(&dir)?;
    open_thing(&app, &dir.to_string_lossy(), false)
}

#[cfg(test)]
mod mods_tab_tests {
    use super::*;

    /// A game with one mod in it, and its record.
    fn with_mod(name: &str) -> (PathBuf, mods::ModRec) {
        let game = std::env::temp_dir().join(format!("rl-modstab-{name}-{}", std::process::id()));
        std::fs::create_dir_all(game.join("mods")).unwrap();
        std::fs::write(game.join("mods").join("hd.o2r"), b"x").unwrap();
        let rec = serde_json::from_value(json!({ "full": "gb:1", "name": "HD", "version": "1", "files": ["hd.o2r"], "place": "{install}/mods" })).unwrap();
        (game, rec)
    }

    /// v1 installed, with ours pinned to v2: only ours' mods reach v1.
    fn older_than_ours(name: &str) -> (PathBuf, App, Installed, Value) {
        let d = std::env::temp_dir().join(format!("rl-modstab-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("cache")).unwrap();
        std::fs::create_dir_all(d.join("game")).unwrap();
        let ours = json!({ "format": 1, "start": { "args": ["--x"] }, "saves": ["{data}/saves"], "mods": { "loader": "otr", "stores": { "gamebanana": 5 } } });
        let entry = json!({ "id": "g", "tag": "v2", "ours": { "tag": "v2", "profile": ours } });
        std::fs::write(d.join("cache/pc-catalog.json"), json!({ "apps": [entry.clone()] }).to_string()).unwrap();
        let g = Installed { id: "g".into(), tag: "v1".into(), path: d.join("game"), ..Default::default() };
        let mut lib = Library::default();
        lib.installed.insert("g".into(), g.clone());
        (d.clone(), tests::app_in(&d, lib), g, entry)
    }

    #[test]
    fn an_older_release_with_only_ours_mods_has_no_setup_profile() {
        let (d, st, g, _) = older_than_ours("no-setup");
        assert!(profile_of(&st, "g", &g).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_older_release_with_only_ours_mods_still_has_its_mod_store() {
        let (d, st, _, _) = older_than_ours("store");
        assert_eq!(mods_profile(&st, "g").and_then(|p| mods::source(&p)).map(|s| s.gamebanana), Some(5));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_older_release_with_only_ours_mods_has_no_launcher_support_answer() {
        let (d, _, g, entry) = older_than_ours("support");
        assert!(support_for(Some(&g), &entry, false).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_with_no_mod_store_has_no_tab() {
        assert!(mods_shown(None, Path::new("/g"), None, vec![]).is_none());
    }

    #[test]
    fn a_game_that_isnt_installed_shows_its_stores() {
        let src = mods::Source { community: String::new(), gamebanana: 5, loader: gamebanana::Loader::Otr };
        assert_eq!(mods_shown(Some(src), Path::new(""), None, vec![]).unwrap().gamebanana, 5);
    }

    #[test]
    fn mods_left_from_a_store_the_game_dropped_keep_the_tab_and_their_folder() {
        let (game, rec) = with_mod("dropped");
        let s = mods_shown(None, &game, None, vec![rec]).unwrap();
        assert_eq!((s.installed.len(), s.gamebanana), (1, 0));
        assert_eq!(s.dir, game.join("mods"));
    }

    #[test]
    fn the_tab_goes_once_the_last_of_them_is_gone() {
        let (game, rec) = with_mod("gone");
        std::fs::remove_file(game.join("mods").join("hd.o2r")).unwrap();
        assert!(mods_shown(None, &game, None, vec![rec]).is_none());
    }
}

// ---------- reports and the launcher's own updates ----------

/// What a log sent to the website is about, so the admin can sort crash logs: "game" with the game's
/// id when one game's log goes along, "launcher" with no id otherwise.
fn log_source(game: Option<&str>) -> [(String, String); 2] {
    match game.filter(|g| !g.is_empty()) {
        Some(id) => [("source".into(), "game".into()), ("game".into(), id.into())],
        None => [("source".into(), "launcher".into()), ("game".into(), String::new())],
    }
}

/// Send a crash (the game's log and a note) to RecompLauncher's inbox on recomplauncher.com.
#[tauri::command]
async fn send_report(st: State<'_, App>, id: String, message: String, log: Option<String>, kind: Option<String>) -> Res<String> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let category = if kind.as_deref() == Some("bug") { "bug" } else { "crash" };
    let mut form: Vec<(String, String)> = vec![
        ("app".into(), id.clone()),
        ("version".into(), g.tag.clone()),
        ("category".into(), category.into()),
        ("message".into(), format!("RecompLauncher {} on {} ({})\n\n{}", env!("CARGO_PKG_VERSION"), assets::os_now(), assets::arch_now(), message.chars().take(1800).collect::<String>())),
    ];
    form.extend(log_source(Some(&id)));
    // The log the crash screen found: only from the places it looks (the game's folder, the logs
    // folder its profile names, ReShade's log for this game), and only a .log or .txt.
    let logs_dir = profile_of(&st, &id, &g).and_then(|p| p.folder("logs", &g.path));
    let reshade = st.dir.join("looks").join(&id).join("ReShade.log");
    let printed = game_output_path(&st.dir, &id);
    let allowed = |p: &Path| {
        let n = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        (n.ends_with(".log") || n.ends_with(".txt"))
            && (p.starts_with(&g.path) || logs_dir.as_ref().map(|d| p.starts_with(d)).unwrap_or(false) || p == reshade.as_path() || p == printed.as_path())
    };
    if let Some(p) = log.map(PathBuf::from).filter(|p| allowed(p) && p.is_file()) {
        let bytes = std::fs::read(&p)?;
        let text = String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(380_000)..]).to_string();
        form.push(("name[]".into(), p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "log.txt".into())));
        form.push(("text[]".into(), text));
        // The session's other log goes too: the game's own when this is what it printed, and what
        // it printed when this is its own.
        if let Some(o) = other_log(&st, &id, &p) {
            if let Ok(b) = std::fs::read(&o) {
                let name = if o == printed { "game-output.txt".to_string() } else { o.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "log.txt".into()) };
                form.push(("name[]".into(), name));
                form.push(("text[]".into(), String::from_utf8_lossy(&b[b.len().saturating_sub(200_000)..]).to_string()));
            }
        }
        // ReShade's log alone says little about the game: what the game printed goes too.
        if p == reshade && printed.is_file() {
            let fresh = std::fs::metadata(&printed).ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).map(|e| e.as_secs() < 3600).unwrap_or(false);
            if fresh {
                if let Ok(b) = std::fs::read(&printed) {
                    form.push(("name[]".into(), "game-output.txt".into()));
                    form.push(("text[]".into(), String::from_utf8_lossy(&b[b.len().saturating_sub(200_000)..]).to_string()));
                }
            }
        }
    }
    // What the launcher started, and how the game was set up.
    if let Some(run) = last_run(&st.dir, &id) {
        form.push(("name[]".into(), "launcher-details.txt".into()));
        form.push(("text[]".into(), run));
    }
    if let Some(t) = trail::tail_for(&id, 24_000) {
        form.push(("name[]".into(), "launcher-trail.txt".into()));
        form.push(("text[]".into(), t));
    }
    let url = format!("{}/api/logs.php", catalog::base());
    let r = net::send(st.http.post(&url).form(&form).timeout(net::TRANSFER), &url, true).await?;
    let code = r.status().as_u16();
    let v: Value = r.json().await.unwrap_or(Value::Null);
    if let Some(e) = usage::sign_in_needed(code, &v) {
        return Err(e);
    }
    if v.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        Ok(str_of(&v, "message").to_string())
    } else {
        Err(Error::Msg(Some(str_of(&v, "error")).filter(|s| !s.is_empty()).unwrap_or("The report couldn't be sent right now.").to_string()))
    }
}

/// The programs that came with a game (its own setup or tools among them), inside its folder.
#[tauri::command(async)]
fn game_programs(st: State<'_, App>, id: String) -> Res<Vec<String>> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    Ok(programs_in(&g))
}

/// Start With, in the game's "…" menu and Big Picture's Options sheet: the program Play starts by
/// the game's recomplauncher.json, and the one the player picked; a game without one offers every
/// program in its folder, as before (#464).
#[tauri::command(async)]
fn start_with_programs(st: State<'_, App>, id: String) -> Res<Vec<String>> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    // Only a program the player picked in the game's settings (as picked_program reads it), not the
    // one the launcher found for itself: that can be the bare game a start script wraps.
    let picked = g.exe.as_ref().filter(|_| g.exe_rules == u8::MAX).map(|e| if e.is_absolute() { e.clone() } else { g.path.join(e) });
    let named = profile_of(&st, &id, &g).and_then(|p| p.start_with(&g.path, picked.as_deref()));
    Ok(named.unwrap_or_else(|| programs_in(&g)))
}

/// Every program in a game's folder, three folders down at most, relative to it.
fn programs_in(g: &Installed) -> Vec<String> {
    let os = if g.proton { "windows" } else { assets::os_now() };
    let mut out = vec![];
    let mut stack = vec![(g.path.clone(), 0usize)];
    while let Some((d, depth)) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            if e.file_type().map(|t| t.is_symlink()).unwrap_or(true) {
                continue;
            }
            if p.is_dir() {
                if os == "macos" && macos::is_bundle(&p) {
                    if let Some(exe) = macos::bundle_executable(&p, assets::arch_now()) {
                        if let Ok(rel) = exe.strip_prefix(&g.path) {
                            out.push(rel.to_string_lossy().to_string());
                        }
                    }
                    continue;
                }
                if depth < 3 {
                    stack.push((p, depth + 1));
                }
            } else if install::is_program(&p, os) {
                if let Ok(rel) = p.strip_prefix(&g.path) {
                    out.push(rel.to_string_lossy().to_string());
                }
            }
            if out.len() >= 60 {
                return out;
            }
        }
    }
    out
}

/// The folder with the game's files, from the one the player picked: that folder, or the one
/// under it (three levels down at most) that has everything in `need` (file or folder names, any
/// case: "default.xex", or "code", "content" and "meta"). None when nothing there has them.
#[tauri::command(async)]
fn game_root(dir: String, need: Vec<String>) -> Option<String> {
    let need: Vec<String> = need.iter().map(|n| n.trim().trim_end_matches(['/', '\\']).to_lowercase()).filter(|n| !n.is_empty()).collect();
    let has_all = |d: &Path| {
        let names: Vec<String> = std::fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().to_lowercase()).collect();
        need.iter().all(|n| names.contains(n))
    };
    let start = PathBuf::from(&dir);
    if need.is_empty() || has_all(&start) {
        return Some(dir);
    }
    let mut level = vec![start];
    for _ in 0..3 {
        let mut next = vec![];
        for d in &level {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                if e.file_type().map(|t| t.is_dir() && !t.is_symlink()).unwrap_or(false) {
                    let p = e.path();
                    if has_all(&p) {
                        return Some(p.to_string_lossy().to_string());
                    }
                    next.push(p);
                }
            }
        }
        next.truncate(400);
        level = next;
    }
    None
}

/// The PC, the installed games and a few settings, as launcher-and-pc.txt: in a report with
/// "Include my PC and launcher info" on, and in the logs zip.
pub(crate) fn launcher_and_pc(st: &App, pc: &usage::PcInfo) -> String {
    // Linux: how the window is drawn (Settings → Appearance → Graphics Mode).
    let drawing = if cfg!(target_os = "linux") {
        let mode = st.lib.lock().unwrap().settings.linux_graphics.clone();
        let on = |k: &str| std::env::var_os(k).is_some_and(|v| v == "1");
        format!(
            "Graphics mode: {}{}{}\n",
            if mode.is_empty() { "auto" } else { &mode },
            if on("WEBKIT_DISABLE_DMABUF_RENDERER") { ", DMABUF off" } else { "" },
            if on("WEBKIT_DISABLE_COMPOSITING_MODE") { ", compositing off" } else { "" }
        )
    } else {
        String::new()
    };
    let mut txt = format!(
        "RecompLauncher {}\nSystem: {} ({})\nWindows/OS: {}\nCPU: {} ({} threads)\nRAM: {} GB\nGPU: {} {}\nSteam Deck: {}\n{drawing}\nInstalled games:\n",
        env!("CARGO_PKG_VERSION"), assets::os_now(), assets::arch_now(), pc.osver, pc.cpu, pc.cores, pc.ram_gb, pc.gpu, pc.gpu_driver, shortcuts::is_steam_deck()
    );
    {
        let lib = st.lib.lock().unwrap();
        for (id, g) in lib.installed.iter().take(80) {
            txt.push_str(&format!("- {id} {}{}\n", g.tag, if g.local { " (local build)" } else { "" }));
        }
        if lib.installed.is_empty() {
            txt.push_str("(none)\n");
        }
        let s = &lib.settings;
        txt.push_str(&format!("\nSettings: big picture at start {}, updates check {}, backups before updates {}, keep downloads {}\n", s.start_in_tv, s.check_updates, s.backup_before_update, s.keep_downloads));
    }
    if let Ok(h) = std::fs::read_to_string(st.dir.join("downloads.json")) {
        let tail: String = h.chars().rev().take(6000).collect::<Vec<_>>().into_iter().rev().collect();
        txt.push_str("\nRecent downloads (end of downloads.json):\n");
        txt.push_str(&tail);
    }
    txt
}

/// Beta feedback from Settings > Beta: what it's about, what kind of note it is, how the beta is
/// going, the player's words and, if they tick it, a short file about this PC and their games.
/// It lands in the admin's Inbox with the other logs, under the app "launcher".
#[tauri::command]
async fn beta_feedback(st: State<'_, App>, kind: String, area: String, mood: Option<String>, message: String, contact: Option<String>, attach: bool, game: Option<String>, what: Option<String>) -> Res<String> {
    if kind == "info" {
        let form = wrong_info_form(&st, game.as_deref().unwrap_or(""), what.as_deref().unwrap_or(""), &message, contact.as_deref().unwrap_or(""))?;
        return post_feedback(&st, &form).await;
    }
    let message = message.trim().to_string();
    let least = if kind == "bug" { 12 } else { 3 };
    if message.chars().filter(|c| !c.is_whitespace()).count() < least {
        return Err(Error::Msg("Tell us a little more: what you did and what happened.".into()));
    }
    // A problem with one game: its last log and what the launcher started go along.
    let game = game.filter(|g| !g.is_empty()).and_then(|id| st.lib.lock().unwrap().installed.get(&id).cloned());
    let category = match kind.as_str() {
        "bug" => "bug",
        "crash" => "crash",
        "install" => "install",
        "slow" => "slow",
        _ => "other",
    };
    let label = match kind.as_str() {
        "bug" => "Bug",
        "crash" => "Crash",
        "install" => "Won't install",
        "slow" => "Slow",
        "idea" => "Idea",
        _ => "Thoughts",
    };
    let clean = |s: &str, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();
    let contact = clean(contact.as_deref().unwrap_or("").trim(), 120);
    let mut head = format!("[Beta] {label} · {}", clean(&area, 40));
    if let Some(m) = mood.as_deref().filter(|m| !m.is_empty()) {
        head.push_str(&format!(" · feels {}", clean(m, 16)));
    }
    if !contact.is_empty() {
        head.push_str(&format!("\nReply to: {contact}"));
    }
    if let Some(g) = &game {
        head.push_str(&format!("\nGame: {} ({} {})", g.name, g.id, g.tag));
    }
    let body = format!("{head}\nRecompLauncher {} on {} ({})\n\n{}", env!("CARGO_PKG_VERSION"), assets::os_now(), assets::arch_now(), message);
    let mut form: Vec<(String, String)> = vec![
        ("app".into(), game.as_ref().map(|g| g.id.clone()).unwrap_or_else(|| "recomplauncher".into())),
        ("version".into(), game.as_ref().map(|g| g.tag.clone()).unwrap_or_else(|| env!("CARGO_PKG_VERSION").into())),
        ("category".into(), category.into()),
        ("message".into(), body.chars().take(2000).collect()),
        ("feedback".into(), match mood.as_deref() { Some("great") | Some("good") => "works", Some("broken") => "crashes", _ => "other" }.into()),
        ("build".into(), format!("RecompLauncher {}", env!("CARGO_PKG_VERSION"))),
    ];
    form.extend(log_source(game.as_ref().map(|g| g.id.as_str())));
    if attach {
        let dir = st.dir.clone();
        let pc = tokio::task::spawn_blocking(move || usage::pc_info(&dir)).await.unwrap_or_default();
        form.push(("name[]".into(), "launcher-and-pc.txt".into()));
        form.push(("text[]".into(), launcher_and_pc(&st, &pc)));
        if let Some(t) = game.as_ref().map(|g| trail::tail_for(&g.id, 24_000)).unwrap_or_else(|| trail::tail(24_000)) {
            form.push(("name[]".into(), "launcher-trail.txt".into()));
            form.push(("text[]".into(), t));
        }
    }
    if let Some(g) = &game {
        if let Some(run) = last_run(&st.dir, &g.id) {
            form.push(("name[]".into(), "launcher-details.txt".into()));
            form.push(("text[]".into(), run));
        }
        if let Some(p) = recent_log_path(&st, &g.id, 0) {
            // And the session's other log, so the developer gets both.
            for p in std::iter::once(p.clone()).chain(other_log(&st, &g.id, &p)) {
                let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "log.txt".into());
                form.push(("name[]".into(), name));
                form.push(("text[]".into(), last_lines(&p)));
            }
        }
    }
    post_feedback(&st, &form).await
}

/// A "Wrong game info" report (wrong_info.rs) for the game the player picked: one of the installed
/// games, a pack's own game by its full id too, named as the player sees it.
fn wrong_info_form(st: &App, id: &str, what: &str, note: &str, contact: &str) -> Res<Vec<(String, String)>> {
    let recomp = recomp_of(st, id);
    let g = st.lib.lock().unwrap().installed.get(&recomp).cloned().ok_or_else(|| Error::Msg("Pick the game it's about.".into()))?;
    let name = game_of(st, id).map(|p| p.game.name).unwrap_or_else(|| g.name.clone());
    let about = wrong_info::About { id, recomp: &recomp, name: &name, tag: &g.tag };
    wrong_info::form(&about, what, note, contact, env!("CARGO_PKG_VERSION")).map_err(Error::Msg)
}

/// Sends Report a Problem's form to the admin's Inbox (api/logs.php).
async fn post_feedback(st: &App, form: &[(String, String)]) -> Res<String> {
    let url = format!("{}/api/logs.php", catalog::base());
    let r = net::send(st.http.post(&url).form(form).timeout(net::TRANSFER), &url, true).await?;
    let code = r.status().as_u16();
    let v: Value = r.json().await.unwrap_or(Value::Null);
    if let Some(e) = usage::sign_in_needed(code, &v) {
        return Err(e);
    }
    if v.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        Ok("Sent. Thanks for testing.".into())
    } else {
        Err(Error::Msg(Some(str_of(&v, "error")).filter(|s| !s.is_empty()).unwrap_or("It couldn't be sent right now. Try again in a bit.").to_string()))
    }
}

/// A launcher download the updater may fetch: HTTPS from GitHub or recomplauncher.com, or from the
/// update server itself (`base`, which RL_API can point at a local http copy of the site for
/// testing). Matched by origin and path, so github.com.evil.example or a sibling path doesn't pass.
pub(crate) fn trusted_update_url(raw: &str, base: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(raw) else { return false };
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return false;
    }
    let under = |origin: &str| {
        let Ok(origin) = reqwest::Url::parse(origin) else { return false };
        let prefix = format!("{}/", origin.path().trim_end_matches('/'));
        url.origin() == origin.origin() && url.path().starts_with(&prefix)
    };
    ["https://github.com", net::SITE, base].into_iter().any(under)
}

/// What `update_launcher` answers when it handed the download to the browser instead of installing
/// it: the update window closes and says so. A real install answers nothing, because the launcher
/// is quitting and the window stays busy until it's gone.
const UPDATE_OPENED: &str = "opened";

/// Download the newer launcher, check it, and start it: the installer on Windows, the AppImage in
/// place of this one on Linux, the .app from the disk image in place of this one on a Mac. Anything
/// else opens the download page.
#[tauri::command]
async fn update_launcher(app: AppHandle, st: State<'_, App>, big_picture: Option<bool>) -> Res<Option<&'static str>> {
    let result = update_launcher_inner(&app, &st, big_picture).await;
    if result.is_err() {
        let _ = app.emit("self-update", json!({"failed": true}));
    }
    result
}

async fn update_launcher_inner(app: &AppHandle, st: &App, _big_picture: Option<bool>) -> Res<Option<&'static str>> {
    if flatpak::sandboxed() {
        return Err(Error::Msg("RecompLauncher updates through Flatpak. Update it from your software center, or run: flatpak update".into()));
    }
    if nix_managed() {
        return Err(Error::Msg("RecompLauncher updates through Nix. Update the flake input (nix flake update) or nixpkgs, then rebuild.".into()));
    }
    let v = version_json(&st, 600, true).await.ok_or_else(|| Error::Net("Can't reach recomplauncher.com right now. Try again in a bit.".into()))?;
    let page = format!("{}/download", net::SITE);
    // On Linux an AppImage replaces itself; anything else (a .deb) opens the download page.
    let v = launcher_platform_entry(&v, assets::os_now(), assets::arch_now()).unwrap_or(Value::Null);
    #[cfg(target_os = "linux")]
    if let Some(target) = std::env::var_os("APPIMAGE") {
        // An AppImage reports missing/invalid metadata in the launcher and can be retried there.
        // A missing image on disk is an error too, not a reason to open a browser.
        let big_picture = _big_picture.unwrap_or_else(|| BIG_PICTURE.load(Ordering::Relaxed));
        return appimage_update::update(app, st, Path::new(&target), &v, big_picture).await.map(|()| None);
    }
    let file_url = str_of(&v, "url").to_string();
    let ok_host = trusted_update_url(&file_url, &catalog::base());
    // On a Mac the app replaces itself from the release's disk image, when this account can change
    // the folder it's in. Otherwise (run from the disk image, or from a folder only an administrator
    // can change) the player gets the disk image to drag in themselves.
    let mac_app = if cfg!(target_os = "macos") { mac_update::running_bundle().filter(|b| mac_update::can_replace(b)) } else { None };
    let os = if cfg!(target_os = "macos") { "macos" } else if cfg!(windows) { "windows" } else { "linux" };
    if let Some(link) = update_handoff(os, mac_app.is_some(), &file_url, ok_host, &page) {
        open_thing(&app, link, true)?;
        return Ok(Some(UPDATE_OPENED));
    }
    let mut r = update_download::response(&st.http, &file_url).await?;
    if !r.status().is_success() {
        return Err(Error::Msg(format!("The download answered {}", r.status().as_u16())));
    }
    // The download, with how far along it is for the window.
    let total = r.content_length().unwrap_or(0);
    let mut bytes: Vec<u8> = Vec::with_capacity(total as usize);
    let mut last = std::time::Instant::now();
    while let Some(chunk) = r.chunk().await? {
        bytes.extend_from_slice(&chunk);
        if last.elapsed().as_millis() > 200 {
            last = std::time::Instant::now();
            let _ = app.emit("self-update", json!({"done": bytes.len(), "total": total}));
        }
    }
    let _ = app.emit("self-update", json!({"done": bytes.len(), "total": total, "installing": true}));
    let want = str_of(&v, "sha256").to_lowercase();
    if !want.is_empty() {
        use sha2::{Digest, Sha256};
        if hex::encode(Sha256::digest(&bytes)) != want {
            return Err(Error::Msg("The new version didn't download right (its checksum doesn't match). Try again.".into()));
        }
    }
    // The installer has to be the version on offer. Another one (a file published by mistake) would
    // install the same version again and again, so it's refused and not offered again.
    let to_ver = str_of(&v, "version").trim_start_matches('v').to_string();
    if cfg!(windows) && !to_ver.is_empty() && !installer_is_version(&bytes, &to_ver) {
        update_strike(&st.dir, &to_ver, &file_url, &want, 2);
        trail::note(format!("The update file for {to_ver} is another version; not offered again"));
        return Err(Error::Msg(format!("The update file for RecompLauncher {to_ver} looks wrong: it's a different version inside. It won't be offered again until it's fixed, and nothing on your PC needs changing.")));
    }
    if let Some(bundle) = mac_app {
        let dmg = std::env::temp_dir().join(format!("RecompLauncher-{to_ver}.dmg"));
        std::fs::write(&dmg, &bytes).map_err(|e| Error::Msg(format!("Couldn't save the new version: {e}")))?;
        let (dmg2, bundle2, ver2) = (dmg.clone(), bundle.clone(), to_ver.clone());
        let put = tokio::task::spawn_blocking(move || mac_update::install(&dmg2, &bundle2, &ver2)).await.map_err(|e| Error::Msg(e.to_string()))?;
        let _ = std::fs::remove_file(&dmg);
        match put {
            Ok(()) => {}
            Err(mac_update::Failed::OtherVersion(found)) => {
                update_strike(&st.dir, &to_ver, &file_url, &want, 2);
                trail::note(format!("The update file for {to_ver} holds {found}; not offered again"));
                return Err(Error::Msg(format!("The update file for RecompLauncher {to_ver} looks wrong: it's a different version inside. It won't be offered again until it's fixed, and nothing on your Mac needs changing.")));
            }
            Err(mac_update::Failed::Msg(m)) => return Err(Error::Msg(m)),
        }
        trail::note(format!("Updated to {to_ver} in place"));
        if !reopen_after_update(&app) {
            mac_update::forget_old(&bundle);
            app.exit(0);
            return Ok(None);
        }
        // Noted, so that if the new version fails to start and this one is put back, its next
        // start tells the player (see update_check_last). No installer to run again on a Mac.
        let _ = std::fs::write(st.dir.join("update-pending.json"), json!({"to": to_ver, "from": env!("CARGO_PKG_VERSION"), "at": now(), "installer": "", "url": file_url, "sha256": want}).to_string());
        if let Err(e) = mac_update::start_and_watch(&bundle, &st.dir) {
            mac_update::forget_old(&bundle);
            let _ = std::fs::remove_file(st.dir.join("update-pending.json"));
            return Err(Error::Msg(format!("The new version is in place, but it didn't start: {e}. Open RecompLauncher again.")));
        }
        app.exit(0);
        return Ok(None);
    }
    let file = std::env::temp_dir().join(format!("RecompLauncher-{}-setup.exe", str_of(&v, "version").trim_start_matches('v')));
    std::fs::write(&file, &bytes)?;
    // It installs with no window of its own (/S), and RecompLauncher opens again after (/R) unless
    // the player closed it meanwhile. The launcher's window says it's installing, for a moment, then
    // closes so none of our files are in use (the installer closes any copy still open before it
    // copies). /UPDATE: it replaces the files in place and leaves the player's shortcuts alone (a
    // desktop shortcut they deleted stays gone).
    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
    // Quit during that moment: the launcher is on its way out, so nothing starts behind the
    // player's back, and the next start doesn't take the update for one that failed.
    if update_launch::quitting() {
        return Ok(None);
    }
    // Noted, so the next start can tell whether it went in (see update_check_last).
    let _ = std::fs::write(st.dir.join("update-pending.json"), json!({"to": str_of(&v, "version").trim_start_matches('v'), "from": env!("CARGO_PKG_VERSION"), "at": now(), "installer": file, "url": file_url, "sha256": want}).to_string());
    let portable = portable_dir().and_then(|_| exe_dir());
    let reopen = reopen_after_update(&app);
    update_launch::installer_command(&file, portable.as_deref(), update_launch::Install::Quiet { reopen })
        .spawn()
        .map_err(|e| if is_blocked(&e) { defender_msg(e, "the installer") } else { Error::Msg(format!("Couldn't start the installer: {e}")) })?;
    app.exit(0);
    Ok(None)
}

/// The link the browser gets when this install can't take the update in place, or None when it
/// downloads and installs it itself. A Mac replaces itself only from a disk image into a folder this
/// account can change (`mac_replaceable`); otherwise it gets the disk image to drag in, or the
/// download page when the link isn't one of ours. Windows needs a trusted link. Anything else on
/// Linux (an AppImage is handled before this) is a package the player updates from the page.
fn update_handoff<'a>(os: &str, mac_replaceable: bool, file_url: &'a str, ok_host: bool, page: &'a str) -> Option<&'a str> {
    let mac_dmg = file_url.to_ascii_lowercase().ends_with(".dmg");
    if os == "macos" && (!mac_replaceable || !mac_dmg) {
        return Some(if ok_host { file_url } else { page });
    }
    if !(os == "windows" || mac_replaceable) || file_url.is_empty() || !ok_host {
        return Some(page);
    }
    None
}

/// Whether this install puts a new version in its own place (what update_launcher does then). Any
/// other gets the download in the browser: a .deb, the Arch package, an unpacked AppImage, one in a
/// folder this account can't change, Android. The page offers to update by itself, and says the
/// launcher opens again, only when it does. Looked at once: it tries the launcher's folder.
fn updates_itself() -> bool {
    static ANSWER: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ANSWER.get_or_init(|| !flatpak::sandboxed() && !nix_managed() && replaces_itself())
}

#[cfg(target_os = "linux")]
fn replaces_itself() -> bool {
    std::env::var_os("APPIMAGE").is_some_and(|image| appimage_update::replaceable(Path::new(&image)))
}

#[cfg(target_os = "macos")]
fn replaces_itself() -> bool {
    mac_update::running_bundle().is_some_and(|b| mac_update::can_replace(&b))
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn replaces_itself() -> bool {
    cfg!(windows)
}

/// Whether the launcher opens again after its own update: only while the player still has its
/// window. Checked as the update goes in, so a window opened again from the tray counts.
fn reopen_after_update(app: &AppHandle) -> bool {
    let shown = app.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(true));
    update_launch::reopen_after(shown, update_launch::quitting())
}

// ---------- the launcher ----------

#[tauri::command(async)]
fn get_state(st: State<'_, App>) -> Value {
    state_of(&st)
}

fn state_of(st: &App) -> Value {
    // Looked up before the library is locked: none of it needs it, and a slow drive or the
    // registry shouldn't hold up everything else that waits on the library.
    let steam = shortcuts::steam_dir().is_some();
    let deck = shortcuts::is_steam_deck();
    let pictures = ingame::shots_root().to_string_lossy().to_string();
    // A game whose folder is on its way to another drive, or being deleted, isn't missing.
    let mut moving = st.moving.lock().unwrap().clone();
    moving.extend(st.uninstalling.lock().unwrap().iter().cloned());
    // Games whose folder isn't there right now stay in the Library, marked missing. Their folders
    // are looked at without the lock too: one on a drive that's gone can take seconds to answer.
    let folders: Vec<(String, PathBuf)> = st.lib.lock().unwrap().installed.values().map(|g| (g.id.clone(), g.path.clone())).collect();
    let missing: Vec<String> = folders.into_iter().filter(|(id, p)| !p.is_dir() && !moving.contains(id)).map(|(id, _)| id).collect();
    // Read before the library is locked: its lock is never taken while the library is (SaveState).
    let unsaved = st.unsaved_notice();
    let l = st.lib.lock().unwrap();
    let mut running: Vec<String> = st.running.lock().unwrap().keys().cloned().collect();
    // And the game being played in each, when it's one of several (its full id).
    let playing: Vec<String> = PLAYING_GAME.lock().unwrap().as_ref().map(|m| m.iter().filter(|(k, v)| running.contains(k) && k != v).map(|(_, v)| v.clone()).collect()).unwrap_or_default();
    running.extend(playing);
    let jobs: Vec<String> = st.jobs.lock().unwrap().keys().cloned().collect();
    json!({
        "os": assets::os_now(),
        "arch": assets::arch_now(),
        // Run as a Flatpak: files are picked with the system's picker (the sandbox sees few folders).
        "flatpak": flatpak::sandboxed(),
        "updatesItself": updates_itself(),
        "version": env!("CARGO_PKG_VERSION"),
        "site": catalog::base(),
        "thumbs": net::THUMBS,
        "library": l.installed,
        "removedPlayHistory": l.removed_play_history,
        "arts": l.arts,
        "settings": l.settings,
        "roms": l.roms,
        "running": running,
        "jobs": jobs,
        "setupJobs": SETUP_STATUS.lock().unwrap().clone().unwrap_or_default(),
        "steam": steam,
        "pictures": pictures,
        "deck": deck,
        "bigArg": std::env::args().any(|a| a == "--bigpicture"),
        // Started at sign-in with Big Picture mode at start: the page waits in the desktop view
        // while the window is hidden, and Big Picture opens with the window (see show_main).
        "desktopArg": std::env::args().any(|a| a == "--desktop") || TV_LATER.load(Ordering::Relaxed),
        // Started by a shortcut, with no window: the page doesn't update the launcher under the game.
        "noWindow": st.headless.load(Ordering::Relaxed),
        "canStartAtLogin": autostart::supported(),
        "missing": missing,
        // Where the web view can't play a sound (an AppImage, run as one or unpacked, or a PC
        // without GStreamer's base plugins) it stops the moment one starts. The page then plays none.
        "noSound": no_sound(),
        // Where the web view draws on the processor, the page leaves out what keeps moving.
        "cpuDraw": cpu_draw(),
        "updateFailed": UPDATE_FAILED.lock().unwrap().clone(),
        // library.json couldn't be read as the launcher started: the window says why the Library
        // is empty, and where the list is.
        "libraryUnread": l.unread_notice(&st.dir),
        // library.json can't be saved right now: for a window opened since the library-unsaved event.
        "librarySave": unsaved,
        // Hidden in a crash report before it goes on GitHub.
        "home": usage::home_for_reports(),
    })
}

/// The web view can't play a sound here (see sysenv::sound_works).
fn no_sound() -> bool {
    #[cfg(target_os = "linux")]
    return !sysenv::sound_works();
    #[cfg(not(target_os = "linux"))]
    false
}

/// The web view draws on the processor here (see sysenv::draws_on_cpu).
fn cpu_draw() -> bool {
    #[cfg(target_os = "linux")]
    return sysenv::draws_on_cpu();
    #[cfg(not(target_os = "linux"))]
    false
}

/// An update started from inside the launcher that didn't go in (this is still the version it
/// started from): { to, installer }. The window offers to run that installer the usual way, where
/// the player sees what stops it.
static UPDATE_FAILED: Mutex<Option<Value>> = Mutex::new(None);

/// At start: did the last update from inside the launcher go in?
fn update_check_last(dir: &Path) {
    let f = dir.join("update-pending.json");
    let Some(v) = std::fs::read(&f).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { return };
    let (to, from, at) = (str_of(&v, "to").to_string(), str_of(&v, "from").to_string(), v.get("at").and_then(Value::as_u64).unwrap_or(0));
    let me = env!("CARGO_PKG_VERSION");
    if me == to || me != from || now().saturating_sub(at) > 3 * 86400 {
        let _ = std::fs::remove_file(&f);
        return;
    }
    let installer = str_of(&v, "installer").to_string();
    // The second time the same file doesn't go in, it's the file: it isn't offered again.
    let fails = update_strike(dir, &to, str_of(&v, "url"), str_of(&v, "sha256"), 1);
    trail::note(format!("The update to {to} didn't install (this is still {me}; {fails} time(s) with this file)"));
    *UPDATE_FAILED.lock().unwrap() = Some(json!({"to": to, "installer": installer, "there": Path::new(&installer).is_file(), "bad": fails >= 2}));
    let _ = std::fs::remove_file(&f);
}

/// Runs the update's installer the usual way (its own window, not the quiet one), so whatever stops
/// it is on screen. The launcher closes so its files are free.
#[tauri::command]
fn update_retry(app: AppHandle) -> Res<()> {
    let installer = UPDATE_FAILED.lock().unwrap().as_ref().map(|v| str_of(v, "installer").to_string()).unwrap_or_default();
    if installer.is_empty() || !Path::new(&installer).is_file() {
        return Err(Error::Msg("The installer isn't there anymore. Use Update again to download it.".into()));
    }
    let portable = portable_dir().and_then(|_| exe_dir());
    update_launch::installer_command(Path::new(&installer), portable.as_deref(), update_launch::Install::Shown).spawn().map_err(|e| if is_blocked(&e) { defender_msg(e, "the installer") } else { Error::Msg(format!("Couldn't start the installer: {e}")) })?;
    app.exit(0);
    Ok(())
}

#[tauri::command(async)]
fn save_settings(app: AppHandle, st: State<'_, App>, settings: Settings) -> Res<()> {
    if settings.library_dir.as_os_str().is_empty() || !settings.library_dir.is_absolute() {
        return Err(Error::Msg("Pick a folder for the library.".into()));
    }
    if settings.library_dirs.iter().chain(settings.rom_dirs.iter()).any(|d| !d.is_absolute()) {
        return Err(Error::Msg("Pick folders, not names.".into()));
    }
    let mut l = st.lib.lock().unwrap();
    let told = l.settings.tray_told;
    let discord_was = l.settings.discord;
    let plugins_auto_was = l.settings.plugins_auto;
    let libs_were = l.settings.all_libraries();
    // The saves and screenshots folders change only through their own buttons (files move with them).
    let save_dir = l.settings.save_dir.clone();
    let screenshots_dir = l.settings.screenshots_dir.clone();
    // The proxy changes only through its own command (its password is sealed there).
    let proxy = (l.settings.proxy.clone(), l.settings.proxy_url.clone(), l.settings.proxy_user.clone(), l.settings.proxy_pass.clone());
    // Start with your PC changes only through its own command (the system's list changes with it).
    let start_at_login = l.settings.start_at_login;
    // Graphics Mode changed: Auto tries the graphics card again at the next start.
    #[cfg(target_os = "linux")]
    if l.settings.linux_graphics != settings.linux_graphics {
        sysenv::forget_gpu_check(&st.dir);
    }
    l.settings = settings;
    l.settings.tray_told |= told;
    l.settings.save_dir = save_dir;
    l.settings.screenshots_dir = screenshots_dir;
    l.settings.start_at_login = start_at_login;
    (l.settings.proxy, l.settings.proxy_url, l.settings.proxy_user, l.settings.proxy_pass) = proxy;
    pads::STICK.store(l.settings.pad_stick, Ordering::Relaxed);
    ech::set_mode(&l.settings.hide_name);
    saves::use_chosen_device(&l.settings.ui);
    let discord_now = l.settings.discord;
    let plugins_auto_now = l.settings.plugins_auto;
    st.save_held(&l)?;
    usage::forget_unshared(&st.dir, &l.settings);
    // A library added or taken off the list: the backups of the games in it go where they belong
    // now (into the library, or the launcher's folder), each checked before the old one goes.
    let libs = l.settings.all_libraries();
    if libs != libs_were {
        library::set_libraries(libs);
        let (d, installed) = (st.dir.clone(), l.installed.values().cloned().collect::<Vec<Installed>>());
        std::thread::spawn(move || saves::gather(&d, &installed));
    }
    drop(l);
    // The Discord status turned on or off: "RecompLauncher" shows or goes with it.
    if discord_now != discord_was {
        discord_idle(&st, discord_now);
    }
    // Update Plugins Automatically turned on: the updates already out go in now, not at the next check.
    if plugins_auto_now && !plugins_auto_was {
        get_plugins::update_now(&app);
    }
    Ok(())
}

/// Settings → Start with your PC. The system's own startup list changes first, and the switch
/// keeps what the system took: a Flatpak's desktop or a Mac can ask the player, who can say no.
#[tauri::command(async)]
fn set_start_at_login(st: State<'_, App>, on: bool) -> Res<bool> {
    let now = autostart::set(on, &st.dir).map_err(Error::Msg)?;
    let mut l = st.lib.lock().unwrap();
    l.settings.start_at_login = now;
    st.save_held(&l)?;
    Ok(now)
}

/// Since when the launcher has been open, for the Discord status.
static OPEN_SINCE: std::sync::OnceLock<u64> = std::sync::OnceLock::new();

/// "RecompLauncher" in the Discord status while no game runs (or nothing, when it's off).
fn discord_idle(st: &App, on: bool) {
    let app_id = discord_info(st, "").0;
    discord::send(discord::Msg::Idle(on.then(|| (app_id, *OPEN_SINCE.get_or_init(now)))));
}

#[tauri::command]
fn list_monitors(app: AppHandle) -> Res<Vec<display::MonitorInfo>> {
    Ok(display::enumerate_monitors(&app))
}

#[tauri::command]
fn prepare_tv_mode(app: AppHandle, monitor_id: Option<String>) -> Res<display::MonitorInfo> {
    launcher_in_tv(true);
    display::prepare_tv_mode(&app, monitor_id).map_err(Error::Msg)
}

#[tauri::command]
fn leave_tv_mode(app: AppHandle) -> Res<()> {
    launcher_in_tv(false);
    display::leave_tv_mode(&app).map_err(Error::Msg)
}

/// Settings → Networking: the proxy every request goes through. `pass` None keeps the saved one; the
/// password is sealed like the other secrets and never comes back to the window.
#[tauri::command(async)]
fn set_proxy(st: State<'_, App>, mode: String, url: String, user: String, pass: Option<String>) -> Res<Value> {
    let mut l = st.lib.lock().unwrap();
    let pass = match pass {
        Some(p) => p,
        None => secret::open(&l.settings.proxy_pass).unwrap_or_default(),
    };
    net::set_proxy(&mode, &url, &user, &pass).map_err(Error::Msg)?;
    l.settings.proxy = mode;
    l.settings.proxy_url = url.trim().to_string();
    l.settings.proxy_user = user;
    l.settings.proxy_pass = if pass.is_empty() { String::new() } else { secret::seal(&pass).unwrap_or_default() };
    st.save_held(&l)?;
    Ok(json!({ "shown": net::proxy_shown(), "has_pass": !l.settings.proxy_pass.is_empty() }))
}

/// Where the copies of the player's saves go: a folder they pick (another drive, a NAS, a folder
/// Drive, OneDrive or Dropbox keeps in sync), or none for beside each game in its library. The
/// copies already made move along, each checked before the old one goes.
#[tauri::command(async)]
fn saves_set_root(st: State<'_, App>, path: Option<String>) -> Res<Value> {
    let to = path.map(PathBuf::from).filter(|p| !p.as_os_str().is_empty());
    let own = st.dir.join("saves");
    if let Some(p) = &to {
        if !p.is_absolute() {
            return Err(Error::Msg("Pick folders, not names.".into()));
        }
        if p.starts_with(&own) || p.starts_with(&st.dir) {
            return Err(Error::Msg("That's inside the launcher's own folder. Pick a folder of yours, on any drive.".into()));
        }
        let probe = p.join(".recomplauncher-check");
        if std::fs::create_dir_all(p).and_then(|_| std::fs::write(&probe, b"ok")).is_err() {
            return Err(Error::Msg("The launcher can't write to that folder. Pick another one.".into()));
        }
        let _ = std::fs::remove_file(&probe);
    }
    let installed: Vec<Installed> = st.lib.lock().unwrap().installed.values().cloned().collect();
    let moved = saves::move_all(&st.dir, &installed, to.as_deref()).map_err(|e| Error::Msg(format!("Couldn't move the copies there: {e}")))?;
    saves::set_root(to.clone());
    {
        let mut l = st.lib.lock().unwrap();
        l.settings.save_dir = to.clone();
        st.save_held(&l)?;
    }
    trail::note(format!("Saves: copies go to {} now ({moved} folders moved)", if to.is_some() { "the player's folder" } else { "each game's library" }));
    Ok(json!({ "path": cloud::shown_root(&st), "custom": to.is_some(), "moved": moved }))
}

/// Opens the folder the copies of the player's saves are in.
#[tauri::command(async)]
fn saves_open_root(app: AppHandle, st: State<'_, App>) -> Res<()> {
    let p = cloud::shown_root(&st);
    let _ = std::fs::create_dir_all(&p);
    open_thing(&app, &p.to_string_lossy(), false)
}

/// Where in-game screenshots are saved: a folder the player picks, or none for the usual
/// Pictures\RecompLauncher folder. Existing screenshots move along; any that won't stay in the old
/// folder and are counted, so the player hears where they are.
#[tauri::command(async)]
fn screenshots_set_root(st: State<'_, App>, path: Option<String>) -> Res<Value> {
    // One change at a time: two at once would both read the same old folder, and one would move
    // the screenshots somewhere the other then leaves.
    static ONE_AT_A_TIME: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    let default_root = ingame::default_shots_root();
    let to = path.map(PathBuf::from).filter(|p| !p.as_os_str().is_empty());
    let to = if to.as_deref().is_some_and(|p| library::same_path(p, &default_root)) { None } else { to };
    let (libs, game_dirs, mut games) = {
        let l = st.lib.lock().unwrap();
        let game_dirs: Vec<PathBuf> = l.installed.values().map(|g| g.path.clone()).collect();
        let games: Vec<String> = l.installed.values().map(|g| g.name.clone()).collect();
        (l.settings.all_libraries(), game_dirs, games)
    };
    if let Some(why) = to.as_deref().and_then(|p| ingame::root_refusal(p, &st.dir, &libs, &game_dirs)) {
        return Err(Error::Msg(why.into()));
    }
    let old_root = ingame::shots_root();
    let new_root = to.clone().unwrap_or(default_root.clone());
    // The usual folder too: Pictures can be read-only or gone, and then nothing should change.
    let probe = new_root.join(".recomplauncher-check");
    if std::fs::create_dir_all(&new_root).and_then(|_| std::fs::write(&probe, b"ok")).is_err() {
        return Err(Error::Msg("The launcher can't write to that folder. Pick another one.".into()));
    }
    let _ = std::fs::remove_file(&probe);
    // The choice is saved before anything moves: if it can't be, nothing has moved yet.
    {
        let mut l = st.lib.lock().unwrap();
        let was = l.settings.screenshots_dir.clone();
        l.settings.screenshots_dir = to.clone();
        if let Err(e) = st.save_held(&l) {
            l.settings.screenshots_dir = was;
            return Err(e.into());
        }
    }
    ingame::set_shots_root(to.clone());
    // The usual folder is the launcher's own: every game's folder in it moves, uninstalled games'
    // too, so their screenshots are there again if they come back. A folder the player picked
    // may hold other things, so only installed games' folders move from it.
    if library::same_path(&old_root, &default_root) {
        games.extend(ingame::folders_in(&old_root));
    }
    // Files that won't move stay where they were and are counted, so the player hears where.
    let done = ingame::move_shots(&old_root, &new_root, &games);
    trail::note(format!("Screenshots: saved to {} now ({} moved, {} left behind)", if to.is_some() { "the player's folder" } else { "Pictures/RecompLauncher" }, done.moved, done.left));
    Ok(json!({ "path": new_root.to_string_lossy(), "custom": to.is_some(), "moved": done.moved, "left": done.left, "old": old_root.to_string_lossy() }))
}

/// Linux: tools for the Wine prefix every Windows game here shares, for what a game's setup says
/// is missing: Winetricks ("winetricks"), a Windows program run in it ("run", an installer for a
/// runtime), or its folder ("folder"). Gives back what happened.
#[tauri::command]
async fn wine_tools(app: AppHandle, st: State<'_, App>, what: String, path: Option<String>) -> Res<String> {
    if cfg!(windows) {
        let _ = (&app, &path);
        return Err(Error::Msg("Wine tools are for Linux.".into()));
    }
    let r = proton::runner().ok_or_else(|| Error::Msg("Windows games need Proton or Wine on this PC first. Settings → General → GE-Proton installs it in one press.".into()))?;
    match what.as_str() {
        "folder" => {
            let d = proton::prefix_dir(&r, &st.dir);
            if !d.is_dir() {
                return Err(Error::Msg("There's no Wine prefix yet. Play a Windows game here once and it's made.".into()));
            }
            open_thing(&app, &d.to_string_lossy(), false)?;
            Ok("open".into())
        }
        "run" => {
            let p = PathBuf::from(path.unwrap_or_default());
            let ext = p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
            if !p.is_file() || !["exe", "msi"].contains(&ext.as_str()) {
                return Err(Error::Msg("Pick a Windows program or installer (.exe or .msi).".into()));
            }
            // An .msi goes through Windows' installer, in the prefix.
            let mut c = if ext == "msi" {
                let mut c = proton::std_command(&r, &st.dir, Path::new("msiexec"));
                c.arg("/i").arg(&p);
                c
            } else {
                proton::std_command(&r, &st.dir, &p)
            };
            sysenv::clean_std(&mut c);
            c.current_dir(p.parent().unwrap_or(Path::new("/"))).spawn().map_err(|e| Error::Msg(format!("Couldn't start it: {e}")))?;
            trail::note(&format!("Wine tools: ran {} in the prefix ({})", p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), r.name()));
            Ok("started".into())
        }
        "winetricks" => {
            // Not on this PC (a Steam Deck): the launcher keeps its own copy of the script.
            let own = st.dir.join("tools").join("winetricks");
            if !matches!(r, proton::Runner::Umu(..)) && !own.is_file() && proton::winetricks_command(&r, &st.dir, None).is_err() {
                let url = "https://raw.githubusercontent.com/Winetricks/winetricks/master/src/winetricks";
                if let Ok(resp) = net::send(st.http.get(url).timeout(std::time::Duration::from_secs(60)), url, false).await {
                    if resp.status().is_success() {
                        if let Ok(b) = resp.bytes().await {
                            if b.starts_with(b"#!") {
                                let _ = std::fs::create_dir_all(own.parent().unwrap());
                                if std::fs::write(&own, &b).is_ok() {
                                    #[cfg(unix)]
                                    {
                                        use std::os::unix::fs::PermissionsExt;
                                        let _ = std::fs::set_permissions(&own, std::fs::Permissions::from_mode(0o755));
                                    }
                                }
                            }
                        }
                    }
                }
            }
            let mut c = proton::winetricks_command(&r, &st.dir, Some(&own)).map_err(Error::Msg)?;
            sysenv::clean_std(&mut c);
            c.spawn().map_err(|e| Error::Msg(format!("Couldn't open Winetricks: {e}")))?;
            trail::note(&format!("Wine tools: Winetricks opened ({})", r.name()));
            Ok("open".into())
        }
        _ => Err(Error::Msg("That isn't one of the Wine tools.".into())),
    }
}

/// Settings back to how they start ("settings"), or first-time setup again ("setup"). Games, their
/// saves, the library folders and pinned games all stay.
#[tauri::command(async)]
fn reset_settings(st: State<'_, App>, what: String) -> Res<Settings> {
    let mut l = st.lib.lock().unwrap();
    let old = l.settings.clone();
    match what.as_str() {
        "settings" => {
            let ui = &old.ui;
            let mut keep = serde_json::Map::new();
            for k in ["pins", "lang"] {
                if let Some(v) = ui.get(k) {
                    keep.insert(k.into(), v.clone());
                }
            }
            l.settings = Settings {
                library_dir: old.library_dir.clone(),
                library_dirs: old.library_dirs.clone(),
                rom_dirs: old.rom_dirs.clone(),
                asked_location: old.asked_location,
                setup_done: old.setup_done,
                tray_told: old.tray_told,
                menu_tips: old.menu_tips,
                share_usage: old.share_usage,
                share_stats: old.share_stats,
                data_asked: old.data_asked,
                save_dir: old.save_dir.clone(),
                screenshots_dir: old.screenshots_dir.clone(),
                ui: Value::Object(keep),
                ..Settings::default()
            };
        }
        "setup" => l.settings.setup_done = false,
        _ => return Err(Error::Msg("Nothing to reset.".into())),
    }
    ech::set_mode(&l.settings.hide_name);
    st.save_held(&l)?;
    Ok(l.settings.clone())
}

/// Asks WebView2 to give memory back while a window is out of sight, and to take it again when
/// it's back.
pub fn rest(w: &tauri::WebviewWindow, low: bool) {
    #[cfg(windows)]
    {
        let _ = w.with_webview(move |wv| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;
            if let Ok(c) = wv.controller().CoreWebView2() {
                if let Ok(c) = c.cast::<ICoreWebView2_19>() {
                    let _ = c.SetMemoryUsageTargetLevel(if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
                }
            }
        });
    }
    #[cfg(not(windows))]
    let _ = (w, low);
}

/// The quick menu's window: a see-through window over the game, hidden until it's asked for.
/// It's made the first time it's opened, so a launcher that never opens it never pays for a
/// second WebKit process.
pub(crate) fn build_overlay(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    let w = tauri::WebviewWindowBuilder::new(app, "overlay", tauri::WebviewUrl::App("overlay.html".into()))
        .title("RecompLauncher quick menu")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .focused(false)
        .build()?;
    rest(&w, true);
    webview_crash::watch(&w);
    Ok(w)
}

/// How the main window was showing, so a window made again after its engine died shows the same.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Shown {
    /// Closed to the tray, or hidden while a game starts: it stays out of sight.
    Hidden,
    Minimized,
    Open,
}

/// The main window made again, after its web engine died (see webview_crash). Only the page starts
/// over: downloads, a game being played and the tray go on as they were.
pub(crate) async fn remake_main(app: &AppHandle, shown: Shown) {
    webview_crash::set_main_gone(true);
    if let Some(old) = app.get_webview_window("main") {
        let _ = old.destroy();
    }
    // The name "main" is free only once the old window is really gone.
    for _ in 0..50 {
        if app.get_webview_window("main").is_none() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    let Some(mut config) = app.config().app.windows.iter().find(|c| c.label == "main").cloned() else { return };
    // Never in front of a game being played: it comes back minimized then, and opens when the game
    // ends.
    let playing = !app.state::<App>().running.lock().unwrap().is_empty();
    let shown = if playing && shown == Shown::Open {
        webview_crash::set_minimized_for_play();
        Shown::Minimized
    } else {
        shown
    };
    config.focus = shown == Shown::Open;
    UI_READY.store(false, Ordering::Relaxed);
    // Windows are made on the main thread.
    let (tx, rx) = tokio::sync::oneshot::channel();
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        let made = tauri::WebviewWindowBuilder::from_config(&a, &config).and_then(|b| b.build());
        // Here, before the main loop runs again and the page loads (see webkit_pads).
        #[cfg(target_os = "linux")]
        if let Ok(w) = &made {
            webkit_pads::leave_to_sdl(w);
        }
        let _ = tx.send(made);
    });
    let w = match rx.await {
        Ok(Ok(w)) => w,
        Ok(Err(e)) => {
            trail::note(format!("Window: couldn't be made again ({e})"));
            return;
        }
        Err(_) => return,
    };
    webview_crash::set_main_gone(false);
    webview_crash::watch(&w);
    restore_window_place(&w, &app.state::<App>().dir);
    apply_saved_zoom(app, &w);
    if shown == Shown::Hidden {
        rest(&w, true);
        return;
    }
    wait_for_ui().await;
    let _ = w.show();
    if shown == Shown::Minimized {
        let _ = w.minimize();
        return;
    }
    // It was in Big Picture: the new page goes back to it.
    if display::in_big_picture() {
        let _ = w.emit("bigpicture", true);
    }
}

/// Text Size from last time.
fn apply_saved_zoom(app: &AppHandle, w: &tauri::WebviewWindow) {
    let z = app.state::<App>().lib.lock().unwrap().settings.ui.get("ui_scale").and_then(Value::as_f64).filter(|z| (0.5..=2.0).contains(z));
    // Nobody picked a size yet: the default.
    let zoom = window_zoom(z.unwrap_or(TEXT_SIZE_DEFAULT));
    if zoom != 1.0 {
        let _ = w.set_zoom(zoom);
    }
}

/// The main window is out of sight (minimized, or closed to the tray).
static AWAY: AtomicBool = AtomicBool::new(false);

/// Started at sign-in by the clock, set to start in Big Picture mode: it opens with the window.
static TV_LATER: AtomicBool = AtomicBool::new(false);

/// Set by the page once its first real screen is drawn. The window stays hidden until then, so the
/// player never sees the empty first draw being replaced by the real one.
static UI_READY: AtomicBool = AtomicBool::new(false);

/// The start window shows at least this long once it's up, so its logo has time to build.
const SPLASH_MIN: std::time::Duration = std::time::Duration::from_millis(900);

/// The small start window: the logo in the middle of the screen while the launcher gets ready.
fn open_splash(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    // Android shows its own start screen, and the app is one window.
    if cfg!(mobile) {
        return None;
    }
    tauri::WebviewWindowBuilder::new(app, "splash", tauri::WebviewUrl::App("splash.html".into()))
        .title("RecompLauncher")
        .inner_size(420.0, 280.0)
        .resizable(false)
        .decorations(false)
        .center()
        .skip_taskbar(true)
        .focused(false)
        .background_color(tauri::window::Color(11, 18, 32, 255))
        .build()
        .inspect_err(|e| trail::note(format!("Start window: {e}")))
        .ok()
}

/// How long to wait for the page before showing the window anyway (a slow or broken start must
/// still open a window).
const UI_READY_WAIT_MS: u64 = 4000;

#[tauri::command]
fn ui_ready(app: AppHandle) {
    UI_READY.store(true, Ordering::Relaxed);
    launched_while_starting(&app);
}

/// The page drew frames while it was in sight: on Linux, a start by Steam that tried the graphics
/// card keeps it (see sysenv::GpuCheck).
#[tauri::command]
fn ui_drew(st: State<'_, App>) {
    #[cfg(target_os = "linux")]
    sysenv::gpu_drew(&st.dir);
    #[cfg(not(target_os = "linux"))]
    let _ = st;
}

/// An error the window carried on past (a page that couldn't be drawn at start), for the trail:
/// the player's report then says what went wrong.
#[tauri::command]
fn ui_note(text: String) {
    trail::note(format!("Window: {text}"));
}

async fn wait_for_ui() {
    let step = std::time::Duration::from_millis(20);
    let mut waited = 0;
    while !UI_READY.load(Ordering::Relaxed) && waited < UI_READY_WAIT_MS {
        tokio::time::sleep(step).await;
        waited += 20;
    }
}

/// Says why a shortcut didn't start its game, in a window the player closes (shortcutFailed in
/// app.js). The launcher's window opens only then, and its page may still be loading: a message
/// sent before the page listens is lost, and the player sees RecompLauncher open with no reason.
async fn tell_when_ready(app: &AppHandle, msg: String) {
    when_ui_ready(|| {
        let _ = app.emit("shortcut-failed", msg);
    })
    .await;
}

async fn when_ui_ready(then: impl FnOnce()) {
    wait_for_ui().await;
    then();
}
// Whether the last Play came from Big Picture mode, for RECOMPLAUNCHER_MODE.
static BIG_PICTURE: AtomicBool = AtomicBool::new(false);
/// This PC is a handheld (worked out once at start).
pub static HANDHELD: AtomicBool = AtomicBool::new(false);

/// The player's own cover for a game: a copy of their picture in the launcher's covers folder (a
/// new name each time, so the window shows the new one), or None to go back to the usual cover.
/// A missing game found again: its folder is now `path` (moved, or on a drive with a new letter).
/// The folder has to hold the game's program, when the launcher knows which one it is.
#[tauri::command(async)]
fn locate_game(st: State<'_, App>, id: String, path: String) -> Res<Installed> {
    let to = PathBuf::from(&path);
    if !to.is_dir() {
        return Err(Error::Msg("Pick the game's folder.".into()));
    }
    let g = {
        let mut l = st.lib.lock().unwrap();
        let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't in your Library.".into()))?;
        if let Some(exe) = g.exe.as_ref().filter(|e| !e.as_os_str().is_empty() && e.is_relative()) {
            if !to.join(exe).is_file() {
                return Err(Error::Msg(format!("That folder doesn't have {}. Pick the folder {} is in.", exe.display(), g.name)));
            }
        }
        g.path = to;
        g.clone()
    };
    st.save();
    Ok(g)
}

/// Takes a game out of the Library without touching its files. The shortcuts the launcher made
/// for it through the launcher go too: they can't start it any more.
#[tauri::command(async)]
fn forget_game(st: State<'_, App>, id: String) -> Res<()> {
    remove_from_library(&st, &id);
    Ok(())
}

fn remove_from_library(st: &App, id: &str) {
    // Its files are untouched: on a drive that's unplugged now, a shortcut straight to the game
    // works again once it's back.
    leave_library(st, id, true);
}

#[tauri::command(async)]
fn set_cover(st: State<'_, App>, id: String, path: Option<String>, hero: Option<bool>) -> Res<Installed> {
    let dir = st.dir.join("covers");
    let hero = hero.unwrap_or(false);
    let old = {
        let l = st.lib.lock().unwrap();
        let g = l.installed.get(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        if hero { g.hero_file.clone() } else { g.cover_file.clone() }
    };
    let new = match path.filter(|p| !p.trim().is_empty()) {
        Some(p) => {
            let src = PathBuf::from(p);
            let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if !["png", "jpg", "jpeg", "webp", "gif", "bmp"].contains(&ext.as_str()) {
                return Err(Error::Msg("Pick a picture: PNG, JPG, WebP, GIF or BMP.".into()));
            }
            if std::fs::metadata(&src).map(|m| m.len() > 30 * 1024 * 1024).unwrap_or(true) {
                return Err(Error::Msg("That picture is too big (30 MB at most).".into()));
            }
            std::fs::create_dir_all(&dir)?;
            let to = dir.join(format!("{}-{}{}.{ext}", library::folder_name(&id), if hero { "hero-" } else { "" }, now()));
            std::fs::copy(&src, &to)?;
            Some(to)
        }
        None => None,
    };
    if let Some(o) = old.filter(|o| o.starts_with(&dir)) {
        let _ = std::fs::remove_file(o);
    }
    let g = {
        let mut l = st.lib.lock().unwrap();
        let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        if hero {
            g.hero_file = new;
        } else {
            g.cover_file = new;
        }
        g.clone()
    };
    st.save();
    Ok(g)
}

/// Skip the backup being made before an update (it's taking too long); the update goes on.
#[tauri::command]
fn skip_backup() {
    manage::SKIP_BACKUP.store(true, Ordering::Relaxed);
}

/// For the window: is this a handheld, so While Playing settings can show their defaults.
#[tauri::command(async)]
fn is_handheld() -> bool {
    HANDHELD.load(Ordering::Relaxed)
}

fn away(w: &tauri::Window, now: bool) {
    if AWAY.swap(now, Ordering::Relaxed) == now {
        return;
    }
    if let Some(wv) = w.app_handle().get_webview_window(w.label()) {
        rest(&wv, now);
        let _ = wv.emit("away", now);
    }
}

/// Windows Security's App & browser control page, where Smart App Control is turned off.
#[tauri::command(async)]
fn open_app_control() -> Res<()> {
    #[cfg(windows)]
    {
        if tauri_plugin_opener::open_url("windowsdefender://appbrowser", None::<&str>).is_err() {
            let _ = tauri_plugin_opener::open_url("ms-settings:windowsdefender", None::<&str>);
        }
    }
    Ok(())
}

/// Opens a web address or a folder the system's way. On Linux the opener (xdg-open, and the browser
/// or file manager it starts) gets the PC's own environment, not the AppImage's, or it can fail
/// quietly and nothing opens.
pub fn open_thing(app: &AppHandle, target: &str, url: bool) -> Res<()> {
    #[cfg(target_os = "linux")]
    {
        let _ = app;
        // A web address goes through the desktop's own "open this link" service first: it opens
        // the player's default browser, a Flatpak one too, whatever the launcher's surroundings.
        if url {
            let mut g = std::process::Command::new("gdbus");
            g.args(["call", "--session", "--dest", "org.freedesktop.portal.Desktop", "--object-path", "/org/freedesktop/portal/desktop", "--method", "org.freedesktop.portal.OpenURI.OpenURI", "", target, "{}"])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            sysenv::clean_std(&mut g);
            if g.status().map(|s| s.success()).unwrap_or(false) {
                return Ok(());
            }
        }
        let mut c = std::process::Command::new("xdg-open");
        c.arg(target).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        sysenv::clean_std(&mut c);
        let mut child = c.spawn().map_err(|e| Error::Msg(format!("Couldn't open it: {e}")))?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }
    #[cfg(not(target_os = "linux"))]
    {
        use tauri_plugin_opener::OpenerExt;
        if url {
            app.opener().open_url(target, None::<&str>).map_err(|e| Error::Msg(e.to_string()))
        } else {
            app.opener().open_path(target, None::<&str>).map_err(|e| Error::Msg(e.to_string()))
        }
    }
}

#[tauri::command(async)]
fn open_url(app: AppHandle, url: String) -> Res<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(Error::Msg("Not a web address".into()));
    }
    open_thing(&app, &url, true)
}

/// A shortcut asking to play a game whose project added setup options since its setup: the window
/// opens on the game with the question (turn it on, or Not now and play as it is) instead. The
/// same for its first start after the player chose to switch completely to it: the switch (saves,
/// shortcuts, the old version uninstalled) is Play's, in the window.
pub(crate) fn options_first(app: &AppHandle, id: &str) -> bool {
    let st = app.state::<App>();
    let switch = switch_waits(&st.lib.lock().unwrap().settings.ui, id);
    if !switch && new_prepare_options(&st, id).is_empty() {
        return false;
    }
    play_in_window(app, id);
    true
}

/// The window opens on the game's page and presses Play there, which asks what it has to: new
/// setup options, Easy Setup, or Finish the Update.
fn play_in_window(app: &AppHandle, id: &str) {
    *OPTIONS_ASKED.lock().unwrap() = Some(id.to_string());
    show_main(app);
    let _ = app.emit("options-new", id.to_string());
}

/// The player chose to switch completely to `id` when it was installed, and it hasn't started
/// since (the window's switch_completely: {new id: old id}).
fn switch_waits(ui: &Value, id: &str) -> bool {
    ui.get("switch_completely").and_then(|s| s.get(id)).and_then(Value::as_str).is_some_and(|from| !from.is_empty())
}

/// The game a shortcut wanted to play that the window has to ask about first (play_in_window), for
/// a window that opened after the news went out.
static OPTIONS_ASKED: Mutex<Option<String>> = Mutex::new(None);

#[tauri::command(async)]
fn take_options_asked() -> Option<String> {
    OPTIONS_ASKED.lock().unwrap().take()
}

// ---------- the window's size and place, kept for next time ----------

static WINDOW_GEN: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
struct WindowPlace {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    maximized: bool,
}

/// Write the window's size and place a moment after it stops moving (or right away when closing).
fn keep_window_place(w: &tauri::Window, now: bool) {
    let gen = WINDOW_GEN.fetch_add(1, Ordering::Relaxed) + 1;
    let w = w.clone();
    let save = move || {
        if WINDOW_GEN.load(Ordering::Relaxed) != gen && !now {
            return;
        }
        if w.is_fullscreen().unwrap_or(false) || w.is_minimized().unwrap_or(false) || !w.is_visible().unwrap_or(false) {
            return;
        }
        let dir = w.app_handle().state::<App>().dir.clone();
        let file = dir.join("window.json");
        let maximized = w.is_maximized().unwrap_or(false);
        // Maximized: the size it goes back to stays the one kept before.
        let mut place: WindowPlace = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        place.maximized = maximized;
        // But it moves to the screen the window is maximized on: moved there while maximized
        // (Win+Shift+arrow, or dragged), it opens on that screen next time, like any window.
        if maximized {
            if let Ok(Some(screen)) = w.current_monitor() {
                place = normal_place_on(place, &monitor_rect(&screen), screen.work_area());
            }
        }
        if !maximized {
            // Save inner_size rather than outer_size: set_size sets the inner client area, so
            // restoring outer_size grows the window by its frame and title bar on every launch.
            if let (Ok(p), Ok(sz)) = (w.outer_position(), w.inner_size()) {
                place = WindowPlace { x: p.x, y: p.y, w: sz.width, h: sz.height, maximized: false };
            }
        }
        if place.w > 0 {
            let _ = std::fs::write(&file, serde_json::to_vec(&place).unwrap_or_default());
        }
    };
    if now {
        save();
    } else {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(700));
            save();
        });
    }
}

/// Put the window back where it was last time, if that's still on a screen. Otherwise (the first
/// start, or that screen is gone) it stays where it opened, made smaller if it doesn't fit there.
fn restore_window_place(w: &tauri::WebviewWindow, dir: &Path) {
    let kept = std::fs::read(dir.join("window.json")).ok().and_then(|b| serde_json::from_slice::<WindowPlace>(&b).ok());
    let kept = kept.filter(|p| p.w >= 400 && p.h >= 300);
    let place = kept.as_ref().and_then(|p| kept_place_on_a_screen(w, p)).or_else(|| first_place(w));
    if let Some(place) = place {
        // Place first, size second. The window starts on the main screen, and moving it onto a
        // screen with another scale (100% and 150%, say) makes Windows rescale it: a size set
        // before the move grew with it, past the screen, and was kept that way for next time.
        let _ = w.set_position(tauri::PhysicalPosition::new(place.x, place.y));
        let _ = w.set_size(tauri::PhysicalSize::new(place.w, place.h));
    }
    if kept.is_some_and(|p| p.maximized) {
        let _ = w.maximize();
    }
}

/// The kept place fitted to the screen its title bar is on, so it can always be grabbed. None
/// when no screen has it any more.
fn kept_place_on_a_screen(w: &tauri::WebviewWindow, place: &WindowPlace) -> Option<WindowPlace> {
    let monitors = w.available_monitors().ok()?;
    let screen = monitors.iter().find(|m| title_bar_within(place, &monitor_rect(m)))?;
    Some(fit_on_screen(place, screen.work_area()))
}

/// The window as it first opens (the size in tauri.conf.json, centred on the main screen), made
/// to fit when that screen is smaller: 1360x860 at 150% is more than a 1080p laptop shows. None
/// when it fits, so it stays exactly as it opened.
fn first_place(w: &tauri::WebviewWindow) -> Option<WindowPlace> {
    let screen = w.current_monitor().ok().flatten()?;
    let size = w.outer_size().ok()?;
    let area = screen.work_area();
    let fits = size.width <= area.size.width && size.height <= area.size.height;
    if fits {
        return None;
    }
    Some(centred_on_screen(size.width, size.height, area))
}

fn monitor_rect(m: &tauri::Monitor) -> tauri::PhysicalRect<i32, u32> {
    tauri::PhysicalRect { position: *m.position(), size: *m.size() }
}

/// Whether the window's top middle, where the title bar is, is inside the rect.
fn title_bar_within(place: &WindowPlace, rect: &tauri::PhysicalRect<i32, u32>) -> bool {
    let (x, y) = (place.x + place.w as i32 / 2, place.y + 20);
    let (left, top) = (rect.position.x, rect.position.y);
    let right = left + rect.size.width as i32;
    let bottom = top + rect.size.height as i32;
    x >= left && x < right && y >= top && y < bottom
}

/// A window centred on a screen's free area, at most nine tenths of it each way, so it still
/// looks like a window and not like a maximized one.
fn centred_on_screen(w: u32, h: u32, area: &tauri::PhysicalRect<i32, u32>) -> WindowPlace {
    let w = w.min(area.size.width / 10 * 9);
    let h = h.min(area.size.height / 10 * 9);
    let x = area.position.x + ((area.size.width - w) / 2) as i32;
    let y = area.position.y + ((area.size.height - h) / 2) as i32;
    WindowPlace { x, y, w, h, maximized: false }
}

/// The size a maximized window goes back to, kept on the screen it's maximized on: where it was
/// if that's this screen, otherwise centred on it.
fn normal_place_on(place: WindowPlace, screen: &tauri::PhysicalRect<i32, u32>, area: &tauri::PhysicalRect<i32, u32>) -> WindowPlace {
    if title_bar_within(&place, screen) {
        return place;
    }
    WindowPlace { maximized: place.maximized, ..centred_on_screen(place.w, place.h, area) }
}

/// The kept place made to fit a screen's free area (the screen without its taskbar): never
/// bigger than it, and moved in only as far as needed for all of it to show. A size kept by an
/// older launcher can be wider than both screens together, and would come back that way forever.
fn fit_on_screen(place: &WindowPlace, area: &tauri::PhysicalRect<i32, u32>) -> WindowPlace {
    let w = place.w.min(area.size.width);
    let h = place.h.min(area.size.height);
    let right_most = area.position.x + (area.size.width - w) as i32;
    let bottom_most = area.position.y + (area.size.height - h) as i32;
    let x = place.x.clamp(area.position.x, right_most);
    let y = place.y.clamp(area.position.y, bottom_most);
    WindowPlace { x, y, w, h, maximized: place.maximized }
}

fn show_main(app: &AppHandle) {
    app.state::<App>().headless.store(false, Ordering::Relaxed);
    // Its web engine kept dying and it wasn't made again (see webview_crash): the player asks for
    // it now, so one more try.
    if app.get_webview_window("main").is_none() && webview_crash::main_gone() {
        let a = app.clone();
        tauri::async_runtime::spawn(async move { remake_main(&a, Shown::Open).await });
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        let _ = w.show();
        let _ = w.set_focus();
        // Asked for (tray, quick menu, a game closing): it may have kept focus all along, so no
        // focus event says the player came back.
        pads::CAME_BACK.store(true, Ordering::Relaxed);
        discord::send(discord::Msg::Shown(true));
        if AWAY.swap(false, Ordering::Relaxed) {
            rest(&w, false);
            let _ = w.emit("away", false);
        }
        if TV_LATER.swap(false, Ordering::Relaxed) {
            let _ = app.emit("bigpicture", true);
        }
    }
}

/// What a recomplauncher:// link asked for, with a plain catalog id (letters, numbers, dashes):
///   recomplauncher://game/<id>       open the game's page
///   recomplauncher://launch/<id>     ask to start the game
///   recomplauncher://install/<id>    ask to install the game
///   recomplauncher://uninstall/<id>  ask to uninstall the game
/// Only the page opens by itself. The other three are questions: the window asks the player first
/// and does nothing unless they say yes, so a link on a web page can't change their PC alone.
#[derive(Clone, PartialEq, serde::Serialize)]
struct Link {
    action: &'static str,
    id: String,
}

/// The first two parts of a link's path: what it's for, and which game. Anything else in the link
/// is ignored, and any other link is no link at all.
fn link_parts(link: &str) -> Option<(String, String)> {
    let link = link.trim();
    let (scheme, rest) = link.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("recomplauncher") {
        return None;
    }
    let rest = rest.split(['?', '#']).next().unwrap_or("");
    let mut parts = rest.split('/').filter(|p| !p.is_empty());
    let verb = parts.next()?.to_ascii_lowercase();
    let id = parts.next()?;
    (id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then(|| (verb, id.to_string()))
}

/// Any link the launcher understands: the page, or a question about starting, installing or
/// uninstalling.
fn link_target(link: &str) -> Option<Link> {
    let (verb, id) = link_parts(link)?;
    let action = match verb.as_str() {
        "game" => "open",
        "launch" => "launch",
        "install" => "install",
        "uninstall" => "uninstall",
        _ => return None,
    };
    Some(Link { action, id })
}

/// The link that came while the window was still starting: the page takes it once the catalog is
/// in.
static LINK_WAITING: Mutex<Option<Link>> = Mutex::new(None);
/// The last link handled, and when: the same link arriving twice at once (two ways in) acts once.
static LINK_LAST: Mutex<Option<(Link, Instant)>> = Mutex::new(None);

/// A link for the launcher that's running: its window to the front, and the page does the rest.
fn open_link(app: &AppHandle, link: Link) {
    {
        let mut last = LINK_LAST.lock().unwrap();
        if matches!(&*last, Some((l, at)) if *l == link && at.elapsed() < std::time::Duration::from_secs(3)) {
            return;
        }
        *last = Some((link.clone(), Instant::now()));
    }
    trail::note(format!("Link: {} game {}", link.action, link.id));
    show_main(app);
    *LINK_WAITING.lock().unwrap() = Some(link.clone());
    let _ = app.emit("open-game", link);
}

/// The game folders the player's emulators know about, that aren't among their game folders yet.
#[tauri::command(async)]
fn emulator_folders(st: State<'_, App>) -> Vec<emus::Found> {
    // The Flatpak can't read the emulators' settings (they're outside its sandbox): the player adds
    // the folders by hand.
    if flatpak::sandboxed() {
        return vec![];
    }
    let have = st.lib.lock().unwrap().settings.rom_dirs.clone();
    emus::find().into_iter().filter(|f| !have.iter().any(|h| emus::within(&f.path, h))).collect()
}

/// Create Console Folders: a folder for each console inside `dir`, which has to be empty (or hold
/// only console folders made before), and the ROM folders with `dir` added (never twice over a
/// folder already listed). The window saves the list, as it does for every other ROM folder
/// change; `failed` names the folders that couldn't be made.
#[tauri::command(async)]
fn console_folders_make(st: State<'_, App>, dir: String) -> Res<Value> {
    let root = PathBuf::from(&dir);
    if !root.is_absolute() {
        return Err(Error::Msg("Pick folders, not names.".into()));
    }
    roms::console_folders_check(&root, dirs::home_dir().as_deref()).map_err(|e| Error::Msg(e.into()))?;
    let failed = roms::make_console_folders(&root);
    let listed = st.lib.lock().unwrap().settings.rom_dirs.clone();
    let rom_dirs = roms::rom_dirs_with(&listed, &root);
    Ok(json!({ "dir": root, "failed": failed, "rom_dirs": rom_dirs }))
}

/// Whether console folders can be made in each of these folders (roms::console_folders_state),
/// for the window that offers the player's ROM folders.
#[tauri::command(async)]
fn console_folders_targets(folders: Vec<String>) -> Vec<Value> {
    let home = dirs::home_dir();
    folders.into_iter().map(|dir| {
        let state = roms::console_folders_state(Path::new(&dir), home.as_deref());
        json!({ "dir": dir, "state": state })
    }).collect()
}

/// The folder names the scanner reads a console from, for Settings' Console Folder Names window.
#[tauri::command]
fn console_folder_names() -> Vec<Value> {
    // Each console's name too, for when the catalog (which names them in the player's list) isn't loaded.
    let label = |console: &str| ghinfo::CONSOLES.iter().find(|(id, ..)| *id == console).map(|(_, name, _)| *name);
    roms::folder_names().into_iter().map(|(console, name)| json!({ "console": console, "name": name, "label": label(console) })).collect()
}

/// ~/Games/ROMs, made if it isn't there: a ROM folder the Flatpak reads directly (its sandbox
/// allows ~/Games), without the system's picker.
#[tauri::command(async)]
fn games_rom_folder() -> Res<String> {
    let dir = dirs::home_dir().ok_or_else(|| Error::Msg("Couldn't find your home folder.".into()))?.join("Games/ROMs");
    std::fs::create_dir_all(&dir).map_err(|_| Error::Msg("Couldn't create the ROMs folder in Games.".into()))?;
    Ok(dir.to_string_lossy().to_string())
}

/// For the page as it starts: what a link asked for before it was ready, once.
#[tauri::command]
fn take_link() -> Option<Link> {
    LINK_WAITING.lock().unwrap().take()
}

fn play_arg(args: &[String]) -> Option<String> {
    let i = args.iter().position(|a| a == "--play")?;
    args.get(i + 1).cloned().filter(|s| !s.is_empty())
}

/// The launcher's data folder, before Tauri is up (the same place as `app_data_dir`), or the
/// portable one beside the launcher.
fn data_dir_early() -> Option<PathBuf> {
    portable_dir().or_else(|| dirs::data_dir().map(|d| d.join("com.recomplauncher.app")))
}

/// The folder RecompLauncher's program is in.
fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf))
}

/// Installed from the Nix store (the repo's flake, or nixpkgs): the store is read-only and Nix
/// updates it, so the launcher never offers or runs an update itself, like a Flatpak.
pub(crate) fn nix_managed() -> bool {
    cfg!(target_os = "linux") && exe_dir().is_some_and(|d| d.starts_with("/nix/store"))
}

/// Portable mode: a file named `portable` (or `portable.txt`) beside RecompLauncher.exe keeps
/// everything it remembers (library, settings, play time, save backups, covers) in a `data` folder
/// next to it, so it travels with it on a portable drive.
pub(crate) fn portable_dir() -> Option<PathBuf> {
    let d = exe_dir()?;
    (d.join("portable").is_file() || d.join("portable.txt").is_file()).then(|| d.join("data"))
}

/// The drive a path is on, like `E:` (empty when it has none).
fn drive_of(p: &Path) -> String {
    let s = p.to_string_lossy();
    let b = s.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        s[..2].to_ascii_uppercase()
    } else {
        String::new()
    }
}

/// A portable launcher started from a drive with another letter than last time (E: at home, F:
/// at a friend's): every path in its library on that drive moves to the new letter.
fn portable_remap(dir: &Path) {
    let Some(now) = exe_dir().map(|d| drive_of(&d)).filter(|d| !d.is_empty()) else { return };
    let mark = dir.join("portable-drive.txt");
    let was = std::fs::read_to_string(&mark).map(|s| s.trim().to_ascii_uppercase()).unwrap_or_default();
    if was.len() == 2 && was != now {
        let file = dir.join("library.json");
        if let Some(mut v) = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
            remap_drive(&mut v, &was, &now);
            if let Ok(b) = serde_json::to_vec_pretty(&v) {
                let _ = std::fs::write(&file, b);
            }
        }
    }
    let _ = std::fs::write(&mark, &now);
}

fn remap_drive(v: &mut Value, was: &str, now: &str) {
    match v {
        Value::String(s) => {
            // Game names and settings are strings too; two bytes can split a Unicode character.
            if s.get(..2).is_some_and(|drive| drive.eq_ignore_ascii_case(was)) && (s.len() == 2 || matches!(s.as_bytes()[2], b'\\' | b'/')) {
                *s = format!("{now}{}", &s[2..]);
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| remap_drive(x, was, now)),
        Value::Object(o) => o.values_mut().for_each(|x| remap_drive(x, was, now)),
        _ => {}
    }
}

/// Whether this launcher is portable, and where it keeps its data, for Settings.
#[tauri::command(async)]
fn portable_info(st: State<'_, App>) -> Value {
    json!({ "portable": portable_dir().is_some(), "data": st.dir.to_string_lossy() })
}

/// The portable copy made last, so its folder can be opened.
static PORTABLE_MADE: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Make a portable copy of the launcher in `target` (a folder on a portable drive, say): the
/// program, the `portable` file, and everything it remembers except what it can download again.
#[tauri::command(async)]
fn make_portable(st: State<'_, App>, target: String) -> Res<String> {
    let to = PathBuf::from(&target);
    if !to.is_dir() {
        return Err(Error::Msg("That folder isn't there.".into()));
    }
    let to = if std::fs::read_dir(&to).map(|mut r| r.next().is_none()).unwrap_or(false) { to } else { to.join("RecompLauncher") };
    std::fs::create_dir_all(&to)?;
    let exe = std::env::current_exe()?;
    let name = exe.file_name().map(|n| n.to_os_string()).unwrap_or_else(|| "RecompLauncher.exe".into());
    std::fs::copy(&exe, to.join(&name))?;
    std::fs::write(to.join("portable"), "RecompLauncher keeps its data in the data folder next to it while this file is here.\n")?;
    st.save();
    let data = to.join("data");
    fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(to)?;
        for e in std::fs::read_dir(from)?.flatten() {
            let name = e.file_name();
            if from.parent().is_some() && (name == "cache" || name == "EBWebView") {
                continue;
            }
            let (a, b) = (e.path(), to.join(&name));
            if e.file_type()?.is_dir() {
                copy(&a, &b)?;
            } else if !b.exists() {
                std::fs::copy(&a, &b)?;
            }
        }
        Ok(())
    }
    if st.dir != data {
        copy(&st.dir, &data)?;
    }
    let _ = std::fs::write(data.join("portable-drive.txt"), drive_of(&to));
    *PORTABLE_MADE.lock().unwrap() = Some(to.clone());
    Ok(to.to_string_lossy().into())
}

/// A game's "playing" marker: there while it runs, touched every 20 seconds.
fn playing_file(dir: &Path, id: &str) -> PathBuf {
    dir.join("playing").join(library::folder_name(id))
}

/// A marker left by a launcher that was killed (or a session that ended) names a process that's
/// gone: it's cleared rather than trusted. An empty marker (older launchers) is judged by its age.
fn marker_alive(f: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(f) else { return false };
    let Ok(pid) = text.trim().parse::<u32>() else { return true };
    let alive = process_alive(pid);
    if !alive {
        let _ = std::fs::remove_file(f);
    }
    alive
}

fn process_alive(pid: u32) -> bool {
    #[cfg(target_os = "linux")]
    return Path::new(&format!("/proc/{pid}")).exists();
    #[cfg(windows)]
    return win::processes().iter().any(|(p, _)| *p == pid);
    #[allow(unreachable_code)]
    {
        let _ = pid;
        true
    }
}

/// Started with `--play` (a Steam or desktop shortcut): this process stays open until the game
/// closes, so Steam shows the player in the game for the whole session. The work is handed to a
/// second copy (`--handoff`), which either becomes the launcher or passes the game to the one
/// already running; this one only watches the game's marker. Started by Steam on Windows, it also
/// starts the game's program when the launcher asks (see play_host), so Steam's overlay and Steam
/// Input reach the game.
fn wait_for_play(args: &[String]) -> bool {
    let Some(id) = play_arg(args) else { return false };
    if args.iter().any(|a| a == "--handoff") {
        return false;
    }
    let Some(dir) = data_dir_early() else { return false };
    let lib = Library::load(&dir);
    let id = lib.resolve_project_id(&id);
    // One game of several: the recomp's marker is the one written.
    let id = games::split(&id).filter(|(r, _)| !lib.installed.contains_key(&id) && lib.installed.contains_key(*r)).map(|(r, _)| r.to_string()).unwrap_or(id);
    let Ok(exe) = std::env::current_exe() else { return false };
    let pressed = std::time::SystemTime::now();
    let mut rest = sysenv::play_handoff_args(args, &|k| if cfg!(target_os = "linux") { std::env::var(k).ok() } else { None });
    let from_steam = sysenv::from_steam(&|k| std::env::var(k).ok());
    let host = play_host::hosts_game(cfg!(windows), from_steam).then(play_host::listen).flatten();
    if let Some(h) = &host {
        rest.push(h.host().arg());
    }
    if std::process::Command::new(exe).args(&rest).spawn().is_err() {
        return false;
    }
    if let Some(h) = host {
        std::thread::spawn(move || h.serve());
    }
    let file = playing_file(&dir, &id);
    let fresh = |f: &Path| marker_alive(f) && std::fs::metadata(f).ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).map(|e| e.as_secs() < 90).unwrap_or(false);
    // Setting a game up, a cloud save and a Look can come first: up to five minutes.
    let until = std::time::Instant::now() + std::time::Duration::from_secs(300);
    while !fresh(&file) {
        if std::time::Instant::now() > until || cancelled_since(&dir, &id, pressed) {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
    while fresh(&file) {
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
    true
}

/// The single-instance plugin, on the Flatpak's own D-Bus name when the launcher runs as one.
#[cfg(desktop)]
fn single_instance<R: tauri::Runtime>() -> tauri_plugin_single_instance::Builder<R> {
    let b = tauri_plugin_single_instance::Builder::new();
    #[cfg(target_os = "linux")]
    if flatpak::sandboxed() {
        if let Ok(id) = std::env::var("FLATPAK_ID") {
            return b.dbus_id(id);
        }
    }
    b
}

/// Second launches that came while the launcher was still starting, before its state was made:
/// Windows hands one over while it makes the window, before setup has run. Handled once the
/// page is ready.
#[cfg(desktop)]
static LAUNCHED_WHILE_STARTING: Mutex<Vec<Vec<String>>> = Mutex::new(Vec::new());

/// Keeps a second launch for later when the launcher's state isn't made yet (`managed` false):
/// everything it does needs it. True when kept.
#[cfg(desktop)]
fn kept_for_later(managed: bool, argv: &[String]) -> bool {
    if managed {
        return false;
    }
    LAUNCHED_WHILE_STARTING.lock().unwrap().push(argv.to_vec());
    true
}

/// A second launch (a shortcut, a Steam entry, a game link) hands its job to the launcher already
/// running.
#[cfg(desktop)]
fn second_launch(app: &AppHandle, argv: Vec<String>) {
    // `--quit` (from the installer and uninstaller): the one running closes, wherever it is.
    if argv.iter().any(|a| a == "--quit") {
        app.exit(0);
        return;
    }
    let managed = app.try_state::<App>().is_some();
    if kept_for_later(managed, &argv) {
        return;
    }
    match play_arg(&argv) {
        // A game link from the website, clicked while the launcher is open (or by the clock).
        _ if argv.iter().skip(1).any(|a| a.to_ascii_lowercase().starts_with("recomplauncher:")) => {
            if let Some(link) = argv.iter().skip(1).find_map(|a| link_target(a)) {
                open_link(app, link);
            } else {
                show_main(app);
            }
        }
        Some(id) => {
            let id = app.state::<App>().lib.lock().unwrap().resolve_project_id(&id);
            let from = PlayFrom::handoff(&argv);
            tauri::async_runtime::spawn(play_shortcut(app.clone(), id, from));
        }
        None => {
            show_main(app);
            if argv.iter().any(|a| a == "--bigpicture") {
                // The game a shortcut starts from now on follows it, without waiting for the page.
                launcher_in_tv(true);
                let _ = app.emit("bigpicture", true);
            }
        }
    }
}

/// The second launches kept while the launcher was starting, handled now that its page is ready,
/// or once the wait for it is over (a page that never says so). Each is handled once: the first of
/// the two takes them all.
#[cfg(desktop)]
fn launched_while_starting(app: &AppHandle) {
    handle_kept(|argv| second_launch(app, argv));
}

/// Takes the kept second launches and hands each to `handle`.
#[cfg(desktop)]
fn handle_kept(mut handle: impl FnMut(Vec<String>)) {
    let waiting = std::mem::take(&mut *LAUNCHED_WHILE_STARTING.lock().unwrap());
    for argv in waiting {
        handle(argv);
    }
}

/// A phone never starts a second copy of the launcher.
#[cfg(mobile)]
fn launched_while_starting(_app: &AppHandle) {}

/// Tells the page which system it runs on before any of its own scripts run: `ui/droid.js` hides
/// the desktop view on Android from the first frame. It's the answer the page gets again with the
/// rest of the state (`os`). The page can't go by the web view's own name: WebKitGTK on a Linux
/// handheld (a ROG Ally, a Legion Go) calls itself "Linux; like Android 4.4", and the desktop view
/// was hidden there as on a phone (#708).
fn page_os() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("page-os").js_init_script(page_os_script(assets::os_now())).build()
}

fn page_os_script(os: &str) -> String {
    format!("Object.defineProperty(window, '__RL_OS__', {{ value: '{os}' }});")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything uses TLS: a player's OPENSSL_ia32cap can stop aws-lc, and the launcher with it.
    crypto_start::start_aws_lc();
    // First, before any thread starts: the test control token leaves the environment here, so
    // games and tools the launcher starts never see it.
    test_control::take_from_env();
    #[cfg(windows)]
    say_why_it_stopped();
    #[cfg(not(windows))]
    note_panics();
    #[cfg(target_os = "linux")]
    sysenv::prepare_start(data_dir_early());
    #[cfg(target_os = "linux")]
    flatpak::name_windows_after_app();
    if wait_for_play(&std::env::args().collect::<Vec<_>>()) {
        return;
    }
    // Keep what the session's bursts leave in the allocator's arenas from staying (on Linux).
    sysenv::tune_allocator();
    let builder = tauri::Builder::default().plugin(page_os());
    // Test control only: keep errors from the page's first scripts (test_control/early.js).
    let builder = match test_control::early_plugin() {
        Some(p) => builder.plugin(p),
        None => builder,
    };
    // Android: installing, opening and uninstalling the games through Android, and the window (android.rs).
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::plugin()).plugin(android::screen_plugin());
    // Desktop only: a phone never starts a second copy of the launcher.
    #[cfg(desktop)]
    let builder = builder
        // A second launch (a shortcut, a Steam entry) hands its job to the launcher already running.
        // `--quit` (from the installer and uninstaller): the one running closes, wherever it is.
        // On D-Bus as the app id, not the Tauri identifier: a Flatpak may only own names under its
        // own id, so a second copy would start instead of handing over.
        .plugin(single_instance().callback(|app, argv, _cwd| second_launch(app, argv)).build())
        // F12 screenshots and the quick menu while a game runs (ingame.rs).
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());
    builder
        .on_window_event(|w, ev| {
            if w.label() != "main" {
                return;
            }
            match ev {
                // Close to tray hides the window only when the tray can bring it back.
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    let app = w.app_handle();
                    let background = app.state::<App>().lib.lock().unwrap().settings.close_to_tray;
                    api.prevent_close();
                    if background && app.tray_by_id("main").is_some() && w.hide().is_ok() {
                        away(w, true);
                        discord::send(discord::Msg::Shown(false));
                        tray::hid(app);
                        let jobs = SETUP_STATUS.lock().unwrap().clone();
                        if let Some(m) = jobs.as_ref() {
                            if !m.is_empty() {
                                let count = m.len();
                                let msg = if count == 1 {
                                    let (id, ev) = m.iter().next().unwrap();
                                    let pct = (ev.pct * 100.0).round() as u32;
                                    let name = app.state::<App>().lib.lock().unwrap().installed.get(id.as_str()).map(|g| g.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| id.clone());
                                    format!("{name} is still setting up ({pct}%). RecompLauncher keeps going in the tray.")
                                } else {
                                    format!("{count} recomps are still setting up. RecompLauncher keeps going in the tray.")
                                };
                                let _ = tauri_plugin_notification::NotificationExt::notification(app)
                                    .builder()
                                    .title("RecompLauncher")
                                    .body(msg)
                                    .show();
                            }
                        }
                    } else {
                        // Closing for real: the whole launcher goes. The hidden quick-menu window
                        // would otherwise keep it running with no window, and opening it again
                        // would find nothing to show.
                        app.exit(0);
                    }
                }
                tauri::WindowEvent::Focused(f) => {
                    pads::FOCUSED.store(*f, Ordering::Relaxed);
                    if *f {
                        // Switching to the launcher during a game gives it the controller again.
                        pads::CAME_BACK.store(true, Ordering::Relaxed);
                        away(w, false);
                        // However the window came back, a focused window is one the player sees.
                        discord::send(discord::Msg::Shown(true));
                    }
                }
                tauri::WindowEvent::Resized(_) => {
                    let hidden = w.is_minimized().unwrap_or(false) || !w.is_visible().unwrap_or(true);
                    away(w, hidden);
                    // Minimized isn't being used: Discord shows the launcher only while it's open.
                    discord::send(discord::Msg::Shown(!hidden));
                    keep_window_place(w, false);
                }
                tauri::WindowEvent::Moved(_) => keep_window_place(w, false),
                _ => {}
            }
        })
        // recomplauncher:// links from the website.
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        // Pictures through the disk cache: rlimg://<address>. One a mod store's plugin named comes with
        // ?stay (app.js modMedia): only its own address was checked against the plugin's sites, so a
        // redirect isn't followed.
        .register_asynchronous_uri_scheme_protocol("rlimg", |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            let raw = req.uri().path().trim_start_matches('/').to_string();
            let stay = req.uri().query() == Some("stay");
            tauri::async_runtime::spawn(async move {
                let st = app.state::<App>();
                let url = media::decode(&raw);
                let http = if stay { net::hop_client() } else { &st.http };
                let resp = match media::get(http, &st.dir.join("cache/img"), &url).await {
                    Some(b) => tauri::http::Response::builder()
                        .header("Content-Type", media::mime(&b))
                        .header("Cache-Control", "max-age=31536000")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(b),
                    None => tauri::http::Response::builder().status(404).body(Vec::new()),
                };
                responder.respond(resp.unwrap_or_else(|_| tauri::http::Response::new(Vec::new())));
            });
        })
        // Plugins' pages and files: rlplug://localhost/<plugin>/<file> (see plugins.rs).
        .register_uri_scheme_protocol("rlplug", |ctx, req| {
            let st = ctx.app_handle().state::<App>();
            plugins::serve(&st.dir, req.uri().path())
        })
        .setup(|app| {
            // Asked to close, and none was running: nothing to do.
            if std::env::args().any(|a| a == "--quit") {
                std::process::exit(0);
            }
            let portable = portable_dir();
            let dir = match &portable {
                Some(d) => d.clone(),
                None => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&dir)?;
            if portable.is_some() {
                portable_remap(&dir);
            }
            trail::start(&dir);
            // Linux: before anything gives the main loop a turn, so the window's page never sees
            // WebKitGTK's own controller reading (see webkit_pads).
            #[cfg(target_os = "linux")]
            if let Some(w) = app.get_webview_window("main") {
                webkit_pads::leave_to_sdl(&w);
            }
            #[cfg(target_os = "linux")]
            if let Some(note) = sysenv::graphics_note() {
                trail::note(note);
            }
            update_check_last(&dir);
            #[cfg(target_os = "linux")]
            if let Some(image) = std::env::var_os("APPIMAGE") {
                appimage_update::clean_stale(Path::new(&image));
            }
            // Downloads slow down while a game is running (if the player wants that).
            {
                let h = app.handle().clone();
                install::playing_probe(move || h.try_state::<App>().map(|s| !s.running.lock().unwrap().is_empty()).unwrap_or(false));
            }
            // Started by a link: the page opens that game, and asks about the rest, once it's ready.
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let first = app.deep_link().get_current().ok().flatten().into_iter().flatten().map(|u| u.to_string())
                    .chain(std::env::args().skip(1))
                    .find_map(|a| link_target(&a));
                if let Some(link) = first {
                    trail::note(format!("Link: started to {} game {}", link.action, link.id));
                    *LINK_WAITING.lock().unwrap() = Some(link.clone());
                    *LINK_LAST.lock().unwrap() = Some((link, Instant::now()));
                }
                // A Mac hands links to the running launcher this way.
                let h = app.handle().clone();
                app.deep_link().on_open_url(move |ev| {
                    if let Some(link) = ev.urls().iter().find_map(|u| link_target(u.as_str())) {
                        open_link(&h, link);
                    }
                });
                // Windows (a portable copy too) and Linux (an AppImage, the .deb, a build of its
                // own) tell the system about the links each time, with the link passed along.
                #[cfg(any(windows, target_os = "linux"))]
                {
                    let h = app.handle().clone();
                    std::thread::spawn(move || {
                        if let Err(e) = h.deep_link().register_all() {
                            trail::note(format!("Link: couldn't register recomplauncher:// ({e})"));
                        }
                    });
                }
            }
            net::init(app.handle());
            let _ = ON_UNSAVED.set(on_unsaved);
            net::on_back(back_online);
            // While Offline, the site is asked again once its rest is over (five minutes at most,
            // 15 to 20 seconds when it couldn't connect at all), so the mark clears by itself
            // within seconds of the site, or the connection, being back.
            {
                let app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        tokio::time::sleep(std::time::Duration::from_secs(10)).await;
                        if net::offline() {
                            let http = app.state::<App>().http.clone();
                            net::probe(&http).await;
                        }
                    }
                });
            }
            proton::set_data(&dir);
            // The files an update moved aside (they were in use while it copied).
            #[cfg(windows)]
            if let Some(d) = exe_dir() {
                for f in ["recomplauncher.exe.old", "WebView2Loader.dll.old"] {
                    let _ = std::fs::remove_file(d.join(f));
                }
            }
            // The player's proxy (Settings → Networking): off, the system's, or their own.
            {
                let l = Library::load(&dir);
                let pass = secret::open(&l.settings.proxy_pass).unwrap_or_default();
                if let Err(e) = net::set_proxy(&l.settings.proxy, &l.settings.proxy_url, &l.settings.proxy_user, &pass) {
                    trail::note(format!("Proxy setting not used: {e}"));
                }
                // Hide the Site's Name (Settings → Networking): Automatic, Always or Never.
                ech::set_mode(&l.settings.hide_name);
            }
            let http = net::client_builder().build()?;
            #[allow(unused_mut)]
            let mut lib = Library::load(&dir);
            // An update the launcher was closed in the middle of: finished, or undone, before
            // anything can start its game.
            for g in lib.installed.values() {
                if let Some(what) = swap::recover(&g.path, Some(g)) {
                    trail::note(format!("Update {}: {what}", g.id));
                }
            }
            flatpak::forget_old_unpacked();
            if art::trim_saved_logos(&dir, &mut lib) {
                let _ = lib.save(&dir);
            }
            // Save copies in the player's own folder, when they picked one, else beside each game in
            // its library. Copies kept in the launcher's folder before go there (once: they're
            // moved), and any made beside a game while the player's folder was away go to it.
            saves::set_root(lib.settings.save_dir.clone());
            ingame::set_shots_root(lib.settings.screenshots_dir.clone());
            library::set_libraries(lib.settings.all_libraries());
            {
                let d = dir.clone();
                let installed: Vec<Installed> = lib.installed.values().cloned().collect();
                std::thread::spawn(move || saves::gather(&d, &installed));
            }
            // On Linux, Windows-only recomps play through Proton once Proton is found: turned on
            // for the player the first time (they can turn it off in Settings → General).
            #[cfg(target_os = "linux")]
            if !lib.settings.proton_auto {
                lib.settings.proton_auto = true;
                if !lib.settings.proton && proton::runner().is_some() {
                    lib.settings.proton = true;
                    trail::note("Proton found: Windows recomps play through it");
                }
                let _ = lib.save(&dir);
            }
            // Start with your PC follows the system's own startup list: the player may have turned
            // it off (or on) there since.
            let at_login = autostart::refresh(lib.settings.start_at_login, &dir);
            if at_login != lib.settings.start_at_login {
                lib.settings.start_at_login = at_login;
                let _ = lib.save(&dir);
            }
            // Big Picture at start only once setup is done: the first-run setup is always in a window.
            let tv = launcher_starts_in_tv(&std::env::args().collect::<Vec<_>>(), lib.settings.start_in_tv, lib.settings.setup_done);
            // ReShade left in a game's folder by a start that didn't finish (the launcher closed
            // while the game ran): taken away now.
            {
                let (d, ids): (PathBuf, Vec<String>) = (dir.clone(), lib.installed.keys().cloned().collect());
                std::thread::spawn(move || {
                    ids.iter().for_each(|id| looks::tidy(&d, id));
                    // Mod downloads left from last time (a version that was never picked).
                    let _ = std::fs::remove_dir_all(d.join("cache/gamebanana"));
                });
            }
            // A plugin update cut off by the launcher closing: the old version is put back before the
            // window asks which plugins there are.
            plugins::restore_aside(&dir);
            saves::use_chosen_device(&lib.settings.ui);
            let play = play_arg(&std::env::args().collect::<Vec<_>>()).map(|id| lib.resolve_project_id(&id));
            app.manage(App {
                dir,
                http,
                lib: Mutex::new(lib),
                jobs: Mutex::default(),
                running: Mutex::default(),
                pids: Mutex::default(),
                started: Mutex::default(),
                download_slot: Arc::new(tokio::sync::Semaphore::new(1)),
                moving: Mutex::default(),
                uninstalling: Mutex::default(),
                overlay_open: AtomicBool::new(false),
                looked: Mutex::new(HashSet::new()),
                headless: AtomicBool::new(play.is_some()),
                saving: SaveState::default(),
            });
            // Achievements: what the website said about this account last time.
            ach::init(&app.state::<App>().dir);
            // ...and whatever an earlier run couldn't send goes now.
            ach::sync_at_start(app.handle());
            #[cfg(windows)]
            watch_outside(app.handle().clone());
            if let Some(w) = app.get_webview_window("main") {
                apply_saved_zoom(app.handle(), &w);
                webview_crash::watch(&w);
            }
            // Linux: scrolling eases like the rest of the desktop does, instead of jumping a notch
            // at a time.
            #[cfg(target_os = "linux")]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.with_webview(|wv| {
                    use webkit2gtk::{SettingsExt, WebViewExt};
                    if let Some(s) = wv.inner().settings() {
                        s.set_enable_smooth_scrolling(true);
                    }
                });
            }
            // The games running keep their "playing" markers fresh (see wait_for_play); old ones
            // from a launcher that didn't close cleanly are cleared.
            {
                let a = app.handle().clone();
                let _ = std::fs::remove_dir_all(app.state::<App>().dir.join("playing"));
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_secs(20));
                    let st = a.state::<App>();
                    let ids: Vec<String> = st.running.lock().unwrap().keys().cloned().collect();
                    for id in ids {
                        let f = playing_file(&st.dir, &id);
                        if let Ok(fh) = std::fs::OpenOptions::new().append(true).open(&f) {
                            let _ = fh.set_modified(std::time::SystemTime::now());
                        }
                    }
                });
            }
            // NVIDIA DLSS: when recomplauncher.com names a newer version than the one kept, it's
            // downloaded in the background. Games get it at their next setup or launch, never
            // in the middle of play.
            {
                let a = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                    let st = a.state::<App>();
                    if dlss::current(&st.dir).is_some() && dlss::applies(&st.dir) {
                        let _ = dlss::ensure(&st.http, &st.dir, &|_, _| {}).await;
                    }
                });
            }
            // Is this a handheld (ROG Ally, Legion Go, Steam Deck...)? Some settings default from it.
            {
                let d = app.state::<App>().dir.clone();
                std::thread::spawn(move || {
                    let pc = usage::pc_info(&d);
                    HANDHELD.store(shortcuts::is_handheld(&pc.cpu), Ordering::Relaxed);
                });
            }
            pads::STICK.store(app.state::<App>().lib.lock().unwrap().settings.pad_stick, Ordering::Relaxed);
            pads::start(app.handle().clone());
            if let Err(e) = tray::start(app.handle()) {
                eprintln!("No tray icon: {e}");
            }
            // Games sent from the website, while signed in.
            cloud::watch_inbox(app.handle().clone());
            // Settings → Keep Steam in Sync: written whenever Steam is found closed.
            steam_sync::start(app.handle().clone());
            // A new RecompLauncher: the window looks as it opens; after that, every six hours or so
            // while it runs (it may stay by the clock). A push brings news of a new build sooner.
            {
                let h = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let mut told = String::new();
                    loop {
                        clock::wait(net::spread(LAUNCHER_CHECK_EVERY, 0.1)).await;
                        let st = h.state::<App>();
                        if let Some(v) = newer_launcher(&st, 0, false).await {
                            let ver = str_of(&v, "version").to_string();
                            if ver != told {
                                told = ver.clone();
                                let hidden = h.get_webview_window("main").map(|w| !w.is_visible().unwrap_or(true)).unwrap_or(true);
                                if hidden {
                                    ingame::notify(&h, &format!("RecompLauncher {ver} is out"), "Open RecompLauncher to update.");
                                }
                                let _ = h.emit("launcher-update", v);
                            }
                        }
                    }
                });
            }
            // The list, every half hour or so while it runs: the window only asks for it as it
            // opens, so a launcher left open showed game updates hours after the website (#427).
            // An unchanged list is a few bytes (its ETag). The window checks for updates when the
            // approved releases changed.
            {
                let h = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    // The plugin list once at start too, so a new install gets the list (and its
                    // default plugins) without waiting half an hour.
                    if h.state::<App>().lib.lock().unwrap().settings.check_updates {
                        get_plugins::in_background(&h).await;
                    }
                    loop {
                        clock::wait(net::spread(CATALOG_CHECK_EVERY, 0.2)).await;
                        if !h.state::<App>().lib.lock().unwrap().settings.check_updates {
                            continue;
                        }
                        catalog_in_background(&h).await;
                    }
                });
            }
            // A new build or a recomp's release, pushed by the website the moment it's out.
            push::start(app.handle().clone());
            // Test control, for testing a build with an agent (off unless asked for: see
            // test_control). Not for a game's shortcut start, which has no window to drive.
            if play.is_none() {
                test_control::start(app.handle());
            }
            // Discord: "RecompLauncher" while the launcher's window is open and no game runs.
            if g_discord(&app.state::<App>()) {
                discord_idle(&app.state::<App>(), true);
            }
            // Games set up by an older launcher keep counting as set up: their fingerprints are
            // rewritten as v2 before anyone presses Play.
            {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    let st = h.state::<App>();
                    upgrade_setups(&st);
                });
            }
            // Sessions the launcher didn't see to the end (it closed or crashed before their saves
            // were copied) are finished first, then save copies that didn't reach the cloud.
            {
                let h = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    cloud::finish_open_sessions(&h).await;
                    cloud::upload_pending(&h).await;
                });
            }
            // Covers and backgrounds the player picked, wherever the launcher keeps its data (the
            // portable data folder too, which the usual app data rule doesn't reach).
            {
                let covers = app.state::<App>().dir.join("covers");
                let _ = std::fs::create_dir_all(&covers);
                let _ = app.asset_protocol_scope().allow_directory(&covers, true);
            }
            let handle = app.handle().clone();
            match play {
                Some(id) => {
                    // The copy Steam started (Windows) starts the program here too: one way for
                    // both. Steam's launch context is this process's own, so it isn't taken from
                    // the handoff.
                    let from = PlayFrom { steam: None, host: play_host::Host::from_args(&std::env::args().collect::<Vec<_>>()) };
                    tauri::async_runtime::spawn(play_shortcut(handle, id, from));
                }
                None => {
                    if let Some(w) = app.get_webview_window("main") {
                        restore_window_place(&w, &app.state::<App>().dir);
                    }
                    // Started at sign-in (Settings → Start with your PC): the window waits by the
                    // clock until it's opened from there. With no tray icon to open it from, it
                    // shows as usual.
                    let at_login = std::env::args().any(|a| a == autostart::ARG) && app.tray_by_id("main").is_some();
                    if at_login {
                        TV_LATER.store(tv, Ordering::Relaxed);
                        discord::send(discord::Msg::Shown(false));
                        if let Some(w) = app.get_webview_window("main") {
                            away(&w.as_ref().window(), true);
                        }
                        return Ok(());
                    }
                    let monitor_id = app.state::<App>().lib.lock().unwrap().settings.tv_monitor.clone();
                    // While the window gets ready: a small one in the middle of the screen with the
                    // logo. Big Picture mode has its own start animation, so not there.
                    let splash = if tv { None } else { open_splash(app.handle()) };
                    let opened = Instant::now();
                    tauri::async_runtime::spawn(async move {
                        wait_for_ui().await;
                        // A page that never said it was ready: the second launches kept while it
                        // started are handled now instead.
                        launched_while_starting(&handle);
                        let Some(w) = handle.get_webview_window("main") else {
                            if let Some(s) = &splash {
                                webview_end::close(s);
                            }
                            return;
                        };
                        if tv {
                            match display::prepare_tv_mode(&handle, Some(monitor_id)) {
                                Ok(_) => {}
                                Err(e) => trail::note(format!("Big Picture startup aborted: {e}")),
                            }
                        }
                        // Long enough for the logo to read, never longer than the window takes.
                        if let Some(rest) = splash.as_ref().and_then(|_| SPLASH_MIN.checked_sub(opened.elapsed())) {
                            tokio::time::sleep(rest).await;
                        }
                        #[cfg(target_os = "linux")]
                        sysenv::gpu_check_shown(&handle.state::<App>().dir);
                        let _ = w.show();
                        discord::send(discord::Msg::Shown(true));
                        // Sized while it was still hidden, it counted as out of sight: shown now.
                        if AWAY.swap(false, Ordering::Relaxed) {
                            rest(&w, false);
                            let _ = w.emit("away", false);
                        }
                        if let Some(s) = splash {
                            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
                            webview_end::close(&s);
                        }
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_wait::starting_info, start_wait::starting_cancel, take_link, ui_ready, ui_drew, ui_note, pause, android_sync, android_files_access, android_ask_files_access, android_back, android_orientation, android_edges, android_insets, android_device, android_second, android_haptic, android_to_back, android_played, android_apps, android_add_app, android_install_allowed, download_limits,
            emulator_folders,
            games_rom_folder,
            console_folders_make,
            console_folders_targets,
            console_folder_names,
            android_copies,
            android_cloud_saves,
            android_log,
            add_github,
            github_lookup,
            github_art,
            update_mine,
            release_builds,
            troubleshoot,
            unblock_game,
            clean_start_next,
            look_reset_route,
            plugins::plugin_inspect,
            plugins::plugin_install,
            plugins::plugin_list,
            get_plugins::plugin_catalog,
            get_plugins::plugin_catalog_refresh,
            get_plugins::plugin_pages_open,
            get_plugins::plugin_get,
            plugins::plugin_enable,
            plugins::plugin_all_off,
            plugins::plugin_uninstall,
            plugins::plugin_allow_site,
            plugins::plugin_forget_site,
            plugins::plugin_fetch,
            plugins::plugin_store_get,
            plugins::plugin_store_set,
            plugins::plugin_library,
            plugins::plugin_add_folder,
            plugins::plugin_install_zip,
            plugins::plugin_game_files,
            locate_game,
            forget_game,
            remove_github,
            take_options_asked,
            get_state, get_catalog, pc_list, get_releases, net_state, check_updates, launcher_update, install, cancel, uninstall, play, stop, set_exe, forget_program, set_setup_mode, open_folder, open_setup_log,
            save_settings, set_start_at_login, list_monitors, prepare_tv_mode, leave_tv_mode, open_url, libraries, move_game, game_sizes, game_size, backups, backup_now, restore_backup, pc_check, set_ui_scale, update_retry, install_jobs, ge_proton_install, proton_now, repo_readme, install_vcredist, scan_roms, rom_matches, copy_files,
            desktop_shortcut, move_shortcuts, take_play_time, refresh_shortcut_art, open_app_control, fs_paste, portable_info, make_portable, add_to_steam, launcher_to_steam, steam_sync::steam_sync_now, steam_sync::steam_sync_state, steam_sync::steam_remove_all, recent_log, screenshots, open_shots, overlay_action, overlay_state, is_handheld, skip_backup, set_cover, art::art_source, art::backdrop_pick, art::art_open, art::art_save, art::art_search, art::art_for, launchbox::launchbox_find, launchbox::launchbox_search, launchbox::launchbox_pictures, all_screenshots, delete_screenshot,
            copy_screenshot, show_screenshot, screenshots_set_root, controllers, pads_window_off, pad_right_stick, prefetch_images, versions, build_check, news, game_info, mods_state,
            mod_install, mod_remove, open_mods, send_report, beta_feedback, logs_zip::export_logs, game_programs, start_with_programs, game_root, update_launcher, resume_game, game_setup, set_game_copy, free_up_space, set_update_copy, set_game_setting, set_game_slider, set_game_binding, reset_game_bindings, usage::report_preview, usage::my_reports, usage::report_reply, usage::review_delete,
            recomp_games, adopt::move_listing, update_info, set_proxy, umu_repair, dlss_fetch, dlss_set, dlss_state, dlss_remove, cloud::library_pull, cloud::library_push, cloud::playtime_push, cloud::playtime_pull, cloud::playtime_reset, cloud::spons_mine, cloud::spons_seen, cloud::home_layout, cloud::announce, cloud::ultra_supporters, cloud::saves_open_backups, game_action, setup_copy, setup_cancel, setup_status, setup_begin, setup_end, setup_window_copy, setup_input_set, setup_key_remove, setup_inputs_run, game_support, set_game_options,
            set_prepare_opts,
            edition_pick,
            convert_plan,
            convert_copy,
            convert_cancel, looks_info, set_look, look_picture, ui_data,
            reset_settings, tray::tray_words, tray::quit_launcher, ach::ach_access, ach::ach_status, ach::ach_apply, ach::ach_profile, prof::prof_card, prof::prof_board, prof::prof_places, prof::prof_locker, prof::prof_change, prof::prof_picture, prof::prof_report, ach::ach_games, ach::ach_board, ach::ach_game_web, ach::ach_report, ach::ach_tracker_get, ach::ach_game, ach::ach_send_now, ach::ach_set_disc, ach::ach_set_folder, ach::ach_sound, ach::ach_log, ach::ach_peek, ach::ach_rule, ach::ach_reset, ach::ach_reset_game, ach::ach_test_toast, ach::ach_toast_take, ach::ach_toast_done, cloud::account_start, cloud::account_poll, cloud::account_cancel, cloud::account_state, cloud::account_signout,
            cloud::saves_check, saves_pull_pack, cloud::saves_pick, cloud::saves_play_without_cloud, cloud::saves_cloud, cloud::saves_cloud_follow_all, download_history, report_counts, play_reports, want_count, cloud::saves_info, cloud::saves_status, cloud::saves_peek, cloud::saves_upload_now, cloud::cloud_retry, cloud::saves_overview, cloud::saves_backup, cloud::saves_restore, cloud::saves_cloud_delete, cloud::saves_share, cloud::saves_switch, cloud::saves_set_place, cloud::saves_set_override, cloud::saves_add_place, cloud::saves_remove_place, cloud::saves_open, saves_set_root, saves_open_root, missing_files, missing_made, dll_check, dll_aside, gpu_choice, prefer_fast_gpu, copy_check, wine_tools, deck_scores, shown_scores, team_notes, trending, ig_info, ig_view, usage::pc_specs, system_requirements, install_room, usage::recomp_request,
            adopt::adopt_scan, adopt::migrate_scan, adopt::migrate_pick, adopt::adopt_pick, adopt::adopt_add, adopt::adopt_check, adopt::set_project, usage::usage_hello, usage::usage_event, usage::data_ids, usage::reset_ids, ping::usage_open, ping::usage_mode, usage::run_report, cloud::inbox, cloud::inbox_done, cloud::betas, cloud::beta_join, cloud::beta_leave, launcher_notes, scan_info, devtools::dev_add, devtools::add_any, devtools::dev_check, devtools::dev_starter, fs_places, fs_list, fs_extract, gb_install
        ])
        .build(tauri::generate_context!())
        .expect("RecompLauncher couldn't start")
        .run(|app, ev| {
            match ev {
                #[cfg(target_os = "macos")]
                // Dock and Finder must restore the main window even if a helper window is visible.
                tauri::RunEvent::Reopen { .. } => show_main(app),
                // No window left because the main one's web engine died: the launcher goes on (the
                // window is being made again, or the tray brings it back). A real way out has a code.
                tauri::RunEvent::ExitRequested { code: None, api, .. } if webview_crash::main_gone() => api.prevent_exit(),
                // Every way out (the window, the tray's Quit, --quit) asks here first. An update still
                // on its way then leaves the launcher closed (see update_launcher).
                tauri::RunEvent::ExitRequested { .. } => update_launch::note_quitting(),
                tauri::RunEvent::Exit => {
                    stop_setups();
                    // A library that couldn't be saved gets one more try, or what changed since is lost.
                    let st = app.state::<App>();
                    if !st.unsaved_notice().is_null() {
                        let _ = st.try_save();
                    }
                    pads::stop();
                    ping::close(app);
                    // Last, so the window shows until the launcher is really going.
                    webview_end::end_all(app);
                }
                _ => {}
            }
        });
}

#[cfg(all(test, desktop))]
mod second_launch_tests {
    use super::*;

    // Not through Tauri's mock app: its code needs Common Controls v6, which only the launcher's
    // own program gets (tauri-build links the Windows manifest into binaries, not test programs),
    // so on Windows the test program wouldn't start.
    // The kept launches are one list for the whole test program: one test at a time uses it.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

    fn launch(game: &str) -> Vec<String> {
        vec!["recomplauncher".to_string(), "--play".to_string(), game.to_string()]
    }

    /// What `handle_kept` hands over, in order.
    fn handled() -> Vec<Vec<String>> {
        let mut got = Vec::new();
        handle_kept(|argv| got.push(argv));
        got
    }

    #[test]
    fn a_second_launch_before_the_launchers_state_is_made_waits_for_the_page() {
        let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
        let argv = launch("some-game");
        assert!(kept_for_later(false, &argv));
        assert_eq!(std::mem::take(&mut *LAUNCHED_WHILE_STARTING.lock().unwrap()), vec![argv]);
    }

    #[test]
    fn kept_launches_are_handled_once_when_the_page_is_ready_and_the_fallback_finds_none() {
        let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
        assert!(kept_for_later(false, &launch("a")));
        assert!(kept_for_later(false, &launch("b")));
        // The page says it's ready.
        assert_eq!(handled(), vec![launch("a"), launch("b")]);
        // The wait for the page ends after it: nothing is handled twice.
        assert!(handled().is_empty());
    }

    #[test]
    fn kept_launches_are_handled_once_by_the_fallback_when_the_page_never_says_its_ready() {
        let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
        assert!(kept_for_later(false, &launch("a")));
        // The wait for the page ends.
        assert_eq!(handled(), vec![launch("a")]);
        // The page says it's ready late: nothing is handled twice.
        assert!(handled().is_empty());
    }

    #[test]
    fn a_launch_kept_between_the_page_and_the_fallback_is_handled_by_the_fallback() {
        let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
        assert!(kept_for_later(false, &launch("a")));
        assert_eq!(handled(), vec![launch("a")]);
        assert!(kept_for_later(false, &launch("b")));
        assert_eq!(handled(), vec![launch("b")]);
        assert!(handled().is_empty());
    }
}

#[cfg(test)]
mod switch_waits_tests {
    use super::*;

    #[test]
    fn a_shortcut_start_waits_for_the_window_when_a_switch_is_waiting() {
        let ui = json!({ "switch_completely": { "longshot": "hookshot" } });
        assert!(switch_waits(&ui, "longshot"));
    }

    #[test]
    fn a_shortcut_start_with_no_switch_waiting_plays_as_before() {
        assert!(!switch_waits(&json!({}), "longshot"));
        assert!(!switch_waits(&json!({ "switch_completely": {} }), "longshot"));
        assert!(!switch_waits(&json!({ "switch_completely": { "other": "hookshot" } }), "longshot"));
    }
}

#[cfg(test)]
mod stop_tests {
    use super::*;

    #[test]
    fn closing_one_game_of_several_stops_the_recomp_it_runs_in() {
        let dir = std::env::temp_dir().join(format!("rl-stop-one-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let pack = dir.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        let file = r#"{ "format": 1, "games": [{ "id": "one", "name": "One" }, { "id": "two", "name": "Two" }] }"#;
        std::fs::write(pack.join("recomplauncher.json"), file).unwrap();
        let mut lib = Library::default();
        lib.installed.insert("pack".into(), Installed { id: "pack".into(), path: pack, tag: "v1".into(), ..Default::default() });
        let st = tests::app_in(&dir, lib);
        // Play runs one game of several as its recomp, so that's whose stop it keeps.
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        st.running.lock().unwrap().insert("pack".into(), tx);
        stop_game(&st, "pack--one");
        assert!(rx.try_recv().is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod tests {
    /// A home folder of its own, with ~/.local/share/Steam and a Games folder in it.
    fn paste_home(tag: &str) -> (std::path::PathBuf, crate::files::Guard) {
        let home = std::env::temp_dir().join(format!("rl-paste-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join(".local/share/Steam")).unwrap();
        std::fs::create_dir_all(home.join("Games")).unwrap();
        let guard = crate::files::Guard::new(Some(&home), Some(&home.join(".local/share/Steam")));
        (home, guard)
    }

    #[test]
    fn a_paste_won_t_move_a_dot_folder_out_of_the_home_folder() {
        let (home, guard) = paste_home("dot");
        let r = super::paste_target(&home.join(".local"), &home.join("Games"), true, &guard);
        assert!(r.is_err());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_paste_won_t_move_the_steam_folder() {
        let (home, guard) = paste_home("steam");
        let r = super::paste_target(&home.join(".local/share/Steam"), &home.join("Games"), true, &guard);
        assert!(r.is_err());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_paste_moves_a_normal_folder() {
        let (home, guard) = paste_home("normal");
        std::fs::create_dir_all(home.join("Downloads/Zelda")).unwrap();
        let r = super::paste_target(&home.join("Downloads/Zelda"), &home.join("Games"), true, &guard);
        assert_eq!(r.unwrap(), home.join("Games").join("Zelda"));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_paste_copies_a_save_folder_from_inside_a_dot_folder() {
        let (home, guard) = paste_home("copy");
        let saves = home.join(".config/Zelda64Recompiled");
        std::fs::create_dir_all(&saves).unwrap();
        let r = super::paste_target(&saves, &home.join("Games"), false, &guard);
        assert_eq!(r.unwrap(), home.join("Games").join("Zelda64Recompiled"));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_paste_won_t_move_a_dot_folder_named_through_dot_dot() {
        let (home, guard) = paste_home("dotdot");
        let name = home.file_name().unwrap().to_owned();
        let around = home.join("..").join(name).join(".local");
        let r = super::paste_target(&around, &home.join("Games"), true, &guard);
        assert!(r.is_err());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[cfg(unix)]
    #[test]
    fn a_paste_won_t_move_a_dot_folder_named_through_a_link() {
        let (home, guard) = paste_home("link");
        let alias = std::env::temp_dir().join(format!("rl-paste-alias-{}", std::process::id()));
        let _ = std::fs::remove_file(&alias);
        std::os::unix::fs::symlink(&home, &alias).unwrap();
        let r = super::paste_target(&alias.join(".local"), &home.join("Games"), true, &guard);
        assert!(r.is_err());
        let _ = std::fs::remove_file(&alias);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_shortcut_s_error_waits_for_the_page_to_listen() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let said = Arc::new(AtomicBool::new(false));
        let said2 = said.clone();
        rt.block_on(async move {
            super::UI_READY.store(false, Ordering::Relaxed);
            let waiting = tokio::spawn(super::when_ui_ready(move || said2.store(true, Ordering::Relaxed)));
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            assert!(!said.load(Ordering::Relaxed), "said before the page was ready");
            super::UI_READY.store(true, Ordering::Relaxed);
            waiting.await.unwrap();
            assert!(said.load(Ordering::Relaxed));
            // (back as a launcher starts, for any test after this one)
            super::UI_READY.store(false, Ordering::Relaxed);
        });
    }

    #[test]
    fn a_mac_names_the_game_s_app_for_a_file_that_isn_t_a_program() {
        let why = super::not_a_program_on(std::path::Path::new("Game/notes.txt"), "macos");
        assert_eq!(why, Some("That isn't a program. Pick the one that starts the game (usually the game's app)."));
    }

    #[test]
    fn windows_and_linux_keep_the_exe_and_appimage_wording() {
        let old = Some("That isn't a program. Pick the one that starts the game (usually an .exe, or on Linux the file without an extension or an .AppImage).");
        for os in ["windows", "linux"] {
            assert_eq!(super::not_a_program_on(std::path::Path::new("Game/notes.txt"), os), old, "{os}");
        }
    }

    #[test]
    fn a_mac_names_the_recomp_s_app_for_a_disc_image() {
        let why = super::not_a_program_on(std::path::Path::new("Games/game.iso"), "macos");
        assert_eq!(why, Some("That's your game's disc image or ROM, not the program that starts it. Pick the recomp's own program (usually its app); your copy of the game goes in its setup."));
    }

    #[test]
    fn windows_and_linux_keep_the_exe_wording_for_a_disc_image() {
        let old = Some("That's your game's disc image or ROM, not the program that starts it. Pick the recomp's own program (usually an .exe in its folder); your copy of the game goes in its setup.");
        for os in ["windows", "linux"] {
            assert_eq!(super::not_a_program_on(std::path::Path::new("Games/game.iso"), os), old, "{os}");
        }
    }

    /// A recomp in a test folder with a save file at each of `files` (paths in its folder), and the
    /// launcher's folder its copies go to.
    fn uninstall_saves_case(name: &str, files: &[&str]) -> (std::path::PathBuf, std::path::PathBuf, super::Installed) {
        let dir = std::env::temp_dir().join(format!("rl-uninstall-saves-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let inst = dir.join("game");
        for f in files {
            let p = inst.join(f);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, format!("save {f}")).unwrap();
        }
        let g = super::Installed { id: "r".into(), path: inst, ..Default::default() };
        (dir.clone(), dir.join("app"), g)
    }

    fn spot(t: &str) -> Vec<super::saves::Spot> {
        vec![super::saves::Spot { template: t.into(), from: "developer" }]
    }

    fn copies(app: &std::path::Path, id: &str, g: &super::Installed) -> usize {
        super::saves::list(app, id, g).len()
    }

    #[test]
    fn uninstall_keeps_saves_the_games_list_once() {
        let (dir, app, g) = uninstall_saves_case("covered", &["saves/a/slot.sav", "saves/b/slot.sav"]);
        let own = vec![("r--a".to_string(), spot("{install}/saves/a")), ("r--b".to_string(), spot("{install}/saves/b"))];
        assert_eq!(super::keep_saves_of(&app, &g, &spot("{install}/saves"), &own).unwrap(), 2);
        assert_eq!(copies(&app, "r--a", &g), 1);
        assert_eq!(copies(&app, "r--b", &g), 1);
        assert_eq!(copies(&app, "r", &g), 0, "the recomp's list names only the games' files");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn uninstall_matches_the_same_files_written_another_way() {
        let (dir, app, g) = uninstall_saves_case("written", &["saves/slot1.sav", "saves/slot2.sav"]);
        let own = vec![("r--a".to_string(), spot("{install}/saves/*.sav"))];
        assert_eq!(super::keep_saves_of(&app, &g, &spot("{install}/./saves/"), &own).unwrap(), 1);
        assert_eq!(copies(&app, "r", &g), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn uninstall_keeps_files_only_the_recomp_lists() {
        let (dir, app, g) = uninstall_saves_case("extra", &["saves/a/slot.sav", "saves/shared.cfg"]);
        let own = vec![("r--a".to_string(), spot("{install}/saves/a"))];
        assert_eq!(super::keep_saves_of(&app, &g, &spot("{install}/saves"), &own).unwrap(), 2);
        assert_eq!(copies(&app, "r--a", &g), 1);
        assert_eq!(copies(&app, "r", &g), 1, "shared.cfg is in no game's copy");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn uninstall_keeps_a_recomp_with_only_its_own_list() {
        let (dir, app, g) = uninstall_saves_case("recomp-only", &["saves/slot.sav"]);
        assert_eq!(super::keep_saves_of(&app, &g, &spot("{install}/saves"), &[]).unwrap(), 1);
        assert_eq!(copies(&app, "r", &g), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn uninstall_keeps_games_with_only_their_own_lists() {
        let (dir, app, g) = uninstall_saves_case("games-only", &["saves/a/slot.sav", "saves/b/slot.sav"]);
        let own = vec![("r--a".to_string(), spot("{install}/saves/a")), ("r--b".to_string(), spot("{install}/saves/b"))];
        assert_eq!(super::keep_saves_of(&app, &g, &[], &own).unwrap(), 2);
        assert_eq!(copies(&app, "r--a", &g), 1);
        assert_eq!(copies(&app, "r--b", &g), 1);
        assert_eq!(copies(&app, "r", &g), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn saves_kept_once_at_uninstall_come_back_after_a_reinstall() {
        let (dir, app, g) = uninstall_saves_case("restore", &["saves/a/slot.sav", "saves/shared.cfg"]);
        let own = vec![("r--a".to_string(), spot("{install}/saves/a"))];
        super::keep_saves_of(&app, &g, &spot("{install}/saves"), &own).unwrap();
        // Uninstalled, then installed again: an empty folder in the same place.
        std::fs::remove_dir_all(&g.path).unwrap();
        std::fs::create_dir_all(&g.path).unwrap();
        // What the Saves tab does for each: put back the newest copy kept under that id.
        for (id, spots) in [("r--a", spot("{install}/saves/a")), ("r", spot("{install}/saves"))] {
            let newest = super::saves::list(&app, id, &g).remove(0);
            let file = super::saves::dir_of(&app, id, &g).join(newest.name);
            super::saves::restore(&app, id, &file, &spots, &g).unwrap();
        }
        assert_eq!(std::fs::read_to_string(g.path.join("saves/a/slot.sav")).unwrap(), "save saves/a/slot.sav");
        assert_eq!(std::fs::read_to_string(g.path.join("saves/shared.cfg")).unwrap(), "save saves/shared.cfg");
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// The launcher's mode is one value for the whole process, so the tests that set it take turns.
    static LAUNCHER_MODE_TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn launcher_mode_turn() -> std::sync::MutexGuard<'static, ()> {
        LAUNCHER_MODE_TURN.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn play_args(extra: &[&str]) -> Vec<String> {
        ["recomplauncher", "--play", "example-game"].iter().chain(extra).map(|s| s.to_string()).collect()
    }

    /// A picture of one color, encoded as `fmt`.
    fn picture(w: u32, h: u32, fmt: image::ImageFormat) -> Vec<u8> {
        let img = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(w, h, image::Rgb([40, 90, 160])));
        let mut out = std::io::Cursor::new(Vec::new());
        img.write_to(&mut out, fmt).unwrap();
        out.into_inner()
    }

    #[test]
    fn steams_wide_picture_is_the_websites_grid_when_there_is_one() {
        let grid = (picture(920, 430, image::ImageFormat::Jpeg), "jpg");
        let hero = (picture(1920, 620, image::ImageFormat::Png), "png");
        assert_eq!(super::steam_wide(&grid, &hero, &[]), grid);
    }

    #[test]
    fn a_png_grid_stays_a_png_for_steam() {
        let grid = (picture(920, 430, image::ImageFormat::Png), "jpg");
        let (b, ext) = super::steam_wide(&grid, &(vec![], "jpg"), &[]);
        assert_eq!((b, ext), (grid.0, "png"));
    }

    #[test]
    fn with_no_grid_steams_wide_picture_is_made_from_the_background() {
        let hero = (picture(1920, 620, image::ImageFormat::Png), "png");
        let (b, ext) = super::steam_wide(&(vec![], "jpg"), &hero, &[]);
        assert_eq!(ext, "jpg");
        let made = image::load_from_memory(&b).unwrap();
        assert_eq!((made.width(), made.height()), (920, 430));
    }

    #[test]
    fn a_grid_that_isnt_a_picture_steam_shows_is_passed_over() {
        let hero = (picture(1920, 620, image::ImageFormat::Png), "png");
        let page = (b"<html>Not found</html>".to_vec(), "jpg");
        let (b, _) = super::steam_wide(&page, &hero, &[]);
        assert_ne!(b, page.0);
        assert_eq!(image::load_from_memory(&b).unwrap().width(), 920);
    }

    #[test]
    fn the_page_is_told_its_system_under_the_name_droid_js_reads() {
        assert_eq!(super::page_os_script("linux"), "Object.defineProperty(window, '__RL_OS__', { value: 'linux' });");
        assert_eq!(super::page_os_script("android"), "Object.defineProperty(window, '__RL_OS__', { value: 'android' });");
    }

    #[test]
    fn a_play_start_with_the_launcher_in_big_picture_is_in_big_picture() {
        let _turn = launcher_mode_turn();
        super::launcher_starts_in_tv(&["recomplauncher".to_string()], false, true);
        super::launcher_in_tv(true);
        assert!(super::shortcut_start_in_tv());
    }

    #[test]
    fn a_play_start_with_the_launcher_on_the_desktop_is_on_the_desktop() {
        let _turn = launcher_mode_turn();
        super::launcher_starts_in_tv(&["recomplauncher".to_string()], true, true);
        super::launcher_in_tv(false);
        assert!(!super::shortcut_start_in_tv());
    }

    #[test]
    fn a_start_after_a_play_in_big_picture_follows_the_launcher_on_the_desktop() {
        let _turn = launcher_mode_turn();
        super::BIG_PICTURE.store(true, std::sync::atomic::Ordering::Relaxed);
        super::launcher_in_tv(false);
        assert!(!super::shortcut_start_in_tv());
    }

    #[test]
    fn a_cold_play_start_with_big_picture_at_start_is_in_big_picture() {
        let _turn = launcher_mode_turn();
        super::launcher_starts_in_tv(&play_args(&[]), true, true);
        assert!(super::shortcut_start_in_tv());
    }

    #[test]
    fn a_cold_play_start_without_big_picture_at_start_is_on_the_desktop() {
        let _turn = launcher_mode_turn();
        super::launcher_in_tv(true);
        super::launcher_starts_in_tv(&play_args(&[]), false, true);
        assert!(!super::shortcut_start_in_tv());
    }

    #[test]
    fn a_cold_play_start_with_bigpicture_is_in_big_picture() {
        let _turn = launcher_mode_turn();
        super::launcher_starts_in_tv(&play_args(&["--bigpicture"]), false, true);
        assert!(super::shortcut_start_in_tv());
    }

    #[test]
    fn a_cold_play_start_with_desktop_is_on_the_desktop() {
        let _turn = launcher_mode_turn();
        super::launcher_starts_in_tv(&play_args(&["--desktop"]), true, true);
        assert!(!super::shortcut_start_in_tv());
    }

    #[test]
    fn a_cold_play_start_before_setup_is_done_is_on_the_desktop() {
        let _turn = launcher_mode_turn();
        super::launcher_starts_in_tv(&play_args(&["--bigpicture"]), true, false);
        assert!(!super::shortcut_start_in_tv());
    }

    #[test]
    fn install_states_give_a_page_that_missed_a_message_where_each_install_is() {
        use super::install::Progress;
        use std::collections::HashMap;
        use std::time::{Duration, Instant};
        let now = Instant::now();
        let old = now.checked_sub(Duration::from_secs(300)).unwrap_or(now);
        let mut seen: HashMap<String, (Progress, Instant)> = HashMap::new();
        seen.insert("dl".into(), (Progress::new("dl", "download", 5, 10), now));
        seen.insert("ok".into(), (Progress::new("ok", "done", 0, 0), now));
        seen.insert("long-ago".into(), (Progress::new("long-ago", "error", 0, 0), old));
        let live = vec!["dl".to_string(), "fresh".to_string()];
        let mut got: Vec<(String, &str)> = super::install_states(&live, &seen).into_iter().map(|p| (p.id, p.phase)).collect();
        got.sort();
        // A running install says where it got to, or "prepare" before it has said anything; one that
        // just ended says how; one that ended long ago is left out.
        assert_eq!(got, vec![("dl".to_string(), "download"), ("fresh".to_string(), "prepare"), ("ok".to_string(), "done")]);
        if old < now {
            assert!(!super::install_states(&[], &seen).iter().any(|p| p.id == "long-ago"));
        }
    }

    #[test]
    fn text_size_100_is_a_little_under_the_engines_own_size() {
        assert_eq!(super::window_zoom(1.0), 0.93);
        // Every choice keeps its step from the one before it.
        let sizes = [0.9, 1.0, 1.1, 1.25, 1.5];
        for pair in sizes.windows(2) {
            assert!(super::window_zoom(pair[0]) < super::window_zoom(pair[1]));
        }
        assert!(super::window_zoom(1.1) > 1.0);
    }

    #[test]
    fn text_size_default_is_110_on_a_computer() {
        assert_eq!(super::TEXT_SIZE_DEFAULT, if cfg!(mobile) { 1.0 } else { 1.1 });
    }

    #[test]
    fn portable_drive_remap_preserves_unicode_labels() {
        let mut library = json!({
            "installed": {"game": {"name": "ゼルダの伝説", "path": "E:\\Games\\ゼルダ", "exe": "遊ぶ.exe"}},
            "settings": {"ui": {"label": "🎮 Library", "note": "Aé", "choices": ["界", "é", "", "E", null]}}
        });
        let mut expected = library.clone();
        expected["installed"]["game"]["path"] = json!("F:\\Games\\ゼルダ");
        super::remap_drive(&mut library, "E:", "F:");
        assert_eq!(library, expected);
    }

    #[test]
    fn portable_drive_remap_only_changes_matching_drive_paths() {
        let mut paths = json!(["E:", "e:\\Games\\Game.exe", "E:/Games/data", "D:\\Games", "E:relative", "E::label", "Elsewhere", {"folder": "E:/nested", "number": 2}]);
        super::remap_drive(&mut paths, "E:", "F:");
        assert_eq!(paths, json!(["F:", "F:\\Games\\Game.exe", "F:/Games/data", "D:\\Games", "E:relative", "E::label", "Elsewhere", {"folder": "F:/nested", "number": 2}]));
    }


    /// Uninstalling a Nix AppImage's game: its links into a store outside the folder go as links,
    /// and nothing they point at is ever deleted.
    #[cfg(unix)]
    #[test]
    fn uninstalling_never_deletes_what_a_link_out_of_the_folder_points_at() {
        let d = std::env::temp_dir().join(format!("rl-uninstall-outside-link-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let (game, store) = (d.join("game"), d.join("nix/store/0000-rl-test-game"));
        std::fs::create_dir_all(store.join("bin")).unwrap();
        std::fs::write(store.join("bin/game"), "the store's").unwrap();
        std::fs::create_dir_all(game.join("nix")).unwrap();
        std::os::unix::fs::symlink(store.join("bin/game"), game.join("entrypoint")).unwrap();
        std::os::unix::fs::symlink(&store, game.join("nix/store")).unwrap();
        std::os::unix::fs::symlink("/nix/store/0000-rl-test-gone/bin/game", game.join("dangling")).unwrap();
        let left = super::remove_game_folder(&game);
        assert!(left.is_empty(), "{left:?}");
        assert!(std::fs::symlink_metadata(&game).is_err());
        assert_eq!(std::fs::read_to_string(store.join("bin/game")).unwrap(), "the store's");
        let _ = std::fs::remove_dir_all(&d);
    }

    // Longshot's case: built, its dump freed (Free Up Space), and its setup step names the dump.
    fn freed_game() -> (crate::profile::Profile, crate::library::Installed) {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "inputs": [{ "id": "game", "label": "Your copy", "formats": [{ "type": "file" }] }],
            "prepare": { "program": ["build.sh"], "args": ["--game={input:game}"], "keeps_copy": true },
            "start": { "program": ["game.sh"] }
        }))
        .unwrap();
        (p, crate::library::Installed::default())
    }

    fn checked(list: &[(&str, Option<&str>)]) -> (String, String) {
        let results: Vec<(String, Option<String>)> = list.iter().map(|(l, m)| (l.to_string(), m.map(str::to_string))).collect();
        super::dumps_said(&results)
    }

    #[test]
    fn one_disc_says_what_it_matched_as_before() {
        assert_eq!(checked(&[("Disc 1", Some("USA"))]), ("USA".into(), "Matches the verified USA disc".into()));
        assert_eq!(checked(&[("Disc 1", None)]).0, "");
    }

    #[test]
    fn several_discs_are_verified_only_when_every_one_matched() {
        let all = [("Disc 1", Some("USA")), ("Disc 2", Some("USA")), ("Disc 3", Some("USA")), ("Disc 4", Some("USA"))];
        assert_eq!(checked(&all), ("USA".into(), "All 4 discs match the verified USA dumps".into()));
    }

    #[test]
    fn a_bad_first_disc_is_named_even_when_the_last_one_matched() {
        let first_bad = [("Disc 1", None), ("Disc 2", Some("USA")), ("Disc 3", Some("USA")), ("Disc 4", Some("USA"))];
        assert_eq!(checked(&first_bad), ("".into(), "Disc 1 isn't a known clean dump. Discs 2–4 match the USA dumps.".into()));
    }

    #[test]
    fn a_bad_last_disc_is_named() {
        let last_bad = [("Disc 1", Some("USA")), ("Disc 2", Some("USA")), ("Disc 3", Some("USA")), ("Disc 4", None)];
        assert_eq!(checked(&last_bad).1, "Disc 4 isn't a known clean dump. Discs 1–3 match the USA dumps.");
    }

    #[test]
    fn discs_out_of_a_row_and_other_labels_are_listed() {
        assert_eq!(super::discs_named(&["Disc 1", "Disc 3"]), "Discs 1 and 3");
        assert_eq!(super::discs_named(&["Disc 1", "Disc 2", "Disc 4"]), "Discs 1, 2 and 4");
        assert_eq!(super::discs_named(&["Disc A", "The update"]), "Disc A and The update");
    }

    #[test]
    fn play_leaves_out_a_freed_file_and_its_placeholder_still_reads() {
        let (p, g) = freed_game();
        let rows = crate::inputs::rows(&p, &g, &std::env::temp_dir()).unwrap();
        let now = super::without_freed(&p, &rows);
        assert!(now.inputs.is_empty());
        assert_eq!(now.skipped_inputs, vec!["game".to_string()]);
        assert_eq!(crate::inputs::validate(&now), Ok(()));
    }

    #[test]
    fn the_copy_in_the_setup_window_asks_for_what_its_format_requires() {
        let p: profile::Profile = serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "game", "label": "Your game", "formats": [{ "type": "file", "extensions": ["xci"] }, { "type": "file", "extensions": ["nsp"], "requires": ["firmware"] }] },
            { "id": "firmware", "label": "Firmware folder", "role": "other", "formats": [{ "type": "folder" }] }
        ]})).unwrap();
        let dir = std::env::temp_dir().join(format!("rl-window-copy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let nsp = dir.join("game.nsp");
        std::fs::write(&nsp, b"package").unwrap();
        let g = Installed { path: dir.clone(), ..Default::default() };
        let firmware = |g: &Installed| crate::inputs::rows(&p, g, &dir).unwrap()[1].active;
        let rid = "window-copy-test";
        assert!(!firmware(&super::with_window_copy(rid, &p, g.clone())));
        super::WINDOW_COPY.lock().unwrap().get_or_insert_with(HashMap::new).insert(rid.into(), nsp);
        assert!(firmware(&super::with_window_copy(rid, &p, g.clone())), "an NSP in the box asks for the firmware folder before Set Up");
        assert!(g.setup_inputs.is_empty(), "never kept as a pick");
        super::clear_pending(rid);
        assert!(!firmware(&super::with_window_copy(rid, &p, g.clone())), "the window closed: gone");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// A Switch game set up from an .xci: the .nsp format's title.keys was never asked for, so it
    /// has no file, and Play left it out while the .nsp format still named it (0.95 Beta 1:
    /// "Format dependencies must name an input in this profile.").
    #[test]
    fn play_starts_a_switch_game_whose_other_format_names_a_key_never_asked_for() {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "inputs": [
                { "id": "game", "label": "Your game", "role": "game", "formats": [
                    { "type": "file", "extensions": ["xci"], "requires": ["prod-keys"] },
                    { "type": "file", "extensions": ["nsp"], "requires": ["prod-keys", "title-keys"] }
                ] },
                { "id": "prod-keys", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] },
                { "id": "title-keys", "label": "title.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] }
            ],
            "prepare": { "program": ["build.sh"], "args": ["--game={input:game}", "--keys={input:prod-keys}", "--title={input:title-keys}"], "keeps_copy": true },
            "start": { "program": ["game.sh"] }
        }))
        .unwrap();
        let dir = std::env::temp_dir().join(format!("rl-switch-play-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let xci = dir.join("game.xci");
        let keys = dir.join("prod.keys");
        std::fs::write(&xci, b"xci").unwrap();
        std::fs::write(&keys, b"keys").unwrap();
        let mut g = Installed { path: dir.join("install"), ..Default::default() };
        g.setup_inputs.insert("game".into(), xci.clone());
        g.setup_inputs.insert("prod-keys".into(), keys.clone());
        let rows = crate::inputs::rows(&p, &g, &dir).unwrap();
        let now = super::without_freed(&p, &rows);
        assert_eq!(now.skipped_inputs, vec!["title-keys".to_string()]);
        assert_eq!(crate::inputs::validate(&now), Ok(()));
        assert!(crate::inputs::resolve(&now, &g, &dir).is_ok(), "Play stages it as before");
        // Free Up Space took the copy and the keys too: the build still starts.
        let _ = std::fs::remove_file(&xci);
        let _ = std::fs::remove_file(&keys);
        let rows = crate::inputs::rows(&p, &g, &dir).unwrap();
        let now = super::without_freed(&p, &rows);
        assert!(now.inputs.is_empty());
        assert_eq!(crate::inputs::validate(&now), Ok(()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn play_keeps_a_file_that_is_still_picked() {
        let (p, mut g) = freed_game();
        let dump = std::env::temp_dir().join(format!("rl-freed-{}.bin", std::process::id()));
        std::fs::write(&dump, b"dump").unwrap();
        g.setup_inputs.insert("game".into(), dump.clone());
        let rows = crate::inputs::rows(&p, &g, &std::env::temp_dir()).unwrap();
        let now = super::without_freed(&p, &rows);
        assert_eq!(now.inputs.len(), 1);
        assert!(now.skipped_inputs.is_empty());
        let _ = std::fs::remove_file(dump);
    }

    /// Tera Recomp's shape: its copy's format asks for the update, the keys and the firmware, and
    /// the setup step builds again from what it kept (prepare.keeps_copy).
    fn kept_switch_game(test: &str) -> (crate::profile::Profile, Installed, PathBuf) {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "inputs": [
                { "id": "game", "label": "Your game", "role": "game", "formats": [{ "type": "file", "extensions": ["xci"], "requires": ["update", "prod-keys", "firmware"] }] },
                { "id": "update", "label": "The update", "role": "update", "formats": [{ "type": "file", "extensions": ["nsp"] }] },
                { "id": "prod-keys", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] },
                { "id": "firmware", "label": "Firmware folder", "role": "other", "formats": [{ "type": "folder" }] }
            ],
            "prepare": { "program": ["build.sh"], "args": ["--game={input:game}", "--update={input:update}", "--keys={input:prod-keys}", "--fw={input:firmware}", "--dest={install}/game"], "keeps_copy": true },
            "start": { "program": ["game.sh"] }
        }))
        .unwrap();
        let dir = std::env::temp_dir().join(format!("rl-kept-run-{test}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut g = Installed { path: dir.join("install"), ..Default::default() };
        for (id, name) in [("game", "game.xci"), ("update", "update.nsp"), ("prod-keys", "prod.keys"), ("firmware", "firmware")] {
            g.setup_inputs.insert(id.into(), dir.join(name));
        }
        (p, g, dir)
    }

    #[test]
    fn a_rebuild_from_what_it_kept_leaves_out_the_files_picked_before_and_gone() {
        let (p, g, dir) = kept_switch_game("gone");
        let rows = crate::inputs::rows(&p, &g, &dir).unwrap();
        let now = super::from_kept_run(&p, &g, &rows, "game");
        let mut left: Vec<String> = now.skipped_inputs.clone();
        left.sort();
        assert_eq!(left, ["firmware", "game", "prod-keys", "update"]);
        assert_eq!(crate::inputs::validate(&now), Ok(()));
        assert_eq!(crate::inputs::resolve(&now, &g, &dir), Ok(Default::default()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_rebuild_from_what_it_kept_still_passes_a_file_the_player_has() {
        let (p, g, dir) = kept_switch_game("kept");
        let update = dir.join("update.nsp");
        std::fs::write(&update, b"update").unwrap();
        let rows = crate::inputs::rows(&p, &g, &dir).unwrap();
        let now = super::from_kept_run(&p, &g, &rows, "game");
        assert!(!now.skipped_inputs.contains(&"update".to_string()));
        let paths = crate::inputs::resolve(&now, &g, &dir).unwrap();
        assert_eq!(paths.get("update"), Some(&update));
        assert_eq!(paths.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_rebuild_from_what_it_kept_leaves_out_the_files_free_up_space_took() {
        let (p, mut g, dir) = kept_switch_game("freed");
        let trashed: Vec<PathBuf> = g.setup_inputs.values().cloned().collect();
        super::forget_picks(&mut g, &trashed);
        assert!(g.setup_inputs.is_empty(), "Free Up Space forgets the picks");
        let rows = crate::inputs::rows(&p, &g, &dir).unwrap();
        let now = super::from_kept_run(&p, &g, &rows, "game");
        let mut left: Vec<String> = now.skipped_inputs.clone();
        left.sort();
        assert_eq!(left, ["firmware", "game", "prod-keys", "update"]);
        assert_eq!(crate::inputs::resolve(&now, &g, &dir), Ok(Default::default()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_rebuild_from_what_it_kept_still_asks_for_a_file_never_picked() {
        let (p, mut g, dir) = kept_switch_game("never");
        g.setup_inputs.remove("prod-keys");
        let rows = crate::inputs::rows(&p, &g, &dir).unwrap();
        let now = super::from_kept_run(&p, &g, &rows, "game");
        assert!(!now.skipped_inputs.contains(&"prod-keys".to_string()));
        assert_eq!(crate::inputs::resolve(&now, &g, &dir), Err("Choose prod.keys before continuing.".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn launcher_support_counts_named_inputs_without_a_game_block_as_easy_setup() {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "inputs": [{ "id": "jar", "label": "Your copy", "role": "game", "formats": [{ "type": "file", "extensions": ["jar"] }] }],
            "start": { "program": ["game.exe"], "args": ["--game", "{input:jar}"] }
        }))
        .unwrap();
        assert_eq!(super::support_answer(&p)["easy"], true);
    }

    #[test]
    fn launcher_support_does_not_count_optional_named_inputs_alone_as_easy_setup() {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "inputs": [{ "id": "dlc", "label": "Extra levels", "role": "dlc", "optional": true }],
            "start": { "program": ["game.exe"] }
        }))
        .unwrap();
        assert_eq!(super::support_answer(&p)["easy"], false);
    }

    #[test]
    fn launcher_support_does_not_count_a_game_block_without_a_program_as_easy_setup() {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({ "format": 1, "game": { "kind": "folder" } })).unwrap();
        assert_eq!(super::support_answer(&p)["easy"], false);
    }

    // A game folder holding this recomplauncher.json, for support_for.
    fn folder_with_file(name: &str, file: serde_json::Value) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("rl-support-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("recomplauncher.json"), file.to_string()).unwrap();
        dir
    }

    // Mario Tennis Fever's file as released (v0.1.2): `config.file` is one path, not a list, so
    // the launcher can't read the file at all, though every section is there.
    fn unreadable_like_mtf() -> serde_json::Value {
        serde_json::json!({
            "format": 1,
            "game": { "kind": "folder", "check": { "file": "exefs/main" } },
            "start": { "program": ["mtf-recomp.exe"] },
            "saves": ["{install}/profile"],
            "config": [{ "id": "main", "format": "ini", "file": "{install}/mtf.ini" }],
            "settings": [{ "id": "fps", "label": "FPS", "choices": [{ "label": "60", "set": { "FPS_LIMIT": "60" } }] }],
            "prepare": { "program": ["Setup.exe"], "args": ["--prepare", "--game", "{game}"], "done": ["{install}/mtf-recomp.exe"] }
        })
    }

    #[test]
    fn launcher_support_gives_only_the_problem_for_a_file_the_launcher_cant_read() {
        let dir = folder_with_file("unreadable", unreadable_like_mtf());
        let found = super::support_for(Some(&installed_at(&dir)), &serde_json::Value::Null, false);
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!(found, Some(serde_json::json!({ "problem": "\"config[0].file\" should be a list." })));
    }

    #[test]
    fn launcher_support_gives_nothing_for_a_folder_without_a_file() {
        let dir = std::env::temp_dir().join(format!("rl-support-none-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let found = super::support_for(Some(&installed_at(&dir)), &serde_json::Value::Null, false);
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!(found, None);
    }

    #[test]
    fn launcher_support_counts_every_feature_of_a_complete_file() {
        let mut file = unreadable_like_mtf();
        file["config"][0]["file"] = serde_json::json!([{ "path": "{install}/mtf.ini" }]);
        file["game"]["dumps"] = serde_json::json!([{ "name": "USA", "crc32": "1234abcd" }]);
        let dir = folder_with_file("complete", file);
        let found = super::support_for(Some(&installed_at(&dir)), &serde_json::Value::Null, false).unwrap();
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!((found["from"].as_str(), found["easy"].as_bool(), found["tag"].as_bool()), (Some("folder"), Some(true), Some(true)));
        for k in ["easy_setup", "settings", "prepare", "verified", "saves"] {
            assert_eq!(found[k], "p", "{k}");
        }
    }

    // Launcher Support's Verified Copies for a project's own file that writes the player's copy as
    // `inputs`, with no `game` block.
    fn verified_for(name: &str, mut inputs: serde_json::Value) -> serde_json::Value {
        for i in inputs.as_array_mut().unwrap() {
            i["label"] = format!("Your {}", i["id"].as_str().unwrap()).into();
        }
        let file = serde_json::json!({ "format": 1, "inputs": inputs, "start": { "program": ["game.exe"] } });
        let dir = folder_with_file(name, file);
        let found = super::support_for(Some(&installed_at(&dir)), &serde_json::Value::Null, false).unwrap();
        let _ = std::fs::remove_dir_all(dir);
        assert!(found.get("problem").is_none(), "{found}");
        found["verified"].clone()
    }

    #[test]
    fn launcher_support_counts_check_ids_on_the_game_input_as_verified_copies() {
        // UCMR (#914): an extracted PS4 folder, checked by title id only, written as the input "game".
        let ids = serde_json::json!({ "file": "eboot.bin", "ids": ["CUSA02320", "CUSA02343"] });
        let found = verified_for("ucmr", serde_json::json!([
            { "id": "game", "role": "game", "formats": [{ "type": "folder" }], "check": ids },
            { "id": "update", "role": "update", "optional": true, "formats": [{ "type": "folder" }], "check": ids, "into": "update" }
        ]));
        assert_eq!(found, "p");
    }

    #[test]
    fn launcher_support_counts_check_ids_on_the_first_disc_as_verified_copies() {
        // A game on discs only (like reblue): no input named game, the check on every disc.
        let disc = |n: u32| serde_json::json!({ "id": format!("disc{n}"), "role": "disc", "formats": [{ "type": "file", "extensions": ["chd"] }], "check": { "ids": ["SLUS00001"] } });
        assert_eq!(verified_for("discs", serde_json::json!([disc(1), disc(2), disc(3)])), "p");
    }

    #[test]
    fn launcher_support_counts_checks_that_tell_which_copy_it_is_as_verified_copies() {
        // The exact build (a Switch or Wii U nup_build_id) and an N64 cartridge's game code name the
        // copy as an id does; a file or path that has to be there, or a region alone, doesn't.
        let checked = |name: &str, check: serde_json::Value| {
            verified_for(name, serde_json::json!([{ "id": "game", "role": "game", "formats": [{ "type": "folder" }], "check": check }]))
        };
        let got: Vec<serde_json::Value> = vec![
            checked("build", serde_json::json!({ "nup_build_id": "d9ba7db72ffafecd07f5f5535dec05734e59bce1" })),
            checked("n64", serde_json::json!({ "n64_id": "NSM" })),
            checked("mac", serde_json::json!({ "mac_bundle_ids": ["com.example.macgame"] })),
            checked("file", serde_json::json!({ "file": "eboot.bin" })),
            checked("xdvdfs", serde_json::json!({ "xdvdfs": "default.xex" })),
            checked("region", serde_json::json!({ "n64_region": "E" })),
        ];
        assert_eq!(got, ["p", "p", "p", "", "", ""]);
    }

    #[test]
    fn launcher_support_does_not_count_a_checked_dlc_beside_an_unchecked_game() {
        let found = verified_for("dlc-only", serde_json::json!([
            { "id": "game", "role": "game", "formats": [{ "type": "folder" }] },
            { "id": "dlc1", "role": "dlc", "optional": true, "formats": [{ "type": "folder" }], "check": { "ids": ["BLUS00001"] } }
        ]));
        assert_eq!(found, "");
    }

    // An installed game in `dir`, at release v1 (the catalog entries below are at v1 too).
    fn installed_at(dir: &std::path::Path) -> crate::library::Installed {
        crate::library::Installed { id: "game".into(), path: dir.to_path_buf(), tag: "v1".into(), ..Default::default() }
    }

    // A catalog entry at release v1 with our profile turned on for it, pinned to v1.
    fn with_ours(mut entry: serde_json::Value, ours: serde_json::Value) -> serde_json::Value {
        entry["tag"] = "v1".into();
        entry["ours"] = serde_json::json!({ "profile": ours, "tag": "v1" });
        entry
    }

    const START: &str = r#"{ "program": ["game.exe"] }"#;

    #[test]
    fn launcher_support_credits_our_profile_turned_on_by_hand_with_the_easy_setup_tag() {
        let ours = serde_json::json!({ "format": 1, "game": { "kind": "folder" }, "start": serde_json::from_str::<serde_json::Value>(START).unwrap(), "saves": ["{install}/save"] });
        let found = super::support_for(None, &with_ours(serde_json::json!({ "id": "game" }), ours), false).unwrap();
        assert_eq!((found["from"].as_str(), found["easy"].as_bool(), found["tag"].as_bool()), (Some("ours"), Some(true), Some(true)));
        assert_eq!((found["easy_setup"].as_str(), found["saves"].as_str(), found["settings"].as_str()), (Some("l"), Some("l"), Some("")));
    }

    // A recomp for Windows alone, or for Linux too, whose file is only in its Windows download and
    // takes one disc, by its ID, as its copy.
    fn file_for_windows(systems: &[&str]) -> serde_json::Value {
        serde_json::json!({ "id": "game", "game": "Some Game", "tag": "v1", "systems": systems, "launcher": null, "launcher_for": {
            "windows": { "format": 1, "start": { "program": ["game.exe"] }, "game": { "kind": "iso", "label": "Your disc", "check": { "ids": ["GZ2E"] } } }
        } })
    }

    #[test]
    #[cfg(windows)]
    fn launcher_support_on_windows_follows_the_file_of_the_windows_download() {
        let found = super::support_for(None, &file_for_windows(&["windows", "linux"]), false).unwrap();
        assert_eq!((found["from"].as_str(), found["easy"].as_bool(), found["tag"].as_bool()), (Some("release"), Some(true), Some(true)));
        assert_eq!(found["file"]["start"]["program"][0], "game.exe");
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn launcher_support_on_a_mac_takes_nothing_from_the_windows_download() {
        assert!(super::support_for(None, &file_for_windows(&["windows", "macos"]), false).is_none());
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn launcher_support_on_linux_follows_the_build_install_gets() {
        // A Linux build there is: that one, which has no file.
        assert!(super::support_for(None, &file_for_windows(&["windows", "linux"]), true).is_none());
        // Windows alone: that build through Proton, and nothing with Proton off.
        let found = super::support_for(None, &file_for_windows(&["windows"]), true).unwrap();
        assert_eq!((found["from"].as_str(), found["easy"].as_bool()), (Some("release"), Some(true)));
        assert!(super::support_for(None, &file_for_windows(&["windows"]), false).is_none());
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn launcher_support_on_linux_follows_the_installed_build() {
        let entry = file_for_windows(&["windows", "linux"]);
        let native = installed_at(std::path::Path::new(""));
        assert!(super::support_for(Some(&native), &entry, true).is_none());
        let windows_build = crate::library::Installed { proton: true, ..native };
        let found = super::support_for(Some(&windows_build), &entry, true).unwrap();
        assert_eq!(found["easy"], true);
    }

    #[test]
    #[cfg(any(windows, target_os = "linux"))]
    fn launcher_support_of_an_installed_game_gives_no_catalog_file() {
        let windows_build = crate::library::Installed { proton: true, ..installed_at(std::path::Path::new("")) };
        let found = super::support_for(Some(&windows_build), &file_for_windows(&["windows"]), true).unwrap();
        assert_eq!(found["easy"], true);
        assert!(found.get("file").is_none());
    }

    #[test]
    fn launcher_support_gives_the_file_itself_only_when_its_for_one_build() {
        let launcher = serde_json::json!({ "format": 1, "start": { "program": ["game.exe"] } });
        let found = super::support_for(None, &serde_json::json!({ "id": "game", "tag": "v1", "launcher_from": "release", "launcher": launcher }), false).unwrap();
        assert!(found.get("file").is_none());
    }

    #[test]
    #[cfg(any(windows, target_os = "linux"))]
    fn a_players_copy_is_matched_by_the_file_for_the_build_they_get() {
        let d = std::env::temp_dir().join(format!("rl-launcher-for-copies-{}", std::process::id()));
        let mine = gamecube_disc(&d, b"GZ2E01");
        let matched = |systems: &[&str], proton: bool| {
            let mut entry = file_for_windows(systems);
            entry["origin"] = "gc".into();
            let cat = serde_json::json!({ "apps": [entry] });
            super::copies_for(&cat, std::slice::from_ref(&mine), &std::collections::HashMap::new(), proton).contains_key("game")
        };
        let windows_alone = matched(&["windows"], true);
        let with_a_linux_build = matched(&["windows", "linux"], true);
        let _ = std::fs::remove_dir_all(&d);
        assert!(windows_alone);
        assert_eq!(with_a_linux_build, cfg!(windows));
    }

    // A GameCube disc image with this disc ID, in `dir`, as the scan finds it.
    fn gamecube_disc(dir: &std::path::Path, id: &[u8; 6]) -> crate::roms::RomFile {
        std::fs::create_dir_all(dir).unwrap();
        let disc = dir.join("disc1.iso");
        let mut bytes = vec![0u8; 0x440];
        bytes[..6].copy_from_slice(id);
        bytes[0x1c..0x20].copy_from_slice(&[0xC2, 0x33, 0x9F, 0x3D]);
        std::fs::write(&disc, bytes).unwrap();
        crate::roms::RomFile { path: disc, system: "gc".into(), title: "disc1".into(), region: String::new(), size: 0x440 }
    }

    #[test]
    #[cfg(any(windows, target_os = "linux"))]
    fn an_older_install_matches_the_copy_its_own_release_takes() {
        let d = std::env::temp_dir().join(format!("rl-launcher-for-older-copy-{}", std::process::id()));
        let mine = gamecube_disc(&d, b"GZ2E01");
        let mut entry = file_for_windows(&["windows"]);
        entry["origin"] = "gc".into();
        let v1_file = entry["launcher_for"]["windows"].clone();
        // The list has moved on to v2, whose file takes another disc.
        entry["tag"] = "v2".into();
        entry["launcher_for"]["windows"]["game"]["check"]["ids"] = serde_json::json!(["GMSE"]);
        let older = crate::library::Installed { proton: true, release_file: Some(v1_file), release_file_for: "windows".into(), ..installed_at(std::path::Path::new("")) };
        let games = std::collections::HashMap::from([("game".to_string(), older)]);
        let cat = serde_json::json!({ "apps": [entry] });
        let matched = super::copies_for(&cat, std::slice::from_ref(&mine), &games, false).contains_key("game");
        let _ = std::fs::remove_dir_all(&d);
        assert!(matched);
    }

    #[test]
    fn an_older_install_keeps_its_games_and_takes_nothing_from_a_newer_releases_file() {
        let entry = serde_json::json!({
            "id": "game", "tag": "v2", "launcher_from": "release",
            "games": [{ "id": "one", "name": "One" }, { "id": "two", "name": "Two" }],
            "launcher": { "format": 1, "games": [
                { "id": "one", "name": "One", "saves": ["{local}/One"] }, { "id": "two", "name": "Two" }, { "id": "three", "name": "Three" }
            ] }
        });
        let ids = |g: &crate::library::Installed| super::installed_games(g, &entry).into_iter().map(|x| x.id).collect::<Vec<_>>();
        let older = installed_at(std::path::Path::new(""));
        assert_eq!(ids(&older), ["one", "two"]);
        assert!(super::installed_games(&older, &entry)[0].saves.is_empty());
        let current = crate::library::Installed { tag: "v2".into(), ..older };
        assert_eq!(ids(&current), ["one", "two", "three"]);
    }

    #[test]
    fn a_first_install_gets_the_windows_build_on_linux_only_through_proton_and_with_no_linux_one() {
        let (windows, both) = (file_for_windows(&["windows"]), file_for_windows(&["windows", "linux"]));
        assert_eq!(super::first_build_os("linux", true, &windows), "windows");
        assert_eq!(super::first_build_os("linux", false, &windows), "linux");
        assert_eq!(super::first_build_os("linux", true, &both), "linux");
        assert_eq!(super::first_build_os("macos", true, &windows), "macos");
    }

    #[test]
    fn an_older_profile_of_ours_gives_no_launcher_support() {
        // A catalog from before launcher_from, or one that says "store": not the release's file, not ours.
        let launcher = serde_json::json!({ "format": 1, "game": { "kind": "folder" }, "start": serde_json::from_str::<serde_json::Value>(START).unwrap() });
        assert!(super::support_for(None, &serde_json::json!({ "id": "game", "tag": "v1", "launcher": launcher.clone() }), false).is_none());
        assert!(super::support_for(None, &serde_json::json!({ "id": "game", "tag": "v1", "launcher_from": "store", "launcher": launcher }), false).is_none());
    }

    #[test]
    fn launcher_support_says_which_parts_our_profile_fills_in_for_the_projects_file() {
        let theirs = serde_json::json!({ "format": 1, "game": { "kind": "folder" }, "start": serde_json::from_str::<serde_json::Value>(START).unwrap() });
        let dir = folder_with_file("ours-fills", theirs);
        let ours = serde_json::json!({ "format": 1, "start": { "program": ["other.exe"] }, "saves": ["{install}/save"] });
        let found = super::support_for(Some(&installed_at(&dir)), &with_ours(serde_json::json!({ "id": "game" }), ours), false).unwrap();
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!((found["from"].as_str(), found["tag"].as_bool()), (Some("folder"), Some(true)));
        assert_eq!((found["easy_setup"].as_str(), found["saves"].as_str()), (Some("p"), Some("l")));
        assert_eq!(found["ours"], serde_json::json!(["saves"]));
    }

    // The catalog's entry for "game", with no setup file of its own, and an installed copy of it
    // whose release carries one (Lost Odyssey's Windows zip).
    fn file_only_in_the_release(name: &str) -> (serde_json::Value, std::path::PathBuf, std::collections::HashMap<String, crate::library::Installed>) {
        let cat = serde_json::json!({ "apps": [{ "id": "game", "tag": "v1" }, { "id": "other", "tag": "v1" }] });
        let file = serde_json::json!({ "format": 1, "game": { "kind": "folder" }, "start": { "program": ["game.exe"] } });
        let dir = folder_with_file(name, file);
        let installed = std::collections::HashMap::from([("game".to_string(), installed_at(&dir))]);
        (cat, dir, installed)
    }

    #[test]
    fn launcher_support_asked_for_one_game_reads_its_installed_release() {
        let (cat, dir, installed) = file_only_in_the_release("one-game");
        let found = super::support_answers(&cat, &installed, false, Some(vec!["game".into(), "other".into()]));
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!(found["game"]["easy"], true);
        assert!(!found.contains_key("other"));
    }

    #[test]
    fn launcher_support_of_an_uninstalled_game_is_the_catalogs_answer_again() {
        let (cat, dir, _) = file_only_in_the_release("uninstalled");
        let found = super::support_answers(&cat, &Default::default(), false, Some(vec!["game".into()]));
        let _ = std::fs::remove_dir_all(dir);
        assert!(found.is_empty());
    }

    #[test]
    fn launcher_support_of_every_game_counts_one_only_in_the_library() {
        let (cat, dir, mut installed) = file_only_in_the_release("local-build");
        let local = crate::library::Installed { id: "local-mine".into(), tag: "local".into(), ..installed["game"].clone() };
        installed.insert("local-mine".into(), local);
        let found = super::support_answers(&cat, &installed, false, None);
        let _ = std::fs::remove_dir_all(dir);
        let mut ids: Vec<&String> = found.keys().collect();
        ids.sort();
        assert_eq!(ids, ["game", "local-mine"]);
    }

    #[test]
    fn launcher_support_gives_nothing_for_a_plain_game() {
        assert_eq!(super::support_for(None, &serde_json::json!({ "id": "game", "tag": "v1" }), false), None);
    }

    #[test]
    fn the_catalogs_xbox_360_title_id_is_used_first_and_in_capitals() {
        use super::catalog_title;
        let e = |v: serde_json::Value| catalog_title(&v);
        assert_eq!(e(serde_json::json!({"title_id": "4d5307e6", "achievements": {"title_id": "454108D2"}})).as_deref(), Some("4D5307E6"));
        assert_eq!(e(serde_json::json!({"achievements": {"title_id": "4D5307E6"}})).as_deref(), Some("4D5307E6"));
        // A mistyped one doesn't hide a good one; none at all is none.
        assert_eq!(e(serde_json::json!({"title_id": "4D53-07E6", "achievements": {"title_id": "454108D2"}})).as_deref(), Some("454108D2"));
        assert_eq!(e(serde_json::json!({"id": "a"})), None);
    }

    #[test]
    fn the_updates_tab_reads_the_releases_of_the_project_the_catalog_lists() {
        use super::{listed_repo, Installed};
        // Hookshot moved from GitHub to its own Forgejo server after it was installed. The tab lists
        // the Forgejo releases (v2.3.2 and on), so their builds are looked for there too.
        let g = Installed { id: "hookshot".into(), repo: "NotRexed/Hookshot".into(), tag: "v2.1.0".into(), ..Default::default() };
        let entry = serde_json::json!({ "id": "hookshot", "repo": "forgejo:git.notrexed.dev/Hookshot/Hookshot" });
        assert_eq!(listed_repo(&g, Some(&entry)), "forgejo:git.notrexed.dev/Hookshot/Hookshot");
    }

    #[test]
    fn the_updates_tab_reads_a_games_own_project_when_the_catalog_has_none() {
        use super::{listed_repo, Installed};
        let g = Installed { id: "mine".into(), repo: "someone/own-recomp".into(), ..Default::default() };
        assert_eq!(listed_repo(&g, None), "someone/own-recomp");
    }

    fn tagged_release(tag: &str, prerelease: bool) -> super::Release {
        let file = serde_json::json!({ "name": "game-linux-x64-windows-macos-arm64.zip", "browser_download_url": "https://github.com/a/b/releases/download/t/game.zip", "size": 10 });
        serde_json::from_value(serde_json::json!({ "tag_name": tag, "prerelease": prerelease, "published_at": "2026-11-01T00:00:00Z", "assets": [file] })).unwrap()
    }

    #[test]
    fn a_release_list_without_the_stores_newer_release_is_asked_for_again() {
        let cat = serde_json::json!({ "apps": [{ "id": "g", "repo": "a/b", "tag": "v1.1.0" }, { "id": "other", "repo": "c/d", "tag": "v9.0.0" }] });
        let rels = vec![tagged_release("v1.0.0", false)];
        assert!(super::behind_store(&rels, &super::store_tags(&cat, "a/b"), 3600));
    }

    #[test]
    fn a_release_list_with_the_stores_release_is_not_asked_for_again() {
        let cat = serde_json::json!({ "apps": [{ "id": "g", "repo": "a/b", "tag": "1.1.0" }] });
        let rels = vec![tagged_release("v1.1.0", false), tagged_release("v1.0.0", false)];
        assert!(!super::behind_store(&rels, &super::store_tags(&cat, "a/b"), 3600));
    }

    /// A data folder with `list` as the games list on disk (none when it's None), and a release list
    /// of v1.0.0 that is `age` seconds old.
    fn page_releases(name: &str, list: Option<serde_json::Value>, age: u64) -> (std::path::PathBuf, super::catalog::Fetched) {
        let d = std::env::temp_dir().join(format!("rl-page-rels-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("cache")).unwrap();
        if let Some(list) = list {
            std::fs::write(d.join("cache/pc-catalog.json"), list.to_string()).unwrap();
        }
        let data = serde_json::to_value(vec![serde_json::json!({ "tag_name": "v1.0.0", "assets": [] })]).unwrap();
        (d, super::catalog::Fetched { data, offline: false, age, archived: None })
    }

    #[test]
    fn a_game_page_asks_again_when_the_games_list_on_disk_names_a_newer_release() {
        let (d, f) = page_releases("newer", Some(serde_json::json!({ "apps": [{ "id": "g", "repo": "a/b", "tag": "v1.1.0" }] })), 3600);
        assert!(super::lacks_store_release(&d, "a/b", &f.data, f.age));
    }

    /// A games list whose one game, at v1.1.0, is in a group for launchers from `min` on.
    fn list_with_group(min: &str) -> serde_json::Value {
        let game = serde_json::json!({ "id": "g", "host": "forgejo", "repo": "git.example.dev/a/b", "tag": "v1.1.0" });
        serde_json::json!({ "apps": [], "apps_min": [{ "min": min, "apps": [game] }] })
    }

    #[test]
    fn a_game_page_asks_again_for_a_game_in_a_group_this_launcher_is_new_enough_for() {
        let (d, f) = page_releases("group-ours", Some(list_with_group(env!("CARGO_PKG_VERSION"))), 3600);
        assert!(super::lacks_store_release(&d, "forgejo:git.example.dev/a/b", &f.data, f.age));
    }

    #[test]
    fn a_game_page_does_not_ask_again_for_a_game_in_a_group_for_a_later_launcher() {
        let (d, f) = page_releases("group-later", Some(list_with_group("99.0.0")), 3600);
        assert!(!super::lacks_store_release(&d, "forgejo:git.example.dev/a/b", &f.data, f.age));
    }

    #[test]
    fn a_game_page_without_a_games_list_on_disk_does_not_ask_again() {
        let (d, f) = page_releases("nolist", None, 3600);
        assert!(!super::lacks_store_release(&d, "a/b", &f.data, f.age));
    }

    #[test]
    fn a_game_page_with_a_release_list_under_ten_minutes_old_does_not_ask_again() {
        let (d, f) = page_releases("young", Some(serde_json::json!({ "apps": [{ "id": "g", "repo": "a/b", "tag": "v1.1.0" }] })), 120);
        assert!(!super::lacks_store_release(&d, "a/b", &f.data, f.age));
    }

    #[test]
    fn a_release_list_under_ten_minutes_old_is_not_asked_for_again() {
        let cat = serde_json::json!({ "apps": [{ "id": "g", "repo": "a/b", "tag": "v1.1.0" }] });
        let rels = vec![tagged_release("v1.0.0", false)];
        assert!(!super::behind_store(&rels, &super::store_tags(&cat, "a/b"), 120));
    }

    #[test]
    fn the_same_version_with_a_v_isnt_an_update() {
        let g = super::Installed { id: "g".into(), tag: "1.0.0".into(), ..Default::default() };
        let rels = vec![tagged_release("v1.0.0", false)];
        assert_eq!(super::offered_update(&g, None, &rels), None);
    }

    #[test]
    fn a_prerelease_tag_without_its_v_isnt_sent_back_to_stable() {
        let g = super::Installed { id: "g".into(), tag: "2.0.0-beta.1".into(), ..Default::default() };
        let rels = vec![tagged_release("v2.0.0-beta.1", true), tagged_release("v1.9.0", false)];
        assert_eq!(super::offered_update(&g, None, &rels), None);
    }

    /// A pre-release of only the tools the game builds with, like Forza Horizon 1 ReImagined's
    /// llvm-mirror one: no build for any PC.
    fn tools_release(tag: &str) -> super::Release {
        let names = ["cmake-4.4.4-windows-x86_64.zip", "cmake-4.4.4-linux-x86_64.tar.gz", "ninja-linux.zip", "clang+llvm-23.1.3-x86_64-pc-windows-msvc.tar.xz", "LLVM-23.1.3-Linux-X64.tar.xz"];
        let files: Vec<serde_json::Value> = names.iter().map(|n| serde_json::json!({ "name": n, "browser_download_url": format!("https://github.com/a/b/releases/download/{tag}/{n}"), "size": 10 })).collect();
        serde_json::from_value(serde_json::json!({ "tag_name": tag, "prerelease": true, "published_at": "2026-11-02T00:00:00Z", "assets": files })).unwrap()
    }

    #[test]
    fn a_beta_player_is_offered_the_newer_beta_under_a_tools_only_prerelease() {
        let g = super::Installed { id: "g".into(), tag: "v1.0.0-beta.1".into(), ..Default::default() };
        let rels = vec![tools_release("llvm-mirror-23.1.3"), tagged_release("v1.0.0-beta.2", true), tagged_release("v1.0.0-beta.1", true)];
        assert_eq!(super::offered_update(&g, None, &rels).as_deref(), Some("v1.0.0-beta.2"));
    }

    #[test]
    fn a_tools_only_prerelease_never_offers_an_older_release() {
        let g = super::Installed { id: "g".into(), tag: "v1.0.0-beta.2".into(), ..Default::default() };
        let rels = vec![tools_release("llvm-mirror-23.1.3"), tagged_release("v1.0.0-beta.2", true), tagged_release("v1.0.0-beta.1", true)];
        assert_eq!(super::offered_update(&g, None, &rels), None);
    }

    #[test]
    fn news_notes_keep_the_words_after_a_long_block_of_html() {
        // Like Ship of Harkinian's: download buttons made of pictures, then the list of changes.
        let button = r#"<a href="https://github.com/a/b/releases/download/9.3.2/SoH-Windows.zip"><picture><source media="(prefers-color-scheme: dark)" srcset="https://example.com/windows-dark.svg"><img alt="Windows" src="https://example.com/windows-light.svg"></picture></a>"#;
        let body = format!("<!-- buttons -->\r\n{}\r\n\r\n\r\n## What's Changed\r\n* Fix the boss key by @someone\r\n", vec![button; 12].join("\r\n"));
        assert!(body.chars().take(1200).all(|c| c != '*'), "the old cut kept no words");
        let notes = super::news_notes(&body);
        assert!(notes.contains("* Fix the boss key by @someone"), "{notes}");
        assert!(!notes.contains('<'), "{notes}");
        assert!(notes.starts_with("## What's Changed"), "{notes}");
    }

    #[test]
    fn news_notes_without_html_are_cut_at_1200_letters() {
        let body = "x".repeat(1500);
        assert_eq!(super::news_notes(&body).chars().count(), 1200);
        assert_eq!(super::news_notes("Fixes a < b and 3 > 2"), "Fixes a < b and 3 > 2");
    }

    #[test]
    fn news_marks_a_release_installed_without_its_v_as_installed() {
        let g = super::Installed { id: "g".into(), tag: "1.0.0".into(), ..Default::default() };
        assert!(super::news_item(&g, &tagged_release("v1.0.0", false)).have);
    }

    #[test]
    fn the_installed_release_is_found_when_its_tag_lacks_the_v() {
        let rels = vec![tagged_release("v1.1.0", false), tagged_release("v1.0.0", false)];
        assert_eq!(super::release_on(&rels, "1.0.0").map(|r| r.tag_name.as_str()), Some("v1.0.0"));
    }

    #[test]
    fn a_taken_down_release_isnt_replaced_by_the_one_installed_without_its_v() {
        let fresh = vec![tagged_release("v1.0.0", false)];
        assert!(super::replacement(&fresh, false, "1.0.0", |_| true).is_none());
    }

    #[test]
    fn reinstalling_the_version_installed_without_its_v_keeps_it_unpinned() {
        assert!(!super::picked_by_player("v1.0.0", "v2.0.0", false, None, ("1.0.0", false)));
    }

    #[test]
    fn a_tag_without_its_v_is_saved_as_the_release_spells_it() {
        let d = std::env::temp_dir().join(format!("rl-exact-tag-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut g = Installed { id: "g".into(), repo: "a/b".into(), tag: "1.0.0".into(), ..Default::default() };
        let mut lib = Library::default();
        lib.put("g", g.clone());
        let st = app_in(&d, lib);
        let tag = super::exact_tag(&[tagged_release("v1.0.0", false)], &g.tag).unwrap();
        super::keep_tag(&st, &mut g, tag);
        assert_eq!(st.lib.lock().unwrap().installed["g"].tag, "v1.0.0");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_tag_spelled_like_its_release_isnt_rewritten() {
        assert_eq!(super::exact_tag(&[tagged_release("v1.0.0", false)], "v1.0.0"), None);
    }

    #[test]
    fn a_game_set_up_on_a_tag_without_its_v_isnt_set_up_again_after_the_rewrite() {
        let (d, game) = take_pick_dir("retag");
        let copy = d.join("My Games/Combo");
        std::fs::create_dir_all(&copy).unwrap();
        let mut p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "game": { "kind": "iso_or_folder", "label": "Your Combo dump" },
            "prepare": { "program": ["builder.sh"], "args": ["--game={game}"] },
            "start": { "program": ["play.sh"] }
        }))
        .unwrap();
        p.lift_game();
        let mut g = Installed { id: "combo".into(), repo: "a/b".into(), path: game, tag: "1.0.0".into(), set_up: "1.0.0".into(), ..Default::default() };
        g.setup_inputs.insert("game".into(), copy);
        let mut lib = Library::default();
        lib.put("combo", g.clone());
        let st = app_in(&d, lib);
        super::keep_tag(&st, &mut g, "v1.0.0".into());
        let saved = st.lib.lock().unwrap().installed["combo"].clone();
        assert_eq!((saved.tag.as_str(), saved.set_up.as_str()), ("v1.0.0", "v1.0.0"));
        let rows = crate::inputs::rows(&p, &saved, &d).unwrap();
        let facts = crate::setup_state::Facts { profile: &p, game: &saved, rows: &rows, set_up: &saved.set_up, cut: false, own_program: false, skipped: false };
        let status = crate::setup_state::of(&facts);
        assert!(status.ready, "{status:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_rewrite_reaches_every_field_naming_the_same_release() {
        let mut g = Installed { tag: "1.0.0".into(), prev_tag: "1.0.0".into(), ..Default::default() };
        g.games.insert("one".into(), crate::games::Played { set_up: "1.0.0".into(), ..Default::default() });
        super::retag(&mut g, "1.0.0", "v1.0.0");
        assert_eq!((g.prev_tag.as_str(), g.games["one"].set_up.as_str()), ("v1.0.0", "v1.0.0"));
    }

    #[test]
    fn the_badge_check_and_updates_tab_share_one_rule() {
        use super::{offered_update, Installed, Release};
        let rel = |tag: &str, files: &[&str]| -> Release {
            serde_json::from_value(serde_json::json!({ "tag_name": tag, "published_at": "2026-11-01T00:00:00Z",
                "assets": files.iter().map(|f| serde_json::json!({ "name": f, "browser_download_url": format!("https://github.com/a/b/releases/download/{tag}/{f}"), "size": 10 })).collect::<Vec<_>>() })).unwrap()
        };
        // Newest first, like GitHub: v3 isn't checked by the store yet, v2 is, v1 is installed.
        let all = ["game-linux-x64.tar.gz", "game-windows-x64.zip", "game-macos-arm64.zip"];
        let rels = vec![rel("v3", &all), rel("v2", &all), rel("v1", &all)];
        let entry = serde_json::json!({ "id": "g", "tag": "v2" });
        let g = Installed { id: "g".into(), tag: "v1".into(), ..Default::default() };
        // The checked release, not the newest one on GitHub.
        assert_eq!(offered_update(&g, Some(&entry), &rels).as_deref(), Some("v2"));
        // Already on it: nothing, even though GitHub has v3.
        let on2 = Installed { tag: "v2".into(), ..g.clone() };
        assert_eq!(offered_update(&on2, Some(&entry), &rels), None);
        // Played through Proton (Linux): the Windows build counts.
        let proton = Installed { proton: true, ..g.clone() };
        let _win_only = vec![rel("v2", &["game-windows-x64.zip"]), rel("v1", &["game-windows-x64.zip"])];
        #[cfg(target_os = "linux")]
        assert_eq!(offered_update(&proton, Some(&entry), &_win_only).as_deref(), Some("v2"));
        let _ = &proton;
        // A release with no build for this system isn't offered (on Linux the Windows-only one).
        #[cfg(target_os = "linux")]
        assert_eq!(offered_update(&g, Some(&entry), &_win_only), None);
        // Picked by the player: never.
        let pinned = Installed { pinned: true, ..g.clone() };
        assert_eq!(offered_update(&pinned, Some(&entry), &rels), None);
        // No checked release in the list: the newest one.
        assert_eq!(offered_update(&g, Some(&serde_json::json!({ "id": "g" })), &rels).as_deref(), Some("v3"));
    }

    #[test]
    fn linux_and_mac_builds_can_come_from_their_own_release() {
        use super::catalog_tag_for;
        let entry = serde_json::json!({ "id": "g", "tag": "v1.0.2", "linux_tag": "v0.5.0-ports-preview.3", "macos_tag": " " });
        assert_eq!(catalog_tag_for(&entry, "linux").as_deref(), Some("v0.5.0-ports-preview.3"));
        // An empty own tag falls back to the checked release.
        assert_eq!(catalog_tag_for(&entry, "macos").as_deref(), Some("v1.0.2"));
        // Windows (and Proton on Linux) always use the checked release.
        assert_eq!(catalog_tag_for(&entry, "windows").as_deref(), Some("v1.0.2"));
        assert_eq!(catalog_tag_for(&serde_json::json!({ "id": "g" }), "linux"), None);
    }

    // #773 follow-up: the Updates tab marks as checked the release the badge offers from, so on
    // Linux and Mac that's the system's own tag, and Windows' for a game played through Proton.
    #[test]
    fn the_updates_tab_marks_this_systems_own_release_as_checked() {
        use super::{checked_tag, Installed};
        let entry = serde_json::json!({ "id": "g", "tag": "v1.0.2", "linux_tag": "v0.5.0-ports-preview.3", "macos_tag": "v0.5.0-mac.1" });
        let g = Installed { id: "g".into(), tag: "v0.4.0".into(), ..Default::default() };
        let mine = match crate::assets::os_now() {
            "linux" => "v0.5.0-ports-preview.3",
            "macos" => "v0.5.0-mac.1",
            _ => "v1.0.2",
        };
        assert_eq!(checked_tag(&g, Some(&entry)).as_deref(), Some(mine));
        let proton = Installed { proton: true, ..g.clone() };
        assert_eq!(checked_tag(&proton, Some(&entry)).as_deref(), Some("v1.0.2"));
        assert_eq!(checked_tag(&g, None), None);
    }

    // #773 follow-up: a Linux install is offered the Linux release, not the newer Windows one.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_linux_install_is_offered_its_own_release() {
        use super::{offered_update, Installed, Release};
        let rel = |tag: &str, files: &[&str]| -> Release {
            serde_json::from_value(serde_json::json!({ "tag_name": tag, "published_at": "2026-11-01T00:00:00Z",
                "assets": files.iter().map(|f| serde_json::json!({ "name": f, "browser_download_url": format!("https://github.com/a/b/releases/download/{tag}/{f}"), "size": 10 })).collect::<Vec<_>>() })).unwrap()
        };
        // Newest first: the Windows release, the Linux port's own preview, and the installed preview.
        let ports = ["game-linux-x64.tar.gz", "game-macos-arm64.zip"];
        let rels = vec![rel("v1.0.2", &["game-windows-x64.zip"]), rel("v0.5.0-ports-preview.3", &ports), rel("v0.5.0-ports-preview.2", &ports)];
        let entry = serde_json::json!({ "id": "g", "tag": "v1.0.2", "linux_tag": "v0.5.0-ports-preview.3" });
        let g = Installed { id: "g".into(), tag: "v0.5.0-ports-preview.2".into(), ..Default::default() };
        assert_eq!(offered_update(&g, Some(&entry), &rels).as_deref(), Some("v0.5.0-ports-preview.3"));
        // Already on the Linux release: nothing, though the Windows release is newer.
        let on = Installed { tag: "v0.5.0-ports-preview.3".into(), ..g.clone() };
        assert_eq!(offered_update(&on, Some(&entry), &rels), None);
        // Played through Proton: the Windows release.
        let proton = Installed { proton: true, ..on.clone() };
        assert_eq!(offered_update(&proton, Some(&entry), &rels).as_deref(), Some("v1.0.2"));
    }

    // Longshot (#393): the store let out v3.0.0, the newest release is a nightly.
    #[test]
    fn reinstalling_the_version_the_player_picked_keeps_it_picked() {
        assert!(picked_by_player("nightly-681", "v3.0.0", false, Some("v3.0.0"), ("nightly-681", true)));
    }

    #[test]
    fn reinstalling_a_version_nobody_picked_doesnt_pick_it() {
        assert!(!picked_by_player("nightly-681", "nightly-681", false, Some("v3.0.0"), ("nightly-681", false)));
        assert!(!picked_by_player("nightly-680", "nightly-681", false, Some("v3.0.0"), ("nightly-680", false)));
    }

    #[test]
    fn going_to_another_version_than_the_newest_picks_it() {
        assert!(picked_by_player("nightly-681", "v3.0.0", false, Some("v3.0.0"), ("v3.0.0", false)));
    }

    /// Longshot's list on 2026-11-21: the store let out v3.0.0; nightly-680 was installed on the
    /// 21st and deleted from the server since, nightly-681 is the newest.
    fn longshot_after_a_nightly_went() -> (Vec<Release>, serde_json::Value, Installed) {
        // A build for every test machine (Windows and Linux x64, Mac arm64), so each finds one.
        let rel = |tag: &str, pre: bool, at: &str| -> Release {
            let names = [format!("Longshot-{tag}-windows-x64.zip"), format!("Longshot-{tag}-linux-x64.tar.gz"), format!("Longshot-{tag}-macos-arm64.zip")];
            let assets: Vec<serde_json::Value> = names.iter().map(|n| serde_json::json!({ "name": n, "browser_download_url": format!("https://git.magicbean.dev/x/{n}"), "size": 10 })).collect();
            serde_json::from_value(serde_json::json!({ "tag_name": tag, "prerelease": pre, "published_at": at, "assets": assets })).unwrap()
        };
        let rels = vec![rel("nightly-681", true, "2026-11-21T16:26:36Z"), rel("v3.0.0", false, "2026-11-19T02:18:27Z")];
        let entry = serde_json::json!({ "id": "longshot", "tag": "v3.0.0" });
        let installed_on_the_21st = released_secs("2026-11-21T09:30:00Z").unwrap() as u64;
        let g = Installed { id: "longshot".into(), tag: "nightly-680".into(), updated_at: installed_on_the_21st, ..Default::default() };
        (rels, entry, g)
    }

    #[test]
    fn a_deleted_nightly_is_not_updated_back_to_an_older_release() {
        let (rels, entry, g) = longshot_after_a_nightly_went();
        assert_eq!(offered_update(&g, Some(&entry), &rels), None);
    }

    #[test]
    fn a_release_out_after_a_deleted_nightly_was_installed_is_offered() {
        let (rels, entry, mut g) = longshot_after_a_nightly_went();
        g.updated_at = released_secs("2026-11-18T00:00:00Z").unwrap() as u64;
        assert_eq!(offered_update(&g, Some(&entry), &rels).as_deref(), Some("v3.0.0"));
    }

    #[test]
    fn a_release_date_reads_as_seconds() {
        assert_eq!(released_secs("1970-01-02T00:00:01Z"), Some(86401));
        // Two hours ahead of UTC, with a fraction of a second: the same moment.
        assert_eq!(released_secs("1970-01-02T02:00:01.250+02:00"), Some(86401));
        assert_eq!(released_secs("not a date"), None);
    }

    #[test]
    fn going_to_the_store_version_or_the_newest_picks_nothing() {
        // "Go Back to v3.0.0" from a picked nightly, and an update to the version on offer.
        assert!(!picked_by_player("v3.0.0", "nightly-681", false, Some("v3.0.0"), ("nightly-681", true)));
        assert!(!picked_by_player("v3.1.0", "v3.1.0", false, None, ("v3.0.0", false)));
        assert!(!picked_by_player("v2.9.0", "v3.0.0", true, None, ("", false)));
    }

    #[test]
    fn a_game_that_hands_off_keeps_counting_while_its_folder_runs() {
        assert!(leftover_helper("UnityCrashHandler64.exe"));
        assert!(leftover_helper("crashpad_handler"));
        assert!(!leftover_helper("Hookshot.exe"));
        // Too broad a folder never counts.
        assert!(!still_running_in(Path::new("/")));
        #[cfg(target_os = "linux")]
        {
            // A program running from the folder counts; one from elsewhere doesn't.
            let d = std::env::temp_dir().join(format!("rl-handoff-{}", std::process::id())).join("game");
            std::fs::create_dir_all(&d).unwrap();
            let prog = d.join("game-bin");
            std::fs::copy("/bin/sleep", &prog).unwrap();
            let mut c = std::process::Command::new(&prog).arg("5").spawn().unwrap();
            std::thread::sleep(std::time::Duration::from_millis(300));
            assert!(still_running_in(&d));
            c.kill().unwrap();
            c.wait().unwrap();
            assert!(!still_running_in(&d));
            let _ = std::fs::remove_dir_all(d.parent().unwrap());
        }
    }

    #[test]
    fn installer_versions_must_match_the_whole_resource_value() {
        for version in ["0.90.0-beta.410", "0.90.0-beta.41.1", "0.90.0-beta.41-extra", "10.90.0-beta.41"] {
            let resource: Vec<u8> = format!("ProductVersion\0{version}\0").encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
            assert!(!installer_is_version(&resource, "0.90.0-beta.41"), "accepted {version} as beta.41");
        }
    }

    #[test]
    fn a_complete_installer_version_accepts_resource_padding() {
        for padding in ["", "\0"] {
            let resource: Vec<u8> = format!("ProductVersion\0{padding}0.90.0-beta.41\0").encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
            assert!(installer_is_version(&resource, "0.90.0-beta.41"));
            assert!(installer_is_version(&resource, "v0.90.0-beta.41"));
            assert!(!installer_is_version(&resource, ""));
        }
    }

    #[test]
    fn a_wrong_update_file_is_refused_and_not_offered_again() {
        // An installer names its version in UTF-16; another version's installer doesn't match.
        let inst: Vec<u8> = b"MZ..".iter().copied().chain("ProductVersion\00.90.0-beta.32\0".encode_utf16().flat_map(|u| u.to_le_bytes())).collect();
        assert!(installer_is_version(&inst, "0.90.0-beta.32"));
        assert!(installer_is_version(&inst, "v0.90.0-beta.32"));
        assert!(!installer_is_version(&inst, "0.90.0-beta.33"));
        // Two strikes against the same file and it isn't offered; a fixed file (another checksum) is.
        let d = std::env::temp_dir().join(format!("rl-upd-bad-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let u = "https://github.com/x/RecompLauncher_0.90.0-beta.33_x64-setup.exe";
        assert_eq!(update_strike(&d, "0.90.0-beta.33", u, "AAA", 1), 1);
        assert!(!update_is_bad(&d, "0.90.0-beta.33", u, "aaa"));
        assert_eq!(update_strike(&d, "0.90.0-beta.33", u, "aaa", 1), 2);
        assert!(update_is_bad(&d, "v0.90.0-beta.33", u, "AAA"));
        // version.json changed (another file, another url, another version): offered again.
        assert!(!update_is_bad(&d, "0.90.0-beta.33", u, "bbb"));
        assert!(!update_is_bad(&d, "0.90.0-beta.33", "https://github.com/x/other.exe", "aaa"));
        assert!(!update_is_bad(&d, "0.90.0-beta.34", u, "aaa"));
        // Another file starts over.
        assert_eq!(update_strike(&d, "0.90.0-beta.33", u, "bbb", 1), 1);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// A 1920x1080 screen whose bottom 40 pixels are the taskbar.
    fn screen_area() -> tauri::PhysicalRect<i32, u32> {
        tauri::PhysicalRect { position: tauri::PhysicalPosition::new(0, 0), size: tauri::PhysicalSize::new(1920, 1040) }
    }

    #[test]
    fn a_kept_window_that_fits_comes_back_unchanged() {
        let place = super::WindowPlace { x: 100, y: 50, w: 1360, h: 860, maximized: false };
        let fit = super::fit_on_screen(&place, &screen_area());
        assert_eq!(fit, place);
    }

    #[test]
    fn a_kept_window_wider_than_both_screens_shrinks_to_one() {
        let place = super::WindowPlace { x: -200, y: 120, w: 4600, h: 1500, maximized: false };
        let fit = super::fit_on_screen(&place, &screen_area());
        assert_eq!(fit, super::WindowPlace { x: 0, y: 0, w: 1920, h: 1040, maximized: false });
    }

    #[test]
    fn a_kept_window_hanging_off_the_edge_moves_back_on() {
        let place = super::WindowPlace { x: 1000, y: 600, w: 1360, h: 860, maximized: true };
        let fit = super::fit_on_screen(&place, &screen_area());
        assert_eq!(fit, super::WindowPlace { x: 560, y: 180, w: 1360, h: 860, maximized: true });
    }

    #[test]
    fn a_kept_window_on_a_second_screen_stays_there() {
        let right_screen = tauri::PhysicalRect { position: tauri::PhysicalPosition::new(1920, 0), size: tauri::PhysicalSize::new(2560, 1400) };
        let place = super::WindowPlace { x: 2200, y: 100, w: 1360, h: 860, maximized: false };
        let fit = super::fit_on_screen(&place, &right_screen);
        assert_eq!(fit, place);
    }

    #[test]
    fn a_first_window_too_big_for_the_screen_shrinks_and_centres() {
        // 1360x860 at 150% on a 1080p laptop.
        let place = super::centred_on_screen(2040, 1290, &screen_area());
        assert_eq!(place, super::WindowPlace { x: 96, y: 52, w: 1728, h: 936, maximized: false });
    }

    /// A 2560x1440 screen right of the 1920x1080 one, its bottom 40 pixels the taskbar.
    fn right_screen() -> (tauri::PhysicalRect<i32, u32>, tauri::PhysicalRect<i32, u32>) {
        let position = tauri::PhysicalPosition::new(1920, 0);
        let whole = tauri::PhysicalRect { position, size: tauri::PhysicalSize::new(2560, 1440) };
        let free = tauri::PhysicalRect { position, size: tauri::PhysicalSize::new(2560, 1400) };
        (whole, free)
    }

    #[test]
    fn a_window_maximized_on_its_own_screen_keeps_its_normal_place() {
        let (whole, free) = right_screen();
        let place = super::WindowPlace { x: 2200, y: 100, w: 1360, h: 860, maximized: true };
        let kept = super::normal_place_on(place, &whole, &free);
        assert_eq!(kept, super::WindowPlace { x: 2200, y: 100, w: 1360, h: 860, maximized: true });
    }

    #[test]
    fn a_window_maximized_on_another_screen_moves_its_normal_place_there() {
        let (whole, free) = right_screen();
        let place = super::WindowPlace { x: 200, y: 100, w: 1360, h: 860, maximized: true };
        let kept = super::normal_place_on(place, &whole, &free);
        assert_eq!(kept, super::WindowPlace { x: 2520, y: 270, w: 1360, h: 860, maximized: true });
    }

    /// What link_target read from a link, as (action, id).
    fn link(s: &str) -> Option<(&'static str, String)> {
        super::link_target(s).map(|l| (l.action, l.id))
    }

    #[test]
    fn a_game_link_opens_its_page() {
        assert_eq!(link("recomplauncher://game/recompia"), Some(("open", "recompia".into())));
        assert_eq!(link("RecompLauncher://Game/zelda64-recomp/"), Some(("open", "zelda64-recomp".into())));
        assert_eq!(link("recomplauncher://game/recompia?play=1#x"), Some(("open", "recompia".into())));
        assert_eq!(link("recomplauncher://game/recompia/extra"), Some(("open", "recompia".into())));
    }

    #[test]
    fn a_launch_link_asks_to_launch() {
        assert_eq!(link("recomplauncher://launch/recompia"), Some(("launch", "recompia".into())));
        assert_eq!(link("RECOMPLAUNCHER://LAUNCH/recompia"), Some(("launch", "recompia".into())));
    }

    #[test]
    fn an_install_link_asks_to_install() {
        assert_eq!(link("recomplauncher://install/recompia"), Some(("install", "recompia".into())));
        assert_eq!(link("recomplauncher://Install/recompia/"), Some(("install", "recompia".into())));
    }

    #[test]
    fn an_uninstall_link_asks_to_uninstall() {
        assert_eq!(link("recomplauncher://uninstall/recompia"), Some(("uninstall", "recompia".into())));
        assert_eq!(link("recomplauncher://UnInstall/recompia?x=1"), Some(("uninstall", "recompia".into())));
    }

    #[test]
    fn a_link_word_the_launcher_doesnt_know_is_no_link() {
        for bad in ["recomplauncher://play/recompia", "recomplauncher://delete/recompia", "recomplauncher://update/recompia", "recomplauncher://recompia"] {
            assert_eq!(link(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_link_with_a_bad_id_is_no_link() {
        for bad in ["recomplauncher://game/", "recomplauncher://install/", "recomplauncher://game/../x", "recomplauncher://launch/a%20b", "recomplauncher://uninstall/a.exe", "https://recomplauncher.com/game/recompia", "recomplauncher:game/x", "--play"] {
            assert_eq!(link(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_link_with_a_long_id_is_no_link() {
        let long = "a".repeat(81);
        for verb in ["game", "launch", "install", "uninstall"] {
            assert_eq!(link(&format!("recomplauncher://{verb}/{long}")), None, "{verb}");
        }
        assert_eq!(link(&format!("recomplauncher://game/{}", "a".repeat(80))), Some(("open", "a".repeat(80))));
    }

    #[test]
    fn an_older_release_isnt_an_update() {
        assert!(super::older_version("0.42", "1.0"));
        assert!(super::older_version("v0.9.1", "1.0.0"));
        assert!(!super::older_version("1.1", "1.0"));
        assert!(!super::older_version("nightly-2026", "1.0"));
        assert!(super::older_version("v1.9", "v1.10a"));
    }

    #[test]
    fn a_release_candidate_is_newer_than_a_later_numbered_beta() {
        assert!(!super::older_version("v2.0.0-rc.1", "v2.0.0-beta.5"));
        assert!(super::older_version("v2.0.0-beta.5", "v2.0.0-rc.1"));
    }

    #[test]
    fn a_preview_is_newer_than_an_alpha() {
        assert!(super::older_version("1.0.0-alpha.1", "1.0.0-preview.2"));
    }

    #[test]
    fn a_pre_is_newer_than_a_beta() {
        assert!(super::older_version("1.0.0-beta.3", "1.0.0-pre.1"));
    }

    #[test]
    fn a_nightly_is_older_than_an_alpha() {
        assert!(super::older_version("1.0.0-nightly.5", "1.0.0-alpha.1"));
    }

    #[test]
    fn an_unknown_label_sits_between_alpha_and_rc() {
        assert!(super::older_version("1.0.0-alpha.1", "1.0.0-foo.1"));
        assert!(super::older_version("1.0.0-foo.1", "1.0.0-rc.1"));
    }

    #[test]
    fn a_fourth_version_part_counts() {
        assert!(super::older_version("1.2.3.4", "1.2.3.5"));
        assert!(!super::older_version("1.2.3.5", "1.2.3.4"));
    }

    #[test]
    fn the_players_copy_moves_out_before_uninstall() {
        let d = std::env::temp_dir().join(format!("rl-keep-{}", std::process::id()));
        let game = d.join("pokemon-platinum");
        std::fs::create_dir_all(game.join("rom")).unwrap();
        std::fs::write(game.join("rom/platinum.nds"), b"x").unwrap();
        std::fs::create_dir_all(d.join("Game Copies/pokemon-platinum")).unwrap();
        std::fs::write(d.join("Game Copies/pokemon-platinum/platinum.nds"), b"old").unwrap();
        let to = super::save_copy_out(&game, "pokemon-platinum", &game.join("rom/platinum.nds")).unwrap();
        assert_eq!(to, d.join("Game Copies/pokemon-platinum/platinum (2).nds"));
        assert!(to.is_file() && !game.join("rom/platinum.nds").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plain_start_script_gives_its_program() {
        let d = std::env::temp_dir().join(format!("rl-bat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("bin")).unwrap();
        std::fs::write(d.join("bin/Game.exe"), b"MZ").unwrap();
        std::fs::write(d.join("Play.bat"), "@echo off\r\ncd /d %~dp0\r\nstart \"\" \"bin\\Game.exe\" --fullscreen %*\r\n").unwrap();
        let (exe, args) = super::bat_target(&d.join("Play.bat")).unwrap();
        assert_eq!(exe, d.join("bin/Game.exe"));
        assert_eq!(args, vec!["--fullscreen"]);
        // More than one step, or a choice: left to Proton as it is.
        std::fs::write(d.join("Two.bat"), "Game1.exe\r\nbin\\Game.exe\r\n").unwrap();
        assert!(super::bat_target(&d.join("Two.bat")).is_none());
        std::fs::write(d.join("If.bat"), "if exist x goto a\r\nbin\\Game.exe\r\n").unwrap();
        assert!(super::bat_target(&d.join("If.bat")).is_none());
        // Output sent to a file, a second command, or another folder first: left as it is.
        std::fs::write(d.join("Log.bat"), "bin\\Game.exe > log.txt 2>&1\r\n").unwrap();
        assert!(super::bat_target(&d.join("Log.bat")).is_none());
        std::fs::write(d.join("Cd.bat"), "cd bin\r\nGame.exe\r\n").unwrap();
        assert!(super::bat_target(&d.join("Cd.bat")).is_none());
        // The script's folder in an argument becomes the real folder.
        std::fs::write(d.join("Root.bat"), "bin\\Game.exe --root \"%~dp0data\" -w\r\n").unwrap();
        let (_, args) = super::bat_target(&d.join("Root.bat")).unwrap();
        assert_eq!(args, vec!["--root".to_string(), format!("{}{}data", d.display(), std::path::MAIN_SEPARATOR), "-w".to_string()]);
        // A program outside the game's folder: never.
        std::fs::write(d.parent().unwrap().join(format!("rl-evil-{}.exe", std::process::id())), b"MZ").unwrap();
        std::fs::write(d.join("Out.bat"), format!("..\\rl-evil-{}.exe\r\n", std::process::id())).unwrap();
        assert!(super::bat_target(&d.join("Out.bat")).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_games_own_folder_or_program_is_never_its_copy() {
        let d = std::env::temp_dir().join(format!("rl-own-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let game = d.join("Recomp Library/mm3d-dekui");
        std::fs::create_dir_all(&game).unwrap();
        std::fs::write(game.join("Dekui.exe"), vec![0u8; 64]).unwrap();
        std::fs::write(game.join("data.bin"), b"x").unwrap();
        let need = crate::profile::GameCopy { kind: "iso_or_folder".into(), ..Default::default() };
        assert!(super::copy_ok(&need, &game, &game, true).unwrap_err().contains("own folder"));
        assert!(super::copy_ok(&need, &d.join("Recomp Library"), &game, true).unwrap_err().contains("installs games into"));
        assert!(super::copy_ok(&need, &game.join("Dekui.exe"), &game, true).unwrap_err().contains("program"));
        // A game that reads its files from its own folder (or unpacks the disc there): its folder is fine.
        let own = crate::profile::GameCopy { kind: "iso_or_folder".into(), into: ".".into(), ..Default::default() };
        assert!(super::copy_ok(&own, &game, &game, true).is_ok());
        // Set up before (an adopted game inside the player's copy): not turned away now.
        assert!(super::copy_ok(&need, &d.join("Recomp Library"), &game, false).is_ok());
        // A copy somewhere else is checked as before.
        let mine = d.join("My Games/mm3d.3ds");
        std::fs::create_dir_all(mine.parent().unwrap()).unwrap();
        std::fs::write(&mine, b"3ds").unwrap();
        assert!(super::copy_ok(&need, &mine, &game, true).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    // #374: the copy picked in a setup screen's box goes through take_pick, as any pick does.
    fn take_pick_dir(name: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("rl-take-pick-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let game = d.join("Recomp Library/aoe");
        std::fs::create_dir_all(&game).unwrap();
        (d, game)
    }

    fn copy_game() -> crate::profile::Profile {
        let mut p: crate::profile::Profile = serde_json::from_value(serde_json::json!({ "format": 1, "game": { "kind": "iso_or_folder", "label": "Your copy" }, "start": { "program": ["g"] } })).unwrap();
        p.lift_game();
        p
    }

    #[test]
    fn take_pick_takes_the_copy_picked_on_the_screen() {
        let (d, game) = take_pick_dir("picked");
        let st = app_in(&d, Library::default());
        let mine = d.join("My Games/aoe.nsp");
        std::fs::create_dir_all(mine.parent().unwrap()).unwrap();
        std::fs::write(&mine, b"nsp").unwrap();
        let p = copy_game();
        let g = Installed { path: game, ..Default::default() };
        assert_eq!(super::take_pick(&st, &p, p.main_input().unwrap(), &g, mine.clone()).unwrap(), mine);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn mac_game_profile() -> crate::profile::Profile {
        serde_json::from_value(serde_json::json!({
            "format": 1,
            "start": { "program": ["g"] },
            "inputs": [{ "id": "game", "role": "game", "label": "Your Mac game",
                "formats": [{ "type": "folder" }],
                "check": { "mac_bundle_ids": ["com.example.macgame"] } }],
        })).unwrap()
    }

    fn write_mac_game(app: &Path, id: &str) {
        let contents = app.join("Contents");
        std::fs::create_dir_all(&contents).unwrap();
        let mut info = plist::Dictionary::new();
        info.insert("CFBundleIdentifier".into(), plist::Value::String(id.into()));
        plist::Value::Dictionary(info).to_file_binary(contents.join("Info.plist")).unwrap();
    }

    #[test]
    fn take_pick_finds_a_renamed_mac_app_in_its_parent_folder() {
        let (d, game) = take_pick_dir("mac-parent");
        let st = app_in(&d, Library::default());
        let folder = d.join("Mac Games");
        let app = folder.join("Renamed Game.app");
        write_mac_game(&app, "com.example.macgame");
        write_mac_game(&folder.join("Other.app"), "com.example.other");
        let p = mac_game_profile();
        let g = Installed { path: game, ..Default::default() };
        assert_eq!(super::take_pick(&st, &p, p.main_input().unwrap(), &g, folder).unwrap(), app);
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn take_pick_does_not_replace_an_explicitly_selected_wrong_mac_app() {
        let (d, game) = take_pick_dir("mac-wrong");
        let st = app_in(&d, Library::default());
        let app = d.join("Mac Games/Wrong.app");
        write_mac_game(&app, "com.example.macgame.demo");
        write_mac_game(&app.join("Contents/MacGame.app"), "com.example.macgame");
        let p = mac_game_profile();
        let g = Installed { path: game, ..Default::default() };
        let error = super::take_pick(&st, &p, p.main_input().unwrap(), &g, app).unwrap_err();
        assert_eq!(error, "That Mac app is a different game.");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn an_unpacked_mac_app_is_its_own_copy() {
        let (d, _) = take_pick_dir("mac-unpacked");
        let app = d.join("Game.app");
        write_mac_game(&app, "com.example.macgame");
        let p = mac_game_profile();
        let i = p.main_input().unwrap();
        assert_eq!(super::copy_in(&i.as_copy(), i, &app), Some(app.clone()));
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn take_pick_asks_for_one_mac_app_when_the_parent_has_two_matches() {
        let (d, game) = take_pick_dir("mac-ambiguous");
        let st = app_in(&d, Library::default());
        let folder = d.join("Mac Games");
        write_mac_game(&folder.join("One.app"), "com.example.macgame");
        write_mac_game(&folder.join("Two.app"), "com.example.macgame");
        let p = mac_game_profile();
        let g = Installed { path: game, ..Default::default() };
        assert!(super::take_pick(&st, &p, p.main_input().unwrap(), &g, folder).is_err());
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn take_pick_turns_away_a_pick_that_is_gone() {
        let (d, game) = take_pick_dir("gone");
        let st = app_in(&d, Library::default());
        let p = copy_game();
        let g = Installed { path: game, ..Default::default() };
        let gone = d.join("My Games/gone.nsp");
        assert_eq!(super::take_pick(&st, &p, p.main_input().unwrap(), &g, gone).unwrap_err(), "That file isn't there anymore.");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn take_pick_checks_a_new_pick_and_not_the_one_from_before() {
        let (d, game) = take_pick_dir("own");
        let st = app_in(&d, Library::default());
        let p = copy_game();
        let mut g = Installed { path: game.clone(), ..Default::default() };
        assert!(super::take_pick(&st, &p, p.main_input().unwrap(), &g, game.clone()).unwrap_err().contains("own folder"));
        // The same one, set up before (an adopted game inside the player's copy): not checked again.
        g.setup_inputs.insert("game".into(), game.clone());
        assert_eq!(super::take_pick(&st, &p, p.main_input().unwrap(), &g, game.clone()).unwrap(), game);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A ROM picked in a .rar is unpacked beside it and the file inside is used, as for a .7z or
    /// .zip. Free tools can't make a .rar, so the sample is the unrar crate's own test archive
    /// (data/version.rar from unrar 0.5.8, MIT or Apache-2.0): one 11-byte file named VERSION.
    #[test]
    fn take_pick_unpacks_a_rom_picked_in_a_rar() {
        let (d, game) = take_pick_dir("rar");
        let st = app_in(&d, Library::default());
        let packed = d.join("My Games/Game (USA).rar");
        std::fs::create_dir_all(packed.parent().unwrap()).unwrap();
        std::fs::write(&packed, include_bytes!("../testdata/version.rar")).unwrap();
        let mut p: crate::profile::Profile = serde_json::from_value(serde_json::json!({ "format": 1, "game": { "kind": "file", "label": "Your ROM" }, "start": { "program": ["g"] } })).unwrap();
        p.lift_game();
        let g = Installed { path: game, ..Default::default() };
        let rom = super::take_pick(&st, &p, p.main_input().unwrap(), &g, packed).unwrap();
        assert_eq!(rom, d.join("My Games/Game (USA)/VERSION"));
        assert_eq!(std::fs::read(&rom).unwrap().len(), 11);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_with_no_rules_only_has_to_be_there() {
        let (d, game) = take_pick_dir("dlc");
        let st = app_in(&d, Library::default());
        let mut p = copy_game();
        p.inputs.push(serde_json::from_value(serde_json::json!({ "id": "dlc", "label": "DLC", "role": "dlc", "optional": true, "formats": [{ "type": "file" }] })).unwrap());
        let dlc = d.join("dlc.zip");
        std::fs::write(&dlc, b"a zip the game reads itself").unwrap();
        let g = Installed { path: game, ..Default::default() };
        let i = p.inputs.iter().find(|i| i.id == "dlc").unwrap();
        assert_eq!(super::take_pick(&st, &p, i, &g, dlc.clone()).unwrap(), dlc);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A recomp that reads a .nup, a .nx or a dump folder with exefs/main, and a dump of that kind
    /// (exefs/main, and a romfs whose biggest file is a game file).
    fn dump_game(d: &std::path::Path) -> (crate::profile::Profile, std::path::PathBuf) {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "inputs": [{ "id": "game", "label": "Your dump", "formats": [{ "type": "file", "extensions": ["nup", "nx"] }, { "type": "folder" }], "check": { "file": "exefs/main" } }],
            "start": { "program": ["g"] }
        }))
        .unwrap();
        let dump = d.join("My Games/Dump");
        std::fs::create_dir_all(dump.join("exefs")).unwrap();
        std::fs::create_dir_all(dump.join("romfs/Course")).unwrap();
        std::fs::write(dump.join("exefs/main"), b"code").unwrap();
        std::fs::write(dump.join("romfs/Course/Big.szs"), vec![0u8; 4096]).unwrap();
        (p, dump)
    }

    #[test]
    fn a_dumps_romfs_picked_takes_the_dump_around_it() {
        let (d, game) = take_pick_dir("romfs");
        let st = app_in(&d, Library::default());
        let (p, dump) = dump_game(&d);
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, p.main_input().unwrap(), &g, dump.join("romfs"));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap(), dump);
    }

    #[test]
    fn a_dumps_exefs_picked_takes_the_dump_around_it() {
        let (d, game) = take_pick_dir("exefs");
        let st = app_in(&d, Library::default());
        let (p, dump) = dump_game(&d);
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, p.main_input().unwrap(), &g, dump.join("exefs"));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap(), dump);
    }

    #[test]
    fn a_file_of_a_kind_the_input_does_not_take_is_turned_away() {
        let (d, game) = take_pick_dir("wrong-kind");
        let st = app_in(&d, Library::default());
        let (p, dump) = dump_game(&d);
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, p.main_input().unwrap(), &g, dump.join("romfs/Course/Big.szs"));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap_err(), "That isn't something this game reads. It takes a folder, or one of these files:\n.nup, .nx");
    }

    /// A game on `n` discs that all share one ID, as a recomp's file declares it: disc1 to discN.
    fn discs_game_file(id: &str, n: u32) -> serde_json::Value {
        let inputs: Vec<serde_json::Value> = (1..=n)
            .map(|k| serde_json::json!({ "id": format!("disc{k}"), "label": format!("Disc {k}"), "role": "disc", "formats": [{ "type": "file", "extensions": ["iso"] }], "check": { "ids": [id] } }))
            .collect();
        let args: Vec<String> = (1..=n).map(|k| format!("--disc{k}={{input:disc{k}}}")).collect();
        serde_json::json!({ "format": 1, "inputs": inputs, "prepare": { "program": ["importer"], "args": args }, "start": { "program": ["g"] } })
    }

    fn discs_game(id: &str, n: u32) -> crate::profile::Profile {
        serde_json::from_value(discs_game_file(id, n)).unwrap()
    }

    /// Discs 1 to 4 of an Xbox 360 game (title ID 4D5307FA) in `d`, as the folder scan finds them.
    fn four_x360_discs(d: &Path) -> Vec<roms::RomFile> {
        (1..=4u8)
            .map(|n| {
                let path = d.join(format!("Long Voyage (Disk {n}).iso"));
                std::fs::write(&path, roms::tests::x360_iso(&roms::tests::xex_disc_of(0x4D53_07FA, n, 4))).unwrap();
                roms::RomFile { title: format!("Long Voyage (Disk {n})"), system: "x360".into(), size: 1, path, region: String::new() }
            })
            .collect()
    }

    fn long_voyage_catalog() -> serde_json::Value {
        let launcher = discs_game_file("4D5307FA", 4);
        json!({ "apps": [{ "id": "longvoyage", "name": "Long Voyage", "game": "Long Voyage", "origin": "x360", "repo": "a/lv", "tag": "v1", "launcher": launcher, "launcher_from": "release" }] })
    }

    #[test]
    fn the_copy_box_of_a_game_on_four_discs_takes_disc_1() {
        let (d, _) = take_pick_dir("copy-box-disc-1");
        // In the order a scan finds them: by the name alone, the last one (Disc 4) was picked.
        let found = four_x360_discs(&d);
        let copy = copies_for(&long_voyage_catalog(), &found, &HashMap::new(), false).get("longvoyage").map(|r| r.path.clone());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(copy, Some(d.join("Long Voyage (Disk 1).iso")));
    }

    #[test]
    fn disc_4_alone_never_goes_in_the_copy_box() {
        let (d, _) = take_pick_dir("copy-box-disc-4");
        let found: Vec<roms::RomFile> = four_x360_discs(&d).into_iter().skip(3).collect();
        let copies = copies_for(&long_voyage_catalog(), &found, &HashMap::new(), false);
        let _ = std::fs::remove_dir_all(&d);
        assert!(copies.is_empty());
    }

    #[test]
    fn four_found_discs_each_go_in_their_own_box() {
        let (d, game) = take_pick_dir("four-boxes");
        let mut found = four_x360_discs(&d);
        found.reverse();
        let g = Installed { path: game, ..Default::default() };
        let boxes = found_discs(&found, &discs_game("4D5307FA", 4), &g, &[]);
        let _ = std::fs::remove_dir_all(&d);
        // Disc 1 is the copy box's, which copies_for fills.
        let want: BTreeMap<String, PathBuf> = (2..=4).map(|n| (format!("disc{n}"), d.join(format!("Long Voyage (Disk {n}).iso")))).collect();
        assert_eq!(boxes, want);
    }

    #[test]
    fn four_discs_are_placed_in_a_library_with_other_xbox_360_games() {
        let (d, game) = take_pick_dir("four-boxes-library");
        let mut found = vec![];
        // Another game on two discs, and a game on one, found before and after the set.
        for (name, title, number, count) in [("Sky Racer (Disc 2).iso", 0x4541_07EC, 2, 2), ("Puzzle Pop.iso", 0x5841_0901, 1, 1)] {
            let path = d.join(name);
            std::fs::write(&path, roms::tests::x360_iso(&roms::tests::xex_disc_of(title, number, count))).unwrap();
            found.push(roms::RomFile { title: name.into(), system: "x360".into(), size: 1, path, region: String::new() });
        }
        found.extend(four_x360_discs(&d));
        found.rotate_left(1);
        let g = Installed { path: game, ..Default::default() };
        let boxes = found_discs(&found, &discs_game("4D5307FA", 4), &g, &[]);
        let _ = std::fs::remove_dir_all(&d);
        let want: BTreeMap<String, PathBuf> = (2..=4).map(|n| (format!("disc{n}"), d.join(format!("Long Voyage (Disk {n}).iso")))).collect();
        assert_eq!(boxes, want);
    }

    #[test]
    fn a_box_whose_disc_is_gone_takes_the_found_one() {
        let (d, game) = take_pick_dir("found-gone");
        let found = four_x360_discs(&d);
        let mut g = Installed { path: game, ..Default::default() };
        g.setup_inputs.insert("disc2".into(), d.join("moved away.iso"));
        let boxes = found_discs(&found, &discs_game("4D5307FA", 4), &g, &[]);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(boxes.get("disc2"), Some(&d.join("Long Voyage (Disk 2).iso")));
    }

    #[test]
    fn a_box_emptied_in_the_window_isnt_filled_again() {
        let (d, game) = take_pick_dir("found-cleared");
        let found = four_x360_discs(&d);
        let g = Installed { path: game, ..Default::default() };
        let boxes = found_discs(&found, &discs_game("4D5307FA", 4), &g, &["disc3".to_string()]);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(boxes.keys().collect::<Vec<_>>(), ["disc2", "disc4"]);
    }

    #[test]
    fn a_found_disc_of_a_kind_the_box_doesnt_take_is_passed_over() {
        let (d, game) = take_pick_dir("found-kind");
        let found: Vec<roms::RomFile> = ["Tide Runner (Disc 2).gcm", "Tide Runner (Disc 2).iso"]
            .iter()
            .map(|name| {
                let path = d.join(name);
                std::fs::write(&path, roms::tests::gc_disc(b"GTRE01", 1)).unwrap();
                roms::RomFile { title: String::new(), system: "gc".into(), size: 1, path, region: String::new() }
            })
            .collect();
        let g = Installed { path: game, ..Default::default() };
        let boxes = found_discs(&found, &discs_game("GTRE01", 2), &g, &[]);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(boxes.get("disc2"), Some(&d.join("Tide Runner (Disc 2).iso")));
    }

    #[test]
    fn one_found_disc_fills_one_box() {
        let (d, game) = take_pick_dir("found-once");
        let found = four_x360_discs(&d);
        // Two boxes whose ids both read as Disc 2.
        let mut file = discs_game_file("4D5307FA", 2);
        let second = serde_json::json!({ "id": "disc02", "label": "Disc 2 again", "role": "disc", "formats": [{ "type": "file", "extensions": ["iso"] }], "check": { "ids": ["4D5307FA"] } });
        file["inputs"].as_array_mut().unwrap().push(second);
        let p: crate::profile::Profile = serde_json::from_value(file).unwrap();
        let g = Installed { path: game, ..Default::default() };
        let boxes = found_discs(&found, &p, &g, &[]);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(boxes.len(), 1);
    }

    #[test]
    fn a_folder_of_discs_picked_for_disc_1_takes_disc_1_over_a_bigger_disc_2() {
        let (d, game) = take_pick_dir("folder-of-discs");
        let st = app_in(&d, Library::default());
        let folder = d.join("Long Voyage");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("Disc 1.iso"), roms::tests::x360_iso(&roms::tests::xex_disc_of(0x4D53_07FA, 1, 2))).unwrap();
        let mut bigger = roms::tests::x360_iso(&roms::tests::xex_disc_of(0x4D53_07FA, 2, 2));
        bigger.extend(vec![0u8; 4096]);
        std::fs::write(folder.join("Disc 2.iso"), bigger).unwrap();
        let p = discs_game("4D5307FA", 2);
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, p.main_input().unwrap(), &g, folder.clone());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap(), folder.join("Disc 1.iso"));
    }

    #[test]
    fn a_found_disc_already_picked_for_a_box_isnt_placed_again() {
        let (d, game) = take_pick_dir("found-picked");
        let found = four_x360_discs(&d);
        let mut g = Installed { path: game, ..Default::default() };
        g.setup_inputs.insert("disc3".into(), d.join("Long Voyage (Disk 3).iso"));
        let boxes = found_discs(&found, &discs_game("4D5307FA", 4), &g, &[]);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(boxes.keys().collect::<Vec<_>>(), ["disc2", "disc4"]);
    }

    #[test]
    fn a_found_disc_with_no_number_is_never_placed_by_itself() {
        let (d, game) = take_pick_dir("found-no-number");
        let path = d.join("Long Voyage.iso");
        std::fs::write(&path, roms::tests::x360_iso(&roms::tests::xex_disc_of(0x4D53_07FA, 0, 0))).unwrap();
        let found = vec![roms::RomFile { title: "Long Voyage".into(), system: "x360".into(), size: 1, path, region: String::new() }];
        let g = Installed { path: game, ..Default::default() };
        let boxes = found_discs(&found, &discs_game("4D5307FA", 4), &g, &[]);
        let _ = std::fs::remove_dir_all(&d);
        assert!(boxes.is_empty());
    }

    #[test]
    fn the_second_gamecube_disc_goes_in_the_disc_2_box() {
        let (d, game) = take_pick_dir("gc-boxes");
        let found: Vec<roms::RomFile> = (0..2u8)
            .map(|index| {
                let path = d.join(format!("Tide Runner (Disc {}).iso", index + 1));
                std::fs::write(&path, roms::tests::gc_disc(b"GTRE01", index)).unwrap();
                roms::RomFile { title: String::new(), system: "gc".into(), size: 1, path, region: String::new() }
            })
            .collect();
        let g = Installed { path: game, ..Default::default() };
        let boxes = found_discs(&found, &discs_game("GTRE01", 2), &g, &[]);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(boxes.get("disc2"), Some(&d.join("Tide Runner (Disc 2).iso")));
    }

    #[test]
    fn a_disc_picked_for_another_discs_box_is_turned_away() {
        let (d, game) = take_pick_dir("wrong-disc-box");
        let st = app_in(&d, Library::default());
        let found = four_x360_discs(&d);
        let p = discs_game("4D5307FA", 4);
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, p.main_input().unwrap(), &g, found[3].path.clone());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap_err(), "This is Disc 4. This box needs Disc 1.");
    }

    #[test]
    fn a_disc_picked_for_its_own_box_is_taken() {
        let (d, game) = take_pick_dir("right-disc-box");
        let st = app_in(&d, Library::default());
        let found = four_x360_discs(&d);
        let p = discs_game("4D5307FA", 4);
        let disc2 = p.inputs.iter().find(|i| i.id == "disc2").unwrap();
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, disc2, &g, found[1].path.clone());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap(), found[1].path);
    }

    #[test]
    fn a_game_on_one_disc_takes_its_disc() {
        let (d, game) = take_pick_dir("one-disc-box");
        let st = app_in(&d, Library::default());
        let path = d.join("Racer.iso");
        std::fs::write(&path, roms::tests::x360_iso(&roms::tests::xex_disc_of(0x4541_07EC, 1, 1))).unwrap();
        let p = discs_game("454107EC", 1);
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, p.main_input().unwrap(), &g, path.clone());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap(), path);
    }

    #[test]
    fn a_disc_with_no_number_is_taken_in_any_box() {
        let (d, game) = take_pick_dir("no-number-box");
        let st = app_in(&d, Library::default());
        let path = d.join("Long Voyage.iso");
        std::fs::write(&path, roms::tests::x360_iso(&roms::tests::xex_disc_of(0x4D53_07FA, 0, 0))).unwrap();
        let p = discs_game("4D5307FA", 4);
        let disc3 = p.inputs.iter().find(|i| i.id == "disc3").unwrap();
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, disc3, &g, path.clone());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap(), path);
    }

    #[test]
    fn a_folder_with_its_nup_and_a_bigger_xci_takes_the_nup() {
        let (d, game) = take_pick_dir("nup-and-xci");
        let st = app_in(&d, Library::default());
        let (p, _) = dump_game(&d);
        let folder = d.join("Switch");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("Game.nup"), vec![0u8; 1024]).unwrap();
        std::fs::write(folder.join("Game.xci"), vec![0u8; 8192]).unwrap();
        let g = Installed { path: game, ..Default::default() };
        let taken = super::take_pick(&st, &p, p.main_input().unwrap(), &g, folder.clone());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(taken.unwrap(), folder.join("Game.nup"));
    }

    #[test]
    fn the_window_hears_where_an_unreadable_game_list_was_set_aside() {
        let d = std::env::temp_dir().join(format!("rl-state-aside-{}", std::process::id()));
        let aside = d.join("library.unreadable-2026-11-29-101500.json");
        let lib = Library { set_aside_to: Some(aside.clone()), ..Default::default() };
        let state = super::state_of(&app_in(&d, lib));
        assert_eq!(state["libraryUnread"], serde_json::json!({ "kept": true, "file": aside }));
    }

    #[test]
    fn the_window_hears_when_an_unreadable_game_list_was_left_in_place() {
        let d = std::env::temp_dir().join(format!("rl-state-unread-{}", std::process::id()));
        let lib = Library { unread: true, ..Default::default() };
        let state = super::state_of(&app_in(&d, lib));
        assert_eq!(state["libraryUnread"], serde_json::json!({ "kept": false, "file": d.join("library.json") }));
    }

    #[test]
    fn a_game_list_that_read_brings_no_notice() {
        let d = std::env::temp_dir().join(format!("rl-state-read-{}", std::process::id()));
        let state = super::state_of(&app_in(&d, Library::default()));
        assert!(state["libraryUnread"].is_null());
    }

    /// A launcher folder that's a file: library.json can't be saved in it.
    fn cant_save(name: &str) -> (PathBuf, App) {
        let d = std::env::temp_dir().join(format!("rl-unsaved-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_file(&d);
        std::fs::write(&d, b"not a folder").unwrap();
        (d.clone(), app_in(&d, Library::default()))
    }

    /// The launcher folder made a folder again, so saving works.
    fn can_save_again(d: &Path) {
        std::fs::remove_file(d).unwrap();
        std::fs::create_dir_all(d).unwrap();
    }

    #[test]
    fn a_failed_save_is_noted_and_one_that_works_clears_it() {
        let (d, st) = cant_save("noted");
        assert!(st.try_save().is_err());
        assert!(st.saving.error.lock().unwrap().is_some());
        can_save_again(&d);
        assert!(st.try_save().is_ok());
        assert!(st.saving.error.lock().unwrap().is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Whether the library.json saved in `d` has the tray's notification as told.
    fn saved_tray_told(d: &Path) -> bool {
        let saved: Value = serde_json::from_slice(&std::fs::read(d.join("library.json")).unwrap()).unwrap();
        saved["settings"]["tray_told"] == Value::Bool(true)
    }

    /// A copy of the library taken to be saved now, with its number, to be written later.
    fn copy_for_later(st: &App) -> (Library, u64) {
        let l = st.lib.lock().unwrap();
        (l.clone(), st.saving.taken.fetch_add(1, Ordering::SeqCst) + 1)
    }

    #[test]
    fn an_older_copy_never_takes_the_place_of_a_newer_one_on_disk() {
        let d = std::env::temp_dir().join(format!("rl-unsaved-order-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let st = app_in(&d, Library::default());
        let (old, n) = copy_for_later(&st);
        st.lib.lock().unwrap().settings.tray_told = true;
        st.try_save().unwrap();
        assert!(st.write(&old, n).is_ok());
        assert!(saved_tray_told(&d));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_older_copy_that_saves_after_a_newer_one_failed_leaves_the_failure() {
        let (d, st) = cant_save("older");
        let (old, n) = copy_for_later(&st);
        assert!(st.try_save().is_err());
        can_save_again(&d);
        assert!(st.write(&old, n).is_err());
        assert!(st.saving.error.lock().unwrap().is_some());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_save_made_while_holding_the_library_is_noted_when_it_fails() {
        let (d, st) = cant_save("held");
        {
            let l = st.lib.lock().unwrap();
            assert!(st.save_held(&l).is_err());
        }
        assert!(!st.unsaved_notice().is_null());
        let _ = std::fs::remove_file(&d);
    }

    #[test]
    fn a_failure_is_new_once_not_on_each_failed_retry() {
        let (d, st) = cant_save("once");
        let e = std::io::Error::other("full");
        assert!(st.newly_unsaved(&e));
        assert!(!st.newly_unsaved(&e));
        *st.saving.error.lock().unwrap() = None;
        assert!(st.newly_unsaved(&e));
        let _ = std::fs::remove_file(&d);
    }

    /// The test program is neither an AppImage nor inside a Mac app, like a .deb or a build run from
    /// its folder.
    #[test]
    fn the_window_is_told_whether_this_install_updates_itself() {
        let d = std::env::temp_dir().join(format!("rl-updates-itself-{}", std::process::id()));
        let state = super::state_of(&app_in(&d, Library::default()));
        assert_eq!(state["updatesItself"], cfg!(windows));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_window_hears_while_the_game_list_cant_be_saved() {
        let (d, st) = cant_save("state");
        let _ = st.try_save();
        let state = super::state_of(&st);
        assert!(state["librarySave"]["error"].is_string());
        assert_eq!(state["librarySave"]["file"], serde_json::json!(d.join("library.json")));
        can_save_again(&d);
        let _ = st.try_save();
        assert!(super::state_of(&st)["librarySave"].is_null());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_list_not_read_at_start_isnt_said_as_unsaved() {
        let d = std::env::temp_dir().join(format!("rl-unsaved-unread-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("library.json"), b"{").unwrap();
        let st = app_in(&d, Library { unread: true, ..Default::default() });
        assert!(st.try_save().is_err());
        assert!(st.unsaved_notice().is_null());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn only_one_retry_task_runs_at_a_time() {
        let (d, st) = cant_save("one-task");
        assert!(st.claim_retrying());
        assert!(!st.claim_retrying());
        let _ = std::fs::remove_file(&d);
    }

    #[test]
    fn the_retry_task_stops_once_a_save_works() {
        let (d, st) = cant_save("retry");
        let _ = st.try_save();
        assert!(st.claim_retrying());
        std::thread::scope(|s| {
            let task = s.spawn(|| super::keep_saving(&st, std::time::Duration::from_millis(10)));
            std::thread::sleep(std::time::Duration::from_millis(50));
            can_save_again(&d);
            task.join().unwrap();
        });
        assert!(st.unsaved_notice().is_null());
        assert!(!st.saving.retrying.load(Ordering::SeqCst));
        assert!(d.join("library.json").is_file());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_with_a_copy_and_named_inputs_is_ready_after_its_setup() {
        let (d, game) = take_pick_dir("kept");
        let copy = d.join("My Games/Combo");
        std::fs::create_dir_all(&copy).unwrap();
        let mut p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "format": 1,
            "game": { "kind": "iso_or_folder", "label": "Your Combo dump" },
            "inputs": [{ "id": "dlc", "label": "DLC", "role": "dlc", "optional": true, "formats": [{ "type": "file" }] }],
            "prepare": { "program": ["builder.sh"], "args": ["--game={game}"] },
            "start": { "program": ["play.sh"] }
        }))
        .unwrap();
        p.lift_game();
        let mut g = Installed { id: "combo".into(), path: game, tag: "v1".into(), set_up: "v1".into(), ..Default::default() };
        g.setup_inputs.insert("game".into(), copy);
        let rows = crate::inputs::rows(&p, &g, &d).unwrap();
        let facts = crate::setup_state::Facts { profile: &p, game: &g, rows: &rows, set_up: &g.set_up, cut: false, own_program: false, skipped: false };
        let status = crate::setup_state::of(&facts);
        assert!(status.ready, "{status:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn running_stats_are_not_something_missing() {
        assert!(super::stats_line("[host] vk_pipeline: gpl: 57 fast links (9 by workers; avg 0.01 ms, max 0.13 ms, 0 failed), 16 draws lookups found shader libraries missing (left to a worker)"));
        assert!(super::stats_line("[host] frametime: 60 s: 3509 frames in 60.0 s, mean 58.5 fps"));
        assert!(!super::stats_line("error: default.xex is missing"));
        assert!(!super::stats_line("could not find game data in ./assets"));
        for l in ["ProtonFixes[56194] WARN: Game title not found in CSV", "Proton: Error: unable to use parent for game drive, path /run/media/duke/GamingDrive", "ERROR: ld.so: object '/home/wes/.local/share/Steam/steamrt32/gameoverlayrenderer.so' from LD_PRELOAD cannot be preloaded (wrong ELF class: ELFCLASS32): ignored."] {
            assert!(super::runtime_line(&l.to_lowercase()), "{l}");
        }
        assert!(!super::runtime_line("error: default.xex is missing"));
    }

    #[test]
    fn a_game_saying_its_files_are_wrong_is_heard() {
        assert!(wrong_copy_line("=== Super Mario Strikers: wrong game data ==="));
        assert!(wrong_copy_line("That folder is not the Super Mario Strikers disc."));
        assert!(wrong_copy_line("The path is probably pointing one level too high or too low"));
        assert!(!wrong_copy_line("Loading the disc..."));
        assert!(!wrong_copy_line("Region: USA"));
    }

    #[test]
    fn paths_typed_without_quotes() {
        let d = std::env::temp_dir().join(format!("rl args {}", std::process::id()));
        std::fs::create_dir_all(d.join("CTR Nitro Fueled")).unwrap();
        let p = d.join("CTR Nitro Fueled").to_string_lossy().to_string();
        let typed = format!("--fullscreen {p} --x");
        assert_eq!(super::join_paths(super::split_args(&typed)), vec!["--fullscreen".to_string(), p.clone(), "--x".to_string()]);
        let typed = format!("--game={p}");
        assert_eq!(super::join_paths(super::split_args(&typed)), vec![format!("--game={p}")]);
        let _ = std::fs::remove_dir_all(&d);
    }

    use super::*;

    #[test]
    fn folder_checks_do_not_identify_unrelated_game_files() {
        let d = std::env::temp_dir().join(format!("rl-folder-copy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("copy/58410A9F/000D0000")).unwrap();
        std::fs::write(d.join("copy/58410A9F/000D0000/package"), b"game package").unwrap();
        let wrong = d.join("Super Mario 64 DS.nds");
        std::fs::write(&wrong, vec![0u8; 8192]).unwrap();
        let found = roms::RomFile { path: wrong, system: "nds".into(), title: "Super Mario 64 DS".into(), region: String::new(), size: 8192 };
        let cat = json!({ "apps": [{ "id": "pants", "game": "The Fancy Pants Adventures", "origin": "x360", "repo": "example/pants",
            "tag": "v1", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["game.exe"] }, "game": {
                "kind": "iso_or_folder", "check": { "file": "58410A9F/000D0000/package" }
            } } }] });
        let dirs = HashMap::new();
        assert!(copies_for(&cat, &[found.clone()], &dirs, false).is_empty());
        // Unreadable IDs must not let a folder-only check identify that file either.
        let mut with_ids = cat.clone();
        with_ids["apps"][0]["launcher"]["game"]["check"]["ids"] = json!(["58410A9F"]);
        assert!(copies_for(&with_ids, &[found.clone()], &dirs, false).is_empty());
        // A folder that really contains the identifying file still matches under any name.
        let folder = roms::RomFile { path: d.join("copy"), system: "x360".into(), title: "copy".into(), region: String::new(), size: 0 };
        assert_eq!(copies_for(&cat, &[found, folder.clone()], &dirs, false).get("pants").map(|r| &r.path), Some(&folder.path));
        // A package explicitly matched by its title is still eligible for setup.
        let named = d.join("The Fancy Pants Adventures.bin");
        std::fs::write(&named, b"game package").unwrap();
        let package = roms::RomFile { path: named, system: "x360".into(), title: "The Fancy Pants Adventures".into(), region: String::new(), size: 12 };
        assert!(copies_for(&cat, &[package], &dirs, false).contains_key("pants"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A Switch game whose copy input takes these file types, checked by its title ID.
    fn switch_game_taking(extensions: &[&str]) -> Value {
        json!({ "apps": [{ "id": "zelda", "game": "Zelda", "origin": "switch", "repo": "example/zelda",
            "tag": "v1", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["game.exe"] }, "inputs": [
                { "id": "game", "label": "Your game", "role": "game", "formats": [{ "type": "file", "extensions": extensions }],
                  "check": { "ids": ["0100F2C0115B6000"] } }
            ] } }] })
    }

    /// A Switch dump in a folder of its own, as the scan finds it.
    fn found_switch_dump(tag: &str, name: &str) -> (PathBuf, Vec<roms::RomFile>) {
        let d = std::env::temp_dir().join(format!("rl-nsz-offer-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join(name), vec![0u8; 0x4000]).unwrap();
        let found = roms::scan(&[d.clone()]);
        (d, found)
    }

    #[test]
    fn a_found_nsz_is_offered_to_a_game_that_takes_nsz() {
        let (d, found) = found_switch_dump("takes", "Zelda [0100F2C0115B6000][v0].nsz");
        let copies = copies_for(&switch_game_taking(&["nsp", "nsz"]), &found, &HashMap::new(), false);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(found.len(), 1);
        assert!(copies.contains_key("zelda"));
    }

    #[test]
    fn a_found_nsz_isnt_offered_to_a_game_that_takes_only_nsp_and_xci() {
        let (d, found) = found_switch_dump("refuses", "Zelda [0100F2C0115B6000][v0].NSZ");
        let copies = copies_for(&switch_game_taking(&["nsp", "xci"]), &found, &HashMap::new(), false);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(found.len(), 1);
        assert!(copies.is_empty());
    }

    /// A Switch game matched by its name only (no check that tells copies apart), whose copy input
    /// takes these file types.
    fn switch_game_by_name(extensions: &[&str]) -> Value {
        json!({ "apps": [{ "id": "zelda", "game": "Zelda", "origin": "switch", "repo": "example/zelda",
            "tag": "v1", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["game.exe"] }, "inputs": [
                { "id": "game", "label": "Your game", "role": "game", "formats": [{ "type": "file", "extensions": extensions }] }
            ] } }] })
    }

    fn switch_file(name: &str) -> roms::RomFile {
        roms::RomFile { path: PathBuf::from(format!("/roms/{name}")), system: "switch".into(), title: "Zelda".into(), region: String::new(), size: 0x4000 }
    }

    /// The name match all three callers use (copies_for, the owned-games notice, the phone).
    fn name_match(cat: &Value, found: &[roms::RomFile]) -> Option<PathBuf> {
        let none = HashMap::new();
        let types = CopyTypes::new(&none, false);
        roms::match_catalog(cat, found, &|a, r| types.takes(a, r)).get("zelda").map(|r| r.path.clone())
    }

    #[test]
    fn the_nsp_is_matched_for_a_game_that_takes_only_nsp_with_the_nsp_scanned_first() {
        let found = [switch_file("Zelda.nsp"), switch_file("Zelda.nsz")];
        assert_eq!(name_match(&switch_game_by_name(&["nsp"]), &found), Some(PathBuf::from("/roms/Zelda.nsp")));
    }

    #[test]
    fn the_nsp_is_matched_for_a_game_that_takes_only_nsp_with_the_nsz_scanned_first() {
        let found = [switch_file("Zelda.nsz"), switch_file("Zelda.nsp")];
        assert_eq!(name_match(&switch_game_by_name(&["nsp"]), &found), Some(PathBuf::from("/roms/Zelda.nsp")));
    }

    #[test]
    fn a_game_that_takes_nsp_and_nsz_is_matched_to_one_of_them() {
        let found = [switch_file("Zelda.nsz"), switch_file("Zelda.nsp")];
        let picked = name_match(&switch_game_by_name(&["nsp", "nsz"]), &found);
        assert!(found.iter().any(|r| Some(&r.path) == picked.as_ref()), "{picked:?}");
    }

    #[test]
    fn a_found_update_nsz_isnt_offered_as_the_game() {
        let (d, found) = found_switch_dump("update", "Zelda [0100F2C0115B6800][v65536].nsz");
        let copies = copies_for(&switch_game_taking(&["nsp", "nsz"]), &found, &HashMap::new(), false);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(found.len(), 1);
        assert!(copies.is_empty());
    }

    #[test]
    fn a_ps4_folder_is_found_by_the_title_ids_its_game_check_lists() {
        let d = std::env::temp_dir().join(format!("rl-ps4-ids-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let ours = d.join("Diablo 3/CUSA00242");
        let other = d.join("The Order 1886/CUSA00035");
        roms::tests::ps4_folder(&ours, "Diablo III: Reaper of Souls – Ultimate Evil Edition", "CUSA00242");
        roms::tests::ps4_folder(&other, "The Order: 1886", "CUSA00035");
        let found = roms::scan(&[d.clone()]);
        assert_eq!(found.len(), 2);
        let cat = json!({ "apps": [{ "id": "sanctuary", "game": "Diablo III", "origin": "ps4", "repo": "example/sanctuary",
            "tag": "v1", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["game.exe"] }, "game": {
                "kind": "folder", "check": { "file": "eboot.bin", "ids": ["CUSA00243", "CUSA00242"] }
            } } }] });
        let matched = copies_for(&cat, &found, &HashMap::new(), false);
        assert_eq!(matched.get("sanctuary").map(|r| &r.path), Some(&ours));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_ps4_folder_is_not_found_by_eboot_bin_alone() {
        let d = std::env::temp_dir().join(format!("rl-ps4-noids-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        roms::tests::ps4_folder(&d.join("CUSA00242"), "Diablo III: Reaper of Souls – Ultimate Evil Edition", "CUSA00242");
        let found = roms::scan(&[d.clone()]);
        let cat = json!({ "apps": [{ "id": "sanctuary", "game": "Diablo III", "origin": "ps4", "repo": "example/sanctuary",
            "tag": "v1", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["game.exe"] }, "game": {
                "kind": "folder", "check": { "file": "eboot.bin" }
            } } }] });
        assert!(copies_for(&cat, &found, &HashMap::new(), false).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn disc_checks_do_not_identify_unrelated_folders() {
        let d = std::env::temp_dir().join(format!("rl-disc-copy-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("data.bin"), b"another game's data").unwrap();
        let folder = roms::RomFile { path: d.clone(), system: "x360".into(), title: "Other Game".into(), region: String::new(), size: 0 };
        let cat = json!({ "apps": [{ "id": "disc-game", "game": "My Disc Game", "repo": "example/disc-game",
            "tag": "v1", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["game.exe"] }, "game": {
                "kind": "iso_or_folder", "check": { "iso9660": "SLUS_206.51" }
            } } }] });
        assert!(copies_for(&cat, &[folder], &HashMap::new(), false).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch2_package_is_found_by_its_build_id() {
        use crate::nup::tests::{nso, package};
        let d = std::env::temp_dir().join(format!("rl-nupfind-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut id = [7u8; 32];
        id[..4].copy_from_slice(&[0xe0, 0xf3, 0xcc, 0xfa]);
        let rom = |name: &str, id: &[u8; 32]| {
            let p = d.join(name);
            std::fs::write(&p, package(&[(0, vec![("main", nso(id), 0)])])).unwrap();
            roms::RomFile { path: p, system: "switch2".into(), title: name.into(), region: String::new(), size: 0 }
        };
        let ours = rom("backup-07.nup", &id);
        let other = rom("other.nup", &[9u8; 32]);
        let cat = json!({ "apps": [{ "id": "hs", "name": "Hookshot", "game": "Some Game", "origin": "switch2", "repo": "a/hs",
            "tag": "v1", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["g.exe"] }, "game": { "kind": "iso_or_folder", "label": "Your .nup", "check": { "nup_build_id": "e0f3ccfa" } } } }] });
        let dirs = HashMap::new();
        assert!(copies_for(&cat, &[other.clone()], &dirs, false).is_empty());
        assert_eq!(copies_for(&cat, &[other, ours.clone()], &dirs, false).get("hs").map(|r| r.path.clone()), Some(ours.path));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_listed_cross_console_id_admits_a_loose_disc_but_skips_a_cartridge_file() {
        let d = std::env::temp_dir().join(format!("rl-cross-console-id-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut h = vec![0u8; 8 * 1024];
        h[..6].copy_from_slice(b"RZDE01");
        h[0x18..0x1C].copy_from_slice(&[0x5D, 0x1C, 0x9E, 0xA3]);
        let p = d.join("backup-07.iso");
        std::fs::write(&p, &h).unwrap();
        std::fs::OpenOptions::new().write(true).open(&p).unwrap().set_len(51 * 1024 * 1024).unwrap();
        let found = roms::scan(&[d.clone()]);
        let own = json!({ "format": 1, "game": { "kind": "iso", "label": "Your Twilight Princess disc image", "check": { "ids": ["GZ2E", "RZDE"] } }, "start": { "program": ["dusklight.exe"] } });
        let cat = json!({ "apps": [{ "id": "dusklight", "name": "Dusklight", "game": "The Legend of Zelda: Twilight Princess", "origin": "gc", "repo": "TwilitRealm/dusklight", "tag": "v1", "launcher": own, "launcher_from": "release" }] });
        let matched = copies_for(&cat, &found, &HashMap::new(), false);
        // The same header is readable by copy_id, so treating the cartridge as a candidate
        // would produce a match. Its file type should keep it out of the disc-ID fallback.
        let cart_dir = d.join("cartridge");
        std::fs::create_dir_all(&cart_dir).unwrap();
        std::fs::write(cart_dir.join("backup-08.sfc"), &h).unwrap();
        let carts = roms::scan(&[cart_dir]);
        let cart_matches = copies_for(&cat, &carts, &HashMap::new(), false);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].system, "wii");
        assert_eq!(matched.get("dusklight").map(|r| &r.path), Some(&p));
        assert_eq!(carts.len(), 1);
        assert_eq!(carts[0].system, "snes");
        assert!(cart_matches.is_empty());
    }

    #[test]
    fn packed_by_name_needs_no_disk_and_packed_still_wants_a_file() {
        let d = std::env::temp_dir().join(format!("rl-packed-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Folder.7z")).unwrap();
        std::fs::write(d.join("Game.7z"), b"7z").unwrap();
        let disc: profile::GameCopy = serde_json::from_value(json!({ "kind": "iso", "label": "Your disc image (.iso)" })).unwrap();
        let reads_7z: profile::GameCopy = serde_json::from_value(json!({ "kind": "iso", "label": "Your game (.7z)" })).unwrap();
        let got = (
            profile::packed(&disc, &d.join("Game.7z")),
            profile::packed(&disc, &d.join("Folder.7z")),
            profile::packed_by_name(&disc, &d.join("Folder.7z")),
            profile::packed_by_name(&disc, &d.join("Not there.7z")),
            profile::packed_by_name(&reads_7z, &d.join("Game.7z")),
        );
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got.0.as_deref(), Some("7z"));
        assert_eq!(got.1, None);
        assert_eq!(got.2.as_deref(), Some("7z"));
        assert_eq!(got.3.as_deref(), Some("7z"));
        assert_eq!(got.4, None);
    }

    #[test]
    fn another_games_disc_isnt_taken_for_this_one() {
        // Dusklight reads a Twilight Princess disc: a Super Mario Sunshine one in the same folder
        // isn't it, and neither is a PS2 disc.
        let d = std::env::temp_dir().join(format!("rl-dusk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let gc = |name: &str, id: &[u8; 6]| {
            let mut h = vec![0u8; 0x400];
            h[..6].copy_from_slice(id);
            h[0x1C..0x20].copy_from_slice(&[0xC2, 0x33, 0x9F, 0x3D]);
            let p = d.join(name);
            std::fs::write(&p, h).unwrap();
            roms::RomFile { path: p, system: "gc".into(), title: name.trim_end_matches(".iso").into(), region: "US".into(), size: 0x400 }
        };
        let sms = gc("Super Mario Sunshine (USA).iso", b"GMSE01");
        let ps2 = { let p = d.join("Some PS2 Game.iso"); std::fs::write(&p, vec![0u8; 0x400]).unwrap(); roms::RomFile { path: p, system: "ps2".into(), title: "Some PS2 Game".into(), region: "US".into(), size: 0x400 } };
        // The release's own file, as the catalog carries it (its disc IDs are what tells games apart).
        let own = json!({ "format": 1, "game": { "kind": "iso", "label": "Your Twilight Princess disc image", "check": { "ids": ["GZ2E", "GZ2P", "GZ2J", "RZDE", "RZDP", "RZDJ"] } }, "start": { "program": ["dusklight.exe"], "args": ["--dvd", "{game}"] } });
        let cat = json!({ "apps": [{ "id": "dusklight", "name": "Dusklight", "game": "The Legend of Zelda: Twilight Princess", "origin": "gc", "repo": "TwilitRealm/dusklight", "tag": "v1", "launcher": own, "launcher_from": "release" }] });
        let dirs = HashMap::new();
        assert!(copies_for(&cat, &[sms.clone(), ps2.clone()], &dirs, false).is_empty());
        // Its own disc, under any name, is.
        let tp = gc("disc1.iso", b"GZ2E01");
        assert_eq!(copies_for(&cat, &[sms, ps2, tp.clone()], &dirs, false).get("dusklight").map(|r| r.path.clone()), Some(tp.path.clone()));
        // And picking Sunshine for it is refused.
        let need = profile::find(Path::new(""), "", &cat["apps"][0], assets::os_now()).and_then(|p| p.main_copy()).unwrap();
        assert!(profile::check_copy(&need, &d.join("Super Mario Sunshine (USA).iso")).unwrap_err().contains("GMSE01"));
        assert!(profile::check_copy(&need, &tp.path).is_ok());
        // Checks that can't tell games apart: a common file, or nothing but "a disc image".
        assert!(need.identifies() && !need.identifies_by_contents());
        let common: profile::GameCopy = serde_json::from_value(json!({ "kind": "folder", "label": "x", "check": { "file": "default.xex" } })).unwrap();
        assert!(!common.identifies());
        let own: profile::GameCopy = serde_json::from_value(json!({ "kind": "folder", "label": "x", "check": { "file": "SLUS_203.12" } })).unwrap();
        assert!(own.identifies_by_contents());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_3ds_copy_under_any_name_is_found_by_check_ids() {
        let d = std::env::temp_dir().join(format!("rl-3ds-copies-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let write_3ds = |name: &str, id: u64| {
            let mut b = vec![0u8; 8 * 1024];
            b[0x100..0x104].copy_from_slice(b"NCSD");
            b[0x108..0x110].copy_from_slice(&id.to_le_bytes());
            let p = d.join(name);
            std::fs::write(&p, &b).unwrap();
            p
        };
        // A file with the game's name but a different title ID must be dropped.
        let wrong = write_3ds("SkyRacer 3D (USA).3ds", 0x0004_0000_000D_EF00);
        let right = write_3ds("baserom.3ds", 0x0004_0000_000A_BC00);
        let found = roms::scan(&[d.clone()]);
        let launcher = json!({
            "format": 1,
            "inputs": [{
                "id": "game",
                "role": "game",
                "label": "Your 3DS ROM (.3ds, .cci, .cxi or .cia)",
                "formats": [{ "type": "file", "extensions": ["3ds", "cci", "cxi", "cia"] }],
                "check": { "ids": ["00040000000ABC00"] }
            }],
            "start": { "program": ["skyracer3d.exe"], "args": ["{input:game}"] }
        });
        let cat = json!({ "apps": [{ "id": "skyracer3d", "name": "SkyRacer 3D", "game": "SkyRacer 3D", "origin": "3ds", "repo": "a/sr3d", "tag": "v1", "launcher": launcher, "launcher_from": "release" }] });
        let dirs = HashMap::new();
        let only_wrong: Vec<_> = found.iter().filter(|r| r.path == wrong).cloned().collect();
        assert!(copies_for(&cat, &only_wrong, &dirs, false).is_empty());
        assert_eq!(copies_for(&cat, &found, &dirs, false).get("skyracer3d").map(|r| r.path.clone()), Some(right));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A game in `<d>/game` whose logs folder holds `game.log` with `log` in it, and that printed
    /// `printed` while it ran. The app's own folder is `d`.
    fn game_with_logs(d: &Path, log: &str, printed: &str) -> App {
        let _ = std::fs::remove_dir_all(d);
        std::fs::create_dir_all(d.join("game/logs")).unwrap();
        std::fs::write(d.join("game/logs/game.log"), log).unwrap();
        let output = game_output_path(d, "g");
        std::fs::create_dir_all(output.parent().unwrap()).unwrap();
        std::fs::write(&output, printed).unwrap();
        let mut lib = Library::default();
        lib.installed.insert("g".into(), Installed { id: "g".into(), path: d.join("game"), local: true, ..Default::default() });
        app_in(d, lib)
    }

    fn a_minute_ago() -> u64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() - 60
    }

    #[test]
    fn a_game_log_of_blank_lines_doesnt_hide_what_the_game_printed() {
        let d = std::env::temp_dir().join(format!("rl-blank-log-{}", std::process::id()));
        let st = game_with_logs(&d, "\r\n\r\n", "fatal: missing rom\n");
        let got = recent_log_path(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(game_output_path(&d, "g")));
    }

    #[test]
    fn a_game_log_of_a_byte_order_mark_alone_doesnt_hide_what_the_game_printed() {
        let d = std::env::temp_dir().join(format!("rl-bom-log-{}", std::process::id()));
        let st = game_with_logs(&d, "\u{feff}", "fatal: missing rom\n");
        let got = recent_log_path(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(game_output_path(&d, "g")));
    }

    #[test]
    fn a_log_that_ends_in_blank_lines_still_shows_its_text() {
        let d = std::env::temp_dir().join(format!("rl-trailing-blank-log-{}", std::process::id()));
        let st = game_with_logs(&d, &format!("loading level 3\nerror: out of memory\n{}", "\r\n".repeat(100)), "fatal: missing rom\n");
        let got = recent_log_of(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        let (path, tail) = got.unwrap();
        assert_eq!(PathBuf::from(path), d.join("game/logs/game.log"));
        assert_eq!(tail, "loading level 3\nerror: out of memory");
    }

    #[test]
    fn a_log_padded_with_nuls_past_64_kb_still_shows_its_text() {
        let d = std::env::temp_dir().join(format!("rl-padded-log-{}", std::process::id()));
        let st = game_with_logs(&d, &format!("loading level 3\nerror: out of memory\n{}", "\0".repeat(200 * 1024)), "fatal: missing rom\n");
        let got = recent_log_of(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        let (path, tail) = got.unwrap();
        assert_eq!(PathBuf::from(path), d.join("game/logs/game.log"));
        assert_eq!(tail, "loading level 3\nerror: out of memory");
    }

    #[test]
    fn a_big_log_of_nuls_alone_doesnt_hide_what_the_game_printed() {
        let d = std::env::temp_dir().join(format!("rl-nul-log-{}", std::process::id()));
        let st = game_with_logs(&d, &"\0".repeat(200 * 1024), "fatal: missing rom\n");
        let got = recent_log_path(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(game_output_path(&d, "g")));
    }

    #[test]
    fn a_big_log_shows_whole_lines_from_its_end() {
        let d = std::env::temp_dir().join(format!("rl-big-log-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("big.log");
        std::fs::write(&p, (0..20_000).map(|i| format!("line {i}\n")).collect::<String>()).unwrap();
        let end = String::from_utf8(log_end(&p)).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert!(end.len() <= 64 * 1024);
        assert!(end.starts_with("line "), "{:?}", &end[..20]);
        assert!(end.ends_with("line 19999"));
    }

    #[test]
    fn an_empty_game_log_doesnt_hide_what_the_game_printed() {
        let d = std::env::temp_dir().join(format!("rl-empty-log-{}", std::process::id()));
        let st = game_with_logs(&d, "", "fatal: missing rom\n");
        let got = recent_log_path(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(game_output_path(&d, "g")));
    }

    #[test]
    fn a_game_log_with_lines_in_it_is_still_the_crash_log() {
        let d = std::env::temp_dir().join(format!("rl-full-log-{}", std::process::id()));
        let st = game_with_logs(&d, "loading level 3\nerror: out of memory\n", "fatal: missing rom\n");
        let got = recent_log_path(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(d.join("game/logs/game.log")));
    }

    /// Dates a file back, as a log the game stopped writing a while ago.
    pub(crate) fn written_ago(p: &Path, secs: u64) {
        let t = std::time::SystemTime::now() - std::time::Duration::from_secs(secs);
        std::fs::File::options().write(true).open(p).unwrap().set_modified(t).unwrap();
    }

    #[test]
    fn what_the_game_printed_long_after_its_own_log_stopped_is_the_crash_log() {
        let d = std::env::temp_dir().join(format!("rl-stale-log-{}", std::process::id()));
        let st = game_with_logs(&d, "preparing shaders\ndone\n", "fatal: no function at guest pc\n");
        written_ago(&d.join("game/logs/game.log"), 50);
        let got = recent_log_path(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(game_output_path(&d, "g")));
    }

    #[test]
    fn a_game_log_a_little_older_than_what_it_printed_is_still_the_crash_log() {
        let d = std::env::temp_dir().join(format!("rl-recent-log-{}", std::process::id()));
        let st = game_with_logs(&d, "loading level 3\nerror: out of memory\n", "fatal: missing rom\n");
        written_ago(&d.join("game/logs/game.log"), 10);
        let got = recent_log_path(&st, "g", a_minute_ago());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(d.join("game/logs/game.log")));
    }

    /// A game whose own log was last written `gap` seconds before what it printed was.
    fn game_with_logs_apart(d: &Path, gap: u64) -> App {
        let st = game_with_logs(d, "preparing shaders\ndone\n", "fatal: no function at guest pc\n");
        let printed_at = std::time::SystemTime::now() - std::time::Duration::from_secs(5);
        let set = |p: &Path, t| std::fs::File::options().write(true).open(p).unwrap().set_modified(t).unwrap();
        set(&game_output_path(d, "g"), printed_at);
        set(&d.join("game/logs/game.log"), printed_at - std::time::Duration::from_secs(gap));
        st
    }

    #[test]
    fn a_game_log_29_seconds_older_than_what_it_printed_is_still_the_crash_log() {
        let d = std::env::temp_dir().join(format!("rl-log-29-{}", std::process::id()));
        let st = game_with_logs_apart(&d, OWN_LOG_STOPPED_SECS - 1);
        let got = recent_log_path(&st, "g", a_minute_ago() - 60);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(d.join("game/logs/game.log")));
    }

    #[test]
    fn what_the_game_printed_31_seconds_after_its_own_log_is_the_crash_log() {
        let d = std::env::temp_dir().join(format!("rl-log-31-{}", std::process::id()));
        let st = game_with_logs_apart(&d, OWN_LOG_STOPPED_SECS + 1);
        let got = recent_log_path(&st, "g", a_minute_ago() - 60);
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(got, Some(game_output_path(&d, "g")));
    }

    #[test]
    fn a_report_sends_the_log_the_crash_screen_didnt_show_too() {
        let d = std::env::temp_dir().join(format!("rl-other-log-{}", std::process::id()));
        let st = game_with_logs_apart(&d, 50);
        let mut g = st.lib.lock().unwrap().installed.get("g").cloned().unwrap();
        g.sessions.push([a_minute_ago() - 60, 100]);
        st.lib.lock().unwrap().installed.insert("g".into(), g);
        let own = d.join("game/logs/game.log");
        let printed = game_output_path(&d, "g");
        let for_printed = other_log(&st, "g", &printed);
        let for_own = other_log(&st, "g", &own);
        let for_reshade = other_log(&st, "g", &d.join("looks/g/ReShade.log"));
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(for_printed, Some(own));
        assert_eq!(for_own, Some(printed));
        assert_eq!(for_reshade, None);
    }

    /// Re[in]comp 1.7.0 and 1.6.0 as GitHub lists them, less what the label doesn't read. Its list
    /// pattern names the game's file here, and the store scanned the toolchain.
    fn reincomp() -> (Value, Vec<Release>) {
        let a = |n: &str, sha: &str| json!({ "name": n, "size": 1, "digest": format!("sha256:{}", sha.repeat(64)), "browser_download_url": format!("https://example.com/{n}") });
        let rel = |v: &str, game: &str, tools: &str| json!({ "tag_name": format!("v{v}"), "assets": [a(&format!("reincomp-{v}-windows-x86_64.zip"), game), a(&format!("reincomp-toolchain-{v}-windows-x86_64.zip"), tools), a(&format!("reincomp-linux-x86_64-{v}.tar.gz"), "c")] });
        let entry = json!({ "id": "reincomp", "systems": ["windows", "linux"], "assets": { "windows": "reincomp-?.?.?-windows-x86_64.zip", "linux": "reincomp-linux-x86_64-*.tar.gz" } });
        (entry, serde_json::from_value(json!([rel("1.7.0", "a", "b"), rel("1.6.0", "d", "e")])).unwrap())
    }

    /// What the store's check says about the file `file_of_release` finds.
    fn label_of(got: &assets::Asset, scanned: &str, sha: &str) -> scans::Verdict {
        let link = format!("https://www.virustotal.com/gui/file/{}", sha.repeat(64));
        let scan = json!({ "files": [{ "name": scanned, "verdict": "green", "link": link }] });
        let digest = got.digest.as_deref().unwrap().trim_start_matches("sha256:");
        scans::check(&scan, None, &got.name, digest).0
    }

    #[cfg(windows)]
    #[test]
    fn the_file_an_install_gets_is_the_one_its_label_is_about() {
        let st = app_in(&std::env::temp_dir(), Library::default());
        let (entry, rels) = reincomp();
        let got = file_of_release(&st, &entry, &rels, "reincomp", "1.7.0", None).unwrap();
        assert_eq!(got.name, "reincomp-1.7.0-windows-x86_64.zip");
        assert_eq!(label_of(&got, "reincomp-toolchain-1.7.0-windows-x86_64.zip", "b"), scans::Verdict::None);
        assert_eq!(label_of(&got, "reincomp-1.7.0-windows-x86_64.zip", "a"), scans::Verdict::Ok);
    }

    #[test]
    fn a_build_to_choose_from_is_looked_up_in_its_own_release() {
        let st = app_in(&std::env::temp_dir(), Library::default());
        let (entry, rels) = reincomp();
        let got = file_of_release(&st, &entry, &rels, "reincomp", "v1.6.0", Some("reincomp-toolchain-1.6.0-windows-x86_64.zip")).unwrap();
        assert_eq!(got.digest, Some(format!("sha256:{}", "e".repeat(64))));
        assert!(file_of_release(&st, &entry, &rels, "reincomp", "v1.7.0", Some("reincomp-toolchain-1.6.0-windows-x86_64.zip")).is_none());
    }

    #[test]
    fn the_same_name_in_another_release_is_not_the_scanned_file() {
        let st = app_in(&std::env::temp_dir(), Library::default());
        let (entry, mut rels) = reincomp();
        rels.iter_mut().for_each(|r| r.assets[0].name = "Game-windows.zip".into());
        let of = |tag: &str| file_of_release(&st, &entry, &rels, "reincomp", tag, Some("Game-windows.zip")).unwrap();
        assert_eq!(label_of(&of("v1.7.0"), "Game-windows.zip", "a"), scans::Verdict::Ok);
        assert_eq!(label_of(&of("v1.6.0"), "Game-windows.zip", "a"), scans::Verdict::None);
    }

    #[test]
    fn one_entry_reads_as_the_whole_list_has_it() {
        let d = std::env::temp_dir().join(format!("rl-one-entry-{}", std::process::id()));
        std::fs::create_dir_all(d.join("cache")).unwrap();
        std::fs::write(d.join("cache/pc-catalog.json"), json!({ "apps": [{ "id": "a", "repo": "me/a" }, { "id": "lab", "repo": "g/p", "host": "gitlab" }] }).to_string()).unwrap();
        catalog::save_mine(&d, json!([{ "id": "gh-me-game", "repo": "me/game", "custom": true }]).as_array().unwrap()).unwrap();
        let st = app_in(&d, Library::default());
        let all = cached_catalog(&st);
        for id in ["a", "lab", "gh-me-game"] {
            assert_eq!(Some(&cached_entry(&d, id)), catalog::app(&all, id), "{id}");
        }
        assert!(cached_entry(&d, "nope").is_null());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A data folder whose games list on disk has one game in `apps` and two in `apps_min`: one in
    /// a group for this launcher's version, one in a group for a later launcher.
    fn grouped_list(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-grouped-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("cache")).unwrap();
        let ours = json!({ "min": env!("CARGO_PKG_VERSION"), "apps": [{ "id": "grouped", "repo": "g/p", "host": "gitlab" }] });
        let later = json!({ "min": "99.0.0", "apps": [{ "id": "later", "repo": "me/later" }] });
        let list = json!({ "apps": [{ "id": "plain", "repo": "me/plain" }], "apps_min": [later, ours] });
        std::fs::write(d.join("cache/pc-catalog.json"), list.to_string()).unwrap();
        d
    }

    #[test]
    fn one_entry_is_found_among_the_games_every_launcher_reads() {
        let d = grouped_list("plain");
        assert_eq!(cached_entry(&d, "plain")["repo"], "me/plain");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn one_entry_is_found_in_a_group_this_launcher_is_new_enough_for() {
        let d = grouped_list("ours");
        let all = cached_catalog(&app_in(&d, Library::default()));
        let entry = cached_entry(&d, "grouped");
        assert_eq!(entry["repo"], "gitlab:g/p");
        assert_eq!(Some(&entry), catalog::app(&all, "grouped"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn one_entry_in_a_group_for_a_later_launcher_is_not_listed() {
        let d = grouped_list("later");
        assert!(cached_entry(&d, "later").is_null());
        let _ = std::fs::remove_dir_all(&d);
    }

    pub(crate) fn app_in(dir: &Path, lib: Library) -> App {
        App {
            dir: dir.to_path_buf(),
            http: reqwest::Client::new(),
            lib: Mutex::new(lib),
            jobs: Mutex::default(),
            running: Mutex::default(),
            pids: Mutex::default(),
            started: Mutex::default(),
            download_slot: Arc::new(tokio::sync::Semaphore::new(1)),
            moving: Mutex::default(),
            uninstalling: Mutex::default(),
            overlay_open: AtomicBool::new(false),
            looked: Mutex::new(HashSet::new()),
            headless: AtomicBool::new(false),
            saving: SaveState::default(),
        }
    }

    // A library with one game, `g`, kept in its own folder (a local build: uninstalling it only
    // takes it out of the Library, so these tests delete nothing of the player's).
    fn one_game(name: &str) -> (PathBuf, App) {
        let d = std::env::temp_dir().join(format!("rl-uninstalling-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("g")).unwrap();
        let mut lib = Library::default();
        lib.installed.insert("g".into(), Installed { id: "g".into(), name: "G".into(), path: d.join("g"), local: true, ..Default::default() });
        let st = app_in(&d, lib);
        (d, st)
    }

    // Show Game Names: Steam pictures and shortcut icons use a pack's own art, and the game's for one
    // game's recomp and for a pack's games.
    #[test]
    fn a_pack_keeps_its_project_art_with_show_game_names_on() {
        let (d, st) = one_game("pack-art");
        let g = st.lib.lock().unwrap().installed["g"].clone();
        assert!(!game_art_only(&st, "g", &g, None), "the setting is off");
        st.lib.lock().unwrap().settings.ui = serde_json::json!({ "game_names": true });
        assert!(game_art_only(&st, "g", &g, None), "one game");
        let file = r#"{ "format": 1, "games": [{ "id": "one", "name": "One" }, { "id": "two", "name": "Two" }] }"#;
        std::fs::write(d.join("g").join("recomplauncher.json"), file).unwrap();
        assert!(!game_art_only(&st, "g", &g, None), "a pack");
        let pick = game_of(&st, "g--one").unwrap();
        assert!(game_art_only(&st, "g--one", &g, Some(&pick)), "a pack's game");
        let _ = std::fs::remove_dir_all(&d);
    }

    // A shortcut straight to the game starts it the way Play does: the project's command while
    // Easy Setup sets it up, the game's own program once the player sets it up themselves.
    #[test]
    fn a_shortcut_starts_a_game_set_up_by_you_like_play() {
        let d = std::env::temp_dir().join(format!("rl-direct-start-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let game = d.join("g");
        std::fs::create_dir_all(&game).unwrap();
        let (theirs, mine) = if cfg!(windows) { ("theirs.exe", "mine.exe") } else { ("theirs", "mine") };
        for p in [theirs, mine] {
            std::fs::write(game.join(p), b"MZ").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(game.join(p), std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
        std::fs::write(game.join("recomplauncher.json"), serde_json::json!({ "format": 1, "start": { "program": [theirs], "args": ["--fast"] } }).to_string()).unwrap();
        // Its program already settled by this version's rules, like any game the player set up.
        let g = Installed { id: "g".into(), name: "G".into(), path: game.clone(), exe: Some(PathBuf::from(mine)), args: "--windowed".into(), setup_checked: true, exe_rules: install::EXE_RULES, ..Default::default() };
        let mut lib = Library::default();
        lib.installed.insert("g".into(), g.clone());
        let st = app_in(&d, lib);
        let (exe, args) = direct_start(&st, "g", &g).unwrap();
        assert_eq!((exe.file_name().unwrap().to_string_lossy().into_owned(), args), (theirs.to_string(), vec!["--fast".to_string(), "--windowed".to_string()]));
        // Skip Easy Setup: the game's own program and the player's launch options, nothing of the profile.
        st.lib.lock().unwrap().installed.get_mut("g").unwrap().mode = library::SetupMode::Own;
        let own = st.lib.lock().unwrap().installed["g"].clone();
        let (exe, args) = direct_start(&st, "g", &own).unwrap();
        assert_eq!((exe.file_name().unwrap().to_string_lossy().into_owned(), args), (mine.to_string(), vec!["--windowed".to_string()]));
        let _ = std::fs::remove_dir_all(&d);
    }

    fn refusal(r: Res<Value>) -> String {
        match r {
            Err(Error::Msg(m)) => m,
            other => panic!("expected a refusal, got {other:?}"),
        }
    }

    #[test]
    fn a_second_uninstall_is_refused_while_the_first_one_runs() {
        let (d, st) = one_game("second");
        let _first = start_uninstalling(&st, "g").unwrap();
        assert_eq!(refusal(uninstall_game(&st, "g".into(), true, None)), UNINSTALLING);
        assert!(st.lib.lock().unwrap().installed.contains_key("g"), "the refused one left it alone");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_game_is_free_again_after_an_uninstall() {
        let (d, st) = one_game("done");
        uninstall_game(&st, "g".into(), true, None).unwrap();
        assert!(!st.lib.lock().unwrap().installed.contains_key("g"));
        assert!(st.uninstalling.lock().unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn uninstalling_takes_away_the_launchers_shortcuts_and_no_others() {
        let (d, st) = one_game("shortcuts");
        let ours = shortcuts::write_for_test(&d.join("G"), &d.join("recomplauncher"), false);
        let installers = shortcuts::write_for_test(&d.join("G (its installer)"), &d.join("g/g"), false);
        st.lib.lock().unwrap().note_shortcuts("g", std::slice::from_ref(&ours));
        uninstall_game(&st, "g".into(), false, None).unwrap();
        assert!(!ours.file.exists());
        assert!(installers.file.is_file());
        assert!(st.lib.lock().unwrap().shortcuts.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn uninstalling_with_the_files_kept_keeps_a_shortcut_straight_to_the_game() {
        let (d, st) = one_game("files-kept");
        let direct = shortcuts::write_for_test(&d.join("G"), &d.join("g/g"), true);
        st.lib.lock().unwrap().note_shortcuts("g", std::slice::from_ref(&direct));
        uninstall_game(&st, "g".into(), false, None).unwrap();
        assert!(direct.file.is_file());
        assert!(st.lib.lock().unwrap().shortcuts.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn removing_a_game_from_the_library_keeps_a_direct_shortcut() {
        // The Library's "Can't Find" window: the drive may only be unplugged, and the files back
        // once it's in again.
        let (d, st) = one_game("forget-direct");
        std::fs::remove_dir_all(d.join("g")).unwrap();
        let direct = shortcuts::write_for_test(&d.join("G"), &d.join("g/g"), true);
        st.lib.lock().unwrap().note_shortcuts("g", std::slice::from_ref(&direct));
        remove_from_library(&st, "g");
        assert!(direct.file.is_file());
        assert!(!st.lib.lock().unwrap().installed.contains_key("g"));
        assert!(st.lib.lock().unwrap().shortcuts.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn removing_a_game_from_the_library_takes_away_a_shortcut_through_the_launcher() {
        let (d, st) = one_game("forget-launcher");
        std::fs::remove_dir_all(d.join("g")).unwrap();
        let ours = shortcuts::write_for_test(&d.join("G"), &d.join("recomplauncher"), false);
        st.lib.lock().unwrap().note_shortcuts("g", std::slice::from_ref(&ours));
        remove_from_library(&st, "g");
        assert!(!ours.file.exists());
        assert!(st.lib.lock().unwrap().shortcuts.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn uninstalling_a_game_whose_folder_isnt_there_keeps_a_direct_shortcut() {
        // An unplugged drive: the launcher deleted nothing, so the files may come back.
        let (d, st) = one_game("unplugged-direct");
        std::fs::remove_dir_all(d.join("g")).unwrap();
        st.lib.lock().unwrap().installed.get_mut("g").unwrap().local = false;
        let direct = shortcuts::write_for_test(&d.join("G"), &d.join("g/g"), true);
        st.lib.lock().unwrap().note_shortcuts("g", std::slice::from_ref(&direct));
        uninstall_game(&st, "g".into(), true, None).unwrap();
        assert!(direct.file.is_file());
        assert!(st.lib.lock().unwrap().shortcuts.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn uninstalling_that_deletes_the_games_folder_takes_away_a_direct_shortcut() {
        let (d, st) = one_game("deleted-direct");
        let folder = d.join(library::folder_name("g"));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("g"), b"game").unwrap();
        {
            let mut l = st.lib.lock().unwrap();
            let g = l.installed.get_mut("g").unwrap();
            g.local = false;
            g.asset = "g.zip".into();
            g.path = folder.clone();
        }
        let direct = shortcuts::write_for_test(&d.join("G"), &folder.join("g"), true);
        st.lib.lock().unwrap().note_shortcuts("g", std::slice::from_ref(&direct));
        uninstall_game(&st, "g".into(), true, None).unwrap();
        assert!(!folder.exists());
        assert!(!direct.file.exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_whose_folder_cant_be_reached_keeps_shortcuts_the_launcher_didnt_make() {
        // An unplugged drive: the game's folder isn't there, but its own shortcuts into it are fine.
        let (d, st) = one_game("unplugged");
        std::fs::remove_dir_all(d.join("g")).unwrap();
        let installers = shortcuts::write_for_test(&d.join("G"), &d.join("g/g"), false);
        uninstall_game(&st, "g".into(), true, None).unwrap();
        assert!(installers.file.is_file());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_game_is_free_again_after_an_uninstall_that_failed() {
        let (d, st) = one_game("failed");
        st.moving.lock().unwrap().insert("g".into());
        assert_eq!(refusal(uninstall_game(&st, "g".into(), true, None)), MOVING);
        assert!(st.uninstalling.lock().unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_marked_as_moving_keeps_its_mods_still_until_the_move_lets_go() {
        let (d, st) = one_game("moving-mods");
        let moving = start_moving(&st, "g").unwrap();
        assert_eq!(mods_blocked(&st, "g"), Some(MOVING));
        drop(moving);
        assert_eq!(mods_blocked(&st, "g"), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A library with one game, `id`, for the tests that mark it as starting: STARTING is shared by
    /// every test, so each of those has a game of its own.
    fn one_game_named(id: &str) -> (PathBuf, App) {
        let d = std::env::temp_dir().join(format!("rl-starting-{id}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut lib = Library::default();
        lib.installed.insert(id.into(), Installed { id: id.into(), name: "G".into(), path: d.join(id), local: true, ..Default::default() });
        (d.clone(), app_in(&d, lib))
    }

    #[tokio::test]
    async fn play_waits_while_a_mod_of_the_game_goes_in() {
        let (d, st) = one_game_named("play-mod-busy");
        let turn = mod_turn("play-mod-busy").await;
        let Err(Error::Msg(why)) = mark_starting(&st, "play-mod-busy") else { panic!("Play wasn't refused") };
        assert_eq!(why, MODS_BUSY);
        assert!(!STARTING.lock().unwrap().iter().any(|x| x == "play-mod-busy"));
        drop(turn);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_games_mods_wait_while_it_starts() {
        let (d, st) = one_game_named("mods-wait-start");
        let starting = mark_starting(&st, "mods-wait-start").unwrap().unwrap();
        assert_eq!(mods_blocked(&st, "mods-wait-start"), Some("Close the game first."));
        drop(starting);
        assert_eq!(mods_blocked(&st, "mods-wait-start"), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_second_move_of_the_same_game_is_refused_and_leaves_the_first_ones_mark() {
        let (d, st) = one_game("moving-twice");
        let first = start_moving(&st, "g").unwrap();
        assert!(start_moving(&st, "g").is_none());
        assert!(st.moving.lock().unwrap().contains("g"));
        drop(first);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_being_uninstalled_cant_be_started_installed_or_moved() {
        let (d, st) = one_game("busy");
        assert_eq!(files_busy(&st, "g"), None);
        let going = start_uninstalling(&st, "g").unwrap();
        assert_eq!(files_busy(&st, "g"), Some(UNINSTALLING));
        // One game of several shares the recomp's folder.
        assert_eq!(files_busy(&st, "g--first"), Some(UNINSTALLING));
        assert_eq!(files_busy(&st, "other"), None);
        drop(going);
        assert_eq!(files_busy(&st, "g"), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    // A player who deleted their copy after the build is still set up when the step kept what it
    // needs (prepare.keeps_copy): an option an update added is asked about, as with the copy there.
    #[test]
    fn an_option_an_update_added_is_new_with_the_copy_gone_when_the_step_kept_it() {
        let d = std::env::temp_dir().join(format!("rl-newopt-kept-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let game = d.join("game");
        std::fs::create_dir_all(game.join("Hookshot")).unwrap();
        std::fs::write(game.join("Hookshot").join(".hookshot_exefs"), b"kept").unwrap();
        let manifest = json!({
            "format": 1,
            "game": { "kind": "iso_or_folder", "label": "Your copy" },
            "prepare": { "program": ["Hookshot.AppImage"], "args": ["--game={game}", "--out", "{install}/Hookshot"],
                         "done": ["{install}/Hookshot/hookshot"], "keeps_copy": true,
                         "options": [{ "id": "fsr", "label": "AMD FSR 4" }] },
            "start": { "program": ["Hookshot.AppImage"], "args": ["--play", "{install}/Hookshot"] },
            "folders": { "game": [{ "path": "{install}/Hookshot" }] }
        });
        std::fs::write(game.join("recomplauncher.json"), manifest.to_string()).unwrap();
        let mut lib = Library::default();
        lib.installed.insert("hookshot".into(), Installed { id: "hookshot".into(), path: game.clone(), tag: "v1".into(), set_up: "v1".into(), ..Default::default() });
        let app = app_in(&d, lib);
        assert_eq!(new_prepare_options(&app, "hookshot"), vec!["fsr".to_string()]);
        // Never set up, and no copy: there's nothing new to ask yet.
        app.lib.lock().unwrap().installed.get_mut("hookshot").unwrap().set_up.clear();
        assert!(new_prepare_options(&app, "hookshot").is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    // A Windows build played through Proton gets its Windows setup options, whatever the PC runs.
    fn windows_only_required_option() -> profile::Prepare {
        let option = json!({ "id": "dx", "label": "DirectX shaders", "os": ["windows"], "required": true, "args": ["--dx"] });
        serde_json::from_value(json!({ "program": ["prepare.exe"], "options": [option] })).unwrap()
    }

    #[test]
    fn a_proton_game_gets_its_windows_only_required_option() {
        let d = std::env::temp_dir().join(format!("rl-proton-opts-{}", std::process::id()));
        let pr = windows_only_required_option();
        let g = Installed { id: "g".into(), proton: true, ..Default::default() };
        let shown = prepare_options_here(&d, &pr, &g);
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0]["id"], "dx");
        assert_eq!(shown[0]["required"], true);
        assert_eq!(prepare_extra(&d, &pr, &g), vec!["--dx".to_string()]);
        let unticked = Installed { prepare_opts: BTreeMap::from([("dx".to_string(), false)]), ..g.clone() };
        assert!(required_ticked(&d, &pr, &unticked).is_err());
    }

    #[test]
    fn a_native_game_gets_a_windows_only_option_only_on_windows() {
        let d = std::env::temp_dir().join(format!("rl-native-opts-{}", std::process::id()));
        let pr = windows_only_required_option();
        let g = Installed { id: "g".into(), prepare_opts: BTreeMap::from([("dx".to_string(), false)]), ..Default::default() };
        // A native build plays on the PC's own system: on Linux or a Mac there's no Windows option.
        let on_windows = assets::os_now() == "windows";
        assert_eq!(prepare_options_here(&d, &pr, &g).len(), usize::from(on_windows));
        assert_eq!(prepare_extra(&d, &pr, &Installed { prepare_opts: BTreeMap::new(), ..g.clone() }).is_empty(), !on_windows);
        assert_eq!(required_ticked(&d, &pr, &g).is_err(), on_windows);
    }

    // With one worker, the other task can only run while `block_here` waits if the worker is handed
    // over: without block_in_place it would wait for the whole timeout and get nothing.
    #[cfg(target_os = "linux")]
    #[tokio::test(flavor = "multi_thread", worker_threads = 1)]
    async fn long_work_on_the_only_worker_lets_the_other_tasks_run() {
        let ran = tokio::spawn(async {
            let (tx, rx) = std::sync::mpsc::channel();
            let other = tokio::spawn(async move { tx.send(()).unwrap() });
            let got = block_here(|| rx.recv_timeout(std::time::Duration::from_secs(5)).is_ok());
            other.await.unwrap();
            got
        });
        assert!(ran.await.unwrap());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn long_work_off_the_runtime_just_runs() {
        assert_eq!(block_here(|| 7), 7);
    }

    /// A game whose setup file starts theirs.exe, with mine.exe beside it as its recorded program
    /// (`picked`: the player chose it with Set Game Executable). `easy`: the setup file takes the
    /// player's copy, so Easy Setup can do it.
    fn started_exe_case(tag: &str, easy: bool, picked: bool, mode: library::SetupMode) -> (PathBuf, App, Installed) {
        let d = std::env::temp_dir().join(format!("rl-started-exe-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("game")).unwrap();
        let inputs = if easy { r#","inputs":[{"id":"rom","label":"Your copy","role":"game"}]"# } else { "" };
        std::fs::write(d.join("game/recomplauncher.json"), format!(r#"{{"format":1,"start":{{"program":["theirs.exe"]}}{inputs}}}"#)).unwrap();
        std::fs::write(d.join("game/theirs.exe"), b"the setup file's program").unwrap();
        std::fs::write(d.join("game/mine.exe"), b"the player's program").unwrap();
        let mut lib = Library::default();
        lib.installed.insert("g".into(), Installed {
            id: "g".into(), path: d.join("game"), exe: Some(PathBuf::from("mine.exe")), exe_rules: if picked { u8::MAX } else { 0 }, mode,
            ..Default::default()
        });
        let app = app_in(&d, lib);
        let g = app.lib.lock().unwrap().installed["g"].clone();
        (d, app, g)
    }

    #[test]
    fn with_easy_setup_on_the_crash_checks_look_at_the_setup_files_program() {
        // An older pick stays recorded, but Easy Setup is on: Play starts the setup file's program.
        let (d, app, g) = started_exe_case("easy", true, true, library::SetupMode::Easy);
        assert!(own_road(&app, "g", &g).is_none());
        assert_eq!(started_exe(&app, "g", &g), Some(d.join("game/theirs.exe")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn with_easy_setup_skipped_the_crash_checks_look_at_the_releases_own_program() {
        // Nothing picked by the player: Play starts the release's own program, not the setup file's.
        let (d, app, g) = started_exe_case("skipped", true, false, library::SetupMode::Own);
        assert_eq!(own_road(&app, "g", &g), Some(None));
        assert_eq!(started_exe(&app, "g", &g), Some(d.join("game/mine.exe")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_crash_checks_look_at_the_program_the_player_picked() {
        let (d, app, g) = started_exe_case("picked", false, true, library::SetupMode::Own);
        assert_eq!(own_road(&app, "g", &g), Some(Some(d.join("game/mine.exe"))));
        assert_eq!(started_exe(&app, "g", &g), Some(d.join("game/mine.exe")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn check_whats_wrong_names_the_program_the_player_picked() {
        let (d, app, _) = started_exe_case("troubleshoot", false, true, library::SetupMode::Own);
        let checks = troubleshoot_game(&app, "g".into(), None).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        assert!(checks.iter().any(|c| c.title == "It starts {name}" && c.v.get("name").map(String::as_str) == Some("mine.exe")), "{:?}", checks.iter().map(|c| c.title).collect::<Vec<_>>());
    }

    #[test]
    fn correcting_a_project_keeps_the_installation_and_history() {
        let d = std::env::temp_dir().join(format!("rl-project-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("game")).unwrap();
        std::fs::write(d.join("game/game.exe"), b"player's executable").unwrap();
        let mut lib = Library::default();
        lib.installed.insert("wrong".into(), Installed {
            id: "wrong".into(), name: "My game".into(), repo: "Wrong/Project".into(), tag: "v9".into(),
            path: d.join("game"), exe: Some(PathBuf::from("game.exe")), exe_rules: u8::MAX, mode: library::SetupMode::Own,
            played_secs: 120, sessions: vec![[1, 120]], auto_update: true, sha256: "old checksum".into(),
            asset: "old.zip".into(), verified: true, cloud: Some(true), ..Default::default()
        });
        lib.settings.ui = json!({ "pins": ["wrong"], "names": { "wrong": "My name" } });
        let backup = d.join("saves").join("wrong");
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::write(backup.join("backup.zip"), b"backup").unwrap();
        let app = app_in(&d, lib);
        let cat = json!({ "apps": [{ "id": "right", "name": "Right", "repo": "Right/Project" }] });
        let tracked = adopt::change_project(&app, "wrong", "right", &cat).unwrap();
        assert_eq!((tracked.repo.as_str(), tracked.tag.as_str()), ("Right/Project", ""));
        assert!(!tracked.local && !tracked.auto_update && !tracked.verified);
        assert!(tracked.sha256.is_empty() && tracked.asset.is_empty() && tracked.cloud.is_none());
        assert_eq!((tracked.mode, tracked.exe_rules), (library::SetupMode::Own, u8::MAX));
        assert_eq!(tracked.exe, Some(PathBuf::from("game.exe")));
        assert_eq!((tracked.played_secs, tracked.sessions.clone()), (120, vec![[1, 120]]));
        assert_eq!(std::fs::read(d.join("saves").join("right").join("backup.zip")).unwrap(), b"backup");
        let own = adopt::change_project(&app, "right", "", &cat).unwrap();
        assert!(own.local && own.repo.is_empty() && own.tag == "own");
        assert_eq!(own.mode, library::SetupMode::Own);
        let saved = Library::load(&d);
        assert_eq!(saved.installed.len(), 1);
        assert_eq!(saved.resolve_project_id("wrong"), own.id);
        assert_eq!(saved.resolve_project_id("right"), own.id);
        assert_eq!(saved.settings.ui["pins"][0], own.id);
        assert_eq!(saved.settings.ui["names"][&own.id], "My name");
        assert!(d.join("saves").join(&own.id).join("backup.zip").is_file());
        assert_eq!(std::fs::read(d.join("game/game.exe")).unwrap(), b"player's executable");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn project_changes_reject_conflicts_busy_games_and_missing_projects() {
        let d = std::env::temp_dir().join(format!("rl-project-conflict-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let mut lib = Library::default();
        for id in ["first", "second"] {
            lib.installed.insert(id.into(), Installed { id: id.into(), repo: format!("Owner/{id}"), tag: "v1".into(), ..Default::default() });
        }
        let app = app_in(&d, lib);
        let cat = json!({ "apps": [{ "id": "second", "repo": "Owner/second" }, { "id": "third", "repo": "Owner/third" }] });
        assert!(adopt::change_project(&app, "first", "second", &cat).is_err());
        assert!(adopt::change_project(&app, "first", "missing", &cat).is_err());
        app.jobs.lock().unwrap().insert("first".into(), Arc::new(AtomicBool::new(false)));
        assert!(adopt::change_project(&app, "first", "third", &cat).is_err());
        app.jobs.lock().unwrap().clear();
        std::fs::create_dir_all(d.join("saves/first")).unwrap();
        std::fs::create_dir_all(d.join("saves/third")).unwrap();
        assert!(adopt::change_project(&app, "first", "third", &cat).is_err());
        let l = app.lib.lock().unwrap();
        assert_eq!(l.installed.len(), 2);
        assert_eq!(l.installed["first"].tag, "v1");
        assert!(l.project_aliases.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn logs_for_the_website_say_whether_a_game_or_the_launcher_sent_them() {
        let f = log_source(Some("some-game"));
        assert_eq!(f[0], ("source".to_string(), "game".to_string()));
        assert_eq!(f[1], ("game".to_string(), "some-game".to_string()));
        for none in [None, Some("")] {
            let f = log_source(none);
            assert_eq!(f[0].1, "launcher");
            assert_eq!(f[1], ("game".to_string(), String::new()));
        }
    }

    #[test]
    fn a_replaced_listing_moves_only_when_asked_and_keeps_everything() {
        let d = std::env::temp_dir().join(format!("rl-replaced-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut lib = Library::default();
        let copy = d.join("game.iso");
        let mut old = Installed { id: "old-recomp".into(), name: "Old Listing".into(), repo: "someone/old-recomp".into(), tag: "v0.1.1".into(), path: d.join("games/old"), played_secs: 7200, ..Default::default() };
        old.setup_inputs.insert("game".into(), copy.clone());
        lib.installed.insert("old-recomp".into(), old);
        std::fs::create_dir_all(d.join("saves").join("old-recomp")).unwrap();
        std::fs::write(d.join("saves").join("old-recomp").join("1.zip"), b"save").unwrap();
        let app = app_in(&d, lib);
        let cat = json!({ "replaced": { "old-recomp": "new-recomp" }, "apps": [{ "id": "new-recomp", "repo": "another/new-recomp", "name": "New Listing" }, { "id": "other", "repo": "x/y" }] });
        // Only to the listing the catalog says.
        assert!(adopt::move_listing_in(&app, &cat, "old-recomp", "other").is_err());
        let r = adopt::move_listing_in(&app, &cat, "old-recomp", "new-recomp").unwrap();
        // Another project's release: it installs next, into the same folder.
        assert_eq!(r["reinstall"], json!(true));
        let l = app.lib.lock().unwrap();
        let g = &l.installed["new-recomp"];
        assert!(!l.installed.contains_key("old-recomp"));
        assert_eq!(g.played_secs, 7200);
        assert_eq!(g.setup_inputs.get("game"), Some(&copy));
        assert_eq!(g.path, d.join("games/old"));
        assert_eq!(g.name, "New Listing");
        assert_eq!(l.project_aliases.get("old-recomp").map(String::as_str), Some("new-recomp"), "old links still open it");
        assert!(d.join("saves").join("new-recomp").join("1.zip").is_file());
        drop(l);
        // The same project under a new id keeps its version and files.
        let mut lib = Library::default();
        lib.installed.insert("old".into(), Installed { id: "old".into(), repo: "Me/Game".into(), tag: "v2".into(), asset: "game.zip".into(), ..Default::default() });
        let app = app_in(&d.join("same"), lib);
        let cat = json!({ "replaced": { "old": "new" }, "apps": [{ "id": "new", "repo": "me/game", "name": "Game" }] });
        let r = adopt::move_listing_in(&app, &cat, "old", "new").unwrap();
        assert_eq!(r["reinstall"], json!(false));
        assert_eq!(app.lib.lock().unwrap().installed["new"].tag, "v2");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn failed_project_save_rolls_back_the_library_and_backups() {
        let d = std::env::temp_dir().join(format!("rl-project-rollback-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let mut lib = Library::default();
        lib.installed.insert("old".into(), Installed { id: "old".into(), tag: "v1".into(), ..Default::default() });
        let backup = d.join("saves").join("old");
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::write(backup.join("save.zip"), b"save").unwrap();
        // A directory at the temporary-file path forces Library::save to fail.
        std::fs::create_dir_all(d.join("library.json.tmp")).unwrap();
        let app = app_in(&d, lib);
        let cat = json!({ "apps": [{ "id": "new", "repo": "Owner/New" }] });
        assert!(adopt::change_project(&app, "old", "new", &cat).is_err());
        let l = app.lib.lock().unwrap();
        assert_eq!(l.installed["old"].tag, "v1");
        assert!(!l.installed.contains_key("new") && l.project_aliases.is_empty());
        assert_eq!(std::fs::read(backup.join("save.zip")).unwrap(), b"save");
        assert!(!d.join("saves").join("new").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_added_by_link_moves_over_when_the_list_has_it() {
        let d = std::env::temp_dir().join(format!("rl-merge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mine = json!([{ "id": "gh-me-game", "repo": "Me/Game", "name": "My Game", "custom": true }, { "id": "gh-me-other", "repo": "me/other", "custom": true }]);
        catalog::save_mine(&d, mine.as_array().unwrap()).unwrap();
        let mut lib = Library::default();
        lib.installed.insert("gh-me-game".into(), Installed { id: "gh-me-game".into(), name: "My Game".into(), tag: "v1.2".into(), path: d.join("games/game"), played_secs: 3600, ..Default::default() });
        lib.settings.ui = json!({ "favs": ["gh-me-game", "x", "game"], "names": { "gh-me-game": "Mine" }, "lang": "en" });
        std::fs::create_dir_all(d.join("saves").join("gh-me-game")).unwrap();
        std::fs::write(d.join("saves").join("gh-me-game").join("1.zip"), b"save").unwrap();
        // Backups from the official one, installed once before.
        std::fs::create_dir_all(d.join("saves").join("game")).unwrap();
        std::fs::write(d.join("saves").join("game").join("2.zip"), b"save").unwrap();
        let st = app_in(&d, lib);
        let cat = catalog::with_mine(&d, json!({ "apps": [{ "id": "game", "repo": "me/game", "name": "Game" }] }));
        // Until it moves over, the player's own entry stays beside the list's.
        assert!(cat["apps"].as_array().unwrap().iter().any(|a| a["id"] == "gh-me-game"));
        // Busy downloading: next time.
        st.jobs.lock().unwrap().insert("gh-me-game".into(), Arc::new(AtomicBool::new(false)));
        assert!(merge_mine(&st, &cat).is_empty());
        st.jobs.lock().unwrap().clear();
        // The official one installing: next time too.
        st.jobs.lock().unwrap().insert("game".into(), Arc::new(AtomicBool::new(false)));
        assert!(merge_mine(&st, &cat).is_empty());
        st.jobs.lock().unwrap().clear();
        assert_eq!(merge_mine(&st, &cat), vec![("gh-me-game".to_string(), "game".to_string(), "Game".to_string())]);
        let l = st.lib.lock().unwrap().clone();
        let g = &l.installed["game"];
        assert!(!l.installed.contains_key("gh-me-game"));
        assert_eq!((g.id.as_str(), g.tag.as_str(), g.played_secs, g.path.clone()), ("game", "v1.2", 3600, d.join("games/game")));
        assert_eq!(l.settings.ui["favs"], json!(["game", "x"]));
        assert_eq!(l.settings.ui["names"]["game"], "Mine");
        assert_eq!(l.settings.ui["lang"], "en");
        assert!(d.join("saves").join("game").join("1.zip").is_file() && d.join("saves").join("game").join("2.zip").is_file());
        assert!(!d.join("saves").join("gh-me-game").exists());
        // The one the list doesn't have stays the player's.
        let left = catalog::mine(&d);
        assert_eq!(left.len(), 1);
        assert_eq!(left[0]["id"], "gh-me-other");
        // Nothing more to do the next time.
        assert!(merge_mine(&st, &catalog::with_mine(&d, json!({ "apps": [{ "id": "game", "repo": "me/game" }] }))).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn both_installed_both_stay() {
        let d = std::env::temp_dir().join(format!("rl-merge2-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        catalog::save_mine(&d, json!([{ "id": "gh-me-game", "repo": "me/game", "custom": true }]).as_array().unwrap()).unwrap();
        let mut lib = Library::default();
        for id in ["gh-me-game", "game"] {
            lib.installed.insert(id.into(), Installed { id: id.into(), path: d.join(id), ..Default::default() });
        }
        let st = app_in(&d, lib);
        let cat = catalog::with_mine(&d, json!({ "apps": [{ "id": "game", "repo": "me/game" }] }));
        assert!(merge_mine(&st, &cat).is_empty());
        assert_eq!(st.lib.lock().unwrap().installed.len(), 2);
        assert_eq!(catalog::mine(&d).len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn followed_developers_news_once_per_version() {
        let mut l = Library::default();
        l.settings.ui = json!({"follow": ["shagg88"]});
        let cat = |v: &str, extra: bool| {
            let mut apps = vec![json!({"id": "cogbox", "name": "COGBox", "dev": "shagg88", "version": v}), json!({"id": "other", "name": "Other", "dev": "someone", "version": "1"})];
            if extra {
                apps.push(json!({"id": "athelas", "name": "Athelas", "dev": "shagg88", "version": "0.1"}));
            }
            json!({"apps": apps, "developers": [{"slug": "shagg88", "name": "Shagg88", "verified": true}]})
        };
        assert!(followed_news(&cat("0.2.2", false), &mut l, &[], false).is_empty());
        assert!(followed_news(&cat("0.2.2", false), &mut l, &[], false).is_empty());
        let n = followed_news(&cat("0.2.3", false), &mut l, &[], false);
        assert_eq!(n.len(), 1);
        assert_eq!(n[0].0, "New from Shagg88");
        assert!(n[0].1.contains("0.2.3"));
        let n = followed_news(&cat("0.2.3", true), &mut l, &["athelas".to_string()], false);
        assert_eq!(n.len(), 1);
        assert_eq!(n[0].1, "Athelas is out.");
    }

    #[test]
    fn betas_come_before_their_release() {
        assert!(version_key("0.5.0-beta.2") > version_key("0.5.0-beta.1"));
        assert!(version_key("0.5.0") > version_key("0.5.0-beta.9"));
        assert!(version_key("0.5.1-beta.1") > version_key("0.5.0"));
        assert!(version_key("v0.5.0-beta.10") > version_key("0.5.0-beta.9"));
        assert_eq!(version_key("0.5.0-beta.1"), version_key("0.5.0-beta.1"));
        assert!(version_key("0.75.0-beta.1") > version_key("0.9.3"));
        assert!(version_key("0.75.0-beta.1") > version_key("0.5.0-beta.1"));
        // 0.90 comes after 0.75 (and after the 0.9 that went out first); 0.9 alone would not.
        assert!(version_key("0.90.0-beta.1") > version_key("0.75.0-beta.23"));
        assert!(version_key("0.90.0-beta.1") > version_key("0.9.0-beta.1"));
        assert!(version_key("0.9.0-beta.1") < version_key("0.75.0-beta.23"));
        assert!(version_key("0.90.0-beta.3.1") > version_key("0.90.0-beta.3"));
        assert!(version_key("0.90.0-beta.4") > version_key("0.90.0-beta.3.1"));
    }

    #[test]
    fn only_what_the_list_says_runs_here() {
        let linux = json!({"systems": ["linux"], "assets": {"linux": "bbport-*.tar.gz"}});
        assert!(!runs_here(&linux, "windows"));
        assert!(runs_here(&linux, "linux"));
        assert!(runs_here(&json!({"systems": [], "assets": {}}), "windows"));
        assert!(runs_here(&json!({"systems": ["linux"], "assets": {"windows": "x.zip"}}), "windows"));
        assert!(runs_here(&json!({"name": "no info"}), "macos"));
    }

    #[test]
    fn a_file_swapped_on_github_is_downloaded_again_only_when_its_checksum_changed() {
        let a = |n: &str, d: Option<&str>| assets::Asset { name: n.into(), size: 1, digest: d.map(|d| format!("sha256:{d}")), browser_download_url: String::new(), url: None };
        let rel = |t: &str, files: Vec<assets::Asset>| serde_json::from_value::<Release>(json!({"tag_name": t, "assets": files})).unwrap();
        let (old_sha, new_sha) = ("a".repeat(64), "b".repeat(64));
        let old = a("foxhound-windows-x64.zip", Some(&old_sha));
        // Replaced under the same name: the new file, with its new checksum.
        let fresh = [rel("v0.8.3", vec![a("foxhound-windows-x64.zip", Some(&new_sha))])];
        assert_eq!(swapped_file(&fresh, "v0.8.3", &old).and_then(|x| x.digest), Some(format!("sha256:{new_sha}")));
        // Same checksum: a bad download, not a swapped file, so nothing to try again.
        let same = [rel("v0.8.3", vec![a("foxhound-windows-x64.zip", Some(&old_sha.to_uppercase()))])];
        assert!(swapped_file(&same, "v0.8.3", &old).is_none());
        // No checksum on GitHub's side, another release, or another file: nothing.
        assert!(swapped_file(&[rel("v0.8.3", vec![a("foxhound-windows-x64.zip", None)])], "v0.8.3", &old).is_none());
        assert!(swapped_file(&[rel("v0.8.4", vec![a("foxhound-windows-x64.zip", Some(&new_sha))])], "v0.8.3", &old).is_none());
        assert!(swapped_file(&[rel("v0.8.3", vec![a("foxhound-linux.tar.gz", Some(&new_sha))])], "v0.8.3", &old).is_none());
        assert!(swapped_file(&[], "v0.8.3", &old).is_none());
    }

    #[test]
    fn a_release_file_says_which_system_it_is_for() {
        let a = |n: &str| assets::Asset { name: n.into(), size: 1, digest: None, browser_download_url: String::new(), url: None };
        let rel = [a("Game-windows-x64.zip"), a("Game-linux-x86_64.tar.gz"), a("Game-macOS.zip"), a("SHA256SUMS")];
        assert_eq!(named_for(&rel, "linux").iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["Game-linux-x86_64.tar.gz"]);
        assert_eq!(named_for(&rel, "macos").iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["Game-macOS.zip"]);
        assert_eq!(named_for(&rel, "windows").iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["Game-windows-x64.zip"]);
    }

    /// A release with two regions' builds for each system, and the list's entry for it.
    fn two_regions() -> (Value, Release) {
        let names = ["Game-JP-linux.tar.gz", "Game-JP-macos.zip", "Game-JP-windows.zip", "Game-US-linux.tar.gz", "Game-US-macos.zip", "Game-US-windows.zip"];
        let files: Vec<Value> = names.iter().map(|n| json!({ "name": n, "browser_download_url": "" })).collect();
        let entry = json!({ "id": "game", "repo": "me/game", "systems": ["windows", "linux", "macos"] });
        (entry, serde_json::from_value(json!({ "tag_name": "v2.0", "assets": files })).unwrap())
    }

    fn installed_file(asset: &str) -> Library {
        let mut lib = Library::default();
        lib.installed.insert("game".into(), Installed { id: "game".into(), tag: "v1.0".into(), asset: asset.into(), ..Default::default() });
        lib
    }

    /// The build of `two_regions` for this PC, from one region.
    fn region_here(region: &str) -> String {
        let end = match assets::os_now() {
            "windows" => "windows.zip",
            "macos" => "macos.zip",
            _ => "linux.tar.gz",
        };
        format!("Game-{region}-{end}")
    }

    #[test]
    fn a_first_install_never_lists_the_builds_of_one_system() {
        let mut lib = Library::default();
        lib.settings.proton = false;
        let st = app_in(&std::env::temp_dir(), lib);
        let (entry, rel) = two_regions();
        let got = pick_build(&st, &entry, &rel, "game", None).unwrap();
        assert_eq!((got.asset.name, got.ask), (region_here("US"), None));
    }

    #[test]
    fn an_update_takes_the_usual_file_whatever_file_was_picked_before() {
        let st = app_in(&std::env::temp_dir(), installed_file(&region_here("JP")));
        let (entry, rel) = two_regions();
        let got = pick_build(&st, &entry, &rel, "game", None).unwrap();
        assert_eq!((got.asset.name, got.ask), (region_here("US"), None));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_update_on_linux_stays_on_the_windows_build_played_through_proton() {
        let mut lib = installed_file("Game-JP-windows.zip");
        lib.installed.get_mut("game").unwrap().proton = true;
        let st = app_in(&std::env::temp_dir(), lib);
        let (entry, rel) = two_regions();
        let got = pick_build(&st, &entry, &rel, "game", None).unwrap();
        assert_eq!((got.os, got.asset.name.as_str()), ("windows", "Game-US-windows.zip"));
    }

    #[test]
    fn a_release_for_linux_and_windows_has_one_build_of_each() {
        let (entry, rel) = two_regions();
        let (linux, windows) = both_builds(&entry, &rel.assets, "x64").unwrap();
        assert_eq!((linux.name.as_str(), windows.name.as_str()), ("Game-US-linux.tar.gz", "Game-US-windows.zip"));
    }

    #[test]
    fn a_linux_build_the_list_does_not_know_yet_counts_beside_the_windows_one() {
        let (_, rel) = two_regions();
        let entry = json!({ "id": "game", "systems": ["windows"] });
        assert!(both_builds(&entry, &rel.assets, "x64").is_some());
    }

    #[test]
    fn a_server_for_linux_beside_a_windows_game_is_no_linux_build() {
        let rel: Release = serde_json::from_value(json!({ "tag_name": "v1", "assets": [{ "name": "Game-windows.zip", "browser_download_url": "" }, { "name": "Game-server-linux.tar.gz", "browser_download_url": "" }] })).unwrap();
        assert!(file_for(&json!({ "id": "game", "systems": ["windows"] }), &rel.assets, "linux", "x64").is_none());
    }

    #[test]
    fn an_answer_the_release_no_longer_has_is_refused() {
        let st = app_in(&std::env::temp_dir(), Default::default());
        let rel: Release = serde_json::from_value(json!({ "tag_name": "v1", "assets": [{ "name": "Game-linux.tar.gz", "browser_download_url": "" }] })).unwrap();
        let entry = json!({ "id": "game", "systems": ["windows", "linux"] });
        assert!(pick_build(&st, &entry, &rel, "game", Some("windows")).is_err());
    }

    #[test]
    fn a_windows_file_the_list_does_not_name_is_no_second_build() {
        let (_, rel) = two_regions();
        assert!(both_builds(&json!({ "id": "game", "systems": ["linux"] }), &rel.assets, "x64").is_none());
    }

    /// A release with `files`, for a recomp listed for Windows and Linux.
    fn windows_and_linux(files: &[&str]) -> (Value, Release) {
        let files: Vec<Value> = files.iter().map(|n| json!({ "name": n, "browser_download_url": "" })).collect();
        let rel = serde_json::from_value(json!({ "tag_name": "v1", "assets": files })).unwrap();
        (json!({ "id": "game", "systems": ["windows", "linux"] }), rel)
    }

    #[test]
    fn a_windows_setup_program_is_no_second_build() {
        let (entry, rel) = windows_and_linux(&["vera20k-0.5.2-windows-x64-setup.exe", "vera20k-0.5.2-linux-x64.AppImage"]);
        assert!(both_builds(&entry, &rel.assets, "x64").is_none());
    }

    #[test]
    fn a_windows_installer_package_is_no_second_build() {
        let (entry, rel) = windows_and_linux(&["Game-1.0-windows-x64.msi", "Game-1.0-linux-x86_64.AppImage"]);
        assert!(both_builds(&entry, &rel.assets, "x64").is_none());
    }

    #[test]
    fn the_linux_build_beside_a_windows_installer_is_the_one_installed() {
        let (entry, rel) = windows_and_linux(&["vera20k-0.5.2-windows-x64-setup.exe", "vera20k-0.5.2-linux-x64.AppImage"]);
        let linux = file_for(&entry, &rel.assets, "linux", "x64").unwrap();
        assert_eq!(linux.name, "vera20k-0.5.2-linux-x64.AppImage");
    }

    #[test]
    fn a_windows_zip_beside_an_installer_is_still_a_second_build() {
        let (entry, rel) = windows_and_linux(&["Game-1.0-windows-x64-setup.exe", "Game-1.0-windows-x64.zip", "Game-1.0-linux-x86_64.AppImage"]);
        let (_, windows) = both_builds(&entry, &rel.assets, "x64").unwrap();
        assert_eq!(windows.name, "Game-1.0-windows-x64.zip");
    }

    #[test]
    fn one_file_for_every_system_is_one_build() {
        let rel: Release = serde_json::from_value(json!({ "tag_name": "v1", "assets": [{ "name": "Game.zip", "browser_download_url": "" }] })).unwrap();
        assert!(both_builds(&json!({ "id": "game", "systems": ["windows", "linux"] }), &rel.assets, "x64").is_none());
    }

    /// A game played through Proton, or on this PC's own system, that starts `exe`.
    fn starting(exe: &str, proton: bool) -> Installed {
        Installed { exe: Some(PathBuf::from(exe)), proton, ..Default::default() }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_windows_build_never_starts_the_linux_builds_program() {
        assert_eq!(super::program_to_keep(&starting("game", false), "windows"), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_linux_build_never_starts_the_windows_builds_program() {
        assert_eq!(super::program_to_keep(&starting("game.exe", true), "linux"), None);
    }

    #[test]
    fn an_update_on_the_same_system_keeps_the_program() {
        assert_eq!(super::program_to_keep(&starting("game", false), assets::os_now()), Some(PathBuf::from("game")));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_program_of_the_players_own_stays_when_the_system_changes() {
        assert_eq!(super::program_to_keep(&starting("/opt/wrapper.sh", false), "windows"), Some(PathBuf::from("/opt/wrapper.sh")));
    }

    /// What an install falls back on when the AppImage of a release with `names` won't unpack.
    fn tarball_of(names: &[&str]) -> Option<String> {
        let url = |n: &str| format!("https://github.com/me/game/releases/download/v1/{n}");
        let files: Vec<Value> = names.iter().map(|n| json!({ "name": n, "browser_download_url": url(n) })).collect();
        let rel: Release = serde_json::from_value(json!({ "tag_name": "v1", "assets": files })).unwrap();
        plain_build(&rel, "me/game", "x64", false).map(|a| a.name)
    }

    #[test]
    fn an_appimage_that_does_not_unpack_gives_way_to_the_linux_tarball() {
        let names = ["Game-1.0-x86_64.AppImage", "Game-1.0-linux-x64.tar.gz", "Game-server-1.0-linux-x64.tar.gz", "Game-1.0-windows-x64.tar.gz"];
        assert_eq!(tarball_of(&names).as_deref(), Some("Game-1.0-linux-x64.tar.gz"));
    }

    #[test]
    fn a_windows_tarball_never_stands_in_for_the_appimage() {
        assert_eq!(tarball_of(&["Game-1.0-x86_64.AppImage", "Game-1.0-windows-x64.tar.gz"]), None);
    }

    #[test]
    fn a_server_tarball_never_stands_in_for_the_appimage() {
        assert_eq!(tarball_of(&["Game-1.0-x86_64.AppImage", "Game-server-1.0-linux-x64.tar.gz"]), None);
    }

    fn both_of_two_regions() -> Option<(assets::Asset, assets::Asset)> {
        let (entry, rel) = two_regions();
        both_builds(&entry, &rel.assets, "x64")
    }

    #[test]
    fn a_first_install_of_a_release_with_both_asks_with_two_choices() {
        let ask = linux_or_windows(both_of_two_regions(), "v1", None, true).unwrap().ask;
        assert_eq!(ask.as_deref(), Some("PICK_BUILD|v1|Game-US-linux.tar.gz|Game-US-windows.zip"));
    }

    #[test]
    fn the_answered_system_is_the_build_that_comes() {
        let of = |system: &str| linux_or_windows(both_of_two_regions(), "v1", Some(system), true).map(|b| (b.os, b.asset.name, b.ask)).unwrap();
        assert_eq!(of("linux"), ("linux", "Game-US-linux.tar.gz".into(), None));
        assert_eq!(of("windows"), ("windows", "Game-US-windows.zip".into(), None));
    }

    #[test]
    fn an_installed_game_is_not_asked_again() {
        assert!(linux_or_windows(both_of_two_regions(), "v1", None, false).is_none());
    }

    #[test]
    fn a_release_for_one_system_asks_nothing() {
        assert!(linux_or_windows(None, "v1", None, true).is_none());
    }

    #[test]
    fn mac_launcher_updates_do_not_use_linux_or_windows_entries() {
        let feed = json!({"version":"2.0", "url":"https://example.com/windows.exe", "min":"2.0", "linux":{"url":"https://example.com/linux.AppImage"}});
        assert!(launcher_platform_entry(&feed, "macos", "arm64").is_none());
        assert_eq!(launcher_platform_entry(&feed, "windows", "x64").unwrap()["url"], "https://example.com/windows.exe");
        assert_eq!(launcher_platform_entry(&feed, "linux", "x64").unwrap()["url"], "https://example.com/linux.AppImage");
    }

    #[test]
    fn android_launcher_updates_use_only_the_apk_entry() {
        let feed = json!({"version":"2.0", "url":"https://example.com/windows.exe", "min":"2.0", "linux":{"url":"https://example.com/linux.AppImage"}});
        assert!(launcher_platform_entry(&feed, "android", "arm64").is_none());
        let feed = json!({"version":"2.0", "url":"https://example.com/windows.exe", "min":"2.0", "android":{"url":"https://example.com/app.apk", "version":"1.5"}});
        let apk = launcher_platform_entry(&feed, "android", "arm64").unwrap();
        assert_eq!(apk["url"], "https://example.com/app.apk");
        assert_eq!(apk["version"], "1.5");
        assert!(apk.get("min").is_none());
    }

    #[test]
    fn launcher_update_downloads_only_from_trusted_places() {
        let base = "http://127.0.0.1:8787/api";
        for ok in ["https://github.com/o/r/releases/download/v1/a.exe", "https://recomplauncher.com/launcher/a.exe", "http://127.0.0.1:8787/api/launcher/a.exe"] {
            assert!(trusted_update_url(ok, base), "{ok}");
        }
        for bad in ["http://github.com/a.exe", "https://github.com.evil.example/a.exe", "https://name@github.com/a.exe", "https://github.com/a.exe#x", "http://127.0.0.1:8787/api-evil/a.exe", "not a url"] {
            assert!(!trusted_update_url(bad, base), "{bad}");
        }
    }

    // These answer "opened" to the update window, which then closes; an install in place doesn't.
    #[test]
    fn launcher_update_hands_off_to_the_browser_when_it_cant_install() {
        let (exe, dmg, page) = ("https://github.com/o/r/a.exe", "https://github.com/o/r/a.dmg", "https://recomplauncher.com/download");
        assert_eq!(update_handoff("linux", false, exe, true, page), Some(page));
        assert_eq!(update_handoff("windows", false, "", false, page), Some(page));
        assert_eq!(update_handoff("windows", false, exe, false, page), Some(page));
        assert_eq!(update_handoff("macos", false, dmg, true, page), Some(dmg));
        assert_eq!(update_handoff("macos", false, dmg, false, page), Some(page));
        assert_eq!(update_handoff("macos", true, exe, true, page), Some(exe));
    }

    #[test]
    fn launcher_update_installs_in_place_when_it_can() {
        let page = "https://recomplauncher.com/download";
        assert_eq!(update_handoff("windows", false, "https://github.com/o/r/a.exe", true, page), None);
        assert_eq!(update_handoff("macos", true, "https://github.com/o/r/a.dmg", true, page), None);
    }

    #[test]
    fn linux_launcher_update_uses_its_own_checksum_and_minimum() {
        let feed = json!({"version":"999.0", "sha256":"windows-sha", "min":"999.0", "size":12,
            "linux":{"url":"https://github.com/owner/repo/Launcher.AppImage"}});
        let linux = linux_entry(&feed).unwrap();
        assert_eq!(linux["version"], "999.0");
        for key in ["sha256", "min", "size", "linux"] { assert!(linux.get(key).is_none(), "{key}"); }
        let mut own = feed;
        own["linux"]["sha256"] = json!("linux-sha");
        own["linux"]["min"] = json!("1.0");
        assert_eq!(linux_entry(&own).unwrap()["sha256"], "linux-sha");
        assert_eq!(linux_entry(&own).unwrap()["min"], "1.0");
    }

    #[test]
    fn mac_launcher_update_requires_matching_architecture_and_own_minimum() {
        let feed = json!({"version":"2.0", "min":"2.0", "notes":"shared notes", "macos":{"arch":"arm64", "url":"https://example.com/mac.dmg", "sha256":"abc", "version":"1.5"}});
        let mac = launcher_platform_entry(&feed, "macos", "arm64").unwrap();
        assert_eq!(mac["url"], "https://example.com/mac.dmg");
        assert_eq!(mac["version"], "1.5");
        assert_eq!(mac["notes"], "shared notes");
        assert!(mac.get("min").is_none(), "Windows minimum must not force a Mac update");
        assert!(launcher_platform_entry(&feed, "macos", "x64").is_none());
        let universal = json!({"version":"2.1", "macos":{"arch":"universal", "url":"https://example.com/mac.zip", "min":"1.0"}});
        assert_eq!(launcher_platform_entry(&universal, "macos", "x64").unwrap()["min"], "1.0");
        assert_eq!(launcher_platform_entry(&universal, "macos", "arm64").unwrap()["version"], "2.1");
        assert!(launcher_platform_entry(&json!({"macos":{"arch":"arm64"}}), "macos", "arm64").is_none());
    }

    #[test]
    fn launch_options() {
        assert_eq!(split_args(r#"--fullscreen  --data "C:\My Games\x" -v"#), vec!["--fullscreen", "--data", r"C:\My Games\x", "-v"]);
        assert_eq!(split_args("  "), Vec::<String>::new());
        assert_eq!(split_args(r#"--name """#), vec!["--name", ""]);
    }

    #[test]
    fn wrap_command_preserves_inner_program_args_and_env() {
        let mut inner = tokio::process::Command::new("umu-run");
        inner.arg("/games/foo/game.exe").env("PROTONPATH", "/opt/proton");
        let wrapped = wrap_command(inner, &["gamemoderun".into()]);
        let std_cmd = wrapped.as_std();
        assert_eq!(std_cmd.get_program(), std::ffi::OsStr::new("gamemoderun"));
        let args: Vec<&std::ffi::OsStr> = std_cmd.get_args().collect();
        assert_eq!(args, vec![std::ffi::OsStr::new("umu-run"), std::ffi::OsStr::new("/games/foo/game.exe")]);
        let envs: Vec<(&std::ffi::OsStr, Option<&std::ffi::OsStr>)> = std_cmd.get_envs().collect();
        assert!(envs.contains(&(std::ffi::OsStr::new("PROTONPATH"), Some(std::ffi::OsStr::new("/opt/proton")))));
    }

    #[test]
    fn copies_found_by_what_is_on_the_disc() {
        // A PS2 disc image with the serial file at its top, named nothing like the game.
        let dir = std::env::temp_dir().join(format!("rl-copies-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let iso = dir.join("backup-07.iso");
        let mut img = vec![0u8; 20 * 2048];
        img[16 * 2048] = 1;
        img[16 * 2048 + 1..16 * 2048 + 6].copy_from_slice(b"CD001");
        let root = 16 * 2048 + 156;
        img[root + 2..root + 6].copy_from_slice(&18u32.to_le_bytes());
        img[root + 10..root + 14].copy_from_slice(&2048u32.to_le_bytes());
        let rec = 18 * 2048;
        let name = b"SLUS_206.51;1";
        img[rec] = (33 + name.len()) as u8;
        img[rec + 32] = name.len() as u8;
        img[rec + 33..rec + 33 + name.len()].copy_from_slice(name);
        std::fs::write(&iso, &img).unwrap();
        let cat = json!({"apps": [{"id": "streetball", "name": "Streetball Revival", "game": "NBA Street Vol. 2", "repo": "luckvj/streetball-revival", "tag": "v1", "launcher_from": "release", "launcher": serde_json::from_str::<Value>(include_str!("../../docs/examples/streetball.json")).unwrap()}]});
        let found = vec![roms::RomFile { path: iso.clone(), system: "ps2".into(), title: "backup-07".into(), region: String::new(), size: img.len() as u64 }];
        let got = copies_for(&cat, &found, &HashMap::new(), false);
        assert_eq!(got.get("streetball").map(|r| r.path.clone()), Some(iso));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_setup_step_run_without_the_copy_leaves_out_the_arguments_that_name_it() {
        let pr: profile::Prepare = serde_json::from_value(serde_json::json!({
            "program": ["Builder.exe"], "args": ["--cli", "--prepare", "--game={game}", "--out", "{install}/Game"], "keeps_copy": true
        })).unwrap();
        let install = Path::new("/games/hookshot");
        let extra = vec!["--fetch-ngx-sdk".to_string()];
        let without = prepare_args(&pr, install, None, &extra);
        assert_eq!(without, ["--cli", "--prepare", "--out", "/games/hookshot/Game", "--fetch-ngx-sdk"]);
        let with = prepare_args(&pr, install, Some(Path::new("/roms/game.nup")), &extra);
        assert_eq!(with[2], "--game=/roms/game.nup");
        assert_eq!(with.len(), 6);
    }

    fn fresh_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// An unpacked AppImage like mkw-recomp's: AppRun, the program beside it, and lib/.
    fn unpacked_appimage(name: &str) -> PathBuf {
        let d = fresh_dir(name);
        std::fs::write(d.join("AppRun"), "#!/bin/sh\n").unwrap();
        std::fs::write(d.join("mkw"), "").unwrap();
        std::fs::create_dir_all(d.join("lib")).unwrap();
        d
    }

    #[test]
    fn a_program_named_inside_an_unpacked_appimage_gets_its_libraries() {
        let d = unpacked_appimage("appimage-libs-program");
        let libs = appimage_libs(&d.join("mkw"), &d, None).unwrap();
        assert_eq!(std::env::split_paths(&libs).collect::<Vec<_>>(), [d.join("lib")]);
    }

    #[test]
    fn the_pcs_own_library_folders_come_after_the_appimages() {
        let d = unpacked_appimage("appimage-libs-pc");
        let libs = appimage_libs(&d.join("mkw"), &d, Some("/opt/mine/lib".into())).unwrap();
        assert_eq!(std::env::split_paths(&libs).collect::<Vec<_>>(), [d.join("lib"), PathBuf::from("/opt/mine/lib")]);
    }

    #[test]
    fn an_appimages_apprun_sets_its_own_libraries() {
        let d = unpacked_appimage("appimage-libs-apprun");
        assert!(appimage_libs(&d.join("AppRun"), &d, None).is_none());
    }

    #[test]
    fn a_program_in_a_plain_folder_gets_no_libraries_added() {
        let d = fresh_dir("appimage-libs-plain");
        std::fs::write(d.join("game"), "").unwrap();
        std::fs::create_dir_all(d.join("lib")).unwrap();
        assert!(appimage_libs(&d.join("game"), &d, None).is_none());
    }

    fn var(vars: &[(&str, std::ffi::OsString)], k: &str) -> Option<PathBuf> {
        vars.iter().find(|(name, _)| *name == k).map(|(_, v)| PathBuf::from(v))
    }

    #[test]
    fn an_unpacked_appimages_apprun_gets_appdir_owd_and_argv0() {
        let d = unpacked_appimage("appimage-vars-apprun");
        let vars = appimage_vars(&d.join("AppRun"), &d, None);
        assert_eq!(var(&vars, "APPDIR"), Some(d.clone()));
        assert_eq!(var(&vars, "OWD"), Some(d.clone()));
        assert_eq!(var(&vars, "ARGV0"), Some(d.join("AppRun")));
    }

    #[test]
    fn a_program_named_inside_an_unpacked_appimage_gets_its_appdir() {
        let d = unpacked_appimage("appimage-vars-program");
        std::fs::create_dir_all(d.join("usr/bin")).unwrap();
        std::fs::write(d.join("usr/bin/game"), "").unwrap();
        let vars = appimage_vars(&d.join("usr/bin/game"), &d, None);
        assert_eq!(var(&vars, "APPDIR"), Some(d.clone()));
        assert_eq!(var(&vars, "OWD"), Some(d.join("usr/bin")));
        assert!(var(&vars, "ARGV0").is_none());
    }

    /// fefw-recomp's layout: an AppImage (for its setup step) unpacked at the top of the game's
    /// folder, its libraries in usr/lib, and the Windows program it plays beside it.
    fn appimage_beside_a_windows_program(name: &str) -> PathBuf {
        let d = fresh_dir(name);
        std::fs::write(d.join("AppRun"), "#!/bin/sh\n").unwrap();
        std::fs::create_dir_all(d.join("usr/lib")).unwrap();
        std::fs::create_dir_all(d.join("usr/bin")).unwrap();
        std::fs::write(d.join("usr/bin/game"), "").unwrap();
        for p in ["game.exe", "game.bat", "Game.EXE"] {
            std::fs::write(d.join(p), "").unwrap();
        }
        d
    }

    #[test]
    fn a_windows_program_beside_an_unpacked_appimage_gets_nothing_of_it() {
        let d = appimage_beside_a_windows_program("appimage-vars-windows");
        for p in ["game.exe", "game.bat", "Game.EXE"] {
            assert!(appimage_vars(&d.join(p), &d, Some("/pc/lib".into())).is_empty(), "{p}");
        }
    }

    #[test]
    fn a_linux_program_beside_a_windows_one_still_gets_the_appimages_vars() {
        let d = appimage_beside_a_windows_program("appimage-vars-windows-linux");
        let vars = appimage_vars(&d.join("usr/bin/game"), &d, None);
        assert_eq!(var(&vars, "APPDIR"), Some(d.clone()));
        assert_eq!(var(&vars, "OWD"), Some(d.join("usr/bin")));
        assert_eq!(var(&vars, "LD_LIBRARY_PATH"), Some(d.join("usr/lib")));
        let vars = appimage_vars(&d.join("AppRun"), &d, None);
        assert_eq!(var(&vars, "ARGV0"), Some(d.join("AppRun")));
        assert!(var(&vars, "LD_LIBRARY_PATH").is_none());
    }

    #[test]
    fn a_program_in_a_plain_folder_gets_nothing_of_an_appimage() {
        let d = fresh_dir("appimage-vars-plain");
        std::fs::write(d.join("game"), "").unwrap();
        assert!(appimage_vars(&d.join("game"), &d, None).is_empty());
    }

    #[test]
    fn a_build_from_what_was_kept_that_fails_asks_for_the_copy_in_a_sentence_of_its_own() {
        let said = "Its setup step stopped with code 3.\nnothing kept";
        assert_eq!(kept_failed(said), "Its setup step stopped with code 3. You can also choose your copy of the game to build it from that.\nnothing kept");
        assert_eq!(kept_failed("It stopped. "), "It stopped. You can also choose your copy of the game to build it from that.");
    }

    #[test]
    fn a_failed_setup_step_shows_the_launchers_line_then_what_it_printed_last() {
        let said = step_failed("1", "Missing: vulkan\nsudo apt install libvulkan-dev");
        assert_eq!(said, "Its setup step stopped with code 1.\nMissing: vulkan\nsudo apt install libvulkan-dev");
    }

    #[test]
    fn a_setup_step_that_printed_nothing_shows_only_its_code() {
        assert_eq!(step_failed("2", ""), "Its setup step stopped with code 2.");
    }

    fn assert_says_install_or_repair(text: &str) {
        assert!(text.contains("install it from https://developer.microsoft.com/microsoft-edge/webview2/consumer/"), "{text}");
        assert!(text.contains("Settings > Apps > Installed apps > Microsoft Edge WebView2 Runtime > Modify > Repair"), "{text}");
        assert!(text.contains("If it isn't listed there, download it from the address above, right-click the file and choose Run as administrator."), "{text}");
        assert!(!text.contains("Please report this"), "{text}");
    }

    // #866: creating WebView2 failed with "file not found", while its version still answered.
    #[test]
    fn a_webview2_that_cant_be_found_says_to_install_or_repair_it() {
        let what = "Failed to setup app: runtime error: failed to create webview: WebView2 error: WindowsError(Error { code: HRESULT(0x80070002), message: \"The system cannot find the file specified.\" })";
        let text = start_box_text(what, Some(Ok("131.0.2903.70".into())));
        assert_says_install_or_repair(&text);
    }

    /// The box for a WebView2 that answers its version, but fails with this error when it's created.
    fn start_box_for_error(code: &str) -> String {
        let what = format!("Failed to setup app: runtime error: failed to create webview: WebView2 error: WindowsError(Error {{ code: HRESULT({code}), message: \"\" }})");
        start_box_text(&what, Some(Ok("131.0.2903.70".into())))
    }

    #[test]
    fn a_webview2_with_a_damaged_file_says_to_install_or_repair_it() {
        assert_says_install_or_repair(&start_box_for_error("0x800700C1"));
    }

    #[test]
    fn a_webview2_for_another_processor_says_to_install_or_repair_it() {
        assert_says_install_or_repair(&start_box_for_error("0x800700D8"));
    }

    #[test]
    fn a_webview2_that_was_uninstalled_says_to_install_or_repair_it() {
        assert_says_install_or_repair(&start_box_for_error("0x8007064E"));
    }

    #[test]
    fn errors_webview2_isnt_to_blame_for_ask_for_a_report() {
        for code in ["0x80070578", "0x80080005", "0x80070005"] {
            let text = start_box_for_error(code);
            assert!(text.starts_with("RecompLauncher couldn't start."), "{text}");
            assert!(text.contains("Please report this"), "{text}");
        }
    }

    #[test]
    fn a_webview2_without_a_version_says_to_install_or_repair_it() {
        assert_says_install_or_repair(&start_box_text("failed to create webview: WebView2 error", Some(Ok(String::new()))));
        assert_says_install_or_repair(&start_box_text("failed to create webview: WebView2 error", Some(Err("not found".into()))));
    }

    #[test]
    fn a_crash_logs_lines_come_without_terminal_colour_codes() {
        let d = std::env::temp_dir().join(format!("rl-last-lines-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let log = d.join("game.log");
        std::fs::write(&log, "\u{1b}[2m12:00:00\u{1b}[0m \u{1b}[32m INFO\u{1b}[0m window made\nplain line\n").unwrap();
        assert_eq!(last_lines(&log), "12:00:00  INFO window made\nplain line");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The detail of Troubleshoot's check titled `title`, for a game that printed `printed`.
    fn troubleshoot_detail(name: &str, printed: &str, title: &str) -> Option<String> {
        let d = std::env::temp_dir().join(format!("rl-{name}-{}", std::process::id()));
        let st = game_with_logs(&d, "", printed);
        let exe = d.join("game").join(if cfg!(windows) { "game.exe" } else { "game" });
        std::fs::write(&exe, "x").unwrap();
        st.lib.lock().unwrap().installed.get_mut("g").unwrap().exe = Some(exe);
        let checks = troubleshoot_game(&st, "g".into(), None).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        checks.into_iter().find(|c| c.title == title).map(|c| c.detail)
    }

    #[test]
    fn troubleshoot_shows_what_a_game_printed_without_terminal_colour_codes() {
        let printed = "\u{1b}[2m12:00:00\u{1b}[0m \u{1b}[32mINFO\u{1b}[0m window made\nplain line\n";
        let detail = troubleshoot_detail("coloured-output", printed, "What it printed last time");
        assert_eq!(detail.as_deref(), Some("12:00:00 INFO window made\nplain line"));
    }

    #[test]
    fn troubleshoot_finds_what_is_missing_on_a_coloured_line() {
        // The codes sit inside the words it looks for.
        let printed = "\u{1b}[31mgame.iso\u{1b}[0m not \u{1b}[1mfound\u{1b}[0m\n";
        let detail = troubleshoot_detail("coloured-missing", printed, "It says something it needs is missing");
        assert_eq!(detail.as_deref(), Some("game.iso not found"));
    }

    #[test]
    fn a_window_title_code_is_taken_out_whole() {
        assert_eq!(without_codes("\u{1b}]0;My Game\u{7}FATAL: error"), "FATAL: error");
    }

    #[test]
    fn a_link_code_leaves_only_its_words() {
        let line = "see \u{1b}]8;;https://example.com\u{1b}\\the guide\u{1b}]8;;\u{1b}\\ first";
        assert_eq!(without_codes(line), "see the guide first");
    }

    #[test]
    fn a_title_code_that_never_ends_keeps_the_rest_of_the_line() {
        assert_eq!(without_codes("\u{1b}]0;FATAL: error"), "0;FATAL: error");
    }

    #[test]
    fn a_character_set_code_is_taken_out_whole() {
        assert_eq!(without_codes("\u{1b}(Bready"), "ready");
    }

    #[test]
    fn a_lone_escape_keeps_the_letter_after_it() {
        assert_eq!(without_codes("\u{1b}Hello"), "Hello");
    }

    #[test]
    fn brackets_that_are_no_code_stay_as_they_are() {
        let line = "[INFO] [main] array[0] [1m]";
        assert_eq!(without_codes(line), line);
    }

    #[test]
    fn a_setup_step_keeps_only_its_last_lines() {
        let mut said = LastSaid::default();
        for i in 0..SAID_LINES + 5 {
            said.push(&format!("line {i}"));
        }
        let text = said.text();
        let last = format!("line {}", SAID_LINES + 4);
        assert_eq!(text.lines().count(), SAID_LINES);
        assert_eq!(text.lines().next(), Some("line 5"));
        assert_eq!(text.lines().last(), Some(last.as_str()));
    }

    #[test]
    fn a_setup_steps_blank_lines_are_not_kept() {
        let mut said = LastSaid::default();
        said.push("reason");
        said.push("   ");
        assert_eq!(said.text(), "reason");
    }

    /// A log file at `<temp>/rl-<name>-<pid>.log` with `text` in it.
    fn log_with(name: &str, text: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("rl-{name}-{}.log", std::process::id()));
        std::fs::write(&p, text).unwrap();
        p
    }

    fn noon_on_the_test_day() -> u64 {
        released_secs("2026-11-25T12:00:00Z").unwrap() as u64
    }

    #[test]
    fn a_log_the_game_adds_to_each_start_is_this_starts_log() {
        let filler = "[2020-01-01 10:00:05] loading\n".repeat(40);
        let text = format!("[2020-01-01 10:00:00] first start\n{filler}[2026-11-25 12:00:01] fatal: out of memory\n");
        let p = log_with("appended", &text);
        let old = old_inside(&p, noon_on_the_test_day());
        let _ = std::fs::remove_file(&p);
        assert!(!old);
    }

    #[test]
    fn a_log_that_ends_in_a_long_undated_trace_is_this_starts_log() {
        let trace = "    at 0x00007ff6a1b2c3d4 in game.exe+0x1234 rax=0000000000000000\n".repeat(200);
        let text = format!("[2020-01-01 10:00:00] first start\n[2026-11-25 12:00:01] fatal: access violation\n{trace}");
        assert!(trace.len() > 10 * 1024);
        let p = log_with("long-trace", &text);
        let old = old_inside(&p, noon_on_the_test_day());
        let _ = std::fs::remove_file(&p);
        assert!(!old);
    }

    #[test]
    fn a_log_with_only_old_dates_is_still_old() {
        let p = log_with("rotated", "[2020-01-01 10:00:00] first start\n[2020-01-01 10:05:00] quit\n");
        let old = old_inside(&p, noon_on_the_test_day());
        let _ = std::fs::remove_file(&p);
        assert!(old);
    }

    #[test]
    fn a_setup_steps_colour_codes_are_taken_out() {
        assert_eq!(plain_line("\u{1b}[1;31merror:\u{1b}[0m vulkan missing"), "error: vulkan missing");
    }

    #[test]
    fn a_progress_bar_drawn_over_itself_keeps_only_its_last_drawing() {
        assert_eq!(plain_line("10%\r50%\rdone"), "done");
    }

    #[test]
    fn run_prepare_cancellation_kills_process_and_preserves_external_files() {
        let dir = std::env::temp_dir().join(format!("rl-prep-cancel-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        #[cfg(windows)]
        let (prog_name, script_content) = ("builder.bat", "@echo off\r\necho generated > generated.txt\r\nping 127.0.0.1 -n 30 >nul\r\n");
        #[cfg(not(windows))]
        let (prog_name, script_content) = ("builder.sh", "#!/bin/sh\necho generated > generated.txt\nsleep 30\n");

        let prog_path = dir.join(prog_name);
        std::fs::write(&prog_path, script_content).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&prog_path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }

        let pr = profile::Prepare {
            program: vec![prog_name.into()],
            args: vec![],
            label: "Test Builder".into(),
            options: vec![],
            version: String::new(),
            done: vec![],
            env: BTreeMap::new(),
            keeps_copy: false,
            windows_build: None,
        };

        let generated_file = dir.join("generated.txt");
        let stopped = std::sync::atomic::AtomicBool::new(false);

        let res = run_prepare(
            &pr,
            &dir,
            Some(&dir),
            &[],
            &|_, _| {},
            &|| {
                // Stop once the tool has written its file, not as soon as the file exists: the shell creates
                // it empty first and writes the text a moment later (the test failed at random on Windows).
                if std::fs::read_to_string(&generated_file).is_ok_and(|c| c.contains("generated")) {
                    stopped.store(true, std::sync::atomic::Ordering::Relaxed);
                }
                stopped.load(std::sync::atomic::Ordering::Relaxed)
            },
            &|| {},
            None,
        );

        assert_eq!(res.unwrap_err(), "Stopped.");
        assert!(!dir.join(setup_temp::FOLDER).exists(), "a stopped step's temp folder goes too");
        // The process was stopped immediately, but the external file it wrote remains:
        assert!(generated_file.exists(), "File generated by external tool before cancellation was preserved");
        let content = std::fs::read_to_string(&generated_file).unwrap();
        assert!(content.contains("generated"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod prepare_env_tests {
    use super::*;

    fn step_named(dir: &Path, name: &str, script: &str) -> profile::Prepare {
        std::fs::write(dir.join(name), script).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir.join(name), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        profile::Prepare { program: vec![name.into()], args: vec![], label: "Step".into(), options: vec![], version: String::new(), done: vec![], env: BTreeMap::new(), keeps_copy: false, windows_build: None }
    }

    fn run_step(dir: &Path, pr: &profile::Prepare) -> Result<(), String> {
        run_prepare(pr, dir, None, &[], &|_, _| {}, &|| false, &|| {}, None)
    }

    /// What a program the step left running wrote when it looked for its temp folder a second
    /// after the step ended ("kept" or "gone"), waiting up to ten seconds for it.
    fn what_the_helper_found(dir: &Path) -> String {
        let until = Instant::now() + std::time::Duration::from_secs(10);
        while Instant::now() < until {
            let said = std::fs::read_to_string(dir.join("helper.txt")).unwrap_or_default();
            if !said.trim().is_empty() {
                return said.trim().to_string();
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        String::new()
    }

    #[test]
    fn a_program_the_step_left_running_keeps_its_temp_folder() {
        let dir = std::env::temp_dir().join(format!("rl-prep-helper-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        #[cfg(windows)]
        let pr = step_named(&dir, "handoff.bat", "@echo off\r\nstart \"\" /b cmd /c \"ping -n 2 127.0.0.1 >nul & if exist \"%TEMP%\\\" (echo kept>helper.txt) else (echo gone>helper.txt)\"\r\nexit /b 0\r\n");
        #[cfg(not(windows))]
        let pr = step_named(&dir, "handoff.sh", "#!/bin/sh\n( sleep 1; if [ -d \"$TMPDIR\" ]; then echo kept; else echo gone; fi > helper.txt ) &\nexit 0\n");
        run_step(&dir, &pr).unwrap();
        let found = what_the_helper_found(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(found, "kept");
    }

    #[test]
    fn a_step_that_leaves_nothing_running_takes_its_temp_folder_away() {
        let dir = std::env::temp_dir().join(format!("rl-prep-alone-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        #[cfg(windows)]
        let pr = step_named(&dir, "alone.bat", "@echo off\r\nexit /b 0\r\n");
        #[cfg(not(windows))]
        let pr = step_named(&dir, "alone.sh", "#!/bin/sh\nexit 0\n");
        run_step(&dir, &pr).unwrap();
        let gone = !dir.join(setup_temp::FOLDER).exists();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(gone);
    }

    fn fresh_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rl-handoff-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A step that hands its build to a program it starts without waiting, then ends at once, with
    /// `built.txt` as its `done` file. `win`: the program and its arguments for `start /b`; `sh`:
    /// the shell commands run in the background.
    fn hands_off(dir: &Path, win: &str, sh: &str) -> profile::Prepare {
        hands_off_saying(dir, "handing off", win, sh)
    }

    /// The same, with the step printing `line` before it ends.
    fn hands_off_saying(dir: &Path, line: &str, win: &str, sh: &str) -> profile::Prepare {
        #[cfg(windows)]
        let mut pr = step_named(dir, "handoff.bat", &format!("@echo off\r\necho {line}\r\nstart \"\" /b {win}\r\nexit /b 0\r\n"));
        #[cfg(not(windows))]
        let mut pr = step_named(dir, "handoff.sh", &format!("#!/bin/sh\necho \"{line}\"\n( {sh} ) &\nexit 0\n"));
        let _ = (win, sh);
        pr.done = vec![dir.join("built.txt").to_string_lossy().to_string()];
        pr
    }

    /// The step run with a hand-off that may sit idle for `idle` (seconds, not the real minutes).
    fn run_waiting(dir: &Path, pr: &profile::Prepare, idle: u64, stopped: &dyn Fn() -> bool, report: &dyn Fn(f32, String)) -> Result<(), String> {
        run_prepare_idle(pr, dir, None, &[], report, stopped, &|| {}, None, std::time::Duration::from_secs(idle), DONE_GRACE)
    }

    /// The step run with its `done` files looked for `grace` (seconds) after it ended.
    fn run_with_grace(dir: &Path, pr: &profile::Prepare, grace: u64) -> Result<(), String> {
        run_prepare_idle(pr, dir, None, &[], &|_, _| {}, &|| false, &|| {}, None, HANDOFF_IDLE_FOR, std::time::Duration::from_secs(grace))
    }

    /// A step that prints `line`, runs `sh` (or `win` on Windows) and ends well, with `built.txt` as
    /// its `done` file.
    fn ends_well(dir: &Path, line: &str, win: &str, sh: &str) -> profile::Prepare {
        #[cfg(windows)]
        let mut pr = step_named(dir, "step.bat", &format!("@echo off\r\necho {line}\r\n{win}\r\nexit /b 0\r\n"));
        #[cfg(not(windows))]
        let mut pr = step_named(dir, "step.sh", &format!("#!/bin/sh\necho \"{line}\"\n{sh}\nexit 0\n"));
        let _ = (win, sh);
        pr.done = vec![dir.join("built.txt").to_string_lossy().to_string()];
        pr
    }

    #[test]
    fn a_step_that_ends_well_without_making_its_done_files_is_an_error() {
        let dir = fresh_dir("nothing-built");
        let pr = ends_well(&dir, "nothing to build here", "rem", ":");
        let res = run_with_grace(&dir, &pr, 1);
        let _ = std::fs::remove_dir_all(&dir);
        let e = res.unwrap_err();
        assert_eq!(e.lines().next(), Some(HANDOFF_UNFINISHED));
        assert!(e.contains("nothing to build here"), "with what it printed last: {e}");
    }

    #[test]
    fn a_step_that_ends_well_without_its_done_files_is_said_only_after_the_grace() {
        let dir = fresh_dir("nothing-built-grace");
        let pr = ends_well(&dir, "nothing to build here", "rem", ":");
        let started = Instant::now();
        let res = run_with_grace(&dir, &pr, 2);
        let took = started.elapsed();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res.unwrap_err().lines().next(), Some(HANDOFF_UNFINISHED));
        assert!(took >= std::time::Duration::from_secs(2), "looked for them the whole grace: {took:?}");
    }

    #[test]
    fn a_step_that_ends_well_saying_an_input_is_wrong_without_its_done_files_keeps_the_pick() {
        let dir = fresh_dir("wrong-input");
        let pr = ends_well(&dir, "wrong-input game The file is not a disc image", "rem", ":");
        let res = run_with_grace(&dir, &pr, 1);
        let _ = std::fs::remove_dir_all(&dir);
        let e = res.unwrap_err();
        assert_eq!(e.lines().next(), Some(HANDOFF_UNFINISHED));
        assert!(!e.lines().any(|l| l.starts_with("WRONG_INPUT|")), "no input refused on exit 0: {e}");
    }

    #[test]
    fn stop_pressed_when_the_done_files_wait_runs_out_is_a_stop() {
        let dir = fresh_dir("stopped-at-deadline");
        let pr = ends_well(&dir, "building", "rem", ":");
        let res = done_within(&pr, &dir, std::time::Duration::ZERO, &|| true, &mut || {});
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Err("Stopped.".to_string()));
    }

    // A builder out of the step's group writes the done file two seconds after the step ended: the
    // launcher can't see it running, so only the grace finds the build. The step ends only once the
    // builder has left its group (left.txt), or it would be seen as a hand-off. Unix only: a Windows
    // job doesn't let what the step starts break away from it.
    #[cfg(unix)]
    #[test]
    fn a_done_file_written_just_after_the_step_by_a_builder_out_of_its_group_is_set_up() {
        let dir = fresh_dir("built-late");
        let late = "perl -MPOSIX -e 'POSIX::setsid() > 0 or exit 1; open my $l, \">\", \"left.txt\"; close $l; sleep 2; open my $f, \">\", \"built.txt\" or exit 1; print $f \"built\";' </dev/null >/dev/null 2>&1 &\nn=0\nwhile [ ! -e left.txt ] && [ $n -lt 200 ]; do sleep 0.05; n=$((n+1)); done";
        let pr = ends_well(&dir, "building elsewhere", "rem", late);
        let res = run_with_grace(&dir, &pr, 10);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Ok(()));
    }

    #[test]
    fn a_step_that_ends_well_with_its_done_files_made_is_set_up() {
        let dir = fresh_dir("built-now");
        let pr = ends_well(&dir, "building", "echo built>built.txt", "echo built > built.txt");
        let res = run_step(&dir, &pr);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Ok(()));
    }

    #[test]
    fn a_step_that_ends_well_with_the_last_builds_done_files_is_set_up() {
        let dir = fresh_dir("built-before");
        std::fs::write(dir.join("built.txt"), "last build").unwrap();
        let pr = ends_well(&dir, "up to date", "rem", ":");
        let res = run_step(&dir, &pr);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Ok(()));
    }

    #[test]
    fn a_build_handed_off_is_waited_for_until_its_done_file_appears() {
        let dir = fresh_dir("wait");
        let pr = hands_off(&dir, "cmd /c \"ping -n 3 127.0.0.1 >nul & echo built>built.txt\"", "sleep 2; echo built > built.txt");
        let shown = std::cell::RefCell::new(Vec::<String>::new());
        let began = Instant::now();
        let res = run_waiting(&dir, &pr, 30, &|| false, &|_, t| shown.borrow_mut().push(t));
        let took = began.elapsed();
        let built = dir.join("built.txt").is_file();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Ok(()));
        assert!(built, "returned once the file was there");
        assert!(took >= std::time::Duration::from_millis(1500), "waited for it: {took:?}");
        assert!(shown.borrow().iter().any(|t| t.starts_with(STILL_BUILDING)), "showed it was still building: {:?}", shown.borrow());
    }

    #[test]
    fn a_hand_off_that_ends_without_its_done_file_is_an_error() {
        let dir = fresh_dir("unbuilt");
        let pr = hands_off(&dir, "cmd /c \"ping -n 2 127.0.0.1 >nul & echo almost there\"", "sleep 1; echo almost there");
        let res = run_waiting(&dir, &pr, 30, &|| false, &|_, _| {});
        let temp_gone = !dir.join(setup_temp::FOLDER).exists();
        let _ = std::fs::remove_dir_all(&dir);
        let e = res.unwrap_err();
        assert_eq!(e.lines().next(), Some(HANDOFF_UNFINISHED));
        assert!(e.contains("almost there"), "with what it printed last: {e}");
        assert!(temp_gone, "nothing left running: its temp folder goes");
    }

    #[test]
    fn a_step_that_says_it_is_already_built_returns_at_once_while_its_helper_idles() {
        let dir = fresh_dir("helper");
        let pr = hands_off_saying(&dir, "progress 1 Already built", "cmd /c \"ping -n 8 127.0.0.1 >nul\"", "sleep 8");
        std::fs::write(dir.join("built.txt"), b"built").unwrap();
        let began = Instant::now();
        let res = run_waiting(&dir, &pr, 30, &|| false, &|_, _| {});
        let took = began.elapsed();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Ok(()));
        assert!(took < std::time::Duration::from_secs(4), "didn't wait for the helper: {took:?}");
    }

    #[test]
    fn the_last_builds_done_file_does_not_count_for_a_hand_off() {
        let dir = fresh_dir("rebuild");
        let pr = hands_off(&dir, "cmd /c \"ping -n 3 127.0.0.1 >nul & echo again>built.txt\"", "sleep 2; echo again > built.txt");
        std::fs::write(dir.join("built.txt"), b"last build").unwrap();
        let began = Instant::now();
        let res = run_waiting(&dir, &pr, 30, &|| false, &|_, _| {});
        let took = began.elapsed();
        let now = std::fs::read_to_string(dir.join("built.txt")).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Ok(()));
        assert!(took >= std::time::Duration::from_millis(1500), "waited for it to be written again: {took:?}");
        assert_eq!(now.trim(), "again");
    }

    #[test]
    fn cancel_while_waiting_ends_the_build_it_handed_off_to() {
        let dir = fresh_dir("cancel");
        let pr = hands_off(&dir, "cmd /c \"ping -n 4 127.0.0.1 >nul & echo alive>alive.txt\"", "sleep 3; echo alive > alive.txt");
        let began = Instant::now();
        let res = run_waiting(&dir, &pr, 30, &|| began.elapsed() > std::time::Duration::from_secs(1), &|_, _| {});
        std::thread::sleep(std::time::Duration::from_secs(5));
        let alive = dir.join("alive.txt").exists();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Err("Stopped.".to_string()));
        assert!(!alive, "the helper was ended with it");
    }

    #[test]
    fn a_hand_off_idle_past_its_window_is_ended_and_an_error() {
        let dir = fresh_dir("idle");
        let pr = hands_off(&dir, "cmd /c \"ping -n 12 127.0.0.1 >nul & echo alive>alive.txt\"", "sleep 10; echo alive > alive.txt");
        let began = Instant::now();
        let res = run_waiting(&dir, &pr, 3, &|| false, &|_, _| {});
        let took = began.elapsed();
        std::thread::sleep(std::time::Duration::from_secs(9));
        let alive = dir.join("alive.txt").exists();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res.unwrap_err().lines().next(), Some(HANDOFF_UNFINISHED));
        assert!(took < std::time::Duration::from_secs(8), "given up on once idle: {took:?}");
        assert!(!alive, "the idle helper was ended");
    }

    #[test]
    fn a_hand_off_that_only_uses_the_cpu_is_still_working() {
        let dir = fresh_dir("busy");
        // The step ends only once the busy program has started (started.txt, or a minute at
        // most), so the 4 second idle window times its work and not how long a busy Windows
        // machine takes to start PowerShell.
        #[cfg(windows)]
        let mut pr = step_named(&dir, "handoff.bat", concat!(
            "@echo off\r\n",
            "echo handing off\r\n",
            "start \"\" /b powershell -NoProfile -Command \"Set-Content started.txt x; $e=(Get-Date).AddSeconds(7); while((Get-Date) -lt $e){}; Set-Content built.txt built\"\r\n",
            "set n=0\r\n",
            ":wait\r\n",
            "if exist started.txt exit /b 0\r\n",
            "set /a n+=1\r\n",
            "if %n% geq 60 exit /b 0\r\n",
            "ping -n 2 127.0.0.1 >nul\r\n",
            "goto wait\r\n",
        ));
        #[cfg(not(windows))]
        let mut pr = step_named(&dir, "handoff.sh", concat!(
            "#!/bin/sh\n",
            "echo \"handing off\"\n",
            "( touch started.txt; e=$(( $(date +%s) + 7 )); while [ $(date +%s) -lt $e ]; do :; done; echo built > built.txt ) &\n",
            "n=0; while [ ! -e started.txt ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done\n",
            "exit 0\n",
        ));
        pr.done = vec![dir.join("built.txt").to_string_lossy().to_string()];
        let res = run_waiting(&dir, &pr, 4, &|| false, &|_, _| {});
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(res, Ok(()));
    }

    #[test]
    fn a_proc_stat_line_gives_its_cpu_time_when_in_the_group() {
        let stat = "4242 (my (odd) prog) S 1 4200 4200 0 -1 4194304 100 0 0 0 30 12 0 0 20 0 1 0 100 0 0";
        assert_eq!(stat_cpu_in_group(stat, 4200), Some(42));
        assert_eq!(stat_cpu_in_group(stat, 4201), None);
    }

    /// A builder that prints nothing (started with no output, like `pythonw`) but keeps using the
    /// CPU is waited for well past SILENT_FOR. Once it stops using the CPU, the hand-off's own check
    /// gives up on it after HANDOFF_IDLE_FOR, not the hour.
    #[test]
    fn a_quiet_handoff_using_the_cpu_outlasts_the_hour() {
        let start = Instant::now();
        // Its last line was printed when it handed off.
        let heard = start;
        let cpu = std::cell::Cell::new(0u64);
        let mut h = Handoff::new(0, start);
        let mut t = std::time::Duration::ZERO;
        while t < SILENT_FOR * 3 {
            t += CPU_EVERY;
            cpu.set(cpu.get() + 1);
            let now = start + t;
            h.look(now, &|| cpu.get(), heard);
            assert!(h.idle_for(now) <= HANDOFF_IDLE_FOR, "busy at {t:?}");
            assert_eq!(step_given_up(false, true, t), None, "kept at {t:?}");
        }
        let busy_until = t;
        while h.idle_for(start + t) <= HANDOFF_IDLE_FOR {
            t += CPU_EVERY;
            h.look(start + t, &|| cpu.get(), heard);
            assert_eq!(step_given_up(false, true, t), None);
        }
        assert!(t - busy_until <= HANDOFF_IDLE_FOR + CPU_EVERY, "idle after {:?}", t - busy_until);
        // Cancel still ends a hand-off.
        assert_eq!(step_given_up(true, true, t), Some("Stopped."));
    }

    /// A step that hasn't handed off is given up on once it has printed nothing for SILENT_FOR.
    #[test]
    fn a_step_silent_for_an_hour_is_given_up_on() {
        let second = std::time::Duration::from_secs(1);
        assert_eq!(step_given_up(false, false, SILENT_FOR - second), None);
        assert_eq!(step_given_up(false, false, SILENT_FOR + second), Some("Its setup step stopped answering: it printed nothing for an hour."));
        assert_eq!(step_given_up(true, false, second), Some("Stopped."));
    }

    /// A make that has waited for its compiler runs: their time (cutime 70, cstime 8) counts, so the
    /// group's total doesn't drop when a compiler run ends.
    #[test]
    fn a_proc_stat_line_counts_the_children_it_waited_for() {
        let stat = "4242 (make) S 1 4200 4200 0 -1 4194304 100 0 0 0 30 12 70 8 20 0 1 0 100 0 0";
        assert_eq!(stat_cpu_in_group(stat, 4200), Some(120));
    }

    #[test]
    fn a_ps_time_is_read_as_hundredths() {
        assert_eq!(ps_hundredths("0:00.03"), 3);
        assert_eq!(ps_hundredths("2:03.45"), 12345);
        assert_eq!(ps_hundredths("1-00:00:01"), 8640100);
    }

    /// A setup step that writes down what it was given: its temp folder (and whether it was
    /// there), the launcher's names and one of its own from prepare.env.
    fn tattler(dir: &Path) -> profile::Prepare {
        #[cfg(windows)]
        // The redirection first: `echo 1>rl.txt` would be read as sending handle 1 to the file.
        let (name, script) = ("tattle.bat", "@echo off\r\n>temp.txt echo %TEMP%\r\n>tmp.txt echo %TMP%\r\nif exist \"%TEMP%\" >exists.txt echo yes\r\n>rl.txt echo %RECOMPLAUNCHER%\r\n>data.txt echo %RECOMPLAUNCHER_DATA%\r\n>cache.txt echo %BUILD_CACHE%\r\n");
        #[cfg(not(windows))]
        let (name, script) = ("tattle.sh", "#!/bin/sh\necho \"$TMPDIR\" > temp.txt\necho \"$TMP\" > tmp.txt\ntest -d \"$TMPDIR\" && echo yes > exists.txt\necho \"$RECOMPLAUNCHER\" > rl.txt\necho \"$RECOMPLAUNCHER_DATA\" > data.txt\necho \"$BUILD_CACHE\" > cache.txt\n");
        std::fs::write(dir.join(name), script).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir.join(name), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        profile::Prepare {
            program: vec![name.into()],
            env: BTreeMap::from([("BUILD_CACHE".to_string(), "{data}/cache".to_string()), ("TEMP".to_string(), "not-this".to_string())]),
            ..Default::default()
        }
    }

    fn said(dir: &Path, file: &str) -> PathBuf {
        PathBuf::from(std::fs::read_to_string(dir.join(file)).unwrap().trim())
    }

    /// A step that prints a progress line and 15 numbered lines, then fails with code 1.
    #[cfg(unix)]
    fn talker(dir: &Path) -> profile::Prepare {
        use std::os::unix::fs::PermissionsExt;
        let script = "#!/bin/sh\necho 'progress 0.5 Checking'\nfor i in $(seq 1 15); do echo \"line $i\"; done\nexit 1\n";
        std::fs::write(dir.join("talk.sh"), script).unwrap();
        std::fs::set_permissions(dir.join("talk.sh"), std::fs::Permissions::from_mode(0o755)).unwrap();
        profile::Prepare { program: vec!["talk.sh".into()], ..Default::default() }
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_step_shows_its_last_lines_and_its_full_log_keeps_every_line() {
        let dir = std::env::temp_dir().join(format!("rl-prep-talk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let pr = talker(&dir);
        let log = setup_output_file(&dir, "talker").unwrap();
        let e = run_prepare(&pr, &dir, Some(&dir), &[], &|_, _| {}, &|| false, &|| {}, Some(&log)).unwrap_err();
        let full = std::fs::read_to_string(setup_output_path(&dir, "talker")).unwrap();
        assert_eq!(e.lines().next(), Some("Its setup step stopped with code 1."));
        assert_eq!(e.lines().nth(1), Some("line 6"));
        assert_eq!(e.lines().last(), Some("line 15"));
        assert_eq!(full.lines().count(), 16, "the progress line and all 15 lines");
        assert_eq!(full.lines().next(), Some("progress 0.5 Checking"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Every line the reader gets from what a step printed, as it would come out of its pipe.
    fn lines_read(printed: &[u8]) -> Vec<String> {
        let (tx, rx) = std::sync::mpsc::channel();
        send_lines(printed, tx);
        rx.try_iter().collect()
    }

    #[test]
    fn a_line_that_isnt_utf8_doesnt_stop_the_reading() {
        // "Готово" in Windows-1251, as a step on a Russian Windows prints it.
        let printed = b"progress 0.5 \xc3\xee\xf2\xee\xe2\xee\r\nprogress 0.9 Next\nlast";
        let lines = lines_read(printed);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[1..], ["progress 0.9 Next", "last"]);
    }

    /// A step that prints a line in Latin-1, then more than a pipe holds, then fails with its own
    /// code 1: the failure is what shows its last lines, and its code is its own, not a broken pipe's.
    #[cfg(unix)]
    #[test]
    fn a_step_that_prints_a_line_that_isnt_utf8_runs_to_its_own_end() {
        let dir = std::env::temp_dir().join(format!("rl-prep-latin1-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let pr = step_named(&dir, "latin1.sh", "#!/bin/sh\nprintf 'Caf\\351 ready\\n'\nseq 1 20000\necho 'the end'\nexit 1\n");
        let e = run_prepare(&pr, &dir, Some(&dir), &[], &|_, _| {}, &|| false, &|| {}, None).unwrap_err();
        assert_eq!(e.lines().next(), Some("Its setup step stopped with code 1."));
        assert_eq!(e.lines().last(), Some("the end"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Set Up Again whose step can't start (its program missing): the last build isn't marked
    /// as cut short, so the game still plays.
    #[test]
    fn a_step_that_cant_start_leaves_the_build_unmarked() {
        let dir = std::env::temp_dir().join(format!("rl-prep-nostart-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let pr = profile::Prepare { program: vec!["missing-builder".into()], ..Default::default() };
        let marked = std::cell::Cell::new(0);
        let res = run_prepare(&pr, &dir, Some(&dir), &[], &|_, _| {}, &|| false, &|| marked.set(marked.get() + 1), None);
        assert!(res.is_err());
        assert_eq!(marked.get(), 0, "nothing was written");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A step that starts is marked once, as it starts.
    #[test]
    fn a_step_that_starts_marks_the_build() {
        let dir = std::env::temp_dir().join(format!("rl-prep-marks-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let pr = tattler(&dir);
        let marked = std::cell::Cell::new(0);
        run_prepare(&pr, &dir, Some(&dir), &[], &|_, _| {}, &|| false, &|| marked.set(marked.get() + 1), None).unwrap();
        assert_eq!(marked.get(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_setup_step_gets_its_own_temp_folder_and_the_data_folder() {
        let dir = std::env::temp_dir().join(format!("rl-prep-env-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let pr = tattler(&dir);
        run_prepare(&pr, &dir, Some(&dir), &[], &|_, _| {}, &|| false, &|| {}, None).unwrap();
        let temp = dir.join(setup_temp::FOLDER);
        assert_eq!(said(&dir, "temp.txt"), temp);
        assert_eq!(said(&dir, "tmp.txt"), temp);
        assert_eq!(said(&dir, "exists.txt"), PathBuf::from("yes"));
        assert!(!temp.exists(), "the temp folder is gone after the run");
        assert_eq!(said(&dir, "rl.txt"), PathBuf::from("1"));
        assert_eq!(said(&dir, "data.txt"), dir.join("recompdata"));
        assert!(dir.join("recompdata").is_dir());
        assert_eq!(said(&dir, "cache.txt"), dir.join("recompdata").join("cache"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_temp_folder_the_launcher_didnt_make_stops_setup_untouched() {
        let dir = std::env::temp_dir().join(format!("rl-prep-theirs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(setup_temp::FOLDER)).unwrap();
        std::fs::write(dir.join(setup_temp::FOLDER).join("release.txt"), b"theirs").unwrap();
        let pr = tattler(&dir);
        let e = run_prepare(&pr, &dir, Some(&dir), &[], &|_, _| {}, &|| false, &|| {}, None).unwrap_err();
        assert_eq!(e, setup_temp::NOT_OURS);
        assert!(!dir.join("temp.txt").exists(), "the step didn't run");
        assert!(dir.join(setup_temp::FOLDER).join("release.txt").is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A step that prints `lines` and exits with `code`.
    fn sayer(dir: &Path, lines: &[&str], code: i32) -> profile::Prepare {
        #[cfg(windows)]
        let (name, script) = ("say.bat", format!("@echo off\r\n{}exit /b {code}\r\n", lines.iter().map(|l| format!("echo {l}\r\n")).collect::<String>()));
        #[cfg(not(windows))]
        let (name, script) = ("say.sh", format!("#!/bin/sh\n{}exit {code}\n", lines.iter().map(|l| format!("echo '{l}'\n")).collect::<String>()));
        std::fs::write(dir.join(name), script).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir.join(name), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        profile::Prepare { program: vec![name.into()], ..Default::default() }
    }

    #[cfg(windows)]
    #[test]
    fn a_setup_program_smart_app_control_blocked_is_named() {
        let blocked = std::io::Error::from_raw_os_error(4551);
        assert_eq!(setup_spawn_error(&blocked, Path::new(r"C:\Games\Fable III\prepare.exe")), "SETUP_UNSIGNED|prepare.exe");
    }

    #[cfg(windows)]
    #[test]
    fn a_setup_program_an_app_control_policy_blocked_is_named() {
        let blocked = std::io::Error::from_raw_os_error(4556);
        assert_eq!(setup_spawn_error(&blocked, Path::new(r"C:\Games\Fable III\prepare.exe")), "SETUP_UNSIGNED|prepare.exe");
    }

    #[test]
    fn a_setup_program_windows_security_blocked_is_named() {
        let blocked = std::io::Error::from_raw_os_error(225);
        assert_eq!(setup_spawn_error(&blocked, Path::new("prepare.exe")), "SETUP_BLOCKED");
    }

    #[test]
    fn a_setup_program_that_does_not_start_otherwise_gives_the_system_words() {
        let other = std::io::Error::new(std::io::ErrorKind::Other, "no");
        assert_eq!(setup_spawn_error(&other, Path::new("prepare.exe")), "Couldn't run its setup program: no");
    }

    #[test]
    fn a_setup_program_windows_blocked_is_told_apart_from_other_failures() {
        assert!(setup_blocked("SETUP_BLOCKED"));
        assert!(setup_blocked("SETUP_UNSIGNED|prepare.exe"));
        assert!(!setup_blocked("Couldn't run its setup program: no"));
    }

    #[test]
    fn a_step_that_says_an_input_is_wrong_and_fails_names_it() {
        let dir = std::env::temp_dir().join(format!("rl-prep-wrong-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let pr = sayer(&dir, &["Reading the firmware", "wrong-input firmware No .nca files in that folder."], 2);
        let e = run_prepare(&pr, &dir, None, &[], &|_, _| {}, &|| false, &|| {}, None).unwrap_err();
        let (first, failed) = e.split_once('\n').unwrap();
        assert_eq!(first, "WRONG_INPUT|firmware|No .nca files in that folder.");
        assert_eq!(failed, "Its setup step stopped with code 2.\nReading the firmware", "the line itself isn't one of the last lines shown");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_step_that_says_an_input_is_wrong_but_works_is_fine() {
        let dir = std::env::temp_dir().join(format!("rl-prep-wrong-ok-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let pr = sayer(&dir, &["wrong-input firmware Not that one."], 0);
        assert!(run_prepare(&pr, &dir, None, &[], &|_, _| {}, &|| false, &|| {}, None).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_wrong_input_counts_only_for_a_file_the_player_picks() {
        let p: profile::Profile = serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "base", "label": "Your game", "formats": [{ "type": "file" }] },
            { "id": "firmware", "label": "Firmware folder", "role": "other", "formats": [{ "type": "folder" }] },
            { "id": "keys", "label": "prod.keys", "role": "key", "formats": [{ "type": "file", "extensions": ["keys"] }] },
            { "id": "common", "label": "Wii U common key", "role": "key", "shared": "wiiu.common-key" }
        ]})).unwrap();
        let failed = "Its setup step stopped with code 1.\nNope";
        assert_eq!(super::named_wrong(super::wrong_input("firmware", "Empty.", failed), &p), format!("WRONG_INPUT|firmware|Empty.\n{failed}"));
        // Switch keys are a file picked for this game too.
        assert_eq!(super::named_wrong(super::wrong_input("keys", "Not prod.keys.", failed), &p), format!("WRONG_INPUT|keys|Not prod.keys.\n{failed}"));
        // The copy is the box on the setup screen.
        assert_eq!(super::named_wrong(super::wrong_input("base", "Not an NSP.", failed), &p), format!("WRONG_INPUT|game|Not an NSP.\n{failed}"));
        // Unknown ids, and a shared key (not this game's own file), read as any failure.
        assert_eq!(super::named_wrong(super::wrong_input("typo", "x", failed), &p), failed);
        assert_eq!(super::named_wrong(super::wrong_input("common", "x", failed), &p), failed);
        assert_eq!(super::named_wrong(failed.to_string(), &p), failed);
    }

    /// The profile the refusal tests share: the copy (`base`), its update placed in a folder of the
    /// game's, a non-main input named `game`, and a shared key.
    fn refusing_profile() -> profile::Profile {
        serde_json::from_value(serde_json::json!({ "inputs": [
            { "id": "base", "label": "Your game", "formats": [{ "type": "folder" }] },
            { "id": "update", "label": "Update", "role": "update", "optional": true, "into": "patch", "name": "eboot.bin", "formats": [{ "type": "file" }] },
            { "id": "game", "label": "Its menu data", "role": "other", "optional": true, "formats": [{ "type": "file" }] },
            { "id": "common", "label": "Wii U common key", "role": "key", "shared": "wiiu.common-key" }
        ]})).unwrap()
    }

    /// Forgets what the step refused, as setup_work does with what the step printed, for a run
    /// started under `window` (window_of when it began).
    fn refuse(rid: &str, window: Option<u64>, p: &profile::Profile, input: &str, placed: &BTreeMap<String, Vec<PathBuf>>) {
        let step_said = super::wrong_input(input, "Not that one.", "Stopped.");
        let said = super::named_wrong(step_said.clone(), p);
        super::forget_refused(rid, window, &step_said, &said, placed);
    }

    /// An Easy Setup window opened for the game: the window a run started now belongs to.
    fn open_window(rid: &str) -> Option<u64> {
        super::window_opened(rid);
        super::window_of(rid)
    }

    #[test]
    fn a_refused_add_on_leaves_the_window_picks() {
        let rid = "refused-add-on-test";
        let window = open_window(rid);
        super::pend(rid, "update", Some(PathBuf::from("/roms/CUSA00242-patch/eboot.bin")));
        refuse(rid, window, &refusing_profile(), "update", &BTreeMap::new());
        let g = super::with_pending(rid, super::Installed::default());
        super::window_closed(rid);
        assert!(!g.setup_inputs.contains_key("update"));
    }

    #[test]
    fn a_refused_copy_leaves_the_window_picks_under_its_own_id() {
        let rid = "refused-copy-test";
        let window = open_window(rid);
        let mut kept = super::Installed::default();
        kept.setup_inputs.insert("base".into(), PathBuf::from("/roms/CUSA00242"));
        refuse(rid, window, &refusing_profile(), "base", &BTreeMap::new());
        let cleared = super::cleared_in_window(rid);
        let g = super::with_pending(rid, kept);
        super::window_closed(rid);
        assert_eq!(cleared, vec!["base".to_string()]);
        assert!(!g.setup_inputs.contains_key("base"));
    }

    /// A manifest written with the older `game` block has its copy as the input `game` (lift_game),
    /// so the `wrong-input game` its step prints is the copy's own id.
    #[test]
    fn a_refused_copy_of_a_game_block_manifest_leaves_the_window_picks() {
        let mut p: profile::Profile = serde_json::from_value(serde_json::json!({ "game": { "label": "Your game", "kind": "folder" } })).unwrap();
        p.lift_game();
        let rid = "refused-game-block-test";
        let window = open_window(rid);
        let mut kept = super::Installed::default();
        kept.setup_inputs.insert("game".into(), PathBuf::from("/roms/CUSA00242"));
        refuse(rid, window, &p, "game", &BTreeMap::new());
        let g = super::with_pending(rid, kept);
        super::window_closed(rid);
        assert!(!g.setup_inputs.contains_key("game"));
    }

    #[test]
    fn a_refused_input_named_game_that_isnt_the_copy_leaves_only_itself() {
        let rid = "refused-named-game-test";
        let window = open_window(rid);
        let mut kept = super::Installed::default();
        kept.setup_inputs.insert("base".into(), PathBuf::from("/roms/Game"));
        kept.setup_inputs.insert("game".into(), PathBuf::from("/roms/menu.bin"));
        refuse(rid, window, &refusing_profile(), "game", &BTreeMap::new());
        let g = super::with_pending(rid, kept);
        super::window_closed(rid);
        assert!(!g.setup_inputs.contains_key("game"));
        assert_eq!(g.setup_inputs.get("base"), Some(&PathBuf::from("/roms/Game")));
    }

    /// The game as it was set up before: an update kept by a setup that worked.
    fn kept_with_update() -> super::Installed {
        let mut kept = super::Installed::default();
        kept.setup_inputs.insert("update".into(), PathBuf::from("/roms/CUSA00242-patch/eboot.bin"));
        kept
    }

    /// Set Up pressed in the window, which stays open: the refused update leaves its picks, so the
    /// row is empty and asks for another file.
    #[test]
    fn a_refusal_in_the_open_window_empties_its_row() {
        let rid = "refused-foreground-test";
        let window = open_window(rid);
        super::pend(rid, "update", Some(PathBuf::from("/roms/wrong/eboot.bin")));
        refuse(rid, window, &refusing_profile(), "update", &BTreeMap::new());
        let shown = super::with_pending(rid, kept_with_update());
        super::window_closed(rid);
        assert!(!shown.setup_inputs.contains_key("update"));
    }

    /// Minimized mid-run: the window's picks go (setup_end) and the run goes on. Its refusal leaves
    /// nothing behind, so the next setup (a build after an update, Play) keeps the update it had.
    #[test]
    fn a_refusal_after_the_window_was_minimized_leaves_the_kept_update() {
        let rid = "refused-minimized-test";
        let window = open_window(rid);
        super::pend(rid, "update", Some(PathBuf::from("/roms/wrong/eboot.bin")));
        super::window_closed(rid);
        refuse(rid, window, &refusing_profile(), "update", &BTreeMap::new());
        let next = super::with_pending(rid, kept_with_update());
        assert_eq!(next.setup_inputs.get("update"), kept_with_update().setup_inputs.get("update"));
    }

    /// A run reads the open window's picks with that window's number, and none once it's closed.
    #[test]
    fn a_run_takes_the_open_windows_picks_with_its_number() {
        let rid = "window-picks-test";
        let window = open_window(rid);
        super::pend(rid, "update", Some(PathBuf::from("/roms/wrong/eboot.bin")));
        let (taken, g) = super::window_picks(rid, super::Installed::default());
        super::window_closed(rid);
        let (after, _) = super::window_picks(rid, super::Installed::default());
        assert_eq!(taken, window);
        assert_eq!(g.setup_inputs.get("update"), Some(&PathBuf::from("/roms/wrong/eboot.bin")));
        assert_eq!(after, None);
    }

    /// Minimized, then Easy Setup opened again while the run goes on: that's a new window, and the
    /// run's refusal doesn't write into its picks.
    #[test]
    fn a_refusal_leaves_a_window_opened_after_the_run_began_alone() {
        let rid = "refused-reopened-test";
        let window = open_window(rid);
        super::window_closed(rid);
        open_window(rid);
        refuse(rid, window, &refusing_profile(), "update", &BTreeMap::new());
        let cleared = super::cleared_in_window(rid);
        super::window_closed(rid);
        assert!(cleared.is_empty());
    }

    /// Minimized, then opened again (setupModal and tvSetup call setup_begin), then Set Up: the
    /// run belongs to the window it started under, so its refusal empties the row there.
    #[test]
    fn a_refusal_in_a_window_opened_again_after_a_minimize_empties_its_row() {
        let rid = "refused-restored-test";
        open_window(rid);
        super::window_closed(rid);
        let window = open_window(rid);
        super::pend(rid, "update", Some(PathBuf::from("/roms/wrong/eboot.bin")));
        refuse(rid, window, &refusing_profile(), "update", &BTreeMap::new());
        let shown = super::with_pending(rid, kept_with_update());
        super::window_closed(rid);
        assert!(!shown.setup_inputs.contains_key("update"));
    }

    /// A setup started with no Easy Setup window (a build after an update) has no picks to clear.
    #[test]
    fn a_refusal_without_a_window_leaves_the_kept_update() {
        let rid = "refused-no-window-test";
        refuse(rid, None, &refusing_profile(), "update", &BTreeMap::new());
        let next = super::with_pending(rid, kept_with_update());
        assert_eq!(next.setup_inputs.get("update"), kept_with_update().setup_inputs.get("update"));
    }

    #[test]
    fn a_shared_key_named_by_the_step_stays() {
        let rid = "refused-shared-key-test";
        let window = open_window(rid);
        refuse(rid, window, &refusing_profile(), "common", &BTreeMap::new());
        let cleared = super::cleared_in_window(rid);
        super::window_closed(rid);
        assert!(cleared.is_empty());
    }

    /// Taken out of the game's folder whatever window there is: the next setup puts in the file
    /// the game keeps.
    #[test]
    fn a_refused_update_placed_in_the_game_folder_is_taken_out_and_its_own_file_stays() {
        let d = std::env::temp_dir().join(format!("rl-refused-placed-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("dl")).unwrap();
        std::fs::write(d.join("dl/eboot.bin"), b"the game, not its update").unwrap();
        let p = refusing_profile();
        let g = super::Installed { path: d.join("inst"), setup_inputs: [("update".to_string(), d.join("dl/eboot.bin"))].into(), ..Default::default() };
        let placed = super::place_others(&p, &g).unwrap();
        assert!(d.join("inst/patch/eboot.bin").is_file());
        let rid = "refused-placed-test";
        refuse(rid, None, &p, "update", &placed);
        let in_place = p.inputs.iter().find(|i| i.id == "update").unwrap().in_place(&g.path);
        let source_kept = d.join("dl/eboot.bin").is_file();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(in_place, None, "no longer read as already in place");
        assert!(source_kept, "the player's own file is untouched");
    }
}

#[cfg(test)]
mod set_up_marks_tests {
    use super::*;

    /// A recomp with two games, each built from its own file.
    fn two_games() -> (profile::Profile, Vec<games::Game>) {
        let whole: profile::Profile = serde_json::from_value(serde_json::json!({
            "prepare": { "program": ["Builder.exe"] },
            "start": { "program": ["Game.exe"] },
            "inputs": [
                { "id": "a", "label": "Game A", "role": "game", "formats": [{ "type": "file" }] },
                { "id": "b", "label": "Game B", "role": "game", "formats": [{ "type": "file" }] }
            ]
        })).unwrap();
        let all: Vec<games::Game> = serde_json::from_value(serde_json::json!([
            { "id": "ga", "name": "A", "inputs": ["a"] }, { "id": "gb", "name": "B", "inputs": ["b"] }
        ])).unwrap();
        (whole, all)
    }

    fn status(p: &profile::Profile, g: &Installed, sub: &str, dir: &Path) -> setup_state::Status {
        let rows = inputs::rows(p, g, dir).unwrap();
        setup_state::of(&setup_state::Facts { profile: p, game: g, rows: &rows, set_up: mark_of(g, Some(sub)), cut: cut_of(g, Some(sub)), own_program: false, skipped: false })
    }

    #[test]
    fn one_game_of_several_keeps_its_own_setup_through_the_others() {
        let dir = std::env::temp_dir().join(format!("recomp-marks-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (whole, all) = two_games();
        let file = dir.join("a.bin");
        std::fs::write(&file, b"a").unwrap();
        let mut g = Installed { path: dir.clone(), tag: "v1".into(), ..Default::default() };
        g.setup_inputs.insert("a".into(), file);
        g.games.entry("ga".into()).or_default().set_up = "v1".into();
        let mut a = whole.clone();
        games::scope(&mut a, &all[0], &all);
        assert!(status(&a, &g, "ga", &dir).ready);
        // Game B isn't set up: its own file is asked for.
        let mut b = whole.clone();
        games::scope(&mut b, &all[1], &all);
        assert!(!status(&b, &g, "gb", &dir).ready);
        // A new release builds game A again.
        let newer = Installed { tag: "v2".into(), ..g.clone() };
        let s = status(&a, &newer, "ga", &dir);
        assert_eq!((s.reason, s.changed), ("rebuild", true));
        let _ = std::fs::remove_dir_all(&dir);
    }


    /// A game in two editions, each built from its own copy, both reading one shared file.
    fn two_editions() -> (profile::Profile, Vec<games::Game>) {
        let whole: profile::Profile = serde_json::from_value(serde_json::json!({
            "prepare": { "program": ["Builder.exe"], "done": ["{install}/built"] },
            "start": { "program": ["Game.exe"] },
            "inputs": [
                { "id": "sw", "label": "Switch copy", "role": "game", "formats": [{ "type": "file" }] },
                { "id": "ps", "label": "PS4 copy", "role": "game", "formats": [{ "type": "file" }] },
                { "id": "key", "label": "Shared key", "role": "other", "formats": [{ "type": "file" }] }
            ]
        })).unwrap();
        let all = games::of(Some(&serde_json::json!([
            { "id": "switch", "name": "Switch", "console": "switch", "inputs": ["sw", "key"] },
            { "id": "ps4", "name": "PS4", "console": "ps4", "inputs": ["ps", "key"], "edition_of": "switch" }
        ])), &Value::Null);
        (whole, all)
    }

    fn edition_status(p: &profile::Profile, g: &Installed, sub: &str, dir: &Path) -> setup_state::Status {
        let rows = inputs::rows(p, g, dir).unwrap();
        let (set_up, cut) = marks_of(g, Some(sub), true);
        setup_state::of(&setup_state::Facts { profile: p, game: g, rows: &rows, set_up, cut, own_program: false, skipped: false })
    }

    /// Change Edition: the Switch edition was set up (and the release's whole setup mark is there
    /// too, and its build's done file), then the player switched to PS4. Switch isn't set up any
    /// more, and PS4 isn't either until its own setup: neither goes by the release's mark.
    #[test]
    fn an_edition_switched_away_from_is_not_set_up_and_the_new_one_needs_its_own_setup() {
        let dir = std::env::temp_dir().join(format!("recomp-editions-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (whole, all) = two_editions();
        let (sw, key) = (dir.join("switch.bin"), dir.join("key.bin"));
        std::fs::write(&sw, b"s").unwrap();
        std::fs::write(&key, b"k").unwrap();
        std::fs::write(dir.join("built"), b"done").unwrap();
        let mut g = Installed { id: "nsd3".into(), path: dir.clone(), tag: "v1".into(), set_up: "v1".into(), ..Default::default() };
        g.setup_inputs.insert("sw".into(), sw.clone());
        g.setup_inputs.insert("key".into(), key.clone());
        g.games.entry("switch".into()).or_default().set_up = "v1".into();
        let scoped = |i: usize| {
            let mut p = whole.clone();
            games::scope(&mut p, &all[i], &all);
            p
        };
        assert!(edition_status(&scoped(0), &g, "switch", &dir).ready);
        assert_eq!(edition_shown(&g, &all, "switch").as_deref(), Some("switch"));
        // PS4 never set up: the release's mark doesn't make it so.
        assert!(!edition_status(&scoped(1), &g, "ps4", &dir).ready);
        let moved = drop_editions(&mut g, &all, "ps4");
        g.editions.insert("switch".into(), "ps4".into());
        assert_eq!(edition_shown(&g, &all, "switch").as_deref(), Some("ps4"));
        let s = edition_status(&scoped(0), &g, "switch", &dir);
        assert!(!s.ready);
        assert_eq!(s.reason, "copy");
        assert!(!edition_status(&scoped(1), &g, "ps4", &dir).ready);
        // The link to the Switch copy went, the shared key's stays. The Switch copy sat inside the
        // game folder, where nothing would find it any more and an uninstall would delete it: it's
        // out in Game Copies, as an uninstall would have put it.
        assert!(g.setup_inputs.get("sw").is_none() && g.setup_inputs.get("key") == Some(&key));
        assert!(!sw.exists() && key.exists());
        assert_eq!(moved.len(), 1);
        assert!(moved[0].is_file() && !library::inside(&moved[0], &dir));
        assert_eq!(moved[0].file_name(), sw.file_name());
        let _ = std::fs::remove_dir_all(moved[0].parent().unwrap());
        // A game of several that isn't an edition still goes by the release's mark.
        assert_eq!(marks_of(&g, Some("switch"), false).0, "v1");
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// A dropped edition's copy outside the game folder: only the link goes, the file stays put.
    #[test]
    fn a_dropped_editions_copy_outside_the_game_folder_stays_where_it_is() {
        let base = std::env::temp_dir().join(format!("recomp-editions-out-{}", std::process::id()));
        let (game, mine) = (base.join("game"), base.join("mine"));
        std::fs::create_dir_all(&game).unwrap();
        std::fs::create_dir_all(&mine).unwrap();
        let sw = mine.join("switch.bin");
        std::fs::write(&sw, b"s").unwrap();
        let (_, all) = two_editions();
        let mut g = Installed { id: "nsd3".into(), path: game.clone(), ..Default::default() };
        g.setup_inputs.insert("sw".into(), sw.clone());
        assert!(drop_editions(&mut g, &all, "ps4").is_empty());
        assert!(g.setup_inputs.get("sw").is_none() && sw.is_file());
        let _ = std::fs::remove_dir_all(&base);
    }
    /// Play by the release's own id (a shortcut or link from before it had editions): the edition
    /// played, else the first. A pack's own id stays the pack's.
    #[test]
    fn a_release_that_is_one_game_plays_its_edition_by_its_own_id() {
        let (_, all) = two_editions();
        let mut g = Installed { id: "nsd3".into(), ..Default::default() };
        assert_eq!(edition_to_play("nsd3", &g, &all).as_deref(), Some("nsd3--switch"));
        g.editions.insert("switch".into(), "ps4".into());
        assert_eq!(edition_to_play("nsd3", &g, &all).as_deref(), Some("nsd3--ps4"));
        let mut pack = all.clone();
        pack.push(games::Game { id: "two".into(), name: "Two".into(), ..Default::default() });
        assert_eq!(edition_to_play("nsd3", &g, &pack), None);
        assert_eq!(edition_to_play("nsd3", &g, &[]), None);
    }
    #[test]
    fn a_game_of_several_without_its_own_mark_goes_by_the_recomps() {
        let g = Installed { set_up: "v1".into(), ..Default::default() };
        assert_eq!(mark_of(&g, Some("ga")), "v1");
        let mut own = g.clone();
        own.games.entry("ga".into()).or_default().set_up = "v0".into();
        assert_eq!(mark_of(&own, Some("ga")), "v0");
        assert_eq!(mark_of(&own, None), "v1");
    }

    /// The whole recomp's build was cut short, then game A was built on its own and that worked:
    /// A plays, and B (no build of its own) still builds again.
    #[test]
    fn a_game_of_several_built_after_the_recomps_cut_build_plays() {
        let mut g = Installed { set_up: "v1".into(), build_cut: true, ..Default::default() };
        let a = g.games.entry("ga".into()).or_default();
        a.set_up = "v1".into();
        a.build_cut = false;
        assert!(!cut_of(&g, Some("ga")));
        assert!(cut_of(&g, Some("gb")));
        assert!(cut_of(&g, None));
    }

    /// Game A's own build cut short before it had one that worked: A builds again, the recomp's
    /// other games don't.
    #[test]
    fn a_game_of_several_cut_short_on_its_first_own_build_builds_again() {
        let mut g = Installed { set_up: "v1".into(), ..Default::default() };
        g.games.entry("ga".into()).or_default().build_cut = true;
        assert!(cut_of(&g, Some("ga")));
        assert!(!cut_of(&g, Some("gb")));
    }

    #[test]
    fn a_setup_from_an_older_launcher_counts_when_it_was_current() {
        let (whole, _) = two_games();
        let dir = std::env::temp_dir();
        let g = Installed { path: dir.clone(), ..Default::default() };
        let set = library::SetupUpgrade { inputs_ready: true, ..Default::default() };
        assert_eq!(old_setup(&whole, &g, &set), Some(true));
        // Not set up then: nothing now.
        assert_eq!(old_setup(&whole, &g, &library::SetupUpgrade::default()), None);
        // Built with another prepare.version than the manifest has: set up, and due a build then, so
        // now too (in the Finish the Update window).
        let mut bumped = whole.clone();
        bumped.prepare.as_mut().unwrap().version = "2".into();
        assert_eq!(old_setup(&bumped, &g, &set), Some(false));
        let marked = Installed { tag: "v1".into(), set_up: SET_UP_BEFORE.into(), ..g.clone() };
        assert_ne!(marked.set_up, marked.tag);
    }
}

#[cfg(test)]
mod copy_listing_tests {
    use super::*;

    #[test]
    fn a_copy_the_player_added_goes_by_the_listings_id() {
        let cat = serde_json::json!({ "apps": [
            { "id": "hopper", "repo": "dev/Hopper-Recomp", "origin": "x360" },
            { "id": "racer", "repo": "dev/SkyRacer", "title_id": "4D5307E6" }
        ]});
        // A fork of the listing's repo: the same name, another owner, another case.
        assert_eq!(listing_for_copy(&cat, "someone/hopper-recomp", || None), Some(("hopper".to_string(), "repo name")));
        assert_eq!(listing_for_copy(&cat, "https://github.com/someone/Hopper-Recomp.git", || None).map(|x| x.0).as_deref(), Some("hopper"));
        // Another repo of the developer's: its disc's title id.
        assert_eq!(listing_for_copy(&cat, "dev/racer-builds", || Some("4d5307e6".into())), Some(("racer".to_string(), "title id")));
        assert_eq!(listing_for_copy(&cat, "dev/unrelated", || Some("11111111".into())), None);
        assert_eq!(listing_for_copy(&cat, "dev/unrelated", || None), None);
    }
}

#[cfg(test)]
mod easy_skip_tests {
    use super::*;

    #[test]
    fn easy_setup_is_skipped_for_one_game_or_for_all_of_them() {
        assert!(!easy_skipped(&json!({}), "hopper"));
        assert!(!easy_skipped(&Value::Null, "hopper"));
        let one = json!({ "easy_skip": ["hopper"] });
        assert!(easy_skipped(&one, "hopper"));
        assert!(!easy_skipped(&one, "skyracer"));
        assert!(easy_skipped(&json!({ "easy_skip_all": true }), "skyracer"));
        assert!(!easy_skipped(&json!({ "easy_skip_all": false, "easy_skip": [] }), "skyracer"));
        // A game renamed in the catalog keeps its choice: the list follows the new id.
        let mut ui = json!({ "easy_skip": ["hopper"] });
        rename_id(&mut ui, "hopper", "hopper-2");
        assert!(easy_skipped(&ui, "hopper-2"));
    }

    #[test]
    fn a_game_installed_under_the_settings_switch_keeps_skipping() {
        let mut ui = json!({ "easy_skip_all": true });
        assert!(fresh_install_skips(&mut ui, "hopper"));
    }

    #[test]
    fn a_game_installed_without_a_skip_gets_easy_setup() {
        let mut ui = json!({ "easy_skip_all": false, "easy_skip": ["skyracer"] });
        assert!(!fresh_install_skips(&mut ui, "hopper"));
    }

    #[test]
    fn a_ticked_game_skips_and_leaves_the_list() {
        let mut ui = json!({ "easy_skip": ["hopper"] });
        assert!(fresh_install_skips(&mut ui, "hopper"));
        assert!(!easy_skipped(&ui, "hopper"));
    }
}

#[cfg(test)]
mod beta54_tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-b54-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_disc_image_unpacked_into_the_game_is_spare_unless_something_else_uses_it() {
        let d = tmp("spare");
        let install = d.join("games/hopper");
        std::fs::create_dir_all(install.join("data")).unwrap();
        std::fs::write(install.join("data/default.xex"), b"x").unwrap();
        let iso = d.join("dumps/Hopper.iso");
        std::fs::create_dir_all(iso.parent().unwrap()).unwrap();
        std::fs::write(&iso, vec![0u8; 2048]).unwrap();
        let p: profile::Profile = serde_json::from_value(serde_json::json!({ "format": 1, "start": { "program": ["hopper.exe"] }, "inputs": [{ "id": "game", "label": "Your disc", "formats": [{ "type": "folder" }, { "type": "file" }], "into": "data", "extract": "xdvdfs", "contains": ["default.xex"] }] })).unwrap();
        let mut g = Installed { id: "hopper".into(), path: install.clone(), ..Default::default() };
        g.setup_inputs.insert("game".into(), install.join("data"));
        g.unpacked_from.insert("game".into(), iso.clone());
        let spare = spare_copy(&g, &p, std::slice::from_ref(&g)).expect("unpacked, so the image isn't read anymore");
        assert_eq!((spare.why, spare.size, spare.path.clone()), ("unpacked", 2048, iso.clone()));
        // Another game set up with the same image keeps it.
        let mut other = Installed { id: "skyracer".into(), path: d.join("games/skyracer"), ..Default::default() };
        other.setup_inputs.insert("game".into(), iso.clone());
        assert!(spare_copy(&g, &p, &[g.clone(), other]).is_none());
        // Not unpacked (its files aren't in the game's folder): the game still reads the image.
        std::fs::remove_file(install.join("data/default.xex")).unwrap();
        assert!(spare_copy(&g, &p, std::slice::from_ref(&g)).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_same_game_already_in_the_new_place_is_recognized() {
        let d = tmp("same");
        let from = d.join("a/hopper");
        let to = d.join("b/hopper");
        for dir in [&from, &to] {
            std::fs::create_dir_all(dir.join("bin")).unwrap();
            std::fs::write(dir.join("bin/hopper.exe"), b"x").unwrap();
        }
        let mut g = Installed { id: "hopper".into(), path: from.clone(), exe: Some(PathBuf::from("bin/hopper.exe")), ..Default::default() };
        assert!(holds_same_game(&g, &to));
        // Another game's files there aren't this one.
        std::fs::remove_file(to.join("bin/hopper.exe")).unwrap();
        std::fs::write(to.join("bin/skyracer.exe"), b"x").unwrap();
        assert!(!holds_same_game(&g, &to));
        // No program known: everything at the top of its folder is there too.
        g.exe = None;
        assert!(holds_same_game(&g, &to), "bin is in both");
        std::fs::write(from.join("readme.txt"), b"x").unwrap();
        assert!(!holds_same_game(&g, &to));
        assert!(!holds_same_game(&g, &from), "its own folder isn't another place");
        std::fs::remove_file(from.join("readme.txt")).unwrap();
        std::fs::create_dir_all(from.join(swap::FOLDER).join("old")).unwrap();
        assert!(holds_same_game(&g, &to), "old files an update set aside aren't the game's");
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[cfg(test)]
mod saved_soon_tests {
    use super::*;

    fn cat(apps: Value) -> Value {
        json!({ "apps": apps })
    }

    #[test]
    fn coming_soon_ids_leave_out_the_players_own() {
        let c = cat(json!([{ "id": "a", "soon": true }, { "id": "b" }, { "id": "c", "soon": true, "custom": true }]));
        assert_eq!(soon_ids(&c), vec!["a".to_string()]);
    }

    #[test]
    fn a_saved_game_that_came_out_is_told_about() {
        let c = cat(json!([{ "id": "a" }, { "id": "b", "soon": true }]));
        let saved = vec!["a".to_string(), "b".to_string()];
        let was = vec!["a".to_string(), "b".to_string()];
        assert_eq!(saved_out_now(&c, &saved, &was), vec!["a".to_string()]);
    }

    #[test]
    fn only_saved_games_that_were_coming_soon_are_told_about() {
        let c = cat(json!([{ "id": "a" }, { "id": "b" }]));
        // b was never Coming Soon, and c wasn't saved.
        assert!(saved_out_now(&c, &["b".to_string()], &["a".to_string()]).is_empty());
        assert!(saved_out_now(&c, &[], &["a".to_string()]).is_empty());
    }

    #[test]
    fn a_saved_game_that_left_the_catalog_is_not_out() {
        let c = cat(json!([{ "id": "b", "soon": true }]));
        assert!(saved_out_now(&c, &["a".to_string()], &["a".to_string()]).is_empty());
    }

    #[test]
    fn nothing_is_told_before_a_catalog_was_seen() {
        let c = cat(json!([{ "id": "a" }]));
        assert!(saved_out_now(&c, &["a".to_string()], &[]).is_empty());
    }
}

#[cfg(test)]
mod new_listings_tests {
    use super::*;

    fn ids(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn only_ids_never_seen_are_new() {
        let mut seen = ids(&["a", "b"]);
        assert_eq!(new_listings(&json!({}), &mut seen, &ids(&["a", "b", "c"])), ids(&["c"]));
        assert_eq!(seen, ids(&["a", "b", "c"]));
    }

    #[test]
    fn a_listing_that_left_the_catalog_and_came_back_is_not_new() {
        let mut seen = ids(&["a", "b"]);
        assert!(new_listings(&json!({}), &mut seen, &ids(&["a"])).is_empty());
        assert!(new_listings(&json!({}), &mut seen, &ids(&["a", "b"])).is_empty(), "b was seen before it left");
    }

    #[test]
    fn a_listing_that_moved_to_a_new_id_is_not_new() {
        let c = json!({ "replaced": { "old": "moved", "never-seen": "other" } });
        let mut seen = ids(&["old"]);
        assert_eq!(new_listings(&c, &mut seen, &ids(&["moved", "other"])), ids(&["other"]));
        assert!(seen.contains(&"moved".to_string()));
    }

    #[test]
    fn several_new_recomps_for_owned_games_are_one_notification() {
        let (a, b, c) = (json!({ "id": "a", "name": "A Recomp", "game": "A" }), json!({ "id": "b", "name": "B" }), json!({ "id": "c", "name": "C" }));
        assert!(owned_news(&[]).is_none());
        let (title, body) = owned_news(&[&a]).unwrap();
        assert_eq!((title.as_str(), body.as_str()), ("New recomp for a game you own", "A Recomp is out, and you already have A."));
        let (title, body) = owned_news(&[&a, &b, &c]).unwrap();
        assert_eq!((title.as_str(), body.as_str()), ("3 new recomps for games you own", "A Recomp and 2 more are out."));
    }
}

#[cfg(test)]
mod whole_check_tests {
    use super::*;

    fn crc_of(bytes: &[u8]) -> String {
        let mut h = crc32fast::Hasher::new();
        h.update(bytes);
        format!("{:08x}", h.finalize())
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-whole-check-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_cue_copy_is_read_through_its_data_track_not_the_cue() {
        let d = scratch("cue");
        let cue = d.join("game.cue");
        let data = d.join("game (Track 1).bin");
        let music = d.join("game (Track 2).bin");
        std::fs::write(&cue, "FILE \"game (Track 1).bin\" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\nFILE \"game (Track 2).bin\" BINARY\n  TRACK 02 AUDIO\n    INDEX 01 00:00:00\n").unwrap();
        std::fs::write(&data, b"the disc's data").unwrap();
        std::fs::write(&music, b"the music").unwrap();

        let files = whole_files(&cue).unwrap();
        assert_eq!(files, vec![data.clone()]);
        let total = whole_size(&files);
        let (crc, read) = hash_whole(&files, &ReadPart { label: String::new(), before: 0, all: total }, total, "", &|_| {}, &|| false).unwrap();
        assert_eq!((crc.as_str(), read), (crc_of(b"the disc's data").as_str(), total));
        assert_ne!(crc, crc_of(&std::fs::read(&cue).unwrap()), "the .cue itself isn't hashed");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_gdi_copy_reads_its_data_tracks_in_disc_order_and_leaves_the_audio_out() {
        let d = scratch("gdi");
        let gdi = d.join("game.gdi");
        let low = d.join("track01.bin");
        let audio = d.join("track02.raw");
        let high = d.join("track03.bin");
        std::fs::write(&gdi, "3\n1 0 4 2352 track01.bin 0\n2 450 0 2352 track02.raw 0\n3 45000 4 2352 track03.bin 0\n").unwrap();
        std::fs::write(&low, b"low density data").unwrap();
        std::fs::write(&audio, b"music, not data").unwrap();
        std::fs::write(&high, b"high density data").unwrap();

        let files = whole_files(&gdi).unwrap();
        assert_eq!(files, vec![low.clone(), high.clone()]);
        let total = whole_size(&files);
        let (crc, read) = hash_whole(&files, &ReadPart { label: String::new(), before: 0, all: total }, total, "", &|_| {}, &|| false).unwrap();
        let mut both = std::fs::read(&low).unwrap();
        both.extend(std::fs::read(&high).unwrap());
        assert_eq!((crc, read), (crc_of(&both), total));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_disc_image_is_read_as_its_own_file() {
        let d = scratch("iso");
        let iso = d.join("game.iso");
        std::fs::write(&iso, b"disc image bytes").unwrap();
        assert_eq!(whole_files(&iso), Some(vec![iso.clone()]));
        let total = whole_size(&[iso.clone()]);
        let (crc, read) = hash_whole(&[iso.clone()], &ReadPart { label: String::new(), before: 0, all: total }, total, "", &|_| {}, &|| false).unwrap();
        assert_eq!((crc.as_str(), read), (crc_of(b"disc image bytes").as_str(), total));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_cue_without_its_track_has_nothing_to_read() {
        let d = scratch("gone");
        let cue = d.join("game.cue");
        std::fs::write(&cue, "FILE \"missing.bin\" BINARY\n  TRACK 01 MODE1/2352\n    INDEX 01 00:00:00\n").unwrap();
        assert_eq!(whole_files(&cue), None);
        assert_eq!(roms::data_files(&cue), Vec::<PathBuf>::new());
        let _ = std::fs::remove_dir_all(&d);
    }
}
