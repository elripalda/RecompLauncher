//! Mods, one click: the recomps that have a Thunderstore community (Zelda 64: Recompiled,
//! Banjo: Recompiled and others like them) list their mods on the game's page. Installing puts the
//! mod's files (.nrm, texture packs, and the library for this system) in the game's mods folder and
//! remembers them, so they can be taken out again.

use crate::gamebanana::Loader;
use crate::profile::Profile;
use crate::Error;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Where a game's mods come from and how it reads them.
#[derive(Debug, Clone, PartialEq)]
pub struct Source {
    /// The Thunderstore community, as in thunderstore.io/c/<community>. Empty for none.
    pub community: String,
    /// The game's id on GameBanana. 0 for none.
    pub gamebanana: u64,
    pub loader: Loader,
}

/// What a game's recomplauncher.json says in `mods`. None when it names no mod store, or says
/// something this launcher doesn't know.
pub fn source(p: &Profile) -> Option<Source> {
    let m = p.mods.as_ref()?;
    // A loader this launcher can't read isn't a missing one: the mods would go in as nrm.
    if m.get("loader").is_some_and(|l| !l.is_string()) {
        return None;
    }
    let s = |k: &str| m.get(k).and_then(Value::as_str).unwrap_or("");
    let (data, user) = (s("data"), s("user"));
    // The mods folder is in its data folder, or the file names it (`folders.mods`). A named one that
    // has an `if` may not be there yet, so it isn't enough on its own.
    let named = p.folders.get("mods").is_some_and(|places| places.iter().any(|x| x.when.is_empty()));
    let data_ok = ok_name(data) || (data.is_empty() && named);
    let loader = match s("loader") {
        "nrm" | "" if data_ok => Loader::Nrm { data: data.into() },
        "otr" => Loader::Otr,
        "hmm" if ok_name(user) => Loader::Hmm { user: user.into() },
        // Plain folders have no usual place to go, so the file has to name one. A `starts_with` that
        // can't be read counts as left out, as the developer tools say (devtools.rs).
        "folder" if named => Loader::Folder { starts_with: starts_with(m).unwrap_or_default() },
        _ => return None,
    };
    // What's installed from Thunderstore is .nrm mods.
    let takes_nrm = matches!(loader, Loader::Nrm { .. });
    // The stores sit in their own `stores`, by name: a new store never shares a key with a setting.
    let store = |k: &str| m.get("stores").and_then(|st| st.get(k));
    let community = store("thunderstore").and_then(Value::as_str).filter(|c| takes_nrm && ok_name(c)).unwrap_or("").to_string();
    let gamebanana = store("gamebanana").and_then(Value::as_u64).filter(|_| !s("loader").is_empty()).unwrap_or(0);
    if community.is_empty() && gamebanana == 0 {
        return None;
    }
    Some(Source { community, gamebanana, loader })
}

/// The folder a game's mods go in: the one its file names (`folders.mods`), else where games that
/// read mods this way keep them. None when neither says.
pub fn folder(p: &Profile, loader: &Loader, install: &Path, exe_dir: &Path) -> Option<PathBuf> {
    if let Some(dir) = p.folder("mods", install) {
        return Some(dir);
    }
    match loader {
        Loader::Nrm { data } if data.is_empty() => None,
        Loader::Nrm { data } => Some(mods_dir(install, data, p.prefix_user.as_deref())),
        Loader::Otr | Loader::Hmm { .. } => Some(exe_dir.join("mods")),
        Loader::Folder { .. } => None,
    }
}

/// The mods still in their folder: ones deleted by hand no longer count. `now`: where the game's
/// mods go now, when its file says.
pub fn still_there(recs: Vec<ModRec>, install: &Path, now: Option<&Path>, user: Option<&Path>) -> Vec<ModRec> {
    let here = |m: &ModRec| {
        let Some(dir) = m.home(install, now, user) else { return false };
        m.files.iter().any(|f| match f.strip_prefix("dir:") {
            Some(d) => dir.join(d).is_dir(),
            None => dir.join(f).is_file(),
        })
    };
    recs.into_iter().filter(here).collect()
}

/// The names a folder mod's files start with (`mods.starts_with`): empty when the file gives none.
/// Err says what's wrong with the list, for the developer tools. Plain names only: a name with a
/// slash or `..` in it would reach past the folder it's looked for in.
pub fn starts_with(m: &Value) -> Result<Vec<String>, String> {
    let Some(v) = m.get("starts_with") else { return Ok(vec![]) };
    let Some(list) = v.as_array().filter(|l| (1..=16).contains(&l.len())) else {
        // The developer tools' words, in English like the rest of them: not a text players see.
        return Err(String::from("It needs to be a list of 1 to 16 names."));
    };
    let names: Vec<&str> = list.iter().filter_map(Value::as_str).collect();
    let plain = |n: &&str| !n.trim().is_empty() && !n.contains(['/', '\\']) && *n != "." && *n != "..";
    let bad: Vec<String> = list.iter().filter(|x| x.as_str().filter(plain).is_none()).map(Value::to_string).collect();
    if !bad.is_empty() {
        return Err(format!("Not plain file or folder names: {}", bad.join(", ")));
    }
    Ok(names.into_iter().map(str::to_string).collect())
}

fn ok_name(s: &str) -> bool {
    !s.is_empty() && s.len() < 80 && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_ .".contains(c)) && !s.contains("..")
}

/// Where an N64: Recompiled game keeps its mods: beside it when it runs portable (portable.txt), else in
/// its data folder: the prefix's, for a Windows one on Linux (`user`, saves::prefix_user).
fn mods_dir(game: &Path, data: &str, user: Option<&Path>) -> PathBuf {
    if game.join("portable.txt").is_file() {
        return game.join("mods");
    }
    if user.is_some() {
        return crate::profile::path_in(&format!("{{local}}/{data}/mods"), game, user);
    }
    let base = if cfg!(windows) {
        dirs::data_local_dir()
    } else if cfg!(target_os = "macos") {
        dirs::data_dir()
    } else {
        dirs::config_dir()
    };
    base.unwrap_or_else(|| game.to_path_buf()).join(data).join("mods")
}

/// One mod from Thunderstore at the version to install, as the Thunderstore plugin described it.
/// The window passes the mod and each one it needs; `url` is checked against the plugin's sites
/// before anything downloads.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pkg {
    /// Owner-Name, the package's id.
    pub full: String,
    pub name: String,
    pub version: String,
    pub url: String,
    #[serde(default)]
    pub icon: String,
    /// Owner-Name of the mods it needs.
    #[serde(default)]
    pub deps: Vec<String>,
}

/// The most packages one Thunderstore install takes: the mod and the ones it needs.
pub const MAX_PKGS: usize = 100;

/// The biggest Thunderstore zip the launcher takes. It's held in memory while it unpacks, so this
/// is well under the 8 GiB a GameBanana file may be (that one goes to disk).
pub const MAX_ZIP: u64 = 1 << 30;

/// A Thunderstore package id as the store writes it, Owner-Name, letters, numbers and underscores
/// only. The id becomes the mod's record, so a plugin's "gb:7" mustn't pass for a GameBanana one.
pub fn ts_name_ok(s: &str) -> bool {
    let Some((owner, name)) = s.split_once('-') else { return false };
    let part_ok = |p: &str| !p.is_empty() && p.len() <= 128 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    part_ok(owner) && part_ok(name)
}

/// What the window sent for one install, checked before anything downloads: not too many packages,
/// and every id, and every id they need, a Thunderstore one.
pub fn pkgs_ok(full: &str, pkgs: &[Pkg]) -> Result<(), Error> {
    if pkgs.len() > MAX_PKGS {
        return Err(Error::Msg("That mod needs too many others to install from here.".into()));
    }
    let named_ok = |p: &Pkg| ts_name_ok(&p.full) && p.deps.iter().all(|d| ts_name_ok(d));
    if !ts_name_ok(full) || !pkgs.iter().all(named_ok) {
        return Err(Error::Msg("That isn't a Thunderstore mod.".into()));
    }
    Ok(())
}

/// A mod the launcher installed.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModRec {
    pub full: String,
    pub name: String,
    pub version: String,
    /// The files it put in the mods folder (names only).
    pub files: Vec<String>,
    /// Put in because another mod needed it.
    #[serde(default)]
    pub dep: bool,
    /// The folder it went in, as a template (`{install}/mods`, `{local}/Zelda64Recompiled/mods`), so
    /// it's still found after the game moves or starts keeping its mods somewhere else. Empty in
    /// records from before this was kept: those are where the game's mods go now.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub place: String,
    /// How the game reads it (gamebanana::Loader). Kept as written: one this launcher doesn't know,
    /// from a newer one, must not make the whole library unreadable. Null for Thunderstore mods.
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub loader: Value,
    /// The store's small picture of it, for the Mods tab. The address only: the window shows a plain
    /// file icon when it can't load (offline, or a record from before this was kept).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub icon: String,
    /// The installed mods that need it (their `full`). Empty for a mod the player picked.
    #[serde(default, rename = "for", skip_serializing_if = "Vec::is_empty")]
    pub needed_by: Vec<String>,
    /// GameBanana: when the installed file went up on the mod's page (Unix seconds). A file added
    /// later is an update. 0 for Thunderstore, and for records from before this was kept: those show
    /// no update until they're installed again.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub added: u64,
}

