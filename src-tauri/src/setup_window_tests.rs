//! Easy Setup's window: what's picked in it waits until a setup with it works, and nothing else
//! of the game changes before then.

use super::*;
use std::path::PathBuf;

/// An app with one game, set up from a copy. Each test has its own game
/// id: the picks waiting in windows and the running setups are shared by every test.
struct Fixture(App);

impl Fixture {
    fn new(id: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("rl-setup-window-{}-{id}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut lib = Library::default();
        let mut g = Installed { id: id.into(), name: "Hopper".into(), path: dir.join(id), tag: "v2".into(), set_up: "v2".into(), played_secs: 60, ..Default::default() };
        g.setup_inputs.insert("game".into(), PathBuf::from("/games/hopper.nup"));
        lib.installed.insert(id.into(), g);
        Self(App {
            dir,
            http: reqwest::Client::new(),
            lib: Mutex::new(lib),
            jobs: Mutex::default(),
            running: Mutex::default(),
            pids: Mutex::default(),
            started: Mutex::default(),
            download_slot: Arc::new(tokio::sync::Semaphore::new(1)),
            moving: Mutex::default(),
            uninstalling: Mutex::default(),
            overlay_open: AtomicBool::new(false),
            looked: Mutex::default(),
            headless: AtomicBool::new(false),
            saving: Default::default(),
        })
    }

    fn game(&self, id: &str) -> Installed {
        self.0.lib.lock().unwrap().installed.get(id).cloned().unwrap()
    }

    fn as_it_was(&self, id: &str) -> bool {
        let g = self.game(id);
        g.setup_inputs.get("game") == Some(&PathBuf::from("/games/hopper.nup")) && g.set_up == "v2"
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0.dir);
    }
}

#[test]
fn a_pick_in_easy_setup_waits_and_closing_the_window_drops_it() {
    let f = Fixture::new("sw-close");
    pend("sw-close", "game", Some(PathBuf::from("/games/other.nup")));
    // The library has what was set up; the window shows what it picked.
    assert!(f.as_it_was("sw-close"));
    let shown = with_pending("sw-close", f.game("sw-close"));
    assert_eq!(shown.setup_inputs["game"], PathBuf::from("/games/other.nup"));
    clear_pending("sw-close");
    assert!(f.as_it_was("sw-close"));
    assert_eq!(with_pending("sw-close", f.game("sw-close")).setup_inputs["game"], PathBuf::from("/games/hopper.nup"));
    // Play time and everything else stay as they are.
    assert_eq!(f.game("sw-close").played_secs, 60);
}

#[test]
fn a_file_cleared_in_easy_setup_is_cleared_only_in_the_window() {
    let f = Fixture::new("sw-clear");
    pend("sw-clear", "game", None);
    assert!(!with_pending("sw-clear", f.game("sw-clear")).setup_inputs.contains_key("game"));
    assert!(f.as_it_was("sw-clear"));
    clear_pending("sw-clear");
}

#[test]
fn picks_waiting_in_one_game_never_show_in_another() {
    let f = Fixture::new("sw-one");
    let _other = Fixture::new("sw-two");
    pend("sw-one", "game", Some(PathBuf::from("/games/other.nup")));
    assert_eq!(with_pending("sw-two", f.game("sw-one")).setup_inputs["game"], PathBuf::from("/games/hopper.nup"));
    clear_pending("sw-one");
}

