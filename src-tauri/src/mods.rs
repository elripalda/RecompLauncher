//! Mods, one click: the recomps that have a Thunderstore community (Zelda 64: Recompiled,
//! Banjo: Recompiled and others like them) list their mods on the game's page. Installing puts the
//! mod's files (.nrm, texture packs, and the library for this system) in the game's mods folder and
//! remembers them, so they can be taken out again.

use crate::Error;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Where a game's mods come from and where they go.
#[derive(Debug, Clone, Serialize)]
pub struct Source {
    /// The Thunderstore community, as in thunderstore.io/c/<community>.
    pub community: String,
    /// The recomp's data folder name (in AppData\Local on Windows, ~/.config on Linux).
    pub data: String,
}

/// Recomps known to take Thunderstore mods. The catalog can name others with
/// `"mods": {"thunderstore": "...", "data": "..."}`.
pub fn source(id: &str, entry: &Value) -> Option<Source> {
    if let Some(m) = entry.get("mods") {
        let c = m.get("thunderstore").and_then(Value::as_str).unwrap_or("");
        let d = m.get("data").and_then(Value::as_str).unwrap_or("");
        if ok_name(c) && ok_name(d) {
            return Some(Source { community: c.into(), data: d.into() });
        }
    }
    let (c, d) = match id {
        "zelda64recomp" => ("zelda-64-recompiled", "Zelda64Recompiled"),
        "banjorecomp" => ("banjo-recompiled", "BanjoRecompiled"),
        _ => return None,
    };
    Some(Source { community: c.into(), data: d.into() })
}

fn ok_name(s: &str) -> bool {
    !s.is_empty() && s.len() < 80 && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_ .".contains(c)) && !s.contains("..")
}

/// The game's mods folder: beside the game when it runs portable (portable.txt), otherwise in
/// its data folder.
pub fn mods_dir(game: &Path, data: &str) -> PathBuf {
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
}

impl ModRec {
    /// The folder it's in, for the game in `install`. `now`: where the game's mods go now.
    pub fn folder(&self, install: &Path, now: &Path) -> PathBuf {
        if self.place.is_empty() {
            return now.to_path_buf();
        }
        crate::saves::resolve(&self.place, install)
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
        let deps = v
            .get("dependencies")
            .and_then(Value::as_array)
            .map(|d| {
                d.iter()
                    .filter_map(Value::as_str)
                    // Owner-Name-1.2.3 -> Owner-Name
                    .map(|x| x.rsplitn(2, '-').nth(1).unwrap_or(x).to_string())
                    .collect()
            })
            .unwrap_or_default();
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

/// Put a downloaded mod zip's files in the mods folder, adding each name to `put` as it goes in, so
/// whoever called it knows what's there when a later file fails.
fn unpack(zip_bytes: &[u8], mods: &Path, put: &mut Vec<String>) -> Result<(), Error> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)).map_err(|e| Error::Msg(format!("Couldn't open the mod: {e}")))?;
    std::fs::create_dir_all(mods)?;
    let before = put.len();
    for i in 0..z.len() {
        let mut e = z.by_index(i).map_err(|e| Error::Msg(format!("Couldn't read the mod: {e}")))?;
        if e.is_dir() {
            continue;
        }
        let Some(name) = e.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())) else { continue };
        if !wanted(&name) {
            continue;
        }
        let mut buf = vec![];
        e.read_to_end(&mut buf)?;
        write_file(mods, &name, &buf)?;
        put.push(name);
    }
    if put.len() == before {
        return Err(Error::Msg("This mod has no files the game reads by itself. Its page says how to set it up.".into()));
    }
    Ok(())
}

/// Written beside its place first, so the game never sees half a file.
fn write_file(mods: &Path, name: &str, bytes: &[u8]) -> Result<(), Error> {
    let tmp = mods.join(format!(".{name}.part"));
    let done = std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, mods.join(name)));
    if done.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    done.map_err(|e| crate::defender_msg(e, name))
}

/// A mod downloaded, not in the mods folder yet.
struct Fetched {
    pkg: Pkg,
    dep: bool,
    zip: Vec<u8>,
}

