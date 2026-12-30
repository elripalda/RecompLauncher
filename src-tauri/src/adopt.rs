//! Recomps the player already has: added to Steam as non-Steam games, installed by another launcher,
//! or in a folder they point at. Each one is matched to its recomp in the catalog and added to the
//! Library where it is (or moved into the Recomp Library), and from then on it updates like any other.

use crate::{catalog, install, library::{Installed, Library}, shortcuts, App, Error};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

type Res<T> = Result<T, Error>;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Found {
    /// The recomp in the catalog it matched, or empty when it couldn't tell.
    pub id: String,
    /// What it's called where it was found.
    pub name: String,
    /// Its folder.
    pub path: PathBuf,
    /// The program, relative to `path`.
    pub exe: Option<PathBuf>,
    /// The release it's on, when that's known (another launcher may write it down); empty means "not known".
    pub tag: String,
    /// steam, launcher (another launcher's library), appimage (one kept outside any launcher),
    /// library (the player's own Recomp Library) or folder.
    pub from: String,
    /// Already in the Library (the same folder, or the same recomp).
    pub have: bool,
    /// Its project's link, when the place it came from names one.
    #[serde(default)]
    pub link: String,
    /// The match is certain: its project is the recomp's.
    #[serde(default)]
    pub sure: bool,
    /// Only in another launcher's list, not on this PC.
    #[serde(default)]
    pub missing: bool,
    /// Hidden in the launcher it came from.
    #[serde(default)]
    pub hidden: bool,
    /// When it isn't sure: the closest recomps by name, best first.
    #[serde(default)]
    pub guesses: Vec<String>,
}

// ---------- matching a name to a recomp ----------

fn norm(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase()
}

/// Program and folder names any game can have.
fn generic(n: &str) -> bool {
    matches!(n, "launcher" | "game" | "games" | "play" | "start" | "setup" | "main" | "client" | "release" | "windows" | "win64" | "portable" | "default" | "runner" | "loader" | "program" | "application" | "bin" | "build")
        || n.starts_with("launcher") && n[8..].chars().all(|c| c.is_ascii_digit())
}

/// The catalog recomp whose project is `repo` (owner/name, or a GitHub, GitLab or Forgejo link).
pub fn repo_match(cat: &Value, repo: &str) -> Option<String> {
    let apps = cat.get("apps")?.as_array()?;
    let s = |a: &Value, k: &str| a.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    if repo.trim().is_empty() {
        return None;
    }
    let r = repo.trim().trim_end_matches('/').trim_end_matches(".git").to_lowercase();
    // A link to a project on a Forgejo server is the catalog's forgejo:<server>/<owner>/<name>.
    let bare = r.trim_start_matches("https://").trim_start_matches("http://");
    let forgejo = format!("forgejo:{bare}");
    let r = match r.split_once("gitlab.com/") {
        Some((_, p)) => format!("gitlab:{p}"),
        None => r.rsplit("github.com/").next().unwrap_or(&r).to_string(),
    };
    apps.iter().find(|a| { let ar = s(a, "repo").to_lowercase(); ar == r || ar == forgejo }).map(|a| s(a, "id"))
}

/// How close a name that's exactly the recomp's is (see `scored`): above any that's only close,
/// which counts for more the longer it is.
const SAME_NAME: usize = usize::MAX;

/// Recomps whose names are close to `hints` (a program's name, a folder's name, a Steam name),
/// best first. A program called Launcher.exe or Game.exe says nothing about which game it is:
/// those words never match on their own (another launcher's Link's Awakening isn't the OpenGOAL
/// Launcher).
fn scored(cat: &Value, hints: &[&str]) -> Vec<(usize, String)> {
    let Some(apps) = cat.get("apps").and_then(Value::as_array) else { return vec![] };
    let s = |a: &Value, k: &str| a.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let hints: Vec<String> = hints.iter().map(|h| norm(h)).filter(|h| h.len() >= 4 && !generic(h)).collect();
    let mut out = vec![];
    for a in apps {
        let repo_name = s(a, "repo").rsplit(['/', ':']).next().unwrap_or("").to_string();
        let keys: Vec<String> = [s(a, "id"), s(a, "name"), repo_name].iter().map(|k| norm(k)).filter(|k| k.len() >= 4 && !generic(k)).collect();
        let mut score = 0;
        for h in &hints {
            for k in &keys {
                let sc = if h == k {
                    SAME_NAME
                } else if (h.starts_with(k.as_str()) || k.starts_with(h.as_str())) && h.len().min(k.len()) >= 6 {
                    50 + h.len().min(k.len())
                } else {
                    0
                };
                score = score.max(sc);
            }
        }
        if score > 0 {
            out.push((score, s(a, "id")));
        }
    }
    // Stable: equally close ones keep the catalog's order.
    out.sort_by(|x, y| y.0.cmp(&x.0));
    out
}

/// The catalog recomp that `hints` point to. A repo that matches wins outright; otherwise the
/// closest name, and nothing when two are as close.
pub fn guess(cat: &Value, repo: &str, hints: &[&str]) -> Option<String> {
    if let Some(id) = repo_match(cat, repo) {
        return Some(id);
    }
    match scored(cat, hints).as_slice() {
        [(a, _), (b, _), ..] if a == b => None,
        [(_, id), ..] => Some(id.clone()),
        [] => None,
    }
}

/// Up to `n` recomps to offer when it isn't sure which one a game is, best first.
pub fn guesses(cat: &Value, hints: &[&str], n: usize) -> Vec<String> {
    scored(cat, hints).into_iter().map(|(_, id)| id).take(n).collect()
}

/// Whether one of `names` is exactly a recomp's, and not only close to it.
fn same_name(cat: &Value, names: &[&str]) -> bool {
    scored(cat, names).first().is_some_and(|(score, _)| *score == SAME_NAME)
}

/// Something found on this PC, matched by its project or its names; None when it's no recomp as far
/// as can be told. Two recomps with exactly its name: it comes without an id, and the player says
/// which. Names only close to several don't count, since any ordinary game's can be.
fn recomp_named(cat: &Value, repo: &str, names: &[&str]) -> Option<Found> {
    let id = guess(cat, repo, names).unwrap_or_default();
    let says_so = names.iter().any(|n| n.to_lowercase().contains("recomp"));
    if id.is_empty() && !says_so && !same_name(cat, names) {
        return None;
    }
    let sure = repo_match(cat, repo).is_some();
    let near = if sure { vec![] } else { guesses(cat, names, 3) };
    Some(Found { id, link: project_link(repo), sure, guesses: near, ..Default::default() })
}

// ---------- where they are ----------

/// The non-Steam games in Steam: (name, program, start folder), for every Steam account on this PC.
/// `data`: the launcher's own folder, where the scripts are that Steam starts its games with.
fn steam_games(steam: &Path, data: &Path) -> Vec<(String, PathBuf, PathBuf)> {
    let me = shortcuts::launcher_exe();
    // The launcher's own shortcuts start it by start_path (an AppImage, or a package's wrapper
    // such as the Nix one), which can be another file than the program running now.
    let started_as = shortcuts::start_path();
    let mut out = vec![];
    for user in shortcuts::steam_users(steam) {
        let Ok(b) = std::fs::read(user.join("config/shortcuts.vdf")) else { continue };
        let Some(top) = shortcuts::parse_vdf(&b) else { continue };
        for (_, list) in &top {
            let shortcuts::Node::Map(items) = list else { continue };
            let ours = crate::steam_sync::all_of_ours(items, &|exe| shortcuts::script_game(data, exe), true);
            for (key, it) in items {
                if ours.iter().any(|o| &o.key == key) {
                    continue;
                }
                let name = it.str("AppName").to_string();
                let exe = PathBuf::from(it.str("Exe").trim().trim_matches('"'));
                let start = PathBuf::from(it.str("StartDir").trim().trim_matches('"'));
                // Added by hand to start the launcher, and anything that isn't a program on this PC.
                if exe.as_os_str().is_empty() || exe == me || exe == started_as || !exe.is_file() {
                    continue;
                }
                if !out.iter().any(|(_, e, _): &(String, PathBuf, PathBuf)| e == &exe) {
                    out.push((name, exe, start));
                }
            }
        }
    }
    out
}

/// Where AppImages are kept when nothing installed them: Gear Lever's ~/AppImages,
/// AppImageLauncher's ~/Applications, and ~/.local/bin for ones put on the PATH.
#[cfg(any(target_os = "linux", test))]
const IMAGE_FOLDERS: [&str; 3] = ["AppImages", "Applications", ".local/bin"];

#[cfg(any(target_os = "linux", test))]
fn is_image_name(p: &Path) -> bool {
    p.extension().is_some_and(|x| x.eq_ignore_ascii_case("appimage"))
}

/// The words of a desktop file's Exec line, with "quoted parts" kept whole (a path with spaces).
#[cfg(any(target_os = "linux", test))]
fn exec_words(exec: &str) -> Vec<String> {
    let mut words = vec![];
    let mut word = String::new();
    let mut quoted = false;
    for c in exec.chars() {
        if c == '"' {
            quoted = !quoted;
            continue;
        }
        if c.is_whitespace() && !quoted {
            if !word.is_empty() {
                words.push(std::mem::take(&mut word));
            }
            continue;
        }
        word.push(c);
    }
    if !word.is_empty() {
        words.push(word);
    }
    words
}

/// The AppImage a desktop file starts. Gear Lever and AppImageLauncher write one for each AppImage
/// they look after, so this finds them wherever the player keeps them.
#[cfg(any(target_os = "linux", test))]
fn desktop_image(text: &str) -> Option<PathBuf> {
    let exec = text.lines().map(str::trim).find_map(|l| l.strip_prefix("Exec="))?;
    exec_words(exec).into_iter().map(PathBuf::from).find(|w| is_image_name(w))
}

/// AppImages on this PC that no launcher installed: in the usual folders, and the ones the app
/// menu starts (`data_home` is ~/.local/share). Each real file once, and none of `skip` (the
/// launcher's own). Gear Lever puts a link named just "dusklight" in ~/.local/bin, so a link counts
/// by the file it points to, not its own name.
#[cfg(any(target_os = "linux", test))]
fn loose_images(home: &Path, data_home: &Path, skip: &[PathBuf]) -> Vec<PathBuf> {
    let mut look: Vec<PathBuf> = vec![];
    for d in IMAGE_FOLDERS {
        look.extend(std::fs::read_dir(home.join(d)).into_iter().flatten().flatten().map(|e| e.path()));
    }
    for e in std::fs::read_dir(data_home.join("applications")).into_iter().flatten().flatten() {
        let Ok(text) = std::fs::read_to_string(e.path()) else { continue };
        look.extend(desktop_image(&text));
    }
    let mut out = vec![];
    for p in look {
        let Ok(real) = p.canonicalize() else { continue };
        if !is_image_name(&real) || !real.is_file() || skip.contains(&real) || out.contains(&real) {
            continue;
        }
        out.push(real);
    }
    out
}

/// The project an AppImage's own recomplauncher.json names, read without running it.
#[cfg(any(target_os = "linux", test))]
fn image_repo(image: &Path) -> String {
    let bytes = crate::appimage::manifest(image).unwrap_or_default();
    let profile = crate::profile::parse_json_bytes(&bytes).unwrap_or(Value::Null);
    profile.get("repo").and_then(Value::as_str).unwrap_or("").to_string()
}

