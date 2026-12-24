//! Which failures of Easy Setup are the player's copy's (SetupFail): the window blames the copy, and
//! takes it out of its box, only for those.

use super::*;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("rl-setup-fail-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A game on two discs, the first one unpacked for it.
fn two_discs() -> profile::Profile {
    serde_json::from_value(json!({
        "format": 1,
        "start": { "program": ["g"] },
        "inputs": [
            { "id": "disc1", "role": "disc", "label": "Disc 1", "extract": "xdvdfs", "formats": [{ "type": "file" }] },
            { "id": "disc2", "role": "disc", "label": "Disc 2", "formats": [{ "type": "file" }] }
        ]
    }))
    .unwrap()
}

fn unpack(p: &profile::Profile, image: &Path, install: &Path) -> SetupFail {
    unpack_disc(&p.inputs[0], image, install, &|_| {}, &|| false, &|| {}).unwrap_err()
}

#[test]
fn a_full_drive_or_a_step_that_stopped_isnt_the_copys_fault() {
    let step = step_failed("1", "ninja: not found");
    let said = [setup_temp::NO_ROOM, setup_temp::CANT_MAKE, setup_temp::NOT_OURS, setup_temp::TOO_LONG, HANDOFF_UNFINISHED, SETUP_BLOCKED, &step];
    for why in said {
        assert!(!SetupFail::step(why.into()).bad_copy, "{why}");
    }
}

#[test]
fn a_step_that_named_the_copy_blames_it() {
    let named = |id| SetupFail::step(wrong_input(id, "That's the demo.", "Its setup step stopped with code 2."));
    assert!(named("game").bad_copy);
    assert!(!named("firmware").bad_copy);
}

#[test]
fn another_file_than_the_copy_leaves_the_copy_picked() {
    let p = two_discs();
    assert!(SetupFail::copy("Couldn't open it.").of(&p.inputs[0], &p).bad_copy);
    assert!(!SetupFail::copy("Disc 2: Couldn't open it.").of(&p.inputs[1], &p).bad_copy);
}

#[test]
fn a_file_that_is_no_disc_image_is_the_copys_fault() {
    let d = dir("no-image");
    let image = d.join("game.iso");
    std::fs::write(&image, b"not a disc").unwrap();
    assert!(unpack(&two_discs(), &image, &d.join("install")).bad_copy);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_game_folder_that_cant_be_written_to_isnt() {
    let d = dir("no-folder");
    let image = d.join("game.iso");
    extract::tests::xiso(&image);
    let install = d.join("install");
    std::fs::create_dir_all(&install).unwrap();
    // A file where the disc's folder goes.
    std::fs::write(install.join("game-files"), b"").unwrap();
    let e = unpack(&two_discs(), &image, &install);
    assert!(e.message.starts_with("Couldn't unpack the disc: "), "{}", e.message);
    assert!(!e.bad_copy);
    let _ = std::fs::remove_dir_all(&d);
}

const USED_BEFORE: &str = "/roms/game.iso";

/// The game as a setup that worked left it: set up with USED_BEFORE.
fn set_up_before() -> Installed {
    with_copy(USED_BEFORE)
}

fn with_copy(copy: &str) -> Installed {
    Installed { setup_inputs: [("disc1".to_string(), PathBuf::from(copy))].into(), ..Default::default() }
}

/// Runs with `copies`, one after another in the game's open window, each failed as `why`.
fn failed_with(rid: &str, copies: &[&str], why: SetupFail) {
    window_opened(rid);
    for copy in copies {
        forget_bad_copy(rid, window_of(rid), two_discs().main_input(), &with_copy(copy), &why);
    }
}

/// The first disc the next run in that window reads when none is chosen for it.
fn read_next(rid: &str) -> Option<PathBuf> {
    window_picks(rid, set_up_before()).1.setup_inputs.get("disc1").cloned()
}

fn damaged() -> SetupFail {
    SetupFail::copy("The copy may be damaged.")
}

#[test]
fn a_copy_used_before_that_didnt_work_isnt_read_again() {
    let rid = "bad-copy-test";
    failed_with(rid, &[USED_BEFORE], damaged());
    let next = read_next(rid);
    window_closed(rid);
    assert_eq!(next, None);
}

#[test]
fn a_copy_used_before_stays_when_it_wasnt_why() {
    let rid = "not-the-copy-test";
    failed_with(rid, &[USED_BEFORE], SetupFail::step(setup_temp::NO_ROOM.into()));
    let next = read_next(rid);
    window_closed(rid);
    assert_eq!(next, Some(PathBuf::from(USED_BEFORE)));
}

#[test]
fn a_copy_used_before_stays_when_another_one_didnt_work() {
    let rid = "another-bad-copy-test";
    failed_with(rid, &["/roms/other.iso"], damaged());
    let next = read_next(rid);
    window_closed(rid);
    assert_eq!(next, Some(PathBuf::from(USED_BEFORE)));
}

#[test]
fn another_copy_that_didnt_work_either_doesnt_bring_the_first_one_back() {
    let rid = "two-bad-copies-test";
    failed_with(rid, &[USED_BEFORE, "/roms/other.iso"], damaged());
    let next = read_next(rid);
    window_closed(rid);
    assert_eq!(next, None);
}

#[test]
fn a_copy_chosen_again_is_like_any_other_once_another_one_is_in_the_box() {
    let rid = "chosen-again-test";
    failed_with(rid, &[USED_BEFORE], damaged());
    window_copy(rid, USED_BEFORE);
    window_copy(rid, "/roms/other.iso");
    let next = read_next(rid);
    window_closed(rid);
    assert_eq!(next, Some(PathBuf::from(USED_BEFORE)));
}

#[test]
fn another_copy_in_the_box_doesnt_bring_one_that_didnt_work_back() {
    let rid = "not-chosen-again-test";
    failed_with(rid, &[USED_BEFORE], damaged());
    window_copy(rid, "/roms/other.iso");
    let next = read_next(rid);
    window_closed(rid);
    assert_eq!(next, None);
}

/// game_setup calls a game with picks waiting in its window not set up, and its page then has Easy
/// Setup where Play was. A copy that didn't work is no pick: the game is set up as before.
#[test]
fn a_copy_that_didnt_work_leaves_its_game_set_up() {
    let rid = "still-set-up-test";
    failed_with(rid, &[USED_BEFORE], damaged());
    let shown = with_pending(rid, set_up_before());
    window_closed(rid);
    assert_eq!(shown.setup_inputs, set_up_before().setup_inputs);
}

#[test]
fn a_new_window_reads_the_copy_used_before_again() {
    let rid = "bad-copy-new-window-test";
    failed_with(rid, &[USED_BEFORE], damaged());
    window_opened(rid);
    let next = read_next(rid);
    window_closed(rid);
    assert_eq!(next, Some(PathBuf::from(USED_BEFORE)));
}

/// What ui/app.js reads (setupFailed): from a refused command, and from the `error` event.
#[test]
fn the_window_is_told_whether_its_the_copy() {
    let refused = serde_json::to_value(SetupFail::copy("That file isn't there anymore.")).unwrap();
    assert_eq!(refused, json!({ "message": "That file isn't there anymore.", "bad_copy": true }));
    let event = serde_json::to_value(SetupEv { step: "error".into(), bad_copy: true, ..Default::default() }).unwrap();
    assert_eq!(event["bad_copy"], true);
}
