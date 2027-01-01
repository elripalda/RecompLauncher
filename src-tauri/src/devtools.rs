//! Tools for recomp developers: add a build from a folder on this PC (nothing is downloaded, the
//! folder stays theirs), check its recomplauncher.json and see what the launcher makes of it, and
//! write a starter file to begin from.

use crate::library::{Installed, SetupMode};
use crate::{catalog, games, install, profile, App, Error, Res};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use tauri::State;

const FILE: &str = "recomplauncher.json";
const TOP_KEYS: &[&str] = &["$schema", "format", "name", "repo", "game", "start", "config", "folders", "exit_codes", "handles_discord_presence", "settings", "groups", "actions", "prepare", "looks", "mods", "saves", "android_saves", "android_saves_shared", "inputs", "games", "achievements", "leaderboards", "achievements_of", "system", "retroachievements"];
/// Written by manifests from before, and ignored: what a release's own manifest describes is the
/// release, so it never has to tell an older launcher what to leave out.
const IGNORED_KEYS: &[&str] = &["requires", "min"];

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn slug(s: &str) -> String {
    let mut out = String::new();
    for c in s.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-').to_string();
    if out.is_empty() { "build".into() } else { out.chars().take(40).collect() }
}

/// The name a build goes by: `name` in its file, or its folder's name.
fn name_of(dir: &Path, raw: Option<&Value>) -> String {
    raw.and_then(|v| v.get("name")).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(|| {
        dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "Local build".into())
    })
}

/// The game a folder is a recomp of: its recomplauncher.json says, or its README does
/// ("a recompilation of …"), or its own name does ("Some Game Recomp"). Empty when it can't tell.
fn game_in(dir: &Path, raw: Option<&Value>, name: &str) -> String {
    if let Some(g) = raw.and_then(|v| v.get("game")).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        return g.to_string();
    }
    let readme = ["README.md", "readme.md", "README.txt", "readme.txt", "README"]
        .iter()
        .find_map(|f| std::fs::read(dir.join(f)).ok())
        .map(|b| String::from_utf8_lossy(&b[..b.len().min(20_000)]).to_string())
        .unwrap_or_default();
    let folder = name.replace([' ', '_'], "-");
    crate::ghinfo::game_candidates(&folder, "", &readme)
        .into_iter()
        .find(|g| crate::ghinfo::norm(g) != crate::ghinfo::norm(name))
        .unwrap_or_default()
}

/// The manifest in today's SDK, for the developer to copy into their release: `game` (and its
/// `update`) as the inputs `game` and `update`, first in the list, `{game}` written as
/// `{input:game}`, and what's ignored now left out (`prepare.version`, `prepare.timeout`,
/// `requires`, `min`). None when it's in today's SDK already.
pub fn converted(raw: &Value) -> Option<Value> {
    let mut v = raw.clone();
    let o = v.as_object_mut()?;
    let mut changed = false;
    for k in IGNORED_KEYS {
        changed |= o.remove(*k).is_some();
    }
    if let Some(pr) = o.get_mut("prepare").and_then(Value::as_object_mut) {
        for k in ["version", "timeout"] {
            changed |= pr.remove(k).is_some();
        }
    }
    let Some(game) = o.remove("game") else { return changed.then_some(v) };
    let g: profile::GameCopy = serde_json::from_value(game).ok()?;
    let mut lifted = vec![crate::inputs::Input::from_copy(&g)];
    if let Some(up) = g.update.as_ref() {
        lifted.push(crate::inputs::Input::from_extra(up));
    }
    let own: Vec<Value> = o.get("inputs").and_then(Value::as_array).cloned().unwrap_or_default();
    let taken = |id: &str| own.iter().any(|i| i.get("id").and_then(Value::as_str) == Some(id));
    let mut list: Vec<Value> = lifted.iter().filter(|i| !taken(&i.id)).map(input_json).collect();
    list.extend(own);
    for (k, x) in o.iter_mut() {
        name_main_input(k, x);
    }
    o.insert("inputs".into(), Value::Array(list));
    Some(v)
}

/// An input as a developer writes it: what isn't its default left out.
fn input_json(i: &crate::inputs::Input) -> Value {
    let mut v = serde_json::to_value(i).unwrap_or(Value::Null);
    let Some(o) = v.as_object_mut() else { return v };
    let default = |k: &str, x: &Value| match x {
        Value::Null => true,
        Value::Bool(b) => !b,
        Value::String(s) => s.is_empty() || (k == "role" && s == "game"),
        Value::Array(a) => a.is_empty(),
        Value::Object(m) => m.is_empty(),
        _ => false,
    };
    // Its check as written: only what it checks.
    if let Some(c) = o.get_mut("check").and_then(Value::as_object_mut) {
        c.retain(|k, x| !default(k, x));
    }
    o.retain(|k, x| k == "id" || k == "label" || !default(k, x));
    // Formats as written: `extensions` and `requires` only when they say something.
    if let Some(list) = o.get_mut("formats").and_then(Value::as_array_mut) {
        for f in list.iter_mut().filter_map(Value::as_object_mut) {
            f.retain(|_, x| !x.as_array().is_some_and(|a| a.is_empty()));
        }
    }
    v
}

/// `{game}` in every text but the inputs, as `{input:game}`: the same file, by its input's name.
fn name_main_input(key: &str, v: &mut Value) {
    if key == "inputs" {
        return;
    }
    match v {
        Value::String(s) if s.contains("{game}") => *s = s.replace("{game}", "{input:game}"),
        Value::Array(list) => list.iter_mut().for_each(|x| name_main_input("", x)),
        Value::Object(m) => m.iter_mut().for_each(|(k, x)| name_main_input(k, x)),
        _ => {}
    }
}

fn read_raw(dir: &Path) -> Option<Value> {
    profile::release_profile(dir).map(|p| p.raw)
        .or_else(|| std::fs::read(dir.join(FILE)).ok().and_then(|b| profile::parse_json_bytes(&b)))
}

/// The program Play starts from a folder whose files just changed (an update of a plugin's program).
pub(crate) fn program_of(dir: &Path, name: &str) -> Option<PathBuf> {
    let prof = read_raw(dir).and_then(|v| serde_json::from_value::<profile::Profile>(v).ok());
    program_in(dir, prof.as_ref(), name)
}

/// The program Play starts: the file's own `start.program`, or the likeliest one in the folder.
fn program_in(dir: &Path, p: Option<&profile::Profile>, name: &str) -> Option<PathBuf> {
    let named = p.and_then(|p| p.program_for(dir, cfg!(windows))).and_then(|x| x.strip_prefix(dir).ok().map(Path::to_path_buf));
    if named.is_some() {
        return named;
    }
    install::find_exe(dir, crate::assets::os_now(), &[name])
}

/// Add a build from a folder on this PC. It shows in the Library like any game, marked as a local
/// build. The folder is never moved, updated or deleted by the launcher.
#[tauri::command(async)]
pub fn dev_add(st: State<'_, App>, path: String) -> Res<Installed> {
    add_folder(&st, path, None, "local")
}

/// Any game the player has that the launcher doesn't know (Add Games You Have, Add It Anyway):
/// a folder, or a program in one. Added the same way as a local build: it plays, keeps time and
/// can go to Steam, but nothing updates it.
#[tauri::command(async)]
pub fn add_any(st: State<'_, App>, path: String) -> Res<Installed> {
    let p = PathBuf::from(&path);
    #[cfg(target_os = "linux")]
    if p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("appimage")) {
        return add_appimage(&st, &p);
    }
    if p.is_file() {
        let dir = p.parent().map(Path::to_path_buf).ok_or_else(|| Error::Msg("That file has no folder.".into()))?;
        let rel = p.file_name().map(PathBuf::from);
        return add_folder(&st, dir.to_string_lossy().to_string(), rel, "own");
    }
    add_folder(&st, path, None, "own")
}

/// The player's own AppImage, on Linux: unpacked into the Recomp Library (see plain::bring_in) as
/// a game of its own, or as the newer version of one brought in the same way before (the launcher
/// doesn't update games it doesn't know, so this is how they update). Not added when it won't unpack.
#[cfg(target_os = "linux")]
fn add_appimage(st: &App, image: &Path) -> Res<Installed> {
    let key = crate::plain::image_key(image);
    let earlier = st.lib.lock().unwrap().installed.values().find(|g| g.local && !key.is_empty() && g.from_appimage == key).map(|g| g.id.clone());
    let id = match &earlier {
        Some(id) => id.clone(),
        None => add_image_record(st, image)?,
    };
    match crate::plain::bring_in(st, &id, image) {
        Ok(b) => crate::plain::tell(&b),
        Err(e) => {
            if earlier.is_none() {
                st.lib.lock().unwrap().forget(&id);
                st.save();
            }
            return Err(e);
        }
    }
    st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))
}

/// A new game of the player's own for their AppImage, before it's unpacked: named by its embedded
/// recomplauncher.json, else by the AppImage's own name. Never another game the player added from
/// the same folder (Downloads holds many).
#[cfg(target_os = "linux")]
fn add_image_record(st: &App, image: &Path) -> Res<String> {
    let dir = image.parent().map(Path::to_path_buf).ok_or_else(|| Error::Msg("That file has no folder.".into()))?;
    let raw: Option<Value> = crate::appimage::manifest(image).ok().and_then(|b| profile::parse_json_bytes(&b));
    let said = |k: &str| raw.as_ref().and_then(|v| v.get(k)).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    let name = said("name").unwrap_or_else(|| crate::plain::image_title(image));
    let mut l = st.lib.lock().unwrap();
    let base = format!("own-{}", slug(&name));
    let mut id = base.clone();
    let mut n = 2;
    while l.installed.contains_key(&id) {
        id = format!("{base}-{n}");
        n += 1;
    }
    let g = Installed {
        id: id.clone(),
        name,
        game: said("game").unwrap_or_default(),
        repo: said("repo").unwrap_or_default(),
        tag: "own".into(),
        path: dir,
        exe: image.file_name().map(PathBuf::from),
        installed_at: now(),
        updated_at: now(),
        local: true,
        mode: crate::brought_in_mode(&l.settings.ui, &id),
        ..Default::default()
    };
    l.put(&id, g);
    Ok(id)
}

/// `tag`: "local" for a developer's build, "own" for a game the player added themselves.
pub(crate) fn add_folder(st: &App, path: String, exe_pick: Option<PathBuf>, tag: &str) -> Res<Installed> {
    add_folder_as(st, path, exe_pick, tag, |_| {})
}

/// `more`: what else to write on it, when it's new. A folder that's in the Library stays as it is.
pub(crate) fn add_folder_as(st: &App, path: String, exe_pick: Option<PathBuf>, tag: &str, more: impl FnOnce(&mut Installed)) -> Res<Installed> {
    let dir = PathBuf::from(&path);
    if !dir.is_dir() {
        return Err(Error::Msg("That folder isn't there.".into()));
    }
    let raw = read_raw(&dir);
    let prof = raw.as_ref().and_then(|v| serde_json::from_value::<profile::Profile>(v.clone()).ok());
    let name = name_of(&dir, raw.as_ref());
    let game = game_in(&dir, raw.as_ref(), &name);
    let exe = exe_pick.filter(|e| dir.join(e).is_file()).or_else(|| program_in(&dir, prof.as_ref(), &name));
    let mut l = st.lib.lock().unwrap();
    // The same folder added again: the entry it already has.
    if let Some(g) = l.installed.values().find(|g| g.local && g.path == dir) {
        return Ok(g.clone());
    }
    let base = format!("{}-{}", if tag == "own" { "own" } else { "local" }, slug(&name));
    let mut id = base.clone();
    let mut n = 2;
    while l.installed.contains_key(&id) {
        id = format!("{base}-{n}");
        n += 1;
    }
    // Easy Setup stays on for a developer's build, whatever Settings says: they're trying it out.
    let mode = if tag == "own" { crate::brought_in_mode(&l.settings.ui, &id) } else { SetupMode::Easy };
    let mut g = Installed {
        id: id.clone(),
        name,
        game,
        repo: prof.as_ref().map(|p| p.repo.clone()).unwrap_or_default(),
        tag: tag.into(),
        version: String::new(),
        path: dir,
        exe,
        asset: String::new(),
        installed_at: now(),
        updated_at: now(),
        local: true,
        mode,
        ..Default::default()
    };
    more(&mut g);
    l.put(&id, g);
    let g = l.installed[&id].clone();
    drop(l);
    st.save();
    Ok(g)
}

#[derive(Serialize)]
pub struct Item {
    /// "ok", "warn" or "err".
    level: &'static str,
    text: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    detail: String,
}