fn is_zero(n: &u64) -> bool {
    *n == 0
}

impl ModRec {
    /// It's in only because another mod needs it. Records from before `for` was kept only say `dep`.
    pub fn needed(&self) -> bool {
        !self.needed_by.is_empty() || self.dep
    }
    /// The folder it's in, for the game in `install`. `now`: where the game's mods go now.
    pub fn folder(&self, install: &Path, now: &Path, user: Option<&Path>) -> PathBuf {
        if self.place.is_empty() {
            return now.to_path_buf();
        }
        crate::saves::resolve(&self.place, install, user)
    }

    /// `folder`, for a game whose file may no longer say where its mods go. None: nothing says.
    pub fn home(&self, install: &Path, now: Option<&Path>, user: Option<&Path>) -> Option<PathBuf> {
        if self.place.is_empty() {
            return now.map(Path::to_path_buf);
        }
        Some(self.folder(install, install, user))
    }

    /// Whether a mod in `place` shares this one's folder. One that doesn't say counts as sharing it,
    /// so a file both might use is never taken out.
    pub fn shares(&self, place: &str) -> bool {
        self.place.is_empty() || place.is_empty() || self.place == place
    }

    /// What to take out once this mod was installed again as `files` in `place`: the files the new
    /// copy doesn't have, or all of them when the new copy went in another folder.
    pub fn leftovers(&self, files: &[String], place: &str) -> Vec<String> {
        let same = self.shares(place);
        self.files.iter().filter(|f| !same || !has(files, f)).cloned().collect()
    }
}

/// Whether `list` has the file `name`. Windows and macOS take `Cool.nrm` and `cool.nrm` for the same
/// file, so there an update that only changes the case replaced the old one. On Linux they're two.
pub fn has(list: &[String], name: &str) -> bool {
    has_name(list, name, cfg!(any(windows, target_os = "macos")))
}

fn has_name(list: &[String], name: &str, any_case: bool) -> bool {
    if !any_case {
        return list.iter().any(|f| f == name);
    }
    let low = name.to_lowercase();
    list.iter().any(|f| f.to_lowercase() == low)
}

/// A mods folder as a record keeps it. Empty when it's under none of the known places: a full path
/// would point at the wrong folder after a move.
pub fn place_of(dir: &Path, install: &Path, user: Option<&Path>) -> String {
    let t = crate::saves::templatize(dir, install, user);
    if t.starts_with('{') { t } else { String::new() }
}

/// The files of a mod's zip that go in the mods folder: mods, texture packs, and the native
/// library for this system. Anything else (readme, icon, manifest) stays out.
fn wanted(name: &str) -> bool {
    let n = name.to_lowercase();
    let lib = if cfg!(windows) {
        ".dll"
    } else if cfg!(target_os = "macos") {
        ".dylib"
    } else {
        ".so"
    };
    n.ends_with(".nrm") || n.ends_with(".rtz") || n.ends_with(lib)
}

/// Put downloaded mod zips' files in the mods folder: the names from each zip, in the same order.
/// Every zip is unpacked beside the folder first, then all their files move in together. When a step
/// fails, the mods folder is as it was, older copies' files included: an update that needs a mod
/// that can't go in leaves the mod updated nowhere. `theirs`: the files it may not replace.
fn unpack_all(zips: &[&[u8]], mods: &Path, theirs: &[String]) -> Result<Vec<Vec<String>>, Error> {
    std::fs::create_dir_all(mods)?;
    let staged = staging_for(mods);
    let lists: Result<Vec<Vec<String>>, Error> = zips.iter().map(|b| stage_zip(b, &staged)).collect();
    let done = lists.and_then(|l| {
        let names = each_once(&l);
        not_taken(&names, mods, |f| has(theirs, f))?;
        swap_in(&staged, mods, &names).map(|_| l)
    });
    done_with(&staged);
    done
}

/// An error when a file that's about to go in the mods folder is there already and `another` says it's
/// not this mod's to replace.
pub fn not_taken(names: &[String], mods: &Path, another: impl Fn(&str) -> bool) -> Result<(), Error> {
    match names.iter().find(|f| mods.join(f).exists() && another(f)) {
        Some(f) => Err(Error::Msg(format!("{f} is already in the game's mods folder, from another mod. Take that one out first."))),
        None => Ok(()),
    }
}

/// The names in all the lists, each once (two mods can carry the same file). Once also in another
/// case where the system sees one file: two moves of it would take the first one's file for the old one.
fn each_once(lists: &[Vec<String>]) -> Vec<String> {
    let mut all: Vec<String> = vec![];
    for n in lists.iter().flatten() {
        if !has(&all, n) {
            all.push(n.clone());
        }
    }
    all
}

/// The mod's files from the zip, written to `staged`. Their names, or an error when it has none the
/// game reads.
fn stage_zip(zip_bytes: &[u8], staged: &Path) -> Result<Vec<String>, Error> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)).map_err(|e| Error::Msg(format!("Couldn't open the mod: {e}")))?;
    std::fs::create_dir_all(staged)?;
    let mut names: Vec<String> = vec![];
    for i in 0..z.len() {
        let mut e = z.by_index(i).map_err(|e| Error::Msg(format!("Couldn't read the mod: {e}")))?;
        if e.is_dir() {
            continue;
        }
        let Some(name) = e.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())) else { continue };
        if !wanted(&name) {
            continue;
        }
        let mut out = std::fs::File::create(staged.join(&name)).map_err(|e| crate::defender_msg(e, &name))?;
        std::io::copy(&mut e, &mut out).map_err(|e| crate::defender_msg(e, &name))?;
        if !has(&names, &name) {
            names.push(name);
        }
    }
    if names.is_empty() {
        return Err(Error::Msg("This mod has no files the game reads by itself. Its page says how to set it up.".into()));
    }
    Ok(names)
}

/// A folder for a mod's new files, beside `mods` so they move in on the same drive. Not inside it:
/// the game reads what's in there. Beside the folder the mods really are in, when `mods` links to
/// one on another drive.
pub fn staging_for(mods: &Path) -> PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let name = format!("{STAGING}{}-{n}", std::process::id());
    let real = std::fs::canonicalize(mods).unwrap_or_else(|_| mods.to_path_buf());
    let beside = real.parent().unwrap_or(&real).to_path_buf();
    sweep_staging(&beside);
    let at = beside.join(name);
    IN_USE.lock().unwrap().push(at.clone());
    at
}

/// The staging folders an install is using right now: the sweep leaves only those alone, so one
/// kept after a failed put-back is tried again on the next install, without a restart.
static IN_USE: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());

const STAGING: &str = ".rl-mod-new-";

/// Staging folders no install is using: left when the launcher closed or crashed in the middle of
/// one, or kept because an old file couldn't go back. What they had moved is put back first; one
/// whose old files still can't go back stays for the next install.
fn sweep_staging(beside: &Path) {
    let busy = IN_USE.lock().unwrap().clone();
    let Ok(rd) = std::fs::read_dir(beside) else { return };
    for e in rd.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if !n.starts_with(STAGING) || busy.contains(&e.path()) {
            continue;
        }
        if !put_back(&e.path()) {
            continue;
        }
        crate::trail::note(format!("Mods: put back and took out {n}, left by an install that stopped partway"));
        let _ = std::fs::remove_dir_all(e.path());
    }
}

/// Moves the files named from `staged` into `mods`, each replacing the one of the same name. A
/// name written `dir:<folder>` is a mod's folder, and replaces only a folder. When one can't go in,
/// the ones already in are put back as they were, so the folder never holds a mix of an older copy
/// and a newer one.
pub fn swap_in(staged: &Path, mods: &Path, names: &[String]) -> Result<(), Error> {
    std::fs::create_dir_all(staged.join(OLD))?;
    // What to put back if this stops partway, also when the launcher closes in the middle: the next
    // install reads it (sweep_staging). Gone once every file is in, or all are back as they were.
    std::fs::write(staged.join(TARGET), mods.to_string_lossy().as_bytes())?;
    std::fs::write(staged.join(NAMES), names.join("\n"))?;
    for n in names {
        let (name, dir) = entry(n);
        let moved = keep_old(mods, &staged.join(OLD), name, dir).and_then(|_| std::fs::rename(staged.join(name), mods.join(name)));
        if let Err(e) = moved {
            if put_back(staged) {
                let _ = std::fs::remove_file(staged.join(NAMES));
            }
            return Err(crate::defender_msg(e, name));
        }
    }
    let _ = std::fs::remove_file(staged.join(NAMES));
    Ok(())
}

