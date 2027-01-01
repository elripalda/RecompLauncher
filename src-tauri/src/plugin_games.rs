//! Games a plugin put in the Library: which plugin it was (its name and icon, kept with the game so
//! they're still there once the plugin is off or gone), and the folder the launcher made for one.
//! Only the launcher writes any of this: a plugin can't set it, change it or take it off.

use crate::library::{inside, same_path, shared_folder, Installed};
use crate::plugins::{plugin_file, Manifest};
use crate::{install, profile, setup_state, swap, App, Error, Res};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct AddedBy {
    /// The plugin's id.
    pub plugin: String,
    pub name: String,
    /// A copy of its icon, in the launcher's covers folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<PathBuf>,
    /// The folder the launcher made for this download: the one folder of a plugin's game that
    /// uninstalling may delete. Not there for a folder that was already on the PC.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<PathBuf>,
    /// It's the program the plugin brings (plugin_program.rs), and which kind: "emulator".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// The plugin's `no_reports` for its program, kept here so it holds with the plugin off or gone.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub no_reports: bool,
    /// The consoles its program plays, as the plugin says: Add Games lists the games for these. Empty:
    /// it doesn't say.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub consoles: Vec<String>,
    /// The game's number on IGDB, as the plugin gave it, until the website has been asked about it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub igdb: Option<u32>,
    /// What the website said about it (plugin_info.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub info: Option<crate::plugin_info::Info>,
}

/// Puts a folder in the Library for a plugin. `made`: the launcher made the folder just now, for
/// this. `igdb`: the game's number on IGDB, when the plugin gave it. A folder that's in the Library
/// already keeps the entry it has, name and all.
pub(crate) fn add(st: &App, m: &Manifest, folder: &Path, name: &str, made: bool, igdb: Option<u32>) -> Res<Installed> {
    add_with(st, m, folder, name, made, igdb, profile::read_standard, |_| {})
}

/// A program the launcher just downloaded and unpacked into `folder`, made for it. `files` and
/// `sha256` (the download's) stay with it, so an update knows which files are the old version's.
pub(crate) fn add_download(st: &App, m: &Manifest, folder: &Path, name: &str, igdb: Option<u32>, kind: Option<String>, files: Vec<PathBuf>, sha256: String) -> Res<Installed> {
    let read: profile::Reader = if kind.is_some() { crate::plugin_setup::read } else { profile::read_standard };
    add_with(st, m, folder, name, true, igdb, read, |g| {
        g.files = files.into_iter().filter(|f| !in_data(f)).collect();
        g.sha256 = sha256;
        // An emulator isn't based on a game, whatever its name or its README looked like.
        if kind.is_some() {
            g.game.clear();
        }
        if let Some(by) = g.added_by.as_mut() {
            by.kind = kind;
        }
        take_what_it_says(g, m);
    })
}

/// What the plugin says now about its program: its reports and its consoles. A version without a program
/// for this system says nothing, so the one in the Library keeps what it has.
fn take_what_it_says(g: &mut Installed, m: &Manifest) {
    let Some(program) = &m.program else { return };
    if let Some(by) = g.added_by.as_mut().filter(|by| by.kind.is_some()) {
        by.no_reports = program.no_reports;
        by.consoles = program.consoles.clone();
    }
}

/// A plugin was just installed or updated: its program in the Library follows it right away, also
/// when the program itself has no new version.
pub(crate) fn follow_plugin(st: &App, m: &Manifest) {
    let Some(before) = program_of(st, &m.id) else { return };
    let mut after = before.clone();
    take_what_it_says(&mut after, m);
    if after.added_by == before.added_by {
        return;
    }
    if let Some(g) = st.lib.lock().unwrap().installed.get_mut(&before.id) {
        take_what_it_says(g, m);
    }
    st.save();
}

/// The program this plugin brings, as it is in the Library.
pub(crate) fn program_of(st: &App, plugin: &str) -> Option<Installed> {
    let is_it = |g: &&Installed| g.added_by.as_ref().is_some_and(|by| by.plugin == plugin && by.kind.is_some());
    st.lib.lock().unwrap().installed.values().find(is_it).cloned()
}

