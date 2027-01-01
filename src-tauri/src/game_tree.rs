//! Everything a game started, so Close Game ends all of it (#842).
//!
//! Close Game used to end only the program the launcher started. The rest kept running: the game a
//! small launcher of its own opens, the game a .bat or a start script runs, the game Proton runs on
//! Linux, and a game that runs on after the program that opened it has closed.
//!
//! Windows: the game's program goes in a job as it starts, and every program it starts goes in the
//! same job, even after its parent has closed. The job is only for finding and ending them. It
//! doesn't end the game when the launcher closes or crashes (no kill-on-close), and a program that
//! asks to start one outside it (CREATE_BREAKAWAY_FROM_JOB) still can, as it could before.
//!
//! Linux and macOS: the game's program leads a process group of its own (`lead_own_group`), and
//! every program it starts stays in that group, even after its parent has closed. On Linux the
//! programs that made a session of their own (the sandbox Proton runs a game in can) are found too,
//! through their parents. The Windows programs Wine runs have neither its group nor its parents:
//! those are found by the mark they carry (windows_programs).

use crate::play_host::Game;
#[cfg(target_os = "linux")]
use crate::windows_programs::{self, Run};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// The programs a game started, from its first one on.
pub struct Tree {
    #[cfg(windows)]
    job: Option<job::Job>,
    #[cfg(unix)]
    group: Option<i32>,
    /// A Windows game's mark.
    #[cfg(target_os = "linux")]
    windows: Option<Run>,
}

#[cfg(windows)]
impl Tree {
    /// For a game's program that has just started. Nothing here can keep the game from starting:
    /// when Windows won't make the job, Close Game ends its first program only, as it did before.
    pub fn of(game: &Game, _own_group: bool) -> Tree {
        Tree { job: game.id().and_then(job::for_game) }
    }

    /// Whether Close Game can end what the game's program started.
    pub fn followed(&self) -> bool {
        self.job.is_some()
    }

    /// Ends every program in it. How many were still running.
    pub fn end(&self) -> usize {
        self.job.as_ref().map_or(0, job::end)
    }

    /// Whether a program the game started still runs.
    pub fn any_left(&self) -> bool {
        self.job.as_ref().is_some_and(|j| job::running(j) > 0)
    }

    /// Its job finds them all.
    pub fn windows_program_left(&self) -> bool {
        false
    }

    /// Whether this running program is one the game started.
    pub fn holds(&self, pid: u32) -> bool {
        self.job.as_ref().is_some_and(|j| job::holds(j, pid))
    }
}

#[cfg(unix)]
impl Tree {
    /// For a game's program that has just started. `own_group`: it was started with
    /// `lead_own_group`. Without that, Close Game ends its first program only, as it did before.
    pub fn of(game: &Game, own_group: bool) -> Tree {
        let group = game.id().filter(|_| own_group).and_then(|pid| i32::try_from(pid).ok());
        Tree {
            group,
            #[cfg(target_os = "linux")]
            windows: None,
        }
    }

    /// The same, for a game that Proton or Wine runs: its Windows programs by the mark it was started
    /// with.
    #[cfg(target_os = "linux")]
    pub fn with_windows_programs(self, windows: Option<Run>) -> Tree {
        Tree { windows, ..self }
    }

    /// Whether Close Game can end what the game's program started.
    pub fn followed(&self) -> bool {
        self.group.is_some()
    }

    /// Ends every program in it. How many were still running (macOS can't list them: 1 when any
    /// was).
    #[cfg(not(target_os = "linux"))]
    pub fn end(&self) -> usize {
        self.group.map_or(0, group::end)
    }

    /// Ends every program in it, and waits a moment until its Windows programs are gone. How many
    /// were still running.
    #[cfg(target_os = "linux")]
    pub fn end(&self) -> usize {
        let group = self.group;
        let windows = self.windows_outside_group();
        let ended = group.map_or(0, group::end);
        if let Some(run) = self.windows.clone() {
            windows_programs::end(run, move || !group.is_some_and(group::any_left));
        }
        ended + windows
    }

    /// How many of its Windows programs only their mark leads to.
    #[cfg(target_os = "linux")]
    fn windows_outside_group(&self) -> usize {
        let Some(run) = &self.windows else { return 0 };
        let found = self.group.map(linux::members).unwrap_or_default();
        windows_programs::programs(run).iter().filter(|(pid, _)| !found.contains(pid)).count()
    }

    /// Whether one of the game's Windows programs still runs, other than the helpers a game leaves
    /// behind.
    #[cfg(target_os = "linux")]
    pub fn windows_program_left(&self) -> bool {
        let Some(run) = &self.windows else { return false };
        windows_programs::programs(run).iter().any(|(_, name)| !crate::leftover_helper(program_name(name)))
    }

    #[cfg(not(target_os = "linux"))]
    pub fn windows_program_left(&self) -> bool {
        false
    }

    /// Whether a program the game started still runs.
    pub fn any_left(&self) -> bool {
        self.group.is_some_and(group::any_left)
    }