/// A game built from the player's copy (its manifest in its folder), set up on release v2.
fn built_game(f: &Fixture, id: &str) -> Installed {
    let dir = f.0.dir.join(id);
    std::fs::create_dir_all(&dir).unwrap();
    let manifest = r#"{"format":1,"game":{"kind":"iso","label":"Your copy"},"prepare":{"program":["builder"],"version":"2","done":["{install}/built.bin"]},"start":{"program":["game"]}}"#;
    std::fs::write(dir.join("recomplauncher.json"), manifest).unwrap();
    std::fs::write(dir.join("built.bin"), b"built").unwrap();
    std::fs::write(dir.join("game"), b"x").unwrap();
    let copy = f.0.dir.join("copy.bin");
    std::fs::write(&copy, b"copy").unwrap();
    let mut g = Installed { id: id.into(), name: "Hopper".into(), path: dir, exe: Some(PathBuf::from("game")), tag: "v2".into(), set_up: "v2".into(), ..Default::default() };
    g.setup_inputs.insert("game".into(), copy);
    g
}

#[test]
fn what_starts_a_game_without_the_launcher_asks_the_same_answer_as_play() {
    let f = Fixture::new("steam-ready");
    let g = built_game(&f, "steam-ready-game");
    assert!(plays_as_set_up(&f.0, "steam-ready-game", &g, None));
    // A new release: built again first, so not ready, with its copy right there.
    let newer = Installed { tag: "v3".into(), ..g.clone() };
    assert!(!plays_as_set_up(&f.0, "steam-ready-game", &newer, None));
    // Built, and its copy gone since: it plays without it.
    std::fs::remove_file(&g.setup_inputs["game"]).unwrap();
    assert!(plays_as_set_up(&f.0, "steam-ready-game", &g, None));
    // Its build gone too: not ready.
    std::fs::remove_file(g.path.join("built.bin")).unwrap();
    assert!(!plays_as_set_up(&f.0, "steam-ready-game", &g, None));
}

/// A shortcut straight to the program skips the launcher, and with it the setup Play runs first:
/// until the game is set up, its shortcut goes through the launcher, like its Steam entry.
#[test]
fn a_shortcut_starts_a_game_straight_away_only_once_it_is_set_up() {
    let f = Fixture::new("shortcut-ready");
    let g = built_game(&f, "shortcut-ready-game");
    f.0.lib.lock().unwrap().installed.insert("shortcut-ready-game".into(), g.clone());
    assert!(direct_start(&f.0, "shortcut-ready-game", &g).is_some());
    // A new release: built again first, so the shortcut goes through the launcher.
    let newer = Installed { tag: "v3".into(), ..g.clone() };
    f.0.lib.lock().unwrap().installed.insert("shortcut-ready-game".into(), newer.clone());
    assert_eq!(direct_start(&f.0, "shortcut-ready-game", &newer), None);
}

/// Two games in one download, each read from its own file; `picked` are the files picked so far.
fn pack_game(f: &Fixture, id: &str, picked: &[&str]) -> Installed {
    let dir = f.0.dir.join(id);
    std::fs::create_dir_all(&dir).unwrap();
    let manifest = json!({
        "format": 1,
        "inputs": [
            { "id": "disc-one", "label": "One", "role": "game", "formats": [{ "type": "file" }] },
            { "id": "disc-two", "label": "Two", "role": "other", "formats": [{ "type": "file" }] },
        ],
        "start": { "program": ["game"] },
        "games": [{ "id": "one", "name": "One", "inputs": ["disc-one"] }, { "id": "two", "name": "Two", "inputs": ["disc-two"] }],
    });
    std::fs::write(dir.join("recomplauncher.json"), manifest.to_string()).unwrap();
    std::fs::write(dir.join("game"), b"x").unwrap();
    let mut g = Installed { id: id.into(), name: "Pack".into(), path: dir, exe: Some(PathBuf::from("game")), tag: "v2".into(), set_up: "v2".into(), ..Default::default() };
    for input in picked {
        let file = f.0.dir.join(input);
        std::fs::write(&file, b"disc").unwrap();
        g.setup_inputs.insert(input.to_string(), file);
    }
    f.0.lib.lock().unwrap().installed.insert(id.into(), g.clone());
    g
}

