//! Games a plugin added: the mark the launcher keeps for them, and what uninstalling one may delete.

use super::*;
use crate::library::Library;
use serde_json::{json, Value};

/// A launcher in a folder of its own, with a library folder (`games`) and the "PS2 Engine" plugin.
struct Fixture(App);

impl Fixture {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("rl-plugin-games-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("games")).unwrap();
        std::fs::create_dir_all(dir.join("plugins/ps2-engine")).unwrap();
        std::fs::write(dir.join("plugins/ps2-engine/icon.svg"), "<svg/>").unwrap();
        let mut lib = Library::default();
        lib.settings.library_dir = dir.join("games");
        Self(crate::tests::app_in(&dir, lib))
    }

    /// A game's folder with one file in it.
    fn folder(&self, at: &str) -> PathBuf {
        let folder = self.0.dir.join(at);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("engine"), "engine").unwrap();
        folder
    }

    /// A game the plugin downloaded into a folder the launcher made.
    fn downloaded(&self, at: &str) -> Installed {
        add(&self.0, &engine(), &self.folder(at), "Hopper", true, None).unwrap()
    }

    fn change(&self, id: &str, change: impl FnOnce(&mut Installed)) {
        change(self.0.lib.lock().unwrap().installed.get_mut(id).unwrap());
    }

    fn uninstall(&self, id: &str) -> Value {
        crate::uninstall_game(&self.0, id.into(), true, Some(false)).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0.dir);
    }
}

fn engine() -> Manifest {
    serde_json::from_value(json!({ "id": "ps2-engine", "name": "PS2 Engine", "version": "1.0.0", "icon": "icon.svg" })).unwrap()
}

#[test]
fn a_plugins_game_says_which_plugin_added_it() {
    let f = Fixture::new("mark");
    let g = add(&f.0, &engine(), &f.folder("hopper"), "Hopper", false, None).unwrap();
    let by = g.added_by.unwrap();
    assert_eq!((g.name.as_str(), by.plugin.as_str(), by.name.as_str()), ("Hopper", "ps2-engine", "PS2 Engine"));
    assert_eq!(by.folder, None, "the folder was on the PC already");
}

#[test]
fn the_mark_is_still_whole_once_the_plugin_is_gone() {
    let f = Fixture::new("gone");
    let g = f.downloaded("games/Hopper");
    std::fs::remove_dir_all(f.0.dir.join("plugins")).unwrap();
    let by = Library::load(&f.0.dir).installed[&g.id].added_by.clone().unwrap();
    assert_eq!(by.name, "PS2 Engine");
    assert_eq!(std::fs::read_to_string(by.icon.unwrap()).unwrap(), "<svg/>");
}

#[test]
fn a_plugin_without_an_icon_it_can_keep_still_adds_its_game() {
    let f = Fixture::new("no-icon");
    for (n, icon) in ["", "missing.svg", "../../library.json", "plugin.js"].into_iter().enumerate() {
        let m = Manifest { icon: icon.into(), ..engine() };
        let g = add(&f.0, &m, &f.folder(&format!("games/{n}")), "Hopper", true, None).unwrap();
        assert_eq!(g.added_by.unwrap().icon, None, "{icon}");
    }
}

#[test]
fn a_game_that_was_there_already_stays_the_players() {
    let f = Fixture::new("there");
    let folder = f.folder("games/Hopper");
    let mine = crate::devtools::add_folder(&f.0, folder.to_string_lossy().into(), None, "own").unwrap();
    let g = add(&f.0, &engine(), &folder, "Renamed", false, None).unwrap();
    assert_eq!((g.id, g.name, g.added_by), (mine.id, mine.name, None));
}

#[test]
fn a_library_from_an_older_launcher_has_no_mark() {
    let g: Installed = serde_json::from_value(json!({ "id": "own-hopper", "name": "Hopper", "tag": "own", "path": "/games/Hopper", "local": true })).unwrap();
    assert_eq!(g.added_by, None);
}