    /// Whether this running program is one the game started. macOS can't list them.
    #[cfg(target_os = "linux")]
    pub fn holds(&self, pid: u32) -> bool {
        let Ok(pid) = i32::try_from(pid) else { return false };
        let by_mark = |run: &Run| windows_programs::programs(run).iter().any(|(p, _)| *p == pid);
        self.group.is_some_and(|g| linux::members(g).contains(&pid)) || self.windows.as_ref().is_some_and(by_mark)
    }

    #[cfg(not(target_os = "linux"))]
    pub fn holds(&self, _pid: u32) -> bool {
        false
    }
}

/// Whether the game's own program ran under the launch options' wrapper (gamescope, gamemoderun,
/// mangohud...). A wrapper that fails before it runs the game ends with its own code, and that code
/// was taken for the game's: the game's Troubleshoot box and a crash for a game that never ran.
/// Linux only, where these wrappers are; elsewhere the game's code is reported as before.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub struct GameSeen {
    seen: AtomicBool,
    over: AtomicBool,
    group: i32,
    names: Vec<String>,
    wrapper: String,
}

/// How often the game's group is looked at, and how long. A wrapper that still runs after a minute
/// without the game seen is taken as running it (a game whose program name couldn't be matched).
#[cfg(target_os = "linux")]
const SEEN_EVERY: std::time::Duration = std::time::Duration::from_millis(200);
#[cfg(target_os = "linux")]
const SEEN_FOR: std::time::Duration = std::time::Duration::from_secs(60);

impl GameSeen {
    /// Starts looking in the game's group for its own program, by `names` (see `is_program`).
    #[cfg(target_os = "linux")]
    pub fn watch(tree: std::sync::Arc<Tree>, names: Vec<String>, wrapper: String) -> Option<std::sync::Arc<GameSeen>> {
        let group = tree.group?;
        let watch = std::sync::Arc::new(GameSeen { seen: AtomicBool::new(false), over: AtomicBool::new(false), group, names, wrapper });
        let w = watch.clone();
        std::thread::spawn(move || {
            let started = std::time::Instant::now();
            while !w.over.load(Ordering::Relaxed) {
                if started.elapsed() >= SEEN_FOR || w.runs_now() {
                    w.seen.store(true, Ordering::Relaxed);
                    return;
                }
                std::thread::sleep(SEEN_EVERY);
            }
        });
        Some(watch)
    }

    #[cfg(not(target_os = "linux"))]
    pub fn watch(_tree: std::sync::Arc<Tree>, _names: Vec<String>, _wrapper: String) -> Option<std::sync::Arc<GameSeen>> {
        None
    }

    /// Once the wrapper has ended with `code` (a signal's as 128 + its number, as `Game::wait` gives
    /// it): whether it failed without the game ever running. A wrapper that ends cleanly, or a game
    /// that ran and then crashed, is reported as the game's.
    pub fn wrapper_failed(&self, code: Option<i32>) -> bool {
        self.over.store(true, Ordering::Relaxed);
        let failed = code.is_some_and(|c| c != 0);
        if !failed || self.seen.load(Ordering::Relaxed) {
            return false;
        }
        // A game the wrapper started since the last look, still running now that the wrapper has
        // ended, ran too.
        !self.runs_now()
    }

    #[cfg(target_os = "linux")]
    fn runs_now(&self) -> bool {
        linux::runs_program(self.group, &self.names, &self.wrapper)
    }

    #[cfg(not(target_os = "linux"))]
    fn runs_now(&self) -> bool {
        false
    }
}

/// Whether a running program is the game's own: its file, or the first word it was started with,
/// carry one of the `names` (the game's program and the file the game is). The second word counts
/// only when it's the script an interpreter runs (`runs_script`: proton and umu-run are Python
/// scripts). Never for the `wrapper` itself: gamescope has the game there, Proton's script too,
/// before it has started it.
#[cfg(any(target_os = "linux", test))]
pub fn is_program(names: &[String], wrapper: &str, exe: Option<&Path>, argv: &[String], runs_script: bool) -> bool {
    let exe = exe.map(|e| e.to_string_lossy().into_owned());
    let is_wrapper = exe.iter().chain(argv.first()).any(|w| program_name(w) == wrapper);
    let script = argv.get(1).filter(|_| runs_script && !is_wrapper);
    let mut words = exe.iter().chain(argv.first()).chain(script);
    words.any(|w| names.iter().any(|n| n == program_name(w)))
}

/// A program's file name from its path, a Windows path too (what Wine runs).
pub fn program_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

/// The game's program leads a process group of its own (Linux and macOS), so the whole group can be
/// ended. Its input isn't the terminal the launcher may have been started from: the system stops a
/// program outside the terminal's own group when it reads from it.
#[cfg(unix)]
pub fn lead_own_group(cmd: &mut tokio::process::Command) {
    cmd.process_group(0).stdin(std::process::Stdio::null());
}