#[derive(Serialize)]
pub struct Report {
    /// Where the launcher's profile for it comes from: "appimage", "folder", "release" (the
    /// catalog's copy of the release's own file), "ours" (our profile for the game) or "none".
    source: &'static str,
    file: String,
    has_file: bool,
    /// The file can't be read as JSON, or doesn't fit the format: what's wrong and where.
    error: String,
    /// What the file gives players: 0 nothing yet, 1 plays from the launcher, 2 settings, 3 full setup.
    /// Kept for older pages; the page shows `flow` and `caps` instead.
    level: u8,
    /// How the game gets the player's copy: "launch" (passed to it when it starts), "prepare" (a
    /// step that runs once before Play), or "" when it asks for nothing.
    flow: &'static str,
    /// What the setup can do besides: "settings", "verify" (known dumps), "inputs" (more than one
    /// file), "saves" (says where it saves).
    caps: Vec<&'static str>,
    items: Vec<Item>,
    /// The file in today's SDK, when it isn't yet (see `converted`), to copy into the release.
    #[serde(skip_serializing_if = "Option::is_none")]
    converted: Option<String>,
}

/// The setup's flow and what it can do, read from the profile as it is (no new fields needed).
fn summary(p: &profile::Profile) -> (&'static str, Vec<&'static str>) {
    let flow = if p.prepare.is_some() { "prepare" } else if p.game.is_some() || !p.inputs.is_empty() { "launch" } else { "" };
    let mut caps = vec![];
    if !p.settings.is_empty() {
        caps.push("settings");
    }
    if p.game.as_ref().is_some_and(|g| !g.dumps.is_empty()) || p.inputs.iter().any(|i| !i.dumps.is_empty()) {
        caps.push("verify");
    }
    if p.inputs.len() > 1 {
        caps.push("inputs");
    }
    if no_saves_item(p).is_none() {
        caps.push("saves");
    }
    (flow, caps)
}


fn ok(text: impl Into<String>) -> Item {
    Item { level: "ok", text: text.into(), detail: String::new() }
}
fn warn(text: impl Into<String>, detail: impl Into<String>) -> Item {
    Item { level: "warn", text: text.into(), detail: detail.into() }
}
fn err(text: impl Into<String>, detail: impl Into<String>) -> Item {
    Item { level: "err", text: text.into(), detail: detail.into() }
}

/// What the launcher makes of a game's recomplauncher.json: read fresh from its folder each time.
#[tauri::command(async)]
pub fn dev_check(st: State<'_, App>, id: String) -> Res<Report> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't in your Library.".into()))?;
    let dir = g.path.clone();
    let file = dir.join(FILE);
    let embedded = profile::release_profile(&dir).filter(|p| p.embedded);
    let mut items = vec![];
    let mut error = String::new();
    let mut conv: Option<String> = None;
    let mut prof: Option<profile::Profile> = None;
    let has_file = file.is_file() || embedded.is_some();
    if has_file {
        let text = embedded.as_ref().map(|p| Ok(p.raw.to_string())).unwrap_or_else(|| std::fs::read_to_string(&file));
        match text {
            Err(e) => error = format!("It can't be read: {e}"),
            Ok(text) => match serde_json::from_slice::<Value>(profile::without_bom(text.as_bytes())) {
                Err(e) => error = format!("It isn't valid JSON: {e}."),
                Ok(v) => {
                    conv = converted(&v).and_then(|c| serde_json::to_string_pretty(&c).ok());
                    if v.get("game").is_some() {
                        items.push(warn("\"game\" is read as the input \"game\"", "Named inputs are the one way to ask for files now, with every option game had, and RecompLauncher 1.0 stops reading game. Your file in today's format is below: use it in your next release."));
                    }
                    if let Some(o) = v.as_object() {
                        let unknown: Vec<&String> = o.keys().filter(|k| !TOP_KEYS.contains(&k.as_str()) && !IGNORED_KEYS.contains(&k.as_str())).collect();
                        let old: Vec<&String> = o.keys().filter(|k| IGNORED_KEYS.contains(&k.as_str())).collect();
                        if !old.is_empty() {
                            items.push(warn(
                                format!("Ignored: {}", old.iter().map(|k| format!("\"{k}\"")).collect::<Vec<_>>().join(", ")),
                                "The launcher reads the recomplauncher.json in your release, so it never has to say which launcher it needs. You can delete them.",
                            ));
                        }
                        if !unknown.is_empty() {
                            items.push(warn(
                                format!("Not part of the format: {}", unknown.iter().map(|k| format!("\"{k}\"")).collect::<Vec<_>>().join(", ")),
                                "These are skipped. Check the spelling against the developer guide.",
                            ));
                        }
                        // Several games in one recomp: each with its own tile, time and achievements.
                        if let Some(list) = o.get("games") {
                            match crate::games::check(list) {
                                Err(why) => items.push(err("\"games\" can't be used as it is", why)),
                                Ok(()) => {
                                    let all: Vec<crate::games::Game> = serde_json::from_value(list.clone()).unwrap_or_default();
                                    // An edition_of that doesn't fit: left out, the rest is used.
                                    for why in crate::games::edition_problems(&all) {
                                        items.push(warn("An edition_of is left out", why));
                                    }
                                    let groups = crate::games::of(Some(list), &serde_json::Value::Null).iter().filter(|g| g.edition_of.is_empty()).count();
                                    match all.len() {
                                        0 | 1 => items.push(warn("\"games\" lists fewer than two games", "With one game or none, the recomp shows as one game, as before.")),
                                        n if groups == 1 => items.push(ok(format!("One game in {n} editions: players pick theirs in Easy Setup"))),
                                        _ => items.push(ok(format!("Carries {groups} games, each with its own tile"))),
                                    }
                                }
                            }
                        }
                        let listing = listing_of(&crate::cached_catalog(&st), &g, &v);
                        items.extend(achievement_items(&v, &listing));
                        items.extend(list_to_share(&v, &listing, &g.game, &crate::ach::kept_games(&st.dir)));
                    } else {
                        error = "The file has to be one JSON object, in { }.".into();
                    }
                    if error.is_empty() {
                        match read_profile(&v, &dir) {
                            Err(e) => error = e,
                            Ok(p) => prof = Some(p.kept_in(crate::saves::prefix_user(&g))),
                        }
                    }
                }
            },
        }
    }
    // What's actually used: embedded metadata, the folder file, then catalog/built-in.
    let cat = crate::cached_catalog(&st);
    let entry = catalog::app(&cat, &id).cloned().unwrap_or(Value::Null);
    let used = profile::find_for(&g, &entry);
    // Where it comes from is find's own answer (profile::Origin): the catalog's copy of the
    // release's own file, or our profile turned on for the game.
    let source = match used.as_ref().map(|p| p.origin) {
        Some(profile::Origin::Folder) => if embedded.is_some() { "appimage" } else { "folder" },
        Some(profile::Origin::Release) => "release",
        Some(profile::Origin::Ours) => "ours",
        Some(profile::Origin::None) | None => "none",
    };
    let mut level = 0u8;
    if let Some(p) = prof.as_ref() {
        if p.format != 1 {
            items.push(err("\"format\" has to be 1", "Without it the launcher skips the whole file."));
        } else {
            items.push(ok("Format 1"));
        }
        level = check_profile(p, &dir, &g, &mut items);
    } else if !has_file && source == "none" {
        items.push(warn(
            "No recomplauncher.json in this folder",
            "Play still starts the program below, but players set the game up by hand. Make a starter file to begin.",
        ));
    } else if let Some(p) = used.as_ref() {
        items.push(warn(
            if source == "release" { "Using your release's file, as recomplauncher.com read it" } else { "Using RecompLauncher's profile for this game" },
            "A recomplauncher.json in your release takes its place.",
        ));
        level = check_profile(p, &dir, &g, &mut items);
    }
    let location = embedded.map(|p| p.location).unwrap_or_else(|| file.display().to_string());
    let (flow, caps) = prof.as_ref().filter(|p| p.format == 1).or(used.as_ref()).map(summary).unwrap_or(("", vec![]));
    Ok(Report { source, file: location, has_file, error, level, flow, caps, items, converted: conv })
}

/// The website's listing for a build: its own, or the one it's a copy of (a build from a folder has
/// an id of its own). Null when there is none. The file's own repo goes first: the developer can
/// have changed it since the build was added.
fn listing_of(cat: &Value, g: &Installed, file: &Value) -> Value {
    let repo = file.get("repo").and_then(Value::as_str).filter(|r| !r.trim().is_empty()).unwrap_or(&g.repo);
    let own = catalog::app(cat, &g.id);
    let copied = || crate::listing_for_copy(cat, repo, || None).and_then(|(id, _)| catalog::app(cat, &id));
    own.or_else(copied).cloned().unwrap_or(Value::Null)
}

/// The key that shares another game's achievements, in place of the lists.
const SHARED: &str = "achievements_of";

/// The file's achievement lists with their leaderboards: the one at the top, or each game's own in a file with "games".
fn achievement_items(file: &Value, listing: &Value) -> Vec<Item> {
    let origin = listing.get("origin").and_then(Value::as_str).unwrap_or("");
    let own = listing.get("id").and_then(Value::as_str).unwrap_or("");
    let keys_in = |at: &Value| -> Vec<String> { crate::ach_section::KEYS.iter().chain([&SHARED]).filter(|k| at.get(k).is_some()).map(|k| format!("\"{k}\"")).collect() };
    let top = keys_in(file);
    let own_games = file.get("games").filter(|list| !crate::games::parse(list).is_empty());
    let Some(raw_games) = own_games else {
        return if top.is_empty() { vec![] } else { achievement_list_items(file, origin, "", own) };
    };
    let mut items = vec![];
    if !top.is_empty() {
        items.push(warn(format!("The {} at the top of the file count for nothing", top.join(" and ")), "In a file with \"games\", each game has a list of its own. Move it into that game's entry."));
    }
    let all = crate::games::of(Some(raw_games), listing);
    for g in &all {
        let raw = raw_games.as_array().into_iter().flatten().find(|x| x["id"] == g.id.as_str());
        let Some(raw) = raw.filter(|x| !keys_in(x).is_empty()) else { continue };
        let console = if !g.console.is_empty() { &g.console } else if !g.title_id.is_empty() { "x360" } else { origin };
        items.extend(achievement_list_items(raw, console, &format!(" for {}", g.name), &format!("{own}--{}", g.id)));
        if crate::picked_in_menu(&all, g, false) {
            items.push(warn(format!("Achievements for {} can't unlock", g.name), "Without \"args\" Play opens your own menu, and the launcher can't tell which game is played there."));
        }
    }
    items
}

/// A file without achievements, for a game another recomp has a list for: the line that shares it.
/// `game` is the game the build is of, when neither the file nor its listing says.
fn list_to_share(file: &Value, listing: &Value, game: &str, games: &Value) -> Option<Item> {
    let says = [SHARED, "games"].iter().chain(&crate::ach_section::KEYS).any(|k| file.get(k).is_some());
    let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
    let id = text(listing, "id");
    if says || crate::ach::has_list(games, &id) {
        return None;
    }
    let game = [text(file, "game"), text(listing, "game"), game.to_string()].into_iter().find(|g| !g.is_empty())?;
    let found = crate::ach::lists_for_same_game(games, &id, &game, &text(listing, "origin"));
    let first = found.first()?;
    let count = first.get("achievements").and_then(Value::as_u64).unwrap_or(0);
    let mut item = ok(format!("{} has achievements for this game already: {count}", text(first, "name")));
    item.detail = format!("Your players can earn the same ones. Agree on it with that project, send its events from your code, and add \"{SHARED}\": \"{}\" to this file.", text(first, "id"));
    Some(item)
}

/// `named`: what `at` says after "achievements_of". `own`: the id of the game that says it.
fn shared_item(at: &Value, named: &Value, whose: &str, own: &str) -> Item {
    let Some(game) = crate::ach::shares(named.as_str().unwrap_or_default(), own) else {
        return err(format!("\"{SHARED}\"{whose} doesn't name another game"), "Write the game's id as it is in its link: recomplauncher.com/game/<id>.");
    };
    if crate::ach_section::KEYS.iter().any(|k| at.get(k).is_some()) {
        return err(format!("\"{SHARED}\"{whose} is beside lists of its own"), format!("It shares {game}'s achievements and leaderboards, so its own count for nothing. Take one of the two out."));
    }
    ok(format!("Achievements{whose}: shared with {game}"))
}

/// `at`: the file, or the entry of "games" the lists are in.
fn achievement_list_items(at: &Value, console: &str, whose: &str, own: &str) -> Vec<Item> {
    const SHOWN: usize = 10;
    if let Some(named) = at.get(SHARED) {
        return vec![shared_item(at, named, whose, own)];
    }
    let found = crate::ach_section::check(at, console);
    let mut items = vec![];
    if found.wrong.is_empty() {
        let count = |key: &str| at[key].as_array().map_or(0, Vec::len);
        let boards = count("leaderboards");
        let boards = if boards > 0 { format!(", leaderboards: {boards}") } else { String::new() };
        items.push(ok(format!("Achievements{whose}: {}{boards}", count("achievements"))));
    } else {
        let more = found.wrong.len().saturating_sub(SHOWN);
        let more = if more > 0 { format!(" And {more} more.") } else { String::new() };
        let first = found.wrong.iter().take(SHOWN).cloned().collect::<Vec<_>>().join(" ");
        items.push(err(format!("\"achievements\"{whose} can't be used as it is"), format!("{first}{more} The whole list is left out until it's right. The rest of the file works.")));
    }
    if !found.skipped.is_empty() {
        items.push(warn(format!("Not part of the format in \"achievements\"{whose}: {}", found.skipped.join(", ")), "These are skipped. Check the spelling against the developer guide."));
    }
    items
}

