//! Easy Setup for a program a plugin brings, like an emulator: when it has one, and that the games
//! the player added go by its setup.

use super::tests::app_in;
use super::*;

/// A folder with a program that asks for a BIOS, and the file the player has for it.
fn folder(name: &str, optional: bool) -> PathBuf {
    let d = std::env::temp_dir().join(format!("rl-program-setup-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("emu")).unwrap();
    let file = json!({
        "format": 1,
        "start": { "program": ["emu.exe"] },
        "inputs": [{ "id": "bios", "label": "BIOS", "role": "other", "optional": optional, "formats": [{ "type": "file", "extensions": ["bin"] }] }],
        "player_games": { "types": ["iso"], "args": ["{game}"] }
    });
    std::fs::write(d.join("emu/recomplauncher.json"), file.to_string()).unwrap();
    std::fs::write(d.join("bios.bin"), "bios").unwrap();
    std::fs::write(d.join("one.iso"), "one").unwrap();
    d
}

fn program(d: &Path) -> Installed {
    let by = plugin_games::AddedBy { kind: Some("emulator".into()), ..Default::default() };
    Installed { id: "emu".into(), name: "Emu".into(), path: d.join("emu"), tag: "v1".into(), added_by: Some(by), ..Default::default() }
}

fn launcher(d: &Path, g: &Installed) -> App {
    let mut lib = Library::default();
    lib.installed.insert("emu".into(), g.clone());
    app_in(d, lib)
}

fn set_up(d: &Path) -> Installed {
    let mut g = program(d);
    g.setup_inputs.insert("bios".into(), d.join("bios.bin"));
    g.set_up = "v1".into();
    g
}

/// Whether the one game the player added to the program is ready to play.
fn added_game_plays(d: &Path, g: &Installed) -> bool {
    let st = launcher(d, g);
    add_player_games(&st, "emu", &[PickedGame { file: d.join("one.iso"), name: String::new() }]).unwrap();
    let now = st.lib.lock().unwrap().installed["emu"].clone();
    let pick = game_of(&st, &games::full("emu", &now.player_games[0].id)).unwrap();
    plays_as_set_up(&st, "emu", &now, Some((&pick.game, &pick.all)))
}

#[test]
fn a_program_that_asks_for_a_file_has_easy_setup() {
    let d = folder("asks", false);
    let g = program(&d);
    let p = profile_of(&launcher(&d, &g), "emu", &g).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert!(has_easy_setup(&p, Some(&g)));
}

#[test]
fn the_same_file_has_no_easy_setup_for_a_game() {
    let d = folder("game", false);
    let g = Installed { added_by: None, ..program(&d) };
    let p = profile_of(&launcher(&d, &g), "emu", &g).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert!(!has_easy_setup(&p, Some(&g)));
}

#[test]
fn a_program_that_asks_for_nothing_has_no_easy_setup() {
    let d = folder("nothing", false);
    std::fs::write(d.join("emu/recomplauncher.json"), r#"{ "format": 1, "start": { "program": ["emu.exe"] } }"#).unwrap();
    let g = program(&d);
    let p = profile_of(&launcher(&d, &g), "emu", &g).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert!(!has_easy_setup(&p, Some(&g)));
}

#[test]
fn an_added_game_waits_for_the_programs_file() {
    let d = folder("waits", false);
    let plays = added_game_plays(&d, &program(&d));
    let _ = std::fs::remove_dir_all(&d);
    assert!(!plays);
}

#[test]
fn an_added_game_plays_with_the_programs_setup() {
    let d = folder("plays", false);
    let plays = added_game_plays(&d, &set_up(&d));
    let _ = std::fs::remove_dir_all(&d);
    assert!(plays);
}

#[test]
fn an_optional_file_holds_nothing_back() {
    let d = folder("optional", true);
    let plays = added_game_plays(&d, &program(&d));
    let _ = std::fs::remove_dir_all(&d);
    assert!(plays);
}

#[test]
fn what_play_notes_for_a_report_doesnt_name_the_programs_file() {
    let d = folder("note", false);
    let g = set_up(&d);
    let st = launcher(&d, &g);
    note_run(&st, "emu", &g, Path::new("emu.exe"), &[], Path::new("emu"), None, false);
    let run = last_run(&st.dir, "emu").unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert!(run.contains("Picked for bios: (the player's file)"), "{run}");
    assert!(!run.contains("bios.bin"), "{run}");
}

#[test]
fn a_reports_logs_dont_name_the_programs_file() {
    let d = folder("logs", false);
    let st = launcher(&d, &set_up(&d));
    let mut form = vec![("text[]".to_string(), format!("Loading {}", d.join("bios.bin").display()))];
    hide_in_logs(&st, "emu", &mut form);
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(form[0].1, "Loading (the player's file)");
}

/// A program that takes an optional BIOS by its path and keeps its settings in one file.
fn with_bios_path(name: &str) -> (PathBuf, App) {
    let d = folder(name, true);
    let mut file: Value = serde_json::from_slice(&std::fs::read(d.join("emu/recomplauncher.json")).unwrap()).unwrap();
    file["config"] = json!([{ "format": "ini", "file": [{ "path": "{install}/emu.ini" }], "always": { "BIOS/Path": "{input:bios}" } }]);
    std::fs::write(d.join("emu/recomplauncher.json"), file.to_string()).unwrap();
    let st = launcher(&d, &program(&d));
    (d, st)
}

/// The settings file after the program is started with this BIOS picked.
fn started_with(d: &Path, st: &App, bios: Option<&Path>) -> String {
    let mut g = st.lib.lock().unwrap().installed["emu"].clone();
    g.setup_inputs = bios.map(|b| ("bios".to_string(), b.to_path_buf())).into_iter().collect();
    st.lib.lock().unwrap().installed.insert("emu".into(), g.clone());
    let p = profile_of(st, "emu", &g).unwrap();
    p.prepare(&g.path, None).unwrap();
    note_written(st, "emu", &p);
    std::fs::read_to_string(d.join("emu/emu.ini")).unwrap_or_default()
}

#[test]
fn a_bios_chosen_in_the_program_stays_when_none_is_picked() {
    let (d, st) = with_bios_path("own-choice");
    std::fs::write(d.join("emu/emu.ini"), "[BIOS]\nPath=mine.bin\n").unwrap();
    let after = started_with(&d, &st, None);
    let _ = std::fs::remove_dir_all(&d);
    assert!(after.contains("mine.bin"), "{after}");
}

#[test]
fn a_bios_changed_later_is_written() {
    let (d, st) = with_bios_path("changed");
    std::fs::write(d.join("new.bin"), "new").unwrap();
    started_with(&d, &st, Some(&d.join("bios.bin")));
    let after = started_with(&d, &st, Some(&d.join("new.bin")));
    let _ = std::fs::remove_dir_all(&d);
    assert!(after.contains("new.bin"), "{after}");
}

#[test]
fn a_bios_taken_out_leaves_the_settings_file() {
    let (d, st) = with_bios_path("taken-out");
    started_with(&d, &st, Some(&d.join("bios.bin")));
    let after = started_with(&d, &st, None);
    let _ = std::fs::remove_dir_all(&d);
    assert!(!after.contains("bios.bin"), "{after}");
}

#[test]
fn a_bios_chosen_in_the_program_after_taking_the_picked_one_out_stays() {
    let (d, st) = with_bios_path("own-after");
    started_with(&d, &st, Some(&d.join("bios.bin")));
    started_with(&d, &st, None);
    std::fs::write(d.join("emu/emu.ini"), "[BIOS]\nPath=bios.bin\n").unwrap();
    let after = started_with(&d, &st, None);
    let _ = std::fs::remove_dir_all(&d);
    assert!(after.contains("Path=bios.bin"), "{after}");
}

/// What a save copy takes from the program's `user` folder, with these rules for one input whose
/// picked folder holds `part.bin`, and a save beside it.
fn copied_saves(name: &str, role: &str) -> Vec<String> {
    let d = folder(name, true);
    let input = json!({ "id": "picked", "label": "Picked", "role": role, "optional": true, "into": "user", "formats": [{ "type": "folder" }] });
    let file = json!({ "format": 1, "start": { "program": ["emu.exe"] }, "inputs": [input] });
    std::fs::write(d.join("emu/recomplauncher.json"), file.to_string()).unwrap();
    std::fs::create_dir_all(d.join("picked")).unwrap();
    std::fs::write(d.join("picked/part.bin"), "part").unwrap();
    let mut g = program(&d);
    g.setup_inputs.insert("picked".into(), d.join("picked"));
    let st = launcher(&d, &g);
    let p = profile_of(&st, "emu", &g).unwrap();
    let put = p.place(&g.path, Some(&d.join("picked"))).unwrap();
    note_placed(&st, "emu", &p, &[("picked".to_string(), put)].into());
    std::fs::write(d.join("emu/user/slot1.sav"), "save").unwrap();
    let now = st.lib.lock().unwrap().installed["emu"].clone();
    let spots = saves::spots(&["{install}/user".to_string()], &[], &now);
    let mut names: Vec<String> = saves::collect(&spots, &now).into_iter().map(|e| e.rel).collect();
    names.sort();
    let _ = std::fs::remove_dir_all(&d);
    names
}

#[test]
fn a_picked_file_put_beside_the_saves_is_in_no_save_copy() {
    assert_eq!(copied_saves("beside-saves", "other"), ["slot1.sav"]);
}

#[test]
fn a_file_of_the_game_itself_that_can_be_a_save_is_still_copied() {
    assert_eq!(copied_saves("game-saves", "game"), ["part.bin", "slot1.sav"]);
}

/// The program with one optional input that goes into its `user` folder, with this picked for it
/// and put there, as Play does.
fn with_placed(d: &Path, picked: &Path) -> Installed {
    let input = json!({ "id": "picked", "label": "Picked", "role": "other", "optional": true, "into": "user", "formats": [{ "type": "folder" }, { "type": "file" }] });
    let file = json!({ "format": 1, "start": { "program": ["emu.exe"] }, "inputs": [input] });
    std::fs::write(d.join("emu/recomplauncher.json"), file.to_string()).unwrap();
    let mut g = program(d);
    g.setup_inputs.insert("picked".into(), picked.to_path_buf());
    let st = launcher(d, &g);
    let p = profile_of(&st, "emu", &g).unwrap();
    let put = p.inputs[0].as_extra().place(&g.path, picked).unwrap();
    note_placed(&st, "emu", &p, &[("picked".to_string(), put)].into());
    let now = st.lib.lock().unwrap().installed["emu"].clone();
    now
}

#[test]
fn a_file_below_a_picked_folder_is_in_no_save_copy() {
    let d = folder("below-folder", true);
    std::fs::create_dir_all(d.join("picked/fw")).unwrap();
    std::fs::write(d.join("picked/fw/part.bin"), "part").unwrap();
    let g = with_placed(&d, &d.join("picked"));
    let spots = saves::spots(&["{install}/user/fw".to_string()], &[], &g);
    let copied = saves::collect(&spots, &g).len();
    let there = d.join("emu/user/fw/part.bin").is_file();
    let _ = profile::unplace(&[d.join("emu/user/fw")]);
    let _ = std::fs::remove_dir_all(&d);
    assert!(there);
    assert_eq!(copied, 0);
}

#[test]
fn a_picked_file_that_is_in_its_place_already_is_in_no_save_copy() {
    let d = folder("in-place", true);
    std::fs::create_dir_all(d.join("emu/user")).unwrap();
    std::fs::write(d.join("emu/user/part.bin"), "part").unwrap();
    let g = with_placed(&d, &d.join("emu/user/part.bin"));
    let left_out = inputs::excluded(&g, &d.join("emu/user/part.bin"));
    let _ = std::fs::remove_dir_all(&d);
    assert!(left_out);
}

#[test]
fn a_picked_folder_that_is_in_its_place_already_keeps_its_saves_in_the_copy() {
    let d = folder("folder-in-place", true);
    std::fs::create_dir_all(d.join("emu/user")).unwrap();
    std::fs::write(d.join("emu/user/slot1.sav"), "save").unwrap();
    let g = with_placed(&d, &d.join("emu/user"));
    let left_out = inputs::excluded(&g, &d.join("emu/user/slot1.sav"));
    let _ = std::fs::remove_dir_all(&d);
    assert!(!left_out);
}

#[cfg(unix)]
#[test]
fn a_link_to_a_picked_file_under_another_name_is_in_no_save_copy() {
    let d = folder("other-name", true);
    let g = with_placed(&d, &d.join("bios.bin"));
    std::os::unix::fs::symlink(d.join("emu/user/bios.bin"), d.join("emu/user/alias.bin")).unwrap();
    let left_out = inputs::excluded(&g, &d.join("emu/user/alias.bin"));
    let _ = std::fs::remove_dir_all(&d);
    assert!(left_out);
}
