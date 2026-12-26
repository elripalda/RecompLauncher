//! Follows a game from its start until it's really closed: play time, Close Game and the save copied
//! after it all wait for this.
//!
//! The program the launcher started can close while the game goes on. A small launcher opens the
//! game and closes, and some games close and start themselves again (back to their title screen, or
//! for a setting that needs a restart), at any moment and more than once.

use crate::game_tree::{self, GameSeen, Tree};
use crate::play_host::Game;
use crate::trail;
use std::convert::Infallible;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::oneshot::Receiver;

/// How long each step may take. Players always get `NORMAL`; tests shorten it.
#[derive(Clone, Copy)]
pub struct Timing {
    /// Closed this soon after Play, a program was a hand-off: any program running from the game's
    /// folder is the game. Later, only the game's own program started again is: something else left
    /// open there (an updater, a mod tool) doesn't keep a closed game playing.
    pub hand_off: Duration,
    /// How often the programs are looked at once the first one has closed.
    pub look_every: Duration,
    /// How long the next program may take to show, while something the game started still runs that
    /// could be about to start it. With nothing left running, a closed game is closed at once.
    pub gap: Duration,
}

pub const NORMAL: Timing = Timing { hand_off: Duration::from_secs(180), look_every: Duration::from_secs(5), gap: Duration::from_secs(3) };

/// How often the next program is looked for during `Timing::gap`.
const GAP_LOOK: Duration = Duration::from_millis(100);
/// The longest a game is followed after its first program closed.
const LONGEST: Duration = Duration::from_secs(24 * 3600);
/// Where the programs running from a folder can be looked for (`programs_running_in`).
const SEES_PROGRAMS: bool = cfg!(any(windows, target_os = "linux"));

/// How a game ended.
#[derive(Debug, PartialEq)]
pub struct Ended {
    /// Its exit code. None when the player closed it, and when it started itself again: the first
    /// program's code only said that, and how the last one ended isn't known.
    pub code: Option<i32>,
    /// The launch options' wrapper ended before the game ever ran, so the code is the wrapper's.
    pub wrapper_failed: bool,
}

const CLOSED_BY_PLAYER: Ended = Ended { code: None, wrapper_failed: false };

/// A game being played.
pub struct Playing {
    pub id: String,
    /// The game's program as Play picked it, not the wrapper or Proton around it.
    pub program: PathBuf,
    /// The folder its programs run from.
    pub dir: PathBuf,
    pub tree: Arc<Tree>,
    pub seen: Option<Arc<GameSeen>>,
    pub timing: Timing,
}

/// What a look found running.
#[derive(Clone, Copy, PartialEq)]
enum Found {
    OwnProgram,
    Another,
}

impl Playing {
    /// Waits until the game is closed, by itself or by the player (`close`).
    pub async fn until_closed(self, mut game: Game, mut close: Receiver<()>) -> Ended {
        let started = Instant::now();
        let own = Mutex::new(vec![real_file(&self.program)]);
        let first = tokio::select! {
            code = game.wait() => Some(code),
            _ = &mut close => None,
            never = self.keep_noting_own(&own) => match never {},
        };
        let own = own.into_inner().unwrap();
        let Some(code) = first else {
            self.end_programs(None).await;
            // Its first program too, when it couldn't be followed (and it's waited for).
            game.kill().await;
            return CLOSED_BY_PLAYER;
        };
        let wrapper_failed = self.seen.as_ref().is_some_and(|w| w.wrapper_failed(code));
        let any_program = started.elapsed() < self.timing.hand_off;
        let first_closed = Instant::now();
        let (mut looks, mut own_looks) = (0, 0);
        while first_closed.elapsed() < LONGEST {
            let next = tokio::select! {
                found = self.runs_on(&own, any_program) => found,
                _ = &mut close => {
                    self.end_programs(Some((&own, any_program))).await;
                    return CLOSED_BY_PLAYER;
                }
            };
            let Some(found) = next else { break };
            if looks == 0 {
                trail::note(format!("{}: its program closed (code {code:?}), but the game runs on from its folder", self.id));
            }
            looks += 1;
            own_looks += u32::from(found == Found::OwnProgram);
            tokio::select! {
                _ = tokio::time::sleep(self.timing.look_every) => {}
                _ = &mut close => {
                    self.end_programs(Some((&own, any_program))).await;
                    return CLOSED_BY_PLAYER;
                }
            }
        }
        // Seen once can be a second copy of a crashed game's program on its way out; seen again, the
        // game started itself again.
        let restarted = own_looks > 1;
        Ended { code: code.filter(|_| !restarted), wrapper_failed: wrapper_failed && looks == 0 }
    }

