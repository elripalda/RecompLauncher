//! Installing mods from GameBanana, for the recomps that have a page there. The GameBanana plugin
//! finds them and describes their files; this downloads, unpacks and installs them. Each recomp
//! reads mods its own way, so installing depends on the game:
//!
//! - `nrm`: N64: Recompiled games (.nrm mods and .rtz texture packs in the game's mods folder, the
//!   same place Thunderstore mods go).
//! - `otr`: Harbour Masters ports (Ship of Harkinian, Starship, SpaghettiKart, Ghostship): .otr and
//!   .o2r packs in the mods folder next to the program.
//! - `hmm`: Unleashed Recompiled and Marathon Recompiled: a folder with mod.ini, listed in the
//!   ModsDB.ini that the game's built-in mod loader reads (the same files Hedge Mod Manager writes,
//!   so the two can be used together).
//! - `folder`: games whose mods are plain files (replacement files, texture packs, patches): each
//!   mod is a folder of its own in the game's mods folder, the one `folders.mods` names.

use crate::Error;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Loader {
    /// N64: Recompiled: the name of the data folder its mods are in. Empty when the
    /// game's file names the mods folder itself (`folders.mods`).
    Nrm { data: String },
    Otr,
    /// The game's user folder's name (in AppData\Roaming on Windows).
    Hmm { user: String },
    /// Each mod a folder of its own, in the folder the game's file names (`folders.mods`).
    /// `starts_with`: the names a mod's files start with (`mods.starts_with`), to find where in its
    /// download they begin. Left out of a mod's record: it only matters while the mod goes in, and
    /// the record is for taking it out again.
    Folder {
        #[serde(skip)]
        starts_with: Vec<String>,
    },
}

/// Two loaders are the same way of reading mods. Folder's `starts_with` doesn't count: a record
/// leaves it out, and a loader read back from one is still the game's.
impl PartialEq for Loader {
    fn eq(&self, other: &Loader) -> bool {
        match (self, other) {
            (Loader::Nrm { data: a }, Loader::Nrm { data: b }) => a == b,
            (Loader::Hmm { user: a }, Loader::Hmm { user: b }) => a == b,
            (Loader::Otr, Loader::Otr) | (Loader::Folder { .. }, Loader::Folder { .. }) => true,
            _ => false,
        }
    }
}

impl Loader {
    /// As a mod's record keeps it.
    pub fn record(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }

    /// From a mod's record. None: not kept, or one this launcher doesn't know.
    pub fn from_record(v: &Value) -> Option<Loader> {
        Loader::deserialize(v).ok()
    }

    /// Whether both keep their mods in the same ModsDB.ini. Two user folders can: a portable game
    /// keeps its own beside it.
    pub fn same_list(&self, other: &Loader, exe_dir: &Path) -> bool {
        let (Loader::Hmm { user: a }, Loader::Hmm { user: b }) = (self, other) else { return self == other };
        a == b || hmm_db_now(a, exe_dir).is_some_and(|db| hmm_db_now(b, exe_dir) == Some(db))
    }
}

// ---------- downloading ----------

/// One of a mod's files, as the GameBanana plugin described it on the mod's page. The window passes it
/// on; its `url` is checked against the plugin's sites before anything downloads.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct File {
    pub id: u64,
    pub name: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub added: u64,
    /// Passed GameBanana's virus scan and comes as a zip, 7z or rar the launcher can open.
    pub ok: bool,
    /// Why it can't be installed from here, when it can't.
    #[serde(default)]
    pub why: String,
    pub url: String,
}

/// How long one file's whole download may take.
pub const DOWNLOAD_TIME: Duration = Duration::from_secs(60 * 30);

/// Write one of a mod's files to `to`, from the answer to its address (plugins::store_download,
/// each redirect checked). `progress` hears (done, total).
pub async fn download(r: reqwest::Response, file: &File, to: &Path, progress: &(dyn Fn(u64, u64) + Send + Sync)) -> Result<(), Error> {
    use futures_util::StreamExt;
    if !file.ok {
        return Err(Error::Msg(file.why.clone()));
    }
    if !r.status().is_success() {
        return Err(Error::Msg(format!("GameBanana answered {}", r.status().as_u16())));
    }
    let total = r.content_length().unwrap_or(file.size);
    if total > 8 << 30 {
        return Err(Error::Msg("That file is too big to install from here.".into()));
    }
    if let Some(p) = to.parent() {
        std::fs::create_dir_all(p)?;
    }
    let mut out = std::fs::File::create(to)?;
    let mut done = 0u64;
    let mut last = std::time::Instant::now();
    let mut body = r.bytes_stream();
    while let Some(chunk) = body.next().await {
        let chunk = chunk?;
        done += chunk.len() as u64;
        if done > 8 << 30 {
            return Err(Error::Msg("That file is too big to install from here.".into()));
        }
        out.write_all(&chunk)?;
        if last.elapsed() > Duration::from_millis(150) {
            last = std::time::Instant::now();
            progress(done, total);
        }
    }
    progress(done, total.max(done));
    Ok(())
}

// ---------- unpacking ----------

/// A path inside an archive, made safe: relative, no "..", no drive letters.
fn safe(p: &Path) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(x) => out.push(x),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

/// The most an unpacked mod may take, and the most files: an archive that unpacks to more is
/// refused rather than filling the disk.
const UNPACK_MAX: u64 = 16 << 30;
const UNPACK_FILES: usize = 100_000;

fn too_big() -> Error {
    Error::Msg("This mod unpacks to more than the launcher will put on your disk.".into())
}

/// Copy at most `left` bytes; past that, the mod is too big.
fn copy_capped(r: &mut dyn Read, dest: &Path, left: &mut u64) -> std::io::Result<bool> {
    let mut f = std::fs::File::create(dest)?;
    let n = std::io::copy(&mut r.take(*left + 1), &mut f)?;
    if n > *left {
        drop(f);
        let _ = std::fs::remove_file(dest);
        return Ok(false);
    }
    *left -= n;
    Ok(true)
}

