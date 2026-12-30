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
    lib.installed.insert("emu".into(), Installed { id: "emu".into(), name: "Emu".into(), path: d.join("emu"), ..Default::default() });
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
    let mut p = profile::release_profile(&d.join("emu")).unwrap().profile;
    games::scope(&mut p, &pick.game, &pick.all);
    p.prepare(&d.join("emu"), None).unwrap();
    let text = std::fs::read_to_string(d.join("emu/recompdata/emu.ini")).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert!(text.contains(&format!("{}.card", pick.game.id)), "{text}");
}

#[test]
fn with_no_game_played_a_value_for_one_is_left_out() {
    let (_st, d) = launcher("no-game");
    let p = profile::release_profile(&d.join("emu")).unwrap().profile;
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

#[test]
fn a_folder_gives_the_files_the_program_opens_by_name() {
    let (st, d) = launcher("look");
    std::fs::create_dir_all(d.join("more")).unwrap();
    std::fs::write(d.join("more/five.iso"), "five").unwrap();
    let found = look_for_games(&st, "emu", d.clone()).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(found.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["five", "one", "two"]);
}

#[test]
fn a_game_thats_in_the_library_is_marked_in_the_folders_list() {
    let (st, d) = launcher("look-have");
    add_player_games(&st, "emu", &[picked(d.join("one.iso"))]).unwrap();
    let found = look_for_games(&st, "emu", d.clone()).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(found.iter().map(|x| x.have).collect::<Vec<_>>(), [true, false]);
}

#[test]
fn looking_at_one_file_the_program_cant_open_says_so() {
    let (st, d) = launcher("look-type");
    let said = why(look_for_games(&st, "emu", d.join("notes.txt")));
    let _ = std::fs::remove_dir_all(&d);
    assert_eq!(said, "Emu can't open this kind of file: notes.txt");
}