/// What the file says about one copy the player picks: what it asks for, its check, its dumps, and
/// the copy picked here.
fn copy_items(i: &crate::inputs::Input, g: &Installed) -> Vec<Item> {
    let field = |name: &str| if i.lifted { format!("\"game.{name}\"") } else { format!("\"{name}\" of \"{}\"", i.id) };
    let mut out = vec![];
    if i.label.trim().is_empty() {
        out.push(warn(format!("{} is empty", field("label")), "It's what the setup screen asks the player for. Name the region or serial if only one works."));
    } else {
        out.push(ok(format!("Asks for: {}", i.label)));
    }
    out.push(check_item(&field("check"), &i.as_copy()));
    for d in i.dumps.iter().filter(|d| d.crc32.trim().is_empty()) {
        out.push(warn(format!("The \"{}\" dump needs a \"crc32\"", d.name), "Take it from Redump."));
    }
    out.push(match crate::inputs::file_of(i, g) {
        Some(c) => ok(format!("Your copy: {}", c.display())),
        None => warn(format!("No copy set up yet for \"{}\"", i.id), "Use Set up from the game's page to try the setup screen with your own disc."),
    });
    out
}

/// What a copy's check (`field`, as the file names it) lets the launcher do with it.
fn check_item(field: &str, copy: &profile::GameCopy) -> Item {
    let c = &copy.check;
    if !copy.checks_anything() {
        return warn(format!("No {field}"), "Any disc or folder is accepted, and the launcher can find the player's copy only by its name.");
    }
    // The game scanner doesn't look for Mac apps, so a bundle ID alone checks the app the player
    // picks but finds nothing by itself.
    let without_apps = profile::Check { mac_bundle_ids: vec![], ..c.clone() };
    if !c.mac_bundle_ids.is_empty() && without_apps.is_empty() {
        return ok("Checks the Mac app the player picks by its bundle ID");
    }
    // Every PlayStation game folder has these, so without title IDs the folder is found only by
    // its title, and that often has an edition or subtitle the game's name doesn't.
    let file_name = c.file.rsplit(['/', '\\']).next().unwrap_or("");
    let shared = file_name.eq_ignore_ascii_case("eboot.bin") || file_name.eq_ignore_ascii_case("param.sfo");
    if shared && c.ids.is_empty() {
        return warn(
            format!("{field} lists no title IDs"),
            format!("Every PlayStation game has {file_name}, so the launcher finds the player's folder only by its title, which can have an edition or subtitle your game's name doesn't. Add \"ids\" with each region's title ID, like [\"CUSA00242\"]."),
        );
    }
    if !copy.identifies() {
        return ok("Checks the player's copy, and finds it in their folders by its name");
    }
    ok("Checks the player's copy and finds it in their folders")
}

/// Values the launcher leaves out of a settings file: a line break in an INI file.
fn bad_values(p: &profile::Profile, c: &profile::Config) -> Vec<Item> {
    let mut items = vec![];
    if c.format != "ini" {
        return items;
    }
    let choices = p.settings.iter().filter(|s| s.target == c.id).flat_map(|s| &s.choices).flat_map(|ch| &ch.set);
    let values = c.ensure.iter().chain(&c.always).chain(&c.new).chain(choices);
    let broken: BTreeSet<&String> = values.filter(|(k, v)| profile::breaks_line(k) || profile::breaks_line(v)).map(|(k, _)| k).collect();
    for key in broken {
        items.push(err(format!("Settings file \"{}\": {key:?} has a line break", c.id), "It's left out of the file."));
    }
    items
}

/// The developer's file as Play reads it: an AppImage unpacked at install is gone, so a program
/// named `….AppImage` starts its AppRun (profile::to_apprun). Checked as written, such a file said
/// none of its programs was in the folder.
fn read_profile(v: &Value, dir: &Path) -> Result<profile::Profile, String> {
    let mut p = serde_json::from_value::<profile::Profile>(v.clone()).map_err(|e| format!("It doesn't fit the format: {e}."))?;
    profile::to_apprun(&mut p, dir);
    Ok(p)
}

/// A program the profile names inside an unpacked AppImage instead of the AppImage itself, which
/// starts its AppRun. The launcher gives it the AppImage's library folders, APPDIR and OWD, but not
/// the rest of what that AppRun sets up, so a game that worked as an AppImage can stop at once
/// (mkw-recomp's `mkw`: libvpx.so.6 not found). Nothing for the AppRun itself or a plain folder.
fn inside_appimage_item(field: &str, program: &Path, dir: &Path) -> Option<Item> {
    if program.file_name().is_some_and(|n| n == "AppRun") {
        return None;
    }
    crate::appimage_root(program, dir)?;
    let name = program.strip_prefix(dir).unwrap_or(program).display().to_string();
    Some(warn(
        format!("\"{field}\" starts {name} inside your AppImage, not its AppRun"),
        "It gets your AppImage's library folders, APPDIR and OWD, but nothing else your AppRun sets up. Name the AppImage itself (MyGame-x86_64.AppImage) so it starts through AppRun, unless your program runs on its own, with an rpath like $ORIGIN/lib for its libraries.",
    ))
}

/// The checks, top to bottom in the order of the developer guide. Gives back the level reached.
fn check_profile(p: &profile::Profile, dir: &Path, g: &Installed, items: &mut Vec<Item>) -> u8 {
    let mut level = 0u8;
    // Level 1: start and game
    if !p.inputs.is_empty() {
        match crate::inputs::validate(p) {
            Ok(()) => items.push(ok(format!("Named inputs: {}", p.inputs.iter().map(|i| i.id.as_str()).collect::<Vec<_>>().join(", ")))),
            Err(why) => items.push(err("Invalid named setup inputs", why)),
        }
    }
    items.extend(unread_sha256(p));
    match p.start.as_ref() {
        None => items.push(warn("No \"start\"", "Play starts the program the launcher found, with no arguments of yours.")),
        Some(s) if s.program.is_empty() => items.push(err("\"start.program\" is empty", "List the path of your program, from the top of your release.")),
        Some(s) => match p.program_for(dir, crate::boot::windows_build(g.proton)) {
            Some(path) => {
                let x = path.strip_prefix(dir).unwrap_or(&path).display();
                items.push(ok(format!("Play starts {x}{}", if s.args.is_empty() { String::new() } else { format!(" {}", s.args.join(" ")) })));
                items.extend(inside_appimage_item("start.program", &path, dir));
                level = 1;
            }
            None => items.push(err(format!("None of \"start.program\" is in this folder: {}", s.program.join(", ")), "The paths start from the top of your release, next to recomplauncher.json.")),
        },
    }
    if let Some(s) = p.start.as_ref().filter(|s| !s.env.is_empty()) {
        let bad: Vec<&String> = s.env.keys().filter(|k| !profile::env_name_ok(k)).collect();
        if bad.is_empty() {
            items.push(ok(format!("The game also gets {}", s.env.keys().cloned().collect::<Vec<_>>().join(", "))));
        } else {
            items.push(warn(format!("Left out of \"start.env\": {}", bad.iter().map(|x| x.as_str()).collect::<Vec<_>>().join(", ")),
                "Names are letters, digits and _. The launcher's own RECOMPLAUNCHER_ ones and system ones like PATH can't be set."));
        }
    }
    if let Some(gc) = p.game.as_ref() {
        if !["iso", "folder", "iso_or_folder"].contains(&gc.kind.as_str()) {
            items.push(err(format!("\"game.kind\" is \"{}\"", gc.kind), "Use \"iso\", \"folder\" or \"iso_or_folder\"."));
        }
    }
    // An older file's `game` block is read as the input it stands for, as setup and Play read it.
    let mut read = p.clone();
    read.lift_game();
    for i in read.inputs.iter().filter(|i| i.picked() && matches!(i.role.as_str(), "game" | "disc")) {
        items.extend(copy_items(i, g));
    }
    if read.main_copy().is_none() {
        items.push(ok("No \"game\": your recomp finds the game itself"));
    }
    // Where it saves: what backups and cloud saves copy.
    items.extend(no_saves_item(p));
    for t in &save_paths(p) {
        // Backups and cloud saves match a * in the last part only: one earlier never matches, so
        // the folder would never be "there yet" and nothing would ever be copied.
        if star_before_last(t) {
            items.push(star_err(t));
            continue;
        }
        let f = crate::saves::resolve_for(t, &g);
        let shown = if t.contains('*') { f.parent().map(Path::to_path_buf).unwrap_or(f.clone()) } else { f.clone() };
        if shown.exists() {
            items.push(ok(format!("Saves: {}", f.display())));
        } else {
            items.push(warn(format!("Saves: {} isn't there yet", f.display()), "Play once so the game makes it. Check the path if it still isn't there after."));
        }
    }
    // Level 2: config and settings
    let mut ids = BTreeSet::new();
    for c in &p.config {
        if !["toml", "ini", "json"].contains(&c.format.as_str()) {
            items.push(err(format!("Settings file \"{}\": format \"{}\"", c.id, c.format), "Use \"toml\", \"ini\" or \"json\"."));
            continue;
        }
        ids.insert(c.id.clone());
        items.extend(bad_values(p, c));
        match profile::place(&c.file, dir, p.prefix_user.as_deref()) {
            Some(f) if f.is_file() => items.push(ok(format!("Settings file \"{}\": {}", c.id, f.display()))),
            Some(f) if !c.new.is_empty() => items.push(ok(format!("Settings file \"{}\": made on the first start, at {}", c.id, f.display()))),
            Some(f) => items.push(warn(format!("Settings file \"{}\" isn't there yet: {}", c.id, f.display()), "Start the game once so it writes it, or give \"new\" defaults.")),
            None => items.push(err(format!("Settings file \"{}\": no path applies", c.id), "Give an entry without \"if\" as the fallback.")),
        }
    }
    let mut seen = BTreeSet::new();
    let current = p.current(dir, &g.picks);
    for (i, s) in p.settings.iter().enumerate() {
        if !seen.insert(s.id.clone()) {
            items.push(err(format!("Two settings are called \"{}\"", s.id), "Each needs its own id."));
        }
        if s.target != "args" && !ids.contains(&s.target) {
            items.push(err(format!("\"{}\" is in \"{}\", which isn't one of your settings files", s.label, s.target), "Use a \"config\" id, or \"args\" for the command line."));
            continue;
        }
        if let Some(sl) = s.slider.as_ref() {
            if !(sl.min < sl.max) {
                items.push(err(format!("\"{}\": the slider's \"min\" has to be below its \"max\"", s.label), "Give the lowest and highest values the game takes."));
                continue;
            }
            if s.target == "args" {
                let list = if s.args.is_empty() { &sl.args } else { &s.args };
                if !list.iter().any(|a| a.contains("{value}")) {
                    items.push(err(format!("\"{}\": no {{value}} in its \"args\"", s.label), "Write where the number goes, like [\"--sens\", \"{value}\"]."));
                    continue;
                }
                items.push(ok(format!("{}: a slider on the command line, {} to {}", s.label, sl.min, sl.max)));
                continue;
            }
            let key = if sl.key.is_empty() { s.id.as_str() } else { sl.key.as_str() };
            let has = p.config_file(&s.target, dir).and_then(|f| f.get(key)).is_some() || s.defaults.contains_key(key);
            if has {
                items.push(ok(format!("{}: {} (a slider, {} to {})", s.label, p.slider_now(s, dir).unwrap_or_default(), sl.min, sl.max)));
            } else {
                items.push(warn(format!("{}: the file has no \"{key}\"", s.label), "Put the game's own value in \"defaults\" so the slider starts there."));
            }
            continue;
        }
        if let Some(b) = s.bindings.as_ref() {
            if b.actions.is_empty() || b.actions.iter().any(|a| a.key.trim().is_empty()) {
                items.push(err(format!("\"{}\": every action in its \"bindings\" needs a \"key\"", s.label), "List the actions, each with the key it has in the file."));
                continue;
            }
            if s.target == "args" {
                items.push(err(format!("\"{}\": key bindings go in a settings file", s.label), "Put it \"in\" one of your \"config\" files."));
                continue;
            }
            let f = p.config_file(&s.target, dir);
            let missing: Vec<String> = b.actions.iter().filter(|a| f.as_ref().and_then(|f| f.get(&a.key)).is_none() && !s.defaults.contains_key(&a.key)).map(|a| format!("\"{}\"", a.key)).collect();
            if missing.is_empty() {
                items.push(ok(format!("{}: {} actions (key bindings)", s.label, b.actions.len())));
            } else {
                items.push(warn(format!("{}: the file has no {}", s.label, missing.join(", ")), "Put the game's own keys in \"defaults\" so each action shows them."));
            }
            continue;
        }
        if s.choices.len() < 2 {
            items.push(warn(format!("\"{}\" has {} choice", s.label, s.choices.len()), "Give it at least two."));
            continue;
        }
        let shown = current.get(i).map(|c| c.0).unwrap_or(0);
        let label = s.choices.get(shown).map(|c| c.label.as_str()).unwrap_or("");
        if s.target == "args" {
            items.push(ok(format!("{}: {} (on the command line)", s.label, label)));
        } else if let Some(f) = p.config_file(&s.target, dir) {
            let matched = s.choice_in(&f).is_some();
            let missing: Vec<&String> = s.choices.iter().flat_map(|c| c.set.keys()).filter(|k| s.value_in(&f, k).is_none()).collect::<BTreeSet<_>>().into_iter().collect();
            if matched {
                items.push(ok(format!("{}: {}", s.label, label)));
            } else if !missing.is_empty() {
                items.push(warn(format!("{}: the file has no {}", s.label, missing.iter().map(|k| format!("\"{k}\"")).collect::<Vec<_>>().join(", ")), "Put the game's own values in \"defaults\" so the right choice shows."));
            } else {
                items.push(warn(format!("{}: none of its choices match the file, so it shows \"{}\"", s.label, s.choices[0].label), "Give each choice the value the game writes in its file."));
            }
        }
    }
    if level >= 1 && !p.settings.is_empty() {
        level = 2;
    }
    // Level 3: prepare and dumps
    if let Some(pr) = p.prepare.as_ref() {
        match pr.program_in(dir) {
            Some(x) => {
                items.push(ok(format!("Setup step: {}", x.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default())));
                items.extend(inside_appimage_item("prepare.program", &x, dir));
                if level >= 2 {
                    level = 3;
                }
            }
            None => items.push(err("None of \"prepare.program\" is in this folder", pr.program.join(", "))),
        }
        items.extend(option_items(&pr.options));
        items.extend(version_item(&pr.version));
        items.extend(done_item(p));
        let bad: Vec<&str> = pr.env.keys().filter(|k| !profile::env_name_ok(k)).map(String::as_str).collect();
        if !bad.is_empty() {
            items.push(warn(format!("Left out of \"prepare.env\": {}", bad.join(", ")),
                "Names are letters, digits and _. The launcher's own RECOMPLAUNCHER_ ones and system ones like PATH and TEMP can't be set: the step gets a temp folder of its own."));
        }
        items.extend(keeps_copy_items(p, dir));
    }
    items.extend(system_item(p));
    items.extend(requirements_item(p));
    items.extend(starts_with_item(p));
    items.extend(saves_folder_items(p));
    items.extend(outside_item(p));
    level
}