/// Unpack a zip, 7z or rar (told apart by their first bytes) into `to`.
pub fn extract(archive: &Path, to: &Path) -> Result<(), Error> {
    let mut head = [0u8; 8];
    std::fs::File::open(archive)?.read_exact(&mut head).map_err(|_| Error::Msg("The download was empty.".into()))?;
    std::fs::create_dir_all(to)?;
    let bad = |e: String| Error::Msg(format!("Couldn't unpack it: {e}"));
    let mut left = UNPACK_MAX;
    if head.starts_with(b"PK") {
        let mut z = zip::ZipArchive::new(std::fs::File::open(archive)?).map_err(|e| bad(e.to_string()))?;
        if z.len() > UNPACK_FILES {
            return Err(too_big());
        }
        for i in 0..z.len() {
            let mut e = z.by_index(i).map_err(|e| bad(e.to_string()))?;
            let Some(rel) = e.enclosed_name().and_then(|p| safe(&p)) else { continue };
            let dest = to.join(rel);
            if e.is_dir() {
                std::fs::create_dir_all(&dest)?;
                continue;
            }
            if let Some(p) = dest.parent() {
                std::fs::create_dir_all(p)?;
            }
            if !copy_capped(&mut e, &dest, &mut left)? {
                return Err(too_big());
            }
        }
        Ok(())
    } else if head.starts_with(b"7z\xBC\xAF\x27\x1C") {
        let mut count = 0usize;
        let mut over = false;
        let io = |e: std::io::Error| sevenz_rust::Error::other(e.to_string());
        let r = sevenz_rust::decompress_file_with_extract_fn(archive, to, |entry, reader, _| {
            // Every entry is read through, even one that's skipped: in a solid archive the next
            // file's bytes follow on from this one's.
            let rel = safe(Path::new(entry.name()));
            count += 1;
            if over || count > UNPACK_FILES || rel.is_none() || entry.is_directory() {
                if let Some(rel) = rel.filter(|_| entry.is_directory() && !over) {
                    std::fs::create_dir_all(to.join(rel)).map_err(io)?;
                }
                over |= count > UNPACK_FILES;
                std::io::copy(reader, &mut std::io::sink()).map_err(io)?;
                return Ok(true);
            }
            let dest = to.join(rel.unwrap_or_default());
            if let Some(p) = dest.parent() {
                std::fs::create_dir_all(p).map_err(io)?;
            }
            if !copy_capped(reader, &dest, &mut left).map_err(io)? {
                over = true;
                std::io::copy(reader, &mut std::io::sink()).map_err(io)?;
            }
            Ok(true)
        });
        if over {
            return Err(too_big());
        }
        r.map_err(|e| bad(e.to_string()))
    } else if head.starts_with(b"Rar!\x1A\x07") {
        let mut a = unrar::Archive::new(archive).open_for_processing().map_err(|e| bad(e.to_string()))?;
        let mut count = 0usize;
        while let Some(h) = a.read_header().map_err(|e| bad(e.to_string()))? {
            let entry = h.entry();
            count += 1;
            if count > UNPACK_FILES || entry.unpacked_size > left {
                return Err(too_big());
            }
            let rel = safe(&entry.filename);
            a = match rel {
                Some(rel) if !entry.is_directory() => {
                    left -= entry.unpacked_size;
                    let dest = to.join(rel);
                    if let Some(p) = dest.parent() {
                        std::fs::create_dir_all(p)?;
                    }
                    h.extract_to(&dest).map_err(|e| bad(e.to_string()))?
                }
                _ => h.skip().map_err(|e| bad(e.to_string()))?,
            };
        }
        Ok(())
    } else {
        Err(Error::Msg("That download isn't a zip, 7z or rar.".into()))
    }
}

/// The files under a folder. Links are left alone, so a link back up can't loop.
fn walk(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 12 {
        return;
    }
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        let Ok(t) = e.file_type() else { continue };
        if t.is_dir() {
            walk(&p, out, depth + 1);
        } else if t.is_file() {
            out.push(p);
        }
    }
}

const TOO_DEEP: &str = "This mod's folders are nested too deeply to install.";

fn copy_dir(from: &Path, to: &Path, depth: usize) -> std::io::Result<()> {
    // Deeper folders would be left out, and a mod missing files can't count as installed.
    if depth > 12 {
        return Err(std::io::Error::other(TOO_DEEP));
    }
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)?.flatten() {
        let p = e.path();
        let d = to.join(e.file_name());
        let t = e.file_type()?;
        if t.is_dir() {
            copy_dir(&p, &d, depth + 1)?;
        } else if t.is_file() {
            std::fs::copy(&p, &d)?;
        }
    }
    Ok(())
}

/// A name for a mod's folder, from its name on GameBanana.
pub fn folder_name(name: &str, id: u64) -> String {
    let clean: String = name.chars().map(|c| if c.is_alphanumeric() || " -_.()[]".contains(c) { c } else { ' ' }).collect();
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let clean = clean.trim_matches(|c: char| c == '.' || c == ' ').chars().take(60).collect::<String>();
    let clean = clean.trim_end_matches(|c: char| c == '.' || c == ' ').to_string();
    if clean.is_empty() {
        format!("GameBanana {id}")
    } else {
        clean
    }
}

/// A folder name in `mods` that no other mod has: `base`, or `base (2)` and on.
fn free_folder(mods: &Path, base: &str) -> String {
    let mut folder = base.to_string();
    let mut k = 2;
    while mods.join(&folder).exists() {
        folder = format!("{base} ({k})");
        k += 1;
    }
    folder
}

/// The extra files a Mac or Windows adds to a folder: never a mod's own.
fn os_extra(name: &str) -> bool {
    ["__MACOSX", ".DS_Store", "Thumbs.db", "desktop.ini"].contains(&name)
}

/// The one folder an unpacked mod is wrapped in, if that's all it holds (besides the extra files
/// a Mac or Windows adds), so the mod doesn't end up one folder deeper than the game looks.
fn only_folder(unpacked: &Path) -> Option<PathBuf> {
    let mut found = None;
    for e in std::fs::read_dir(unpacked).ok()?.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if os_extra(&n) {
            continue;
        }
        if found.is_some() || !e.file_type().ok()?.is_dir() {
            return None;
        }
        found = Some(e.path());
    }
    found
}

/// Said when a folder mod's files aren't where the game's `mods.starts_with` says they begin. The
/// window has the words (MOD_LAYOUT in app.js): they name the game as the player sees it.
const LAID_OUT_WRONG: &str = "MOD_LAYOUT|";

/// Where a folder mod's files begin. Without `starts_with` (the game's `mods.starts_with`): the one
/// folder its download is wrapped in, else the download itself. With it: the shallowest folder that
/// holds one of those names, so what's beside that folder (screenshots, a readme) stays out.
fn folder_root(unpacked: &Path, starts_with: &[String]) -> Result<PathBuf, Error> {
    if starts_with.is_empty() {
        return Ok(only_folder(unpacked).unwrap_or_else(|| unpacked.to_path_buf()));
    }
    let mut level = vec![unpacked.to_path_buf()];
    // As deep as a mod's files are copied from (copy_dir).
    for _ in 0..=12 {
        let found: Vec<&PathBuf> = level.iter().filter(|d| holds_one_of(d, starts_with)).collect();
        // Two at the same depth are versions of the mod (Blue/cars, Red/cars): which one the player
        // wants isn't the launcher's to guess.
        match found.len() {
            0 => {}
            1 => return Ok(found[0].clone()),
            _ => return Err(Error::Msg(LAID_OUT_WRONG.into())),
        }
        level = level.iter().flat_map(|d| subfolders(d)).collect();
        if level.is_empty() {
            break;
        }
    }
    Err(Error::Msg(LAID_OUT_WRONG.into()))
}

/// Whether `dir` holds a file or folder named one of `names`, in any case (É and é too).
fn holds_one_of(dir: &Path, names: &[String]) -> bool {
    let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
    let mut found = entries.map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| !os_extra(n)).map(|n| n.to_lowercase());
    found.any(|n| names.iter().any(|w| w.to_lowercase() == n))
}

/// The folders right in `dir`, but the ones a Mac or Windows adds. Links are left alone, as in walk.
fn subfolders(dir: &Path) -> Vec<PathBuf> {
    let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
    let dirs = entries.filter(|e| e.file_type().is_ok_and(|t| t.is_dir()));
    dirs.filter(|e| !os_extra(&e.file_name().to_string_lossy())).map(|e| e.path()).collect()
}

/// A name of an entry right in the mods folder: nothing that reaches out of it.
fn plain_name(n: &str) -> bool {
    !n.is_empty() && !n.contains(['/', '\\']) && n != "." && n != ".."
}

/// The folder an earlier copy of this mod is in (`owned`), so an update keeps its name.
fn own_folder(owned: &[String]) -> Option<String> {
    owned.iter().filter_map(|f| f.strip_prefix("dir:")).find(|d| plain_name(d)).map(str::to_string)
}

