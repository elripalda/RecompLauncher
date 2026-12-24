use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io::{BufRead, BufReader, Write}, path::{Path, PathBuf}, process::{Command, Stdio}, sync::mpsc, time::{Duration, Instant}};

#[derive(Debug)]
pub struct CommandSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub remove_env: Vec<String>,
    pub cwd: PathBuf,
}
impl CommandSpec {
    pub fn new(program: impl Into<PathBuf>, cwd: &Path) -> Self { Self { program:program.into(), args:vec![], env:BTreeMap::new(), remove_env:vec![], cwd:cwd.into() } }
}

#[derive(Serialize, Deserialize)]
pub struct Journal {
    pub state: String,
    pub installation: String,
    pub package: String,
    pub inputs: String,
}
impl Journal {
    pub fn save(&self, root: &Path) -> Result<(), String> {
        fs::create_dir_all(root).map_err(|e| e.to_string())?;
        let temp = root.join("job.json.tmp");
        fs::write(&temp, serde_json::to_vec_pretty(self).unwrap()).map_err(|e| e.to_string())?;
        fs::rename(temp, root.join("job.json")).map_err(|e| e.to_string())
    }
}

fn stop_group(child: &mut std::process::Child) {
    #[cfg(unix)] {
        unsafe extern "C" { fn kill(pid: i32, signal: i32) -> i32; }
        let pid = child.id() as i32;
        unsafe { kill(-pid, 15); }
        std::thread::sleep(Duration::from_millis(500));
        unsafe { kill(-pid, 9); }
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Own a process group so cancelling preparation cannot leave compilers running.
pub fn run_process(spec: &CommandSpec, log: &Path, cancelled: &dyn Fn() -> bool, event: &dyn Fn(serde_json::Value)) -> Result<(), String> {
    if cancelled() { return Err("Stopped.".into()); }
    let mut cmd = Command::new(&spec.program);
    for name in &spec.remove_env { cmd.env_remove(name); }
    cmd.args(&spec.args).envs(&spec.env).current_dir(&spec.cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)] { use std::os::unix::process::CommandExt; cmd.process_group(0); }
    #[cfg(windows)] { use std::os::windows::process::CommandExt; use windows::Win32::System::Threading::{CREATE_SUSPENDED, CREATE_NO_WINDOW}; cmd.creation_flags(CREATE_SUSPENDED.0 | CREATE_NO_WINDOW.0); }
    let mut log = fs::File::create(log).map_err(|e| e.to_string())?;
    let mut child = cmd.spawn().map_err(|e| crate::setup_spawn_error(&e, &spec.program))?;
    #[cfg(windows)]
    let job = match super::windows_job::Job::attach(&child) {
        Ok(job) => job,
        Err(e) => { stop_group(&mut child); return Err(e); }
    };
    let (tx, rx) = mpsc::channel();
    // Read as bytes: a line that isn't UTF-8 must not end the reading, which would stop the tool too.
    fn reader(input: impl std::io::Read + Send + 'static, tx: mpsc::Sender<String>) {
        std::thread::spawn(move || {
            for line in BufReader::new(input).split(b'\n').map_while(Result::ok) {
                if tx.send(String::from_utf8_lossy(&line).trim_end_matches('\r').to_string()).is_err() { break; }
            }
        });
    }
    reader(child.stdout.take().unwrap(), tx.clone());
    reader(child.stderr.take().unwrap(), tx.clone());
    drop(tx);
    let start = Instant::now();
    let mut status = None;
    let mut exited = None;
    let mut said = Said::default();
    let mut take = |line: String| {
        let _ = writeln!(log, "{line}");
        match serde_json::from_str::<serde_json::Value>(&line) {
            Ok(v) if v.is_object() => { said.event(&v); event(v); }
            _ => said.line(line),
        }
    };
    loop {
        if cancelled() || start.elapsed() > Duration::from_secs(6 * 3600) {
            #[cfg(windows)] job.stop();
            stop_group(&mut child);
            return Err(if cancelled() { "Stopped." } else { "Preparation timed out. Its reusable work has been kept." }.into());
        }
        match rx.recv_timeout(Duration::from_millis(80)) {
            Ok(line) => take(line),
            Err(mpsc::RecvTimeoutError::Disconnected) if status.is_some() => break,
            _ => {},
        }
        if status.is_none() {
            match child.try_wait() { Ok(Some(s)) => { status = Some(s); exited = Some(Instant::now()); }, Ok(None) => {}, Err(e) => { stop_group(&mut child); return Err(e.to_string()); } }
        }
        if exited.is_some_and(|t| t.elapsed() > Duration::from_secs(1)) {
            stop_group(&mut child);
            // The last lines often hold the reason. They are gathered before they're handled, so a
            // program that got away and still prints can't keep this going.
            let until = Instant::now() + Duration::from_millis(500);
            let mut rest = vec![];
            while Instant::now() < until {
                let Ok(line) = rx.recv_timeout(until.saturating_duration_since(Instant::now())) else { break };
                rest.push(line);
            }
            rest.into_iter().for_each(&mut take);
            break;
        }
    }
    let ended = status.ok_or("Preparation ended without an exit status.")?;
    if ended.success() { return Ok(()); }
    let code = ended.code().map_or_else(|| "a signal".into(), |c| c.to_string());
    Err(crate::step_failed(&code, &said.reason()))
}

/// What a tool printed last, for the error the player sees. Its own error message wins over the rest.
#[derive(Default)]
struct Said { error: String, lines: std::collections::VecDeque<String> }

impl Said {
    fn event(&mut self, v: &serde_json::Value) {
        let Some(message) = v["msg"].as_str().filter(|m| m.starts_with("[RED]")) else { return };
        self.error = message.trim_start_matches("[RED]").trim().chars().take(1000).collect();
    }
    fn line(&mut self, line: String) {
        if line.trim().is_empty() { return; }
        if self.lines.len() == 10 { self.lines.pop_front(); }
        self.lines.push_back(line.chars().take(300).collect());
    }
    fn reason(self) -> String {
        if !self.error.is_empty() { return self.error; }
        Vec::from(self.lines).join("\n")
    }
}