/// The staging folder, once its files are in or back: kept while it still holds an old file that
/// couldn't go back, so the next install tries again (sweep_staging).
pub fn done_with(staged: &Path) {
    IN_USE.lock().unwrap().retain(|p| p != staged);
    if staged.join(NAMES).exists() {
        crate::trail::note(format!("Mods: kept {} to put the old files back later", staged.display()));
        return;
    }
    let _ = std::fs::remove_dir_all(staged);
}

const OLD: &str = ".old";
const TARGET: &str = ".target";
const NAMES: &str = ".names";

/// A name in a swap, as the name in `mods` and whether it's a mod's folder (`dir:<folder>`).
fn entry(n: &str) -> (&str, bool) {
    n.strip_prefix("dir:").map_or((n, false), |d| (d, true))
}

/// Whether `p` is a folder when `dir`, else a file. Only the same kind is replaced or put back: a
/// folder of the player's where a mod's file goes stays theirs, and that file can't go in.
fn is_kind(p: &Path, dir: bool) -> bool {
    if dir { p.is_dir() } else { p.is_file() }
}

/// The file (or folder) a new one is about to replace, moved aside to put back if a later one can't
/// go in. Moved, not copied: `old` is on the same drive, and a copy of a big pack would need its
/// size again in free space. The game isn't running (see folder_busy), so nothing misses it meanwhile.
fn keep_old(mods: &Path, old: &Path, name: &str, dir: bool) -> std::io::Result<()> {
    let at = mods.join(name);
    if is_kind(&at, dir) {
        std::fs::rename(&at, old.join(name))?;
    }
    Ok(())
}

/// Puts the mods folder named in `staged` back as it was before its swap: each old file returns,
/// and a new file that had none goes. A name the swap didn't reach is left alone (its new file is
/// still in `staged`). True when everything went back.
fn put_back(staged: &Path) -> bool {
    let (Ok(target), Ok(names)) = (std::fs::read_to_string(staged.join(TARGET)), std::fs::read_to_string(staged.join(NAMES))) else {
        return true; // it stopped before anything moved
    };
    let mods = PathBuf::from(target);
    let mut all = true;
    for n in names.lines().filter(|n| !n.is_empty()) {
        if let Err(e) = put_one_back(staged, &mods, n) {
            crate::trail::note(format!("Mods: couldn't put {n} back as it was ({e})"));
            all = false;
        }
    }
    all
}

/// The swap's two moves undone in reverse: the new file back to staging, then the old one back in.
/// Each step leaves the name as the swap had it before that move, so a put-back cut short is safe
/// to run again: an old file already back is never taken for a new one.
fn put_one_back(staged: &Path, mods: &Path, n: &str) -> std::io::Result<()> {
    let (name, dir) = entry(n);
    let new = staged.join(name);
    let moved_in = !new.exists() && is_kind(&mods.join(name), dir);
    if moved_in {
        std::fs::rename(mods.join(name), &new)?;
    }
    let was = staged.join(OLD).join(name);
    if is_kind(&was, dir) {
        return std::fs::rename(&was, mods.join(name));
    }
    Ok(())
}

/// A mod downloaded, not in the mods folder yet.
struct Fetched {
    pkg: Pkg,
    dep: bool,
    zip: Vec<u8>,
}

/// Download a mod and the mods it needs, before anything changes in the mods folder: when one of
/// them can't be downloaded, the mods stay as they were. `get` downloads one. Also says which mod needs which.
async fn fetch<F, Fut>(all: &[Pkg], full: &str, have: &[ModRec], place: &str, get: F) -> Result<(Vec<Fetched>, Vec<(String, String)>), Error>
where
    F: Fn(Pkg) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u8>, Error>>,
{
    let mut todo = vec![(full.to_string(), false)];
    let mut got: Vec<Fetched> = vec![];
    let mut needs: Vec<(String, String)> = vec![];
    while let Some((name, dep)) = todo.pop() {
        // One in a folder the game no longer reads is downloaded again, for the folder it reads now.
        let here = dep && have.iter().any(|m| m.full == name && m.shares(place));
        if here || got.iter().any(|g| g.pkg.full == name) {
            continue;
        }
        let Some(pkg) = all.iter().find(|p| p.full == name).cloned() else {
            if dep {
                continue; // a helper Thunderstore doesn't list for this game: skip it
            }
            return Err(Error::Msg("That mod isn't on Thunderstore anymore.".into()));
        };
        let zip = get(pkg.clone()).await?;
        todo.extend(pkg.deps.iter().map(|d| (d.clone(), true)));
        needs.extend(pkg.deps.iter().map(|d| (d.clone(), pkg.full.clone())));
        got.push(Fetched { pkg, dep, zip });
    }
    Ok((got, needs))
}

/// What an install put in, and what it left behind.
#[derive(Debug)]
pub struct Installed {
    pub recs: Vec<ModRec>,
    /// Which mod needs which: (the one needed, the one that needs it), for `link`.
    pub needs: Vec<(String, String)>,
    /// Files of the older copies that nothing uses anymore, by folder. They're taken out once the
    /// new records are saved, so a record never names files that are already gone.
    pub old: Vec<(PathBuf, Vec<String>)>,
}

/// Install a mod and the mods it needs in `dir`. `have`: the game's mods as they are now.
pub async fn install<F, Fut>(all: &[Pkg], full: &str, have: &[ModRec], dir: &Path, install: &Path, user: Option<&Path>, get: F) -> Result<Installed, Error>
where
    F: Fn(Pkg) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u8>, Error>>,
{
    // A needed mod whose files aren't in its folder is downloaded again, whatever its record says.
    let there = still_there(have.to_vec(), install, Some(dir), user);
    let (got, needs) = fetch(all, full, &there, &place_of(dir, install, user), get).await?;
    let (dir, install, user, have) = (dir.to_path_buf(), install.to_path_buf(), user.map(Path::to_path_buf), have.to_vec());
    let done = tokio::task::spawn_blocking(move || put_in(got, &dir, &install, user.as_deref(), &have)).await.map_err(|e| Error::Msg(e.to_string()))?;
    done.map(|d| Installed { needs, ..d })
}

/// After an install: each mod that's in because another needs it learns which ones do. One the
/// player picked stays theirs. `all`: the packages of this install, for records from before `for`
/// was kept. `fresh`: the mods this install put in for the first time, which no older mod needs.
pub fn link(list: &mut [ModRec], needs: &[(String, String)], all: &[Pkg], fresh: &[String]) {
    for (needed, by) in needs {
        let Some(i) = list.iter().position(|m| &m.full == needed && m.needed()) else { continue };
        // An old record doesn't say who needs it. Naming only the new mod would let removing that
        // one take it out from under an older mod, so the older ones are found first.
        if list[i].needed_by.is_empty() && !fresh.contains(needed) {
            let Some(known) = needers(list, needed, all) else { continue };
            list[i].needed_by = known;
        }
        if !list[i].needed_by.contains(by) {
            list[i].needed_by.push(by.clone());
        }
    }
}

/// The installed mods whose package needs `full`, by the store's list. None when an installed mod
/// isn't on that list at the version installed (the list says what its newest version needs):
/// then who needs it can't be known, and the record stays as it is (kept).
fn needers(list: &[ModRec], full: &str, all: &[Pkg]) -> Option<Vec<String>> {
    // GameBanana mods never need a Thunderstore one.
    let others = list.iter().filter(|m| m.full != full && !m.full.starts_with("gb:"));
    let listed = |m: &ModRec| all.iter().find(|p| p.full == m.full && p.version == m.version);
    let pkgs: Option<Vec<&Pkg>> = others.map(listed).collect();
    let needs_it = pkgs?.into_iter().filter(|p| p.deps.iter().any(|d| d == full));
    Some(needs_it.map(|p| p.full.clone()).collect())
}

/// The mods that come out when the player removes `full`: it, and each mod that was in only for
/// the ones coming out. One another installed mod still needs stays, and so does an old record
/// that doesn't say who needs it.
pub fn taken_out(list: &[ModRec], full: &str) -> Vec<String> {
    let mut out = vec![full.to_string()];
    loop {
        let more: Vec<String> = list
            .iter()
            .filter(|m| !out.contains(&m.full) && !m.needed_by.is_empty() && m.needed_by.iter().all(|b| out.contains(b)))
            .map(|m| m.full.clone())
            .collect();
        if more.is_empty() {
            return out;
        }
        out.extend(more);
    }
}

/// The records after `gone` came out: no mod is needed by one that's gone.
pub fn forget(list: &mut Vec<ModRec>, gone: &[String]) {
    list.retain(|m| !gone.contains(&m.full));
    for m in list.iter_mut() {
        m.needed_by.retain(|b| !gone.contains(b));
    }
}