/// Copy a mod's folder in `mods` as `folder`: beside it first, then moved in whole in place of an
/// older copy. The game never reads half a mod, and a failed update leaves the older copy as it was.
fn folder_in(root: &Path, mods: &Path, folder: &str) -> Result<(), Error> {
    let staged = crate::mods::staging_for(mods);
    let names = [format!("dir:{folder}")];
    let copied = copy_dir(root, &staged.join(folder), 0).map_err(Error::from);
    let done = copied.and_then(|_| crate::mods::swap_in(&staged, mods, &names));
    crate::mods::done_with(&staged);
    done
}

/// The folders in an unpacked Hedge Mod Manager mod that hold a mod.ini (not ones inside
/// another), each with its mod.ini's own name, and a name for it the player can pick by.
pub fn hmm_roots(unpacked: &Path) -> Vec<(PathBuf, String, String)> {
    let mut files = vec![];
    walk(unpacked, &mut files, 0);
    let mut roots: Vec<(PathBuf, String)> = files.iter().filter_map(|f| {
        let n = f.file_name()?.to_string_lossy().to_string();
        n.eq_ignore_ascii_case("mod.ini").then(|| (f.parent().unwrap_or(unpacked).to_path_buf(), n))
    }).collect();
    roots.sort_by(|a, b| a.0.cmp(&b.0));
    let all: Vec<PathBuf> = roots.iter().map(|r| r.0.clone()).collect();
    roots.retain(|(r, _)| !all.iter().any(|o| o != r && r.starts_with(o)));
    roots.into_iter().map(|(r, n)| {
        let label = r.strip_prefix(unpacked).ok().map(|p| p.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join(" / ")).filter(|s| !s.is_empty()).unwrap_or_else(|| ".".into());
        (r, n, label)
    }).collect()
}

/// Put an unpacked mod in `mods`, the folder the game reads. Returns what to remember for taking it out again:
/// file names in the mods folder, or "dir:<folder>" for a mod that's a folder. `owned` is what an
/// earlier copy of the same mod put there (it may be replaced); anything else already there is
/// another mod's and isn't overwritten. A Hedge Mod Manager mod that comes in versions (several
/// folders with a mod.ini) needs `variant`, one of their names: without it the error is
/// "variants:" and the names as JSON, for the window to ask which.
pub fn install(loader: &Loader, unpacked: &Path, mods: &Path, exe_dir: &Path, name: &str, id: u64, owned: &[String], variant: Option<&str>) -> Result<Vec<String>, Error> {
    std::fs::create_dir_all(mods)?;
    match loader {
        Loader::Nrm { .. } | Loader::Otr => {
            let mut files = vec![];
            walk(unpacked, &mut files, 0);
            let exts: &[&str] = if matches!(loader, Loader::Otr) { &[".otr", ".o2r"] } else { &[".nrm", ".rtz", if cfg!(windows) { ".dll" } else if cfg!(target_os = "macos") { ".dylib" } else { ".so" }] };
            let picked: Vec<(PathBuf, String)> = files.into_iter().filter_map(|f| {
                let fname = f.file_name()?.to_string_lossy().to_string();
                let low = fname.to_lowercase();
                exts.iter().any(|e| low.ends_with(e)).then_some((f, fname))
            }).collect();
            if picked.is_empty() {
                return Err(Error::Msg("This mod has nothing the game reads by itself. Its page on GameBanana says how to set it up.".into()));
            }
            copy_in(&picked, mods, owned)
        }
        Loader::Hmm { user } => {
            let roots = hmm_roots(unpacked);
            if roots.is_empty() {
                return Err(Error::Msg("This mod has no mod.ini, so the game's mod loader can't use it. Its page on GameBanana says how to set it up.".into()));
            }
            let (root, ini, label) = if roots.len() == 1 {
                roots[0].clone()
            } else {
                match variant.and_then(|v| roots.iter().find(|r| r.2 == v)) {
                    Some(r) => r.clone(),
                    None => return Err(Error::Msg(format!("variants:{}", serde_json::to_string(&roots.iter().map(|r| &r.2).collect::<Vec<_>>()).unwrap_or_default()))),
                }
            };
            let base = if roots.len() == 1 || label == "." { folder_name(name, id) } else { folder_name(&format!("{name} - {}", root.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()), id) };
            let folder = free_folder(mods, &base);
            let dest = mods.join(&folder);
            let done = (|| -> Result<(), Error> {
                copy_dir(&root, &dest, 0)?;
                let _g = DB_LOCK.lock().unwrap_or_else(|e| e.into_inner());
                // Only a mod new to the game turns the mod loader on: an update leaves it as the
                // player set it.
                let db = hmm_db(user, exe_dir, mods, owned.is_empty())?;
                // An earlier version of this mod comes off, so nothing it had stays on.
                hmm_switch(&db, &format!("rl_gb_{id}_"), &format!("rl_gb_{id}_0"), &dest.join(&ini))
            })();
            if let Err(e) = done {
                let _ = std::fs::remove_dir_all(&dest);
                return Err(e);
            }
            Ok(vec![format!("dir:{folder}")])
        }
        Loader::Folder { starts_with } => {
            let root = folder_root(unpacked, starts_with)?;
            let mut files = vec![];
            walk(&root, &mut files, 0);
            if files.is_empty() {
                return Err(Error::Msg("This mod's download has no files in it.".into()));
            }
            let folder = own_folder(owned).unwrap_or_else(|| free_folder(mods, &folder_name(name, id)));
            folder_in(&root, mods, &folder)?;
            Ok(vec![format!("dir:{folder}")])
        }
    }
}

/// Copy a mod's files in the mods folder, under these names. `owned`: what an earlier copy of it put
/// there.
fn copy_in(files: &[(PathBuf, String)], mods: &Path, owned: &[String]) -> Result<Vec<String>, Error> {
    if let Some((_, f)) = files.iter().find(|(_, f)| mods.join(f).exists() && !crate::mods::has(owned, f)) {
        return Err(Error::Msg(format!("{f} is already in the game's mods folder, from another mod. Take that one out first.")));
    }
    // Copied beside the mods folder first, then moved in: a failure on the way leaves the folder as
    // it was, the older copy's files included, so trying again works.
    let staged = crate::mods::staging_for(mods);
    let mut put: Vec<String> = vec![];
    let done = (|| -> Result<(), Error> {
        std::fs::create_dir_all(&staged)?;
        for (from, name) in files {
            std::fs::copy(from, staged.join(name)).map_err(|e| crate::defender_msg(e, name))?;
            if !crate::mods::has(&put, name) {
                put.push(name.clone());
            }
        }
        crate::mods::swap_in(&staged, mods, &put)
    })();
    crate::mods::done_with(&staged);
    done.map(|_| put)
}

/// Take a mod out of `mods` again. `loader` None: one this launcher doesn't know, so only its files
/// go. `keep` is what other mods use: those files stay. False when one of its files or folders is
/// still there afterwards (in use, say), so its record stays and it can be taken out again.
pub fn remove(loader: Option<&Loader>, mods: &Path, exe_dir: &Path, id: u64, files: &[String], keep: &[String]) -> bool {
    // Each of its own entries, as the name in `mods` and whether it's a folder.
    let ours: Vec<(&str, bool)> = files
        .iter()
        .filter(|f| !crate::mods::has(keep, f))
        .map(|f| f.strip_prefix("dir:").map_or((f.as_str(), false), |d| (d, true)))
        .filter(|(n, _)| plain_name(n))
        .collect();
    for (n, dir) in &ours {
        let _ = if *dir { std::fs::remove_dir_all(mods.join(n)) } else { std::fs::remove_file(mods.join(n)) };
    }
    if let Some(Loader::Hmm { user }) = loader {
        let _g = DB_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(db) = hmm_db_now(user, exe_dir) {
            let _ = hmm_disable(&db, &format!("rl_gb_{id}_"));
        }
    }
    ours.iter().all(|(n, _)| !mods.join(n).exists())
}

