//! Finds and ends the Windows programs of one game or one setup step on Linux: Close Game, Cancel
//! Setup, and the other times the launcher gives a step up.
//!
//! They don't end with what the launcher started: umu-run puts them in Steam's container, and Wine
//! gives a Windows program a session of its own and a parent that has closed. So every game and every
//! step carries a mark, an environment variable no other one has, which Linux passes on to all it
//! starts.
//!
//! Only its own Windows programs are ended. Every game shares one prefix, so Wine's own programs
//! close by themselves once those are gone: ended halfway they'd leave the prefix half made, or take
//! a game that runs beside it with them. For a setup step that goes for Proton's script and the
//! container too; a game's go with the rest of what it started (game_tree).

use std::path::Path;
use std::process::{Child, Command};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const NAME: &str = "RECOMPLAUNCHER_RUN";
/// A program does nothing yet for about a third of a second after Wine gives it its name.
const LOOK_EVERY: Duration = Duration::from_millis(50);
/// While none of a step's Windows programs is there, which can be for hours: umu-run waits for a
/// game that runs already. Wine takes longer than this to give a new one its name.
const LOOK_EVERY_IDLE: Duration = Duration::from_millis(250);
/// How long Cancel and Close Game wait for the programs to be gone. One that hasn't started yet
/// (Proton still makes the prefix) is watched on without them.
const WAIT_FOR: Duration = Duration::from_secs(1);

/// What one game or setup step starts, by its mark as /proc has it ("NAME=value").
#[derive(Clone)]
pub struct Run(String);

/// Marks what `c` will start. Not by its temp folder: every setup of a game has the same one.
pub fn mark(c: &mut Command) -> Run {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let run = format!("{}-{now}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
    c.env(NAME, &run);
    Run(format!("{NAME}={run}"))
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

/// For a setup step the launcher gives up: its Windows programs are ended, and `step`, what the
/// launcher started, closes by itself after them.
pub fn end_step(run: Run, mut step: Child) {
    end(run, move || !matches!(step.try_wait(), Ok(None)));
}

/// Ends the run's Windows programs, and any that still start, until what the launcher started has
/// ended too (`all_over`). Back as soon as those running are gone, or after WAIT_FOR.
pub fn end(run: Run, mut all_over: impl FnMut() -> bool + Send + 'static) {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut found = false;
        loop {
            // Asked before looking: once it has ended nothing new starts, so an empty look is the last.
            let over = all_over();
            let programs = programs(&run);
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

/// The run's own Windows programs, with their names (has_its_name): those that run, and those Wine
/// is still starting.
pub fn programs(run: &Run) -> Vec<(i32, String)> {
    crate::game_tree::linux::pids().filter_map(|pid| Some((pid, runs_own(pid, run)?))).collect()
}

/// The program's name, when it's one of the run's own.
fn runs_own(pid: i32, run: &Run) -> Option<String> {
    let of = |what: &str| format!("/proc/{pid}/{what}");
    let runs_in_wine = std::fs::read_link(of("exe")).is_ok_and(|exe| is_wine_loader(&exe));
    if !runs_in_wine {
        return None;
    }
    let marked = std::fs::read(of("environ")).is_ok_and(|e| e.split(|b| *b == 0).any(|v| v == run.0.as_bytes()));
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
/// wineboot making the prefix): from Windows' system folder, and working in Windows' folder. A game's
/// or a step's own cmd.exe is from there too, but works in the game's folder.
fn is_wines_own(name: &str, cwd: &Path) -> bool {
    let from_system = name.to_lowercase().starts_with(r"c:\windows\system32\");
    from_system && format!("{}/", cwd.display()).contains("/drive_c/windows/")
}

/// A program as Wine runs it, for tests: this test program under the name of Wine's loader, called
/// what Windows would call it, and started by the test itself, so no game's group or parents lead to
/// it.
#[cfg(test)]
pub mod stand_in {
    use super::*;
    use std::os::unix::process::CommandExt;
    use std::path::PathBuf;
    use std::process::Stdio;

    const RUNS_FOR: &str = "RL_TEST_WINDOWS_PROGRAM";

    /// Not a test: what the stand-in runs.
    #[test]
    fn program() {
        let Ok(ms) = std::env::var(RUNS_FOR) else { return };
        std::thread::sleep(Duration::from_millis(ms.parse().unwrap()));
    }

    /// Its folder, with a Windows folder in it. Ended and deleted with it.
    pub struct Wine {
        dir: PathBuf,
        programs: Vec<Child>,
    }

    impl Wine {
        pub fn new(test: &str) -> Wine {
            // Next to the test program, so that can be linked instead of copied (one drive).
            let me = std::env::current_exe().unwrap();
            let dir = me.parent().unwrap().join(format!("rl-wine-{}-{test}", std::process::id()));
            std::fs::create_dir_all(dir.join("drive_c/windows")).unwrap();
            let loader = dir.join("wine64-preloader");
            std::fs::hard_link(&me, &loader).or_else(|_| std::fs::copy(&me, &loader).map(|_| ())).unwrap();
            Wine { dir, programs: vec![] }
        }

        /// Starts a program with the run's mark, back once Linux shows its name. Its place in
        /// `ended`.
        pub fn start(&mut self, run: &Run, name: &str, folder: &str, ms: u64) -> usize {
            let (key, value) = run.0.split_once('=').unwrap();
            let mut c = Command::new(self.dir.join("wine64-preloader"));
            c.arg0(name).args(["--exact", "windows_programs::stand_in::program"]).current_dir(self.dir.join(folder));
            c.env(key, value).env(RUNS_FOR, ms.to_string()).process_group(0);
            c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            self.programs.push(c.spawn().unwrap());
            self.programs.len() - 1
        }

        /// Starts a game's own program, for ten minutes.
        pub fn start_game(&mut self, run: &Run) -> usize {
            self.start(run, r"Z:\games\a\game.exe", "", 600_000)
        }

        pub fn ended(&mut self, program: usize) -> bool {
            self.programs[program].try_wait().unwrap().is_some()
        }
    }

    impl Drop for Wine {
        fn drop(&mut self) {
            for p in &mut self.programs {
                let _ = p.kill();
                let _ = p.wait();
            }
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    /// The mark of a game or step that starts now.
    pub fn new_run() -> Run {
        mark(&mut Command::new("game"))
    }
}

#[cfg(test)]
mod tests {
    use super::stand_in::{new_run, Wine};
    use super::*;

    /// A setup step's own start, which closes by itself a moment after its programs.
    fn step() -> Child {
        Command::new("sleep").arg("1").spawn().unwrap()
    }

    #[test]
    fn cancel_setup_ends_the_steps_windows_program() {
        let (mut wine, run) = (Wine::new("step"), new_run());
        let setup = wine.start(&run, r"Z:\games\a\setup.exe", "", 600_000);
        end_step(run, step());
        assert!(wine.ended(setup));
    }

    #[test]
    fn cancel_setup_leaves_a_game_that_runs_beside_it() {
        let mut wine = Wine::new("step-beside");
        let game = wine.start_game(&new_run());
        end_step(new_run(), step());
        assert!(!wine.ended(game));
    }

    #[test]
    fn cancel_setup_leaves_wines_own_programs() {
        let (mut wine, run) = (Wine::new("step-wines"), new_run());
        let services = wine.start(&run, r"C:\windows\system32\services.exe", "drive_c/windows", 600_000);
        end_step(run, step());
        assert!(!wine.ended(services));
    }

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