#[allow(clippy::too_many_arguments)]
fn add_with(st: &App, m: &Manifest, folder: &Path, name: &str, made: bool, igdb: Option<u32>, read: profile::Reader, more: impl FnOnce(&mut Installed)) -> Res<Installed> {
    let by = AddedBy { plugin: m.id.clone(), name: m.name.clone(), icon: keep_icon(&st.dir, m), folder: made.then(|| folder.to_path_buf()), kind: None, no_reports: false, consoles: vec![], igdb: igdb.filter(|n| *n > 0), info: None };
    let name: String = name.trim().chars().take(80).collect();
    crate::devtools::add_folder_as(st, folder.to_string_lossy().to_string(), None, "own", read, |g| {
        g.added_by = Some(by);
        if !name.is_empty() {
            g.name = name;
        }
        more(g);
    })
}

/// Whether a file is in the program's {data} folder: the player's from the first start on, so no
/// version's files count there. Without case, as Windows and Mac find it.
fn in_data(file: &Path) -> bool {
    file.components().next().is_some_and(|c| c.as_os_str().eq_ignore_ascii_case(profile::DATA_DIR))
}

/// The program a plugin wants to update: one this same plugin downloaded, still in the folder the
/// launcher made for it.
pub(crate) fn to_update(st: &App, m: &Manifest, id: &str) -> Res<Installed> {
    let g = st.lib.lock().unwrap().installed.get(id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let made = g.added_by.as_ref().filter(|by| by.plugin == m.id).and_then(|by| by.folder.as_ref());
    if made != Some(&g.path) {
        return Err(Error::Msg("A plugin can only update a program it installed itself.".into()));
    }
    if !g.path.is_dir() {
        return Err(Error::Msg("That folder isn't there.".into()));
    }
    Ok(g)
}

/// Why the program can't be updated right now: it's open, or something works on its files.
pub(crate) fn update_blocked(st: &App, id: &str) -> Res<()> {
    crate::folder_busy(st, id).map_or(Ok(()), |why| Err(Error::Msg(why.into())))
}

/// A new version put in the place of a plugin's program: all of it or none (see swap). Its {data}
/// folder, the player's own files and everything the Library keeps about it stay. `file`: the
/// checked download. `manifest`: the recomplauncher.json the plugin brings for it.
pub(crate) async fn update(st: &App, m: &Manifest, id: &str, file: PathBuf, staging: PathBuf, sha256: String, manifest: Option<Vec<u8>>) -> Res<Installed> {
    // Held before it's asked whether the program is open: a Play from now on is refused.
    let _held = crate::free_to_move(st, id)?;
    let old = to_update(st, m, id)?;
    // The settings the player picked on its page that are kept in one of the program's own files.
    let kept = profile_of(&old).map(|p| p.kept(&old.path)).unwrap_or_default();
    let picked = old.exe.clone().filter(|_| old.exe_rules == u8::MAX);

    let (was, keep, sum) = (old.clone(), picked.clone(), sha256.clone());
    let placed = tokio::task::spawn_blocking(move || put_in(&was, &file, &staging, &sum, manifest, keep.as_deref()));
    let (files, swapped) = placed.await.map_err(|e| Error::Msg(e.to_string()))??;
    let exe = picked.filter(|e| old.path.join(e).is_file()).or_else(|| crate::devtools::program_of(&old));
    let new = {
        let mut l = st.lib.lock().unwrap();
        // Changed where it is: play time, its games and settings may have changed since the download began.
        let g = l.installed.get_mut(id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        g.files = files;
        g.sha256 = sha256;
        g.exe = exe;
        g.updated_at = crate::now();
        take_what_it_says(g, m);
        // It has no release to tell the new version by, so a setup step runs again on the next Play
        // as after any update.
        setup_state::set_up_for_other_system(g);
        g.clone()
    };
    if let Some(p) = profile_of(&new) {
        p.restore(&new.path, &kept);
    }
    // The update counts once the saved library has its files (see swap::recover).
    match st.try_save() {
        Ok(()) => {
            let _ = tokio::task::spawn_blocking(move || swapped.finish()).await;
        }
        Err(e) => {
            crate::trail::note(format!("Update {id}: the library couldn't be saved ({e}), so its old files wait for the next start"));
            swapped.leave_for_next_start();
        }
    }
    Ok(new)
}

fn profile_of(g: &Installed) -> Option<profile::Profile> {
    profile::find_for(g, &serde_json::Value::Null)
}

/// The new version's files, unpacked beside the program first and then moved into its folder. What
/// it puts there, and the update for the caller to finish.
fn put_in(old: &Installed, file: &Path, staging: &Path, sha256: &str, manifest: Option<Vec<u8>>, keep: Option<&Path>) -> Res<(Vec<PathBuf>, swap::Update)> {
    let staged = install::stage(file, staging)?;
    let mut files: Vec<PathBuf> = staged.files.into_iter().filter(|f| !in_data(f)).collect();
    for entry in std::fs::read_dir(&staged.root)?.flatten().filter(|e| in_data(Path::new(&e.file_name()))) {
        swap::remove_any(&entry.path())?;
    }
    if let Some(bytes) = manifest {
        crate::plugins::put_manifest(&staged.root, &bytes, &mut files)?;
    }
    if let Some(what) = swap::recover(&old.path, Some(old)) {
        crate::trail::note(format!("Update {}: {what}", old.id));
    }
    let dropped = install::dropped(&old.path, &old.files, &files, old.updated_at, keep);
    let update = swap::put_in_place(&old.path, &staged.root, &files, sha256, &dropped, &old.files)?;
    Ok((files, update))
}

/// A copy of the plugin's icon, named after what's in it: a later version's other icon is another
/// file, and games of the same version share one. None when it has none that can be kept: the game
/// is added all the same, with the launcher's own plugin icon.
fn keep_icon(dir: &Path, m: &Manifest) -> Option<PathBuf> {
    const MOST: u64 = 1024 * 1024;
    let file = plugin_file(dir, &m.id, &m.icon)?;
    let ext = file.extension()?.to_str()?.to_lowercase();
    let picture = ["svg", "png", "jpg", "jpeg", "webp", "gif"].contains(&ext.as_str());
    if !picture || file.metadata().ok()?.len() > MOST {
        return None;
    }
    let bytes = std::fs::read(&file).ok()?;
    let covers = dir.join("covers");
    let kept = covers.join(format!("plugin-{}.{ext}", &hex::encode(Sha256::digest(&bytes))[..16]));
    std::fs::create_dir_all(&covers).ok()?;
    std::fs::write(&kept, &bytes).ok()?;
    Some(kept)
}

/// Whether the game's folder is one the launcher made for a plugin's download and nothing else has
/// a part in: right inside one of the launcher's game folders, not a link, and with no other game
/// (or a file another game was set up from) in it or around it.
pub(crate) fn folder_is_ours(st: &App, g: &Installed) -> bool {
    let Some(made) = g.added_by.as_ref().and_then(|by| by.folder.as_ref()) else { return false };
    let (libs, others) = {
        let l = st.lib.lock().unwrap();
        let others: Vec<Installed> = l.installed.values().filter(|o| o.id != g.id).cloned().collect();
        (l.settings.all_libraries(), others)
    };
    // Compared as the system finds them: on Linux Games and games are two folders, and a link leads
    // to the folder it stands for.
    let (Ok(real), Some(Ok(parent))) = (made.canonicalize(), made.parent().map(Path::canonicalize)) else { return false };
    let in_library = libs.iter().any(|lib| lib.canonicalize().is_ok_and(|lib| lib == parent));
    // Asked of the name itself, so a link to a folder isn't one.
    let real_folder = made.symlink_metadata().is_ok_and(|m| m.is_dir());
    let around = |p: &Path, folder: &Path| same_path(p, folder) || inside(p, folder) || inside(folder, p);
    // One that can't be found now (an unplugged drive) goes by its name.
    let touches = |p: &Path| around(p, made) || p.canonicalize().is_ok_and(|p| around(&p, &real));
    let shared = others.iter().any(|o| touches(&o.path) || o.setup_inputs.values().chain(o.unpacked_from.values()).any(|p| touches(p)));
    *made == g.path && in_library && real_folder && !shared && !shared_folder(made, &libs)
}

/// The player's own picks that deleting the game's folder would take with it. The files they
/// picked are moved out first (uninstall_game), but a folder they picked isn't, and neither is
/// the disc image a picked file was unpacked from.
fn picks_inside(g: &Installed) -> Vec<PathBuf> {
    let folders = g.setup_inputs.iter().filter(|(id, p)| p.is_dir() && !g.unpacked_from.contains_key(*id)).map(|(_, p)| p);
    let images = g.unpacked_from.values().filter(|p| p.exists());
    folders.chain(images).filter(|p| same_path(p, &g.path) || inside(p, &g.path)).cloned().collect()
}

/// For the uninstall window of a plugin's game: the player's picks that would go with its folder.
/// None: its folder can't be deleted here, so it isn't offered.
#[tauri::command(async)]
pub fn plugin_game_folder(st: State<'_, App>, id: String) -> Res<Option<Vec<PathBuf>>> {
    let g = st.lib.lock().unwrap().installed.get(&id).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    Ok(folder_is_ours(&st, &g).then(|| picks_inside(&g)))
}

#[cfg(test)]
#[path = "plugin_games_tests.rs"]
mod tests;