    /// Some games run as another file than the one Play starts: a start script, or an AppImage's
    /// AppRun, runs the real program. Which one is noted while it plays, from what the game itself
    /// started, since it's too late once it has closed.
    async fn keep_noting_own(&self, own: &Mutex<Vec<PathBuf>>) -> Infallible {
        loop {
            tokio::time::sleep(self.timing.hand_off).await;
            let (dir, tree) = (self.dir.clone(), self.tree.clone());
            let known = own.lock().unwrap().clone();
            let look = move || (!crate::programs_of(&known).is_empty(), programs_started_in(&dir, &tree));
            let (known_runs, running) = blocking(look).await.unwrap_or_default();
            if known_runs {
                break;
            }
            if !running.is_empty() {
                *own.lock().unwrap() = running;
            }
        }
        std::future::pending().await
    }

    /// What of the game runs now, or starts within the gap.
    async fn runs_on(&self, own: &[PathBuf], any_program: bool) -> Option<Found> {
        // Under Proton its own services stay a moment after every game, so they'd make each quit
        // wait out the gap. And there's nothing to wait for where programs can't be looked for.
        let no_wait = crate::proton::needed_for(&self.program) || !SEES_PROGRAMS;
        let wait = if no_wait { Duration::ZERO } else { self.timing.gap };
        let since = Instant::now();
        loop {
            let (dir, tree, files) = (self.dir.clone(), self.tree.clone(), own.to_vec());
            let look = move || {
                // Asked before the look: what started the game and closed in between is then still
                // counted, and the game is found.
                let left = tree.any_left();
                (find(&files, &dir, any_program, left), left)
            };
            let (found, left) = blocking(look).await?;
            if found.is_some() || !left || since.elapsed() >= wait {
                return found;
            }
            tokio::time::sleep(GAP_LOOK).await;
        }
    }

    /// Close Game, from any of its buttons (#842): every program the game started is ended, not only
    /// the one the launcher started (the game a small launcher of its own or a start script opened,
    /// the game Proton runs). Once the first one has closed (`after`), also what kept it showing as
    /// playing: its own program, and in a hand-off whatever runs from its folder.
    async fn end_programs(&self, after: Option<(&[PathBuf], bool)>) {
        let (dir, tree) = (self.dir.clone(), self.tree.clone());
        let after = after.map(|(own, any_program)| (own.to_vec(), any_program));
        let end = move || {
            let started = tree.end();
            let Some((own, any_program)) = after else { return (started, 0) };
            let from_folder = if any_program { game_tree::end_programs_in(&dir) } else { 0 };
            (started, from_folder + game_tree::end_programs_of(&own))
        };
        let (started, others) = blocking(end).await.unwrap_or_default();
        trail::note(format!("{}: Close Game: {started} of the programs it started ended, and {others} running from its folder", self.id));
    }
}

fn find(own: &[PathBuf], dir: &Path, any_program: bool, tree_left: bool) -> Option<Found> {
    if !crate::programs_of(own).is_empty() {
        return Some(Found::OwnProgram);
    }
    // Where programs can't be looked for, the game's own group says it runs on.
    let another = any_program && (crate::still_running_in(dir) || (!SEES_PROGRAMS && tree_left));
    another.then_some(Found::Another)
}

/// The files of the programs the game started that run from its folder.
fn programs_started_in(dir: &Path, tree: &Tree) -> Vec<PathBuf> {
    let dir = if cfg!(windows) { dir.to_path_buf() } else { real_file(dir) };
    let started = crate::programs_running_in(&dir).into_iter().filter(|(pid, _)| tree.holds(*pid));
    started.filter_map(|(pid, _)| crate::program_file(pid)).map(|f| real_file(&f)).collect()
}

/// A file by its one real path, so links to it (an AppImage's AppRun, a home folder that is a link)
/// don't make it another.
pub(crate) fn real_file(f: &Path) -> PathBuf {
    std::fs::canonicalize(f).unwrap_or_else(|_| f.to_path_buf())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    tokio::task::spawn_blocking(f).await.ok()
}

/// A stand-in game plays through a plan: steps with "|" between them, each "how long it runs, its
/// exit code, what it does as it closes". A step is played by the program the step before started.
#[cfg(all(test, any(windows, target_os = "linux")))]
mod tests {
    use super::*;
    use std::process::{Child, Command, Stdio};