/// Recomps kept as AppImages outside any launcher (like in Gear Lever's ~/AppImages), one per
/// AppImage even when several share a folder. Like Steam's: the ones that match a recomp, or that
/// say they're one; anything else there is some other app.
#[cfg(target_os = "linux")]
fn loose_games(cat: &Value) -> Vec<Found> {
    let Some(home) = dirs::home_dir() else { return vec![] };
    let data_home = dirs::data_dir().unwrap_or_else(|| home.join(".local/share"));
    let me = [shortcuts::start_path(), shortcuts::launcher_exe()];
    let skip: Vec<PathBuf> = me.iter().filter_map(|p| p.canonicalize().ok()).collect();
    let mut out = vec![];
    for image in loose_images(&home, &data_home, &skip) {
        let (path, rel) = split(&image, None);
        // A folder that holds other things (the home folder, Downloads) can't be a game's folder.
        if crate::library::shared_folder(&path, &[]) {
            continue;
        }
        let stem = image.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        // An older copy of the launcher itself has "recomp" in its name but isn't a recomp.
        if norm(&stem).starts_with("recomplauncher") {
            continue;
        }
        let name = crate::plain::image_title(&image);
        let repo = image_repo(&image);
        let Some(found) = recomp_named(cat, &repo, &[&name, &stem]) else { continue };
        out.push(Found { name, path, exe: rel, from: "appimage".into(), ..found });
    }
    out
}

/// Folders another launcher keeps its library in (apps.json beside Apps), in the usual places: where
/// its installer puts it, and folders people unzip the portable version into.
pub fn library_roots() -> Vec<PathBuf> {
    let mut look: Vec<PathBuf> = vec![];
    for var in ["LOCALAPPDATA", "APPDATA"] {
        if let Ok(v) = std::env::var(var) {
            look.push(PathBuf::from(&v).join("QuiverLauncher"));
            look.push(PathBuf::from(&v).join("Quiver Launcher"));
        }
    }
    if let Some(home) = dirs::home_dir() {
        for d in ["Downloads", "Desktop", "Documents", "Games", ""] {
            let base = if d.is_empty() { home.clone() } else { home.join(d) };
            look.push(base.clone());
            // One level down, where a portable copy was unzipped.
            for e in std::fs::read_dir(&base).into_iter().flatten().flatten() {
                let n = e.file_name().to_string_lossy().to_lowercase();
                if n.contains("quiver") && e.path().is_dir() {
                    look.push(e.path());
                    for e2 in std::fs::read_dir(e.path()).into_iter().flatten().flatten() {
                        if e2.path().is_dir() {
                            look.push(e2.path());
                        }
                    }
                }
            }
        }
    }
    // Linux and Mac: beside the app, or in the system's own data folder when that isn't writable.
    if let Ok(v) = std::env::var("XDG_DATA_HOME") {
        look.push(PathBuf::from(v).join("QuiverLauncher"));
    }
    if let Some(home) = dirs::home_dir() {
        look.push(home.join(".local/share/QuiverLauncher"));
        look.push(home.join("Library/Application Support/QuiverLauncher"));
    }
    if let Ok(v) = std::env::var("APPIMAGE") {
        if let Some(d) = Path::new(&v).parent() {
            look.push(d.to_path_buf());
        }
    }
    for drive in ["C:\\", "D:\\", "E:\\"] {
        for d in ["QuiverLauncher", "Quiver Launcher", "Quiver", "Games\\QuiverLauncher"] {
            look.push(PathBuf::from(drive).join(d));
        }
    }
    let mut out: Vec<PathBuf> = vec![];
    for p in look {
        if is_library(&p) && !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

/// A file from another launcher's folder as JSON. Some write UTF-8 with a byte-order mark in front:
/// that's part of the encoding, not the data, so it's skipped (otherwise a custom games folder in
/// its settings is lost and the games in it look missing).
fn lib_json(file: &Path) -> Option<Value> {
    let b = std::fs::read(file).ok()?;
    crate::profile::parse_json_bytes(&b)
}

pub fn is_library(dir: &Path) -> bool {
    lib_json(&dir.join("apps.json")).and_then(|v| v.get("apps").map(Value::is_array)).unwrap_or(false)
        && (dir.join("settings.json").is_file() || dir.join("Apps").is_dir())
}

/// One project in another launcher's list.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LibEntry {
    pub name: String,
    /// Its project as that launcher wrote it (owner/name or a link); empty for a game added by hand.
    pub repo: String,
    /// Where its folder is, or would be.
    pub path: PathBuf,
    pub installed: bool,
    pub tag: String,
    /// The program, relative to `path`.
    pub exe: Option<PathBuf>,
    pub hidden: bool,
}

/// A project's name or link in one comparable form.
fn mark_key(s: &str) -> String {
    let s = s.trim().trim_end_matches('/').trim_end_matches(".git").to_lowercase();
    let s = s.trim_start_matches("https://").trim_start_matches("http://").trim_start_matches("www.");
    s.trim_start_matches("github.com/").to_string()
}

/// What another launcher marked hidden: flags on its entries, and the list it keeps beside them
/// (JSON or one per line).
fn hidden_marks(root: &Path) -> std::collections::HashSet<String> {
    let mut out = std::collections::HashSet::new();
    let Ok(text) = std::fs::read_to_string(root.join("apps.json.lock")) else { return out };
    let text = text.trim_start_matches('\u{feff}');
    fn walk(v: &Value, out: &mut std::collections::HashSet<String>) {
        match v {
            Value::String(s) => {
                out.insert(mark_key(s));
            }
            Value::Array(l) => l.iter().for_each(|x| walk(x, out)),
            Value::Object(m) => m.iter().for_each(|(k, x)| {
                out.insert(mark_key(k));
                walk(x, out);
            }),
            _ => {}
        }
    }
    match serde_json::from_str::<Value>(&text) {
        Ok(v) => walk(&v, &mut out),
        Err(_) => text.lines().map(str::trim).filter(|l| !l.is_empty()).for_each(|l| {
            out.insert(mark_key(l));
        }),
    }
    out.remove("");
    out
}

/// Everything in another launcher's list (apps.json beside Apps), on this PC or not.
pub fn library_entries(root: &Path) -> Vec<LibEntry> {
    let read = |f: &str| lib_json(&root.join(f)).unwrap_or(Value::Null);
    let apps = read("apps.json");
    let settings = read("settings.json");
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
    let flag = |v: &Value, k: &str| v.get(k).and_then(Value::as_bool).unwrap_or(false);
    let apps_dir = {
        let p = s(&settings, "AppsPath");
        if p.is_empty() { root.join("Apps") } else { PathBuf::from(p) }
    };
    let marks = hidden_marks(root);
    let mut out = vec![];
    for a in apps.get("apps").and_then(Value::as_array).cloned().unwrap_or_default() {
        let install = s(&a, "installPath");
        let folder = s(&a, "folderName");
        let path = if !install.is_empty() {
            PathBuf::from(install)
        } else if !folder.is_empty() {
            apps_dir.join(&folder)
        } else {
            continue;
        };
        let installed = path.is_dir();
        let tag = if installed { std::fs::read_to_string(path.join("version.txt")).map(|t| t.trim().to_string()).unwrap_or_default() } else { String::new() };
        let exe = if installed {
            std::fs::read_to_string(path.join("selected_executable.txt"))
                .ok()
                .map(|t| PathBuf::from(t.trim()))
                .filter(|p| p.is_file())
                .and_then(|p| p.strip_prefix(&path).ok().map(Path::to_path_buf))
        } else {
            None
        };
        let (name, repo) = (s(&a, "name"), s(&a, "repository"));
        let hidden = flag(&a, "hidden") || flag(&a, "isHidden") || [&name, &repo, &folder, &s(&a, "id")].iter().any(|k| !k.is_empty() && marks.contains(&mark_key(k)));
        out.push(LibEntry { name, repo, path, installed, tag, exe, hidden });
    }
    out
}

/// The installed apps in another launcher's list: (name, repo, folder, tag, program).
pub fn installed_entries(root: &Path) -> Vec<(String, String, PathBuf, String, Option<PathBuf>)> {
    library_entries(root).into_iter().filter(|e| e.installed).map(|e| (e.name, e.repo, e.path, e.tag, e.exe)).collect()
}

/// A project as a link the launcher can add from: owner/name is on GitHub.
fn project_link(repo: &str) -> String {
    let r = repo.trim().trim_end_matches('/').trim_end_matches(".git");
    if r.is_empty() {
        String::new()
    } else if r.starts_with("http://") || r.starts_with("https://") {
        r.to_string()
    } else if let Some(p) = r.strip_prefix("gitlab:") {
        format!("https://gitlab.com/{p}")
    } else if let Some(p) = r.strip_prefix("forgejo:") {
        format!("https://{p}")
    } else if r.matches('/').count() == 1 && !r.contains(' ') {
        format!("https://github.com/{r}")
    } else {
        String::new()
    }
}

/// Another launcher's whole list, matched: sure when its project is a recomp's, otherwise with
/// the closest recomps to choose from. Projects only in the list come along so they can be added
/// from their link; ones added by hand that aren't on this PC have nothing to bring.
fn from_library(cat: &Value, root: &Path, os: &str) -> Vec<Found> {
    let mut out = vec![];
    for e in library_entries(root) {
        let link = project_link(&e.repo);
        if !e.installed && link.is_empty() {
            continue;
        }
        let folder = e.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let stem = |p: Option<&PathBuf>| p.and_then(|x| x.file_stem()).map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let noted = stem(e.exe.as_ref());
        let exe = if e.installed { e.exe.or_else(|| program_in(&e.path, os, &[&e.name])) } else { None };
        let program = stem(exe.as_ref());
        let hints = [e.name.as_str(), folder.as_str(), noted.as_str(), program.as_str()];
        let sure = repo_match(cat, &e.repo);
        // A program found in the folder is only asked when the rest gives no answer: a fork often
        // keeps the original's program name.
        let id = sure.clone().or_else(|| guess(cat, "", &hints[..3])).or_else(|| guess(cat, "", &hints)).unwrap_or_default();
        let near = if sure.is_some() { vec![] } else { guesses(cat, &hints, 3) };
        out.push(Found {
            id,
            name: e.name,
            path: e.path,
            exe,
            tag: e.tag,
            from: "launcher".into(),
            have: false,
            link,
            sure: sure.is_some(),
            missing: !e.installed,
            hidden: e.hidden,
            guesses: near,
        });
    }
    out
}

/// Whether a game in another launcher's list is on this PC and a recomp, as far as can be told. Two
/// recomps with exactly its name count too, as in `recomp_named`: the player says which.
fn recomp_here(cat: &Value, f: &Found) -> bool {
    if f.missing {
        return false;
    }
    let says_so = f.name.to_lowercase().contains("recomp") || f.link.to_lowercase().contains("recomp");
    let folder = f.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let stem = f.exe.as_ref().and_then(|e| e.file_stem()).map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    !f.id.is_empty() || says_so || same_name(cat, &[&f.name, &folder, &stem])
}

/// A program and the folder that holds the game: the start folder when the program is inside it,
/// otherwise the program's own folder.
fn split(exe: &Path, start: Option<&Path>) -> (PathBuf, Option<PathBuf>) {
    let dir = start.filter(|s| !s.as_os_str().is_empty() && exe.starts_with(s)).map(Path::to_path_buf).unwrap_or_else(|| exe.parent().unwrap_or(Path::new(".")).to_path_buf());
    let rel = exe.strip_prefix(&dir).ok().map(Path::to_path_buf);
    (dir, rel)
}

fn mark(found: &mut [Found], have: &[Installed]) {
    for f in found.iter_mut() {
        f.have = have.iter().any(|g| g.path == f.path || (!f.id.is_empty() && g.id == f.id && !g.local) || from_this_image(g, f));
    }
}

/// One of the player's own games unpacked from this AppImage before: its folder is in the Recomp
/// Library now, so only the AppImage's name says it's the same game.
#[cfg(target_os = "linux")]
fn from_this_image(g: &Installed, f: &Found) -> bool {
    let Some(exe) = f.exe.as_deref().filter(|e| is_image_name(e)) else { return false };
    let key = crate::plain::image_key(exe);
    !key.is_empty() && g.from_appimage == key
}

#[cfg(not(target_os = "linux"))]
fn from_this_image(_: &Installed, _: &Found) -> bool {
    false
}

fn names(cat: &Value, id: &str) -> Vec<String> {
    let a = catalog::app(cat, id).cloned().unwrap_or(Value::Null);
    let s = |k: &str| a.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    vec![s("name"), s("repo").rsplit(['/', ':']).next().unwrap_or("").to_string(), s("game")]
}

/// Every recomp found on this PC that matches one in the catalog (and those Steam or another
/// launcher has that it couldn't place, with an empty id, so the player can say which it is).
/// `every` (Settings → Bring Your Games) also keeps another launcher's projects that aren't on this
/// PC and the ones in its list that don't look like recomps: the player decides about those.
fn scan(cat: &Value, every: bool, libs: &[PathBuf], have: &[Installed], data: &Path) -> Vec<Found> {
    let os = crate::assets::os_now();
    let mut out: Vec<Found> = vec![];
    for root in library_roots() {
        for f in from_library(cat, &root, os) {
            if !every && !recomp_here(cat, &f) {
                continue;
            }
            if out.iter().any(|o| o.path == f.path) {
                continue;
            }
            out.push(f);
        }
    }
    for f in left_in_library(cat, libs, have, os) {
        if !out.iter().any(|o| o.path == f.path) {
            out.push(f);
        }
    }
    let steam = shortcuts::steam_dir();
    for (name, exe, start) in steam.map(|s| steam_games(&s, data)).unwrap_or_default() {
        let (path, rel) = split(&exe, Some(&start));
        if out.iter().any(|f| f.path == path) {
            continue;
        }
        let folder = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let stem = exe.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let repo = read_repo(&path);
        let Some(found) = recomp_named(cat, &repo, &[&name, &stem, &folder]) else { continue };
        out.push(Found { name, path, exe: rel, from: "steam".into(), ..found });
    }
    #[cfg(target_os = "linux")]
    for f in loose_games(cat) {
        // Steam's shortcut to the same AppImage already brought it.
        if out.iter().any(|o| o.path == f.path && o.exe == f.exe) {
            continue;
        }
        out.push(f);
    }
    out
}

#[tauri::command(async)]
pub async fn adopt_scan(st: State<'_, App>) -> Res<Vec<Found>> {
    look_for_games(&st, false).await
}

/// Settings → Bring Your Games: everything in other launchers' lists and in Steam, sure matches
/// and the rest, for the player to bring over.
#[tauri::command(async)]
pub async fn migrate_scan(st: State<'_, App>) -> Res<Vec<Found>> {
    look_for_games(&st, true).await
}

/// The player's Recomp Libraries and the games the launcher knows of, read under one lock: a second
/// one in the same statement would wait for the first forever.
fn libraries_and_games(lib: &Mutex<Library>) -> (Vec<PathBuf>, Vec<Installed>) {
    let lib = lib.lock().unwrap();
    (lib.settings.all_libraries(), lib.installed.values().cloned().collect())
}

async fn look_for_games(st: &App, every: bool) -> Res<Vec<Found>> {
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let (libs, have) = libraries_and_games(&st.lib);
    let data = st.dir.clone();
    let mut found = tokio::task::spawn_blocking(move || scan(&cat, every, &libs, &have, &data)).await.map_err(|e| Error::Msg(e.to_string()))?;
    // Looked at again: a game can have been added while the folders were read.
    let (_, have) = libraries_and_games(&st.lib);
    mark(&mut found, &have);
    Ok(found)
}

/// The closest recomps to pick from, for each one in a picked folder that it isn't sure about.
fn offer_closest(cat: &Value, found: &mut [Found]) {
    for f in found.iter_mut().filter(|f| !f.sure && f.guesses.is_empty()) {
        let stem = f.exe.as_ref().and_then(|e| e.file_stem()).map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        f.guesses = guesses(cat, &[&f.name, &stem], 3);
    }
}

/// Settings → Bring Your Games, a folder the player picked: another launcher's whole list when it's
/// that launcher's folder, otherwise what's in the folder.
#[tauri::command(async)]
pub async fn migrate_pick(st: State<'_, App>, path: String) -> Res<Vec<Found>> {
    let p = PathBuf::from(&path);
    let root = if is_library(&p) { Some(p.clone()) } else { p.parent().filter(|d| is_library(d)).map(Path::to_path_buf) };
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let Some(root) = root else {
        let mut found = adopt_pick(st, path).await?;
        offer_closest(&cat, &mut found);
        return Ok(found);
    };
    let os = crate::assets::os_now();
    let mut found = tokio::task::spawn_blocking(move || from_library(&cat, &root, os)).await.map_err(|e| Error::Msg(e.to_string()))?;
    let have: Vec<Installed> = st.lib.lock().unwrap().installed.values().cloned().collect();
    mark(&mut found, &have);
    Ok(found)
}

/// The program a game in this folder starts with. On Linux a Windows build counts too when there's
/// no Linux one: it plays through Proton.
fn program_in(dir: &Path, os: &str, names: &[&str]) -> Option<PathBuf> {
    let windows = || (os == "linux").then(|| install::find_exe(dir, "windows", names)).flatten();
    install::find_exe(dir, os, names).or_else(windows)
}

/// A developer's recomplauncher.json names its repo.
fn read_repo(dir: &Path) -> String {
    crate::profile::release_profile(dir).map(|p| p.profile.repo)
        .or_else(|| std::fs::read(dir.join("recomplauncher.json")).ok()
            .and_then(|b| crate::profile::parse_json_bytes(&b))
            .and_then(|v| v.get("repo").and_then(Value::as_str).map(String::from)))
        .unwrap_or_default()
}

const SHARED: &str = "That folder holds more than the game, like Downloads or a whole drive. Put the game in a folder of its own, then pick that folder.";

/// The folders inside a folder of games that could each be one: not hidden ones (a library's own
/// .downloads and .staging), nor a folder that holds more than one thing. Every one in the player's
/// own library, however many games it has; at most 300 in any other folder.
fn folders_in(dir: &Path, libs: &[PathBuf]) -> Vec<PathBuf> {
    let own = libs.iter().any(|l| crate::library::same_path(l, dir));
    let most = if own { usize::MAX } else { 300 };
    let inside = std::fs::read_dir(dir).into_iter().flatten().flatten().take(most).map(|e| e.path());
    let hidden = |p: &Path| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'));
    inside.filter(|p| p.is_dir() && !hidden(p) && !crate::library::shared_folder(p, libs)).collect()
}

/// The listing a folder in a Recomp Library was installed from: the launcher names it after its id.
fn listing_of_folder<'a>(cat: &'a Value, folder: &str) -> Option<&'a Value> {
    let apps = cat.get("apps")?.as_array()?;
    apps.iter().find(|a| crate::library::folder_name(crate::str_of(a, "id")).eq_ignore_ascii_case(folder))
}

