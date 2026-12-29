//! The program Play starts for a game the launcher doesn't manage, picked again when the
//! launcher's rules for picking it (install::EXE_RULES) or the catalog's profile for it changed
//! since it was picked. The player's own pick, and a program outside the game's folder (one an
//! older launcher's installer support found), are never picked again.

#[cfg(mobile)]
#[allow(unused_imports)]
use crate::mobile::*;
use crate::catalog;
use crate::install;
use crate::library::Installed;
use crate::profile::Profile;
use crate::App;

/// What an installed game's program can be called: what install went by (catalog::names_of), and
/// the names in its record, for a game the list doesn't have.
pub fn names(dir: &std::path::Path, g: &Installed) -> Vec<String> {
    let recorded = serde_json::json!({ "name": g.name, "repo": g.repo });
    let mut n = catalog::names_of(&crate::cached_entry(dir, &g.id));
    n.extend(catalog::names_of(&recorded));
    n
}

/// Played this long with its program, a game's program is the right one.
const PLAYED_A_WHILE: u64 = 120;

/// Whether the program a game has stays when the launcher can't pick one again itself: one that
/// can start and isn't a setup or tool. An older version's guess between programs that don't name
/// the game doesn't, unless the game has played a while with it: the player is asked once instead.
fn keeps_old_program(usable: bool, unclear: bool, played_secs: u64) -> bool {
    let unproven_guess = unclear && played_secs < PLAYED_A_WHILE;
    usable && !unproven_guess
}

/// Left on something that can't start (a disc image or an archive picked by mistake).
fn cant_start(g: &Installed) -> bool {
    g.exe.as_ref().is_some_and(|e| crate::not_a_program(&g.path.join(e)).is_some())
}

/// Whether Play looks at the game's program again. A developer's own profile says what starts the
/// game. The game's own program only stands in when that one isn't there, so it's looked at just
/// when it can't start.
fn due(prof: Option<&Profile>, g: &Installed) -> bool {
    let profile_starts = prof.is_some_and(|p| p.start.is_some());
    !profile_starts || cant_start(g)
}

/// What Play does about the game's program before it starts the game.
pub fn before_play(st: &App, id: &str, prof: Option<&Profile>, g: &Installed) {
    if due(prof, g) {
        look_again(st, id, g);
    }
}