#[test]
fn a_pack_with_one_of_its_games_set_up_starts_straight_away() {
    let f = Fixture::new("shortcut-pack");
    let g = pack_game(&f, "shortcut-pack-game", &["disc-one"]);
    assert!(!plays_as_set_up(&f.0, "shortcut-pack-game", &g, None));
    assert!(direct_start(&f.0, "shortcut-pack-game", &g).is_some());
}

#[test]
fn a_pack_with_none_of_its_games_set_up_goes_through_the_launcher() {
    let f = Fixture::new("shortcut-pack-none");
    let g = pack_game(&f, "shortcut-pack-none-game", &[]);
    assert_eq!(direct_start(&f.0, "shortcut-pack-none-game", &g), None);
}

/// Every answer Play has for a game that isn't set up opens its page from a shortcut, not a window
/// that only says so.
#[test]
fn a_shortcut_knows_every_not_set_up_answer() {
    for reason in ["copy", "files", "rebuild", "build_missing", "anything else"] {
        let status = setup_state::Status { reason, ..setup_state::picked_not_set_up() };
        assert!(is_not_set_up(&not_set_up(&status).to_string()), "{reason}");
    }
}

#[test]
fn a_shortcut_that_failed_another_way_still_says_why() {
    assert!(!is_not_set_up("NEED_PYTHON|game.py"));
    assert!(!is_not_set_up("Your cloud save couldn't be put in place."));
}

#[test]
fn a_copy_picked_on_the_game_page_is_kept_and_sets_the_game_up_again() {
    let f = Fixture::new("page-pick");
    let g = built_game(&f, "page-pick-game");
    f.0.lib.lock().unwrap().installed.insert("page-pick-game".into(), g.clone());
    let other = f.0.dir.join("other.iso");
    std::fs::write(&other, b"another copy").unwrap();
    pick_file(&f.0, "page-pick-game", None, Some(other.display().to_string()), false).unwrap();
    let now = f.game("page-pick-game");
    assert_eq!(now.setup_inputs["game"], other);
    // Built from another copy: Easy Setup builds it again before it plays.
    assert!(now.set_up.is_empty());
    assert!(!plays_as_set_up(&f.0, "page-pick-game", &now, None));
}

#[test]
fn a_copy_picked_in_easy_setup_changes_nothing_until_it_is_set_up() {
    let f = Fixture::new("window-pick");
    let g = built_game(&f, "window-pick-game");
    f.0.lib.lock().unwrap().installed.insert("window-pick-game".into(), g.clone());
    let other = f.0.dir.join("other.iso");
    std::fs::write(&other, b"another copy").unwrap();
    pick_file(&f.0, "window-pick-game", None, Some(other.display().to_string()), true).unwrap();
    let now = f.game("window-pick-game");
    assert_eq!(now.setup_inputs, g.setup_inputs);
    assert_eq!(now.set_up, "v2");
    assert_eq!(with_pending("window-pick-game", now).setup_inputs["game"], other);
    clear_pending("window-pick-game");
}

#[test]
fn a_games_setup_run_keeps_its_recomp_busy() {
    SETUP_RUN.lock().unwrap().get_or_insert_with(HashMap::new).insert("busy-cogbox--gow1".into(), 1);
    let busy = setup_busy("busy-cogbox");
    SETUP_RUN.lock().unwrap().as_mut().unwrap().remove("busy-cogbox--gow1");
    assert!(busy);
}

#[test]
fn a_games_file_copy_keeps_its_recomp_busy() {
    INPUT_WORKERS.lock().unwrap().push("copy-cogbox--gow1".into());
    let busy = setup_busy("copy-cogbox");
    INPUT_WORKERS.lock().unwrap().retain(|x| x != "copy-cogbox--gow1");
    assert!(busy);
}

#[test]
fn a_recomps_setup_run_keeps_its_games_mods_waiting() {
    SETUP_RUN.lock().unwrap().get_or_insert_with(HashMap::new).insert("mods-cogbox".into(), 1);
    let busy = mods_setup_busy("mods-cogbox--gow1", "mods-cogbox");
    SETUP_RUN.lock().unwrap().as_mut().unwrap().remove("mods-cogbox");
    assert!(busy);
}