/// The game in one of the folders of a folder of games. One it can't name comes too (id empty): the
/// player says which game, or adds it anyway. In the player's own library (`ours`) the folder's name
/// says which listing it is, and that's certain when that recomp's program is in it.
fn game_in(cat: &Value, dir: &Path, ours: bool, os: &str) -> Option<Found> {
    let name = dir.file_name()?.to_string_lossy().to_string();
    let listing = listing_of_folder(cat, &name).filter(|_| ours);
    let listed = listing.map(|a| crate::str_of(a, "id").to_string());
    let (root, exe, sure) = match listing {
        Some(entry) => check_folder(dir, entry, &names(cat, crate::str_of(entry, "id")), os),
        None => (dir.to_path_buf(), program_in(dir, os, &[&name]), false),
    };
    let exe = root.join(exe?);
    let stem = exe.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let id = if sure { listed } else { guess(cat, &read_repo(dir), &[&name, &stem]).or(listed) };
    let rel = exe.strip_prefix(dir).map(Path::to_path_buf).unwrap_or(exe);
    let from = if ours { "library" } else { "folder" };
    Some(Found { id: id.unwrap_or_default(), name, path: dir.to_path_buf(), exe: Some(rel), from: from.into(), sure, ..Default::default() })
}

/// Games in the player's Recomp Libraries that the launcher doesn't know of: the folders stay when
/// Windows or the launcher is installed again. Only the ones it's certain of; the rest show when the
/// player picks the library's folder.
fn left_in_library(cat: &Value, libs: &[PathBuf], have: &[Installed], os: &str) -> Vec<Found> {
    let folders = could_be_left(cat, libs, have);
    folders.iter().filter_map(|d| game_in(cat, d, true, os)).filter(|f| f.sure).collect()
}

/// The folders in the libraries to look in for those: named for a listing, and not a game the
/// launcher knows. No other folder can be certain, and a library can hold big ones (it can be a
/// whole drive), so those are never read just to be left out.
fn could_be_left(cat: &Value, libs: &[PathBuf], have: &[Installed]) -> Vec<PathBuf> {
    let known = |d: &Path| have.iter().any(|g| crate::library::same_path(&g.path, d));
    let listed = |d: &Path| d.file_name().is_some_and(|n| listing_of_folder(cat, &n.to_string_lossy()).is_some());
    libs.iter().flat_map(|l| folders_in(l, libs)).filter(|d| listed(d) && !known(d)).collect()
}

/// What's in a folder the player picked: the game it is, or each game in it.
fn games_of_folder(cat: &Value, p: &Path, libs: &[PathBuf], os: &str) -> Res<Vec<Found>> {
    let no_program = || Error::Msg("There's no program in that folder.".into());
    // The player's own Recomp Library, kept through a reinstall: a folder of games, never one game.
    if libs.iter().any(|l| crate::library::same_path(l, p)) {
        let games: Vec<Found> = folders_in(p, libs).iter().filter_map(|d| game_in(cat, d, true, os)).collect();
        return if games.is_empty() { Err(no_program()) } else { Ok(games) };
    }
    if crate::library::shared_folder(p, libs) {
        return Err(Error::Msg(SHARED.into()));
    }
    // A Mac app picked as the folder is the game itself, named without its ".app".
    let app = os == "macos" && crate::macos::is_bundle(p);
    let name_part = if app { p.file_stem() } else { p.file_name() };
    let folder = name_part.map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    // A folder of games (like "Games"): no program of its own at the top and not a recomp
    // itself, so each folder inside that is a recomp the catalog knows is offered.
    // An installer or another tool beside them isn't a game.
    let starts = |p: &Path| install::is_program(p, os) || (os == "linux" && install::is_program(p, "windows"));
    let is_game = |e: std::fs::DirEntry| starts(&e.path()) && !install::never_the_game(Path::new(&e.file_name()), &[&folder]);
    let top_program = app || std::fs::read_dir(p).into_iter().flatten().flatten().any(is_game);
    if !top_program && guess(cat, &read_repo(p), &[&folder]).is_none() {
        let many: Vec<Found> = folders_in(p, libs).iter().filter_map(|d| game_in(cat, d, false, os)).collect();
        if !many.is_empty() {
            return Ok(many);
        }
    }
    let exe = program_in(p, os, &[&folder]).ok_or_else(no_program)?;
    let stem = exe.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let id = guess(cat, &read_repo(p), &[&folder, &stem]).unwrap_or_default();
    Ok(vec![Found { id, name: folder, path: p.to_path_buf(), exe: Some(exe), from: "folder".into(), ..Default::default() }])
}