fn put_in(got: Vec<Fetched>, dir: &Path, install: &Path, user: Option<&Path>, have: &[ModRec]) -> Result<Installed, Error> {
    let place = place_of(dir, install, user);
    let zips: Vec<&[u8]> = got.iter().map(|g| g.zip.as_slice()).collect();
    // Only a GameBanana mod's files stay. Thunderstore mods can carry the same file (a library two of
    // them need), and one the player copied in by hand is most often this mod itself.
    let gamebanana = |m: &&ModRec| m.full.starts_with("gb:") && m.shares(&place);
    let theirs: Vec<String> = have.iter().filter(gamebanana).flat_map(|m| m.files.clone()).collect();
    let lists = unpack_all(&zips, dir, &theirs)?;
    let mut recs: Vec<ModRec> = vec![];
    for (g, files) in got.into_iter().zip(lists) {
        // A new copy of an installed mod (an update) stays what it was: one the player picked stays
        // theirs, also when another mod needs it, and a needed one stays needed, by the same mods.
        // `link` adds the ones from this install.
        let was = have.iter().find(|m| m.full == g.pkg.full);
        let dep = was.map_or(g.dep, |m| m.needed());
        let needed_by = was.filter(|m| m.needed()).map(|m| m.needed_by.clone()).unwrap_or_default();
        recs.push(ModRec { full: g.pkg.full, name: g.pkg.name, version: g.pkg.version, files, dep, place: place.clone(), loader: Value::Null, icon: g.pkg.icon, needed_by, added: 0 });
    }
    let gone = recs.iter().filter_map(|r| left_by(r, &recs, have));
    let old = gone.map(|(was, files)| (was.folder(install, dir, user), files)).collect();
    Ok(Installed { recs, needs: vec![], old })
}

/// The older copy of `new`, and the files it leaves behind: none another mod uses.
fn left_by<'a>(new: &ModRec, recs: &[ModRec], have: &'a [ModRec]) -> Option<(&'a ModRec, Vec<String>)> {
    let was = have.iter().find(|m| m.full == new.full)?;
    let mut used = used_by_others(have, &new.full, &was.place);
    used.extend(used_by_others(recs, &new.full, &was.place));
    let gone: Vec<String> = was.leftovers(&new.files, &new.place).into_iter().filter(|f| !has(&used, f)).collect();
    (!gone.is_empty()).then_some((was, gone))
}

/// The files the other mods in `list` use in the folder `place`.
pub fn used_by_others(list: &[ModRec], full: &str, place: &str) -> Vec<String> {
    list.iter().filter(|m| m.full != full && m.shares(place)).flat_map(|m| m.files.clone()).collect()
}

/// Take a mod's files out of the mods folder.
pub fn remove(mods: &Path, files: &[String]) -> bool {
    let ours: Vec<&String> = files.iter().filter(|f| ok_file(f)).collect();
    for f in &ours {
        let _ = std::fs::remove_file(mods.join(f));
    }
    // False when one is still there (in use, say), so a mod that needs another isn't left without it.
    ours.iter().all(|f| !mods.join(f).exists())
}

fn ok_file(f: &str) -> bool {
    !f.is_empty() && !f.contains('/') && !f.contains('\\') && f != "." && f != ".."
}

