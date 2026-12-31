//! What Play starts for a game whose developer doesn't say what starts it (own_program), and what a
//! shortcut straight to it runs (direct_start): a download that's only an installer is never run,
//! and a game set up by an earlier launcher's installer support still starts.

use super::*;

const INSTALLER: &str = "This release is an installer. Run its setup from Open Its Folder, then choose the game's program with Set Game Executable.";

fn folder(tag: &str, files: &[&str]) -> PathBuf {
    let d = std::env::temp_dir().join(format!("rl-play-program-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    for f in files {
        let p = d.join("game").join(f);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, b"MZ").unwrap();
    }
    d
}

/// A game in the Library, its program picked by the launcher's current rules.
fn game(d: &Path, exe: Option<PathBuf>) -> Installed {
    Installed { id: "hopper".into(), name: "Hopper".into(), path: d.join("game"), exe, exe_rules: install::EXE_RULES, setup_checked: true, ..Default::default() }
}

/// A program the PC runs by itself: a Windows one on Windows, a native one on Linux and Mac.
const NATIVE: &str = if cfg!(windows) { "hopper.exe" } else { "hopper" };

fn refusal(r: Res<PathBuf>) -> String {
    match r {
        Err(Error::Msg(m)) => m,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

#[test]
fn a_download_thats_only_a_setup_program_is_not_run() {
    let d = folder("setup-exe", &["Hopper-Setup.exe"]);
    let g = game(&d, None);
    assert_eq!(refusal(own_program(&g)), INSTALLER);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_download_thats_only_a_windows_installer_package_is_not_run() {
    let d = folder("msi", &["Hopper_1.2_x64_en-US.msi"]);
    let g = game(&d, None);
    assert_eq!(refusal(own_program(&g)), INSTALLER);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_setup_the_launcher_left_as_the_program_is_not_run() {
    let d = folder("setup-picked", &["Hopper-Setup.exe"]);
    let g = game(&d, Some(PathBuf::from("Hopper-Setup.exe")));
    assert_eq!(refusal(own_program(&g)), INSTALLER);
    let _ = std::fs::remove_dir_all(&d);
}

/// The player picked it themselves with Set Game Executable: a program named like a setup is theirs
/// to start (some recomps' real program has a name like that).
#[test]
fn a_program_named_like_a_setup_the_player_picked_starts() {
    let d = folder("setup-player-picked", &["Hopper-Setup.exe"]);
    let g = Installed { exe_rules: u8::MAX, ..game(&d, Some(PathBuf::from("Hopper-Setup.exe"))) };
    assert_eq!(own_program(&g).unwrap(), PathBuf::from("Hopper-Setup.exe"));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_shortcut_to_a_download_thats_only_an_installer_goes_through_the_launcher() {
    let d = folder("setup-shortcut", &["Hopper-Setup.exe"]);
    let g = game(&d, None);
    let mut lib = Library::default();
    lib.installed.insert(g.id.clone(), g.clone());
    let st = tests::app_in(&d, lib);
    assert!(direct_start(&st, "hopper", &g).is_none());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_portable_game_with_a_setup_beside_it_starts_its_program() {
    let d = folder("beside", &["hopper.exe", "Hopper-Setup.exe"]);
    let g = game(&d, Some(PathBuf::from("hopper.exe")));
    assert_eq!(own_program(&g).unwrap(), PathBuf::from("hopper.exe"));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_game_with_no_program_found_and_no_installer_asks_the_player() {
    let d = folder("nothing", &["readme.txt"]);
    let g = game(&d, None);
    assert!(refusal(own_program(&g)).starts_with("PICK_EXE|"));
    let _ = std::fs::remove_dir_all(&d);
}

/// Set up by an earlier launcher that ran its installer: the program it found where the installer
/// put the game (an absolute path), with only the installer left in the game's folder.
#[test]
fn a_game_an_earlier_installer_put_elsewhere_still_starts() {
    let d = folder("installed-elsewhere", &["Hopper-Setup.exe"]);
    let elsewhere = d.join("Program Files").join("Hopper").join(NATIVE);
    std::fs::create_dir_all(elsewhere.parent().unwrap()).unwrap();
    std::fs::write(&elsewhere, b"MZ").unwrap();
    let g = game(&d, Some(elsewhere.clone()));
    assert_eq!(own_program(&g).unwrap(), elsewhere);
    // Play joins it to the game's folder, which leaves an absolute path as it is.
    assert_eq!(g.path.join(own_program(&g).unwrap()), elsewhere);
    let mut lib = Library::default();
    lib.installed.insert(g.id.clone(), g.clone());
    let st = tests::app_in(&d, lib);
    assert_eq!(direct_start(&st, "hopper", &g).map(|(exe, _)| exe), Some(elsewhere));
    let _ = std::fs::remove_dir_all(&d);
}

/// A managed game builds on the player's PC with the program it ships (LostOdysseyRecomp's way),
/// declared as `prepare` and `start` in its recomplauncher.json: that program runs, even named
/// like a setup. The rule for downloads that are only an installer is for games the launcher picks
/// the program of.
#[test]
fn a_managed_games_own_program_runs_even_named_like_a_setup() {
    // Its program for this PC: a Windows one never starts straight from a shortcut on Linux.
    let own = if cfg!(windows) { "Hopper-Setup.exe" } else { "Hopper-Setup" };
    let d = folder("managed", &["Hopper-Setup.exe", own]);
    let manifest = serde_json::json!({
        "format": 1,
        "prepare": { "program": [own], "args": ["--prepare"] },
        "start": { "program": [own], "args": ["--play"] }
    });
    std::fs::write(d.join("game").join("recomplauncher.json"), manifest.to_string()).unwrap();
    // Its prepare step has run for this release, as Play would have it before starting.
    let g = Installed { proton: true, tag: "v1".into(), set_up: "v1".into(), ..game(&d, None) };
    assert_eq!(refusal(own_program(&g)), INSTALLER);
    let mut lib = Library::default();
    lib.installed.insert(g.id.clone(), g.clone());
    let st = tests::app_in(&d, lib);
    let (exe, args) = direct_start(&st, "hopper", &g).expect("its own start");
    assert_eq!(exe, d.join("game").join(own));
    assert_eq!(args, vec!["--play".to_string()]);
    let _ = std::fs::remove_dir_all(&d);
}

/// A listing that's only an installer: the player runs its setup themselves, then picks the game it
/// installed (outside the game's folder) with Set Game Executable. Play starts that program from
/// then on, and the launcher never picks again over it.
#[test]
fn a_program_the_player_picks_outside_the_folder_starts_with_play() {
    let d = folder("picked-outside", &["Hopper-Setup.exe"]);
    let installed = d.join("Program Files").join("Hopper").join("hopper.exe");
    std::fs::create_dir_all(installed.parent().unwrap()).unwrap();
    std::fs::write(&installed, b"MZ").unwrap();
    let g = game(&d, None);
    let mut lib = Library::default();
    lib.installed.insert(g.id.clone(), g.clone());
    let st = tests::app_in(&d, lib);
    assert_eq!(refusal(own_program(&g)), INSTALLER);
    let picked = set_program(&st, "hopper", &installed.to_string_lossy()).unwrap();
    assert_eq!((picked.exe.clone(), picked.exe_rules), (Some(installed.clone()), u8::MAX));
    assert_eq!(own_program(&picked).unwrap(), installed);
    repick::look_again(&st, "hopper", &picked);
    let kept = st.lib.lock().unwrap().installed.get("hopper").and_then(|r| r.exe.clone());
    assert_eq!(kept, Some(installed));
    let _ = std::fs::remove_dir_all(&d);
}

/// A console's own program file (an eboot.bin, say) or any other data: bytes no Mac program starts
/// with, with the zeros text never has.
#[cfg(target_os = "macos")]
const DATA: &[u8] = b"\x4f\x15\x3d\x1d\x00\x01\x01\x12\x00\x00\x00\x00not a program";

/// A Mac starts data through the shell, which closes with code 126, so the pick is refused.
#[cfg(target_os = "macos")]
#[test]
fn a_data_file_cant_be_picked_as_the_program() {
    let d = folder("data-picked", &["hopper.exe"]);
    let data = d.join("dump").join("eboot.bin");
    std::fs::create_dir_all(data.parent().unwrap()).unwrap();
    std::fs::write(&data, DATA).unwrap();
    let mut lib = Library::default();
    lib.installed.insert("hopper".into(), game(&d, Some(PathBuf::from("hopper.exe"))));
    let st = tests::app_in(&d, lib);
    let why = set_program(&st, "hopper", &data.to_string_lossy()).unwrap_err().to_string();
    assert_eq!(why, NOT_A_PROGRAM_MAC);
    let kept = st.lib.lock().unwrap().installed["hopper"].exe.clone();
    assert_eq!(kept, Some(PathBuf::from("hopper.exe")));
    let _ = std::fs::remove_dir_all(&d);
}

/// One picked with an older launcher, in the game's folder or outside it: let go at the next Play,
/// so the launcher picks again or asks.
#[cfg(target_os = "macos")]
#[test]
fn a_data_file_picked_before_is_let_go() {
    for (tag, rel) in [("inside", "game/eboot.bin"), ("outside", "dump/eboot.bin")] {
        let d = folder(&format!("data-old-{tag}"), &["readme.txt"]);
        let data = d.join(rel);
        std::fs::create_dir_all(data.parent().unwrap()).unwrap();
        std::fs::write(&data, DATA).unwrap();
        let exe = data.strip_prefix(d.join("game")).map(Path::to_path_buf).unwrap_or(data.clone());
        let g = Installed { exe_rules: u8::MAX, ..game(&d, Some(exe)) };
        let mut lib = Library::default();
        lib.installed.insert(g.id.clone(), g.clone());
        let st = tests::app_in(&d, lib);
        repick::look_again(&st, "hopper", &g);
        assert_eq!(st.lib.lock().unwrap().installed["hopper"].exe, None, "{tag}");
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// The setup file's own program starts again instead of the data file picked over it.
#[cfg(target_os = "macos")]
#[test]
fn a_data_file_picked_before_doesnt_stand_in_for_the_setup_files_program() {
    let d = folder("data-over-setup", &["hopper.exe"]);
    std::fs::write(d.join("game/eboot.bin"), DATA).unwrap();
    std::fs::write(d.join("game/recomplauncher.json"), json!({ "format": 1, "start": { "program": ["hopper.exe"] } }).to_string()).unwrap();
    let g = Installed { exe_rules: u8::MAX, ..game(&d, Some(PathBuf::from("eboot.bin"))) };
    let mut lib = Library::default();
    lib.installed.insert(g.id.clone(), g.clone());
    let st = tests::app_in(&d, lib);
    assert!(player_program(&st, "hopper", &g).is_none());
    let _ = std::fs::remove_dir_all(&d);
}

/// Easy Setup skipped, and a release whose start script is all there is to play: its other program
/// is a tool, so the launcher picked none.
fn skipped_without_a_program(d: &Path) -> Installed {
    Installed { mode: library::SetupMode::Own, ..game(d, None) }
}

#[test]
fn a_script_picked_for_one_start_runs_without_a_usual_program() {
    let d = folder("once-script", &["PLAY.bat", "tools/config.exe"]);
    let g = skipped_without_a_program(&d);
    let (exe, _) = own_start(&g, true, None, Some(Path::new("PLAY.bat"))).unwrap().unwrap();
    assert_eq!(exe, g.path.join("PLAY.bat"));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn play_without_a_usual_program_says_where_to_pick_one() {
    let d = folder("once-none", &["PLAY.bat", "tools/config.exe"]);
    let why = own_start(&skipped_without_a_program(&d), true, None, None).unwrap_err().to_string();
    assert!(why.starts_with("Easy Setup is skipped for this game"));
    let _ = std::fs::remove_dir_all(&d);
}

/// A game of a recomp that carries several, told which game to play and given its file.
fn pack_game() -> games::Game {
    games::Game { id: "two".into(), name: "Two".into(), args: vec!["--play=two".into(), "--rom={input:two}".into()], ..Default::default() }
}

/// The options Play adds for that game, on the road the Library gives it.
fn pack_args(d: &Path, g: &Installed) -> Vec<String> {
    let mut lib = Library::default();
    lib.installed.insert(g.id.clone(), g.clone());
    let st = tests::app_in(d, lib);
    let road = own_road(&st, &g.id, g).is_some();
    picked_game_args(&pack_game(), g, None, &g.path.join("hopper.exe"), road)
}

/// Easy Setup skipped: the recomp's own launcher picks the game, so none of its options go, not
/// even the one that names the game.
#[test]
fn with_easy_setup_skipped_a_packs_game_gets_none_of_its_options() {
    let d = folder("pack-skipped", &["hopper.exe"]);
    let g = Installed { mode: library::SetupMode::Own, ..game(&d, Some(PathBuf::from("hopper.exe"))) };
    assert!(pack_args(&d, &g).is_empty());
    let _ = std::fs::remove_dir_all(&d);
}

/// With Easy Setup on, its options go, less the one whose file isn't chosen yet.
#[test]
fn with_easy_setup_on_a_packs_game_gets_its_options() {
    let d = folder("pack-easy", &["hopper.exe"]);
    let g = game(&d, Some(PathBuf::from("hopper.exe")));
    assert_eq!(pack_args(&d, &g), ["--play=two"]);
    let _ = std::fs::remove_dir_all(&d);
}

/// A release with several games whose setup file has no Easy Setup (nothing to pick): told which
/// game to play, unless the player picked a program of their own.
fn pack_folder(tag: &str) -> PathBuf {
    let d = folder(tag, &["hopper.exe", "mine.exe"]);
    let games = json!([
        { "id": "one", "name": "One", "args": ["--play=one"] },
        { "id": "two", "name": "Two", "args": ["--play=two"] },
    ]);
    let manifest = json!({ "format": 1, "start": { "program": ["hopper.exe"] }, "games": games });
    std::fs::write(d.join("game/recomplauncher.json"), manifest.to_string()).unwrap();
    d
}

fn app_with(d: &Path, g: &Installed) -> App {
    let mut lib = Library::default();
    lib.installed.insert(g.id.clone(), g.clone());
    tests::app_in(d, lib)
}

/// The program the player picked starts as it is: no game's options, and its games say they're
/// picked in its own menu (the Library reads `own`).
#[test]
fn a_program_the_player_picked_for_a_pack_gets_no_games_options() {
    let d = pack_folder("pack-picked");
    let g = Installed { exe_rules: u8::MAX, ..game(&d, Some(PathBuf::from("mine.exe"))) };
    let st = app_with(&d, &g);
    let set = game_set(&st, &g.id, &g).unwrap();
    assert!(set.own);
    let road = own_road(&st, &g.id, &g).is_some();
    assert!(picked_game_args(&set.games[1], &g, None, &g.path.join("mine.exe"), road).is_empty());
    let _ = std::fs::remove_dir_all(&d);
}

/// Started by a Windows script through Proton: its options name the player's files as start.args do.
#[cfg(not(windows))]
#[test]
fn a_packs_game_behind_a_windows_script_gets_windows_paths() {
    let d = pack_folder("pack-script");
    let g = game(&d, Some(PathBuf::from("hopper.bat")));
    let mut p: profile::Profile = serde_json::from_str(r#"{"format":1,"start":{"program":["hopper.bat"]}}"#).unwrap();
    p.input_paths.insert("two".into(), PathBuf::from("/roms/two.iso"));
    let args = picked_game_args(&pack_game(), &g, Some(&p), &g.path.join("hopper.bat"), false);
    assert_eq!(args, ["--play=two", r"--rom=Z:\roms\two.iso"]);
    let _ = std::fs::remove_dir_all(&d);
}

/// Its own program: the game picked is the one it's told to play.
#[test]
fn a_packs_own_program_is_told_which_game_to_play() {
    let d = pack_folder("pack-own");
    let g = game(&d, Some(PathBuf::from("hopper.exe")));
    let st = app_with(&d, &g);
    let set = game_set(&st, &g.id, &g).unwrap();
    assert!(!set.own);
    let road = own_road(&st, &g.id, &g).is_some();
    assert_eq!(picked_game_args(&set.games[1], &g, None, &g.path.join("hopper.exe"), road), ["--play=two"]);
    let _ = std::fs::remove_dir_all(&d);
}

/// What a shortcut straight to Hopper runs, with these launch options.
fn shortcut_with(tag: &str, options: &str) -> Option<Vec<String>> {
    let d = folder(tag, &[NATIVE]);
    let g = Installed { args: options.into(), ..game(&d, Some(PathBuf::from(NATIVE))) };
    let args = straight_to(&d, &g).map(|(_, args)| args);
    let _ = std::fs::remove_dir_all(&d);
    args
}

fn straight_to(d: &Path, g: &Installed) -> Option<(PathBuf, Vec<String>)> {
    direct_start(&app_with(d, g), &g.id, g)
}

/// A Windows program on Linux starts through Proton, which only the launcher does. On Windows
/// it's the PC's own.
#[test]
fn a_shortcut_to_a_windows_build_on_linux_goes_through_the_launcher() {
    let d = folder("shortcut-windows-build", &["hopper.exe"]);
    let g = Installed { proton: true, ..game(&d, Some(PathBuf::from("hopper.exe"))) };
    let straight = cfg!(windows).then(|| (d.join("game").join("hopper.exe"), vec![]));
    assert_eq!(straight_to(&d, &g), straight);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_shortcut_to_a_windows_script_on_linux_goes_through_the_launcher() {
    let d = folder("shortcut-windows-script", &["Play.BAT"]);
    let g = Installed { proton: true, ..game(&d, Some(PathBuf::from("Play.BAT"))) };
    assert_eq!(straight_to(&d, &g).is_some(), cfg!(windows));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_shortcut_to_a_native_build_starts_it_straight_away() {
    let d = folder("shortcut-native", &[NATIVE]);
    let g = game(&d, Some(PathBuf::from(NATIVE)));
    assert_eq!(straight_to(&d, &g), Some((d.join("game").join(NATIVE), vec![])));
    let _ = std::fs::remove_dir_all(&d);
}

#[cfg(unix)]
#[test]
fn a_shortcut_to_a_start_script_starts_it_straight_away() {
    let d = folder("shortcut-script", &["play.sh"]);
    let g = game(&d, Some(PathBuf::from("play.sh")));
    assert_eq!(straight_to(&d, &g), Some((d.join("game").join("play.sh"), vec![])));
    let _ = std::fs::remove_dir_all(&d);
}

/// The Windows program the player picked themselves goes through Proton too, whatever build the
/// launcher installed.
#[test]
fn a_shortcut_to_a_windows_program_the_player_picked_goes_through_the_launcher() {
    let d = folder("shortcut-picked-windows", &["hopper.exe", "mine.exe"]);
    let g = Installed { exe_rules: u8::MAX, mode: library::SetupMode::Own, ..game(&d, Some(PathBuf::from("mine.exe"))) };
    assert_eq!(straight_to(&d, &g).is_some(), cfg!(windows));
    let _ = std::fs::remove_dir_all(&d);
}

/// A project whose release has both programs: the shortcut follows the build the player has now.
#[cfg(unix)]
#[test]
fn a_shortcut_follows_the_build_the_player_switched_to() {
    let d = folder("shortcut-switched", &["hopper.exe", "hopper"]);
    let manifest = json!({ "format": 1, "start": { "program": ["hopper.exe", "hopper"] } });
    std::fs::write(d.join("game/recomplauncher.json"), manifest.to_string()).unwrap();
    let windows = Installed { proton: true, ..game(&d, None) };
    assert_eq!(straight_to(&d, &windows), None);
    let native = Installed { proton: false, ..windows };
    assert_eq!(straight_to(&d, &native), Some((d.join("game/hopper"), vec![])));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_shortcut_carries_launch_options_that_are_only_arguments() {
    assert_eq!(shortcut_with("shortcut-args", "%command% --fullscreen"), Some(vec!["--fullscreen".to_string()]));
}

#[test]
fn a_shortcut_to_a_game_with_a_wrapper_goes_through_the_launcher() {
    assert_eq!(shortcut_with("shortcut-wrapper", "gamemoderun %command% --fullscreen"), None);
}

#[test]
fn a_shortcut_to_a_game_with_variables_goes_through_the_launcher() {
    assert_eq!(shortcut_with("shortcut-env", "PROTON_LOG=1 %command% --fullscreen"), None);
}

/// What the player is told when the program before %command% doesn't start, for a game named Hopper.
fn wrapper_refusal(wrapper: &str, folder: &Path, e: Option<std::io::Error>) -> String {
    let mut cmd = wrap_command(tokio::process::Command::new("hopper"), &[wrapper.to_string()]);
    cmd.current_dir(folder);
    let e = e.unwrap_or_else(|| std::process::Command::new(wrapper).current_dir(folder).spawn().unwrap_err());
    wrapper_error(&e, cmd.as_std()).to_string()
}

#[test]
fn a_missing_wrapper_is_named_instead_of_the_game() {
    let d = folder("wrapper-missing", &["hopper.exe"]);
    assert_eq!(wrapper_refusal("rl-no-such-wrapper", &d, None), "WRAPPER_MISSING|rl-no-such-wrapper");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_wrapper_missing_from_the_folder_it_names_is_named_too() {
    let d = folder("wrapper-path-missing", &["hopper.exe"]);
    let wrapper = d.join("tools").join("wrap").to_string_lossy().to_string();
    assert_eq!(wrapper_refusal(&wrapper, &d, None), format!("WRAPPER_MISSING|{wrapper}"));
    let _ = std::fs::remove_dir_all(&d);
}

/// The script is there and what its first line runs isn't: installing the wrapper wouldn't help.
#[cfg(unix)]
#[test]
fn a_wrapper_script_that_is_there_is_not_called_missing() {
    use std::os::unix::fs::PermissionsExt;
    let d = folder("wrapper-script", &["hopper"]);
    let script = d.join("wrap");
    std::fs::write(&script, "#!/rl/no/such/shell\n").unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let wrapper = script.to_string_lossy().to_string();
    assert!(wrapper_refusal(&wrapper, &d, None).starts_with(&format!("WRAPPER_FAILED|{wrapper}|")));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_wrapper_windows_security_blocked_is_named_instead_of_the_game() {
    let blocked = std::io::Error::from_raw_os_error(225);
    assert_eq!(wrapper_refusal("wrap.exe", Path::new("."), Some(blocked)), "WRAPPER_BLOCKED|wrap.exe");
}

#[cfg(windows)]
#[test]
fn a_wrapper_smart_app_control_blocked_is_named_instead_of_the_game() {
    let blocked = std::io::Error::from_raw_os_error(4551);
    assert_eq!(wrapper_refusal("wrap.exe", Path::new("."), Some(blocked)), "WRAPPER_UNSIGNED|wrap.exe");
}

/// A pack's entry: its own `args` and `saves` when given.
fn entry(id: &str, args: &[&str], saves: &[&str]) -> games::Game {
    let args = args.iter().map(|a| a.to_string()).collect();
    let saves = saves.iter().map(|s| s.to_string()).collect();
    games::Game { id: id.into(), name: id.into(), args, saves, ..Default::default() }
}

#[test]
fn a_packs_game_is_picked_in_its_menu_with_easy_setup_skipped() {
    let all = vec![entry("one", &["--game=one"], &[]), entry("two", &["--game=two"], &[])];
    assert!(picked_in_menu(&all, &all[0], true));
}

#[test]
fn a_packs_game_with_its_options_is_not_picked_in_a_menu() {
    let all = vec![entry("one", &["--game=one"], &[]), entry("two", &["--game=two"], &[])];
    assert!(!picked_in_menu(&all, &all[0], false));
}

#[test]
fn a_packs_game_without_args_is_picked_in_its_menu() {
    let all = vec![entry("one", &[], &[]), entry("two", &["--game=two"], &[])];
    assert!(picked_in_menu(&all, &all[0], false));
}

#[test]
fn one_game_in_editions_is_never_picked_in_a_menu() {
    let mut ps4 = entry("ps4", &[], &[]);
    ps4.edition_of = "switch".into();
    let all = vec![entry("switch", &[], &[]), ps4];
    assert!(!picked_in_menu(&all, &all[0], true));
}

#[test]
fn a_menu_start_copies_every_packs_games_saves() {
    let all = vec![entry("one", &[], &["{data}/one"]), entry("two", &[], &["{data}/two"]), entry("three", &[], &[])];
    assert_eq!(session_saves("pack", &all, Some(&all[0]), true), ["pack--one", "pack--two", "pack"]);
}

#[test]
fn a_start_with_the_games_options_copies_only_its_saves() {
    let all = vec![entry("one", &["--game=one"], &["{data}/one"]), entry("two", &["--game=two"], &["{data}/two"])];
    assert_eq!(session_saves("pack", &all, Some(&all[1]), false), ["pack--two"]);
}

#[test]
fn a_menu_start_counts_its_time_for_the_release_only() {
    let mut g = Installed::default();
    record_session(&mut g, None, 1000, 7200, 8200);
    assert_eq!(g.played_secs, 7200);
    assert_eq!(g.sessions, vec![[1000, 7200]]);
    assert!(g.games.is_empty());
}

#[test]
fn a_start_with_the_games_options_counts_its_time_for_that_game_too() {
    let mut g = Installed::default();
    record_session(&mut g, Some("two"), 1000, 7200, 8200);
    assert_eq!(g.played_secs, 7200);
    assert_eq!(g.games["two"].played_secs, 7200);
}

#[test]
fn a_recomp_and_its_game_get_the_same_session() {
    let mut g = Installed::default();
    record_session(&mut g, Some("two"), 1000, 7200, 8200);
    let game = &g.games["two"];
    assert_eq!((g.played_secs, g.last_played, g.sessions.as_slice()), (7200, 8200, &[[1000, 7200]][..]));
    assert_eq!((game.played_secs, game.last_played, game.sessions.as_slice()), (7200, 8200, &[[1000, 7200]][..]));
}

#[test]
fn a_session_marks_open_only_the_saves_not_marked_already() {
    let ids = vec!["pack--one".to_string(), "pack--two".to_string(), "pack".to_string()];
    let marks = marks_to_set(&ids, |s| s == "pack--two");
    assert_eq!(marks, ["pack--one", "pack"]);
}

#[test]
fn a_packs_save_is_in_play_while_its_release_runs() {
    let d = pack_folder("pack-running");
    let g = game(&d, Some(PathBuf::from("hopper.exe")));
    let st = app_with(&d, &g);
    assert!(!save_in_play(&st, "hopper--two"));
    let (tx, _rx) = tokio::sync::oneshot::channel();
    st.running.lock().unwrap().insert("hopper".into(), tx);
    assert!(save_in_play(&st, "hopper--two"));
    let _ = std::fs::remove_dir_all(&d);
}

/// What a new shortcut to Hopper starts by itself, with these settings (None: the launcher does).
fn new_shortcut_starts(tag: &str, ui: Value) -> Option<String> {
    let d = folder(tag, &[NATIVE]);
    let g = game(&d, Some(PathBuf::from(NATIVE)));
    let st = app_with(&d, &g);
    st.lib.lock().unwrap().settings.ui = ui;
    let program = shortcut_program(&st, "hopper", &g).map(|(exe, _)| exe);
    let _ = std::fs::remove_dir_all(&d);
    program.map(|exe| exe.file_name().unwrap().to_string_lossy().into_owned())
}

#[test]
fn a_new_shortcut_goes_through_the_launcher_by_default() {
    assert_eq!(new_shortcut_starts("shortcut-default", json!({})), None);
}

#[test]
fn a_new_shortcut_starts_the_game_directly_when_the_player_chose_that() {
    assert_eq!(new_shortcut_starts("shortcut-direct", json!({ "shortcut_direct": true })), Some(NATIVE.into()));
}

/// An unpacked AppImage whose start script breaks on a space in its folder's path (appdir_link).
#[cfg(target_os = "linux")]
#[test]
fn a_direct_shortcut_goes_through_the_launcher_when_the_game_needs_a_link() {
    let d = folder("shortcut link", &["AppRun"]);
    let g = game(&d, Some(PathBuf::from("AppRun")));
    let st = app_with(&d, &g);
    st.lib.lock().unwrap().settings.ui = json!({ "shortcut_direct": true });
    std::fs::write(d.join("game/AppRun"), "#!/bin/sh\nexec \"$APPDIR/hopper\"\n").unwrap();
    assert!(shortcut_program(&st, "hopper", &g).is_some(), "quoted: it starts by itself");
    std::fs::write(d.join("game/AppRun"), "#!/bin/sh\nexec $APPDIR/hopper\n").unwrap();
    assert!(shortcut_program(&st, "hopper", &g).is_none(), "not quoted: only the launcher starts it");
    let _ = std::fs::remove_dir_all(&d);
}

/// The program found for a recomp whose own name says nothing about its game, which only the
/// catalog names. `rules`: the ones that left it without a program.
fn found_by_its_games_name(tag: &str, rules: u8) -> Option<PathBuf> {
    let d = folder(tag, &["HarborRacer.exe", "gfxhost.exe"]);
    std::fs::create_dir_all(d.join("cache")).unwrap();
    let list = json!({ "apps": [{ "id": "hopper", "name": "Hopper", "repo": "me/hopper", "game": "Harbor Racer" }] });
    std::fs::write(d.join("cache/pc-catalog.json"), list.to_string()).unwrap();
    let g = Installed { proton: true, setup_checked: true, exe_rules: rules, ..game(&d, None) };
    let mut lib = Library::default();
    lib.installed.insert(g.id.clone(), g.clone());
    let st = tests::app_in(&d, lib);
    repick::look_again(&st, "hopper", &g);
    let found = st.lib.lock().unwrap().installed["hopper"].exe.clone();
    let _ = std::fs::remove_dir_all(&d);
    found
}

/// Install knew the game's name, and so does every look after it.
#[test]
fn the_program_named_for_the_game_is_found_after_use_default() {
    assert_eq!(found_by_its_games_name("game-name", 0), Some(PathBuf::from("HarborRacer.exe")));
}

#[test]
fn a_game_the_rules_before_24_left_without_a_program_is_looked_at_again() {
    assert_eq!(found_by_its_games_name("game-name-23", 23), Some(PathBuf::from("HarborRacer.exe")));
}