/// After a hand-off: what runs from the game's folder is what kept it showing as playing (see
/// `still_running_in`), so Close Game ends that too. How many were ended.
pub fn end_programs_in(dir: &Path) -> usize {
    let Some(dir) = crate::programs_dir(dir) else { return 0 };
    crate::programs_running_in(&dir).into_iter().filter(|(pid, _)| end_program_if(*pid, |f| crate::library::inside(f, &dir))).count()
}

/// The game's own program after it started itself again, by its processes and their files (see
/// `programs_of`): another game or a tool open in the same folder stays. How many were ended.
pub fn end_programs_of(pids: Vec<u32>, files: &[PathBuf]) -> usize {
    let own = |f: &Path| files.contains(&crate::still_playing::real_file(f));
    pids.into_iter().filter(|pid| end_program_if(*pid, own)).count()
}

/// Ends a program found running, once its file says it still is that one (`is_it`): Windows and
/// Linux give a closed program's id to the next program that starts.
#[cfg(windows)]
fn end_program_if(pid: u32, is_it: impl Fn(&Path) -> bool) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE};
    let Ok(process) = (unsafe { OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }) else { return false };
    // Open, the process keeps its id: the file checked is the one that's ended.
    let still = crate::win::process_file_of(process).is_some_and(|f| is_it(&f));
    let ended = still && unsafe { TerminateProcess(process, 1) }.is_ok();
    unsafe {
        let _ = CloseHandle(process);
    }
    ended
}

/// Ends one program by its id.
#[cfg(target_os = "linux")]
pub fn end_program(pid: i32) -> bool {
    group::signal(pid, group::SIGKILL)
}

#[cfg(target_os = "linux")]
fn end_program_if(pid: u32, is_it: impl Fn(&Path) -> bool) -> bool {
    let still = crate::program_file(pid).is_some_and(|f| is_it(&f));
    let Ok(pid) = i32::try_from(pid) else { return false };
    still && end_program(pid)
}

/// Programs from the folder aren't looked for here (see `programs_running_in`).
#[cfg(all(unix, not(target_os = "linux")))]
fn end_program_if(_pid: u32, _is_it: impl Fn(&Path) -> bool) -> bool {
    false
}

#[cfg(windows)]
mod job {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob, JobObjectBasicAccountingInformation, JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject, TerminateJobObject, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_BREAKAWAY_OK};
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    pub struct Job(HANDLE);

    // Only a handle, which Windows lets any thread use.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    /// A job for the game's program. Opened by its id, so it works the same for the program the copy
    /// Steam started (#424): the launcher holds that process open, so its id can't go to another
    /// program meanwhile.
    pub fn for_game(pid: u32) -> Option<Job> {
        let job = Job(unsafe { CreateJobObjectW(None, windows::core::PCWSTR::null()) }.ok()?);
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        // A program in the job that asks to start one outside it may. Without this, Windows refuses
        // to start that program at all.
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        let size = std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
        unsafe { SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, &info as *const _ as *const std::ffi::c_void, size) }.ok()?;
        let process = unsafe { OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid) }.ok()?;
        let assigned = unsafe { AssignProcessToJobObject(job.0, process) };
        unsafe {
            let _ = CloseHandle(process);
        }
        assigned.ok()?;
        Some(job)
    }

    /// How many programs in it still run.
    pub fn running(job: &Job) -> u32 {
        let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        let size = std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32;
        let asked = unsafe { QueryInformationJobObject(Some(job.0), JobObjectBasicAccountingInformation, &mut info as *mut _ as *mut std::ffi::c_void, size, None) };
        asked.map_or(0, |_| info.ActiveProcesses)
    }

    /// Whether this running program is in it.
    pub fn holds(job: &Job, pid: u32) -> bool {
        let Ok(process) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }) else { return false };
        let mut inside = windows::core::BOOL(0);
        let asked = unsafe { IsProcessInJob(process, Some(job.0), &mut inside) };
        unsafe {
            let _ = CloseHandle(process);
        }
        asked.is_ok() && inside.as_bool()
    }

    /// Ends every program in it, those whose parent has already closed too. How many were running.
    pub fn end(job: &Job) -> usize {
        let running = running(job) as usize;
        unsafe {
            let _ = TerminateJobObject(job.0, 1);
        }
        running
    }
}

#[cfg(unix)]
mod group {
    #[cfg(target_os = "linux")]
    use super::linux::Read;

    extern "C" {
        fn kill(pid: std::ffi::c_int, sig: std::ffi::c_int) -> std::ffi::c_int;
        fn getpgrp() -> std::ffi::c_int;
    }

    // The same numbers on Linux and macOS.
    pub const SIGKILL: i32 = 9;
    const ANY: i32 = 0;
    /// kill()'s answer about a group with no program left in it, not even an ended one.
    #[cfg(target_os = "linux")]
    const NONE_LEFT: i32 = 3;

    /// A signal to a program, or to a whole group when `pid` is minus its id. Whether it was sent.
    pub fn signal(pid: i32, sig: i32) -> bool {
        unsafe { kill(pid, sig) == 0 }
    }