/// A folder or a program the player picked: what's in it. Another launcher's folder gives the recomps
/// of its list that are on this PC.
#[tauri::command(async)]
pub async fn adopt_pick(st: State<'_, App>, path: String) -> Res<Vec<Found>> {
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let p = PathBuf::from(&path);
    let os = crate::assets::os_now();
    let mut out = vec![];
    let other = if is_library(&p) { Some(p.clone()) } else { p.parent().filter(|d| is_library(d)).map(Path::to_path_buf) };
    if let Some(root) = other {
        out.extend(from_library(&cat, &root, os).into_iter().filter(|f| !f.missing));
    } else if p.is_file() {
        let (dir, rel) = split(&p, None);
        if crate::library::shared_folder(&dir, &st.lib.lock().unwrap().settings.all_libraries()) {
            return Err(Error::Msg(SHARED.into()));
        }
        let folder = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let stem = p.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let id = guess(&cat, &read_repo(&dir), &[&stem, &folder]).unwrap_or_default();
        out.push(Found { id, name: folder, path: dir, exe: rel, tag: String::new(), from: "folder".into(), have: false, ..Default::default() });
    } else if p.is_dir() {
        let libs = st.lib.lock().unwrap().settings.all_libraries();
        let look = tokio::task::spawn_blocking(move || games_of_folder(&cat, &p, &libs, os));
        out = look.await.map_err(|e| Error::Msg(e.to_string()))??;
    } else {
        return Err(Error::Msg("That isn't there.".into()));
    }
    let have: Vec<Installed> = st.lib.lock().unwrap().installed.values().cloned().collect();
    mark(&mut out, &have);
    Ok(out)
}

/// "I Already Have It" on a game's page: is the folder the player picked this recomp? The program
/// its profile starts is in it (or in the one folder inside it), or, with no profile, a program
/// named like the recomp is. The folder that holds the game, its program, and whether it fits.
pub fn check_folder(dir: &Path, entry: &Value, names: &[String], os: &str) -> (PathBuf, Option<PathBuf>, bool) {
    let mut roots = vec![dir.to_path_buf()];
    // The game one level down (a zip unpacked into a folder of its own): the folder inside.
    let inside: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| !p.file_name().map(|n| n.to_string_lossy().starts_with('.')).unwrap_or(true)).collect();
    // A Mac app stays whole: not its Contents folder, and a folder that holds only the app is the
    // game's folder, the app inside it.
    let is_app = |p: &Path| os == "macos" && crate::macos::is_bundle(p);
    if inside.len() == 1 && inside[0].is_dir() && !is_app(dir) && !is_app(&inside[0]) {
        roots.insert(0, inside[0].clone());
    }
    let repo = entry.get("repo").and_then(Value::as_str).unwrap_or("");
    let n: Vec<&str> = names.iter().map(String::as_str).filter(|x| !x.is_empty()).collect();
    let name_of = |r: &str| r.trim().trim_end_matches('/').rsplit('/').next().unwrap_or("").to_ascii_lowercase();
    for root in &roots {
        // A folder whose own recomplauncher.json names another project is another recomp's (a
        // sibling port with a similar name), whatever its program is called.
        let theirs = crate::profile::release_profile(root).map(|o| o.profile.repo).unwrap_or_default();
        if !theirs.is_empty() && !repo.is_empty() && name_of(&theirs) != name_of(repo) {
            continue;
        }
        if let Some(start) = crate::profile::find(root, "", entry, os).and_then(|p| p.start) {
            // The one Play starts: of a release for every system (Game.exe and game.sh), the one
            // for this system, so a native build isn't taken for a Windows one through Proton.
            // On a Mac the program can be an app (start.program names "Game.app").
            let present = |p: &PathBuf| p.is_file() || is_app(p);
            let listed = start.program.iter().map(|p| p.trim_start_matches("{install}/").to_string());
            let found: Vec<(String, PathBuf)> = listed.map(|p| (p.clone(), root.join(p))).filter(|(_, path)| present(path)).collect();
            if let Some((prog, _)) = crate::profile::made_for_build(found, os == "windows") {
                return (root.clone(), Some(PathBuf::from(prog)), true);
            }
            // A profile written for Windows and Linux names no Mac program: the Mac build is
            // then known by its name, as below.
            if os != "macos" {
                continue;
            }
        }
        if let Some(exe) = program_in(root, os, &n) {
            // Words that are in many recomps' names ("Recompiled", "Port", "Edition") don't count.
            let want: Vec<String> = n.iter().flat_map(|x| install::tokens(x)).filter(|t| t.len() > 2 && t != "the" && !install::TAIL_WORDS.contains(&t.as_str())).collect();
            // A Mac app's name says which game it is; the program inside may be just "Engine".
            let full = root.join(&exe);
            let app = full.ancestors().take_while(|p| p.starts_with(root)).find(|p| is_app(p)).map(Path::to_path_buf);
            let stem = app.as_deref().unwrap_or(&exe).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let squashed: String = stem.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_ascii_lowercase();
            let named = install::tokens(&stem).iter().any(|t| want.contains(t)) || want.iter().any(|w| w.len() >= 4 && squashed.contains(w.as_str()));
            let rel = exe.strip_prefix(root).map(Path::to_path_buf).unwrap_or(exe);
            if named {
                return (root.clone(), Some(rel), true);
            }
        }
    }
    // Not it, as far as can be told: its best program, for Use It Anyway.
    let root = roots[0].clone();
    let exe = program_in(&root, os, &n).map(|e| e.strip_prefix(&root).map(Path::to_path_buf).unwrap_or(e));
    (root, exe, false)
}

/// The command for it: the folder, its program, whether it's this recomp, and the release it's on
/// (not known for a folder: the next update offers itself).
#[tauri::command(async)]
pub async fn adopt_check(st: State<'_, App>, id: String, path: String) -> Res<Value> {
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let entry = catalog::app(&cat, &id).cloned().ok_or_else(|| Error::Msg("This recomp isn't listed anymore.".into()))?;
    let dir = PathBuf::from(&path);
    if !dir.is_dir() {
        return Err(Error::Msg("That folder couldn't be found.".into()));
    }
    if crate::library::shared_folder(&dir, &st.lib.lock().unwrap().settings.all_libraries()) {
        return Err(Error::Msg(SHARED.into()));
    }
    if st.lib.lock().unwrap().installed.get(&id).map(|g| !g.local).unwrap_or(false) {
        return Err(Error::Msg("It's already in your Library.".into()));
    }
    let names = names(&cat, &id);
    let os = crate::assets::os_now();
    let (root, exe, fits) = tokio::task::spawn_blocking(move || check_folder(&dir, &entry, &names, os)).await.map_err(|e| Error::Msg(e.to_string()))?;
    // Already another game's folder in the Library (or inside one, or holding one): two games in
    // one folder would update and uninstall each other.
    let taken = st.lib.lock().unwrap().installed.values().find(|g| !g.path.as_os_str().is_empty() && (g.path == root || root.starts_with(&g.path) || g.path.starts_with(&root))).map(|g| g.name.clone());
    if let Some(name) = taken {
        return Ok(serde_json::json!({ "path": root, "taken": name }));
    }
    Ok(serde_json::json!({ "path": root, "exe": exe, "fits": fits, "tag": "" }))
}

#[derive(Debug, Deserialize)]
pub struct Adopt {
    pub id: String,
    pub path: PathBuf,
    pub exe: Option<PathBuf>,
    #[serde(default)]
    pub tag: String,
}

/// Whether a game that's brought in plays through Proton, so its updates stay the Windows build.
fn through_proton(exe: Option<&Path>, os: &str) -> bool {
    os == "linux" && exe.is_some_and(crate::proton::is_windows_program)
}

/// The ones the catalog knows, into the Library. -> the ones added, and the ones it doesn't know.
fn add_known(st: &App, cat: &Value, items: Vec<Adopt>) -> (Vec<Installed>, Vec<Adopt>) {
    let os = crate::assets::os_now();
    let mut added = vec![];
    // Ones the launcher doesn't know: added as the player's own games (they play, but don't update).
    let mut unknown = vec![];
    {
        let mut l = st.lib.lock().unwrap();
        let libs = l.settings.all_libraries();
        for it in items {
            let Some(entry) = catalog::app(&cat, &it.id) else {
                if !crate::library::shared_folder(&it.path, &libs) {
                    unknown.push(it);
                }
                continue;
            };
            if l.installed.get(&it.id).map(|g| !g.local).unwrap_or(false) || !it.path.is_dir() || crate::library::shared_folder(&it.path, &libs) {
                continue;
            }
            let s = |k: &str| entry.get(k).and_then(Value::as_str).unwrap_or("").to_string();
            let n = names(&cat, &it.id);
            let exe = it.exe.filter(|e| it.path.join(e).is_file()).or_else(|| program_in(&it.path, os, &n.iter().map(String::as_str).collect::<Vec<_>>()));
            let proton = through_proton(exe.as_deref(), os);
            let g = Installed {
                id: it.id.clone(),
                name: s("name"),
                repo: s("repo"),
                tag: adopted_tag(&st.dir, &s("repo"), it.tag.trim()),
                version: s("version"),
                path: it.path.clone(),
                exe,
                installed_at: crate::library::now(),
                look_amount: 50,
                // Played somewhere else before: its setup, if it has one, already ran.
                setup_checked: true,
                files_in_place: true,
                mode: crate::brought_in_mode(&l.settings.ui, &it.id),
                exe_rules: install::EXE_RULES,
                proton,
                ..Default::default()
            };
            l.put(&it.id, g.clone());
            added.push(g);
        }
    }
    (added, unknown)
}

/// Add them to the Library where they are. -> the ones added. (Moving them is move_game, after.)
#[tauri::command(async)]
pub async fn adopt_add(st: State<'_, App>, items: Vec<Adopt>) -> Res<Vec<Installed>> {
    let cat = catalog::catalog(&st.http, &st.dir, false).await?.data;
    let (added, unknown) = add_known(&st, &cat, items);
    st.save();
    // On Linux a game plays only from a plain folder: one that's an AppImage is unpacked into the
    // Recomp Library now, and the player's AppImage stays where it is. One that won't unpack isn't
    // added.
    #[cfg(target_os = "linux")]
    let added = {
        let ids: Vec<String> = added.iter().map(|g| g.id.clone()).collect();
        let failed = tokio::task::block_in_place(|| unpack_added(&st, &ids));
        let kept: Vec<Installed> = ids.iter().filter_map(|id| st.lib.lock().unwrap().installed.get(id).cloned()).collect();
        if let (true, Some(e)) = (kept.is_empty() && unknown.is_empty(), failed) {
            return Err(e);
        }
        kept
    };
    let mut added = added;
    for it in unknown {
        let path = match &it.exe {
            Some(e) if it.path.join(e).is_file() => it.path.join(e),
            _ => it.path.clone(),
        };
        if let Ok(g) = crate::devtools::add_any(st.clone(), path.to_string_lossy().to_string()) {
            added.push(g);
        }
    }
    Ok(added)
}

/// The tag a game from another launcher is saved with: as its release spells it (v1.0.0 for 1.0.0)
/// when its releases are on disk already. Otherwise as it came, and the update check fixes it the
/// first time it reads them.
fn adopted_tag(dir: &Path, repo: &str, tag: &str) -> String {
    let rels: Vec<crate::Release> = catalog::releases_on_disk(dir, repo).and_then(|f| serde_json::from_value(f.data).ok()).unwrap_or_default();
    crate::exact_tag(&rels, tag).unwrap_or_else(|| tag.to_string())
}