/// `system`: values the launcher can't read as a version, or a graphics API it doesn't know. Those
/// are ignored, so the PC is never checked against them.
fn system_item(p: &profile::Profile) -> Option<Item> {
    let bad = crate::sysneeds::bad_values(p.system.as_ref()?);
    if bad.is_empty() {
        return None;
    }
    Some(warn(
        format!("Not read in \"system\": {}", bad.join(", ")),
        format!("Versions are numbers with dots (\"10\", \"2.35\", \"1.3\"), and graphics APIs are {}. Linux builds give glibc, not a version.", crate::sysneeds::GRAPHICS.join(", ")),
    ))
}

/// `system.minimum` and `recommended`: values that aren't text and levels that aren't an object.
/// They're still shown, as written, so this only says how they'll look. Any key is allowed, so a
/// key of the project's own is no mistake and gets no warning.
fn requirements_item(p: &profile::Profile) -> Option<Item> {
    let notes = crate::sysneeds::level_notes(p.system.as_ref()?);
    if notes.is_empty() {
        return None;
    }
    Some(warn(
        format!("Shown as written in \"system\": {}", notes.join(", ")),
        "Write each value as text, inside an object, for example \"minimum\": { \"ram\": \"8 GB\" }.",
    ))
}

/// `mods.starts_with` that the Mods tab doesn't read: a list it can't read, or one with a loader
/// other than folder. Mods then go in as if it weren't there.
fn starts_with_item(p: &profile::Profile) -> Option<Item> {
    let m = p.mods.as_ref().filter(|m| m.get("starts_with").is_some())?;
    if let Err(why) = crate::mods::starts_with(m) {
        return Some(warn("\"mods.starts_with\" isn't read", why));
    }
    if m.get("loader").and_then(Value::as_str) != Some("folder") {
        return Some(warn("\"mods.starts_with\" isn't read", "It's only for \"loader\": \"folder\"."));
    }
    None
}

/// A step that builds the game from the player's copy, without `prepare.done`: the launcher can't
/// tell the build is there, so it can't keep the game set up after an update, or use a build the
/// player already has. Only then: a step that only fetches extras needs no list. A keeps_copy
/// step gets its own, more exact warning from keeps_copy_items.
fn done_item(p: &profile::Profile) -> Option<Item> {
    let pr = p.prepare.as_ref()?;
    let from_copy = p.game.is_some() || !p.inputs.is_empty();
    if !from_copy || !pr.done.is_empty() || pr.keeps_copy {
        return None;
    }
    Some(warn(
        "No \"prepare.done\"",
        "List a file your step always leaves, like \"{data}/build/game.pak\": the launcher then knows the game is built, keeps it set up after an update, and can use a build the player already has.",
    ))
}

/// Every save path the file names, the release's own and each game's, once each.
fn save_paths(p: &profile::Profile) -> Vec<String> {
    let all = games::of(p.games.as_ref(), &Value::Null);
    let mut paths: Vec<String> = vec![];
    for path in p.saves.iter().chain(all.iter().flat_map(|g| &g.saves)) {
        if !paths.contains(path) {
            paths.push(path.clone());
        }
    }
    paths
}

/// A `*` in a part of the path before the last one ("{documents}/Game/*/saves").
fn star_before_last(path: &str) -> bool {
    let path = path.trim().replace('\\', "/");
    let Some((head, _last)) = path.trim_end_matches('/').rsplit_once('/') else { return false };
    head.contains('*')
}

fn star_err(path: &str) -> Item {
    err(format!("Saves: a * only works in the last part of the path ({})", path.trim()), "List the folder above it instead, e.g. {data}/saves.")
}

/// Nobody has said where it saves, or where some of its games do. None when every game has a place.
fn no_saves_item(p: &profile::Profile) -> Option<Item> {
    let all = games::of(p.games.as_ref(), &Value::Null);
    if all.is_empty() {
        let none = p.saves.is_empty();
        return none.then(|| warn("No \"saves\"", "Backups and cloud saves copy nothing until the player picks the game's save folder. Say where it saves, and they work for everyone."));
    }
    let without = games::without_saves(&all, &p.saves);
    if without.is_empty() {
        return None;
    }
    let names: Vec<&str> = without.iter().map(|g| g.name.as_str()).collect();
    Some(warn(
        format!("No \"saves\" for {}", names.join(", ")),
        "Backups and cloud saves copy nothing of these games until the player picks a save folder. Give each one its own \"saves\", or the release one they share.",
    ))
}

/// folders.saves with a `*` before its last part: the same mistake as in "saves".
fn saves_folder_items(p: &profile::Profile) -> Vec<Item> {
    let Some(places) = p.folders.get("saves") else { return vec![] };
    places.iter().filter(|f| star_before_last(&f.path)).map(|f| star_err(&f.path)).collect()
}

/// The places outside the game's folder a profile has the game write to (saves, settings, builds,
/// the folders it passes): an error. What's there is left behind when the game moves or is
/// uninstalled, and backups miss it; everything in `{install}` or `{data}` goes with the game.
fn outside_item(p: &profile::Profile) -> Option<Item> {
    const OUTSIDE: [&str; 5] = ["{home}", "{local}", "{config}", "{documents}", "{appdata}"];
    let saves = save_paths(p);
    let mut written: Vec<&str> = saves.iter().map(String::as_str).collect();
    written.extend(p.config.iter().flat_map(|c| c.file.iter().map(|f| f.path.as_str())));
    written.extend(p.folders.values().flatten().map(|f| f.path.as_str()));
    if let Some(s) = p.start.as_ref() {
        written.extend(s.args.iter().chain(s.env.values()).map(String::as_str));
    }
    if let Some(pr) = p.prepare.as_ref() {
        written.extend(pr.args.iter().chain(pr.env.values()).chain(pr.done.iter()).map(String::as_str));
    }
    let mut outside: Vec<&str> = written.into_iter().filter(|w| profile::climbs(w) || OUTSIDE.iter().any(|o| w.contains(o))).collect();
    outside.sort();
    outside.dedup();
    if outside.is_empty() {
        return None;
    }
    Some(err(
        format!("Writes outside {{install}} and {{data}}: {}", outside.join(", ")),
        "Keep saves, settings, caches and builds in {data} (or {install}): they then move, back up and uninstall with the game. Players' saves already elsewhere are fine to keep reading.",
    ))
}

/// prepare.keeps_copy: run again without the copy, leaving out the arguments with {input:game} in them.
/// Only what would make that run go wrong, or never happen, is said; nothing stops the game.
fn keeps_copy_items(p: &profile::Profile, dir: &Path) -> Vec<Item> {
    let Some(pr) = p.prepare.as_ref().filter(|pr| pr.keeps_copy) else { return vec![] };
    let mut out = vec![];
    // "--game", "{input:game}": leaving out "{input:game}" alone would hand --game the next
    // argument. Older files write the same copy as "{game}".
    if pr.args.iter().any(|a| a == "{input:game}" || a == "{game}") {
        out.push(warn("\"{input:game}\" is an argument of its own in \"prepare.args\"", "With keeps_copy, the launcher leaves out every argument with {input:game} in it when it builds again without the copy. Write the copy as one argument, like \"--game={input:game}\"."));
    }
    if !p.can_have_build_home(dir) {
        out.push(warn("\"prepare.keeps_copy\" has no build folder to look in", "List the folder your step keeps the copy's files in as \"folders.game\" (in a list, the first entry whose \"if\" exists; not the game's own folder). Without it, players are asked for their copy again."));
    }
    if pr.done.is_empty() {
        out.push(warn("\"prepare.keeps_copy\" without \"prepare.done\"", "List the files a finished build has, so the launcher can tell when it has to build again."));
    }
    out
}

/// An input's sha256 that nothing reads: only a file picked for an update is checked against one
/// (take_pick), so an update that takes nothing but a folder never is. The older `game` block's update
/// counts as well.
fn unread_sha256(p: &profile::Profile) -> Option<Item> {
    let mut p = p.clone();
    p.lift_game();
    let checked = |i: &crate::inputs::Input| i.role == "update" && i.as_extra().wants_file();
    let unread: Vec<String> = p.inputs.iter().filter(|i| !i.sha256.is_empty() && !checked(i)).map(|i| format!("\"{}\"", i.id)).collect();
    if unread.is_empty() {
        return None;
    }
    Some(warn(format!("\"sha256\" isn't checked on {}", unread.join(", ")), "Only a file picked for an input with role \"update\" is checked against it, never a folder. For a copy of a game, \"dumps\" says whether it's a known one."))
}

/// prepare.version: ignored now. Every new release builds again by itself.
fn version_item(v: &str) -> Option<Item> {
    if v.is_empty() {
        return None;
    }
    Some(warn("Ignored: \"prepare.version\"", "Every new release of your game builds again by itself, so there's nothing to bump. You can delete it."))
}