/// ModsDB.ini is read, changed and written whole: one change at a time.
static DB_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

// ---------- Hedge Mod Manager's files ----------

/// A small INI: sections in order, keys in order, values without their quotes.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Ini(pub Vec<(String, Vec<(String, String)>)>);

impl Ini {
    pub fn parse(text: &str) -> Ini {
        let mut out: Vec<(String, Vec<(String, String)>)> = vec![];
        for line in text.trim_start_matches('\u{feff}').lines() {
            let l = line.trim();
            if l.is_empty() || l.starts_with(';') || l.starts_with('#') {
                continue;
            }
            if l.starts_with('[') && l.ends_with(']') {
                out.push((l[1..l.len() - 1].to_string(), vec![]));
                continue;
            }
            let Some((k, v)) = l.split_once('=') else { continue };
            let v = v.trim();
            let v = v.strip_prefix('"').and_then(|x| x.strip_suffix('"')).unwrap_or(v);
            if out.is_empty() {
                out.push((String::new(), vec![]));
            }
            out.last_mut().unwrap().1.push((k.trim().to_string(), v.to_string()));
        }
        Ini(out)
    }
    pub fn get(&self, sec: &str, key: &str) -> Option<&str> {
        self.0.iter().find(|(s, _)| s.eq_ignore_ascii_case(sec))?.1.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.as_str())
    }
    pub fn set(&mut self, sec: &str, key: &str, value: &str) {
        let i = match self.0.iter().position(|(s, _)| s.eq_ignore_ascii_case(sec)) {
            Some(i) => i,
            None => {
                self.0.push((sec.to_string(), vec![]));
                self.0.len() - 1
            }
        };
        let kv = &mut self.0[i].1;
        match kv.iter_mut().find(|(k, _)| k.eq_ignore_ascii_case(key)) {
            Some(x) => x.1 = value.to_string(),
            None => kv.push((key.to_string(), value.to_string())),
        }
    }
    pub fn remove(&mut self, sec: &str, key: &str) {
        if let Some((_, kv)) = self.0.iter_mut().find(|(s, _)| s.eq_ignore_ascii_case(sec)) {
            kv.retain(|(k, _)| !k.eq_ignore_ascii_case(key));
        }
    }
    /// Written the way Hedge Mod Manager writes it: every value in quotes.
    pub fn text(&self) -> String {
        let mut s = String::new();
        for (sec, kv) in &self.0 {
            if !sec.is_empty() {
                if !s.is_empty() {
                    s.push('\n');
                }
                s += &format!("[{sec}]\n");
            }
            for (k, v) in kv {
                s += &format!("{k}=\"{v}\"\n");
            }
        }
        s
    }
}

/// The game's user folder: next to the program when it runs portable, else its folder in
/// AppData\Roaming (~/.config on Linux, Application Support on a Mac).
pub fn hmm_user(user: &str, exe_dir: &Path) -> PathBuf {
    if exe_dir.join("portable.txt").is_file() {
        return exe_dir.to_path_buf();
    }
    dirs::config_dir().unwrap_or_else(|| exe_dir.to_path_buf()).join(user)
}

/// The ModsDB.ini the game reads: the one cpkredir.ini names (Hedge Mod Manager's, when it's been
/// used), or a new one in the mods folder, named in a new cpkredir.ini.
fn cpkredir(user: &str, exe_dir: &Path) -> PathBuf {
    let dir = hmm_user(user, exe_dir);
    [dir.join("cpkredir.ini"), exe_dir.join("cpkredir.ini")].into_iter().find(|p| p.is_file()).unwrap_or_else(|| dir.join("cpkredir.ini"))
}

/// The ModsDB.ini in use, when there is one; nothing is made or changed.
pub fn hmm_db_now(user: &str, exe_dir: &Path) -> Option<PathBuf> {
    let cfg = Ini::parse(&std::fs::read_to_string(cpkredir(user, exe_dir)).ok()?);
    let db = cfg.get("CPKREDIR", "ModsDbIni").map(PathBuf::from).filter(|p| !p.as_os_str().is_empty())?;
    db.is_file().then_some(db)
}

/// The ModsDB.ini to use, made and named in cpkredir.ini when there's none. `turn_on`: the mod
/// loader is turned on too when the player turned it off.
pub fn hmm_db(user: &str, exe_dir: &Path, mods: &Path, turn_on: bool) -> Result<PathBuf, Error> {
    let cfg_path = cpkredir(user, exe_dir);
    let mut cfg = Ini::parse(&std::fs::read_to_string(&cfg_path).unwrap_or_default());
    let named = cfg.get("CPKREDIR", "ModsDbIni").map(PathBuf::from).filter(|p| !p.as_os_str().is_empty());
    let db = named.clone().unwrap_or_else(|| mods.join("ModsDB.ini"));
    let off = cfg.get("CPKREDIR", "Enabled").map(|v| v == "0" || v.eq_ignore_ascii_case("false")).unwrap_or(false);
    if named.is_none() || (turn_on && off) {
        cfg.set("CPKREDIR", "Enabled", "1");
        cfg.set("CPKREDIR", "ModsDbIni", &db.display().to_string());
        if let Some(p) = cfg_path.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::write(&cfg_path, cfg.text())?;
    }
    if !db.is_file() {
        if let Some(p) = db.parent() {
            std::fs::create_dir_all(p)?;
        }
        let mut d = Ini::default();
        d.set("Main", "ActiveModCount", "0");
        d.0.push(("Mods".into(), vec![]));
        std::fs::write(&db, d.text())?;
    }
    Ok(db)
}

fn active(db: &Ini) -> Vec<String> {
    let n: usize = db.get("Main", "ActiveModCount").and_then(|v| v.parse().ok()).unwrap_or(0);
    (0..n).filter_map(|i| db.get("Main", &format!("ActiveMod{i}")).map(str::to_string)).collect()
}

fn set_active(db: &mut Ini, list: &[String]) {
    let old: usize = db.get("Main", "ActiveModCount").and_then(|v| v.parse().ok()).unwrap_or(0);
    for i in 0..old.max(list.len()) {
        db.remove("Main", &format!("ActiveMod{i}"));
    }
    db.set("Main", "ActiveModCount", &list.len().to_string());
    for (i, m) in list.iter().enumerate() {
        db.set("Main", &format!("ActiveMod{i}"), m);
    }
}

/// Point the mod manager at a mod's new copy, with every earlier entry of it (`prefix`) gone, in one
/// write: a failure or a stop between two writes would leave the mod off while its old folder and
/// record stay. A mod new to the list goes on, last. An update keeps what the player set in the mod
/// manager: a mod they turned off stays off, and one that was on keeps its place in the load order.
pub fn hmm_switch(db_path: &Path, prefix: &str, id: &str, mod_ini: &Path) -> Result<(), Error> {
    let mut db = read_db(db_path)?;
    let known = !listed(&db, prefix).is_empty();
    let was_at = active(&db).iter().position(|m| m.starts_with(prefix));
    turn_off(&mut db, prefix);
    db.set("Mods", id, &mod_ini.display().to_string());
    let mut list = active(&db);
    let turned_off = known && was_at.is_none();
    if !turned_off {
        // The earlier entries before it are still there, so its old place is the same index.
        list.insert(was_at.unwrap_or(list.len()), id.to_string());
    }
    set_active(&mut db, &list);
    std::fs::write(db_path, db.text())?;
    Ok(())
}