/// Looks at the game's program again when it has to, and writes the new pick down. Asked by Play,
/// shortcuts and the game's page.
pub fn look_again(st: &App, id: &str, g: &Installed) {
    // The player's own build starts what they added, whatever its name ends in. Only a Mac's "._"
    // file is let go: an older version could take one for the start script, and it's never a program.
    let mac_metadata = g.exe.as_ref().is_some_and(|e| install::mac_metadata(e));
    if g.local && !mac_metadata {
        return;
    }
    let stuck = cant_start(g);
    if !stuck && g.setup_checked && g.exe_rules >= install::EXE_RULES {
        return;
    }
    // Its folder can't be read (its drive isn't connected): nothing to pick from, and a pick written
    // down now would leave it without a program once the drive is back.
    if std::fs::read_dir(&g.path).is_err() {
        return;
    }
    let mut g = g.clone();
    // Picked again, or asked.
    if stuck {
        crate::trail::note(format!("Play {id}: its program was set to a file that can't start, picked again"));
        g.exe = None;
        g.exe_rules = 0;
        g.setup_checked = false;
    }
    // A game played through Proton has Windows programs in its folder.
    let os = crate::build_os(&g);
    let n = names(&st.dir, &g);
    let nr: Vec<&str> = n.iter().map(String::as_str).collect();
    let usable = g.exe.as_ref().is_some_and(|e| g.path.join(e).is_file() && !install::looks_like_setup(e) && !install::looks_like_tool(e, &nr));
    // Newer rules that only find more programs have nothing to say about the one it has.
    let settled = usable && g.exe_rules >= install::RULES_THAT_CHOOSE;
    // The program, picked again by this version's rules: a game's own launcher goes ahead of its
    // engine (CTR Nitro-Fueled, BotW Native), and "Crash" in a game's name doesn't read as a crash
    // handler. One outside its folder, or one the player picked, stays.
    let outside = g.exe.as_ref().map(|e| e.is_absolute()).unwrap_or(false);
    if !outside && !settled && g.exe_rules != u8::MAX {
        if let Some(e) = install::find_game_exe(&g.path, os, &nr) {
            // Launch options were for the program it started before (a path to the game's files
            // for its engine, say): its launcher doesn't take them.
            if g.exe.as_ref().map(|old| *old != e).unwrap_or(false) {
                g.args = String::new();
            }
            g.exe = Some(e);
        } else {
            let unclear = install::unclear_game_exe(&g.path, os, &nr);
            if !keeps_old_program(usable, unclear, g.played_secs) {
                g.exe = None;
            }
        }
    }
    if g.exe_rules != u8::MAX {
        g.exe_rules = install::EXE_RULES;
    }
    {
        let mut l = st.lib.lock().unwrap();
        let Some(r) = l.installed.get_mut(id) else { return };
        r.exe = g.exe.clone();
        r.args = g.args.clone();
        r.setup_checked = true;
        r.exe_rules = g.exe_rules;
    }
    st.save();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    #[test]
    fn an_unclear_guess_not_played_long_is_asked_again() {
        assert!(!keeps_old_program(true, true, 30));
    }

    #[test]
    fn an_unclear_guess_played_a_while_is_kept() {
        assert!(keeps_old_program(true, true, 600));
    }

    #[test]
    fn a_clear_pick_is_kept() {
        assert!(keeps_old_program(true, false, 0));
    }

    /// A program file this system starts: an .exe on Windows, an executable elsewhere. It opens
    /// with "#!" because a Mac only takes a Mach-O program or a script for one.
    fn put_program(dir: &Path, stem: &str, bytes: usize) -> PathBuf {
        let ext = match crate::assets::os_now() {
            "windows" => ".exe",
            "linux" => ".x86_64",
            _ => "",
        };
        let rel = PathBuf::from(format!("{stem}{ext}"));
        let p = dir.join(&rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        let mut body = b"#!/bin/sh\n".to_vec();
        body.resize(bytes, b'#');
        std::fs::write(&p, body).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        rel
    }

    /// The rules before the ones that last chose between programs.
    const OLDER_RULES: u8 = install::RULES_THAT_CHOOSE - 1;

    /// An install from an older version, left on its automatic guess between two programs that
    /// don't name the game (the bigger one won), and what it starts after the next look.
    fn exe_after_look(tag: &str, played_secs: u64, exe_rules: u8) -> Option<PathBuf> {
        let d = std::env::temp_dir().join(format!("rl-unclear-old-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let game = d.join("game");
        put_program(&game, "runtime/EntryRunner", 4_000_000);
        let guess = put_program(&game, "host/FrameHost", 30_000_000);
        let id = format!("unclear-old-{tag}");
        let id = id.as_str();
        let g = Installed { id: id.into(), name: "Night Harbor".into(), path: game, exe: Some(guess), exe_rules, setup_checked: true, played_secs, ..Default::default() };
        let mut lib = crate::library::Library::default();
        lib.installed.insert(id.into(), g.clone());
        let st = crate::tests::app_in(&d, lib);
        look_again(&st, id, &g);
        let exe = st.lib.lock().unwrap().installed.get(id).and_then(|r| r.exe.clone());
        let _ = std::fs::remove_dir_all(&d);
        exe
    }

    #[test]
    fn an_older_guess_played_briefly_is_cleared_so_the_player_is_asked() {
        assert_eq!(exe_after_look("brief", 30, OLDER_RULES), None);
    }

    #[test]
    fn an_older_guess_played_a_while_is_kept() {
        let kept = exe_after_look("long", 600, OLDER_RULES).and_then(|e| e.file_stem().map(|s| s.to_string_lossy().into_owned()));
        assert_eq!(kept.as_deref(), Some("FrameHost"));
    }

    /// The program of a game in a folder with "engine" and "Night Harbor", after the next look.
    fn found_after_look(tag: &str, has: Option<&str>, exe_rules: u8) -> Option<String> {
        let d = std::env::temp_dir().join(format!("rl-repick-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let game = d.join("game");
        let named = put_program(&game, "Night Harbor", 4_000_000);
        let engine = put_program(&game, "engine", 4_000_000);
        let exe = has.map(|h| if h == "engine" { engine } else { named });
        let g = Installed { id: tag.into(), name: "Night Harbor".into(), path: game, exe, exe_rules, setup_checked: true, ..Default::default() };
        let mut lib = crate::library::Library::default();
        lib.installed.insert(tag.into(), g.clone());
        let st = crate::tests::app_in(&d, lib);
        look_again(&st, tag, &g);
        let exe = st.lib.lock().unwrap().installed.get(tag).and_then(|r| r.exe.clone());
        let _ = std::fs::remove_dir_all(&d);
        exe.and_then(|e| e.file_stem().map(|s| s.to_string_lossy().into_owned()))
    }

    #[test]
    fn a_game_without_a_program_is_looked_at_again_by_rules_that_find_more() {
        assert_eq!(found_after_look("finds-more", None, install::RULES_THAT_CHOOSE).as_deref(), Some("Night Harbor"));
    }

    #[test]
    fn a_game_with_its_program_keeps_it_when_the_rules_only_find_more() {
        assert_eq!(found_after_look("has-one", Some("engine"), install::RULES_THAT_CHOOSE).as_deref(), Some("engine"));
    }

    #[test]
    fn older_rules_still_give_way_to_ones_that_choose_better() {
        assert_eq!(found_after_look("chooses", Some("engine"), OLDER_RULES).as_deref(), Some("Night Harbor"));
    }

    #[test]
    fn the_players_own_pick_is_never_looked_at_again() {
        let kept = exe_after_look("mine", 0, u8::MAX).and_then(|e| e.file_stem().map(|s| s.to_string_lossy().into_owned()));
        assert_eq!(kept.as_deref(), Some("FrameHost"));
    }

    /// What a Mac leaves beside "Play Hopper.bat" when it packs a release.
    const MAC_FILE: &str = "._Play Hopper.bat";

    /// Hopper, left on the Mac's file by an older version, in a folder with `files` too.
    fn left_on_mac_file(d: &Path, files: &[&str]) -> Installed {
        let _ = std::fs::remove_dir_all(d);
        let game = d.join("game");
        std::fs::create_dir_all(&game).unwrap();
        for f in files.iter().chain([&MAC_FILE]) {
            std::fs::write(game.join(f), b"@echo off").unwrap();
        }
        Installed { id: "hopper".into(), name: "Hopper".into(), path: game, exe: Some(MAC_FILE.into()), exe_rules: install::EXE_RULES, setup_checked: true, ..Default::default() }
    }

    /// A developer's own setup that says what starts the game.
    fn setup_with_a_start() -> Profile {
        serde_json::from_str(r#"{"format":1,"start":{"program":["renamed.exe"]}}"#).unwrap()
    }

    /// The game's own program after Play looked at it.
    fn after_play(d: &Path, prof: Option<&Profile>, g: &Installed) -> Option<PathBuf> {
        let mut lib = crate::library::Library::default();
        lib.installed.insert(g.id.clone(), g.clone());
        let st = crate::tests::app_in(d, lib);
        before_play(&st, &g.id, prof, g);
        let exe = st.lib.lock().unwrap().installed.get(&g.id).and_then(|r| r.exe.clone());
        let _ = std::fs::remove_dir_all(d);
        exe
    }

    fn folder(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!("rl-repick-{tag}-{}", std::process::id()))
    }

    #[test]
    fn a_game_the_player_added_isnt_left_on_a_macs_metadata_file() {
        let d = folder("own-mac-file");
        let g = Installed { local: true, ..left_on_mac_file(&d, &[]) };
        let program = put_program(&g.path, "Hopper", 4_000);
        assert_eq!(after_play(&d, None, &g), Some(program));
    }

    #[test]
    fn a_game_whose_drive_wasnt_connected_gets_its_program_once_it_is() {
        let d = folder("drive-away");
        let g = Installed { local: true, ..left_on_mac_file(&d, &[]) };
        let program = put_program(&g.path, "Hopper", 4_000);
        let mut lib = crate::library::Library::default();
        lib.installed.insert(g.id.clone(), g.clone());
        let st = crate::tests::app_in(&d, lib);
        let away = d.join("away");
        std::fs::rename(&g.path, &away).unwrap();
        before_play(&st, &g.id, None, &g);
        std::fs::rename(&away, &g.path).unwrap();
        let connected = st.lib.lock().unwrap().installed[&g.id].clone();
        before_play(&st, &g.id, None, &connected);
        let exe = st.lib.lock().unwrap().installed[&g.id].exe.clone();
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(exe, Some(program));
    }

    /// Play starts it, so it stays, though a game the launcher installed would be picked again.
    #[test]
    fn a_program_the_player_added_stays_whatever_its_name_ends_in() {
        let d = folder("own-elf");
        let g = Installed { local: true, exe: Some("hopper.elf".into()), ..left_on_mac_file(&d, &["hopper.elf"]) };
        put_program(&g.path, "Hopper", 4_000);
        assert_eq!(after_play(&d, None, &g), Some("hopper.elf".into()));
    }

    #[test]
    fn a_game_played_through_proton_gets_its_windows_script_back() {
        let d = folder("proton-mac-file");
        let g = Installed { proton: true, ..left_on_mac_file(&d, &["Play Hopper.bat"]) };
        assert_eq!(after_play(&d, None, &g), Some("Play Hopper.bat".into()));
    }

    #[test]
    fn a_program_that_cant_start_never_stands_in_for_the_profiles() {
        let d = folder("profile-mac-file");
        let g = left_on_mac_file(&d, &[]);
        let program = put_program(&g.path, "Hopper", 4_000);
        assert_eq!(after_play(&d, Some(&setup_with_a_start()), &g), Some(program));
    }

    /// Hopper, on a program that can start, though today's rules would pick another one.
    fn on_an_older_pick(d: &Path) -> Installed {
        let g = left_on_mac_file(d, &[]);
        put_program(&g.path, "Hopper", 4_000);
        let older = put_program(&g.path, "runtime/EntryRunner", 4_000);
        Installed { exe: Some(older), exe_rules: 0, ..g }
    }

    #[test]
    fn a_program_that_can_start_stays_when_the_profile_names_one() {
        let d = folder("profile-older-pick");
        let g = on_an_older_pick(&d);
        assert_eq!(after_play(&d, Some(&setup_with_a_start()), &g), g.exe);
    }

    #[test]
    fn an_older_pick_is_made_again_when_no_profile_names_the_program() {
        let d = folder("older-pick");
        let g = on_an_older_pick(&d);
        let picked = after_play(&d, None, &g).and_then(|e| e.file_stem().map(|s| s.to_string_lossy().into_owned()));
        assert_eq!(picked.as_deref(), Some("Hopper"));
    }

    /// A game an earlier launcher's installer support put somewhere else: its program, an absolute
    /// path, is never picked again, by older rules or a changed profile.
    #[test]
    fn a_program_an_earlier_installer_put_elsewhere_stays() {
        let d = std::env::temp_dir().join(format!("rl-repick-outside-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let game = d.join("game");
        put_program(&game, "Night Harbor", 4_000_000);
        let elsewhere = d.join("Program Files/Night Harbor").join(put_program(&d.join("Program Files/Night Harbor"), "harbor", 4_000_000));
        let g = Installed { id: "outside".into(), name: "Night Harbor".into(), path: game, exe: Some(elsewhere.clone()), exe_rules: 0, setup_checked: false, ..Default::default() };
        let mut lib = crate::library::Library::default();
        lib.installed.insert("outside".into(), g.clone());
        let st = crate::tests::app_in(&d, lib);
        look_again(&st, "outside", &g);
        let exe = st.lib.lock().unwrap().installed.get("outside").and_then(|r| r.exe.clone());
        let _ = std::fs::remove_dir_all(&d);
        assert_eq!(exe, Some(elsewhere));
    }
}