/// Mods in the folder the launcher didn't put there (added by hand).
pub fn others(mods: &Path, known: &[ModRec]) -> Vec<String> {
    let mine: Vec<String> = known.iter().flat_map(|m| m.files.clone()).collect();
    let mut out: Vec<String> = std::fs::read_dir(mods)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| (n.to_lowercase().ends_with(".nrm") || n.to_lowercase().ends_with(".rtz")) && !has(&mine, n))
        .collect();
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn rec(place: &str, files: &[&str]) -> ModRec {
        ModRec { full: "gb:1".into(), name: "Cool".into(), version: "1".into(), files: files.iter().map(|f| f.to_string()).collect(), dep: false, place: place.into(), loader: Value::Null, icon: String::new(), needed_by: vec![], added: 0 }
    }

    #[test]
    fn a_record_without_a_place_is_where_mods_go_now() {
        let old: ModRec = serde_json::from_str(r#"{"full":"gb:1","name":"Cool","version":"1","files":["a.o2r"]}"#).unwrap();
        assert_eq!(old.folder(Path::new("/games/x"), Path::new("/games/x/mods"), None), Path::new("/games/x/mods"));
    }

    #[test]
    fn a_place_follows_the_game_when_it_moves() {
        let (from, to) = (std::env::temp_dir().join("rl-a"), std::env::temp_dir().join("rl-b"));
        let r = rec(&place_of(&from.join("bin").join("mods"), &from, None), &["a.o2r"]);
        assert_eq!(r.place, "{install}/bin/mods");
        assert_eq!(r.folder(&to, &to.join("elsewhere"), None), to.join("bin").join("mods"));
    }

    #[test]
    fn a_data_folder_place_comes_back_the_same() {
        let install = std::env::temp_dir().join("rl-a");
        let dir = mods_dir(&install, "Zelda64Recompiled", None);
        let r = rec(&place_of(&dir, &install, None), &["a.nrm"]);
        assert!(r.place.starts_with('{'), "{}", r.place);
        assert_eq!(r.folder(&install, Path::new("/other"), None), dir);
    }

    #[test]
    fn installing_again_leaves_only_the_old_files_behind() {
        let files = vec!["b.o2r".to_string()];
        assert_eq!(rec("{install}/mods", &["a.o2r", "b.o2r"]).leftovers(&files, "{install}/mods"), vec!["a.o2r"]);
        assert_eq!(rec("", &["a.o2r", "b.o2r"]).leftovers(&files, "{install}/mods"), vec!["a.o2r"]);
    }

    #[test]
    fn installing_again_in_another_folder_leaves_the_whole_old_copy_behind() {
        let files = vec!["b.o2r".to_string()];
        assert_eq!(rec("{install}/mods", &["a.o2r", "b.o2r"]).leftovers(&files, "{data}/mods"), vec!["a.o2r", "b.o2r"]);
    }

    #[test]
    fn unpacks_only_mod_files() {
        let mut buf = std::io::Cursor::new(vec![]);
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let o = zip::write::SimpleFileOptions::default();
            for n in ["manifest.json", "icon.png", "mods/cool.nrm", "pack.rtz", "../evil.nrm"] {
                z.start_file(n, o).unwrap();
                z.write_all(b"x").unwrap();
            }
            z.finish().unwrap();
        }
        let d = std::env::temp_dir().join(format!("rl-mods-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let mut got = unpack_all(&[buf.get_ref()], &d, &[]).unwrap().concat();
        got.sort();
        assert_eq!(got, vec!["cool.nrm", "pack.rtz"]);
        assert!(d.join("cool.nrm").is_file());
        assert_eq!(others(&d, &[]), vec!["cool.nrm", "pack.rtz"]);
        remove(&d, &got);
        assert!(!d.join("cool.nrm").exists());
    }

    fn pkg(name: &str, version: &str, deps: &[&str]) -> Pkg {
        let deps = deps.iter().map(|d| d.to_string()).collect();
        Pkg { full: name.into(), name: name.into(), version: version.into(), url: String::new(), icon: String::new(), deps }
    }

    #[test]
    fn a_thunderstore_id_is_owner_dash_name() {
        assert!(ts_name_ok("Owner_1-Some_Mod"));
    }

    #[test]
    fn a_gamebanana_key_is_not_a_thunderstore_id() {
        assert!(!ts_name_ok("gb:123"));
    }

    #[test]
    fn a_thunderstore_id_with_a_path_in_it_is_refused() {
        assert!(!ts_name_ok("Owner-../x"));
    }

    #[test]
    fn an_install_with_too_many_packages_is_refused() {
        let pkgs: Vec<Pkg> = (0..=MAX_PKGS).map(|i| pkg(&format!("A-M{i}"), "1.0.0", &[])).collect();
        assert!(pkgs_ok("A-M0", &pkgs).is_err());
    }

    #[test]
    fn an_install_whose_package_needs_a_bad_id_is_refused() {
        assert!(pkgs_ok("A-Cool", &[pkg("A-Cool", "1.0.0", &["gb:7"])]).is_err());
    }

    #[test]
    fn an_install_of_good_ids_is_taken() {
        assert!(pkgs_ok("A-Cool", &[pkg("A-Cool", "1.0.0", &["B-Lib"]), pkg("B-Lib", "2.0.0", &[])]).is_ok());
    }

    fn zip_of(files: &[&str]) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
        for f in files {
            z.start_file(*f, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(b"new").unwrap();
        }
        z.finish().unwrap().into_inner()
    }

    /// A game folder with version 1 of A-Cool in it (cool-1.nrm), and its record.
    fn with_cool(name: &str) -> (PathBuf, PathBuf, ModRec) {
        let game = std::env::temp_dir().join(format!("rl-mods-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&game);
        let dir = game.join("mods");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("cool-1.nrm"), b"old").unwrap();
        let old = ModRec { full: "A-Cool".into(), ..rec("{install}/mods", &["cool-1.nrm"]) };
        (game, dir, old)
    }

    #[tokio::test]
    async fn an_update_whose_dependency_fails_changes_nothing() {
        let (game, dir, old) = with_cool("dep-fails");
        let all = [pkg("A-Cool", "2", &["B-Lib"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move {
            if p.full == "B-Lib" {
                return Err(Error::Msg("offline".into()));
            }
            Ok(zip_of(&["cool-2.nrm"]))
        };
        let have = [old];
        assert!(install(&all, "A-Cool", &have, &dir, &game, None, get).await.is_err());
        assert_eq!(others(&dir, &[]), vec!["cool-1.nrm"]);
        assert!(others(&dir, &have).is_empty(), "the old record still names what's there");
    }

    #[tokio::test]
    async fn a_needed_mod_whose_files_are_gone_is_put_in_again() {
        let (game, dir, cool) = with_cool("dep-gone");
        let lib = ModRec { full: "B-Lib".into(), ..rec("", &["lib.nrm"]) };
        let all = [pkg("A-Cool", "2", &["B-Lib"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(if p.full == "B-Lib" { zip_of(&["lib.nrm"]) } else { zip_of(&["cool-2.nrm"]) }) };
        install(&all, "A-Cool", &[cool, lib], &dir, &game, None, get).await.unwrap();
        assert!(dir.join("lib.nrm").is_file());
    }

    /// A-Cool put in where these mods already are, with `cool.nrm` in the folder.
    async fn cool_over(name: &str, have: &[ModRec]) -> (PathBuf, Result<Installed, Error>) {
        let (game, dir, _) = with_cool_same_name(name);
        let get = |_| async { Ok(zip_of(&["cool.nrm"])) };
        let done = install(&[pkg("A-Cool", "1", &[])], "A-Cool", have, &dir, &game, None, get).await;
        (dir, done)
    }

    #[tokio::test]
    async fn a_mod_doesnt_replace_a_file_of_a_mod_from_the_other_store() {
        let theirs = ModRec { full: "gb:7".into(), ..rec("{install}/mods", &["cool.nrm"]) };
        let (dir, done) = cool_over("other-store", &[theirs]).await;
        assert!(done.unwrap_err().to_string().starts_with("cool.nrm is already in the game's mods folder"));
        assert_eq!(std::fs::read(dir.join("cool.nrm")).unwrap(), b"old");
    }

    #[tokio::test]
    async fn a_mod_replaces_the_copy_the_player_put_there_by_hand() {
        let (dir, done) = cool_over("over-by-hand", &[]).await;
        assert!(done.is_ok());
        assert_eq!(std::fs::read(dir.join("cool.nrm")).unwrap(), b"new");
    }

    #[tokio::test]
    async fn two_mods_of_the_store_can_carry_the_same_file() {
        let lib = ModRec { full: "B-Lib".into(), ..rec("{install}/mods", &["cool.nrm"]) };
        let (dir, done) = cool_over("same-store", &[lib]).await;
        assert!(done.is_ok());
        assert_eq!(std::fs::read(dir.join("cool.nrm")).unwrap(), b"new");
    }

    #[tokio::test]
    async fn an_update_whose_dependency_cant_be_unpacked_leaves_no_new_files() {
        let (game, dir, old) = with_cool("dep-broken");
        let all = [pkg("A-Cool", "2", &["B-Lib"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(if p.full == "B-Lib" { b"not a zip".to_vec() } else { zip_of(&["cool-2.nrm"]) }) };
        assert!(install(&all, "A-Cool", &[old], &dir, &game, None, get).await.is_err());
        assert_eq!(others(&dir, &[]), vec!["cool-1.nrm"]);
    }

    /// Version 1 of A-Cool as cool.nrm, a name its update keeps, and its record.
    fn with_cool_same_name(name: &str) -> (PathBuf, PathBuf, ModRec) {
        let (game, dir, _) = with_cool(name);
        std::fs::remove_file(dir.join("cool-1.nrm")).unwrap();
        std::fs::write(dir.join("cool.nrm"), b"old").unwrap();
        let old = ModRec { full: "A-Cool".into(), ..rec("{install}/mods", &["cool.nrm"]) };
        (game, dir, old)
    }

    #[tokio::test]
    async fn an_update_whose_dependency_cant_be_unpacked_keeps_the_old_file_of_the_same_name() {
        let (game, dir, old) = with_cool_same_name("same-name-broken");
        let all = [pkg("A-Cool", "2", &["B-Lib"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(if p.full == "B-Lib" { b"not a zip".to_vec() } else { zip_of(&["cool.nrm"]) }) };
        assert!(install(&all, "A-Cool", &[old], &dir, &game, None, get).await.is_err());
        assert_eq!(std::fs::read(dir.join("cool.nrm")).unwrap(), b"old");
    }

    #[tokio::test]
    async fn an_update_whose_dependency_cant_move_in_puts_the_old_file_back() {
        let (game, dir, old) = with_cool_same_name("same-name-stuck");
        // A folder in the way of the needed mod's file.
        std::fs::create_dir_all(dir.join("lib.nrm").join("x")).unwrap();
        let all = [pkg("A-Cool", "2", &["B-Lib"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(zip_of(&[if p.full == "B-Lib" { "lib.nrm" } else { "cool.nrm" }])) };
        assert!(install(&all, "A-Cool", &[old], &dir, &game, None, get).await.is_err());
        assert_eq!(std::fs::read(dir.join("cool.nrm")).unwrap(), b"old");
    }

    #[test]
    fn a_staging_folder_left_by_an_earlier_run_is_taken_out() {
        let (game, mods, _) = with_cool("sweep");
        // No install is using it.
        let left = game.join(format!("{STAGING}0-1"));
        std::fs::create_dir_all(left.join(".old")).unwrap();
        let _ = staging_for(&mods);
        assert!(!left.exists());
    }

    /// A staging folder as a run that stopped in the middle of its swap leaves it: a.nrm replaced
    /// (its old copy aside), b.nrm new and moved in, c.nrm not reached yet.
    fn stopped_swap(name: &str) -> (PathBuf, PathBuf) {
        let (game, mods, _) = with_cool(name);
        let left = game.join(format!("{STAGING}0-2"));
        std::fs::create_dir_all(left.join(OLD)).unwrap();
        std::fs::write(left.join(OLD).join("a.nrm"), b"old").unwrap();
        std::fs::write(mods.join("a.nrm"), b"new").unwrap();
        std::fs::write(mods.join("b.nrm"), b"new").unwrap();
        std::fs::write(left.join("c.nrm"), b"new").unwrap();
        std::fs::write(left.join(TARGET), mods.to_string_lossy().as_bytes()).unwrap();
        std::fs::write(left.join(NAMES), "a.nrm\nb.nrm\nc.nrm").unwrap();
        (mods, left)
    }

    #[test]
    fn a_swap_that_stopped_partway_gets_its_old_file_back() {
        let (mods, _) = stopped_swap("stopped-old");
        let _ = staging_for(&mods);
        assert_eq!(std::fs::read(mods.join("a.nrm")).unwrap(), b"old");
    }

    #[test]
    fn a_put_back_that_failed_is_tried_again_on_the_next_install() {
        let (mods, left) = stopped_swap("stopped-retry");
        // A folder where a.nrm goes back: the first try fails, and the staging folder stays.
        std::fs::remove_file(mods.join("a.nrm")).unwrap();
        std::fs::create_dir_all(mods.join("a.nrm").join("x")).unwrap();
        let _ = staging_for(&mods);
        assert!(left.exists());
        std::fs::remove_dir_all(mods.join("a.nrm")).unwrap();
        let _ = staging_for(&mods);
        assert_eq!(std::fs::read(mods.join("a.nrm")).unwrap(), b"old");
        assert!(!left.exists());
    }

    #[test]
    fn a_put_back_cut_short_after_one_old_file_went_back_keeps_that_file_on_the_next_try() {
        let (game, mods, _) = with_cool("stopped-half");
        let left = game.join(format!("{STAGING}0-3"));
        std::fs::create_dir_all(left.join(OLD)).unwrap();
        std::fs::write(left.join(OLD).join("a.nrm"), b"old a").unwrap();
        std::fs::write(left.join(OLD).join("b.nrm"), b"old b").unwrap();
        std::fs::write(mods.join("a.nrm"), b"new a").unwrap();
        // b.nrm can't go back the first time: a folder stands where it goes.
        std::fs::create_dir_all(mods.join("b.nrm").join("x")).unwrap();
        std::fs::write(left.join(TARGET), mods.to_string_lossy().as_bytes()).unwrap();
        std::fs::write(left.join(NAMES), "a.nrm\nb.nrm").unwrap();
        let _ = staging_for(&mods);
        assert_eq!(std::fs::read(mods.join("a.nrm")).unwrap(), b"old a");
        std::fs::remove_dir_all(mods.join("b.nrm")).unwrap();
        let _ = staging_for(&mods);
        assert_eq!(std::fs::read(mods.join("a.nrm")).unwrap(), b"old a");
        assert_eq!(std::fs::read(mods.join("b.nrm")).unwrap(), b"old b");
        assert!(!left.exists());
    }

    #[test]
    fn a_swap_that_stopped_partway_takes_out_the_new_file_it_moved_in() {
        let (mods, left) = stopped_swap("stopped-new");
        let _ = staging_for(&mods);
        assert!(!mods.join("b.nrm").exists());
        assert!(!mods.join("c.nrm").exists());
        assert!(!left.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_mods_folder_that_links_elsewhere_stages_beside_the_real_one() {
        let (game, _, _) = with_cool("linked");
        let (elsewhere, real_mods, _) = with_cool("linked-real");
        let link = game.join("linked-mods");
        std::os::unix::fs::symlink(&real_mods, &link).unwrap();
        let real = std::fs::canonicalize(&elsewhere).unwrap();
        assert_eq!(staging_for(&link).parent(), Some(real.as_path()));
    }

    #[tokio::test]
    async fn an_update_names_the_old_files_and_leaves_them_for_after_the_save() {
        let (game, dir, old) = with_cool("update");
        let all = [pkg("A-Cool", "2", &[])];
        let done = install(&all, "A-Cool", &[old], &dir, &game, None, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
        assert_eq!(done.recs[0].files, vec!["cool-2.nrm"]);
        assert_eq!(done.old, vec![(dir.clone(), vec!["cool-1.nrm".to_string()])]);
        assert!(dir.join("cool-1.nrm").is_file());
    }

    /// Installs A-Cool, which needs B-Lib, in a game that has `lib`, its file too. The mods that went in.
    async fn cool_with(name: &str, lib: ModRec) -> Vec<ModRec> {
        let (game, dir, _) = with_cool(name);
        let libs = lib.folder(&game, &dir, None);
        std::fs::create_dir_all(&libs).unwrap();
        std::fs::write(libs.join("lib.nrm"), b"old").unwrap();
        let all = [pkg("A-Cool", "2", &["B-Lib"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(zip_of(&[if p.full == "B-Lib" { "lib.nrm" } else { "cool-2.nrm" }])) };
        install(&all, "A-Cool", &[lib], &dir, &game, None, get).await.unwrap().recs
    }

    #[tokio::test]
    async fn a_mod_it_needs_goes_in_again_when_its_in_a_folder_the_game_no_longer_reads() {
        let lib = ModRec { full: "B-Lib".into(), dep: true, ..rec("{install}/old-mods", &["lib.nrm"]) };
        assert_eq!(cool_with("dep-moved", lib).await.len(), 2);
    }

    #[tokio::test]
    async fn a_mod_it_needs_that_is_there_isnt_downloaded_again() {
        let lib = ModRec { full: "B-Lib".into(), dep: true, ..rec("{install}/mods", &["lib.nrm"]) };
        assert_eq!(cool_with("dep-there", lib).await.len(), 1);
    }

    #[tokio::test]
    async fn a_mod_the_player_picked_stays_theirs_when_another_needs_it() {
        let lib = ModRec { full: "B-Lib".into(), dep: false, ..rec("{install}/old-mods", &["lib.nrm"]) };
        assert!(cool_with("dep-picked", lib).await.iter().all(|m| !m.dep));
    }

    #[tokio::test]
    async fn an_install_says_which_mod_needs_which() {
        let (game, dir, _) = with_cool("needs");
        let all = [pkg("A-Cool", "2", &["B-Lib"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(zip_of(&[if p.full == "B-Lib" { "lib.nrm" } else { "cool-2.nrm" }])) };
        let done = install(&all, "A-Cool", &[], &dir, &game, None, get).await.unwrap();
        assert_eq!(done.needs, vec![("B-Lib".to_string(), "A-Cool".to_string())]);
    }

    #[tokio::test]
    async fn an_install_keeps_the_stores_picture() {
        let (game, dir, _) = with_cool("icon");
        let all = [Pkg { icon: "https://gcdn.thunderstore.io/cool.png".into(), ..pkg("A-Cool", "2", &[]) }];
        let done = install(&all, "A-Cool", &[], &dir, &game, None, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
        assert_eq!(done.recs[0].icon, "https://gcdn.thunderstore.io/cool.png");
    }

    /// A record for a mod installed because `by` need it.
    fn needed_for(full: &str, by: &[&str]) -> ModRec {
        ModRec { full: full.into(), dep: true, needed_by: by.iter().map(|b| b.to_string()).collect(), ..rec("{install}/mods", &[]) }
    }

    #[test]
    fn link_adds_the_mod_that_needs_it() {
        let mut list = vec![needed_for("B-Lib", &["A-Cool"])];
        link(&mut list, &[("B-Lib".into(), "C-Other".into())], &[], &[]);
        assert_eq!(list[0].needed_by, vec!["A-Cool", "C-Other"]);
    }

    #[test]
    fn link_leaves_a_mod_the_player_picked_theirs() {
        let mut list = vec![ModRec { full: "B-Lib".into(), ..rec("{install}/mods", &[]) }];
        link(&mut list, &[("B-Lib".into(), "A-Cool".into())], &[], &[]);
        assert!(!list[0].needed());
    }

    /// A-Cool and its B-Lib from before `for` was kept (B-Lib says only `dep`), and C-Other, which
    /// also needs B-Lib, installed now.
    fn old_lib_then_c_other() -> Vec<ModRec> {
        let picked = |full: &str| ModRec { full: full.into(), ..rec("{install}/mods", &[]) };
        let old_lib = ModRec { full: "B-Lib".into(), dep: true, ..rec("{install}/mods", &[]) };
        vec![picked("A-Cool"), old_lib, picked("C-Other")]
    }

    #[test]
    fn removing_a_new_mod_keeps_an_old_record_an_older_mod_needs() {
        let mut list = old_lib_then_c_other();
        let all = [pkg("A-Cool", "1", &["B-Lib"]), pkg("B-Lib", "1", &[]), pkg("C-Other", "1", &["B-Lib"])];
        link(&mut list, &[("B-Lib".into(), "C-Other".into())], &all, &[]);
        assert_eq!(taken_out(&list, "C-Other"), vec!["C-Other"]);
    }

    #[test]
    fn an_old_record_stays_kept_when_an_installed_mod_isnt_on_the_stores_list() {
        let mut list = old_lib_then_c_other();
        let all = [pkg("B-Lib", "1", &[]), pkg("C-Other", "1", &["B-Lib"])];
        link(&mut list, &[("B-Lib".into(), "C-Other".into())], &all, &[]);
        assert!(list[1].needed_by.is_empty());
    }

    #[test]
    fn an_old_record_stays_kept_when_the_store_lists_a_newer_version_of_an_installed_mod() {
        let mut list = old_lib_then_c_other();
        // A-Cool 1 is installed; the store has A-Cool 2, which no longer needs B-Lib.
        let all = [pkg("A-Cool", "2", &[]), pkg("B-Lib", "1", &[]), pkg("C-Other", "1", &["B-Lib"])];
        link(&mut list, &[("B-Lib".into(), "C-Other".into())], &all, &[]);
        assert!(list[1].needed_by.is_empty());
    }

    #[test]
    fn a_mod_put_in_for_the_first_time_learns_who_needs_it_beside_a_mod_this_install_doesnt_list() {
        let picked = |full: &str| ModRec { full: full.into(), ..rec("{install}/mods", &[]) };
        let mut list = vec![picked("A-Other"), needed_for("C-Lib", &[]), picked("B-New")];
        let all = [pkg("B-New", "1", &["C-Lib"]), pkg("C-Lib", "1", &[])];
        link(&mut list, &[("C-Lib".into(), "B-New".into())], &all, &["C-Lib".into(), "B-New".into()]);
        assert_eq!(list[1].needed_by, vec!["B-New"]);
    }

    #[test]
    fn remove_says_when_a_file_stays() {
        let dir = std::env::temp_dir().join(format!("rl-mods-stays-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("busy.nrm")).unwrap();
        std::fs::write(dir.join("busy.nrm").join("x"), b"x").unwrap();
        std::fs::write(dir.join("cool.nrm"), b"x").unwrap();
        let all_out = remove(&dir, &["cool.nrm".into(), "busy.nrm".into()]);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!all_out);
    }

    #[test]
    fn remove_says_when_every_file_is_out() {
        let dir = std::env::temp_dir().join(format!("rl-mods-out-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("cool.nrm"), b"x").unwrap();
        let all_out = remove(&dir, &["cool.nrm".into(), "gone-already.nrm".into()]);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(all_out);
    }

    #[test]
    fn removing_one_of_two_mods_that_need_the_same_one_keeps_it() {
        let list = vec![ModRec { full: "A-Cool".into(), ..rec("{install}/mods", &[]) }, ModRec { full: "C-Other".into(), ..rec("{install}/mods", &[]) }, needed_for("B-Lib", &["A-Cool", "C-Other"])];
        assert_eq!(taken_out(&list, "A-Cool"), vec!["A-Cool"]);
    }

    #[test]
    fn removing_the_last_mod_that_needs_one_takes_it_out_too() {
        let mut list = vec![ModRec { full: "A-Cool".into(), ..rec("{install}/mods", &[]) }, ModRec { full: "C-Other".into(), ..rec("{install}/mods", &[]) }, needed_for("B-Lib", &["A-Cool", "C-Other"])];
        let gone = taken_out(&list, "A-Cool");
        forget(&mut list, &gone);
        assert_eq!(taken_out(&list, "C-Other"), vec!["C-Other", "B-Lib"]);
    }

    #[test]
    fn a_mod_needed_only_by_one_coming_out_goes_too_down_the_line() {
        let list = vec![ModRec { full: "A-Cool".into(), ..rec("{install}/mods", &[]) }, needed_for("B-Lib", &["A-Cool"]), needed_for("D-Core", &["B-Lib"])];
        assert_eq!(taken_out(&list, "A-Cool"), vec!["A-Cool", "B-Lib", "D-Core"]);
    }

    #[test]
    fn an_old_record_that_doesnt_say_who_needs_it_stays() {
        let list = vec![ModRec { full: "A-Cool".into(), ..rec("{install}/mods", &[]) }, ModRec { full: "B-Lib".into(), dep: true, ..rec("{install}/mods", &[]) }];
        assert_eq!(taken_out(&list, "A-Cool"), vec!["A-Cool"]);
    }

    #[test]
    fn an_old_record_with_only_dep_is_still_needed() {
        let old: ModRec = serde_json::from_str(r#"{"full":"B-Lib","name":"Lib","version":"1","files":[],"dep":true}"#).unwrap();
        assert!(old.needed());
    }

    #[test]
    fn who_needs_it_is_kept_as_for() {
        let saved = serde_json::to_value(needed_for("B-Lib", &["A-Cool"])).unwrap();
        assert_eq!(saved["for"], serde_json::json!(["A-Cool"]));
    }

    #[tokio::test]
    async fn updating_a_needed_mod_from_its_row_keeps_who_needs_it() {
        let (game, dir, _) = with_cool("still-needed");
        let all = [pkg("B-Lib", "2", &[])];
        let have = [needed_for("B-Lib", &["A-Cool"])];
        let done = install(&all, "B-Lib", &have, &dir, &game, None, |_| async { Ok(zip_of(&["lib.nrm"])) }).await.unwrap();
        assert_eq!(done.recs[0].needed_by, vec!["A-Cool"]);
    }

    #[tokio::test]
    async fn updating_a_mod_the_player_picked_keeps_it_theirs() {
        let (game, dir, old) = with_cool("still-picked");
        let all = [pkg("A-Cool", "2", &[])];
        let done = install(&all, "A-Cool", &[old], &dir, &game, None, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
        assert!(!done.recs[0].needed());
    }

    #[test]
    fn a_failed_move_puts_back_the_files_already_moved() {
        let (_, mods, _) = with_cool("swap");
        std::fs::write(mods.join("a.nrm"), b"old").unwrap();
        // b.nrm can't be replaced: a folder is in its place.
        std::fs::create_dir_all(mods.join("b.nrm/x")).unwrap();
        let staged = staging_for(&mods);
        std::fs::create_dir_all(&staged).unwrap();
        std::fs::write(staged.join("a.nrm"), b"new").unwrap();
        std::fs::write(staged.join("b.nrm"), b"new").unwrap();
        assert!(swap_in(&staged, &mods, &["a.nrm".into(), "b.nrm".into()]).is_err());
        let _ = std::fs::remove_dir_all(&staged);
        assert_eq!(std::fs::read(mods.join("a.nrm")).unwrap(), b"old");
    }

    #[test]
    fn a_file_whose_new_copy_cant_go_in_gets_its_old_copy_back() {
        let (_, mods, _) = with_cool("swap-own");
        std::fs::write(mods.join("a.nrm"), b"old").unwrap();
        let staged = staging_for(&mods);
        // a.nrm isn't staged: moving it in fails after the old one is aside.
        std::fs::create_dir_all(&staged).unwrap();
        assert!(swap_in(&staged, &mods, &["a.nrm".into()]).is_err());
        let _ = std::fs::remove_dir_all(&staged);
        assert_eq!(std::fs::read(mods.join("a.nrm")).unwrap(), b"old");
    }

    #[test]
    fn a_mods_folder_whose_new_copy_cant_go_in_gets_its_old_copy_back() {
        let (_, mods, _) = with_cool("swap-folder");
        std::fs::create_dir_all(mods.join("Pack")).unwrap();
        std::fs::write(mods.join("Pack/a.bin"), b"old").unwrap();
        let staged = staging_for(&mods);
        // Pack isn't staged: moving it in fails after the old one is aside.
        std::fs::create_dir_all(&staged).unwrap();
        assert!(swap_in(&staged, &mods, &["dir:Pack".into()]).is_err());
        let _ = std::fs::remove_dir_all(&staged);
        assert_eq!(std::fs::read(mods.join("Pack/a.bin")).unwrap(), b"old");
    }

    #[test]
    fn a_failed_move_takes_out_a_new_file_that_had_no_older_copy() {
        let (_, mods, _) = with_cool("swap-new");
        std::fs::create_dir_all(mods.join("b.nrm/x")).unwrap();
        let staged = staging_for(&mods);
        std::fs::create_dir_all(&staged).unwrap();
        std::fs::write(staged.join("a.nrm"), b"new").unwrap();
        std::fs::write(staged.join("b.nrm"), b"new").unwrap();
        assert!(swap_in(&staged, &mods, &["a.nrm".into(), "b.nrm".into()]).is_err());
        let _ = std::fs::remove_dir_all(&staged);
        assert!(!mods.join("a.nrm").exists());
    }

    #[tokio::test]
    async fn an_update_keeps_an_old_file_another_mod_uses() {
        let (game, dir, old) = with_cool("shared");
        let other = ModRec { full: "C-Other".into(), ..rec("{install}/mods", &["cool-1.nrm"]) };
        let all = [pkg("A-Cool", "2", &[])];
        let done = install(&all, "A-Cool", &[old, other], &dir, &game, None, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
        assert!(done.old.is_empty());
    }

    #[test]
    fn a_name_in_another_case_is_the_same_file_only_where_the_system_says_so() {
        let list = vec!["Cool.nrm".to_string()];
        assert!(has_name(&list, "cool.nrm", true));
        assert!(!has_name(&list, "cool.nrm", false));
        assert!(!has_name(&list, "other.nrm", true));
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[tokio::test]
    async fn an_update_that_only_changes_the_case_keeps_the_new_file() {
        let (game, dir, old) = with_cool("case");
        let all = [pkg("A-Cool", "2", &[])];
        let done = install(&all, "A-Cool", &[old], &dir, &game, None, |_| async { Ok(zip_of(&["Cool-1.nrm"])) }).await.unwrap();
        assert!(done.old.is_empty());
    }

    #[tokio::test]
    async fn a_mod_that_fails_halfway_leaves_nothing_new() {
        let (game, dir, old) = with_cool("halfway");
        // A folder in the way: the zip's second file can't be put there.
        std::fs::create_dir_all(dir.join("b.nrm").join("x")).unwrap();
        let all = [pkg("A-Cool", "2", &[])];
        assert!(install(&all, "A-Cool", &[old], &dir, &game, None, |_| async { Ok(zip_of(&["a.nrm", "b.nrm"])) }).await.is_err());
        let mut left: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        left.sort();
        assert_eq!(left, vec!["b.nrm", "cool-1.nrm"]);
    }

    #[tokio::test]
    async fn a_record_in_another_folder_doesnt_keep_a_half_installed_file() {
        let (game, dir, old) = with_cool("other-folder");
        let old = ModRec { place: "{data}/mods".into(), files: vec!["a.nrm".into()], ..old };
        std::fs::create_dir_all(dir.join("b.nrm").join("x")).unwrap();
        let all = [pkg("A-Cool", "2", &[])];
        assert!(install(&all, "A-Cool", &[old], &dir, &game, None, |_| async { Ok(zip_of(&["a.nrm", "b.nrm"])) }).await.is_err());
        assert!(!dir.join("a.nrm").exists());
    }

    /// A game's setup file as the launcher reads it.
    fn file(v: serde_json::Value) -> Profile {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn the_games_file_names_its_mod_stores() {
        let p = file(serde_json::json!({ "mods": { "data": "DK64Recompiled", "loader": "nrm", "stores": { "thunderstore": "dk64-recompiled", "gamebanana": 12 } } }));
        let s = source(&p).unwrap();
        assert_eq!((s.community.as_str(), s.gamebanana), ("dk64-recompiled", 12));
        assert_eq!(s.loader, Loader::Nrm { data: "DK64Recompiled".into() });
    }

    #[test]
    fn a_file_without_a_mod_store_has_no_source() {
        for mods in [serde_json::json!({}), serde_json::json!({ "loader": "otr" }), serde_json::json!({ "stores": { "thunderstore": "x" } })] {
            assert_eq!(source(&file(serde_json::json!({ "mods": mods.clone() }))), None, "{mods}");
        }
        assert_eq!(source(&Profile::default()), None);
    }

    #[test]
    fn stores_named_beside_the_settings_arent_read() {
        let p = file(serde_json::json!({ "mods": { "loader": "hmm", "user": "NSMBU", "gamebanana": 6391 } }));
        assert_eq!(source(&p), None);
    }

    #[test]
    fn a_store_this_launcher_doesnt_know_leaves_the_others() {
        let p = file(serde_json::json!({ "mods": { "loader": "otr", "stores": { "modio": "x", "gamebanana": 5 } } }));
        assert_eq!(source(&p).unwrap().gamebanana, 5);
    }

    #[test]
    fn thunderstore_is_only_for_nrm_mods() {
        let p = file(serde_json::json!({ "mods": { "loader": "otr", "stores": { "thunderstore": "x", "gamebanana": 5 } } }));
        assert_eq!(source(&p).unwrap(), Source { community: String::new(), gamebanana: 5, loader: Loader::Otr });
    }

    #[test]
    fn thunderstore_needs_no_loader() {
        let p = file(serde_json::json!({ "mods": { "data": "Y", "stores": { "thunderstore": "x" } } }));
        assert_eq!(source(&p).unwrap().community, "x");
    }

    #[test]
    fn a_loader_that_cant_be_read_isnt_taken_for_nrm() {
        let p = file(serde_json::json!({ "mods": { "data": "Y", "loader": { "kind": "otr" }, "stores": { "thunderstore": "x" } } }));
        assert_eq!(source(&p), None);
    }

    #[test]
    fn names_that_leave_their_folder_are_refused() {
        for mods in [serde_json::json!({ "data": "../y", "stores": { "thunderstore": "x" } }), serde_json::json!({ "loader": "hmm", "user": "../y", "stores": { "gamebanana": 5 } })] {
            assert_eq!(source(&file(serde_json::json!({ "mods": mods.clone() }))), None, "{mods}");
        }
    }

    #[test]
    fn a_mistake_in_mods_costs_only_the_mods() {
        for mods in [serde_json::json!("nope"), serde_json::json!([1]), serde_json::json!({ "loader": ["otr"], "stores": { "gamebanana": "5" } }), serde_json::json!({ "loader": "newer", "stores": { "gamebanana": 5 } })] {
            let p = file(serde_json::json!({ "start": { "program": ["Game.exe"] }, "game": {}, "mods": mods.clone() }));
            assert!(p.easy_setup(), "{mods}");
            assert_eq!(source(&p), None, "{mods}");
        }
    }

    #[test]
    fn the_folder_the_file_names_comes_first_for_every_loader() {
        let p = file(serde_json::json!({ "folders": { "mods": [{ "path": "{install}/user/mods" }] } }));
        let game = std::env::temp_dir().join("rl-a");
        for loader in [Loader::Otr, Loader::Hmm { user: "U".into() }, Loader::Nrm { data: "D".into() }, Loader::Nrm { data: String::new() }, Loader::Folder { starts_with: vec![] }] {
            assert_eq!(folder(&p, &loader, &game, &game.join("bin")).unwrap(), PathBuf::from(format!("{}/user/mods", game.display())));
        }
    }

    #[test]
    fn without_one_its_where_the_loader_keeps_them() {
        let (p, game) = (Profile::default(), std::env::temp_dir().join("rl-a"));
        assert_eq!(folder(&p, &Loader::Otr, &game, &game.join("bin")), Some(game.join("bin").join("mods")));
        assert_eq!(folder(&p, &Loader::Nrm { data: "D".into() }, &game, &game), Some(mods_dir(&game, "D", None)));
        assert_eq!(folder(&p, &Loader::Nrm { data: String::new() }, &game, &game), None);
        assert_eq!(folder(&p, &Loader::Folder { starts_with: vec![] }, &game, &game), None);
    }

    #[test]
    fn folder_mods_go_in_the_folder_the_file_names() {
        let p = file(serde_json::json!({ "folders": { "mods": [{ "path": "{data}/mods" }] }, "mods": { "stores": { "gamebanana": 12961 }, "loader": "folder" } }));
        assert_eq!(source(&p).unwrap(), Source { community: String::new(), gamebanana: 12961, loader: Loader::Folder { starts_with: vec![] } });
    }

    fn folder_with(starts_with: serde_json::Value) -> Profile {
        file(serde_json::json!({ "folders": { "mods": [{ "path": "{data}/mods" }] }, "mods": { "stores": { "gamebanana": 5199 }, "loader": "folder", "starts_with": starts_with } }))
    }

    #[test]
    fn folder_mods_read_the_names_their_files_start_with() {
        let got = source(&folder_with(serde_json::json!(["romfs", "exefs"]))).unwrap().loader;
        assert_eq!(names_of(&got), ["romfs", "exefs"]);
    }

    /// A folder loader's starts_with: two Folder loaders count as equal whatever theirs is.
    fn names_of(l: &Loader) -> Vec<String> {
        let Loader::Folder { starts_with } = l else { panic!("not a folder loader: {l:?}") };
        starts_with.clone()
    }

    #[test]
    fn a_starts_with_that_cant_be_read_counts_as_left_out() {
        let seventeen: Vec<String> = (0..17).map(|i| format!("d{i}")).collect();
        for bad in [serde_json::json!([]), serde_json::json!("cars"), serde_json::json!(["a/cars"]), serde_json::json!([".."]), serde_json::json!([""]), serde_json::json!([1]), serde_json::json!(seventeen)] {
            assert!(names_of(&source(&folder_with(bad.clone())).unwrap().loader).is_empty(), "{bad}");
        }
    }

    #[test]
    fn a_starts_with_name_with_one_slash_is_refused() {
        assert!(starts_with(&serde_json::json!({ "starts_with": ["romfs/cars"] })).is_err());
        assert!(starts_with(&serde_json::json!({ "starts_with": ["romfs\\cars"] })).is_err());
    }

    #[test]
    fn a_starts_with_name_with_dots_or_spaces_inside_is_plain() {
        assert_eq!(starts_with(&serde_json::json!({ "starts_with": ["a..b", "My Mods"] })).unwrap(), ["a..b", "My Mods"]);
    }

    #[test]
    fn a_starts_with_that_cant_be_read_says_why() {
        let m = serde_json::json!({ "starts_with": ["cars", "a\\b"] });
        assert_eq!(starts_with(&m).unwrap_err(), "Not plain file or folder names: \"a\\\\b\"");
    }

    #[test]
    fn folder_mods_need_the_file_to_name_their_folder() {
        let p = file(serde_json::json!({ "mods": { "stores": { "gamebanana": 12961 }, "loader": "folder" } }));
        assert_eq!(source(&p), None);
    }

    #[test]
    fn nrm_needs_no_data_folder_when_the_file_names_the_mods_folder() {
        let p = file(serde_json::json!({ "folders": { "mods": [{ "path": "{data}/mods" }] }, "mods": { "stores": { "thunderstore": "x" } } }));
        assert_eq!(source(&p).unwrap().loader, Loader::Nrm { data: String::new() });
    }

    #[test]
    fn a_mods_folder_that_may_not_be_there_yet_doesnt_replace_data() {
        let maybe = serde_json::json!({ "path": "{data}/mods", "if": "{data}" });
        let with = |places: serde_json::Value| file(serde_json::json!({ "folders": { "mods": places }, "mods": { "stores": { "thunderstore": "x" } } }));
        assert_eq!(source(&with(serde_json::json!([maybe.clone()]))), None);
        assert!(source(&with(serde_json::json!([maybe, { "path": "{install}/mods" }]))).is_some());
    }

    #[test]
    fn a_windows_games_mods_are_in_the_prefix() {
        let user = std::env::temp_dir().join(format!("rl-mods-prefix-{}", std::process::id())).join("drive_c/users/steamuser");
        let game = Path::new("/games/x");
        let dir = mods_dir(game, "Zelda64Recompiled", Some(&user));
        assert_eq!(dir, user.join("AppData/Local/Zelda64Recompiled/mods"));
        let r = rec(&place_of(&dir, game, Some(&user)), &["a.nrm"]);
        assert_eq!(r.place, "{local}/Zelda64Recompiled/mods");
        assert_eq!(r.folder(game, Path::new("/other"), Some(&user)), dir);
    }

    #[test]
    fn a_mod_is_still_found_when_the_files_folder_changed() {
        let (game, dir, old) = with_cool("still");
        assert_eq!(still_there(vec![old], &game, Some(&dir.join("elsewhere")), None).len(), 1);
    }

    #[test]
    fn a_mod_with_no_place_counts_only_while_the_file_says_where() {
        let (game, dir, old) = with_cool("no-place");
        let old = ModRec { place: String::new(), ..old };
        assert_eq!(still_there(vec![old.clone()], &game, Some(&dir), None).len(), 1);
        assert!(still_there(vec![old], &game, None, None).is_empty());
    }

    #[test]
    fn a_mod_deleted_by_hand_no_longer_counts() {
        let (game, dir, old) = with_cool("by-hand");
        std::fs::remove_file(dir.join("cool-1.nrm")).unwrap();
        assert!(still_there(vec![old], &game, Some(&dir), None).is_empty());
    }
}
