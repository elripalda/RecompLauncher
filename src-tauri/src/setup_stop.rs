//! Ends a Windows setup step on Linux: Cancel, and the other times the launcher gives a step up.
//!
//! Its program doesn't end with what the launcher started: umu-run puts it in Steam's container,
//! and Wine gives a Windows program a session of its own. So every step carries a mark, an
//! environment variable no other step or game has, which Linux passes on to all it starts.
//!
//! Only the step's own Windows programs are ended. Every game shares one prefix, so Wine's own
//! programs, Proton's script and the container close by themselves once those are gone: ended
//! halfway they'd leave the prefix half made, or take a game that runs beside the step with them.

use std::path::Path;
use std::process::{Child, Command};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const NAME: &str = "RECOMPLAUNCHER_SETUP_RUN";
/// A program does nothing yet for about a third of a second after Wine gives it its name.
const LOOK_EVERY: Duration = Duration::from_millis(50);
/// While none of the step's Windows programs is there, which can be for hours: umu-run waits for a
/// game that runs already. Wine takes longer than this to give a new one its name.
const LOOK_EVERY_IDLE: Duration = Duration::from_millis(250);
/// How long Cancel waits for the step's programs. A step whose program hasn't started yet (Proton
/// still makes the prefix) is watched on without it.
const WAIT_FOR: Duration = Duration::from_secs(1);

/// Marks what `c` will start. Not by its temp folder: every setup of a game has the same one.
pub fn mark(c: &mut Command) -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let run = format!("{}-{now}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
    c.env(NAME, &run);
    format!("{NAME}={run}")
}

/// Starts the step from a thread that stays until it has ended. The step is killed when the thread
/// that started it ends (die_with_launcher), and after Cancel it can outlast the setup's own.
pub fn start(mut c: Command) -> std::io::Result<Child> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let started = crate::spawn_just_written(&mut c);
        let pid = started.as_ref().map(Child::id).ok();
        let _ = tx.send(started);
        while pid.is_some_and(|p| Path::new(&format!("/proc/{p}")).exists()) {
            std::thread::sleep(Duration::from_secs(1));
        }
    });
    rx.recv().unwrap_or_else(|e| Err(std::io::Error::other(e)))
}

/// Ends the Windows programs with this mark, and any that still start, until what the launcher
/// started (`step`) has ended too. Back as soon as those running are gone, or after WAIT_FOR.
pub fn end(mark: String, mut step: Child) {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut found = false;
        loop {
            // Asked before looking: once it has ended nothing new starts, so an empty look is the last.
            let over = !matches!(step.try_wait(), Ok(None));
            let programs = programs(&mark);
            for (pid, _) in programs.iter().filter(|(_, name)| has_its_name(name)) {
                found = true;
                crate::game_tree::end_program(*pid);
            }
            let none = programs.is_empty();
            if none && (found || over) {
                let _ = tx.send(());
            }
            if none && over {
                return;
            }
            std::thread::sleep(if none { LOOK_EVERY_IDLE } else { LOOK_EVERY });
        }
    });
    let _ = rx.recv_timeout(WAIT_FOR);
}

/// The step's own Windows programs, with their names (has_its_name): those that run, and those Wine
/// is still starting.
fn programs(mark: &str) -> Vec<(i32, String)> {
    let Ok(dir) = std::fs::read_dir("/proc") else { return vec![] };
    let pids = dir.flatten().filter_map(|e| e.file_name().to_str().and_then(|n| n.parse::<i32>().ok()));
    pids.filter_map(|pid| Some((pid, steps_own(pid, mark)?))).collect()
}

/// The program's name, when it's one of the step's own.
fn steps_own(pid: i32, mark: &str) -> Option<String> {
    let of = |what: &str| format!("/proc/{pid}/{what}");
    let runs_in_wine = std::fs::read_link(of("exe")).is_ok_and(|exe| is_wine_loader(&exe));
    if !runs_in_wine {
        return None;
    }
    let marked = std::fs::read(of("environ")).is_ok_and(|e| e.split(|b| *b == 0).any(|v| v == mark.as_bytes()));
    if !marked {
        return None;
    }
    // Its name before where it works: Wine gives it the name last.
    let line = std::fs::read(of("cmdline")).unwrap_or_default();
    let name = String::from_utf8_lossy(line.split(|b| *b == 0).next().unwrap_or_default()).into_owned();
    let cwd = std::fs::read_link(of("cwd")).ok()?;
    (!is_wines_own(&name, &cwd)).then_some(name)
}

/// What Linux runs for every Windows program: wine, wine64, wine-preloader, wine64-preloader.
fn is_wine_loader(exe: &Path) -> bool {
    let file = exe.file_name().unwrap_or_default().to_string_lossy();
    file.starts_with("wine") && file != "wineserver"
}

/// Whether Wine has given a program its Windows name. Until then it's called what Linux started
/// (.../bin/wine), and Wine may still be starting its wineserver or making the prefix for it. Ended
/// then, it can leave a wineserver no program ever reached: that one never closes, and umu-run
/// waits for it before every game.
fn has_its_name(name: &str) -> bool {
    let file = name.rsplit('/').next().unwrap_or_default();
    !["", "wine", "wine64", "wine-preloader", "wine64-preloader"].contains(&file)
}

/// Whether it's a program Wine started for the whole prefix (services.exe, explorer.exe's desktop,
/// wineboot making the prefix): from Windows' system folder, and working in Windows' folder. A
/// step's own cmd.exe is from there too, but works in the game's folder.
fn is_wines_own(name: &str, cwd: &Path) -> bool {
    let from_system = name.to_lowercase().starts_with(r"c:\windows\system32\");
    from_system && format!("{}/", cwd.display()).contains("/drive_c/windows/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_wine_runs_for_every_game_is_its_own() {
        let windows = Path::new("/home/a/proton/pfx/drive_c/windows");
        assert!(is_wines_own(r"C:\windows\system32\services.exe", windows));
        assert!(is_wines_own(r"C:\windows\system32\explorer.exe", &windows.join("system32")));
    }

    #[test]
    fn a_steps_own_cmd_isnt_wines() {
        assert!(!is_wines_own(r"C:\windows\system32\cmd.exe", Path::new("/games/a")));
    }

    #[test]
    fn a_steps_program_that_works_in_windows_folder_isnt_wines() {
        assert!(!is_wines_own(r"Z:\games\a\setup.exe", Path::new("/home/a/proton/pfx/drive_c/windows")));
    }

    #[test]
    fn a_program_wine_still_starts_has_no_name_yet() {
        assert!(!has_its_name("/opt/proton/files/lib/wine/x86_64-unix/wine"));
        assert!(has_its_name(r"Z:\games\a\setup.exe"));
        assert!(has_its_name("winesetup.exe"));
    }

    #[test]
    fn the_wineserver_isnt_a_windows_program() {
        assert!(is_wine_loader(Path::new("/opt/proton/files/bin/wine64-preloader")));
        assert!(!is_wine_loader(Path::new("/opt/proton/files/bin/wineserver")));
    }
}