    const PLAN: &str = "RL_TEST_GAME_PLAN";
    const FOREVER: &str = "600000,0";
    const QUICK: Timing = Timing { hand_off: Duration::from_millis(400), look_every: Duration::from_millis(100), gap: Duration::from_millis(200) };
    /// For a game that starts again a second after closing. It then plays longer than this wait, so
    /// the wait alone never looks like following it.
    const PATIENT: Timing = Timing { gap: Duration::from_secs(3), ..QUICK };

    /// Not a test: what a stand-in program runs (see `Folder::add`).
    #[test]
    fn stand_in() {
        let Ok(plan) = std::env::var(PLAN) else { return };
        let (step, next) = plan.split_once('|').unwrap_or((&plan, FOREVER));
        let step: Vec<&str> = step.split(',').collect();
        std::thread::sleep(Duration::from_millis(step[0].parse().unwrap()));
        let me = std::env::current_exe().unwrap();
        let then = step.get(2).copied().unwrap_or_default();
        match then.split_once(' ').unwrap_or((then, "")) {
            ("again", _) => drop(play(&me, next).spawn().unwrap()),
            ("again-later", _) => drop(play_later(&me, next).spawn().unwrap()),
            ("opens", other) => drop(play(&me.with_file_name(file(other)), next).spawn().unwrap()),
            _ => {}
        }
        std::process::exit(step[1].parse().unwrap());
    }

    fn file(name: &str) -> String {
        format!("{name}{}", std::env::consts::EXE_SUFFIX)
    }

    const ARGS: [&str; 3] = ["--exact", "still_playing::tests::stand_in", "--nocapture"];

    fn play(program: &Path, plan: &str) -> Command {
        let mut cmd = Command::new(program);
        cmd.args(ARGS).env(PLAN, plan).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        cmd
    }

    /// Through a shell that waits a second first, so for a moment no program of the game runs.
    fn play_later(program: &Path, plan: &str) -> Command {
        let line = format!("\"{}\" {}", program.display(), ARGS.join(" "));
        #[cfg(windows)]
        let mut cmd = {
            use std::os::windows::process::CommandExt;
            let mut cmd = Command::new("cmd");
            cmd.raw_arg(format!("/s /c \"ping -n 2 127.0.0.1 >nul & {line}\""));
            cmd
        };
        #[cfg(not(windows))]
        let mut cmd = {
            let mut cmd = Command::new("sh");
            cmd.args(["-c", &format!("sleep 1; {line}")]);
            cmd
        };
        cmd.env(PLAN, plan).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        cmd
    }

    /// A game's folder with stand-in programs in it, all closed and deleted with it.
    struct Folder(PathBuf);

    impl Folder {
        fn new(test: &str) -> Folder {
            // Next to the test program, so it can be linked there instead of copied (one drive).
            let me = std::env::current_exe().unwrap();
            let dir = me.parent().unwrap().join(format!("rl-still-playing-{}", std::process::id())).join(test);
            std::fs::create_dir_all(&dir).unwrap();
            Folder(dir)
        }

        fn add(&self, name: &str) -> PathBuf {
            let me = std::env::current_exe().unwrap();
            let program = self.0.join(file(name));
            std::fs::hard_link(&me, &program).or_else(|_| std::fs::copy(&me, &program).map(|_| ())).unwrap();
            program
        }

        fn playing(&self, program: &Path, game: &Game, timing: Timing) -> Playing {
            Playing { id: "stand-in".into(), program: program.into(), dir: self.0.clone(), tree: Arc::new(Tree::of(game, true)), seen: None, timing }
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            game_tree::end_programs_in(&self.0);
            let _ = std::fs::remove_dir_all(&self.0);
            // The folder they all share, once the last test is done with it.
            let _ = std::fs::remove_dir(self.0.parent().unwrap());
        }
    }

    fn start(cmd: Command) -> Game {
        let mut cmd = tokio::process::Command::from(cmd);
        #[cfg(unix)]
        game_tree::lead_own_group(&mut cmd);
        Game::Own(cmd.spawn().unwrap())
    }

    /// Plays `plan` with the folder's program until it's closed: how it ended, and after how long.
    async fn played(folder: &Folder, program: &Path, plan: &str, timing: Timing) -> (Ended, Duration) {
        let started = Instant::now();
        let game = start(play(program, plan));
        let (_close, closed) = tokio::sync::oneshot::channel();
        let ended = folder.playing(program, &game, timing).until_closed(game, closed).await;
        (ended, started.elapsed())
    }