#[test]
fn a_games_setup_run_leaves_other_recomps_free() {
    SETUP_RUN.lock().unwrap().get_or_insert_with(HashMap::new).insert("free-cogbox2--gow1".into(), 1);
    let busy = setup_busy("free-cogbox");
    SETUP_RUN.lock().unwrap().as_mut().unwrap().remove("free-cogbox2--gow1");
    assert!(!busy);
}

/// A window opened again while setup runs: each finished step keeps the last line it said, and
/// the running step's progress lines don't land on the ones before it.
#[test]
fn finished_steps_keep_their_own_last_line() {
    let ev = |step: &str, text: &str| SetupEv { step: step.into(), text: text.into(), ..Default::default() };
    let mut lines = StepLines::default();
    assert!(lines.note(&ev("read", "")).is_empty());
    assert!(lines.note(&ev("verify", "")).is_empty());
    assert!(lines.note(&ev("verify", "Checked: matches USA")).is_empty());
    let said = lines.note(&ev("extras", "Translating the game code: main (1 of 4)"));
    assert_eq!(said.get("verify").map(String::as_str), Some("Checked: matches USA"));
    // The read step said nothing of its own: the window names the copy for it.
    assert!(!said.contains_key("read"));
    assert!(!said.contains_key("extras"));
    lines.note(&ev("extras", "Translating the game code: main (4 of 4)"));
    let said = lines.note(&ev("setup", ""));
    assert_eq!(said.get("extras").map(String::as_str), Some("Translating the game code: main (4 of 4)"));
    assert_eq!(said.get("verify").map(String::as_str), Some("Checked: matches USA"));
}

/// A line of its own for each test: the launcher's (BUILDS) is shared by every setup.
fn new_line() -> &'static BuildLine {
    Box::leak(Box::new(BuildLine(Mutex::new(std::collections::VecDeque::new()))))
}

/// How long a test waits for a setup's thread to get to its wait: far longer than it ever takes.
const REACHED: std::time::Duration = std::time::Duration::from_secs(10);

/// A setup started while another builds waits, says it waits, and runs once that one ends.
#[test]
fn a_setup_started_during_another_build_waits_then_runs() {
    let line = new_line();
    let building = line.join(1);
    let (said_tx, said) = std::sync::mpsc::channel();
    let ran = Arc::new(AtomicBool::new(false));
    let r = ran.clone();
    let second = std::thread::spawn(move || {
        let turn = line.join(2);
        let got = turn.wait_turn(&|| said_tx.send(()).unwrap(), &|| false);
        r.store(got, Ordering::SeqCst);
    });
    said.recv_timeout(REACHED).expect("said it waits");
    assert!(!ran.load(Ordering::SeqCst), "didn't run beside the build");
    drop(building);
    second.join().unwrap();
    assert!(ran.load(Ordering::SeqCst), "ran after the build ended");
}

/// The first setup in line doesn't wait, and doesn't say it waits.
#[test]
fn a_setup_with_nothing_before_it_runs_at_once() {
    let line = new_line();
    let turn = line.join(1);
    let waited = AtomicBool::new(false);
    assert!(turn.wait_turn(&|| waited.store(true, Ordering::SeqCst), &|| false));
    assert!(!waited.load(Ordering::SeqCst));
}