/// What's wrong with a setup step's options (prepare.options), in plain words, or what's fine.
fn option_items(opts: &[profile::PrepareOption]) -> Vec<Item> {
    let mut items = vec![];
    let mut seen = BTreeSet::new();
    for (i, o) in opts.iter().enumerate() {
        let name = if o.label.trim().is_empty() { format!("Option {}", i + 1) } else { o.label.clone() };
        let id_ok = !o.id.is_empty() && o.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
        let mut bad = vec![];
        if o.id.is_empty() {
            bad.push("it has no \"id\"".to_string());
        } else if !id_ok {
            bad.push(format!("its id \"{}\" can only have a-z, 0-9 and _", o.id));
        } else if !seen.insert(o.id.clone()) {
            bad.push(format!("another option already has the id \"{}\"", o.id));
        }
        if o.label.trim().is_empty() {
            bad.push("it has no \"label\" to show the player".into());
        }
        if o.args.is_empty() {
            bad.push("it has no \"args\", so ticking it changes nothing".into());
        }
        for os in o.os.iter().filter(|x| !["windows", "linux", "macos"].contains(&x.to_ascii_lowercase().as_str())) {
            bad.push(format!("\"os\" has \"{os}\": it takes windows, linux and macos"));
        }
        if !o.gpu.is_empty() && !["nvidia", "amd"].contains(&o.gpu.to_ascii_lowercase().as_str()) {
            bad.push(format!("\"gpu\" is \"{}\": it takes nvidia or amd", o.gpu));
        }
        if let Some(l) = &o.license {
            if l.url.trim().is_empty() || !l.url.starts_with("https://") {
                bad.push("its license has no https \"url\" for the player to read it at".into());
            }
            if l.name.trim().is_empty() {
                bad.push("its license has no \"name\"".into());
            }
        }
        if bad.is_empty() {
            let when = [(!o.os.is_empty()).then(|| o.os.join(", ")), (!o.gpu.is_empty()).then(|| format!("{} cards", o.gpu))].into_iter().flatten().collect::<Vec<_>>().join(", ");
            let lic = if o.license.is_some() { ", starts off: the player accepts its license" } else if o.start_on == Some(false) { ", starts off" } else { ", starts on" };
            let req = if o.required { ", required: setup waits until it's ticked" } else { "" };
            items.push(ok(format!("Setup option: {name}{}{lic}{req}", if when.is_empty() { String::new() } else { format!(" (only on {when})") })));
        } else {
            items.push(err(format!("Setup option \"{name}\": {}", bad.join("; ")), "See prepare.options in the developer guide."));
        }
    }
    items
}

/// Write a starter recomplauncher.json into a build's folder (only when it has none).
#[tauri::command(async)]
pub fn dev_starter(st: State<'_, App>, id: String) -> Res<String> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't in your Library.".into()))?;
    let file = g.path.join(FILE);
    if file.exists() || profile::release_profile(&g.path).map(|p| p.embedded).unwrap_or(false) {
        return Err(Error::Msg("It already has a recomplauncher.json.".into()));
    }
    let text = serde_json::to_string_pretty(&starter(&g))? + "\n";
    std::fs::write(&file, text)?;
    Ok(file.display().to_string())
}

/// The starter file for a build, in today's format: `converted` has nothing left to change in it, so
/// the check never warns about a file the launcher wrote itself.
fn starter(g: &Installed) -> Value {
    let exe = g.exe.as_ref().map(|e| e.to_string_lossy().replace('\\', "/")).unwrap_or_else(|| "game.exe".into());
    serde_json::json!({
        "$schema": "https://recomplauncher.com/schema/recomplauncher.json",
        "format": 1,
        "name": g.name,
        "repo": if g.repo.is_empty() { "you/your-recomp".to_string() } else { g.repo.clone() },
        "inputs": [{
            "id": "game",
            "label": "Your disc image (.iso) of the game.",
            "formats": [{ "type": "file" }],
            "check": { "file": "default.xex" }
        }],
        "start": { "program": [exe], "args": [] }
    })
}