    /// Ends the group's programs, and on Linux the ones descending from them that left it. How many
    /// it found running.
    pub fn end(group: i32) -> usize {
        // Never the launcher's own group: that's never a game's (its program leads one of its own).
        if group <= 1 || group == unsafe { getpgrp() } {
            return 0;
        }
        let found = running(group);
        // The group's programs started since the look above are ended with it here.
        signal(-group, SIGKILL);
        found
    }

    /// Linux: each program is ended by its id, those that left the group too.
    #[cfg(target_os = "linux")]
    fn running(group: i32) -> usize {
        let programs = super::linux::members(group);
        for pid in &programs {
            signal(*pid, SIGKILL);
        }
        programs.len()
    }

    /// macOS can't list a group's programs without more of its own calls: whether any was left.
    #[cfg(not(target_os = "linux"))]
    fn running(group: i32) -> usize {
        usize::from(any_left(group))
    }

    /// Whether any program of the group still runs. A look lists the programs first and reads them
    /// one by one after that: one that starts the next and closes in between hides both. It leaves a
    /// trace: it's there as ended, or it was listed and is gone. So another look follows any trace,
    /// and only a look without one says that nothing runs. Each look reads only what the ones before
    /// didn't, so it's over in a moment and other programs that come and go hardly ever get in it.
    #[cfg(target_os = "linux")]
    pub fn any_left(group: i32) -> bool {
        let mut read = std::collections::HashSet::new();
        while exists(group) {
            let mut trace = false;
            for pid in super::linux::pids() {
                if read.contains(&pid) {
                    continue;
                }
                match super::linux::read(pid) {
                    Read::Program(p) if p.group == group && !p.ended => return true,
                    Read::Program(p) => trace |= p.group == group,
                    Read::Gone => trace = true,
                    Read::Unreadable => {}
                }
                read.insert(pid);
            }
            if !trace {
                return false;
            }
        }
        false
    }

    /// Whether the group has any program, also only ended ones that nobody has cleared away.
    #[cfg(target_os = "linux")]
    fn exists(group: i32) -> bool {
        signal(-group, ANY) || std::io::Error::last_os_error().raw_os_error() != Some(NONE_LEFT)
    }

    /// Whether any program of the group still runs (never the launcher's own group).
    #[cfg(not(target_os = "linux"))]
    pub fn any_left(group: i32) -> bool {
        group > 1 && group != unsafe { getpgrp() } && signal(-group, ANY)
    }
}

#[cfg(target_os = "linux")]
pub mod linux {
    /// A program, as /proc says. `ended`: it only waits for its parent to read how it ended.
    pub struct Proc {
        pub pid: i32,
        pub parent: i32,
        pub group: i32,
        pub ended: bool,
    }

    /// What reading a listed program gave.
    pub enum Read {
        Program(Proc),
        Gone,
        Unreadable,
    }

    /// Every program's id, in rising order.
    pub fn pids() -> impl Iterator<Item = i32> {
        let dir = std::fs::read_dir("/proc").into_iter().flatten().flatten();
        dir.filter_map(|e| e.file_name().to_str().and_then(|n| n.parse::<i32>().ok()))
    }

    /// The programs that run.
    pub fn processes() -> Vec<Proc> {
        let running = |pid| match read(pid) {
            Read::Program(p) if !p.ended => Some(p),
            _ => None,
        };
        pids().filter_map(running).collect()
    }

    pub fn read(pid: i32) -> Read {
        /// The program ended while its file was open.
        const ENDED: i32 = 3;
        // As bytes: the system cuts a program's name after 15 of them, also in the middle of a letter.
        match std::fs::read(format!("/proc/{pid}/stat")) {
            Ok(stat) => proc_of(pid, &String::from_utf8_lossy(&stat)).map_or(Read::Unreadable, Read::Program),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound || e.raw_os_error() == Some(ENDED) => Read::Gone,
            Err(_) => Read::Unreadable,
        }
    }

    /// Its parent and group from what /proc/<pid>/stat says. Its name comes first, in brackets, and
    /// can hold spaces and brackets itself: the fields are read after the last ')'.
    fn proc_of(pid: i32, stat: &str) -> Option<Proc> {
        let after_name = stat.get(stat.rfind(')')? + 1..)?;
        let mut fields = after_name.split_whitespace();
        let state = fields.next()?;
        let parent = fields.next()?.parse().ok()?;
        let group = fields.next()?.parse().ok()?;
        let ended = matches!(state, "Z" | "X");
        Some(Proc { pid, parent, group, ended })
    }

    /// The group's programs, then their children and theirs: a program that made a session of its
    /// own is still one of the game's while its parent is.
    pub fn members(group: i32) -> Vec<i32> {
        let all = processes();
        let mut found: Vec<i32> = all.iter().filter(|p| p.group == group).map(|p| p.pid).collect();
        let mut next = 0;
        while next < found.len() {
            let parent = found[next];
            let children: Vec<i32> = all.iter().filter(|p| p.parent == parent && !found.contains(&p.pid)).map(|p| p.pid).collect();
            found.extend(children);
            next += 1;
        }
        let me = std::process::id() as i32;
        found.retain(|pid| *pid != me && *pid > 1);
        found
    }