/// The games just added that are AppImages, unpacked (see plain::bring_in). One that doesn't
/// unpack leaves the Library again. The last thing that went wrong, if anything did.
#[cfg(target_os = "linux")]
fn unpack_added(st: &App, ids: &[String]) -> Option<Error> {
    let mut failed = None;
    for id in ids {
        let g = st.lib.lock().unwrap().installed.get(id).cloned();
        let Some(image) = g.as_ref().and_then(crate::plain::image_of) else { continue };
        match crate::plain::bring_in(st, id, &image) {
            Ok(b) => crate::plain::tell(&b),
            Err(e) => {
                crate::trail::note(format!("Bring in {id}: it wasn't added ({e})"));
                st.lib.lock().unwrap().forget(id);
                st.save();
                failed = Some(e);
            }
        }
    }
    failed
}

/// Change the catalog association without installing or touching the game's folder.
/// An empty project means the player maintains this installation themselves.
#[tauri::command(async)]
pub fn set_project(st: State<'_, App>, id: String, project: String) -> Res<Installed> {
    change_project(&st, &id, &project, &crate::cached_catalog(&st))
}

/// A listing the catalog replaced ("replaced": {old id: new id}), moved to its new listing when
/// the player presses Move to It: the install, play time, saves (and their backups), the copy of
/// the game they chose and their settings go with it, and links to the old id still open it.
/// The same project under a new id keeps its files and version. Another project's release:
/// `reinstall` is true, and the window installs it into the same folder (an update, saves backed
/// up first) so nothing is lost if that fails.
#[tauri::command(async)]
pub fn move_listing(st: State<'_, App>, from: String, to: String) -> Res<Value> {
    move_listing_in(&st, &crate::cached_catalog(&st), &from, &to)
}

pub(crate) fn move_listing_in(st: &App, cat: &Value, from: &str, to: &str) -> Res<Value> {
    let (from, to) = (from.to_string(), to.to_string());
    let replaced = cat.get("replaced").and_then(|r| r.get(&from)).and_then(Value::as_str);
    if replaced != Some(to.as_str()) {
        return Err(Error::Msg("That listing wasn't replaced. Refresh the list and try again.".into()));
    }
    let g = st.lib.lock().unwrap().installed.get(&from).cloned().ok_or_else(|| Error::Msg("It isn't in your Library.".into()))?;
    let entry = catalog::app(cat, &to).cloned().ok_or_else(|| Error::Msg("The new listing isn't in the catalog yet. Refresh it and try again.".into()))?;
    let same = !g.repo.is_empty() && crate::str_of(&entry, "repo").eq_ignore_ascii_case(&g.repo);
    let mut next = change_project(st, &from, &to, cat)?;
    next.name = crate::str_of(&entry, "name").to_string();
    if same {
        // The same release under a new name: what's installed is still exactly what it was.
        let k = &g;
        next.tag = k.tag.clone();
        next.version = k.version.clone();
        next.asset = k.asset.clone();
        next.sha256 = k.sha256.clone();
        next.size = k.size;
        next.verified = k.verified;
        next.files = k.files.clone();
        next.cloud = k.cloud;
    }
    {
        let mut l = st.lib.lock().unwrap();
        if let Some(x) = l.installed.get_mut(&to) {
            *x = next.clone();
        }
        st.save_held(&l)?;
    }
    crate::trail::note(format!("Moved {from} to its new listing {to}{}", if same { "" } else { " (its new release installs next)" }));
    Ok(serde_json::json!({ "id": to, "reinstall": !same, "game": next }))
}

fn associated_game(g: &Installed, id: &str, entry: Option<&Value>) -> Installed {
    let mut next = g.clone();
    next.id = id.into();
    next.repo = entry.map(|e| crate::str_of(e, "repo").to_string()).unwrap_or_default();
    next.local = entry.is_none();
    next.tag = if next.local { "own".into() } else { String::new() };
    next.version.clear();
    next.asset.clear();
    next.sha256.clear();
    next.size = 0;
    next.verified = false;
    next.pinned = false;
    next.auto_update = false;
    // A program the player picked (Game Executable) stays theirs, as it does through an update.
    if next.exe_rules != u8::MAX {
        next.exe_rules = install::EXE_RULES;
    }
    // These describe files supplied by the previous project's release. Treat the files as
    // the player's own until an explicit installation supplies a new manifest.
    next.files.clear();
    next.setup_checked = true;
    // Remote saves belong to the old project. Keep local backups, and ask before using the
    // new project's cloud saves instead of silently uploading to a different namespace.
    next.cloud = None;
    next
}

pub(crate) fn change_project(st: &App, old: &str, project: &str, cat: &Value) -> Res<Installed> {
    let entry = if project.is_empty() {
        None
    } else {
        Some(catalog::app(cat, project).filter(|e| !crate::str_of(e, "repo").is_empty())
            .ok_or_else(|| Error::Msg("That project isn't in the catalog. Refresh it and try again.".into()))?)
    };
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get(old).cloned().ok_or_else(|| Error::Msg("It isn't in your Library.".into()))?;
    if (entry.is_some() && old == project && !g.local) || (entry.is_none() && g.local && g.tag == "own") {
        return Ok(g);
    }
    // A plugin's game is no project of the catalog's: paired with one, it would get its updates.
    if g.added_by.is_some() {
        return Err(Error::Msg("A plugin added this game, so it can't be matched to a project.".into()));
    }
    let new = if entry.is_some() {
        project.to_string()
    } else {
        let base = format!("own-{}", crate::library::folder_name(old));
        let mut id = base.clone();
        let mut n = 2;
        while l.installed.contains_key(&id) {
            id = format!("{base}-{n}");
            n += 1;
        }
        id
    };
    if new != old && l.installed.contains_key(&new) {
        return Err(Error::Msg("That project is already in your Library. Its installation won't be replaced.".into()));
    }
    if [old, new.as_str()].iter().any(|id| st.running.lock().unwrap().contains_key(*id)
        || st.jobs.lock().unwrap().contains_key(*id) || crate::files_busy(&st, id).is_some()
        || crate::STARTING.lock().unwrap().iter().any(|starting| starting == *id)
        || crate::setup_busy(id) || crate::mods_busy(id)) {
        return Err(Error::Msg("Stop the game and wait for its downloads, setup and file operations before changing its project.".into()));
    }
    if crate::saves::chosen_root().is_some_and(|p| !p.is_dir()) {
        return Err(Error::Msg("Connect your save backup drive before changing the project.".into()));
    }
    let next = associated_game(&g, &new, entry);
    // Library ids also key this PC's save notes and looks. Rename them before committing the
    // library; reject collisions, and roll back if moving data or saving the library fails.
    // The save copies and the backups kept by id (a game outside the libraries) move after (see below).
    let copies = [
        (crate::saves::dir_of(&st.dir, old, &g), crate::saves::dir_of(&st.dir, &new, &next)),
        (crate::backups_dir(&st.dir, &g), crate::backups_dir(&st.dir, &next)),
    ];
    let mut dirs = vec![
        (st.dir.join("saves").join(old), st.dir.join("saves").join(&new)),
        (st.dir.join("looks").join(old), st.dir.join("looks").join(&new)),
    ];
    dirs.dedup();
    dirs.retain(|(from, to)| from != to && from.exists());
    if dirs.iter().any(|(_, to)| to.exists()) {
        return Err(Error::Msg("The selected project already has backup or shader data. Nothing was changed.".into()));
    }
    let mut moved = Vec::new();
    for (from, to) in &dirs {
        if let Err(err) = std::fs::rename(from, to) {
            for (from, to) in moved.iter().rev() { let _ = std::fs::rename(to, from); }
            return Err(err.into());
        }
        moved.push((from, to));
    }
    let before = l.clone();
    l.installed.remove(old);
    l.installed.insert(new.clone(), next.clone());
    l.project_aliases.remove(&new);
    for target in l.project_aliases.values_mut() {
        if target == old { *target = new.clone(); }
    }
    if new != old { l.project_aliases.insert(old.to_string(), new.clone()); }
    if let Some(mods) = l.mods.remove(old) { l.mods.insert(new.clone(), mods); }
    if let Some(art) = l.arts.remove(old) { l.arts.insert(new.clone(), art); }
    l.move_shortcut_records(old, &new);
    l.seen_versions.remove(old);
    crate::rename_id(&mut l.settings.ui, old, &new);
    if let Err(err) = st.save_held(&l) {
        *l = before;
        for (from, to) in moved.iter().rev() { let _ = std::fs::rename(to, from); }
        return Err(err.into());
    }
    // The save copies, where they're kept by id (the player's folder) or the game's kind changed
    // (a library game that's the player's own build now, kept in the launcher's folder). Each is
    // checked before its original goes, and they join any copies already there; ones that can't
    // move stay where they were, where nothing is lost.
    drop(l);
    let pairs: Vec<(PathBuf, PathBuf)> = copies.into_iter().filter(|(from, to)| from != to).collect();
    if let Err(err) = crate::saves::move_copies(&pairs) {
        crate::trail::note(format!("{new}: its save copies and backups stayed where they were ({err})"));
    }
    Ok(next)
}

#[cfg(test)]
mod tests {

