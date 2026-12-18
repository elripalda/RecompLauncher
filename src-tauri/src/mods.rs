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
use std::time::Duration;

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
        Loader::Nrm { data } => Some(mods_dir(install, data)),
        Loader::Otr | Loader::Hmm { .. } => Some(exe_dir.join("mods")),
        Loader::Folder { .. } => None,
    }
}

/// The mods still in their folder: ones deleted by hand no longer count. `now`: where the game's
/// mods go now, when its file says.
pub fn still_there(recs: Vec<ModRec>, install: &Path, now: Option<&Path>) -> Vec<ModRec> {
    let here = |m: &ModRec| {
        let Some(dir) = m.home(install, now) else { return false };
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
/// its data folder.
fn mods_dir(game: &Path, data: &str) -> PathBuf {
    if game.join("portable.txt").is_file() {
        return game.join("mods");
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

/// One mod on Thunderstore, its newest version.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pkg {
    /// Owner-Name, the package's id.
    pub full: String,
    pub name: String,
    pub owner: String,
    pub desc: String,
    pub icon: String,
    pub version: String,
    pub url: String,
    pub page: String,
    pub downloads: u64,
    pub rating: u64,
    pub updated: String,
    pub size: u64,
    /// Owner-Name of the mods it needs.
    pub deps: Vec<String>,
    pub categories: Vec<String>,
    /// Every version the store lists, newest first: says whether the one installed is older.
    #[serde(default)]
    pub versions: Vec<String>,
    /// The mods it needs as the store writes them (Owner-Name-1.2.3), with the version each was made for.
    #[serde(default)]
    pub dep_versions: Vec<String>,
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

/// A newer version of an installed mod. `file`: the GameBanana file to install, or 0 when the
/// player picks one (Thunderstore, or a GameBanana mod with more than one newer file).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Upd {
    pub version: String,
    pub file: u64,
}

/// The store's newest version when it's newer than the one installed: by the store's own order
/// while it still lists the installed one, else by the numbers. None when neither can tell, so a
/// version taken down never makes an older one look like an update.
pub fn newer(installed: &str, p: &Pkg) -> Option<String> {
    if p.version.is_empty() || p.version == installed {
        return None;
    }
    if let Some(i) = p.versions.iter().position(|v| v == installed) {
        return (i > 0).then(|| p.version.clone());
    }
    let (was, now) = (numbers(installed)?, numbers(&p.version)?);
    (now > was).then(|| p.version.clone())
}

/// 1.2.3 as [1, 2, 3]; None when it isn't only numbers.
fn numbers(v: &str) -> Option<Vec<u64>> {
    v.split('.').map(|x| x.parse().ok()).collect()
}

impl ModRec {
    /// It's in only because another mod needs it. Records from before `for` was kept only say `dep`.
    pub fn needed(&self) -> bool {
        !self.needed_by.is_empty() || self.dep
    }
    /// The folder it's in, for the game in `install`. `now`: where the game's mods go now.
    pub fn folder(&self, install: &Path, now: &Path) -> PathBuf {
        if self.place.is_empty() {
            return now.to_path_buf();
        }
        crate::saves::resolve(&self.place, install)
    }

    /// `folder`, for a game whose file may no longer say where its mods go. None: nothing says.
    pub fn home(&self, install: &Path, now: Option<&Path>) -> Option<PathBuf> {
        if self.place.is_empty() {
            return now.map(Path::to_path_buf);
        }
        Some(self.folder(install, install))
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
pub fn place_of(dir: &Path, install: &Path) -> String {
    let t = crate::saves::templatize(dir, install);
    if t.starts_with('{') { t } else { String::new() }
}

fn tidy(s: &str) -> String {
    s.replace('_', " ")
}

fn parse(list: &Value) -> Vec<Pkg> {
    let mut out = vec![];
    for p in list.as_array().into_iter().flatten() {
        if p.get("is_deprecated").and_then(Value::as_bool).unwrap_or(false) || p.get("has_nsfw_content").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let Some(v) = p.get("versions").and_then(Value::as_array).and_then(|v| v.first()) else { continue };
        let s = |x: &Value, k: &str| x.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        let downloads = p.get("versions").and_then(Value::as_array).map(|vs| vs.iter().filter_map(|x| x.get("downloads")?.as_u64()).sum()).unwrap_or(0);
        let dep_versions: Vec<String> = v.get("dependencies").and_then(Value::as_array).map(|d| d.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default();
        // Owner-Name-1.2.3 -> Owner-Name
        let deps = dep_versions.iter().map(|x| x.rsplitn(2, '-').nth(1).unwrap_or(x).to_string()).collect();
        let versions = p.get("versions").and_then(Value::as_array).map(|vs| vs.iter().map(|x| s(x, "version_number")).collect()).unwrap_or_default();
        out.push(Pkg {
            full: s(p, "full_name"),
            name: tidy(&s(p, "name")),
            owner: s(p, "owner"),
            desc: s(v, "description"),
            icon: s(v, "icon"),
            version: s(v, "version_number"),
            url: s(v, "download_url"),
            page: s(p, "package_url"),
            downloads,
            rating: p.get("rating_score").and_then(Value::as_u64).unwrap_or(0),
            updated: s(p, "date_updated"),
            size: v.get("file_size").and_then(Value::as_u64).unwrap_or(0),
            deps,
            versions,
            dep_versions,
            categories: p.get("categories").and_then(Value::as_array).map(|c| c.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default(),
        });
    }
    out
}

/// Every mod in the community, most downloaded first. Kept on disk for an hour, and used as is
/// when Thunderstore can't be reached.
pub async fn list(http: &reqwest::Client, dir: &Path, community: &str) -> Result<Vec<Pkg>, Error> {
    if !ok_name(community) {
        return Err(Error::Msg("That isn't a mod community.".into()));
    }
    let file = dir.join("cache/mods").join(format!("{community}.json"));
    let age = std::fs::metadata(&file).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map(|d| d.as_secs());
    let saved = || std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Vec<Pkg>>(&b).ok());
    if age.map(|a| a < 3600).unwrap_or(false) {
        if let Some(v) = saved() {
            return Ok(v);
        }
    }
    let url = format!("https://thunderstore.io/c/{community}/api/v1/package/");
    let fresh = async {
        let r = http.get(&url).timeout(Duration::from_secs(40)).send().await?;
        if !r.status().is_success() {
            return Err(Error::Msg(format!("Thunderstore answered {}", r.status().as_u16())));
        }
        Ok::<Value, Error>(r.json::<Value>().await?)
    }
    .await;
    match fresh {
        Ok(v) => {
            let mut pkgs = parse(&v);
            pkgs.sort_by(|a, b| b.downloads.cmp(&a.downloads));
            let _ = std::fs::create_dir_all(file.parent().unwrap());
            let _ = std::fs::write(&file, serde_json::to_vec(&pkgs).unwrap_or_default());
            Ok(pkgs)
        }
        Err(e) => saved().ok_or(e),
    }
}

/// One row of All stores: a mod from one of a game's two stores, as that store lists it.
#[derive(Debug, Clone, Serialize)]
pub struct Listed {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ts: Option<Pkg>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gb: Option<crate::gamebanana::Mod>,
}

/// What a row is sorted by: its place in its own store's most popular order, from (rank + 1) /
/// (count + 1) so that a store with few mods doesn't put its last ones above a bigger store's
/// middle; Thunderstore first on a tie (0); and when it last changed (0: not known).
struct Sorted {
    place: f64,
    store: u8,
    date: u64,
    row: Listed,
}

/// Both stores' mods in one list. `sort` "new": the most recently changed first, a mod with no
/// date last. Anything else: most popular first, each store keeping its own order.
pub fn all_stores(ts: &[Pkg], gb: &[crate::gamebanana::Mod], sort: &str) -> Vec<Listed> {
    let mut ts: Vec<&Pkg> = ts.iter().collect();
    ts.sort_by(|a, b| b.downloads.cmp(&a.downloads));
    let place = |rank: usize, count: usize| (rank + 1) as f64 / (count + 1) as f64;
    let from_ts = ts.iter().enumerate().map(|(i, p)| Sorted { place: place(i, ts.len()), store: 0, date: secs_of(&p.updated), row: Listed { ts: Some((*p).clone()), gb: None } });
    // GameBanana's list comes in its own most downloaded order already.
    let from_gb = gb.iter().enumerate().map(|(i, m)| Sorted { place: place(i, gb.len()), store: 1, date: m.updated, row: Listed { ts: None, gb: Some(m.clone()) } });
    let mut all: Vec<Sorted> = from_ts.chain(from_gb).collect();
    let popular = |a: &Sorted, b: &Sorted| a.place.total_cmp(&b.place).then(a.store.cmp(&b.store));
    if sort == "new" {
        all.sort_by(|a, b| b.date.cmp(&a.date).then_with(|| popular(a, b)));
    } else {
        all.sort_by(popular);
    }
    all.into_iter().map(|s| s.row).collect()
}

/// Seconds since 1970 for a date as Thunderstore writes it, or 0.
fn secs_of(date: &str) -> u64 {
    chrono::DateTime::parse_from_rfc3339(date).map(|d| d.timestamp().max(0) as u64).unwrap_or(0)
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
/// that can't go in leaves the mod updated nowhere.
fn unpack_all(zips: &[&[u8]], mods: &Path) -> Result<Vec<Vec<String>>, Error> {
    std::fs::create_dir_all(mods)?;
    let staged = staging_for(mods);
    let lists: Result<Vec<Vec<String>>, Error> = zips.iter().map(|b| stage_zip(b, &staged)).collect();
    let done = lists.and_then(|l| swap_in(&staged, mods, &each_once(&l)).map(|_| l));
    done_with(&staged);
    done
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
/// size again in free space. The game isn't running (see mods_blocked), so nothing misses it meanwhile.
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
pub async fn install<F, Fut>(all: &[Pkg], full: &str, have: &[ModRec], dir: &Path, install: &Path, get: F) -> Result<Installed, Error>
where
    F: Fn(Pkg) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u8>, Error>>,
{
    let (got, needs) = fetch(all, full, have, &place_of(dir, install), get).await?;
    let (dir, install, have) = (dir.to_path_buf(), install.to_path_buf(), have.to_vec());
    let done = tokio::task::spawn_blocking(move || put_in(got, &dir, &install, &have)).await.map_err(|e| Error::Msg(e.to_string()))?;
    done.map(|d| Installed { needs, ..d })
}

/// After an install: each mod that's in because another needs it learns which ones do. One the
/// player picked stays theirs. `all`: the store's list, for records from before `for` was kept.
pub fn link(list: &mut [ModRec], needs: &[(String, String)], all: &[Pkg]) {
    for (needed, by) in needs {
        let Some(i) = list.iter().position(|m| &m.full == needed && m.needed()) else { continue };
        // An old record doesn't say who needs it. Naming only the new mod would let removing that
        // one take it out from under an older mod, so the older ones are found first.
        if list[i].needed_by.is_empty() {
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

fn put_in(got: Vec<Fetched>, dir: &Path, install: &Path, have: &[ModRec]) -> Result<Installed, Error> {
    let place = place_of(dir, install);
    let zips: Vec<&[u8]> = got.iter().map(|g| g.zip.as_slice()).collect();
    let lists = unpack_all(&zips, dir)?;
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
    let old = recs.iter().filter_map(|r| left_by(r, &recs, have, dir, install)).collect();
    Ok(Installed { recs, needs: vec![], old })
}

/// The files the older copy of `new` leaves behind, and their folder: none another mod uses.
fn left_by(new: &ModRec, recs: &[ModRec], have: &[ModRec], dir: &Path, install: &Path) -> Option<(PathBuf, Vec<String>)> {
    let was = have.iter().find(|m| m.full == new.full)?;
    let mut used = used_by_others(have, &new.full, &was.place);
    used.extend(used_by_others(recs, &new.full, &was.place));
    let gone: Vec<String> = was.leftovers(&new.files, &new.place).into_iter().filter(|f| !has(&used, f)).collect();
    (!gone.is_empty()).then(|| (was.folder(install, dir), gone))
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
        assert_eq!(old.folder(Path::new("/games/x"), Path::new("/games/x/mods")), Path::new("/games/x/mods"));
    }

    #[test]
    fn a_place_follows_the_game_when_it_moves() {
        let (from, to) = (std::env::temp_dir().join("rl-a"), std::env::temp_dir().join("rl-b"));
        let r = rec(&place_of(&from.join("bin").join("mods"), &from), &["a.o2r"]);
        assert_eq!(r.place, "{install}/bin/mods");
        assert_eq!(r.folder(&to, &to.join("elsewhere")), to.join("bin").join("mods"));
    }

    #[test]
    fn a_data_folder_place_comes_back_the_same() {
        let install = std::env::temp_dir().join("rl-a");
        let dir = mods_dir(&install, "Zelda64Recompiled");
        let r = rec(&place_of(&dir, &install), &["a.nrm"]);
        assert!(r.place.starts_with('{'), "{}", r.place);
        assert_eq!(r.folder(&install, Path::new("/other")), dir);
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
    fn parses_the_list() {
        let v = serde_json::json!([
            {"full_name": "A-Cool_Mod", "name": "Cool_Mod", "owner": "A", "package_url": "https://thunderstore.io/x", "date_updated": "2026", "rating_score": 3,
             "versions": [{"description": "d", "icon": "i", "version_number": "1.1.0", "download_url": "u", "downloads": 10, "file_size": 5, "dependencies": ["B-Lib-2.0.0"]}, {"downloads": 5}]},
            {"full_name": "Old", "is_deprecated": true, "versions": [{}]}
        ]);
        let p = parse(&v);
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].name, "Cool Mod");
        assert_eq!(p[0].downloads, 15);
        assert_eq!(p[0].deps, vec!["B-Lib"]);
        assert_eq!(p[0].dep_versions, vec!["B-Lib-2.0.0"]);
        assert_eq!(p[0].versions, vec!["1.1.0", ""]);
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
        let mut got = unpack_all(&[buf.get_ref()], &d).unwrap().concat();
        got.sort();
        assert_eq!(got, vec!["cool.nrm", "pack.rtz"]);
        assert!(d.join("cool.nrm").is_file());
        assert_eq!(others(&d, &[]), vec!["cool.nrm", "pack.rtz"]);
        remove(&d, &got);
        assert!(!d.join("cool.nrm").exists());
    }

    fn pkg(name: &str, version: &str, deps: &[&str]) -> Pkg {
        let v = serde_json::json!([{"full_name": name, "name": name, "versions": [{"version_number": version, "dependencies": deps}]}]);
        parse(&v).remove(0)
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
        let all = [pkg("A-Cool", "2", &["B-Lib-1.0.0"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move {
            if p.full == "B-Lib" {
                return Err(Error::Msg("offline".into()));
            }
            Ok(zip_of(&["cool-2.nrm"]))
        };
        let have = [old];
        assert!(install(&all, "A-Cool", &have, &dir, &game, get).await.is_err());
        assert_eq!(others(&dir, &[]), vec!["cool-1.nrm"]);
        assert!(others(&dir, &have).is_empty(), "the old record still names what's there");
    }

    #[tokio::test]
    async fn an_update_whose_dependency_cant_be_unpacked_leaves_no_new_files() {
        let (game, dir, old) = with_cool("dep-broken");
        let all = [pkg("A-Cool", "2", &["B-Lib-1.0.0"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(if p.full == "B-Lib" { b"not a zip".to_vec() } else { zip_of(&["cool-2.nrm"]) }) };
        assert!(install(&all, "A-Cool", &[old], &dir, &game, get).await.is_err());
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
        let all = [pkg("A-Cool", "2", &["B-Lib-1.0.0"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(if p.full == "B-Lib" { b"not a zip".to_vec() } else { zip_of(&["cool.nrm"]) }) };
        assert!(install(&all, "A-Cool", &[old], &dir, &game, get).await.is_err());
        assert_eq!(std::fs::read(dir.join("cool.nrm")).unwrap(), b"old");
    }

    #[tokio::test]
    async fn an_update_whose_dependency_cant_move_in_puts_the_old_file_back() {
        let (game, dir, old) = with_cool_same_name("same-name-stuck");
        // A folder in the way of the needed mod's file.
        std::fs::create_dir_all(dir.join("lib.nrm").join("x")).unwrap();
        let all = [pkg("A-Cool", "2", &["B-Lib-1.0.0"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(zip_of(&[if p.full == "B-Lib" { "lib.nrm" } else { "cool.nrm" }])) };
        assert!(install(&all, "A-Cool", &[old], &dir, &game, get).await.is_err());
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
        let done = install(&all, "A-Cool", &[old], &dir, &game, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
        assert_eq!(done.recs[0].files, vec!["cool-2.nrm"]);
        assert_eq!(done.old, vec![(dir.clone(), vec!["cool-1.nrm".to_string()])]);
        assert!(dir.join("cool-1.nrm").is_file());
    }

    /// Installs A-Cool, which needs B-Lib, in a game that has `lib`. The mods that went in.
    async fn cool_with(name: &str, lib: ModRec) -> Vec<ModRec> {
        let (game, dir, _) = with_cool(name);
        let all = [pkg("A-Cool", "2", &["B-Lib-1.0.0"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(zip_of(&[if p.full == "B-Lib" { "lib.nrm" } else { "cool-2.nrm" }])) };
        install(&all, "A-Cool", &[lib], &dir, &game, get).await.unwrap().recs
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
        let all = [pkg("A-Cool", "2", &["B-Lib-1.0.0"]), pkg("B-Lib", "1", &[])];
        let get = |p: Pkg| async move { Ok(zip_of(&[if p.full == "B-Lib" { "lib.nrm" } else { "cool-2.nrm" }])) };
        let done = install(&all, "A-Cool", &[], &dir, &game, get).await.unwrap();
        assert_eq!(done.needs, vec![("B-Lib".to_string(), "A-Cool".to_string())]);
    }

    #[tokio::test]
    async fn an_install_keeps_the_stores_picture() {
        let (game, dir, _) = with_cool("icon");
        let all = [Pkg { icon: "https://gcdn.thunderstore.io/cool.png".into(), ..pkg("A-Cool", "2", &[]) }];
        let done = install(&all, "A-Cool", &[], &dir, &game, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
        assert_eq!(done.recs[0].icon, "https://gcdn.thunderstore.io/cool.png");
    }

    /// A record for a mod installed because `by` need it.
    fn needed_for(full: &str, by: &[&str]) -> ModRec {
        ModRec { full: full.into(), dep: true, needed_by: by.iter().map(|b| b.to_string()).collect(), ..rec("{install}/mods", &[]) }
    }

    #[test]
    fn link_adds_the_mod_that_needs_it() {
        let mut list = vec![needed_for("B-Lib", &["A-Cool"])];
        link(&mut list, &[("B-Lib".into(), "C-Other".into())], &[]);
        assert_eq!(list[0].needed_by, vec!["A-Cool", "C-Other"]);
    }

    #[test]
    fn link_leaves_a_mod_the_player_picked_theirs() {
        let mut list = vec![ModRec { full: "B-Lib".into(), ..rec("{install}/mods", &[]) }];
        link(&mut list, &[("B-Lib".into(), "A-Cool".into())], &[]);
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
        let all = [pkg("A-Cool", "1", &["B-Lib-1.0.0"]), pkg("B-Lib", "1", &[]), pkg("C-Other", "1", &["B-Lib-1.0.0"])];
        link(&mut list, &[("B-Lib".into(), "C-Other".into())], &all);
        assert_eq!(taken_out(&list, "C-Other"), vec!["C-Other"]);
    }

    #[test]
    fn an_old_record_stays_kept_when_an_installed_mod_isnt_on_the_stores_list() {
        let mut list = old_lib_then_c_other();
        let all = [pkg("B-Lib", "1", &[]), pkg("C-Other", "1", &["B-Lib-1.0.0"])];
        link(&mut list, &[("B-Lib".into(), "C-Other".into())], &all);
        assert!(list[1].needed_by.is_empty());
    }

    #[test]
    fn an_old_record_stays_kept_when_the_store_lists_a_newer_version_of_an_installed_mod() {
        let mut list = old_lib_then_c_other();
        // A-Cool 1 is installed; the store has A-Cool 2, which no longer needs B-Lib.
        let all = [pkg("A-Cool", "2", &[]), pkg("B-Lib", "1", &[]), pkg("C-Other", "1", &["B-Lib-1.0.0"])];
        link(&mut list, &[("B-Lib".into(), "C-Other".into())], &all);
        assert!(list[1].needed_by.is_empty());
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
        let done = install(&all, "B-Lib", &have, &dir, &game, |_| async { Ok(zip_of(&["lib.nrm"])) }).await.unwrap();
        assert_eq!(done.recs[0].needed_by, vec!["A-Cool"]);
    }

    #[tokio::test]
    async fn updating_a_mod_the_player_picked_keeps_it_theirs() {
        let (game, dir, old) = with_cool("still-picked");
        let all = [pkg("A-Cool", "2", &[])];
        let done = install(&all, "A-Cool", &[old], &dir, &game, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
        assert!(!done.recs[0].needed());
    }

    /// Thunderstore's Cool at `newest`, listing `versions` (newest first).
    fn listed(newest: &str, versions: &[&str]) -> Pkg {
        Pkg { versions: versions.iter().map(|v| v.to_string()).collect(), ..pkg("A-Cool", newest, &[]) }
    }

    #[test]
    fn a_newer_version_on_the_store_is_an_update() {
        assert_eq!(newer("1.0.0", &listed("1.1.0", &["1.1.0", "1.0.0"])), Some("1.1.0".into()));
    }

    #[test]
    fn the_version_installed_is_no_update() {
        assert_eq!(newer("1.1.0", &listed("1.1.0", &["1.1.0", "1.0.0"])), None);
    }

    #[test]
    fn an_older_version_left_after_the_installed_one_was_taken_down_is_no_update() {
        assert_eq!(newer("2.0.0", &listed("1.1.0", &["1.1.0", "1.0.0"])), None);
    }

    #[test]
    fn a_newer_version_counts_by_its_numbers_when_the_installed_one_is_gone() {
        assert_eq!(newer("1.0.0", &listed("1.2.0", &["1.2.0"])), Some("1.2.0".into()));
    }

    #[test]
    fn versions_that_arent_numbers_say_nothing_when_the_store_cant_tell() {
        assert_eq!(newer("beta", &listed("1.2.0", &["1.2.0"])), None);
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
        let done = install(&all, "A-Cool", &[old, other], &dir, &game, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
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
        let done = install(&all, "A-Cool", &[old], &dir, &game, |_| async { Ok(zip_of(&["Cool-1.nrm"])) }).await.unwrap();
        assert!(done.old.is_empty());
    }

    #[tokio::test]
    async fn a_mod_that_fails_halfway_leaves_nothing_new() {
        let (game, dir, old) = with_cool("halfway");
        // A folder in the way: the zip's second file can't be put there.
        std::fs::create_dir_all(dir.join("b.nrm").join("x")).unwrap();
        let all = [pkg("A-Cool", "2", &[])];
        assert!(install(&all, "A-Cool", &[old], &dir, &game, |_| async { Ok(zip_of(&["a.nrm", "b.nrm"])) }).await.is_err());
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
        assert!(install(&all, "A-Cool", &[old], &dir, &game, |_| async { Ok(zip_of(&["a.nrm", "b.nrm"])) }).await.is_err());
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
        assert_eq!(folder(&p, &Loader::Nrm { data: "D".into() }, &game, &game), Some(mods_dir(&game, "D")));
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
    fn a_mod_is_still_found_when_the_files_folder_changed() {
        let (game, dir, old) = with_cool("still");
        assert_eq!(still_there(vec![old], &game, Some(&dir.join("elsewhere"))).len(), 1);
    }

    #[test]
    fn a_mod_with_no_place_counts_only_while_the_file_says_where() {
        let (game, dir, old) = with_cool("no-place");
        let old = ModRec { place: String::new(), ..old };
        assert_eq!(still_there(vec![old.clone()], &game, Some(&dir)).len(), 1);
        assert!(still_there(vec![old], &game, None).is_empty());
    }

    #[test]
    fn a_mod_deleted_by_hand_no_longer_counts() {
        let (game, dir, old) = with_cool("by-hand");
        std::fs::remove_file(dir.join("cool-1.nrm")).unwrap();
        assert!(still_there(vec![old], &game, Some(&dir)).is_empty());
    }

    /// A Thunderstore mod with this many downloads, last changed on this date.
    fn ts_mod(name: &str, downloads: u64, updated: &str) -> Pkg {
        Pkg { full: format!("A-{name}"), name: name.into(), owner: "A".into(), desc: String::new(), icon: String::new(), version: "1.0.0".into(), url: String::new(), page: String::new(), downloads, rating: 0, updated: updated.into(), size: 0, deps: vec![], categories: vec![], versions: vec![], dep_versions: vec![] }
    }

    /// A GameBanana mod, last changed at this second.
    fn gb_mod(id: u64, name: &str, updated: u64) -> crate::gamebanana::Mod {
        crate::gamebanana::Mod { id, name: name.into(), author: "B".into(), image: String::new(), likes: 0, views: 0, updated, category: String::new(), page: String::new() }
    }

    /// The names in an All stores list, in its order.
    fn names(rows: &[Listed]) -> Vec<String> {
        let name = |r: &Listed| r.ts.as_ref().map(|p| p.name.clone()).or_else(|| r.gb.as_ref().map(|m| m.name.clone())).unwrap_or_default();
        rows.iter().map(name).collect()
    }

    #[test]
    fn a_store_with_two_mods_keeps_its_second_one_below_a_big_stores_middle() {
        let ts: Vec<Pkg> = (0..100).map(|i| ts_mod(&format!("T{i:03}"), 1000 - i, "")).collect();
        let gb = vec![gb_mod(1, "G1", 0), gb_mod(2, "G2", 0)];
        let order = names(&all_stores(&ts, &gb, "popular"));
        let at = |n: &str| order.iter().position(|x| x == n).unwrap();
        // G2's place is (1 + 1) / (2 + 1), 0.667: Thunderstore's 67th, at 67/101, comes before it, and its 68th, at 68/101, after.
        assert!(at("T066") < at("G2") && at("G2") < at("T067"), "{order:?}");
    }

    #[test]
    fn two_mods_with_the_same_place_put_thunderstore_first() {
        let order = names(&all_stores(&[ts_mod("Zed", 5, "")], &[gb_mod(1, "Abe", 0)], "popular"));
        assert_eq!(order, ["Zed", "Abe"]);
    }

    #[test]
    fn newest_goes_by_the_date_each_store_gives_and_a_mod_with_no_date_comes_last() {
        let ts = [ts_mod("Old", 9, "2024-01-01T00:00:00.000Z"), ts_mod("NoDate", 8, ""), ts_mod("New", 7, "2026-06-01T12:00:00Z")];
        // 2025-01-01, between the two dated Thunderstore mods.
        let gb = [gb_mod(1, "Mid", 1_735_689_600)];
        assert_eq!(names(&all_stores(&ts, &gb, "new")), ["New", "Mid", "Old", "NoDate"]);
    }
}