/// Take the launcher's mods with this id prefix out of ModsDB.ini.
pub fn hmm_disable(db_path: &Path, prefix: &str) -> Result<(), Error> {
    let mut db = read_db(db_path)?;
    turn_off(&mut db, prefix);
    std::fs::write(db_path, db.text())?;
    Ok(())
}

/// ModsDB.ini as it is, or empty when there's none yet. One that's there but can't be read isn't
/// taken as empty: writing that back would lose every other mod and the load order.
fn read_db(db_path: &Path) -> Result<Ini, Error> {
    match std::fs::read_to_string(db_path) {
        Ok(text) => Ok(Ini::parse(&text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Ini::default()),
        Err(e) => Err(e.into()),
    }
}

/// The mod manager's entries with this id prefix, on or off.
fn listed(db: &Ini, prefix: &str) -> Vec<String> {
    let mods = db.0.iter().find(|(s, _)| s.eq_ignore_ascii_case("Mods"));
    mods.map(|(_, kv)| kv.iter().map(|(k, _)| k.clone()).filter(|k| k.starts_with(prefix)).collect()).unwrap_or_default()
}

fn turn_off(db: &mut Ini, prefix: &str) {
    let keys = listed(db, prefix);
    for k in &keys {
        db.remove("Mods", k);
    }
    let list: Vec<String> = active(db).into_iter().filter(|m| !m.starts_with(prefix)).collect();
    set_active(db, &list);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-gb-{n}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn unpacks_zip_and_7z_safely() {
        let d = tmp("x");
        let zip = d.join("m.zip");
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
            let o = zip::write::SimpleFileOptions::default();
            for n in ["Cool Mod/mod.ini", "Cool Mod/disk/a.ar", "../evil.txt"] {
                z.start_file(n, o).unwrap();
                z.write_all(b"x").unwrap();
            }
            z.finish().unwrap();
        }
        let out = d.join("out");
        extract(&zip, &out).unwrap();
        assert!(out.join("Cool Mod/mod.ini").is_file());
        assert!(!d.join("evil.txt").exists());
        // 7z: made with the same crate.
        let src = d.join("src");
        std::fs::create_dir_all(src.join("pack")).unwrap();
        std::fs::write(src.join("pack/cool.o2r"), b"o2r").unwrap();
        let sz = d.join("m.7z");
        sevenz_rust::compress_to_path(&src, &sz).unwrap();
        let out7 = d.join("out7");
        extract(&sz, &out7).unwrap();
        let mut found = vec![];
        walk(&out7, &mut found, 0);
        assert!(found.iter().any(|f| f.ends_with("cool.o2r")));
        let bogus = d.join("x.bin");
        std::fs::write(&bogus, b"hello world").unwrap();
        assert!(extract(&bogus, &d.join("o3")).is_err());
    }

    #[test]
    fn installs_for_each_loader() {
        let d = tmp("inst");
        let game = d.join("game");
        std::fs::create_dir_all(&game).unwrap();
        std::fs::write(game.join("portable.txt"), b"").unwrap();
        let un = d.join("un");
        std::fs::create_dir_all(un.join("Pack/textures")).unwrap();
        std::fs::write(un.join("Pack/hd.o2r"), b"x").unwrap();
        std::fs::write(un.join("Pack/readme.txt"), b"x").unwrap();
        // otr
        let f = install(&Loader::Otr, &un, &game.join("mods"), &game, "HD Pack", 5, &[], None).unwrap();
        assert_eq!(f, vec!["hd.o2r"]);
        assert!(game.join("mods/hd.o2r").is_file());
        // Another mod with the same file can't overwrite it.
        assert!(install(&Loader::Otr, &un, &game.join("mods"), &game, "HD Pack", 6, &[], None).is_err());
        assert!(install(&Loader::Otr, &un, &game.join("mods"), &game, "HD Pack", 5, &f, None).is_ok());
        remove(Some(&Loader::Otr), &game.join("mods"), &game, 5, &f, &[]);
        assert!(!game.join("mods/hd.o2r").exists());
        // hmm: no mod.ini, no install
        let hmm = Loader::Hmm { user: "UnleashedRecomp".into() };
        assert!(install(&hmm, &un, &game.join("mods"), &game, "HD Pack", 5, &[], None).is_err());
        std::fs::create_dir_all(un.join("Pack/Miku")).unwrap();
        std::fs::write(un.join("Pack/Miku/mod.ini"), b"[Main]\nIncludeDirCount=1\nIncludeDir0=\".\"\n").unwrap();
        // Someone's Hedge Mod Manager setup already: kept, ours added.
        std::fs::write(game.join("cpkredir.ini"), "[CPKREDIR]\nEnabled=\"1\"\nModsDbIni=\"".to_string() + &game.join("hmm/ModsDB.ini").display().to_string() + "\"\n").unwrap();
        std::fs::create_dir_all(game.join("hmm")).unwrap();
        std::fs::write(game.join("hmm/ModsDB.ini"), "[Main]\nActiveModCount=\"1\"\nActiveMod0=\"theirs\"\n\n[Mods]\ntheirs=\"C:\\x\\mod.ini\"\n").unwrap();
        let f = install(&hmm, &un, &game.join("mods"), &game, "Hatsune Miku over Chip", 7, &[], None).unwrap();
        assert_eq!(f, vec!["dir:Hatsune Miku over Chip"]);
        assert!(game.join("mods/Hatsune Miku over Chip/mod.ini").is_file());
        let db = Ini::parse(&std::fs::read_to_string(game.join("hmm/ModsDB.ini")).unwrap());
        assert_eq!(db.get("Main", "ActiveModCount"), Some("2"));
        assert_eq!(db.get("Main", "ActiveMod0"), Some("theirs"));
        assert_eq!(db.get("Main", "ActiveMod1"), Some("rl_gb_7_0"));
        assert!(db.get("Mods", "rl_gb_7_0").unwrap().ends_with("mod.ini"));
        remove(Some(&hmm), &game.join("mods"), &game, 7, &f, &[]);
        assert!(!game.join("mods/Hatsune Miku over Chip").exists());
        let db = Ini::parse(&std::fs::read_to_string(game.join("hmm/ModsDB.ini")).unwrap());
        assert_eq!(db.get("Main", "ActiveModCount"), Some("1"));
        assert_eq!(db.get("Mods", "rl_gb_7_0"), None);
        assert_eq!(db.get("Mods", "theirs"), Some("C:\\x\\mod.ini"));
        // No setup yet: a new cpkredir.ini (in the portable game's folder) and ModsDB.ini.
        std::fs::remove_file(game.join("cpkredir.ini")).unwrap();
        install(&hmm, &un, &game.join("mods"), &game, "Miku", 8, &[], None).unwrap();
        let cfg = Ini::parse(&std::fs::read_to_string(game.join("cpkredir.ini")).unwrap());
        assert!(cfg.get("CPKREDIR", "ModsDbIni").unwrap().ends_with("ModsDB.ini"));
        assert!(game.join("mods/ModsDB.ini").is_file());
        // A mod in versions: the window is asked which, and only that one goes on. A mod.ini
        // inside another mod's folder isn't a version of its own.
        std::fs::create_dir_all(un.join("Pack/Blue/extra")).unwrap();
        std::fs::write(un.join("Pack/Blue/Mod.ini"), b"[Main]\n").unwrap();
        std::fs::write(un.join("Pack/Blue/extra/mod.ini"), b"[Main]\n").unwrap();
        let e = install(&hmm, &un, &game.join("mods"), &game, "Colors", 9, &[], None).unwrap_err().to_string();
        assert!(e.contains("variants:") && e.contains("Pack / Blue") && e.contains("Pack / Miku") && !e.contains("extra"), "{e}");
        let f = install(&hmm, &un, &game.join("mods"), &game, "Colors", 9, &[], Some("Pack / Blue")).unwrap();
        assert_eq!(f, vec!["dir:Colors - Blue"]);
        let db = Ini::parse(&std::fs::read_to_string(game.join("mods/ModsDB.ini")).unwrap());
        assert!(db.get("Mods", "rl_gb_9_0").unwrap().ends_with("Mod.ini"));
        // Again (an update): still one entry.
        let f2 = install(&hmm, &un, &game.join("mods"), &game, "Colors", 9, &f, Some("Pack / Blue")).unwrap();
        let db = Ini::parse(&std::fs::read_to_string(game.join("mods/ModsDB.ini")).unwrap());
        assert_eq!(db.get("Main", "ActiveModCount"), Some("2"));
        remove(Some(&hmm), &game.join("mods"), &game, 9, &f2, &[]);
        // Taking a mod out doesn't make any files.
        let bare = d.join("bare");
        std::fs::create_dir_all(&bare).unwrap();
        std::fs::write(bare.join("portable.txt"), b"").unwrap();
        remove(Some(&hmm), &bare.join("mods"), &bare, 1, &["dir:x".into()], &[]);
        assert!(!bare.join("cpkredir.ini").exists());
        // A byte order mark doesn't hide the first section.
        assert_eq!(Ini::parse("\u{feff}[Main]\nA=\"1\"\n").get("Main", "A"), Some("1"));
    }

    #[test]
    fn a_loader_comes_back_from_its_record() {
        let hmm = Loader::Hmm { user: "UnleashedRecomp".into() };
        assert_eq!(Loader::from_record(&hmm.record()), Some(hmm));
        assert_eq!(Loader::from_record(&serde_json::json!({"kind": "pak"})), None);
        assert_eq!(Loader::from_record(&Value::Null), None);
    }

    #[test]
    fn a_folder_loader_from_its_record_is_the_games_own() {
        let cars = Loader::Folder { starts_with: vec!["cars".into()] };
        assert_eq!(Loader::from_record(&cars.record()), Some(cars));
    }

    #[test]
    fn loaders_of_different_kinds_differ() {
        assert_ne!(Loader::Folder { starts_with: vec![] }, Loader::Otr);
        assert_ne!(Loader::Nrm { data: "A".into() }, Loader::Nrm { data: "B".into() });
    }

    #[test]
    fn two_user_folders_share_a_portable_games_list() {
        let d = tmp("same-list");
        let (old, new) = (Loader::Hmm { user: "rl-old".into() }, Loader::Hmm { user: "rl-new".into() });
        assert!(!old.same_list(&new, &d));
        std::fs::write(d.join("portable.txt"), b"").unwrap();
        hmm_db("rl-new", &d, &d.join("mods"), true).unwrap();
        assert!(old.same_list(&new, &d));
        assert!(!old.same_list(&Loader::Otr, &d));
    }

    #[test]
    fn a_mod_with_an_unknown_loader_still_comes_out() {
        let d = tmp("unknown");
        std::fs::create_dir_all(d.join("mods/Cool")).unwrap();
        std::fs::write(d.join("mods/shared.bin"), b"x").unwrap();
        remove(None, &d.join("mods"), &d, 1, &["dir:Cool".into(), "shared.bin".into()], &["shared.bin".into()]);
        assert!(!d.join("mods/Cool").exists());
        assert!(d.join("mods/shared.bin").is_file());
    }

    #[test]
    fn remove_says_when_every_file_is_out_and_a_kept_one_doesnt_count() {
        let d = tmp("all-out");
        std::fs::create_dir_all(d.join("mods/Cool")).unwrap();
        std::fs::write(d.join("mods/shared.bin"), b"x").unwrap();
        assert!(remove(None, &d.join("mods"), &d, 1, &["dir:Cool".into(), "shared.bin".into()], &["shared.bin".into()]));
    }

    #[test]
    fn remove_says_when_a_file_stays() {
        let d = tmp("stays");
        // A folder where the record names a file: removing it as a file fails, so it stays.
        std::fs::create_dir_all(d.join("mods/busy.pak/x")).unwrap();
        assert!(!remove(None, &d.join("mods"), &d, 1, &["busy.pak".into()], &[]));
    }

    #[test]
    fn an_update_in_hedge_mod_manager_switches_the_mod_over_in_one_write() {
        let d = tmp("hmm-switch");
        let db_path = d.join("ModsDB.ini");
        std::fs::write(&db_path, "[Main]\nActiveModCount=\"2\"\nActiveMod0=\"theirs\"\nActiveMod1=\"rl_gb_7_0\"\n\n[Mods]\ntheirs=\"C:\\x\\mod.ini\"\nrl_gb_7_0=\"C:\\old\\mod.ini\"\n").unwrap();
        hmm_switch(&db_path, "rl_gb_7_", "rl_gb_7_0", Path::new("C:\\new\\mod.ini")).unwrap();
        let db = Ini::parse(&std::fs::read_to_string(&db_path).unwrap());
        assert_eq!(db.get("Main", "ActiveModCount"), Some("2"));
        assert_eq!(db.get("Mods", "rl_gb_7_0"), Some("C:\\new\\mod.ini"));
        assert_eq!(db.get("Mods", "theirs"), Some("C:\\x\\mod.ini"));
    }

    /// A ModsDB.ini in its own folder with `text`, and the path to it.
    fn mods_db(n: &str, text: &str) -> PathBuf {
        let db_path = tmp(n).join("ModsDB.ini");
        std::fs::write(&db_path, text).unwrap();
        db_path
    }

    #[test]
    fn an_update_keeps_the_mods_place_in_the_load_order() {
        let db_path = mods_db("hmm-place", "[Main]\nActiveModCount=\"2\"\nActiveMod0=\"rl_gb_7_0\"\nActiveMod1=\"theirs\"\n\n[Mods]\ntheirs=\"C:\\x\\mod.ini\"\nrl_gb_7_0=\"C:\\old\\mod.ini\"\n");
        hmm_switch(&db_path, "rl_gb_7_", "rl_gb_7_0", Path::new("C:\\new\\mod.ini")).unwrap();
        let db = Ini::parse(&std::fs::read_to_string(&db_path).unwrap());
        assert_eq!(db.get("Main", "ActiveMod0"), Some("rl_gb_7_0"));
        assert_eq!(db.get("Main", "ActiveMod1"), Some("theirs"));
    }

    #[test]
    fn an_update_of_a_mod_turned_off_leaves_it_off() {
        let db_path = mods_db("hmm-off", "[Main]\nActiveModCount=\"1\"\nActiveMod0=\"theirs\"\n\n[Mods]\ntheirs=\"C:\\x\\mod.ini\"\nrl_gb_7_0=\"C:\\old\\mod.ini\"\n");
        hmm_switch(&db_path, "rl_gb_7_", "rl_gb_7_0", Path::new("C:\\new\\mod.ini")).unwrap();
        let db = Ini::parse(&std::fs::read_to_string(&db_path).unwrap());
        assert_eq!(db.get("Main", "ActiveModCount"), Some("1"));
        assert_eq!(db.get("Mods", "rl_gb_7_0"), Some("C:\\new\\mod.ini"));
    }

    #[test]
    fn a_mod_new_to_the_mod_manager_goes_on_last() {
        let db_path = mods_db("hmm-new", "[Main]\nActiveModCount=\"1\"\nActiveMod0=\"theirs\"\n\n[Mods]\ntheirs=\"C:\\x\\mod.ini\"\n");
        hmm_switch(&db_path, "rl_gb_7_", "rl_gb_7_0", Path::new("C:\\new\\mod.ini")).unwrap();
        let db = Ini::parse(&std::fs::read_to_string(&db_path).unwrap());
        assert_eq!(db.get("Main", "ActiveMod1"), Some("rl_gb_7_0"));
    }

    #[test]
    fn an_update_leaves_a_mod_loader_turned_off_off() {
        let d = tmp("hmm-loader-off");
        std::fs::write(d.join("portable.txt"), b"").unwrap();
        let db = d.join("ModsDB.ini");
        std::fs::write(d.join("cpkredir.ini"), format!("[CPKREDIR]\nEnabled=\"0\"\nModsDbIni=\"{}\"\n", db.display())).unwrap();
        hmm_db("rl-off", &d, &d.join("mods"), false).unwrap();
        let cfg = Ini::parse(&std::fs::read_to_string(d.join("cpkredir.ini")).unwrap());
        assert_eq!(cfg.get("CPKREDIR", "Enabled"), Some("0"));
    }

    #[test]
    fn a_new_mod_turns_a_mod_loader_turned_off_on() {
        let d = tmp("hmm-loader-on");
        std::fs::write(d.join("portable.txt"), b"").unwrap();
        let db = d.join("ModsDB.ini");
        std::fs::write(d.join("cpkredir.ini"), format!("[CPKREDIR]\nEnabled=\"0\"\nModsDbIni=\"{}\"\n", db.display())).unwrap();
        hmm_db("rl-on", &d, &d.join("mods"), true).unwrap();
        let cfg = Ini::parse(&std::fs::read_to_string(d.join("cpkredir.ini")).unwrap());
        assert_eq!(cfg.get("CPKREDIR", "Enabled"), Some("1"));
    }

    #[test]
    fn a_mods_list_that_cant_be_read_is_never_written_over() {
        let d = tmp("hmm-unreadable");
        // A folder where ModsDB.ini should be: it's there, and reading it fails.
        let db_path = d.join("ModsDB.ini");
        std::fs::create_dir_all(&db_path).unwrap();
        assert!(hmm_switch(&db_path, "rl_gb_7_", "rl_gb_7_0", Path::new("C:\\new\\mod.ini")).is_err());
        assert!(db_path.is_dir());
    }

    #[test]
    fn a_failed_install_leaves_nothing_and_the_retry_works() {
        let d = tmp("halfway");
        let mods = d.join("mods");
        std::fs::create_dir_all(&mods).unwrap();
        std::fs::write(d.join("a.o2r"), b"a").unwrap();
        // The second file can't be read (an antivirus took it, say).
        let files = [(d.join("a.o2r"), "a.o2r".to_string()), (d.join("b.o2r"), "b.o2r".to_string())];
        assert!(copy_in(&files, &mods, &[]).is_err());
        assert!(!mods.join("a.o2r").exists());
        std::fs::write(d.join("b.o2r"), b"b").unwrap();
        assert_eq!(copy_in(&files, &mods, &[]).unwrap(), vec!["a.o2r", "b.o2r"]);
    }

    #[test]
    fn a_failed_update_keeps_the_files_the_mod_already_had() {
        let d = tmp("halfway-update");
        let mods = d.join("mods");
        std::fs::create_dir_all(&mods).unwrap();
        std::fs::write(mods.join("a.o2r"), b"old").unwrap();
        std::fs::write(d.join("a.o2r"), b"new").unwrap();
        let files = [(d.join("a.o2r"), "a.o2r".to_string()), (d.join("gone.o2r"), "gone.o2r".to_string())];
        assert!(copy_in(&files, &mods, &["a.o2r".to_string()]).is_err());
        assert_eq!(std::fs::read(mods.join("a.o2r")).unwrap(), b"old");
    }

    /// A folder mod unpacked in `d/un`, with one file in it.
    fn folder_mod(d: &Path, file: &str, text: &[u8]) -> PathBuf {
        let un = d.join("un");
        let _ = std::fs::remove_dir_all(&un);
        let at = un.join(file);
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        std::fs::write(&at, text).unwrap();
        un
    }

    /// A folder mod unpacked in `d/un` whose file is too many folders down to copy.
    fn too_deep_mod(d: &Path) -> PathBuf {
        let un = folder_mod(d, "readme.txt", b"x");
        let deep = (0..14).fold(un.join("textures"), |p, i| p.join(format!("d{i}")));
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("a.png"), b"x").unwrap();
        un
    }

    /// The staging folders left beside the mods folder.
    fn staging_left(d: &Path) -> usize {
        std::fs::read_dir(d).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(".rl-mod-new-")).count()
    }

    #[test]
    fn a_folder_mod_goes_in_its_own_folder_in_the_mods_folder() {
        let d = tmp("fold-in");
        let un = folder_mod(&d, "textures/a.png", b"x");
        std::fs::write(un.join("readme.txt"), b"x").unwrap();
        let f = install(&Loader::Folder { starts_with: vec![] }, &un, &d.join("mods"), &d, "HD Textures", 5, &[], None).unwrap();
        assert_eq!(f, vec!["dir:HD Textures"]);
        assert!(d.join("mods/HD Textures/textures/a.png").is_file());
        assert!(d.join("mods/HD Textures/readme.txt").is_file());
        assert_eq!(staging_left(&d), 0);
    }

    #[test]
    fn a_folder_mod_wrapped_in_one_folder_comes_out_of_it() {
        let d = tmp("fold-wrap");
        let un = folder_mod(&d, "Pack/textures/a.png", b"x");
        std::fs::create_dir_all(un.join("__MACOSX")).unwrap();
        std::fs::write(un.join("Thumbs.db"), b"x").unwrap();
        install(&Loader::Folder { starts_with: vec![] }, &un, &d.join("mods"), &d, "Fix", 5, &[], None).unwrap();
        assert!(d.join("mods/Fix/textures/a.png").is_file());
    }

    #[test]
    fn a_folder_mod_whose_name_is_taken_gets_a_number() {
        let d = tmp("fold-clash");
        std::fs::create_dir_all(d.join("mods/Fix")).unwrap();
        let un = folder_mod(&d, "a.bin", b"x");
        let f = install(&Loader::Folder { starts_with: vec![] }, &un, &d.join("mods"), &d, "Fix", 5, &[], None).unwrap();
        assert_eq!(f, vec!["dir:Fix (2)"]);
        assert!(d.join("mods/Fix (2)/a.bin").is_file());
    }

    #[test]
    fn a_folder_mod_update_keeps_its_folder() {
        let d = tmp("fold-update");
        let mods = d.join("mods");
        let old = install(&Loader::Folder { starts_with: vec![] }, &folder_mod(&d, "old.bin", b"1"), &mods, &d, "Fix", 5, &[], None).unwrap();
        let new = install(&Loader::Folder { starts_with: vec![] }, &folder_mod(&d, "new.bin", b"2"), &mods, &d, "Fix v2", 5, &old, None).unwrap();
        assert_eq!(new, old);
        assert!(mods.join("Fix/new.bin").is_file());
        assert!(!mods.join("Fix/old.bin").exists());
        assert!(!mods.join("Fix (2)").exists());
        assert_eq!(staging_left(&d), 0);
    }

    #[test]
    fn a_failed_folder_mod_update_keeps_the_old_folder() {
        let d = tmp("fold-update-fails");
        let mods = d.join("mods");
        let old = install(&Loader::Folder { starts_with: vec![] }, &folder_mod(&d, "old.bin", b"1"), &mods, &d, "Fix", 5, &[], None).unwrap();
        assert!(install(&Loader::Folder { starts_with: vec![] }, &too_deep_mod(&d), &mods, &d, "Fix", 5, &old, None).is_err());
        assert_eq!(std::fs::read(mods.join("Fix/old.bin")).unwrap(), b"1");
        assert!(!mods.join("Fix/readme.txt").exists());
        assert_eq!(staging_left(&d), 0);
    }

    #[test]
    fn a_folder_mod_comes_out_whole() {
        let d = tmp("fold-remove");
        let mods = d.join("mods");
        let f = install(&Loader::Folder { starts_with: vec![] }, &folder_mod(&d, "textures/a.png", b"x"), &mods, &d, "Fix", 5, &[], None).unwrap();
        assert!(remove(Some(&Loader::Folder { starts_with: vec![] }), &mods, &d, 5, &f, &[]));
        assert!(!mods.join("Fix").exists());
    }

    #[test]
    fn a_folder_mod_with_no_files_is_refused() {
        let d = tmp("fold-empty");
        let un = d.join("un");
        std::fs::create_dir_all(un.join("Pack/empty")).unwrap();
        let got = install(&Loader::Folder { starts_with: vec![] }, &un, &d.join("mods"), &d, "Fix", 5, &[], None);
        assert!(matches!(got, Err(Error::Msg(m)) if m == "This mod's download has no files in it."));
        assert!(!d.join("mods/Fix").exists());
    }

    fn starting_with(names: &[&str]) -> Loader {
        Loader::Folder { starts_with: names.iter().map(|n| n.to_string()).collect() }
    }

    /// SLASH DRIVE for DiRT 3 as GameBanana has it: its files in "DiRT 3", screenshots beside them.
    fn slash_drive(d: &Path) -> PathBuf {
        let un = folder_mod(d, "DiRT 3/cars/models/car.bin", b"x");
        std::fs::create_dir_all(un.join("Screenshots")).unwrap();
        std::fs::write(un.join("Screenshots/1.jpg"), b"x").unwrap();
        std::fs::write(un.join("render.jpg"), b"x").unwrap();
        un
    }

    #[test]
    fn a_folder_mod_starts_at_the_folder_that_holds_a_name_the_game_gives() {
        let d = tmp("starts-slash-drive");
        let mods = d.join("mods");
        install(&starting_with(&["cars"]), &slash_drive(&d), &mods, &d, "SLASH DRIVE", 243076, &[], None).unwrap();
        assert!(mods.join("SLASH DRIVE/cars/models/car.bin").is_file());
        assert!(!mods.join("SLASH DRIVE/Screenshots").exists());
        assert!(!mods.join("SLASH DRIVE/render.jpg").exists());
        assert!(!mods.join("SLASH DRIVE/DiRT 3").exists());
    }

    #[test]
    fn a_folder_mod_that_is_only_the_named_folder_keeps_it() {
        let d = tmp("starts-plain");
        let mods = d.join("mods");
        install(&starting_with(&["cars"]), &folder_mod(&d, "cars/car.bin", b"x"), &mods, &d, "Car", 5, &[], None).unwrap();
        assert!(mods.join("Car/cars/car.bin").is_file());
    }

    #[test]
    fn a_folder_mod_name_is_found_further_down_in_any_case() {
        let d = tmp("starts-deep");
        let mods = d.join("mods");
        let un = folder_mod(&d, "Mod/Files/RomFS/data.bin", b"x");
        std::fs::write(un.join("Mod/readme.txt"), b"x").unwrap();
        install(&starting_with(&["romfs", "exefs"]), &un, &mods, &d, "Fix", 5, &[], None).unwrap();
        assert!(mods.join("Fix/RomFS/data.bin").is_file());
        assert!(!mods.join("Fix/readme.txt").exists());
    }

    #[test]
    fn a_folder_mod_name_matches_in_any_case_beyond_ascii() {
        let d = tmp("starts-unicode");
        let mods = d.join("mods");
        let un = folder_mod(&d, "Pack/ÉQUIPEMENTS/a.bin", b"x");
        install(&starting_with(&["équipements"]), &un, &mods, &d, "Fix", 5, &[], None).unwrap();
        assert!(mods.join("Fix/ÉQUIPEMENTS/a.bin").is_file());
    }

    #[test]
    fn a_folder_mod_in_versions_is_refused() {
        let d = tmp("starts-variants");
        let mods = d.join("mods");
        let un = folder_mod(&d, "Blue/cars/car.bin", b"x");
        std::fs::create_dir_all(un.join("Red/cars")).unwrap();
        std::fs::write(un.join("Red/cars/car.bin"), b"x").unwrap();
        let got = install(&starting_with(&["cars"]), &un, &mods, &d, "Car", 5, &[], None);
        assert!(matches!(got, Err(Error::Msg(m)) if m == LAID_OUT_WRONG));
        assert!(!mods.join("Car").exists());
    }

    #[test]
    fn a_folder_mod_without_a_name_the_game_gives_is_refused() {
        let d = tmp("starts-none");
        let mods = d.join("mods");
        let got = install(&starting_with(&["cars"]), &folder_mod(&d, "Pack/tracks/a.bin", b"x"), &mods, &d, "Car", 5, &[], None);
        assert!(matches!(got, Err(Error::Msg(m)) if m == LAID_OUT_WRONG));
        assert!(!mods.join("Car").exists());
        assert_eq!(staging_left(&d), 0);
    }

    #[test]
    fn without_starts_with_a_folder_mod_goes_in_as_it_always_did() {
        let d = tmp("starts-unset");
        let mods = d.join("mods");
        install(&starting_with(&[]), &slash_drive(&d), &mods, &d, "SLASH DRIVE", 5, &[], None).unwrap();
        assert!(mods.join("SLASH DRIVE/DiRT 3/cars/models/car.bin").is_file());
        assert!(mods.join("SLASH DRIVE/render.jpg").is_file());
    }

    #[test]
    fn without_starts_with_a_lone_folder_is_still_lifted() {
        let d = tmp("starts-unset-lift");
        let mods = d.join("mods");
        install(&starting_with(&[]), &folder_mod(&d, "cars/car.bin", b"x"), &mods, &d, "Car", 5, &[], None).unwrap();
        assert!(mods.join("Car/car.bin").is_file());
    }

    #[test]
    fn a_mod_nested_too_deep_is_refused_not_cut_short() {
        let d = tmp("too-deep");
        let got = copy_dir(&too_deep_mod(&d), &d.join("copy"), 0);
        assert_eq!(got.unwrap_err().to_string(), TOO_DEEP);
    }

    #[test]
    fn unpacks_rar() {
        // A sample from the unrar crate itself, when it's in the local registry.
        let Some(src) = std::fs::read_dir(dirs::home_dir().unwrap().join(".cargo/registry/src")).ok().and_then(|mut r| r.find_map(|e| {
            let p = e.ok()?.path().join("unrar-0.5.8/data/solid.rar");
            p.is_file().then_some(p)
        })) else { return };
        let d = tmp("rar");
        extract(&src, &d.join("out")).unwrap();
        let mut found = vec![];
        walk(&d.join("out"), &mut found, 0);
        assert!(!found.is_empty());
    }

    #[test]
    fn folder_names() {
        assert_eq!(folder_name("Hatsune Miku: over Chip!", 1), "Hatsune Miku over Chip");
        assert_eq!(folder_name("../..", 4), "GameBanana 4");
    }
}