/// Two setups started while a build runs go one after the other, in the order they were started.
#[test]
fn two_setups_run_one_after_the_other() {
    let line = new_line();
    let building = line.join(1);
    let order = Arc::new(Mutex::new(Vec::new()));
    let busy = Arc::new(AtomicBool::new(false));
    let side_by_side = Arc::new(AtomicBool::new(false));
    let (said_tx, said) = std::sync::mpsc::channel();
    // Joined here, in order, as setup_run does before it starts the setup's thread.
    let turns = vec![line.join(2), line.join(3)];
    let mut threads = vec![];
    for turn in turns {
        let (order, busy, side_by_side, said_tx) = (order.clone(), busy.clone(), side_by_side.clone(), said_tx.clone());
        threads.push(std::thread::spawn(move || {
            assert!(turn.wait_turn(&|| said_tx.send(()).unwrap(), &|| false));
            if busy.swap(true, Ordering::SeqCst) {
                side_by_side.store(true, Ordering::SeqCst);
            }
            order.lock().unwrap().push(turn.run);
            std::thread::sleep(std::time::Duration::from_millis(150));
            busy.store(false, Ordering::SeqCst);
        }));
    }
    said.recv_timeout(REACHED).expect("the first one waits");
    said.recv_timeout(REACHED).expect("the second one waits");
    assert!(order.lock().unwrap().is_empty(), "both wait for the build");
    drop(building);
    for t in threads {
        t.join().unwrap();
    }
    assert_eq!(*order.lock().unwrap(), vec![2, 3]);
    assert!(!side_by_side.load(Ordering::SeqCst));
}

/// Stopping a setup that waits takes it out of the line: it never runs, and the one behind it moves up.
#[test]
fn cancelling_a_waiting_setup_takes_it_out_of_the_line() {
    let line = new_line();
    let building = line.join(1);
    let stop = Arc::new(AtomicBool::new(false));
    let s = stop.clone();
    let (said_tx, said) = std::sync::mpsc::channel();
    let waiting = std::thread::spawn(move || {
        let turn = line.join(2);
        turn.wait_turn(&|| said_tx.send(()).unwrap(), &|| s.load(Ordering::SeqCst))
    });
    said.recv_timeout(REACHED).expect("it waits before it's stopped");
    stop.store(true, Ordering::SeqCst);
    assert!(!waiting.join().unwrap(), "a stopped setup doesn't get its turn");
    assert_eq!(*line.0.lock().unwrap(), vec![1]);
    let next = line.join(3);
    drop(building);
    assert!(next.wait_turn(&|| {}, &|| false));
}

/// Whether the setup of a game with this file, and a copy of this size picked for it, waits for a
/// build before it.
fn waits(id: &str, file: Value, copy_size: u64) -> bool {
    let f = Fixture::new(id);
    let copy = f.0.dir.join("Hopper.iso");
    std::fs::File::create(&copy).unwrap().set_len(copy_size).unwrap();
    let g = Installed { setup_inputs: [("game".to_string(), copy)].into(), ..f.game(id) };
    let mut p: profile::Profile = serde_json::from_value(file).unwrap();
    p.lift_game();
    takes_turn(&p, &g)
}

/// A copy with no known dumps isn't read whole, whatever its size: only the settings are written.
#[test]
fn a_setup_that_only_writes_settings_doesnt_wait_for_a_build() {
    let file = serde_json::json!({ "format": 1, "game": { "check": { "xdvdfs": "default.xex" } } });
    assert!(!waits("turn-settings", file, inputs::LINK_AT_LEAST));
}

#[test]
fn a_setup_that_reads_a_small_copy_doesnt_wait_for_a_build() {
    let file = serde_json::json!({ "format": 1, "game": { "dumps": [{ "name": "USA", "crc32": "1a2b3c4d" }] } });
    assert!(!waits("turn-rom", file, 32 << 20));
}

#[test]
fn a_setup_that_reads_a_disc_whole_takes_its_turn() {
    let file = serde_json::json!({ "format": 1, "game": { "dumps": [{ "name": "USA", "crc32": "1a2b3c4d" }] } });
    assert!(waits("turn-disc", file, inputs::LINK_AT_LEAST));
}