/// Whether a game is a local build (never updated, moved or deleted by the launcher).
pub fn is_local(st: &App, id: &str) -> bool {
    st.lib.lock().unwrap().installed.get(id).map(|g| g.local).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::{add_folder, Installed, SetupMode};
    use crate::library::Library;
    use std::path::PathBuf;

    /// A game folder added as `tag`, with these settings of the window's.
    fn added(name: &str, tag: &str, ui: serde_json::Value) -> Installed {
        let d = std::env::temp_dir().join(format!("rl-devtools-mode-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Hopper")).unwrap();
        let mut lib = Library::default();
        lib.settings.ui = ui;
        let st = crate::tests::app_in(&d, lib);
        add_folder(&st, d.join("Hopper").to_string_lossy().to_string(), None, tag).unwrap()
    }

    /// Who sets up that game.
    fn added_mode(name: &str, tag: &str, ui: serde_json::Value) -> SetupMode {
        added(name, tag, ui).mode
    }

    #[test]
    fn a_shader_starts_at_half_for_a_game_the_player_added() {
        let g = added("look", "own", serde_json::json!({}));
        assert_eq!(g.look_amount.0, 50);
    }

    #[test]
    fn a_game_the_player_added_with_easy_setup_off_is_theirs_to_set_up() {
        let ui = serde_json::json!({ "easy_skip_all": true });
        assert_eq!(added_mode("own-off", "own", ui), SetupMode::Own);
    }

    #[test]
    fn a_game_the_player_added_with_its_own_skip_tick_is_theirs_to_set_up() {
        let ui = serde_json::json!({ "easy_skip": ["own-hopper"] });
        assert_eq!(added_mode("own-tick", "own", ui), SetupMode::Own);
    }

    #[test]
    fn a_game_the_player_added_with_easy_setup_on_is_set_up_for_them() {
        let ui = serde_json::json!({ "easy_skip_all": false });
        assert_eq!(added_mode("own-on", "own", ui), SetupMode::Easy);
    }

    #[test]
    fn a_developers_build_keeps_easy_setup_to_try_it() {
        let ui = serde_json::json!({ "easy_skip_all": true });
        assert_eq!(added_mode("local", "local", ui), SetupMode::Easy);
    }

    /// A game folder that is an unpacked AppImage like mkw-recomp's: AppRun with the program beside it.
    fn unpacked(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-devtools-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("AppRun"), "#!/bin/sh\n").unwrap();
        std::fs::write(d.join("mkw"), "").unwrap();
        d
    }

    #[test]
    fn a_program_named_inside_an_unpacked_appimage_is_a_warning() {
        let d = unpacked("inside");
        let item = super::inside_appimage_item("start.program", &d.join("mkw"), &d).unwrap();
        assert_eq!(item.level, "warn");
        assert_eq!(item.text, "\"start.program\" starts mkw inside your AppImage, not its AppRun");
    }

    #[test]
    fn an_appimages_apprun_is_no_warning() {
        let d = unpacked("apprun");
        assert!(super::inside_appimage_item("start.program", &d.join("AppRun"), &d).is_none());
    }

    /// What the Developer tab says about a file with these inputs.
    fn said_with_inputs(inputs: Value) -> Vec<String> {
        let d = std::env::temp_dir().join(format!("rl-devtools-inputs-{}", std::process::id()));
        let p = super::read_profile(&serde_json::json!({ "format": 1, "inputs": inputs }), &d).unwrap();
        let mut items = vec![];
        super::check_profile(&p, &d, &crate::library::Installed { path: d.clone(), ..Default::default() }, &mut items);
        items.iter().map(|i| format!("{}: {}", i.level, i.text)).collect()
    }
    const FINDS_ITSELF: &str = "ok: No \"game\": your recomp finds the game itself";

    #[test]
    fn a_file_that_asks_for_the_game_as_an_input_isnt_said_to_find_it_itself() {
        let game = serde_json::json!({ "id": "game", "label": "Your disc", "formats": [{ "type": "file", "extensions": ["iso"] }] });
        let said = said_with_inputs(serde_json::json!([game]));
        assert!(said.contains(&"ok: Named inputs: game".to_string()), "{said:?}");
        assert!(!said.contains(&FINDS_ITSELF.to_string()), "{said:?}");
    }

    #[test]
    fn a_disc_asked_for_as_an_input_is_checked_like_the_older_game_block() {
        let disc = serde_json::json!({ "id": "disc1", "role": "disc", "label": "Disc 1", "formats": [{ "type": "file", "extensions": ["iso"] }] });
        let said = said_with_inputs(serde_json::json!([disc]));
        for want in ["ok: Asks for: Disc 1", "warn: No \"check\" of \"disc1\"", "warn: No copy set up yet for \"disc1\""] {
            assert!(said.contains(&want.to_string()), "{want}: {said:?}");
        }
    }

    #[test]
    fn a_dump_needs_no_size() {
        let dump = |crc: &str| serde_json::json!([{ "id": "game", "label": "Your disc", "formats": [{ "type": "file", "extensions": ["iso"] }], "dumps": [{ "name": "USA", "crc32": crc }] }]);
        assert!(!said_with_inputs(dump("1a2b3c4d")).iter().any(|s| s.contains("dump needs")));
        assert!(said_with_inputs(dump("")).iter().any(|s| s.contains("dump needs a \"crc32\"")));
    }

    #[test]
    fn a_windows_games_settings_file_is_checked_in_the_prefix() {
        let user = std::path::Path::new("/launcher/pfx/drive_c/users/steamuser");
        let d = std::env::temp_dir();
        let file = serde_json::json!({ "format": 1, "config": [{ "id": "main", "file": [{ "path": "{documents}/Hopper/hopper.ini" }], "format": "ini" }] });
        let p = super::read_profile(&file, &d).unwrap().kept_in(Some(user.to_path_buf()));
        let mut items = vec![];
        super::check_profile(&p, &d, &Installed { path: d.clone(), ..Default::default() }, &mut items);
        let shown = user.join("Documents/Hopper/hopper.ini").display().to_string();
        assert!(items.iter().any(|i| i.text.replace('\\', "/").contains(&shown.replace('\\', "/"))));
    }

    #[test]
    fn a_placeholder_in_the_program_is_not_filled_in_as_play_doesnt() {
        let d = std::env::temp_dir().join(format!("rl-devtools-placeholder-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("game"), b"\x7fELF").unwrap();
        let p = super::read_profile(&serde_json::json!({ "format": 1, "start": { "program": ["{install}/game"] } }), &d).unwrap();
        let mut items = vec![];
        super::check_profile(&p, &d, &crate::library::Installed { path: d.clone(), ..Default::default() }, &mut items);
        assert!(items.iter().any(|i| i.level == "err" && i.text.starts_with("None of \"start.program\"")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_choice_the_game_wrote_in_its_own_way_matches() {
        let d = std::env::temp_dir().join(format!("rl-devtools-choice-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("game.ini"), "scale=2.0\n").unwrap();
        let p = super::read_profile(&serde_json::json!({ "format": 1,
            "config": [{ "format": "ini", "file": [{ "path": "{install}/game.ini" }] }],
            "settings": [{ "id": "scale", "label": "Resolution", "choices": [{ "label": "1x", "set": { "scale": "1" } }, { "label": "2x", "set": { "scale": "2" } }] }] }), &d).unwrap();
        let mut items = vec![];
        super::check_profile(&p, &d, &crate::library::Installed { path: d.clone(), ..Default::default() }, &mut items);
        let said: Vec<String> = items.iter().map(|i| format!("{}: {}", i.level, i.text)).collect();
        assert!(said.contains(&"ok: Resolution: 2x".to_string()), "{said:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The Developer tab checks the file right after it made it.
    #[test]
    fn the_starter_file_isnt_said_to_find_the_game_itself() {
        let starter = super::starter(&crate::library::Installed::default());
        let said = said_with_inputs(starter["inputs"].clone());
        assert!(said.contains(&"ok: Named inputs: game".to_string()), "{said:?}");
        assert!(!said.contains(&FINDS_ITSELF.to_string()), "{said:?}");
    }

    #[test]
    fn a_file_that_asks_for_no_game_finds_it_itself() {
        assert!(said_with_inputs(serde_json::json!([])).contains(&FINDS_ITSELF.to_string()));
        let key = serde_json::json!({ "id": "wiiu", "label": "Wii U common key", "role": "key", "shared": "wiiu.common-key" });
        assert!(said_with_inputs(serde_json::json!([key])).contains(&FINDS_ITSELF.to_string()));
    }

    #[test]
    fn a_profile_naming_its_unpacked_appimage_is_checked_as_its_apprun() {
        let d = unpacked("named-appimage");
        let v = serde_json::json!({ "format": 1, "start": { "program": ["MyGame-x86_64.AppImage"] } });
        let p = super::read_profile(&v, &d).unwrap();
        let mut items = vec![];
        super::check_profile(&p, &d, &crate::library::Installed { path: d.clone(), ..Default::default() }, &mut items);
        let said: Vec<String> = items.iter().map(|i| format!("{}: {}", i.level, i.text)).collect();
        assert!(said.contains(&"ok: Play starts AppRun".to_string()), "{said:?}");
        assert!(!said.iter().any(|s| s.starts_with("err:") || s.contains("inside your AppImage")), "{said:?}");
    }

    #[test]
    fn a_program_in_a_plain_folder_is_no_warning() {
        let d = std::env::temp_dir().join(format!("rl-devtools-plain-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("game"), "").unwrap();
        assert!(super::inside_appimage_item("start.program", &d.join("game"), &d).is_none());
    }

    // Backups match a * in the last part only, so one earlier is an error, not "play once first".
    #[test]
    fn a_star_before_the_last_part_of_a_saves_path_is_an_error() {
        let d = std::env::temp_dir().join(format!("rl-devtools-star-{}", std::process::id()));
        let v = serde_json::json!({
            "format": 1,
            "saves": ["{documents}/afrorecomp/*/4E4D07D8", "{data}/saves/*.sav"],
            "folders": { "saves": [{ "path": "{data}/*/saves" }] }
        });
        let p = super::read_profile(&v, &d).unwrap();
        let mut items = vec![];
        super::check_profile(&p, &d, &crate::library::Installed { path: d.clone(), ..Default::default() }, &mut items);
        let said: Vec<String> = items.iter().map(|i| format!("{}: {}", i.level, i.text)).collect();
        assert!(said.contains(&"err: Saves: a * only works in the last part of the path ({documents}/afrorecomp/*/4E4D07D8)".to_string()), "{said:?}");
        assert!(said.contains(&"err: Saves: a * only works in the last part of the path ({data}/*/saves)".to_string()), "{said:?}");
        assert!(!said.iter().any(|s| s.contains("4E4D07D8") && s.contains("isn't there yet")), "{said:?}");
        // A * in the last part is fine: not there yet, as any other saves path.
        assert!(said.iter().any(|s| s.starts_with("warn: Saves: ") && s.contains("*.sav")), "{said:?}");
    }

    /// What the developer check warns about saves for a file with these, and whether its summary says
    /// where it saves.
    fn saves_said(saves: serde_json::Value, games: serde_json::Value) -> (Option<String>, bool) {
        let v = serde_json::json!({ "format": 1, "start": { "program": ["game"] }, "saves": saves, "games": games });
        let d = std::env::temp_dir().join("rl-devtools-saves");
        let p = super::read_profile(&v, &d).unwrap();
        let mut items = vec![];
        super::check_profile(&p, &d, &Installed { path: d.clone(), ..Default::default() }, &mut items);
        let warned = items.into_iter().map(|i| i.text).find(|t| t.starts_with("No \"saves\""));
        (warned, super::summary(&p).1.contains(&"saves"))
    }

    #[test]
    fn a_pack_whose_games_each_name_their_saves_is_no_warning() {
        let games = serde_json::json!([{ "id": "one", "name": "One", "saves": ["{data}/one"] }, { "id": "two", "name": "Two", "saves": ["{data}/two"] }]);
        assert_eq!(saves_said(serde_json::json!([]), games), (None, true));
    }

    #[test]
    fn a_packs_games_without_saves_are_named() {
        let games = serde_json::json!([{ "id": "one", "name": "One", "saves": ["{data}/one"] }, { "id": "two", "name": "Two" }]);
        assert_eq!(saves_said(serde_json::json!([]), games), (Some("No \"saves\" for Two".into()), false));
    }

    #[test]
    fn a_packs_release_wide_saves_are_no_warning() {
        let games = serde_json::json!([{ "id": "one", "name": "One" }, { "id": "two", "name": "Two" }]);
        assert_eq!(saves_said(serde_json::json!(["{data}/saves"]), games), (None, true));
    }

    #[test]
    fn a_single_game_without_saves_is_warned_about() {
        let none = serde_json::Value::Null;
        assert_eq!(saves_said(serde_json::json!([]), none.clone()), (Some("No \"saves\"".into()), false));
        assert_eq!(saves_said(serde_json::json!(["{data}/saves"]), none), (None, true));
    }

    #[test]
    fn only_a_star_before_the_last_part_counts() {
        assert!(super::star_before_last("{documents}/afrorecomp/*/4E4D07D8"));
        assert!(super::star_before_last("{local}\\Game\\*\\saves\\"));
        assert!(!super::star_before_last("{data}/saves/*.sav"));
        assert!(!super::star_before_last("{data}/saves"));
    }

    #[test]
    fn keeps_copy_says_what_would_stop_a_build_without_the_copy() {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "prepare": { "program": ["Builder.exe"], "args": ["--game", "{game}"], "keeps_copy": true },
            "start": { "program": ["Builder.exe"] }
        })).unwrap();
        let items = super::keeps_copy_items(&p, &std::env::temp_dir().join("x"));
        let said: Vec<&str> = items.iter().map(|i| i.text.as_str()).collect();
        assert_eq!(items.len(), 3, "{said:?}");
        assert!(items.iter().all(|i| i.level == "warn"));
        let fine: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "prepare": { "program": ["Builder.exe"], "args": ["--game={game}"], "done": ["{install}/Game/game"], "keeps_copy": true },
            "start": { "program": ["Builder.exe"] },
            "folders": { "game": [{ "path": "{install}/Game" }] }
        })).unwrap();
        assert!(super::keeps_copy_items(&fine, &std::env::temp_dir().join("x")).is_empty());
    }

    fn keeps_copy_said(folders: serde_json::Value) -> Vec<String> {
        let p: crate::profile::Profile = serde_json::from_value(serde_json::json!({
            "prepare": { "program": ["Builder.exe"], "args": ["--game={input:game}"], "done": ["{install}/Game/game"], "keeps_copy": true },
            "start": { "program": ["Builder.exe"] },
            "folders": folders
        })).unwrap();
        super::keeps_copy_items(&p, &std::env::temp_dir().join("rl-never-made")).into_iter().map(|i| i.text).collect()
    }

    /// The folder counts only once the step has unpacked a copy there: not a mistake.
    #[test]
    fn keeps_copy_takes_a_build_folder_whose_if_is_not_there_yet() {
        let said = keeps_copy_said(serde_json::json!({ "game": [{ "path": "{install}/Unpacked", "if": "{install}/Unpacked/disc1" }] }));
        assert!(said.is_empty(), "{said:?}");
    }

    #[test]
    fn keeps_copy_warns_when_no_build_folder_can_ever_count() {
        let own = serde_json::json!({ "path": "{install}" });
        let after = serde_json::json!({ "path": "{install}/Unpacked", "if": "{install}/Unpacked/disc1" });
        for folders in [serde_json::json!({}), serde_json::json!({ "game": [own.clone()] }), serde_json::json!({ "game": [own, after] })] {
            let said = keeps_copy_said(folders);
            assert_eq!(said.len(), 1, "{said:?}");
            assert!(said[0].contains("no build folder"), "{said:?}");
        }
    }

    #[test]
    fn keeps_copy_warns_when_input_game_is_an_argument_of_its_own() {
        let with_args = |args: serde_json::Value| -> crate::profile::Profile {
            serde_json::from_value(serde_json::json!({
                "prepare": { "program": ["Builder.exe"], "args": args, "done": ["{install}/Game/game"], "keeps_copy": true },
                "start": { "program": ["Builder.exe"] },
                "folders": { "game": [{ "path": "{install}/Game" }] }
            })).unwrap()
        };
        let dir = std::env::temp_dir().join("x");
        let split = super::keeps_copy_items(&with_args(serde_json::json!(["--game", "{input:game}"])), &dir);
        assert_eq!(split.len(), 1);
        assert!(split[0].text.contains("argument of its own"), "{}", split[0].text);
        let joined = super::keeps_copy_items(&with_args(serde_json::json!(["--game={input:game}"])), &dir);
        assert!(joined.is_empty());
    }

    #[test]
    fn setup_options_are_checked_in_plain_words() {
        let p: crate::profile::Prepare = serde_json::from_str(r#"{"program":["Builder.exe"],"options":[
            {"id":"dlss","label":"Upscaler A","args":["--a"],"gpu":"nvidia","license":{"name":"A license","url":"https://example.com/a"}},
            {"id":"Bad Id","label":"","args":[],"os":["dos"],"gpu":"intel","license":{"name":"","url":"ftp://x"}},
            {"id":"dlss","label":"Twice","args":["--b"],"extra":"ignored"}]}"#).unwrap();
        let items = super::option_items(&p.options);
        assert_eq!(items.len(), 3);
        assert!(items[0].text.contains("Upscaler A") && items[0].text.contains("starts off"), "{}", items[0].text);
        let bad = &items[1].text;
        for w in ["a-z, 0-9", "no \"label\"", "no \"args\"", "\"dos\"", "\"intel\"", "https \"url\"", "no \"name\""] {
            assert!(bad.contains(w), "{w}: {bad}");
        }
        assert!(items[2].text.contains("already has the id"));
    }

    #[test]
    fn a_required_setup_option_is_named_as_required() {
        let p: crate::profile::Prepare = serde_json::from_str(r#"{"program":["Builder.exe"],"options":[
            {"id":"vs","label":"Build tools","args":["--vs"],"required":true,"license":{"name":"VS","url":"https://example.com/vs"}}]}"#).unwrap();
        let items = super::option_items(&p.options);
        assert!(items[0].text.contains("starts off") && items[0].text.contains("required"), "{}", items[0].text);
    }

    fn profile(json: &str) -> crate::profile::Profile {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn a_step_building_from_the_copy_without_done_is_warned() {
        let p = profile(r#"{"format":1,"game":{"kind":"iso"},"prepare":{"program":["Builder.exe"],"args":["{game}"]}}"#);
        let item = super::done_item(&p).unwrap();
        assert_eq!(item.level, "warn");
        assert!(item.text.contains("prepare.done"), "{}", item.text);
    }

    #[test]
    fn a_step_with_done_or_without_a_copy_is_left_alone() {
        let with_done = profile(r#"{"format":1,"game":{"kind":"iso"},"prepare":{"program":["Builder.exe"],"done":["{data}/build/game.pak"]}}"#);
        assert!(super::done_item(&with_done).is_none());
        let extras_only = profile(r#"{"format":1,"prepare":{"program":["Fetcher.exe"]}}"#);
        assert!(super::done_item(&extras_only).is_none());
        let no_step = profile(r#"{"format":1,"game":{"kind":"iso"}}"#);
        assert!(super::done_item(&no_step).is_none());
    }

    #[test]
    fn writing_outside_the_game_folder_is_an_error() {
        let p = profile(r#"{"format":1,"saves":["{local}/Game/saves","{data}/saves"],
            "prepare":{"program":["Builder.exe"],"args":["--out","{home}/Games/Game"],"env":{"CACHE":"{data}/cache"}}}"#);
        let item = super::outside_item(&p).unwrap();
        assert_eq!(item.level, "err");
        assert!(item.text.contains("{local}/Game/saves") && item.text.contains("{home}/Games/Game"), "{}", item.text);
        assert!(!item.text.contains("{data}/"), "{}", item.text);
    }

    #[test]
    fn a_path_that_climbs_out_with_dot_dot_is_outside() {
        let p = profile(r#"{"format":1,"saves":["{data}/../logs","{data}/saves"],"start":{"program":["g.exe"],"args":["--root","{install}/.."]}}"#);
        let item = super::outside_item(&p).unwrap();
        assert_eq!(item.level, "err");
        assert!(item.text.contains("{data}/../logs") && item.text.contains("{install}/.."), "{}", item.text);
        assert!(!item.text.contains("{data}/saves"), "{}", item.text);
    }

    #[test]
    fn a_games_own_saves_outside_the_game_folder_are_an_error() {
        let p = profile(r#"{"format":1,"games":[{"id":"one","name":"One","saves":["{documents}/One"]},{"id":"two","name":"Two","saves":["{data}/two"]}]}"#);
        let item = super::outside_item(&p).unwrap();
        assert!(item.text.contains("{documents}/One") && !item.text.contains("{data}/two"), "{}", item.text);
    }

    /// What the developer check says of each save path of a pack whose first game saves in `one`.
    fn path_lines(one: &str) -> Vec<(&'static str, String)> {
        let d = std::env::temp_dir().join(format!("rl-devtools-paths-{}", std::process::id()));
        std::fs::create_dir_all(d.join("there")).unwrap();
        let games = serde_json::json!([{ "id": "one", "name": "One", "saves": [one] }, { "id": "two", "name": "Two", "saves": ["{install}/there"] }]);
        let v = serde_json::json!({ "format": 1, "start": { "program": ["game"] }, "saves": ["{install}/there"], "games": games });
        let p = super::read_profile(&v, &d).unwrap();
        let mut items = vec![];
        super::check_profile(&p, &d, &Installed { path: d.clone(), ..Default::default() }, &mut items);
        items.into_iter().filter(|i| i.text.starts_with("Saves: ")).map(|i| (i.level, i.text)).collect()
    }

    #[test]
    fn a_games_save_folder_that_isnt_there_yet_is_said() {
        let said = path_lines("{install}/not-there");
        assert!(said.iter().any(|(level, text)| *level == "warn" && text.contains("not-there")), "{said:?}");
    }

    #[test]
    fn a_games_save_path_with_an_early_star_is_an_error() {
        let said = path_lines("{install}/*/save");
        assert!(said.iter().any(|(level, text)| *level == "err" && text.contains("{install}/*/save")), "{said:?}");
    }

    #[test]
    fn a_save_path_the_release_and_a_game_both_name_is_checked_once() {
        let said = path_lines("{install}/there");
        assert_eq!(said.iter().filter(|(_, text)| text.contains("there")).count(), 1, "{said:?}");
    }

    #[test]
    fn writing_only_in_install_and_data_is_fine() {
        let p = profile(r#"{"format":1,"saves":["{data}/saves","{install}/settings.toml"],"start":{"program":["g.exe"],"args":["--data","{data}"]}}"#);
        assert!(super::outside_item(&p).is_none());
    }

    #[test]
    fn a_system_value_the_launcher_cant_read_is_named() {
        let p: crate::profile::Profile = serde_json::from_str(r#"{"format":1,"system":{"linux":{"glibc":"latest","graphics":{"vulkan":"1.3"}}}}"#).unwrap();
        let item = super::system_item(&p).unwrap();
        assert_eq!(item.level, "warn");
        assert!(item.text.contains("system.linux.glibc"), "{}", item.text);
    }

    fn with_mods(mods: Value) -> profile::Profile {
        serde_json::from_value(serde_json::json!({ "format": 1, "mods": mods })).unwrap()
    }

    #[test]
    fn a_starts_with_that_cant_be_read_is_named() {
        let p = with_mods(serde_json::json!({ "loader": "folder", "starts_with": ["../cars"] }));
        let item = super::starts_with_item(&p).unwrap();
        assert_eq!(item.text, "\"mods.starts_with\" isn't read");
        assert_eq!(item.detail, "Not plain file or folder names: \"../cars\"");
    }

    #[test]
    fn a_starts_with_for_another_loader_is_named() {
        let p = with_mods(serde_json::json!({ "loader": "otr", "starts_with": ["cars"] }));
        assert_eq!(super::starts_with_item(&p).unwrap().detail, "It's only for \"loader\": \"folder\".");
    }

    #[test]
    fn a_starts_with_that_reads_well_is_left_alone() {
        let p = with_mods(serde_json::json!({ "loader": "folder", "starts_with": ["romfs", "exefs"] }));
        assert!(super::starts_with_item(&p).is_none());
    }

    #[test]
    fn a_system_part_that_reads_well_is_left_alone() {
        let p: crate::profile::Profile = serde_json::from_str(r#"{"format":1,"system":{"windows":{"version":"10","graphics":{"d3d12":"12_0"}},"linux":{"glibc":"2.35"}}}"#).unwrap();
        assert!(super::system_item(&p).is_none());
        let none: crate::profile::Profile = serde_json::from_str(r#"{"format":1}"#).unwrap();
        assert!(super::system_item(&none).is_none());
    }

    fn check_of(c: &crate::profile::Check) -> super::Item {
        super::check_item("\"game.check\"", &crate::profile::GameCopy { check: c.clone(), ..Default::default() })
    }

    #[test]
    fn a_check_by_ids_alone_is_a_check() {
        let c = crate::profile::Check { ids: vec!["GZ2E01".into()], ..Default::default() };
        assert_eq!(check_of(&c).text, "Checks the player's copy and finds it in their folders");
    }

    #[test]
    fn a_check_every_game_of_its_console_passes_finds_the_copy_by_its_name() {
        let c = crate::profile::Check { file: "default.xex".into(), ..Default::default() };
        assert_eq!(check_of(&c).text, "Checks the player's copy, and finds it in their folders by its name");
    }

    #[test]
    fn a_playstation_check_without_title_ids_is_warned() {
        let c = crate::profile::Check { file: "eboot.bin".into(), ..Default::default() };
        let item = check_of(&c);
        assert_eq!(item.level, "warn");
        assert!(item.text.contains("no title IDs"), "{}", item.text);
    }

    #[test]
    fn a_ps3_check_by_its_usrdir_eboot_without_title_ids_is_warned() {
        let c = crate::profile::Check { file: "USRDIR/EBOOT.BIN".into(), ..Default::default() };
        assert!(check_of(&c).detail.contains("EBOOT.BIN"));
    }

    #[test]
    fn a_playstation_check_with_title_ids_is_fine() {
        let c = crate::profile::Check { file: "eboot.bin".into(), ids: vec!["CUSA00242".into()], ..Default::default() };
        assert_eq!(check_of(&c).level, "ok");
    }

    #[test]
    fn a_bundle_id_check_doesnt_say_it_finds_the_copy() {
        let c = crate::profile::Check { mac_bundle_ids: vec!["com.example.macgame".into()], ..Default::default() };
        let item = check_of(&c);
        assert_eq!(item.level, "ok");
        assert!(!item.text.contains("finds it"), "{}", item.text);
    }

    #[test]
    fn a_check_by_a_games_own_file_needs_no_ids() {
        let c = crate::profile::Check { file: "data/sanctuary.pak".into(), ..Default::default() };
        assert_eq!(check_of(&c).level, "ok");
    }

    fn unread_sha256_of(manifest: serde_json::Value) -> Option<super::Item> {
        super::unread_sha256(&serde_json::from_value(manifest).unwrap())
    }

    #[test]
    fn a_sha256_nothing_reads_is_said() {
        let sha = "a".repeat(64);
        let input = |role: &str, sha: &str| serde_json::json!({ "id": role, "label": role, "role": role, "sha256": sha });
        let item = unread_sha256_of(serde_json::json!({ "inputs": [input("update", &sha), input("dlc", &sha), input("game", "")] })).unwrap();
        assert_eq!(item.level, "warn");
        assert!(item.text.contains("\"dlc\"") && !item.text.contains("\"update\""), "{}", item.text);
        assert!(unread_sha256_of(serde_json::json!({ "inputs": [input("update", &sha), input("dlc", "")] })).is_none());
    }

    #[test]
    fn a_sha256_on_an_update_that_only_takes_a_folder_is_said() {
        let update = |formats: serde_json::Value| serde_json::json!({ "inputs": [{ "id": "update", "label": "Update", "role": "update", "sha256": "a".repeat(64), "formats": formats }] });
        assert!(unread_sha256_of(update(serde_json::json!([{ "type": "folder" }]))).is_some());
        assert!(unread_sha256_of(update(serde_json::json!([{ "type": "file" }, { "type": "folder" }]))).is_none());
    }

    #[test]
    fn a_sha256_on_the_older_game_blocks_folder_update_is_said() {
        let update = |accepts: &str| serde_json::json!({ "game": { "kind": "iso", "update": { "label": "Update", "accepts": accepts, "sha256": "a".repeat(64) } } });
        assert!(unread_sha256_of(update("folder")).is_some());
        assert!(unread_sha256_of(update("file")).is_none());
    }

    #[test]
    fn the_setup_steps_version_is_said_to_be_ignored() {
        assert!(super::version_item("").is_none());
        let item = super::version_item("2").unwrap();
        assert_eq!(item.level, "warn");
        assert!(item.text.contains("Ignored"));
    }

    /// Every developer manifest (`RL_CORPUS`, kept out of the repository), converted, reads as the
    /// same profile: the same inputs with the same rules, and the same start and setup step.
    #[test]
    fn the_corpus_converts_to_the_same_profile() {
        let Some(root) = std::env::var_os("RL_CORPUS").map(PathBuf::from) else { return };
        let mut n = 0;
        for e in std::fs::read_dir(root.join("manifests")).unwrap().flatten() {
            let what = e.file_name().to_string_lossy().to_string();
            let Ok(raw) = serde_json::from_slice::<Value>(&std::fs::read(e.path()).unwrap()) else { continue };
            let Ok(mut before) = serde_json::from_value::<profile::Profile>(raw.clone()) else { continue };
            let Some(v) = super::converted(&raw) else { continue };
            let after: profile::Profile = serde_json::from_value(v).unwrap_or_else(|e| panic!("{what}: {e}"));
            before.lift_game();
            assert!(after.game.is_none(), "{what}");
            let rules = |p: &profile::Profile| p.inputs.iter().map(|i| serde_json::json!([i.id, serde_json::to_value(i.as_copy()).unwrap(), serde_json::to_value(i.as_extra()).unwrap()])).collect::<Vec<_>>();
            assert_eq!(rules(&after), rules(&before), "{what}: the inputs changed");
            let start = |p: &profile::Profile| serde_json::to_string(&p.start).unwrap().replace("{game}", "{input:game}");
            assert_eq!(start(&after), start(&before), "{what}: start changed");
            let args = |p: &profile::Profile| p.prepare.as_ref().map(|x| x.args.join(" ").replace("{game}", "{input:game}"));
            assert_eq!(args(&after), args(&before), "{what}: the setup step changed");
            assert_eq!(crate::inputs::validate(&after).is_ok(), crate::inputs::validate(&before).is_ok(), "{what}");
            n += 1;
        }
        assert!(n >= 170, "only {n} converted");
    }

    #[test]
    fn game_is_converted_to_inputs_for_the_developer() {
        let raw = serde_json::json!({
            "format": 1, "requires": ["start"], "min": "0.90.0-beta.27",
            "game": { "kind": "iso_or_folder", "label": "Your disc", "check": { "iso9660": "SLUS_206.51" }, "update": { "into": "update", "label": "The update", "optional": true } },
            "inputs": [{ "id": "dlc", "label": "DLC", "role": "dlc", "optional": true, "formats": [{ "type": "file" }] }],
            "prepare": { "program": ["b.exe"], "args": ["--game={game}"], "version": "3", "timeout": 600 },
            "start": { "program": ["g.exe"], "args": ["--rom", "{game}"] }
        });
        let v = super::converted(&raw).unwrap();
        for gone in ["game", "requires", "min"] {
            assert!(v.get(gone).is_none(), "{gone}");
        }
        assert!(v["prepare"].get("version").is_none() && v["prepare"].get("timeout").is_none());
        assert_eq!(v["prepare"]["args"], serde_json::json!(["--game={input:game}"]));
        assert_eq!(v["start"]["args"], serde_json::json!(["--rom", "{input:game}"]));
        let ids: Vec<&str> = v["inputs"].as_array().unwrap().iter().filter_map(|i| i["id"].as_str()).collect();
        assert_eq!(ids, ["game", "update", "dlc"]);
        assert_eq!(v["inputs"][0], serde_json::json!({ "id": "game", "label": "Your disc", "formats": [{ "type": "file" }, { "type": "folder" }], "check": { "iso9660": "SLUS_206.51" } }));
        assert_eq!(v["inputs"][1], serde_json::json!({ "id": "update", "label": "The update", "role": "update", "optional": true, "formats": [{ "type": "file" }], "into": "update" }));
        // It reads as a profile that checks out.
        let p: profile::Profile = serde_json::from_value(v).unwrap();
        assert!(crate::inputs::validate(&p).is_ok());
        // Already in today's SDK: nothing to suggest.
        assert!(super::converted(&serde_json::json!({ "format": 1, "start": { "program": ["g"] } })).is_none());
    }

    use super::*;

    fn starter_of_a_new_build() -> Value {
        starter(&Installed { name: "Hopper".into(), exe: Some("bin/hopper.exe".into()), ..Default::default() })
    }

    #[test]
    fn the_starter_file_is_in_todays_format() {
        let v = starter_of_a_new_build();
        assert_eq!(converted(&v), None, "the launcher's own check asks to change it");
    }

    #[test]
    fn the_starter_file_asks_for_a_disc_image_with_a_file_in_it() {
        let p = read_profile(&starter_of_a_new_build(), Path::new("")).unwrap();
        assert_eq!(crate::inputs::validate(&p), Ok(()));
        let copy = p.main_copy().unwrap();
        assert_eq!(copy.kind, "iso");
        assert_eq!(copy.label, "Your disc image (.iso) of the game.");
        assert_eq!(copy.check.file, "default.xex");
    }

    /// What the check says about the values of the first settings file.
    fn said_of_values(json: Value) -> Vec<String> {
        let p: profile::Profile = serde_json::from_value(json).unwrap();
        super::bad_values(&p, &p.config[0]).into_iter().map(|i| i.text).collect()
    }

    #[test]
    fn a_line_break_in_an_ini_value_is_an_error() {
        let said = said_of_values(serde_json::json!({ "format": 1, "config": [{ "format": "ini", "file": [], "always": { "a": "1\nb=2" }, "new": { "c": "4\nd=5" } }] }));
        assert_eq!(said, ["Settings file \"main\": \"a\" has a line break", "Settings file \"main\": \"c\" has a line break"]);
    }

    #[test]
    fn a_line_break_in_a_choice_for_an_ini_file_is_an_error() {
        let choice = serde_json::json!({ "label": "On", "set": { "a": "1\nb=2" } });
        let said = said_of_values(serde_json::json!({ "format": 1, "config": [{ "format": "ini", "file": [] }], "settings": [{ "id": "x", "label": "X", "choices": [choice] }] }));
        assert_eq!(said, ["Settings file \"main\": \"a\" has a line break"]);
    }

    fn schema() -> Value {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs");
        serde_json::from_str(&std::fs::read_to_string(root.join("recomplauncher.schema.json")).unwrap()).unwrap()
    }

    // The docs and the schema stay in step with the launcher (AGENTS.md): recomplauncher.com copies
    // docs/recomplauncher.schema.json from main, so a feature that isn't in it doesn't exist there.

    #[test]
    fn the_schema_is_the_one_the_website_copies() {
        let s = schema();
        assert_eq!(s["$id"], "https://recomplauncher.com/schema/recomplauncher.json");
        assert!(s["properties"].get("format").is_some());
        assert!(s["properties"].get("start").is_some());
    }

    #[test]
    fn the_schema_the_guide_and_the_checker_list_the_same_keys() {
        // Every top-level key the schema allows is known to the checker and described in the guide.
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs");
        let s = schema();
        let guide = std::fs::read_to_string(root.join("DEVELOPERS.md")).unwrap();
        let props = s["properties"].as_object().unwrap();
        for k in props.keys() {
            assert!(TOP_KEYS.contains(&k.as_str()), "{k} is in the schema but not the checker");
            assert!(guide.contains(&format!("`{k}`")) || guide.contains(&format!("\"{k}\"")), "{k} is in the schema but not the guide");
        }
        for k in TOP_KEYS {
            assert!(props.contains_key(*k), "{k} is in the checker but not the schema");
        }
        let games = &props["games"]["items"];
        assert_eq!(games["required"], serde_json::json!(["id", "name"]));
        for f in ["id", "name", "args", "title_id", "inputs", "saves", "console", "edition_of", "opens", "achievements", "leaderboards", "achievements_of"] {
            assert!(games["properties"].get(f).is_some(), "games[].{f}");
        }
        // Text, not a closed list: a word added later must not make a file invalid on the website.
        for opens in [&props["start"]["properties"]["opens"], &games["properties"]["opens"]] {
            assert_eq!(opens["type"], "string");
            assert!(opens.get("enum").is_none());
        }
    }

    fn one_achievement(id: u64) -> Value {
        serde_json::json!([{ "id": id, "title": "Credits Roll", "description": "Beat the game", "event": "beat_final_boss" }])
    }

    fn said(items: &[Item]) -> Vec<String> {
        items.iter().map(|i| format!("{}: {}", i.level, i.text)).collect()
    }

    #[test]
    fn a_good_achievement_list_is_counted() {
        let file = serde_json::json!({ "achievements": one_achievement(1) });
        assert_eq!(said(&achievement_items(&file, &Value::Null)), ["ok: Achievements: 1"]);
    }

    fn one_leaderboard() -> Value {
        serde_json::json!([{ "id": 1, "title": "Fastest Run", "format": "millisecs" }])
    }

    #[test]
    fn leaderboards_are_counted_beside_the_achievements() {
        let file = serde_json::json!({ "achievements": one_achievement(1), "leaderboards": one_leaderboard() });
        assert_eq!(said(&achievement_items(&file, &Value::Null)), ["ok: Achievements: 1, leaderboards: 1"]);
    }

    #[test]
    fn leaderboards_without_achievements_are_said_to_be_unusable() {
        let items = achievement_items(&serde_json::json!({ "leaderboards": one_leaderboard() }), &Value::Null);
        assert_eq!(said(&items), ["err: \"achievements\" can't be used as it is"]);
        assert!(items[0].detail.contains("needs \"achievements\" beside it"));
    }

    #[test]
    fn each_game_of_a_pack_has_its_own_leaderboards() {
        let file = serde_json::json!({ "leaderboards": one_leaderboard(), "games": [
            { "id": "one", "name": "Hopper", "args": ["--one"], "achievements": one_achievement(1), "leaderboards": one_leaderboard() },
            { "id": "two", "name": "Hopper 2", "args": ["--two"], "achievements": one_achievement(1), "leaderboards": "oops" },
        ] });
        assert_eq!(said(&achievement_items(&file, &Value::Null)), [
            "warn: The \"leaderboards\" at the top of the file count for nothing",
            "ok: Achievements for Hopper: 1, leaderboards: 1",
            "err: \"achievements\" for Hopper 2 can't be used as it is",
        ]);
    }

    #[test]
    fn a_game_cant_share_its_own_achievements() {
        let file = serde_json::json!({ "achievements_of": "hopper-pc" });
        let listing = serde_json::json!({ "id": "hopper-pc" });
        assert_eq!(said(&achievement_items(&file, &listing)), ["err: \"achievements_of\" doesn't name another game"]);
    }

    fn hopper_lists() -> Value {
        serde_json::json!([{ "id": "hopper-recomp", "name": "Hopper Recomp", "game": "Hopper", "source": "events", "achievements": 12 }])
    }

    #[test]
    fn a_file_without_achievements_hears_of_the_same_games_list() {
        let item = list_to_share(&serde_json::json!({ "game": "Hopper" }), &Value::Null, "", &hopper_lists()).unwrap();
        assert_eq!(item.text, "Hopper Recomp has achievements for this game already: 12");
        assert!(item.detail.contains("\"achievements_of\": \"hopper-recomp\""));
    }

    #[test]
    fn a_file_with_achievements_isnt_told_of_others() {
        let own = serde_json::json!({ "game": "Hopper", "achievements": one_achievement(1) });
        let shared = serde_json::json!({ "game": "Hopper", "achievements_of": "hopper-recomp" });
        assert!(list_to_share(&own, &Value::Null, "", &hopper_lists()).is_none());
        assert!(list_to_share(&shared, &Value::Null, "", &hopper_lists()).is_none());
    }

    #[test]
    fn a_game_with_a_list_on_the_website_isnt_told_of_others() {
        let mut games = hopper_lists();
        games.as_array_mut().unwrap().push(serde_json::json!({ "id": "hopper-pc", "game": "Hopper", "source": "events" }));
        assert!(list_to_share(&serde_json::json!({}), &serde_json::json!({ "id": "hopper-pc", "game": "Hopper" }), "", &games).is_none());
    }

    #[test]
    fn shared_achievements_name_their_game() {
        let file = serde_json::json!({ "achievements_of": "hopper-recomp" });
        assert_eq!(said(&achievement_items(&file, &Value::Null)), ["ok: Achievements: shared with hopper-recomp"]);
    }

    #[test]
    fn shared_achievements_need_a_games_id() {
        let file = serde_json::json!({ "achievements_of": "https://recomplauncher.com/game/hopper" });
        assert_eq!(said(&achievement_items(&file, &Value::Null)), ["err: \"achievements_of\" doesn't name another game"]);
    }

    #[test]
    fn shared_achievements_and_a_list_dont_go_together() {
        let file = serde_json::json!({ "achievements_of": "hopper-recomp", "achievements": one_achievement(1) });
        assert_eq!(said(&achievement_items(&file, &Value::Null)), ["err: \"achievements_of\" is beside lists of its own"]);
    }

    #[test]
    fn a_game_of_a_pack_can_share_achievements() {
        let file = serde_json::json!({ "games": [
            { "id": "one", "name": "Hopper", "args": ["--one"], "achievements_of": "hopper-recomp" },
            { "id": "two", "name": "Hopper 2", "args": ["--two"] },
        ] });
        assert_eq!(said(&achievement_items(&file, &Value::Null)), ["ok: Achievements for Hopper: shared with hopper-recomp"]);
    }

    #[test]
    fn a_wrong_achievement_list_says_what_and_that_the_rest_works() {
        let items = achievement_items(&serde_json::json!({ "achievements": "oops" }), &Value::Null);
        assert_eq!(said(&items), ["err: \"achievements\" can't be used as it is"]);
        assert!(items[0].detail.ends_with("The rest of the file works."));
    }

    #[test]
    fn a_listings_console_decides_which_numbers_a_list_can_use() {
        let file = serde_json::json!({ "achievements": one_achievement(3) });
        let items = achievement_items(&file, &serde_json::json!({ "origin": "x360" }));
        assert!(items[0].detail.contains("use 100003 instead"), "{}", items[0].detail);
    }

    #[test]
    fn a_build_from_a_folder_finds_its_listing_by_its_repo() {
        let cat = serde_json::json!({ "apps": [{ "id": "hopper", "repo": "example/hopper", "origin": "x360" }] });
        let build = Installed { id: "local-hopper".into(), repo: "example/hopper".into(), ..Default::default() };
        assert_eq!(listing_of(&cat, &build, &serde_json::json!({}))["id"], "hopper");
    }

    #[test]
    fn a_repo_written_in_the_file_later_finds_the_listing() {
        let cat = serde_json::json!({ "apps": [{ "id": "hopper", "repo": "example/hopper", "origin": "x360" }] });
        let build = Installed { id: "local-hopper".into(), ..Default::default() };
        let file = serde_json::json!({ "repo": "example/hopper" });
        assert_eq!(listing_of(&cat, &build, &file)["id"], "hopper");
    }

    #[test]
    fn each_game_of_a_pack_has_its_own_achievement_list() {
        let file = serde_json::json!({ "achievements": one_achievement(1), "games": [
            { "id": "one", "name": "Hopper", "console": "n64", "args": ["--game=one"], "achievements": one_achievement(1) },
            { "id": "two", "name": "Hopper 2", "title_id": "4D53082D", "args": ["--game=two"], "achievements": one_achievement(1) },
            { "id": "three", "name": "Hopper 3", "achievements": one_achievement(1) },
        ] });
        assert_eq!(said(&achievement_items(&file, &Value::Null)), [
            "warn: The \"achievements\" at the top of the file count for nothing",
            "ok: Achievements for Hopper: 1",
            "err: \"achievements\" for Hopper 2 can't be used as it is",
            "ok: Achievements for Hopper 3: 1",
            "warn: Achievements for Hopper 3 can't unlock",
        ]);
    }

    #[test]
    fn a_wrong_achievement_list_doesnt_stop_the_game() {
        let d = unpacked("wrong-achievements");
        let file = serde_json::json!({ "format": 1, "start": { "program": ["mkw"] }, "achievements": "oops", "leaderboards": "oops", "games": [
            { "id": "one", "name": "Hopper", "args": ["--game=one"], "achievements": 7, "leaderboards": 7 },
            { "id": "two", "name": "Hopper 2", "args": ["--game=two"], "achievements": [{ "id": "x" }] },
        ] });
        std::fs::write(d.join(FILE), file.to_string()).unwrap();
        let g = Installed { path: d.clone(), ..Default::default() };
        let p = profile::find_for(&g, &Value::Null).unwrap();
        assert_eq!(program_in(&d, Some(&p), "Hopper"), Some(PathBuf::from("mkw")));
        assert_eq!(crate::games::of(file.get("games"), &Value::Null).len(), 2);
    }

    #[test]
    fn requires_and_min_are_the_stores_not_the_sdks() {
        // They were the store's old catalog profiles' (gone); a developer's manifest
        // ships in its own release, so it never says which launcher it needs.
        let s = schema();
        for k in IGNORED_KEYS {
            assert!(s["properties"].get(*k).is_none(), "{k} is still in the schema");
            assert!(!TOP_KEYS.contains(k));
        }
        assert!(s["definitions"].get("launcherFeature").is_none());
    }

    #[test]
    fn the_shared_types_and_roles_are_the_schemas() {
        let s = schema();
        let input = &s["properties"]["inputs"]["items"]["properties"];
        let list = |v: &Value| v["enum"].as_array().unwrap().iter().filter_map(Value::as_str).map(str::to_string).collect::<std::collections::BTreeSet<_>>();
        // Only the shared types this launcher keeps. It still reads the old Switch key names in files
        // that are out already, but no new file may write them.
        let shared: std::collections::BTreeSet<String> = ["wiiu.common-key"]
            .iter()
            .filter(|k| crate::inputs::key_name(k).is_some())
            .map(|k| k.to_string())
            .chain([crate::dlss::SHARED.to_string()])
            .collect();
        assert_eq!(list(&input["shared"]), shared);
        assert_eq!(list(&input["role"]), crate::inputs::roles().iter().map(|r| r.to_string()).collect());
    }

    #[test]
    fn every_field_a_developer_writes_is_in_the_schema() {
        // Read from profile.rs itself, so a new field can't be added without one or the other.
        const INTERNAL: [&str; 8] = ["input_paths", "input_written", "skipped_inputs", "windows_build", "prefix_user", "origin", "ours_parts", "slider_vals"];
        // A Windows checkout has CRLF line endings.
        let src = include_str!("profile.rs").replace("\r\n", "\n");
        let body = &src[src.find("pub struct Profile {").unwrap() + "pub struct Profile {".len()..];
        let body = &body[..body.find("\n}\n").unwrap()];
        let mut attrs = String::new();
        let props = schema()["properties"].as_object().unwrap().clone();
        for line in body.lines().map(str::trim) {
            if line.starts_with("#[") {
                attrs.push_str(line);
                continue;
            }
            let Some(rest) = line.strip_prefix("pub ") else { continue };
            let name = rest.split(':').next().unwrap().trim();
            let skipped = attrs.contains("serde(skip)");
            let shown = attrs.split("rename = \"").nth(1).and_then(|r| r.split('"').next()).unwrap_or(name).to_string();
            attrs.clear();
            if skipped {
                assert!(INTERNAL.contains(&name), "{name} is skipped by serde but not on the internal list");
                continue;
            }
            assert!(!INTERNAL.contains(&name), "{name} is on the internal list but a developer can write it");
            assert!(props.contains_key(&shown), "Profile.{name} isn't in docs/recomplauncher.schema.json");
        }
    }
}