#[test]
fn a_plugins_game_is_never_paired_with_a_listing() {
    let f = Fixture::new("pair");
    let g = f.downloaded("games/Hopper");
    let cat = json!({ "apps": [{ "id": "hopper", "name": "Hopper", "repo": "demo/hopper" }] });
    assert!(crate::adopt::change_project(&f.0, &g.id, "hopper", &cat).is_err());
    let l = f.0.lib.lock().unwrap();
    assert!(l.installed.contains_key(&g.id) && !l.installed.contains_key("hopper"));
}

#[test]
fn uninstalling_can_delete_the_folder_the_launcher_made() {
    let f = Fixture::new("delete");
    let g = f.downloaded("games/Hopper");
    f.uninstall(&g.id);
    assert!(!g.path.exists());
    assert!(f.0.dir.join("games").is_dir());
}

#[test]
fn uninstalling_a_plugins_game_keeps_a_folder_the_player_picked_inside_it() {
    let f = Fixture::new("picked-folder");
    let g = f.downloaded("games/Hopper");
    let firmware = f.folder("games/Hopper/firmware");
    f.change(&g.id, |g| { g.setup_inputs.insert("firmware".into(), firmware); });
    let kept = f.uninstall(&g.id)["kept_copy"].as_str().map(PathBuf::from).unwrap();
    assert!(!g.path.exists() && kept.join("engine").is_file());
}

#[test]
fn uninstalling_keeps_the_folder_a_game_the_player_added_is_in() {
    let f = Fixture::new("added-game");
    let g = f.downloaded("games/Hopper");
    let file = g.path.join("my.iso");
    std::fs::write(&file, "mine").unwrap();
    let added = crate::player_games::PlayerGame { id: "my".into(), name: "My".into(), file: file.clone(), console: String::new() };
    f.change(&g.id, |g| g.player_games = vec![added]);
    assert_eq!(f.uninstall(&g.id)["kept"], true);
    assert!(file.is_file());
}

#[test]
fn a_folder_the_plugin_only_pointed_at_stays() {
    let f = Fixture::new("pointed");
    let g = add(&f.0, &engine(), &f.folder("games/Hopper"), "Hopper", false, None).unwrap();
    f.uninstall(&g.id);
    assert!(g.path.join("engine").is_file());
}

#[test]
fn a_folder_outside_the_launchers_game_folders_stays() {
    let f = Fixture::new("outside");
    let g = f.downloaded("elsewhere/Hopper");
    f.uninstall(&g.id);
    assert!(g.path.join("engine").is_file());
}

#[test]
fn a_game_moved_to_another_folder_keeps_that_one() {
    let f = Fixture::new("moved");
    let g = f.downloaded("games/Hopper");
    let other = f.folder("games/Other");
    f.change(&g.id, |g| g.path = other.clone());
    f.uninstall(&g.id);
    assert!(other.join("engine").is_file() && g.path.join("engine").is_file());
}

#[test]
fn a_folder_another_game_uses_stays() {
    let f = Fixture::new("shared");
    let g = f.downloaded("games/Hopper");
    crate::devtools::add_folder(&f.0, f.folder("games/Hopper/second").to_string_lossy().into(), None, "own").unwrap();
    f.uninstall(&g.id);
    assert!(g.path.join("engine").is_file());
}

#[test]
fn a_folder_with_another_games_disc_in_it_stays() {
    let f = Fixture::new("disc");
    let (g, other) = (f.downloaded("games/Hopper"), f.downloaded("games/Other"));
    f.change(&other.id, |o| { o.setup_inputs.insert("game".into(), g.path.join("disc.iso")); });
    f.uninstall(&g.id);
    assert!(g.path.join("engine").is_file());
}

#[cfg(unix)]
#[test]
fn a_link_in_the_folders_place_stays_and_so_does_what_it_leads_to() {
    let f = Fixture::new("link");
    let g = f.downloaded("games/Hopper");
    let real = f.folder("players");
    std::fs::remove_dir_all(&g.path).unwrap();
    std::os::unix::fs::symlink(&real, &g.path).unwrap();
    f.uninstall(&g.id);
    assert!(g.path.is_symlink() && real.join("engine").is_file());
}

#[cfg(unix)]
#[test]
fn a_folder_another_game_uses_through_a_link_stays() {
    let f = Fixture::new("alias");
    let g = f.downloaded("games/Hopper");
    let alias = f.0.dir.join("alias");
    std::os::unix::fs::symlink(&g.path, &alias).unwrap();
    let other = f.downloaded("games/Other");
    f.change(&other.id, |o| o.path = alias);
    f.uninstall(&g.id);
    assert!(g.path.join("engine").is_file());
}

