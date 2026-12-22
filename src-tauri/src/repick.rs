//! The program Play starts for a game the launcher doesn't manage, picked again when the
//! launcher's rules for picking it (install::EXE_RULES) or the catalog's profile for it changed
//! since it was picked. The player's own pick, and a program outside the game's folder (one an
//! older launcher's installer support found), are never picked again.

#[cfg(mobile)]
#[allow(unused_imports)]
use crate::mobile::*;
use crate::install;
use crate::library::Installed;
use crate::App;

fn names(g: &Installed) -> Vec<String> {
    let mut n = vec![g.name.clone()];
    if let Some(r) = g.repo.rsplit(['/', ':']).next().filter(|r| !r.is_empty()) {
        n.push(r.to_string());
    }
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

/// Looks at the game's program again when it has to, and writes the new pick down. Asked by Play,
/// shortcuts and the game's page.
pub fn look_again(st: &App, id: &str, g: &Installed) {
    if g.local {
        return;
    }
    let mut g = g.clone();
    // Left on something that can't start (a disc image or an archive picked by mistake): picked
    // again, or asked.
    if g.exe.as_ref().is_some_and(|e| crate::not_a_program(&g.path.join(e)).is_some()) {
        crate::trail::note(format!("Play {id}: its program was set to a file that can't start, picked again"));
        g.exe = None;
        g.exe_rules = 0;
        g.setup_checked = false;
    }
    if g.setup_checked && g.exe_rules >= install::EXE_RULES {
        return;
    }
    let os = crate::assets::os_now();
    let n = names(&g);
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