    /// Whether one of the group's programs is the game's own (`is_program`).
    pub fn runs_program(group: i32, names: &[String], wrapper: &str) -> bool {
        members(group).into_iter().any(|pid| {
            let exe = std::fs::read_link(format!("/proc/{pid}/exe")).ok();
            let line = std::fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
            let argv: Vec<String> = line.split(|b| *b == 0).filter(|w| !w.is_empty()).map(|w| String::from_utf8_lossy(w).into_owned()).collect();
            let runs_script = argv.get(1).is_some_and(|w| is_script(pid, w));
            super::is_program(names, wrapper, exe.as_deref(), &argv, runs_script)
        })
    }

    /// Whether a program's word is a script file ("#!" first), found from where the program runs.
    fn is_script(pid: i32, word: &str) -> bool {
        use std::io::Read;
        let path = std::path::Path::new(&format!("/proc/{pid}/cwd")).join(word);
        let mut head = [0u8; 2];
        let read = std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut head));
        read.is_ok() && &head == b"#!"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    /// Waits for something that happens a moment later (a program starting or ending).
    async fn until(what: &str, done: impl Fn() -> bool) {
        let started = Instant::now();
        while !done() {
            assert!(started.elapsed() < Duration::from_secs(20), "timed out waiting: {what}");
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }

    /// A game's program as Play starts it, here a shell running `script`.
    #[cfg(unix)]
    fn start(script: &str) -> (Game, Tree) {
        let mut cmd = tokio::process::Command::new("sh");
        cmd.args(["-c", script]).kill_on_drop(true);
        lead_own_group(&mut cmd);
        let game = Game::Own(cmd.spawn().unwrap());
        let tree = Tree::of(&game, true);
        (game, tree)
    }

    /// Whether any program of the group still runs.
    #[cfg(target_os = "linux")]
    fn group_runs(group: i32) -> bool {
        !linux::members(group).is_empty()
    }

    #[cfg(all(unix, not(target_os = "linux")))]
    fn group_runs(group: i32) -> bool {
        group::signal(-group, 0)
    }

    #[cfg(unix)]
    extern "C" {
        fn getpgid(pid: std::ffi::c_int) -> std::ffi::c_int;
        fn getpgrp() -> std::ffi::c_int;
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_game_that_keeps_starting_itself_again_is_seen_at_every_look() {
        // Each program starts the next one and closes.
        let (_game, tree) = start(r#"export NEXT='sleep 0.1; sh -c "$NEXT" &'; sh -c "$NEXT" &"#);
        let started = Instant::now();
        let mut seen = true;
        while seen && started.elapsed() < Duration::from_secs(3) {
            seen = tree.any_left();
        }
        tree.end();
        assert!(seen, "not seen after {:?}", started.elapsed());
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_game_that_starts_itself_again_at_once_is_seen_at_every_look() {
        // As above, without a moment in between: the next one runs before a look is over. Short, for
        // a container that never clears ended programs away has room for only so many.
        let (_game, tree) = start(r#"export NEXT='sh -c "$NEXT" &'; sh -c "$NEXT" &"#);
        let started = Instant::now();
        let mut seen = true;
        while seen && started.elapsed() < Duration::from_millis(300) {
            seen = tree.any_left();
        }
        tree.end();
        assert!(seen, "not seen after {:?}", started.elapsed());
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_group_with_only_an_ended_program_has_none_left() {
        // Nobody waits for it, so it stays in its group as ended.
        let (game, tree) = start("exit 0");
        let pid = game.id().unwrap() as i32;
        until("it ended", || matches!(linux::read(pid), linux::Read::Program(p) if p.ended)).await;
        assert!(!tree.any_left());
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn other_programs_coming_and_going_dont_hold_up_the_answer() {
        let (game, tree) = start("exit 0");
        let pid = game.id().unwrap() as i32;
        until("it ended", || matches!(linux::read(pid), linux::Read::Program(p) if p.ended)).await;
        let busy: Vec<(Game, Tree)> = (0..4).map(|_| start("while :; do /bin/true; done")).collect();
        let started = Instant::now();
        for _ in 0..50 {
            assert!(!tree.any_left());
        }
        let took = started.elapsed();
        for (_, other) in &busy {
            other.end();
        }
        assert!(took < Duration::from_secs(10), "50 answers took {took:?}");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_games_program_leads_a_group_of_its_own() {
        let (mut game, tree) = start("sleep 600");
        let pid = game.id().unwrap() as i32;
        let group = unsafe { getpgid(pid) };
        tree.end();
        game.kill().await;
        assert_eq!(group, pid);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn close_game_ends_what_the_games_program_started() {
        let (mut game, tree) = start("sleep 600 & sleep 600 & wait");
        let group = tree.group.unwrap();
        until("the shell and both sleeps", || linux::members(group).len() == 3).await;
        let ended = tree.end();
        game.kill().await;
        until("all three ended", || !group_runs(group)).await;
        assert_eq!(ended, 3);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn what_runs_on_after_the_first_program_closed_is_ended() {
        let (mut game, tree) = start("sleep 600 & exit 0");
        game.wait().await;
        let group = tree.group.unwrap();
        assert!(group_runs(group), "the sleep runs on in the game's group");
        tree.end();
        until("the sleep ended", || !group_runs(group)).await;
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_program_that_made_a_session_of_its_own_is_ended_too() {
        let (mut game, tree) = start("setsid sleep 600 & wait");
        let shell = game.id().unwrap() as i32;
        let group = tree.group.unwrap();
        let left = || linux::processes().into_iter().find(|p| p.parent == shell && p.group != group).map(|p| p.pid);
        until("the sleep in its own session", || left().is_some()).await;
        let sleep = left().unwrap();
        tree.end();
        game.kill().await;
        until("the sleep ended", || !linux::processes().iter().any(|p| p.pid == sleep)).await;
    }

    /// A Windows game on Linux: what the launcher starts for it, and the mark its programs carry.
    #[cfg(target_os = "linux")]
    fn start_windows_game() -> (Game, Tree, Run) {
        // exec: some shells stay beside the program they run, and the tests count what was ended.
        let (game, tree) = start("exec sleep 600");
        let run = windows_programs::stand_in::new_run();
        (game, tree.with_windows_programs(Some(run.clone())), run)
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn close_game_ends_the_windows_program_wine_runs_for_it() {
        let mut wine = windows_programs::stand_in::Wine::new("close");
        let (_game, tree, run) = start_windows_game();
        let program = wine.start_game(&run);
        assert_eq!(tree.end(), 2, "what the launcher started, and the game");
        assert!(wine.ended(program), "gone once Close Game is done");
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn close_game_leaves_another_windows_game() {
        let mut wine = windows_programs::stand_in::Wine::new("close-other");
        let (_game, tree, _run) = start_windows_game();
        let other = wine.start_game(&windows_programs::stand_in::new_run());
        assert_eq!(tree.end(), 1);
        assert!(!wine.ended(other));
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn close_game_leaves_wines_own_programs() {
        let mut wine = windows_programs::stand_in::Wine::new("close-wines");
        let (_game, tree, run) = start_windows_game();
        let services = wine.start(&run, r"C:\windows\system32\services.exe", "drive_c/windows", 600_000);
        assert_eq!(tree.end(), 1);
        assert!(!wine.ended(services));
    }

    #[cfg(all(unix, not(target_os = "linux")))]
    #[tokio::test]
    async fn on_macos_the_game_runs_on_while_its_group_does() {
        let (mut game, tree) = start("sleep 600 & exit 0");
        game.wait().await;
        assert!(tree.any_left(), "what it handed off to still runs");
        tree.end();
        until("the sleep ended", || !tree.any_left()).await;
    }

    /// The launch options' wrapper in the name tests.
    const WRAPPER: &str = "gamescope";

    fn names(of: &[&str]) -> Vec<String> {
        of.iter().map(|n| n.to_string()).collect()
    }

    fn argv(words: &str) -> Vec<String> {
        words.split(' ').map(String::from).collect()
    }

    #[test]
    fn a_native_game_is_its_own_program() {
        let exe = Path::new("/home/p/Games/Zelda64Recomp/Zelda64Recompiled");
        assert!(is_program(&names(&["Zelda64Recompiled"]), WRAPPER, Some(exe), &argv("/home/p/Games/Zelda64Recomp/Zelda64Recompiled"), false));
    }

    #[test]
    fn proton_is_found_as_the_script_python_runs() {
        let found = is_program(&names(&["proton", "Game.exe"]), WRAPPER, Some(Path::new("/usr/bin/python3.13")), &argv("python3 /opt/GE-Proton10/proton run /g/Game.exe"), true);
        assert!(found);
    }

    #[test]
    fn umu_run_is_found_by_its_bare_name() {
        let found = is_program(&names(&["umu-run", "Game.exe"]), WRAPPER, Some(Path::new("/usr/bin/python3.13")), &argv("/usr/bin/python3 /usr/bin/umu-run /g/Game.exe"), true);
        assert!(found);
    }

    #[test]
    fn flatpak_is_found_as_the_program_it_starts_with() {
        let found = is_program(&names(&["flatpak", "io.github.Example"]), WRAPPER, Some(Path::new("/usr/bin/flatpak")), &argv("flatpak run io.github.Example"), false);
        assert!(found);
    }

    #[test]
    fn a_game_wine_runs_is_found_by_its_windows_path() {
        let found = is_program(&names(&["wine", "Game.exe"]), WRAPPER, Some(Path::new("/usr/bin/wine64-preloader")), &argv(r"C:\games\x\Game.exe"), false);
        assert!(found);
    }

    #[test]
    fn a_wrapper_script_is_not_the_game_it_will_run() {
        let found = is_program(&names(&["Zelda64Recompiled"]), WRAPPER, Some(Path::new("/usr/bin/bash")), &argv("/bin/sh /usr/bin/mangohud /g/Zelda64Recompiled"), true);
        assert!(!found);
    }

    #[test]
    fn gamescope_is_not_the_game_it_will_run() {
        let found = is_program(&names(&["Zelda64Recompiled"]), WRAPPER, Some(Path::new("/usr/bin/gamescope")), &argv("gamescope -W 1280 -- /g/Zelda64Recompiled"), false);
        assert!(!found);
    }

    #[test]
    fn gamescope_given_the_game_right_after_its_name_is_not_the_game() {
        let found = is_program(&names(&["Zelda64Recompiled"]), WRAPPER, Some(Path::new("/usr/bin/gamescope")), &argv("gamescope /g/Zelda64Recompiled"), false);
        assert!(!found);
    }

    #[test]
    fn gamescope_given_protons_script_is_not_the_game() {
        let found = is_program(&names(&["proton", "Game.exe"]), WRAPPER, Some(Path::new("/usr/bin/gamescope")), &argv("gamescope /opt/GE-Proton10/proton run /g/Game.exe"), true);
        assert!(!found);
    }

    /// The game behind the wrapper: a second, then code 1.
    #[cfg(target_os = "linux")]
    const GAME: &str = "sleep 1; exit 1";

    /// A game's program behind a wrapper, as Play starts it: `wrapper` is the shell script the
    /// wrapper runs, with the game's program (a link to the shell) as $0, which runs `GAME`.
    /// Whether the launcher says the wrapper failed.
    #[cfg(target_os = "linux")]
    async fn wrapper_failed(wrapper: &str) -> bool {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("rl-wrapper-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let game = dir.join("stand-in-game");
        // A link to the shell, not a script written here: a file just written can be "busy" for a
        // moment to a program another test starts meanwhile.
        std::os::unix::fs::symlink("/bin/sh", &game).unwrap();
        let mut cmd = tokio::process::Command::new("sh");
        cmd.args(["-c", wrapper]).arg(&game).kill_on_drop(true);
        lead_own_group(&mut cmd);
        let mut game_run = Game::Own(cmd.spawn().unwrap());
        let tree = std::sync::Arc::new(Tree::of(&game_run, true));
        let seen = GameSeen::watch(tree.clone(), names(&["stand-in-game"]), "sh".into()).unwrap();
        let code = game_run.wait().await;
        let failed = seen.wrapper_failed(code);
        // A game the wrapper left running.
        tree.end();
        let _ = std::fs::remove_dir_all(&dir);
        failed
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_wrapper_that_fails_before_the_game_is_said_to_have_failed() {
        assert!(wrapper_failed("sleep 0.5; exit 1").await);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_game_a_wrapper_turned_into_that_crashed_is_the_games_crash() {
        assert!(!wrapper_failed(&format!("exec \"$0\" -c \"{GAME}\"")).await);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_game_still_running_when_its_wrapper_failed_is_not_the_wrappers_failure() {
        assert!(!wrapper_failed(&format!("\"$0\" -c \"{GAME}\" & sleep 0.1; exit 1")).await);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_game_a_wrapper_started_that_crashed_is_the_games_crash() {
        assert!(!wrapper_failed(&format!("\"$0\" -c \"{GAME}\"; exit 1")).await);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_wrapper_that_ends_cleanly_without_the_game_is_not_a_failure() {
        assert!(!wrapper_failed("exit 0").await);
    }

    #[cfg(unix)]
    #[test]
    fn the_launchers_own_group_is_never_ended() {
        let own = unsafe { getpgrp() };
        assert_eq!(group::end(own), 0);
    }

    /// A game's program as Play starts it on Windows, here cmd running `script`.
    #[cfg(windows)]
    fn start(script: &str) -> (Game, Tree) {
        let mut cmd = tokio::process::Command::new("cmd");
        cmd.args(["/c", script]).creation_flags(0x0800_0000).kill_on_drop(true);
        let game = Game::Own(cmd.spawn().unwrap());
        let tree = Tree::of(&game, false);
        (game, tree)
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn close_game_ends_what_the_games_program_started() {
        let (mut game, tree) = start("start /b ping -n 600 127.0.0.1 >nul & ping -n 600 127.0.0.1 >nul");
        let job = tree.job.as_ref().expect("the game's program is in a job");
        until("cmd and both pings", || job::running(job) >= 3).await;
        tree.end();
        game.kill().await;
        until("all of them ended", || job::running(job) == 0).await;
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn what_runs_on_after_the_first_program_closed_is_ended() {
        let (mut game, tree) = start("start /b ping -n 600 127.0.0.1 >nul");
        game.wait().await;
        let job = tree.job.as_ref().unwrap();
        assert!(job::running(job) >= 1, "the ping runs on in the game's job");
        tree.end();
        until("the ping ended", || job::running(job) == 0).await;
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn the_game_keeps_running_when_the_launcher_lets_go() {
        // The program itself, with nothing under it to be left behind once the test ends it.
        let mut cmd = tokio::process::Command::new("ping");
        cmd.args(["-n", "600", "127.0.0.1"]).creation_flags(0x0800_0000).kill_on_drop(true);
        let mut game = Game::Own(cmd.spawn().unwrap());
        let tree = Tree::of(&game, false);
        // As when the launcher closes or crashes: the job's handle goes.
        drop(tree);
        tokio::time::sleep(Duration::from_millis(500)).await;
        let Game::Own(child) = &mut game else { unreachable!() };
        let still = child.try_wait().unwrap().is_none();
        game.kill().await;
        assert!(still, "the game didn't close with the job");
    }

    /// Set for the copy of this test program that stands in for a game running from its folder.
    #[cfg(any(windows, target_os = "linux"))]
    const STAND_IN: &str = "RL_TEST_STAND_IN_GAME";

    /// A folder with "game" and "game-2" in it, a stand-in program in each, and a link to "game".
    /// The programs run until they're ended.
    #[cfg(target_os = "linux")]
    fn linked_folder(test: &str) -> (PathBuf, PathBuf, [std::process::Child; 2]) {
        let base = std::env::temp_dir().join(format!("rl-linked-{test}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let run = |folder: &str| {
            let dir = base.join(folder);
            std::fs::create_dir_all(&dir).unwrap();
            // Not copied by this process: a program another test starts meanwhile would hold the copy
            // open for writing, and it could not be run ("Text file busy").
            assert!(std::process::Command::new("cp").arg("/bin/sleep").arg(dir.join("stand-in")).status().unwrap().success());
            std::process::Command::new(dir.join("stand-in")).arg("600").spawn().unwrap()
        };
        let programs = [run("game"), run("game-2")];
        let link = base.join("link");
        std::os::unix::fs::symlink(base.join("game"), &link).unwrap();
        (base, link, programs)
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_game_with_a_japanese_file_name_counts_as_running() {
        use std::os::unix::process::CommandExt;
        let dir = std::env::temp_dir().join(format!("rl-japanese-name-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // The 15th byte is inside the fifth Japanese letter.
        let program = dir.join("aゼルダの伝説");
        assert!(std::process::Command::new("cp").arg("/bin/sleep").arg(&program).status().unwrap().success());
        let mut game = crate::spawn_just_written(std::process::Command::new(&program).arg("600").process_group(0)).unwrap();
        let runs = group::any_left(game.id() as i32);
        let _ = game.kill();
        let _ = game.wait();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(runs);
    }

    #[cfg(target_os = "linux")]
    fn clean_up(base: &Path, programs: [std::process::Child; 2]) {
        for mut program in programs {
            let _ = program.kill();
            let _ = program.wait();
        }
        let _ = std::fs::remove_dir_all(base);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_the_program_from_a_folder_reached_through_a_link_is_found() {
        let (base, link, programs) = linked_folder("found");
        let found: Vec<u32> = crate::programs_running_in(&link).into_iter().map(|(pid, _)| pid).collect();
        let game = programs[0].id();
        clean_up(&base, programs);
        assert_eq!(found, [game]);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_the_program_from_a_folder_reached_through_a_link_is_ended() {
        let (base, link, mut programs) = linked_folder("ended");
        let ended = end_programs_in(&link);
        let neighbour_runs = programs[1].try_wait().unwrap().is_none();
        // Before it's waited for: one that wasn't ended would run for ten minutes.
        let closed = (ended == 1).then(|| programs[0].wait().unwrap());
        clean_up(&base, programs);
        assert!(closed.is_some_and(|c| !c.success()), "ended: {ended}");
        assert!(neighbour_runs);
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn programs_from_the_games_folder_are_ended_after_a_hand_off() {
        if std::env::var_os(STAND_IN).is_some() {
            std::thread::sleep(Duration::from_secs(600));
            return;
        }
        // Next to the test program, so it can be linked there instead of copied (one drive).
        let me = std::env::current_exe().unwrap();
        let dir = me.parent().unwrap().join(format!("rl-game-tree-{}", std::process::id())).join("game");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let stand_in = dir.join(if cfg!(windows) { "stand-in.exe" } else { "stand-in" });
        std::fs::hard_link(&me, &stand_in).or_else(|_| std::fs::copy(&me, &stand_in).map(|_| ())).unwrap();
        let name = "game_tree::tests::programs_from_the_games_folder_are_ended_after_a_hand_off";
        let mut game = std::process::Command::new(&stand_in).args(["--exact", name, "--nocapture"]).env(STAND_IN, "1").stdout(std::process::Stdio::null()).spawn().unwrap();
        let started = Instant::now();
        while crate::programs_running_in(&dir).is_empty() && started.elapsed() < Duration::from_secs(20) {
            std::thread::sleep(Duration::from_millis(25));
        }
        let ended = end_programs_in(&dir);
        let closed = game.wait().unwrap();
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
        assert_eq!(ended, 1);
        assert!(!closed.success(), "it was ended, not left to finish");
    }
}