#[cfg(target_os = "linux")]
#[test]
fn a_folder_beside_the_library_with_other_capitals_stays() {
    let f = Fixture::new("capitals");
    let g = f.downloaded("Games/Hopper");
    f.uninstall(&g.id);
    assert!(g.path.join("engine").is_file());
}

#[test]
fn a_folder_that_was_to_go_but_stays_is_said() {
    let f = Fixture::new("said");
    let g = add(&f.0, &engine(), &f.folder("games/Hopper"), "Hopper", false, None).unwrap();
    assert_eq!(f.uninstall(&g.id)["kept"], true);
}

#[test]
fn a_pick_that_is_the_games_own_folder_is_named() {
    let f = Fixture::new("whole");
    let mut g = f.downloaded("games/Hopper");
    g.setup_inputs.insert("dump".into(), g.path.clone());
    assert_eq!(picks_inside(&g), [g.path.clone()]);
}

#[test]
fn a_disc_picked_in_the_folder_is_moved_out_before_it_goes() {
    let f = Fixture::new("picked");
    let g = f.downloaded("games/Hopper");
    std::fs::write(g.path.join("disc.iso"), "disc").unwrap();
    f.change(&g.id, |x| { x.setup_inputs.insert("game".into(), g.path.join("disc.iso")); });
    let kept = f.uninstall(&g.id)["kept_copy"].as_str().unwrap().to_string();
    assert!(!g.path.exists());
    assert_eq!(std::fs::read_to_string(kept).unwrap(), "disc");
}

#[test]
fn the_window_names_the_players_picks_that_would_go_too() {
    let f = Fixture::new("named");
    let mut g = f.downloaded("games/Hopper");
    for folder in ["dump", "unpacked"] {
        std::fs::create_dir_all(g.path.join(folder)).unwrap();
    }
    std::fs::write(g.path.join("disc.iso"), "disc").unwrap();
    g.setup_inputs.insert("dump".into(), g.path.join("dump"));
    g.setup_inputs.insert("game".into(), g.path.join("unpacked"));
    g.unpacked_from.insert("game".into(), g.path.join("disc.iso"));
    assert_eq!(picks_inside(&g), [g.path.join("dump"), g.path.join("disc.iso")]);
}

/// Easy Setup and Play for a game no catalog knows: everything comes from the recomplauncher.json
/// in the folder the plugin downloaded.
#[test]
fn its_own_recomplauncher_json_is_what_sets_it_up_and_starts_it() {
    let f = Fixture::new("setup");
    let folder = f.folder("games/Hopper");
    let manifest = json!({
        "format": 1,
        "game": { "kind": "iso", "label": "Your disc" },
        "prepare": { "program": ["builder"], "version": "1", "done": ["{install}/built.bin"] },
        "start": { "program": ["engine"], "args": ["--disc", "{game}"] },
    });
    std::fs::write(folder.join("recomplauncher.json"), manifest.to_string()).unwrap();
    let g = add(&f.0, &engine(), &folder, "Hopper", true, None).unwrap();
    let offered = |g: &Installed| crate::support_answers(&Value::Null, &[(g.id.clone(), g.clone())].into(), false, None);
    assert!(offered(&g).contains_key(&g.id), "Easy Setup is offered");
    assert!(!crate::plays_as_set_up(&f.0, &g.id, &g, None), "it asks for the disc first");

    let disc = f.0.dir.join("disc.iso");
    std::fs::write(&disc, "disc").unwrap();
    std::fs::write(folder.join("built.bin"), "built").unwrap();
    f.change(&g.id, |g| {
        g.setup_inputs.insert("game".into(), disc.clone());
        g.set_up = g.tag.clone();
    });
    let g = f.0.lib.lock().unwrap().installed[&g.id].clone();
    let (program, args) = crate::direct_start(&f.0, &g.id, &g).unwrap();
    assert_eq!(program, folder.join("engine"));
    assert_eq!(args, ["--disc".to_string(), disc.to_string_lossy().into_owned()]);
}
