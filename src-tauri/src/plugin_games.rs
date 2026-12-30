//! Games a plugin put in the Library: which plugin it was (its name and icon, kept with the game so
//! they're still there once the plugin is off or gone), and the folder the launcher made for one.
//! Only the launcher writes any of this: a plugin can't set it, change it or take it off.

use crate::library::{inside, same_path, shared_folder, Installed};
use crate::plugins::{plugin_file, Manifest};
use crate::{App, Error, Res};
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
    let by = AddedBy { plugin: m.id.clone(), name: m.name.clone(), icon: keep_icon(&st.dir, m), folder: made.then(|| folder.to_path_buf()), igdb: igdb.filter(|n| *n > 0), info: None };
    let name: String = name.trim().chars().take(80).collect();
    crate::devtools::add_folder_as(st, folder.to_string_lossy().to_string(), None, "own", |g| {
        g.added_by = Some(by);
        if !name.is_empty() {
            g.name = name;
        }
    })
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