    #[test]
    fn appimage_repository_comes_from_the_embedded_profile() {
        use crate::appimage::tests::{image, TempDir};
        let dir = TempDir::new();
        std::fs::write(dir.0.join("game.AppImage"),
            image(Some(br#"{"format":1,"repo":"developer/game"}"#), backhand::compression::Compressor::Gzip)).unwrap();
        std::fs::write(dir.0.join("recomplauncher.json"), r#"{"format":1,"repo":"stale/sidecar"}"#).unwrap();
        assert_eq!(read_repo(&dir.0), "developer/game");
    }

    use super::*;
    use crate::library::{Library, SetupMode};
    use serde_json::json;

    /// Who sets up the game `hopper`, brought in from its folder with these settings of the window's.
    fn brought_in_hopper(name: &str, ui: Value) -> SetupMode {
        let d = std::env::temp_dir().join(format!("rl-brought-in-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Hopper")).unwrap();
        let mut lib = Library::default();
        lib.settings.ui = ui;
        let st = crate::tests::app_in(&d, lib);
        let cat = json!({ "apps": [{ "id": "hopper", "name": "Hopper", "repo": "someone/hopper" }] });
        let item = Adopt { id: "hopper".into(), path: d.join("Hopper"), exe: None, tag: "v1".into() };
        add_known(&st, &cat, vec![item]);
        let mode = st.lib.lock().unwrap().installed["hopper"].mode;
        mode
    }

    #[test]
    fn a_game_brought_in_with_easy_setup_off_is_the_players_to_set_up() {
        assert_eq!(brought_in_hopper("all", json!({ "easy_skip_all": true })), SetupMode::Own);
    }

    #[test]
    fn a_game_brought_in_with_its_own_skip_tick_is_the_players_to_set_up() {
        assert_eq!(brought_in_hopper("tick", json!({ "easy_skip": ["hopper"] })), SetupMode::Own);
    }

    #[test]
    fn a_game_brought_in_with_easy_setup_on_is_set_up_for_the_player() {
        let ui = json!({ "easy_skip_all": false, "easy_skip": ["skyracer"] });
        assert_eq!(brought_in_hopper("on", ui), SetupMode::Easy);
    }

    #[test]
    fn a_desktop_file_names_the_appimage_it_starts() {
        let gear_lever = "[Desktop Entry]\nName=Dusklight\nExec=/home/me/AppImages/dusklight.appimage %U\n";
        assert_eq!(desktop_image(gear_lever), Some(PathBuf::from("/home/me/AppImages/dusklight.appimage")));
    }

    #[test]
    fn a_desktop_files_quoted_appimage_path_keeps_its_spaces() {
        let text = "[Desktop Entry]\nExec=env GAME=1 \"/home/me/My Games/Savage Wind.AppImage\" --fullscreen\n";
        assert_eq!(desktop_image(text), Some(PathBuf::from("/home/me/My Games/Savage Wind.AppImage")));
    }

    #[test]
    fn a_desktop_file_that_starts_no_appimage_names_none() {
        assert_eq!(desktop_image("[Desktop Entry]\nExec=/usr/bin/firefox %u\n"), None);
    }

    /// A home folder with `folder/name` in it, an AppImage file the scan can see.
    fn put_image(home: &Path, folder: &str, name: &str) -> PathBuf {
        std::fs::create_dir_all(home.join(folder)).unwrap();
        let path = home.join(folder).join(name);
        std::fs::write(&path, b"not run").unwrap();
        path.canonicalize().unwrap()
    }

    #[test]
    fn several_appimages_in_one_folder_are_each_found() {
        let home = crate::appimage::tests::TempDir::new();
        let dusk = put_image(&home.0, "AppImages", "dusklight.appimage");
        let wind = put_image(&home.0, "AppImages", "savagewind.AppImage");
        std::fs::write(home.0.join("AppImages/notes.txt"), b"").unwrap();
        let mut found = loose_images(&home.0, &home.0.join(".local/share"), &[]);
        found.sort();
        let mut want = vec![dusk, wind];
        want.sort();
        assert_eq!(found, want);
    }

    #[test]
    fn an_appimage_the_app_menu_starts_is_found_where_it_is() {
        let home = crate::appimage::tests::TempDir::new();
        let game = put_image(&home.0, "Games/Dusklight", "Dusklight-x86_64.AppImage");
        let menu = home.0.join(".local/share/applications");
        std::fs::create_dir_all(&menu).unwrap();
        std::fs::write(menu.join("dusklight.desktop"), format!("[Desktop Entry]\nExec=\"{}\"\n", game.display())).unwrap();
        assert_eq!(loose_images(&home.0, &home.0.join(".local/share"), &[]), vec![game]);
    }

    #[test]
    fn an_appimage_in_a_folder_and_the_app_menu_is_found_once() {
        let home = crate::appimage::tests::TempDir::new();
        let game = put_image(&home.0, "AppImages", "dusklight.appimage");
        let menu = home.0.join(".local/share/applications");
        std::fs::create_dir_all(&menu).unwrap();
        std::fs::write(menu.join("gearlever_dusklight.desktop"), format!("[Desktop Entry]\nExec=\"{}\"\n", game.display())).unwrap();
        assert_eq!(loose_images(&home.0, &home.0.join(".local/share"), &[]), vec![game]);
    }

    #[test]
    fn the_launchers_own_appimage_isnt_found() {
        let home = crate::appimage::tests::TempDir::new();
        let me = put_image(&home.0, "AppImages", "recomplauncher.appimage");
        assert!(loose_images(&home.0, &home.0.join(".local/share"), &[me]).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_on_the_path_is_the_appimage_it_points_to() {
        let home = crate::appimage::tests::TempDir::new();
        let game = put_image(&home.0, "AppImages", "dusklight.appimage");
        std::fs::create_dir_all(home.0.join(".local/bin")).unwrap();
        std::os::unix::fs::symlink(&game, home.0.join(".local/bin/dusklight.appimage")).unwrap();
        assert_eq!(loose_images(&home.0, &home.0.join(".local/share"), &[]), vec![game]);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_on_the_path_named_without_appimage_is_found() {
        let home = crate::appimage::tests::TempDir::new();
        let game = put_image(&home.0, "Games", "dusklight.appimage");
        std::fs::create_dir_all(home.0.join(".local/bin")).unwrap();
        std::os::unix::fs::symlink(&game, home.0.join(".local/bin/dusklight")).unwrap();
        assert_eq!(loose_images(&home.0, &home.0.join(".local/share"), &[]), vec![game]);
    }

    #[test]
    fn a_loose_appimages_project_comes_from_its_embedded_profile() {
        use crate::appimage::tests::{image, TempDir};
        let dir = TempDir::new();
        let path = dir.0.join("dusklight.appimage");
        std::fs::write(&path, image(Some(br#"{"format":1,"repo":"TwilitRealm/dusklight"}"#), backhand::compression::Compressor::Gzip)).unwrap();
        assert_eq!(image_repo(&path), "TwilitRealm/dusklight");
    }

    #[test]
    fn a_folder_the_player_already_has_is_checked() {
        let d = std::env::temp_dir().join(format!("rl-adopt-check-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let os = crate::assets::os_now();
        let prog = if os == "windows" { "Zelda64Recompiled.exe" } else { "Zelda64Recompiled" };
        let names = vec!["Zelda 64: Recompiled".to_string(), "Zelda64Recomp".to_string(), "Majora's Mask".to_string()];
        let entry = json!({ "id": "z64", "repo": "Zelda64Recomp/Zelda64Recomp" });
        // Its program right there, and one folder down.
        let right = d.join("right");
        std::fs::create_dir_all(&right).unwrap();
        let mut body = b"#!/bin/sh\n".to_vec();
        body.resize(4096, b' ');
        std::fs::write(right.join(prog), &body).unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(right.join(prog), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let (root, exe, fits) = check_folder(&right, &entry, &names, os);
        assert!(fits && root == right && exe == Some(PathBuf::from(prog)));
        let outer = d.join("outer");
        std::fs::create_dir_all(&outer).unwrap();
        std::fs::rename(&right, outer.join("Zelda64Recomp-v1.2")).unwrap();
        let (root, _, fits) = check_folder(&outer, &entry, &names, os);
        assert!(fits && root == outer.join("Zelda64Recomp-v1.2"));
        // Another game's folder: not it, and its program is still offered for Use It Anyway.
        let wrong = d.join("wrong");
        std::fs::create_dir_all(&wrong).unwrap();
        let other = if os == "windows" { "SonicUnleashed.exe" } else { "SonicUnleashed" };
        std::fs::write(wrong.join(other), &body).unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(wrong.join(other), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let (_, exe, fits) = check_folder(&wrong, &entry, &names, os);
        assert!(!fits);
        assert_eq!(exe, Some(PathBuf::from(other)));
        // Another recomp's program with a word every recomp has ("Recompiled"): not it.
        let banjo = d.join("banjo");
        std::fs::create_dir_all(&banjo).unwrap();
        let bprog = if os == "windows" { "BanjoRecompiled.exe" } else { "BanjoRecompiled" };
        std::fs::write(banjo.join(bprog), &body).unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(banjo.join(bprog), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        assert!(!check_folder(&banjo, &entry, &names, os).2);
        // A sibling port's folder (its recomplauncher.json names another repo): not it, even with
        // a program named like this one.
        let sib = d.join("sibling");
        std::fs::create_dir_all(&sib).unwrap();
        std::fs::write(sib.join("recomplauncher.json"), r#"{"format":1,"repo":"dev/Hopper2Port","start":{"program":["Hopper.exe"]}}"#).unwrap();
        std::fs::write(sib.join("Hopper.exe"), b"MZ").unwrap();
        let mine = json!({ "id": "hopper3port", "repo": "dev/Hopper3Port" });
        assert!(!check_folder(&sib, &mine, &["Hopper 3 Port".to_string()], "windows").2);
        let same = json!({ "id": "hopper2port", "repo": "fork/hopper2port" });
        assert!(check_folder(&sib, &same, &["Hopper 2 Port".to_string()], "windows").2);
        // With a profile: its start program decides.
        let prof = d.join("prof");
        std::fs::create_dir_all(prof.join("bin")).unwrap();
        std::fs::write(prof.join("bin/game"), b"MZ").unwrap();
        let entry2 = json!({ "id": "x", "tag": "v1", "launcher_from": "release", "launcher": { "format": 1, "start": { "program": ["bin/game"] } } });
        let has_start = crate::profile::find(&prof, "", &entry2, os).and_then(|p| p.start).is_some();
        if has_start {
            let (_, exe, fits) = check_folder(&prof, &entry2, &["Other".to_string()], os);
            assert!(fits && exe == Some(PathBuf::from("bin/game")));
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_release_for_every_system_is_brought_in_by_its_program_for_this_one() {
        let d = std::env::temp_dir().join(format!("rl-adopt-every-system-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"start":{"program":["Game.exe","game.sh"]}}"#).unwrap();
        std::fs::write(d.join("Game.exe"), b"MZ").unwrap();
        std::fs::write(d.join("game.sh"), b"#!/bin/sh\n").unwrap();
        let entry = json!({ "id": "x" });
        let names = ["Game".to_string()];
        assert_eq!(check_folder(&d, &entry, &names, "linux").1, Some(PathBuf::from("game.sh")));
        assert_eq!(check_folder(&d, &entry, &names, "windows").1, Some(PathBuf::from("Game.exe")));
        let _ = std::fs::remove_dir_all(&d);
    }

    fn cat() -> Value {
        json!({"apps": [
            {"id": "zelda64recomp", "name": "Zelda 64: Recompiled", "repo": "Zelda64Recomp/Zelda64Recomp"},
            {"id": "banjorecomp", "name": "Banjo: Recompiled", "repo": "BanjoRecomp/BanjoRecomp"},
            {"id": "unleashedrecomp", "name": "Unleashed Recompiled", "repo": "hedge-dev/UnleashedRecomp"},
            {"id": "mk64recomp", "name": "Mario Kart 64 Recomp", "repo": "mk/MK64"},
        ]})
    }

    #[test]
    fn a_generic_program_name_matches_nothing() {
        let c = json!({"apps": [{"id": "launcher", "name": "OpenGOAL Launcher", "repo": "open-goal/launcher"}, {"id": "zelda64recomp", "name": "Zelda 64: Recompiled", "repo": "Zelda64Recomp/Zelda64Recomp"}]});
        assert_eq!(guess(&c, "", &["TheLegendOfZeldaLinksAwakeningDX-HDUpdated-Recreation", "Launcher"]), None);
        assert_eq!(guess(&c, "", &["OpenGOAL Launcher"]), Some("launcher".into()));
        assert_eq!(guess(&c, "open-goal/launcher", &["Launcher"]), Some("launcher".into()));
    }

    #[test]
    fn matches_by_repo_then_name() {
        let c = cat();
        assert_eq!(guess(&c, "https://github.com/hedge-dev/UnleashedRecomp", &[]).as_deref(), Some("unleashedrecomp"));
        assert_eq!(guess(&c, "", &["Zelda64Recompiled", "Zelda64Recomp"]).as_deref(), Some("zelda64recomp"));
        assert_eq!(guess(&c, "", &["UnleashedRecompiled"]).as_deref(), Some("unleashedrecomp"));
        assert_eq!(guess(&c, "", &["Banjo: Recompiled"]).as_deref(), Some("banjorecomp"));
        assert_eq!(guess(&c, "", &["Photoshop", "Adobe"]), None);
        assert_eq!(guess(&c, "", &["MK64"]).as_deref(), Some("mk64recomp"));
        assert_eq!(guess(&c, "", &["Recomp"]), None);
    }

    /// A catalog with neutral names for the tests below.
    fn plain_cat() -> Value {
        json!({"apps": [
            {"id": "skyracer", "name": "Sky Racer Recompiled", "repo": "dev-a/SkyRacerRecomp"},
            {"id": "skyracerdx", "name": "Sky Racer DX", "repo": "dev-b/SkyRacerDX"},
            {"id": "cavequest", "name": "Cave Quest Recomp", "repo": "gitlab:group/cave-quest"},
        ]})
    }

    /// Another launcher's folder with three projects: one installed, one only in its list, one
    /// added by hand and not installed.
    fn other_library(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-lib-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let app = d.join("Apps").join("MyRacer");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join("SkyRacer.exe"), b"MZ").unwrap();
        std::fs::write(app.join("version.txt"), "v2.0\n").unwrap();
        std::fs::write(d.join("settings.json"), "{}").unwrap();
        std::fs::write(d.join("apps.json"), r#"{"apps":[
            {"name":"My Racer","repository":"dev-a/SkyRacerRecomp","folderName":"MyRacer"},
            {"name":"Some Port","repository":"someone/some-port","folderName":"SomePort"},
            {"name":"By Hand","repository":"","folderName":"ByHand"}
        ]}"#).unwrap();
        d
    }

    #[test]
    fn another_launchers_whole_list_is_read_installed_or_not() {
        let d = other_library("all");
        let all = library_entries(&d);
        assert_eq!(all.len(), 3);
        assert!(all[0].installed && !all[1].installed && !all[2].installed);
        assert_eq!(all[0].tag, "v2.0");
        assert!(all.iter().all(|e| !e.hidden));
        // The older reader still gives just the installed ones.
        assert_eq!(installed_entries(&d).len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn settings_written_with_a_byte_order_mark_keep_their_games_folder() {
        let d = other_library("bom-settings");
        // The games live in a folder of the player's own, named in settings written with a BOM.
        let custom = d.join("Custom Games");
        std::fs::create_dir_all(custom.join("MyRacer")).unwrap();
        std::fs::remove_dir_all(d.join("Apps")).unwrap();
        let settings = serde_json::json!({ "AppsPath": custom });
        std::fs::write(d.join("settings.json"), format!("\u{feff}{settings}")).unwrap();
        let all = library_entries(&d);
        assert!(all[0].installed, "a custom games folder must not fall back to Apps");
        assert_eq!(all[0].path, custom.join("MyRacer"));
        // The same mark in front of the list and the hidden list.
        let list = std::fs::read_to_string(d.join("apps.json")).unwrap();
        std::fs::write(d.join("apps.json"), format!("\u{feff}{list}")).unwrap();
        std::fs::write(d.join("apps.json.lock"), "\u{feff}someone/some-port\n").unwrap();
        assert!(is_library(&d));
        let all = library_entries(&d);
        assert_eq!(all.len(), 3);
        assert!(all[1].hidden);
        std::fs::write(d.join("apps.json"), b"\xef\xbb\xbfnot JSON").unwrap();
        assert!(!is_library(&d));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn games_hidden_in_another_launcher_stay_hidden() {
        let d = other_library("hid");
        std::fs::write(d.join("apps.json.lock"), "someone/some-port\n").unwrap();
        let all = library_entries(&d);
        assert!(!all[0].hidden && all[1].hidden);
        // The same list as JSON, by name or by link.
        std::fs::write(d.join("apps.json.lock"), r#"{"hidden":["My Racer","https://github.com/someone/some-port"]}"#).unwrap();
        let all = library_entries(&d);
        assert!(all[0].hidden && all[1].hidden && !all[2].hidden);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn bringing_games_over_is_sure_only_when_the_project_matches() {
        let d = other_library("sure");
        let found = from_library(&plain_cat(), &d, "windows");
        // The one added by hand and not installed has nothing to bring.
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].id, "skyracer");
        assert!(found[0].sure && !found[0].missing && found[0].guesses.is_empty());
        assert_eq!(found[0].exe.as_deref(), Some(Path::new("SkyRacer.exe")));
        assert_eq!(found[0].from, "launcher");
        // Only in the list, and not a recomp the launcher knows: it comes with its link to add from.
        assert!(found[1].missing && !found[1].sure && found[1].id.is_empty());
        assert_eq!(found[1].link, "https://github.com/someone/some-port");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A Recomp Library in a folder of its own, removed at the end.
    struct Lib(PathBuf);

    impl Lib {
        fn new(tag: &str) -> Self {
            let d = std::env::temp_dir().join(format!("rl-own-lib-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            std::fs::create_dir_all(&d).unwrap();
            Self(d)
        }

        /// A game's folder with one Windows program in it.
        fn game(&self, folder: &str, program: &str) -> PathBuf {
            let d = self.0.join(folder);
            std::fs::create_dir_all(&d).unwrap();
            std::fs::write(d.join(program), vec![0u8; 4096]).unwrap();
            d
        }

        fn pick(&self, os: &str) -> Res<Vec<Found>> {
            games_of_folder(&plain_cat(), &self.0, std::slice::from_ref(&self.0), os)
        }

        fn left(&self, have: &[Installed]) -> Vec<Found> {
            left_in_library(&plain_cat(), std::slice::from_ref(&self.0), have, "windows")
        }
    }

    impl Drop for Lib {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn ids(found: &[Found]) -> Vec<&str> {
        let mut ids: Vec<&str> = found.iter().map(|f| f.id.as_str()).collect();
        ids.sort();
        ids
    }

    #[test]
    fn picking_the_players_own_library_gives_the_games_in_it() {
        let lib = Lib::new("pick");
        lib.game("skyracer", "SkyRacer.exe");
        lib.game("cavequest", "CaveQuest.exe");
        let found = lib.pick("windows").unwrap();
        assert_eq!(ids(&found), ["cavequest", "skyracer"]);
        assert!(found.iter().all(|f| f.sure && f.from == "library"));
    }

    #[test]
    fn a_library_folder_is_known_by_its_listing_even_when_another_ones_name_is_as_close() {
        let lib = Lib::new("tie");
        lib.game("skyracer", "SkyRacer.exe");
        let mut cat = plain_cat();
        cat["apps"].as_array_mut().unwrap().push(json!({"id": "skyracer-plus", "name": "Sky Racer Plus", "repo": "dev-c/SkyRacer"}));
        assert_eq!(guess(&cat, "", &["skyracer", "SkyRacer"]), None);
        let found = games_of_folder(&cat, &lib.0, std::slice::from_ref(&lib.0), "windows").unwrap();
        assert_eq!(ids(&found), ["skyracer"]);
    }

    #[test]
    fn a_library_folder_with_another_recomp_in_it_is_not_certain() {
        let lib = Lib::new("other");
        let d = lib.game("skyracer", "SkyRacer.exe");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1,"repo":"dev-b/SkyRacerDX"}"#).unwrap();
        let found = lib.pick("windows").unwrap();
        assert_eq!((found[0].id.as_str(), found[0].sure), ("skyracerdx", false));
        assert!(lib.left(&[]).is_empty());
    }

    #[test]
    fn the_librarys_own_work_folders_are_not_games() {
        let lib = Lib::new("work");
        lib.game(".staging", "SkyRacer.exe");
        assert!(lib.pick("windows").is_err());
    }

    #[test]
    fn the_players_copies_kept_in_the_library_are_not_a_game() {
        let lib = Lib::new("copies");
        lib.game("cavequest", "CaveQuest.exe");
        lib.game("Game Copies/skyracer", "SkyRacer.exe");
        assert_eq!(ids(&lib.pick("windows").unwrap()), ["cavequest"]);
        let picked = games_of_folder(&plain_cat(), &lib.0.join("Game Copies"), std::slice::from_ref(&lib.0), "windows");
        assert_eq!(picked.unwrap_err().to_string(), SHARED);
    }

    #[test]
    fn a_windows_build_no_listing_names_is_offered_from_the_library_on_linux() {
        let lib = Lib::new("proton-unknown");
        lib.game("homebrew", "Homebrew.exe");
        let found = lib.pick("linux").unwrap();
        assert_eq!((found[0].id.as_str(), found[0].exe.as_deref()), ("", Some(Path::new("Homebrew.exe"))));
    }

    #[test]
    fn only_library_folders_a_listing_names_are_looked_in_for_games_left_there() {
        let lib = Lib::new("listed");
        let game = lib.game("skyracer", "SkyRacer.exe");
        lib.game("Holiday Videos", "Player.exe");
        assert_eq!(could_be_left(&plain_cat(), std::slice::from_ref(&lib.0), &[]), [game]);
    }

    #[test]
    fn a_folder_in_the_library_that_no_listing_names_is_left_to_the_player() {
        let lib = Lib::new("unknown");
        lib.game("homebrew", "Homebrew.exe");
        let found = lib.pick("windows").unwrap();
        assert_eq!((found[0].id.as_str(), found[0].sure), ("", false));
        assert!(lib.left(&[]).is_empty());
    }

    #[test]
    fn a_game_still_in_the_library_folder_is_found_after_a_reinstall() {
        let lib = Lib::new("left");
        let path = lib.game("skyracer", "SkyRacer.exe");
        assert_eq!(ids(&lib.left(&[])), ["skyracer"]);
        let have = Installed { id: "skyracer".into(), path, ..Default::default() };
        assert!(lib.left(&[have]).is_empty());
    }

    #[test]
    fn a_library_with_hundreds_of_games_gives_every_one() {
        let lib = Lib::new("many");
        for n in 0..301 {
            lib.game(&format!("game-{n}"), "Game.exe");
        }
        assert_eq!(lib.pick("windows").unwrap().len(), 301);
    }

    #[test]
    fn reading_the_libraries_and_the_games_doesnt_wait_for_itself() {
        let mut lib = Library::default();
        lib.installed.insert("skyracer".into(), Installed { id: "skyracer".into(), ..Default::default() });
        let (tell, told) = std::sync::mpsc::channel();
        std::thread::spawn(move || tell.send(libraries_and_games(&Mutex::new(lib))));
        let read = told.recv_timeout(std::time::Duration::from_secs(20)).expect("it never came back");
        assert_eq!(read.1[0].id, "skyracer");
    }

    #[test]
    fn a_shared_folder_that_isnt_a_library_is_still_refused() {
        let Some(home) = dirs::home_dir() else { return };
        let said = games_of_folder(&plain_cat(), &home, &[], "windows").unwrap_err().to_string();
        assert_eq!(said, SHARED);
    }

    #[test]
    fn a_folder_of_games_gives_each_one_still_unsure() {
        let games = Lib::new("folder");
        games.game("SkyRacerRecomp", "SkyRacer.exe");
        games.game("CaveQuestRecomp", "CaveQuest.exe");
        let found = games_of_folder(&plain_cat(), &games.0, &[], "windows").unwrap();
        assert_eq!(ids(&found), ["cavequest", "skyracer"]);
        assert!(found.iter().all(|f| !f.sure && f.from == "folder"));
    }

    #[test]
    fn a_windows_build_in_the_library_is_found_on_linux_and_plays_through_proton() {
        let lib = Lib::new("proton");
        lib.game("skyracer", "SkyRacer.exe");
        let found = lib.pick("linux").unwrap();
        assert_eq!(found[0].exe.as_deref(), Some(Path::new("SkyRacer.exe")));
        assert!(through_proton(found[0].exe.as_deref(), "linux"));
        assert!(!through_proton(Some(Path::new("SkyRacer")), "linux"));
    }

    #[test]
    fn a_folder_with_only_a_windows_build_is_found_on_linux() {
        let games = Lib::new("windows-only");
        let picked = games.game("SkyRacerRecomp", "SkyRacer.exe");
        let found = games_of_folder(&plain_cat(), &picked, &[], "linux").unwrap();
        assert_eq!(found[0].exe.as_deref(), Some(Path::new("SkyRacer.exe")));
    }

    #[test]
    fn a_folder_of_windows_builds_gives_each_one_on_linux() {
        let games = Lib::new("windows-folder");
        games.game("SkyRacerRecomp", "SkyRacer.exe");
        games.game("CaveQuestRecomp", "CaveQuest.exe");
        let found = games_of_folder(&plain_cat(), &games.0, &[], "linux").unwrap();
        assert_eq!(ids(&found), ["cavequest", "skyracer"]);
    }

    #[test]
    fn an_installer_beside_the_games_does_not_make_the_folder_one_game() {
        let games = Lib::new("windows-setup");
        games.game("SkyRacerRecomp", "SkyRacer.exe");
        games.game("CaveQuestRecomp", "CaveQuest.exe");
        games.game(".", "setup.exe");
        for os in ["linux", "windows"] {
            assert_eq!(ids(&games_of_folder(&plain_cat(), &games.0, &[], os).unwrap()), ["cavequest", "skyracer"]);
        }
    }

    #[test]
    fn a_windows_game_with_folders_inside_is_one_game_on_linux() {
        let games = Lib::new("windows-tools");
        let picked = games.game("SkyRacerRecomp", "SkyRacer.exe");
        games.game("SkyRacerRecomp/CaveQuestRecomp", "CaveQuest.exe");
        let found = games_of_folder(&plain_cat(), &picked, &[], "linux").unwrap();
        assert_eq!(ids(&found), ["skyracer"]);
    }

    #[test]
    fn the_launchers_own_steam_entries_are_not_games_to_bring_in() {
        let d = Lib::new("steam-ours");
        let data = d.0.join("data");
        let script = shortcuts::write_steam_script(&data, "Sky Racer", "skyracer", Path::new("/apps/RL.AppImage")).unwrap();
        let other = d.game("CaveQuestRecomp", "CaveQuest.exe").join("CaveQuest.exe");
        let entry = |bytes: Option<&[u8]>, name: &str, exe: &Path| shortcuts::add_shortcut(bytes, name, &exe.to_string_lossy(), ".", "", "").0;
        let list = entry(Some(&entry(None, "Sky Racer", &script)), "Cave Quest", &other);
        // Added by hand, so it has no mark of the launcher's.
        let mut top = shortcuts::parse_vdf(&list).unwrap();
        unmark(&mut top, "Cave Quest");
        let config = d.0.join("steam/userdata/1/config");
        std::fs::create_dir_all(&config).unwrap();
        std::fs::write(config.join("shortcuts.vdf"), shortcuts::write_vdf(&top)).unwrap();
        let found = steam_games(&d.0.join("steam"), &data);
        assert_eq!(found.iter().map(|(name, ..)| name.as_str()).collect::<Vec<_>>(), ["Cave Quest"]);
    }

    /// Takes the launcher's mark off one entry of a shortcuts.vdf.
    fn unmark(top: &mut [(String, shortcuts::Node)], name: &str) {
        let shortcuts::Node::Map(items) = &mut top[0].1 else { panic!("no list") };
        let entry = items.iter_mut().find(|(_, e)| e.str("AppName") == name).unwrap();
        let shortcuts::Node::Map(fields) = &mut entry.1 else { panic!("no entry") };
        fields.retain(|(key, _)| key != "tags");
    }

    #[test]
    fn a_game_found_in_the_library_with_easy_setup_off_is_the_players_to_set_up() {
        let lib = Lib::new("own");
        lib.game("skyracer", "SkyRacer.exe");
        let found = lib.pick("windows").unwrap().remove(0);
        let mut state = Library::default();
        state.settings.library_dir = lib.0.clone();
        state.settings.ui = json!({ "easy_skip_all": true });
        let st = crate::tests::app_in(&lib.0, state);
        let item = Adopt { id: found.id, path: found.path, exe: found.exe, tag: found.tag };
        let (added, _) = add_known(&st, &plain_cat(), vec![item]);
        assert_eq!(added[0].mode, SetupMode::Own);
    }

    #[test]
    fn close_names_are_offered_best_first() {
        let c = plain_cat();
        // The exact name first, then the close one.
        assert_eq!(guesses(&c, &["Sky Racer DX"], 3), vec!["skyracerdx".to_string(), "skyracer".to_string()]);
        assert_eq!(guesses(&c, &["Sky Racer DX"], 1), vec!["skyracerdx".to_string()]);
        // An exact name wins outright; one both are as close to is offered both ways, and guess
        // won't pick for the player.
        assert_eq!(guess(&c, "", &["SkyRacer"]).as_deref(), Some("skyracer"));
        assert_eq!(guesses(&c, &["Sky Rac"], 3).len(), 2);
        assert_eq!(guess(&c, "", &["Sky Rac"]), None);
        assert!(guesses(&c, &["Launcher"], 3).is_empty());
        assert_eq!(repo_match(&c, "https://gitlab.com/group/cave-quest/"), Some("cavequest".into()));
        assert_eq!(repo_match(&c, "https://github.com/dev-a/SkyRacerRecomp.git"), Some("skyracer".into()));
        assert_eq!(repo_match(&c, ""), None);
    }

    /// Two projects of the same name, as a fork that kept it is listed beside the original.
    fn same_name_cat() -> Value {
        json!({"apps": [
            {"id": "skyracer", "name": "Sky Racer Recompiled", "repo": "dev-a/SkyRacer"},
            {"id": "skyracer-plus", "name": "Sky Racer Plus", "repo": "dev-b/SkyRacer"},
        ]})
    }

    #[test]
    fn a_game_two_recomps_have_the_name_of_is_kept_for_the_player_to_pick() {
        let found = recomp_named(&same_name_cat(), "", &["SkyRacer", "skyracer-linux"]).unwrap();
        assert_eq!(found.id, "");
        assert_eq!(found.guesses, ["skyracer", "skyracer-plus"]);
    }

    #[test]
    fn a_game_whose_project_says_which_one_it_is_needs_no_pick() {
        let found = recomp_named(&same_name_cat(), "dev-b/SkyRacer", &["SkyRacer"]).unwrap();
        assert_eq!((found.id.as_str(), found.sure, found.guesses.len()), ("skyracer-plus", true, 0));
    }

    #[test]
    fn an_ordinary_game_only_close_to_several_recomps_is_left_out() {
        let c = plain_cat();
        assert_eq!(guesses(&c, &["Sky Rac"], 3).len(), 2);
        assert_eq!(recomp_named(&c, "", &["Sky Rac"]), None);
        assert_eq!(recomp_named(&c, "", &["Photo Studio"]), None);
    }

    #[test]
    fn a_long_name_only_close_to_several_recomps_is_left_out() {
        let c = json!({"apps": [
            {"id": "boat-one", "name": "The Little Paper Boat That Once Crossed the Seven Quiet Seas Again"},
            {"id": "boat-two", "name": "The Little Paper Boat That Once Crossed the Seven Quiet Seas Twice"},
        ]});
        // Long enough that a score with a fixed top would take it for the same name.
        let game = "The Little Paper Boat That Once Crossed the Seven Quiet Seas";
        assert_eq!(norm(game).len(), 50);
        assert_eq!(guesses(&c, &[game], 3).len(), 2);
        assert_eq!(recomp_named(&c, "", &[game]), None);
    }

    #[test]
    fn another_launchers_game_two_recomps_have_the_name_of_is_kept_for_the_player_to_pick() {
        let d = other_library("tie");
        std::fs::write(d.join("apps.json"), r#"{"apps":[{"name":"SkyRacer","repository":"","folderName":"MyRacer"}]}"#).unwrap();
        let found = from_library(&same_name_cat(), &d, "windows");
        assert_eq!(found[0].id, "");
        assert!(recomp_here(&same_name_cat(), &found[0]));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn another_launchers_game_is_matched_by_the_program_found_in_its_folder() {
        let d = other_library("program");
        std::fs::write(d.join("apps.json"), r#"{"apps":[{"name":"My Racer","repository":"","folderName":"MyRacer"}]}"#).unwrap();
        let found = from_library(&plain_cat(), &d, "windows");
        assert_eq!(found[0].exe.as_deref(), Some(Path::new("SkyRacer.exe")));
        assert_eq!(found[0].id, "skyracer");
        assert_eq!(found[0].guesses, ["skyracer", "skyracerdx"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_fork_that_kept_the_originals_program_name_keeps_its_own_listing() {
        let d = other_library("fork");
        std::fs::write(d.join("apps.json"), r#"{"apps":[{"name":"Sky Racer DX","repository":"","folderName":"MyRacer"}]}"#).unwrap();
        let found = from_library(&plain_cat(), &d, "windows");
        assert_eq!(found[0].exe.as_deref(), Some(Path::new("SkyRacer.exe")));
        assert_eq!(found[0].id, "skyracerdx");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn another_launchers_ordinary_game_only_close_to_several_recomps_is_left_out() {
        let game = Found { name: "Sky Rac".into(), path: "Apps/SkyRac".into(), exe: Some("play.exe".into()), ..Default::default() };
        assert!(!recomp_here(&plain_cat(), &game));
    }

    #[test]
    fn a_game_that_says_its_a_recomp_is_kept_though_none_is_listed() {
        let found = recomp_named(&plain_cat(), "", &["Homebrew Recomp"]).unwrap();
        assert_eq!((found.id.as_str(), found.guesses.len()), ("", 0));
    }

    #[test]
    fn a_picked_folder_offers_the_recomps_with_its_name() {
        let mut found = [Found { name: "SkyRacer".into(), from: "folder".into(), ..Default::default() }];
        offer_closest(&same_name_cat(), &mut found);
        assert_eq!(found[0].guesses, ["skyracer", "skyracer-plus"]);
    }

    #[test]
    fn a_link_to_a_forgejo_project_matches_its_catalog_entry() {
        let c = serde_json::json!({"apps": [{"id": "hopper", "name": "Hopper", "repo": "forgejo:git.example.dev/Studio/Hopper"}]});
        assert_eq!(repo_match(&c, "https://git.example.dev/Studio/Hopper"), Some("hopper".into()));
        assert_eq!(repo_match(&c, "git.example.dev/studio/hopper.git"), Some("hopper".into()));
        assert_eq!(repo_match(&c, "https://other.example.dev/Studio/Hopper"), None);
        assert_eq!(repo_match(&c, "Studio/Hopper"), None);
    }

    #[test]
    fn a_project_becomes_a_link_to_add_from() {
        assert_eq!(project_link("owner/name"), "https://github.com/owner/name");
        assert_eq!(project_link("https://gitlab.com/g/sub/p.git"), "https://gitlab.com/g/sub/p");
        assert_eq!(project_link("gitlab:g/p"), "https://gitlab.com/g/p");
        assert_eq!(project_link("forgejo:git.example.dev/Studio/Hopper"), "https://git.example.dev/Studio/Hopper");
        assert_eq!(project_link(""), "");
        assert_eq!(project_link("not a project"), "");
    }

    #[test]
    fn reads_another_launchers_library() {
        let d = std::env::temp_dir().join(format!("rl-other-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let app = d.join("Apps").join("Zelda64Recomp");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join("Zelda64Recompiled.exe"), b"MZ").unwrap();
        std::fs::write(app.join("version.txt"), "v1.2.2\n").unwrap();
        std::fs::write(app.join("selected_executable.txt"), app.join("Zelda64Recompiled.exe").to_string_lossy().as_bytes()).unwrap();
        std::fs::write(d.join("settings.json"), "{}").unwrap();
        std::fs::write(d.join("apps.json"), r#"{"apps":[{"name":"Zelda 64","repository":"Zelda64Recomp/Zelda64Recomp","folderName":"Zelda64Recomp"},{"name":"Not installed","repository":"a/b","folderName":"Gone"}]}"#).unwrap();
        assert!(is_library(&d));
        let apps = installed_entries(&d);
        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0].3, "v1.2.2");
        assert_eq!(apps[0].4.as_deref(), Some(Path::new("Zelda64Recompiled.exe")));
        assert_eq!(guess(&cat(), &apps[0].1, &[]).as_deref(), Some("zelda64recomp"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