/// Download a mod and the mods it needs, before anything changes in the mods folder: when one of
/// them can't be downloaded, the mods stay as they were. `get` downloads one.
async fn fetch<F, Fut>(all: &[Pkg], full: &str, have: &[ModRec], get: F) -> Result<Vec<Fetched>, Error>
where
    F: Fn(Pkg) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<u8>, Error>>,
{
    let mut todo = vec![(full.to_string(), false)];
    let mut got: Vec<Fetched> = vec![];
    while let Some((name, dep)) = todo.pop() {
        let here = dep && have.iter().any(|m| m.full == name);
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
        got.push(Fetched { pkg, dep, zip });
    }
    Ok(got)
}

/// What an install put in, and what it left behind.
#[derive(Debug)]
pub struct Installed {
    pub recs: Vec<ModRec>,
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
    let got = fetch(all, full, have, get).await?;
    let (dir, install, have) = (dir.to_path_buf(), install.to_path_buf(), have.to_vec());
    tokio::task::spawn_blocking(move || put_in(got, &dir, &install, &have)).await.map_err(|e| Error::Msg(e.to_string()))?
}

fn put_in(got: Vec<Fetched>, dir: &Path, install: &Path, have: &[ModRec]) -> Result<Installed, Error> {
    let place = place_of(dir, install);
    let mut recs: Vec<ModRec> = vec![];
    let mut put: Vec<String> = vec![];
    for g in got {
        let before = put.len();
        if let Err(e) = unpack(&g.zip, dir, &mut put) {
            // The new files come out again, or they'd stay with no record.
            let known: Vec<String> = have.iter().filter(|m| m.shares(&place)).flat_map(|m| m.files.clone()).collect();
            let new: Vec<String> = put.into_iter().filter(|f| !has(&known, f)).collect();
            remove(dir, &new);
            return Err(e);
        }
        let files = put[before..].to_vec();
        recs.push(ModRec { full: g.pkg.full, name: g.pkg.name, version: g.pkg.version, files, dep: g.dep, place: place.clone(), loader: Value::Null });
    }
    let old = recs.iter().filter_map(|r| left_by(r, &recs, have, dir, install)).collect();
    Ok(Installed { recs, old })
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
pub fn remove(mods: &Path, files: &[String]) {
    for f in files {
        if ok_file(f) {
            let _ = std::fs::remove_file(mods.join(f));
        }
    }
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

    #[test]
    fn known_games_and_catalog_override() {
        assert_eq!(source("zelda64recomp", &Value::Null).unwrap().community, "zelda-64-recompiled");
        assert!(source("fifa", &Value::Null).is_none());
        let e = serde_json::json!({"mods": {"thunderstore": "dk64-recompiled", "data": "DK64Recompiled"}});
        assert_eq!(source("dk64", &e).unwrap().data, "DK64Recompiled");
        let bad = serde_json::json!({"mods": {"thunderstore": "../x", "data": "a"}});
        assert!(source("dk64", &bad).is_none());
    }

    fn rec(place: &str, files: &[&str]) -> ModRec {
        ModRec { full: "gb:1".into(), name: "Cool".into(), version: "1".into(), files: files.iter().map(|f| f.to_string()).collect(), dep: false, place: place.into(), loader: Value::Null }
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
        let mut got = vec![];
        unpack(buf.get_ref(), &d, &mut got).unwrap();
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

    #[tokio::test]
    async fn an_update_names_the_old_files_and_leaves_them_for_after_the_save() {
        let (game, dir, old) = with_cool("update");
        let all = [pkg("A-Cool", "2", &[])];
        let done = install(&all, "A-Cool", &[old], &dir, &game, |_| async { Ok(zip_of(&["cool-2.nrm"])) }).await.unwrap();
        assert_eq!(done.recs[0].files, vec!["cool-2.nrm"]);
        assert_eq!(done.old, vec![(dir.clone(), vec!["cool-1.nrm".to_string()])]);
        assert!(dir.join("cool-1.nrm").is_file());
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
}
