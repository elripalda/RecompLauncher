//! A new release that no longer takes the kind of file the player has. That file is still there,
//! and the game goes on as if it were gone: built again from what its setup step kept, or asked for
//! in the kinds it takes now. The file itself is never touched.

use super::*;

const NUP_OR_FOLDER: [&str; 2] = ["nup", ""];

/// A game set up on v1 from `mine/<copy>`, with v2 installed since, which takes `kinds` (a file
/// type, or "" for a folder). `change` edits v2's file before it's written.
struct Updated {
    dir: PathBuf,
    app: App,
}

impl Updated {
    fn new(test: &str, copy: &str, kinds: &[&str], change: impl Fn(&mut Value)) -> Self {
        let dir = std::env::temp_dir().join(format!("rl-dropped-type-{test}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("game");
        std::fs::create_dir_all(path.join("build")).unwrap();
        std::fs::create_dir_all(dir.join("mine")).unwrap();
        std::fs::write(path.join("build/game"), b"built").unwrap();
        let mut file = json!({
            "format": 1,
            "inputs": [{ "id": "base", "role": "game", "label": "Your game", "formats": formats(kinds) }],
            "prepare": { "program": ["builder"], "args": ["--install", "--base={input:base}"], "keeps_copy": true, "done": ["{install}/build/game"] },
            "folders": { "game": [{ "path": "{install}/build" }] },
            "start": { "program": ["build/game"] }
        });
        change(&mut file);
        std::fs::write(path.join("recomplauncher.json"), file.to_string()).unwrap();
        let mut g = Installed { id: "game".into(), path, tag: "v2".into(), set_up: "v1".into(), ..Default::default() };
        let copy = dir.join("mine").join(copy);
        if copy.extension().is_some() {
            std::fs::write(&copy, b"copy").unwrap();
        } else {
            std::fs::create_dir_all(copy.join("exefs")).unwrap();
        }
        g.setup_inputs.insert("base".into(), copy);
        let mut lib = Library::default();
        lib.installed.insert("game".into(), g);
        let app = tests::app_in(&dir, lib);
        Updated { dir, app }
    }

    fn mine(&self, file: &str) -> PathBuf {
        self.dir.join("mine").join(file)
    }

    fn game(&self) -> Installed {
        self.app.lib.lock().unwrap().installed["game"].clone()
    }

    fn change(&self, f: impl Fn(&mut Installed)) {
        f(self.app.lib.lock().unwrap().installed.get_mut("game").unwrap());
    }

    /// The whole game's profile, or one game of the pack's.
    fn profile(&self, sub: Option<&str>) -> profile::Profile {
        let g = self.game();
        let mut p = profile_of(&self.app, "game", &g).unwrap();
        let all = games_of(&self.app, "game", &g);
        if let Some(x) = all.iter().find(|x| Some(x.id.as_str()) == sub) {
            games::scope(&mut p, x, &all);
        }
        p
    }

    /// What Play and the page say: the reason and its detail.
    fn says(&self, sub: Option<&str>) -> (&'static str, String) {
        let s = game_status(&self.app, &self.game(), &self.profile(sub), sub);
        (s.reason, s.detail)
    }

    /// What Set Up, or Play after the update, gives the setup step, or why it won't start.
    fn step(&self, sub: Option<&str>) -> Result<Vec<String>, String> {
        let (g, p) = (self.game(), self.profile(sub));
        let from_kept = runs_from_kept(&p, &g, marks_of(&g, sub, false).0);
        let run = setup_run_profile(&p, &g, &self.app.dir, from_kept)?;
        Ok(run.prepare.as_ref().unwrap().with_inputs(&inputs::available(&run, &g, &self.app.dir), false).args)
    }

    fn copy(&self) -> Option<PathBuf> {
        inputs::main_path(&self.profile(None), &self.game())
    }

    fn spare(&self) -> Option<SpareCopy> {
        let g = self.game();
        spare_copy(&g, &self.profile(None), std::slice::from_ref(&g))
    }

    fn base_arg(&self, file: &str) -> Result<Vec<String>, String> {
        Ok(vec!["--install".into(), format!("--base={}", self.mine(file).display())])
    }
}

impl Drop for Updated {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn formats(kinds: &[&str]) -> Value {
    let one = |kind: &&str| if kind.is_empty() { json!({ "type": "folder" }) } else { json!({ "type": "file", "extensions": [kind] }) };
    kinds.iter().map(one).collect()
}

fn forgets_the_copy(file: &mut Value) {
    file["prepare"]["keeps_copy"] = json!(false);
}

const ASKS: &str = "Choose Your game before continuing.";

#[test]
fn it_builds_again_from_what_it_kept_without_the_copy() {
    let u = Updated::new("kept", "game.nsp", &NUP_OR_FOLDER, |_| {});
    assert_eq!(u.says(None), ("rebuild", "kept".into()));
    assert_eq!(u.step(None), Ok(vec!["--install".to_string()]));
    assert_eq!(u.copy(), None, "the window doesn't show the old file as the copy");
}

#[test]
fn the_old_file_stays_where_it_is_and_stays_the_players_pick() {
    let u = Updated::new("untouched", "game.nsp", &NUP_OR_FOLDER, |_| {});
    u.step(None).unwrap();
    assert_eq!(std::fs::read(u.mine("game.nsp")).unwrap(), b"copy");
    assert_eq!(u.game().setup_inputs["base"], u.mine("game.nsp"));
}

#[test]
fn a_step_that_keeps_nothing_asks_for_the_copy() {
    let u = Updated::new("not-kept", "game.nsp", &NUP_OR_FOLDER, forgets_the_copy);
    assert_eq!(u.says(None), ("copy", "Your game".into()));
    assert_eq!(u.step(None), Err(ASKS.into()));
    assert_eq!(u.copy(), None);
}

#[test]
fn it_asks_for_the_copy_once_what_was_kept_is_gone() {
    let u = Updated::new("kept-gone", "game.nsp", &NUP_OR_FOLDER, |_| {});
    std::fs::remove_dir_all(u.game().path.join("build")).unwrap();
    assert_eq!(u.says(None), ("copy", "Your game".into()));
    assert_eq!(u.step(None), Err(ASKS.into()));
}

#[test]
fn a_nup_is_used_as_before() {
    for (test, change) in [("nup", (|_| {}) as fn(&mut Value)), ("nup-not-kept", forgets_the_copy)] {
        let u = Updated::new(test, "game.nup", &NUP_OR_FOLDER, change);
        assert_eq!(u.says(None), ("rebuild", String::new()));
        assert_eq!(u.step(None), u.base_arg("game.nup"));
    }
}

#[test]
fn a_folder_is_used_as_before() {
    for (test, change) in [("folder", (|_| {}) as fn(&mut Value)), ("folder-not-kept", forgets_the_copy)] {
        let u = Updated::new(test, "dump", &NUP_OR_FOLDER, change);
        assert_eq!(u.says(None), ("rebuild", String::new()));
        assert_eq!(u.step(None), u.base_arg("dump"));
    }
}

#[test]
fn a_type_it_still_takes_is_used_as_before() {
    let u = Updated::new("still", "game.nsp", &["nup", "nsp"], |_| {});
    assert_eq!(u.says(None), ("rebuild", String::new()));
    assert_eq!(u.step(None), u.base_arg("game.nsp"));
}

#[test]
fn an_input_that_names_no_types_takes_any_file() {
    let u = Updated::new("any", "game.nsp", &[], |f| f["inputs"][0]["formats"] = json!([{ "type": "file" }]));
    assert_eq!(u.step(None), u.base_arg("game.nsp"));
}

#[test]
fn a_folder_no_longer_taken_counts_as_gone_too() {
    let u = Updated::new("folder-dropped", "dump", &["nup"], |_| {});
    assert_eq!(u.says(None), ("rebuild", "kept".into()));
    assert_eq!(u.step(None), Ok(vec!["--install".to_string()]));
}

#[test]
fn a_file_on_a_drive_that_isnt_there_is_gone_as_before() {
    let u = Updated::new("unplugged", "game.nup", &NUP_OR_FOLDER, |_| {});
    std::fs::remove_file(u.mine("game.nup")).unwrap();
    assert_eq!(u.says(None), ("rebuild", "kept".into()));
    assert_eq!(u.step(None), Ok(vec!["--install".to_string()]));
}

/// The older `game` block: its kind is all it says about the file.
#[test]
fn a_game_block_that_now_wants_a_folder_doesnt_count_the_disc_image() {
    let block = |kind: &'static str| move |f: &mut Value| {
        f.as_object_mut().unwrap().remove("inputs");
        f["game"] = json!({ "kind": kind, "label": "Your game" });
        f["prepare"]["args"] = json!(["--base={game}"]);
        f["prepare"]["keeps_copy"] = json!(false);
    };
    for (kind, counts) in [("folder", false), ("iso", true), ("iso_or_folder", true)] {
        let u = Updated::new(&format!("block-{kind}"), "game.iso", &[], block(kind));
        u.change(|g| {
            let copy = g.setup_inputs.remove("base").unwrap();
            g.setup_inputs.insert("game".into(), copy);
        });
        assert_eq!(u.copy().is_some(), counts, "{kind}");
        assert_eq!(u.says(None).0, if counts { "rebuild" } else { "copy" }, "{kind}");
    }
}

/// Two games in one download. The first one's copy is of a type v2 dropped, the second one's isn't.
fn pack(f: &mut Value) {
    f["inputs"] = json!([
        { "id": "base", "role": "game", "label": "One", "formats": formats(&NUP_OR_FOLDER) },
        { "id": "two", "role": "game", "label": "Two", "formats": formats(&NUP_OR_FOLDER) }
    ]);
    f["prepare"]["args"] = json!(["--one={input:base}", "--two={input:two}"]);
    f["games"] = json!([{ "id": "a", "name": "A", "inputs": ["base"] }, { "id": "b", "name": "B", "inputs": ["two"] }]);
}

fn pack_set_up(u: &Updated) {
    std::fs::write(u.mine("two.nup"), b"two").unwrap();
    u.change(|g| {
        g.set_up.clear();
        g.setup_inputs.insert("two".into(), u.mine("two.nup"));
        for id in ["a", "b"] {
            g.games.entry(id.into()).or_default().set_up = "v1".into();
        }
    });
}

#[test]
fn each_game_of_a_pack_goes_by_its_own_file() {
    let u = Updated::new("pack", "game.nsp", &[], pack);
    pack_set_up(&u);
    assert_eq!(u.says(Some("a")), ("rebuild", "kept".into()));
    assert_eq!(u.step(Some("a")), Ok(vec![]));
    assert_eq!(u.says(Some("b")), ("rebuild", String::new()));
    assert_eq!(u.step(Some("b")), Ok(vec![format!("--two={}", u.mine("two.nup").display())]));
}

/// What the pack kept can be another game's, so a game never set up asks for its own copy.
#[test]
fn a_game_of_a_pack_never_set_up_asks_for_its_copy() {
    let u = Updated::new("pack-never", "game.nsp", &[], pack);
    pack_set_up(&u);
    u.change(|g| g.games.get_mut("a").unwrap().set_up.clear());
    assert_eq!(u.says(Some("a")), ("copy", "One".into()));
    assert_eq!(u.step(Some("a")), Err("Choose One before continuing.".into()));
}

/// v1 took an .nsp, and asked for keys with it. v2 asks for them with an .xci only.
fn keys_with_an_xci(f: &mut Value) {
    f["inputs"] = json!([
        { "id": "base", "role": "game", "label": "Your game", "formats": [{ "type": "folder" }, { "type": "file", "extensions": ["nup"] }, { "type": "file", "extensions": ["xci"], "requires": ["keys"] }] },
        { "id": "keys", "role": "key", "label": "prod.keys", "formats": [{ "type": "file", "extensions": ["keys"] }] }
    ]);
    f["prepare"]["args"] = json!(["--base={input:base}", "--keys={input:keys}"]);
}

#[test]
fn keys_only_the_old_type_asked_for_are_not_asked_for() {
    let u = Updated::new("keys", "game.nsp", &[], keys_with_an_xci);
    let rows = inputs::rows(&u.profile(None), &u.game(), &u.app.dir).unwrap();
    assert!(!rows.iter().find(|r| r.id == "keys").unwrap().active);
    assert_eq!(u.says(None), ("rebuild", "kept".into()));
    assert_eq!(u.step(None), Ok(vec![]));
}

#[test]
fn another_file_of_a_dropped_type_is_left_out_as_well() {
    let u = Updated::new("dlc", "game.nup", &[], |f| {
        f["inputs"] = json!([
            { "id": "base", "role": "game", "label": "Your game", "formats": formats(&NUP_OR_FOLDER) },
            { "id": "dlc", "role": "dlc", "label": "DLC", "optional": true, "formats": formats(&["nup"]) }
        ]);
        f["prepare"]["args"] = json!(["--install", "--base={input:base}", "--dlc={input:dlc}"]);
    });
    std::fs::write(u.mine("dlc.nsp"), b"dlc").unwrap();
    u.change(|g| { g.setup_inputs.insert("dlc".into(), u.mine("dlc.nsp")); });
    assert_eq!(u.step(None), u.base_arg("game.nup"));
}

#[test]
fn a_sheet_goes_by_its_own_type_not_its_tracks() {
    let disc = |kinds: &'static [&'static str]| move |f: &mut Value| f["inputs"][0]["formats"] = json!([{ "type": "file", "extensions": kinds }]);
    for (test, kinds, counts) in [("cue", &["cue", "bin"][..], true), ("cue-dropped", &["bin"][..], false)] {
        let u = Updated::new(test, "game.cue", &[], disc(kinds));
        std::fs::write(u.mine("game.bin"), b"track").unwrap();
        std::fs::write(u.mine("game.cue"), b"FILE \"game.bin\" BINARY\n  TRACK 01 MODE1/2352\n    INDEX 01 00:00:00\n").unwrap();
        let wants = if counts { u.base_arg("game.bin") } else { Ok(vec!["--install".to_string()]) };
        assert_eq!(u.step(None), wants, "{test}");
    }
}

/// A disc image the launcher unpacked: the folder is picked in its place, and the input only names
/// the image.
#[test]
fn the_folder_a_disc_was_unpacked_to_counts_for_an_input_that_takes_the_image() {
    let u = Updated::new("unpacked", "game.iso", &["iso"], |f| {
        f["inputs"][0]["extract"] = json!("xdvdfs");
        f["inputs"][0]["into"] = json!("data");
    });
    u.change(|g| {
        std::fs::create_dir_all(g.path.join("data")).unwrap();
        std::fs::write(g.path.join("data/default.xex"), b"xex").unwrap();
        let image = g.setup_inputs.insert("base".into(), g.path.join("data")).unwrap();
        g.unpacked_from.insert("base".into(), image);
    });
    assert_eq!(u.copy(), Some(u.game().path.join("data")));
    assert_eq!(u.spare().map(|s| (s.path, s.why)), Some((u.mine("game.iso"), "unpacked")));
    // Any other folder is no disc image.
    u.change(|g| { g.setup_inputs.insert("base".into(), u.mine("")); });
    assert_eq!(u.copy(), None);
}

/// Built on v2 from what it kept.
fn built_on_v2(u: &Updated) {
    u.change(|g| g.set_up = "v2".into());
}

#[test]
fn once_built_it_plays_and_free_up_space_leaves_the_old_file_alone() {
    let u = Updated::new("built", "game.nsp", &NUP_OR_FOLDER, |_| {});
    built_on_v2(&u);
    assert_eq!(u.says(None), ("built", String::new()));
    assert_eq!(u.spare(), None);
}

#[test]
fn free_up_space_still_offers_a_copy_it_takes() {
    let u = Updated::new("built-nup", "game.nup", &NUP_OR_FOLDER, |_| {});
    built_on_v2(&u);
    assert_eq!(u.spare().map(|s| s.path), Some(u.mine("game.nup")));
}

/// Everything in a copy's folder goes to the trash with it, also a file this release doesn't take.
#[test]
fn free_up_space_keeps_a_copy_folder_with_an_old_pick_inside() {
    let u = Updated::new("built-inside", "dump", &[], |f| {
        f["inputs"] = json!([
            { "id": "base", "role": "game", "label": "Your game", "formats": formats(&NUP_OR_FOLDER), "check": { "file": "hopper.dat" } },
            { "id": "update", "role": "update", "label": "Update", "optional": true, "formats": formats(&["nup"]) }
        ]);
    });
    built_on_v2(&u);
    std::fs::write(u.mine("dump/hopper.dat"), b"game").unwrap();
    assert_eq!(u.spare().map(|s| s.path), Some(u.mine("dump")));
    std::fs::write(u.mine("dump/update.nsp"), b"update").unwrap();
    u.change(|g| { g.setup_inputs.insert("update".into(), u.mine("dump/update.nsp")); });
    assert_eq!(u.spare(), None);
}

#[test]
fn picking_the_old_file_again_is_refused_with_the_types_it_takes() {
    let u = Updated::new("again", "game.nsp", &NUP_OR_FOLDER, |_| {});
    let (g, p) = (u.game(), u.profile(None));
    let taken = take_pick(&u.app, &p, p.main_input().unwrap(), &g, u.mine("game.nsp"));
    assert_eq!(taken, Err("That isn't something this game reads. It takes a folder, or one of these files:\n.nup".into()));
}

/// v2 asks for the old file in a new place: the box it was in is empty, so it's no second pick.
#[test]
fn the_old_file_can_be_picked_for_an_input_that_takes_it() {
    let u = Updated::new("other-slot", "game.nsp", &[], |f| {
        f["inputs"] = json!([
            { "id": "base", "role": "game", "label": "Your game", "formats": formats(&NUP_OR_FOLDER) },
            { "id": "extra", "role": "other", "label": "Extra", "optional": true, "formats": formats(&["nsp"]) }
        ]);
    });
    pick_file(&u.app, "game", Some("extra"), Some(u.mine("game.nsp").display().to_string()), false).unwrap();
    assert_eq!(u.game().setup_inputs["extra"], u.mine("game.nsp"));
}

#[test]
fn check_whats_wrong_says_the_file_is_the_wrong_kind_not_that_its_gone() {
    let u = Updated::new("trouble", "game.nsp", &NUP_OR_FOLDER, forgets_the_copy);
    let said = |u: &Updated| {
        let (p, g) = (u.profile(None), u.game());
        let status = game_status(&u.app, &g, &p, None);
        setup_checks(&p, &g, &status).iter().map(|c| c.title).collect::<Vec<_>>()
    };
    assert_eq!(said(&u), ["Your copy of the game isn't the one it reads"]);
    std::fs::remove_file(u.mine("game.nsp")).unwrap();
    assert_eq!(said(&u), ["Your copy of the game isn't there anymore"]);
}
