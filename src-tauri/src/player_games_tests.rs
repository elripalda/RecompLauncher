//! Games the player adds (player_games.rs), through the Library: what the window is told, what Play
//! gives the program, and what stays when a game goes.

use super::tests::app_in;
use super::*;

const MANIFEST: &str = r#"{ "format": 1, "start": { "program": ["emu.exe"] },
  "config": [{ "format": "ini", "file": [{ "path": "{data}/emu.ini" }], "always": { "Cards/Slot1": "{game_id}.card", "UI/Plain": "1" } }],
  "player_games": { "types": ["iso"], "args": ["-e", "{game}"], "saves": ["{data}/cards/{game_id}"] } }"#;

/// A launcher with one program that takes .iso files, and two such files beside it.
fn launcher(name: &str) -> (App, PathBuf) {
    let d = std::env::temp_dir().join(format!("rl-player-lib-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("emu")).unwrap();
    std::fs::write(d.join("emu/recomplauncher.json"), MANIFEST).unwrap();
    for file in ["one.iso", "two.iso", "notes.txt"] {
        std::fs::write(d.join(file), file).unwrap();
    }
    let mut lib = Library::default();
    let by = plugin_games::AddedBy { kind: Some("emulator".into()), ..Default::default() };
    lib.installed.insert("emu".into(), Installed { id: "emu".into(), name: "Emu".into(), path: d.join("emu"), added_by: Some(by), ..Default::default() });
    (app_in(&d, lib), d)
}

fn picked(file: PathBuf) -> PickedGame {
    PickedGame { file, name: String::new() }
}

fn added(st: &App) -> Vec<player_games::PlayerGame> {
    st.lib.lock().unwrap().installed["emu"].player_games.clone()
}

fn why<T>(r: Res<T>) -> String {
    match r {
        Err(Error::Msg(m)) => m,
        _ => String::new(),
    }
}

#[test]
fn a_program_with_no_games_yet_says_what_it_takes() {
    let (st, d) = launcher("none");
    let sets = game_sets(&st);
    let _ = std::fs::remove_dir_all(&d);
    assert!(sets["emu"].games.is_empty());
    assert_eq!(sets["emu"].takes, ["iso"]);
}

#[test]
fn one_added_game_is_a_game_of_the_pack() {
    let (st, d) = launcher("one");
    assert_eq!(add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap(), 1);
    let id = games::full("emu", &added(&st)[0].id);
    let pick = game_of(&st, &id).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(pick.game.name, "one");
    assert!(games::is_pack(&pick.all));
}

#[test]
fn play_gives_the_program_the_players_file() {
    let (st, d) = launcher("args");
    add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap();
    let pick = game_of(&st, &games::full("emu", &added(&st)[0].id)).unwrap();
    let args = picked_game_args(&pick.game, &pick.g, None, Path::new("emu"), false);
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(args, ["-e".to_string(), d.join("one.iso").display().to_string()]);
}

#[test]
fn a_file_the_program_cant_open_adds_nothing_at_all() {
    let (st, d) = launcher("type");
    let said = why(add_player_games(&st, "emu", &[picked(d.join("one.iso")), picked(d.join("notes.txt"))]));
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(said, "Emu can't open this kind of file: notes.txt");
    assert!(added(&st).is_empty());
}

#[test]
fn a_game_keeps_its_id_when_its_file_moves() {
    let (st, d) = launcher("moved");
    add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap();
    let id = added(&st)[0].id.clone();
    std::fs::rename(d.join("one.iso"), d.join("moved.iso")).unwrap();
    move_player_game(&st, &games::full("emu", &id), d.join("moved.iso")).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!((added(&st)[0].id.clone(), added(&st)[0].file.clone()), (id, d.join("moved.iso")));
}

#[test]
fn a_game_cant_take_the_file_of_another() {
    let (st, d) = launcher("taken");
    add_player_games(&st, "emu", &[picked(d.join("one.iso")), picked(d.join("two.iso"))]).unwrap();
    let said = why(move_player_game(&st, &games::full("emu", &added(&st)[0].id), d.join("two.iso")));
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(said, "That file is another game in your Library.");
}

#[test]
fn a_removed_game_leaves_its_file_and_its_play_time() {
    let (st, d) = launcher("removed");
    add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap();
    let id = added(&st)[0].id.clone();
    let time = games::Played { played_secs: 60, ..Default::default() };
    st.lib.lock().unwrap().installed.get_mut("emu").unwrap().games.insert(id.clone(), time);
    remove_player_game(&st, &games::full("emu", &id)).unwrap();
    let file_there = d.join("one.iso").is_file();
    let _ = std::fs::remove_dir_all(&d);
    assert!(added(&st).is_empty());
    assert!(file_there);
    assert_eq!(st.lib.lock().unwrap().installed["emu"].games[&id].played_secs, 60);
}

#[test]
fn a_running_program_keeps_its_games() {
    let (st, d) = launcher("running");
    add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap();
    let (tx, _rx) = tokio::sync::oneshot::channel();
    st.running.lock().unwrap().insert("emu".into(), tx);
    let said = why(remove_player_game(&st, &games::full("emu", &added(&st)[0].id)));
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(said, "Close the game or stop setup first.");
}

#[test]
fn a_program_opened_by_itself_may_save_any_of_its_games() {
    let (st, d) = launcher("saves");
    add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap();
    let g = st.lib.lock().unwrap().installed["emu"].clone();
    let all = games_of(&st, "emu", &g);
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(session_saves("emu", &all, None, true), ["emu".to_string(), games::full("emu", &all[0].id)]);
}

#[test]
fn the_played_games_id_goes_in_the_settings_file() {
    let (st, d) = launcher("config");
    add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap();
    let pick = game_of(&st, &games::full("emu", &added(&st)[0].id)).unwrap();
    let mut p = profile::installed_file(&pick.g).unwrap().profile;
    games::scope(&mut p, &pick.game, &pick.all);
    p.prepare(&d.join("emu"), None).unwrap();
    let text = std::fs::read_to_string(d.join("emu/recompdata/emu.ini")).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert!(text.contains(&format!("{}.card", pick.game.id)), "{text}");
}

#[test]
fn with_no_game_played_a_value_for_one_is_left_out() {
    let (st, d) = launcher("no-game");
    let g = st.lib.lock().unwrap().installed["emu"].clone();
    let p = profile::installed_file(&g).unwrap().profile;
    p.prepare(&d.join("emu"), None).unwrap();
    let text = std::fs::read_to_string(d.join("emu/recompdata/emu.ini")).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert!(!text.contains("Slot1"), "{text}");
    assert!(text.contains("Plain"), "{text}");
}

/// The launcher with one.iso added, and that game.
fn with_one(name: &str) -> (App, PathBuf, GamePick) {
    let (st, d) = launcher(name);
    add_player_games(&st, "emu", &[picked(d.join("one.iso")), picked(d.join("two.iso"))]).unwrap();
    let pick = game_of(&st, &games::full("emu", &added(&st)[0].id)).unwrap();
    (st, d, pick)
}

#[test]
fn an_added_game_gets_its_file_with_easy_setup_skipped() {
    let (_, d, pick) = with_one("skipped");
    let args = picked_game_args(&pick.game, &pick.g, None, Path::new("emu"), true);
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(args, ["-e".to_string(), d.join("one.iso").display().to_string()]);
}

#[test]
fn an_added_game_is_never_picked_in_a_menu() {
    let (_, d, pick) = with_one("no-menu");
    let _ = std::fs::remove_dir_all(&d);
    assert!(!picked_in_menu(&pick.all, &pick.game, true));
}

#[test]
fn with_easy_setup_skipped_every_games_saves_are_looked_at() {
    let (_, d, pick) = with_one("any-save");
    let _ = std::fs::remove_dir_all(&d);
    assert!(any_save_may_change(&pick.all, &pick.game, true));
    assert!(!any_save_may_change(&pick.all, &pick.game, false));
}

#[test]
fn what_play_notes_for_a_report_doesnt_name_the_players_file() {
    let (st, d, pick) = with_one("note");
    let args = vec!["-e".to_string(), d.join("one.iso").display().to_string()];
    note_run(&st, "emu", &pick.g, Path::new("emu.exe"), &args, Path::new("emu"), None, false);
    let run = last_run(&st.dir, "emu").unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert!(run.contains("Options: -e (the player's file)"), "{run}");
    assert!(!run.contains("one.iso"), "{run}");
}

#[test]
fn a_reports_logs_dont_name_the_players_file() {
    let (st, d, _) = with_one("logs");
    let text = format!("Booting {}", d.join("one.iso").display());
    let mut form = vec![("name[]".to_string(), "one.iso.log".to_string()), ("text[]".to_string(), text)];
    hide_in_logs(&st, "emu", &mut form);
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(form[0].1, "(the player's file).log");
    assert_eq!(form[1].1, "Booting (the player's file)");
}

#[test]
fn a_wrong_info_report_names_the_program_not_the_added_game() {
    let (st, d, pick) = with_one("info");
    let form = wrong_info_form(&st, &games::full("emu", &pick.game.id), "art", "", "").unwrap();
    let _ = std::fs::remove_dir_all(&d);
    let message = &form.iter().find(|(k, _)| k == "message").unwrap().1;
    assert!(message.contains("Game: Emu ("), "{message}");
}

#[tokio::test]
async fn a_problem_report_about_an_added_game_doesnt_name_the_players_file() {
    let (st, d, pick) = with_one("problem");
    std::fs::create_dir_all(st.dir.join("cache/runs")).unwrap();
    std::fs::write(st.dir.join("cache/runs/emu.txt"), format!("Booting {}", d.join("one.iso").display())).unwrap();
    let id = games::full("emu", &pick.game.id);
    let form = problem_form(&st, "bug", "Playing a game", None, "It stops at the title screen.", None, false, Some(id)).await.unwrap();
    let _ = std::fs::remove_dir_all(&d);
    let sent = form.iter().map(|(_, v)| v.as_str()).collect::<Vec<_>>().join("\n");
    assert!(sent.contains("Game: Emu ("), "{sent}");
    assert!(sent.contains("Booting (the player's file)"), "{sent}");
    assert!(!sent.contains("one.iso"), "{sent}");
}

/// The launcher with more files beside the two, all in the player's ROM folder and looked through.
fn scanned(name: &str, files: &[&str]) -> (App, PathBuf) {
    let (st, d) = launcher(name);
    for file in files {
        std::fs::create_dir_all(d.join(file).parent().unwrap()).unwrap();
        std::fs::write(d.join(file), file).unwrap();
    }
    st.lib.lock().unwrap().settings.rom_dirs = vec![d.clone()];
    scan_folders(&st);
    (st, d)
}

fn names(list: &[FoundGame]) -> Vec<&str> {
    list.iter().map(|x| x.name.as_str()).collect()
}

#[test]
fn the_players_rom_folders_give_the_games_by_name() {
    let (st, d) = scanned("look", &["more/five.iso"]);
    let list = look_for_games(&st, "emu", None).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(names(&list), ["five", "one", "two"]);
}

#[test]
fn a_game_of_an_unknown_console_comes_last() {
    let (st, d) = scanned("look-unknown", &["psp/zebra.iso"]);
    let list = look_for_games(&st, "emu", None).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(names(&list), ["zebra", "one", "two"]);
}

#[test]
fn the_plugin_says_which_consoles_games_are_listed() {
    let (st, d) = scanned("look-consoles", &["psp/koi.iso", "ps2/marble.iso"]);
    let by = plugin_games::AddedBy { kind: Some("emulator".into()), consoles: vec!["psp".into()], ..Default::default() };
    st.lib.lock().unwrap().installed.get_mut("emu").unwrap().added_by = Some(by);
    let list = look_for_games(&st, "emu", None).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(names(&list), ["koi", "one", "two"]);
}

#[test]
fn a_game_thats_in_the_library_is_marked_in_the_list() {
    let (st, d) = scanned("look-have", &[]);
    add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap();
    let list = look_for_games(&st, "emu", None).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(list.iter().map(|x| x.have).collect::<Vec<_>>(), [true, false]);
}

#[test]
fn a_game_on_several_discs_is_one_tile_without_the_discs_number() {
    let (st, d) = scanned("look-discs", &["koi (Disc 1).iso", "koi (Disc 2).iso"]);
    let list = look_for_games(&st, "emu", None).unwrap();
    let koi = &list[0];
    add_player_games(&st, "emu", &[PickedGame { file: koi.file.clone(), name: koi.name.clone() }]).unwrap();
    let again = look_for_games(&st, "emu", None).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(names(&list), ["koi", "one", "two"]);
    assert_eq!((added(&st)[0].name.as_str(), added(&st)[0].file.clone()), ("koi", d.join("koi (Disc 1).iso")));
    assert!(again[0].have);
}

#[test]
fn disc_2_picked_by_hand_is_disc_2() {
    let (st, d) = scanned("pick-disc", &["koi (Disc 1).iso", "koi (Disc 2).iso"]);
    let list = look_for_games(&st, "emu", Some(d.join("koi (Disc 2).iso"))).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!((names(&list), list[0].file.clone()), (vec!["koi (Disc 2)"], d.join("koi (Disc 2).iso")));
}

/// A store game with the fields every entry in the catalog has.
fn store_game() -> Value {
    json!({
        "id": "one-recomp", "name": "One Recomp", "game": "one", "origin": "", "order": 10, "genre": "other",
        "repo": "someone/one-recomp", "author": "someone", "dev": "someone", "credits": "", "license": "MIT",
        "version": "1.0.0", "tag": "v1.0.0", "released": "2026-12-01", "released_at": "2026-12-01T10:00:00Z",
        "added": "2026-11-10T23:41:07Z", "first": "2026-11-09", "releases": 3, "size": "20 MB",
        "blurb": "One on PC", "description": "", "needs": "Your own copy of One", "features": [], "tags": [], "media": [],
        "support": { "sdk": "none" }, "downloads": 1, "stars": 1, "issues": 0, "icon": "", "cover": "", "hero": "", "logo": "",
        "systems": ["windows"], "assets": { "windows": "one-*.zip" },
    })
}

#[test]
fn a_recomp_never_gets_a_file_that_only_add_games_lists() {
    let (st, d) = scanned("recomps", &[]);
    let found = scan_folders(&st);
    let _ = std::fs::remove_dir_all(&d);
    let l = st.lib.lock().unwrap();
    assert_eq!((found.len(), l.roms.len(), l.other_files.len()), (0, 0, 2));
    let cat = json!({ "apps": [store_game()] });
    let any = |_: &Value, _: &roms::RomFile| true;
    assert!(roms::match_catalog(&cat, &l.roms, &any).is_empty());
    // It would be taken for that game's copy otherwise.
    assert!(!roms::match_catalog(&cat, &l.other_files, &any).is_empty());
}

#[test]
fn a_library_from_before_the_second_list_still_opens() {
    let old: Library = serde_json::from_value(json!({ "roms": [] })).unwrap();
    assert!(old.other_files.is_empty());
}

#[test]
fn looking_at_one_file_the_program_cant_open_says_so() {
    let (st, d) = launcher("look-type");
    let said = why(look_for_games(&st, "emu", Some(d.join("notes.txt"))));
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(said, "Emu can't open this kind of file: notes.txt");
}