    const SCRIPT: &str = if cfg!(windows) { "start.cmd" } else { "start.sh" };

    /// The folder's start script, running these lines.
    fn run_script(folder: &Folder, lines: &str, plan: &str) -> Command {
        let script = folder.0.join(SCRIPT);
        std::fs::write(&script, lines).unwrap();
        let mut cmd = Command::new(if cfg!(windows) { "cmd" } else { "sh" });
        cmd.args(cfg!(windows).then_some("/c")).arg(&script).env(PLAN, plan).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        cmd
    }

    fn runs(program: &Path) -> bool {
        !crate::programs_of(&[real_file(program)]).is_empty()
    }

    async fn until(what: &str, done: impl Fn() -> bool) {
        let started = Instant::now();
        while !done() {
            assert!(started.elapsed() < Duration::from_secs(20), "timed out waiting: {what}");
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }

    fn end(mut other: Child) {
        let _ = other.kill();
        let _ = other.wait();
    }

    #[tokio::test]
    async fn a_game_that_starts_itself_again_after_the_limit_is_followed_each_time() {
        let folder = Folder::new("again");
        let game = folder.add("game");
        let (ended, lasted) = played(&folder, &game, "1000,3,again|1000,3,again|1000,0", QUICK).await;
        assert!(lasted >= Duration::from_secs(3), "it was followed to the end: {lasted:?}");
        assert!(!runs(&game));
        assert_eq!(ended, CLOSED_BY_PLAYER, "the code it restarted with isn't a crash");
    }

    #[tokio::test]
    async fn a_game_that_starts_again_a_moment_after_closing_is_followed() {
        let folder = Folder::new("again-later");
        let game = folder.add("game");
        let (_, lasted) = played(&folder, &game, "1000,0,again-later|4000,0", PATIENT).await;
        assert!(lasted >= Duration::from_secs(5), "it was followed to the end: {lasted:?}");
    }

    #[tokio::test]
    async fn a_helper_left_open_after_the_limit_does_not_keep_the_game_playing() {
        let folder = Folder::new("helper");
        let (game, tool) = (folder.add("game"), folder.add("mod-tool"));
        let (ended, _) = played(&folder, &game, "1000,0,opens mod-tool", QUICK).await;
        assert_eq!(ended.code, Some(0));
        until("the tool to be running", || runs(&tool)).await;
    }

    #[tokio::test]
    async fn a_normal_quit_is_closed_at_once() {
        let folder = Folder::new("quit");
        let game = folder.add("game");
        let slow = Timing { look_every: Duration::from_secs(60), gap: Duration::from_secs(60), ..QUICK };
        let (ended, lasted) = played(&folder, &game, "1000,0", slow).await;
        assert_eq!(ended.code, Some(0));
        assert!(lasted < Duration::from_secs(10), "{lasted:?}");
    }

    #[tokio::test]
    async fn a_crash_keeps_its_code() {
        let folder = Folder::new("crash");
        let game = folder.add("game");
        let (ended, _) = played(&folder, &game, "1000,3", QUICK).await;
        assert_eq!(ended.code, Some(3));
    }

    #[tokio::test]
    async fn close_game_ends_the_program_that_started_again_and_leaves_another_game_in_the_folder() {
        let folder = Folder::new("close");
        let (program, other) = (folder.add("game"), folder.add("other-game"));
        let other_game = play(&other, FOREVER).spawn().unwrap();
        let game = start(play(&program, "1000,3,again|600000,0"));
        let first = game.id().unwrap();
        let (close, closed) = tokio::sync::oneshot::channel();
        let playing = tokio::spawn(folder.playing(&program, &game, QUICK).until_closed(game, closed));
        let own = [real_file(&program)];
        until("the game to be running again", || crate::programs_of(&own).iter().any(|pid| *pid != first)).await;
        until("the first one to have closed", || !crate::programs_of(&own).contains(&first)).await;
        close.send(()).unwrap();
        let ended = playing.await.unwrap();
        until("the game to be closed", || !runs(&program)).await;
        let other_stayed = runs(&other);
        end(other_game);
        assert_eq!(ended, CLOSED_BY_PLAYER);
        assert!(other_stayed);
    }

    #[tokio::test]
    async fn another_game_in_the_folder_does_not_keep_this_one_playing() {
        let folder = Folder::new("pack");
        let (program, other) = (folder.add("game"), folder.add("other-game"));
        let other_game = play(&other, FOREVER).spawn().unwrap();
        let (ended, lasted) = played(&folder, &program, "1000,0", QUICK).await;
        end(other_game);
        assert_eq!(ended.code, Some(0));
        assert!(lasted < Duration::from_secs(10), "{lasted:?}");
    }

    #[tokio::test]
    async fn a_game_a_small_launcher_opened_is_followed_when_it_starts_again_later() {
        let folder = Folder::new("hand-off");
        let (launcher, _game) = (folder.add("launcher"), folder.add("game"));
        // The launcher has to close before the limit, however slowly it starts.
        let timing = Timing { hand_off: Duration::from_secs(10), ..PATIENT };
        let (_, lasted) = played(&folder, &launcher, "100,0,opens game|1000,0,again-later|4000,0", timing).await;
        assert!(lasted >= Duration::from_secs(5), "it was followed to the end: {lasted:?}");
    }

    #[tokio::test]
    async fn a_game_its_start_script_runs_is_followed_when_it_starts_again() {
        let folder = Folder::new("script");
        let game = folder.add("game");
        let started = Instant::now();
        let running = start(run_script(&folder, &format!("\"{}\" {}\n", game.display(), ARGS.join(" ")), "1500,0,again|1500,0"));
        let (_close, closed) = tokio::sync::oneshot::channel();
        folder.playing(&folder.0.join(SCRIPT), &running, QUICK).until_closed(running, closed).await;
        assert!(started.elapsed() >= Duration::from_secs(3), "it was followed to the end: {:?}", started.elapsed());
    }

    /// As the copy Steam started starts it: not the launcher's own child.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_game_steam_started_is_followed_when_it_starts_again() {
        let folder = Folder::new("steam");
        let program = folder.add("game");
        let started = Instant::now();
        let child = play(&program, "1000,3,again|1000,0").spawn().unwrap();
        let game = Game::Hosted(crate::play_host::hosted::Hosted::open(child.id()).unwrap());
        let (_close, closed) = tokio::sync::oneshot::channel();
        folder.playing(&program, &game, QUICK).until_closed(game, closed).await;
        assert!(started.elapsed() >= Duration::from_secs(2), "it was followed to the end: {:?}", started.elapsed());
        end(child);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_game_behind_a_wrapper_is_followed_when_it_starts_again() {
        let folder = Folder::new("wrapper");
        let program = folder.add("game");
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "\"$0\" \"$@\"; exit $?"]).arg(&program).args(ARGS).env(PLAN, "1000,3,again|1000,0").stdout(Stdio::null());
        let started = Instant::now();
        let game = start(cmd);
        let (_close, closed) = tokio::sync::oneshot::channel();
        folder.playing(&program, &game, QUICK).until_closed(game, closed).await;
        assert!(started.elapsed() >= Duration::from_secs(2), "it was followed to the end: {:?}", started.elapsed());
    }

    /// "crash" in its name makes it look like a helper (`leftover_helper`), and its start script
    /// opened a tool beside it.
    #[tokio::test]
    async fn a_game_named_like_a_helper_is_still_the_one_followed() {
        let folder = Folder::new("named-crash");
        let (program, tool) = (folder.add("crash-game"), folder.add("mod-tool"));
        let (tool_line, game_line) = (format!("\"{}\" {}", tool.display(), ARGS.join(" ")), format!("\"{}\" {}", program.display(), ARGS.join(" ")));
        let both = if cfg!(windows) { format!("start /b \"\" {tool_line}\n{game_line}\n") } else { format!("{tool_line} &\n{game_line}\n") };
        let game = start(run_script(&folder, &both, FOREVER));
        until("both to be running", || runs(&program) && runs(&tool)).await;
        let tree = Arc::new(Tree::of(&game, true));
        let own = Mutex::new(vec![real_file(&program)]);
        let playing = Playing { tree, ..folder.playing(&program, &game, QUICK) };
        let _ = tokio::time::timeout(Duration::from_secs(1), playing.keep_noting_own(&own)).await;
        assert_eq!(own.into_inner().unwrap(), [real_file(&program)]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_apprun_that_is_a_link_to_the_game_is_followed_when_it_starts_again() {
        let folder = Folder::new("apprun");
        let game = folder.add("game");
        let apprun = folder.0.join("AppRun");
        std::os::unix::fs::symlink(&game, &apprun).unwrap();
        let (_, lasted) = played(&folder, &apprun, "1000,0,again|1000,0", QUICK).await;
        assert!(lasted >= Duration::from_secs(2), "it was followed to the end: {lasted:?}");
    }
}