#[test]
fn a_setup_that_puts_a_disc_in_the_games_folder_takes_its_turn() {
    let first = serde_json::json!({ "id": "disc1", "label": "Disc 1", "role": "disc", "formats": [{ "type": "file" }] });
    let placed = |copy| waits("turn-placed", serde_json::json!({ "format": 1, "inputs": [first, copy] }), inputs::LINK_AT_LEAST);
    assert!(placed(serde_json::json!({ "id": "game", "label": "Disc 2", "role": "disc", "formats": [{ "type": "file" }], "destination": "assets/disc2.iso" })));
    assert!(placed(serde_json::json!({ "id": "game", "label": "Disc 2", "role": "disc", "formats": [{ "type": "file" }], "into": "assets" })));
}

/// Play puts the main copy in its `into`, so its setup only writes settings.
#[test]
fn a_setup_that_leaves_the_disc_to_play_doesnt_wait_for_a_build() {
    let copy = serde_json::json!({ "id": "game", "label": "Your disc", "formats": [{ "type": "file" }], "into": "assets" });
    assert!(!waits("turn-play-places", serde_json::json!({ "format": 1, "inputs": [copy] }), inputs::LINK_AT_LEAST));
}

/// `waits` for a game whose update is a folder, with one file of this size at this place in it.
fn waits_with_update(id: &str, file: &str, size: u64) -> bool {
    let f = Fixture::new(id);
    let update = f.0.dir.join("Hopper update");
    let file = update.join(file);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::File::create(&file).unwrap().set_len(size).unwrap();
    let g = Installed { setup_inputs: [("update".to_string(), update)].into(), ..f.game(id) };
    let p: profile::Profile = serde_json::from_value(serde_json::json!({ "format": 1, "inputs": [
        { "id": "game", "label": "Your game", "formats": [{ "type": "folder" }] },
        { "id": "update", "label": "Its update", "role": "update", "formats": [{ "type": "folder" }], "into": "update" }
    ] })).unwrap();
    takes_turn(&p, &g)
}

#[test]
fn a_setup_that_puts_a_big_folder_in_the_games_folder_takes_its_turn() {
    assert!(waits_with_update("turn-update", "update.pkg", inputs::LINK_AT_LEAST));
}

#[test]
fn a_setup_that_puts_a_small_folder_in_the_games_folder_doesnt_wait_for_a_build() {
    assert!(!waits_with_update("turn-small-update", "update.pkg", 32 << 20));
}

/// A folder in the one picked is only linked, whatever it holds.
#[test]
fn a_setup_that_only_links_a_folder_doesnt_wait_for_a_build() {
    assert!(!waits_with_update("turn-linked-update", "data/update.pkg", inputs::LINK_AT_LEAST));
}

#[test]
fn a_setup_that_unpacks_a_disc_takes_its_turn() {
    let file = serde_json::json!({ "format": 1, "game": { "extract": "xdvdfs" } });
    assert!(waits("turn-unpack", file, 0));
}

#[test]
fn a_setup_with_a_build_step_takes_its_turn() {
    let file = serde_json::json!({ "format": 1, "game": {}, "prepare": { "program": ["builder"] } });
    assert!(waits("turn-build", file, 0));
}

/// A setup marks the release it started on as set up.
#[test]
fn a_setup_marks_the_release_it_started_on() {
    assert_eq!(release_set_up("v2", "v2"), Ok("v2".to_string()));
}

/// An update that put another release in during setup (one already downloading when it started):
/// the new release isn't marked set up, and the player is told to set it up again.
#[test]
fn a_release_put_in_during_setup_isnt_marked_set_up() {
    let got = release_set_up("v3", "v2");
    assert_eq!(got, Err("The game was updated during setup. Set it up again.".to_string()));
}

/// The same release spelled another way meanwhile is still the one it set up.
#[test]
fn a_release_spelled_another_way_is_still_the_one_set_up() {
    assert_eq!(release_set_up("v1.0.0", "1.0.0"), Ok("v1.0.0".to_string()));
}
