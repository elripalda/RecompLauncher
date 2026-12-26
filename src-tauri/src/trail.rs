//! A short record of what the launcher did (installs, Steam, games starting, Looks), so a problem
//! report says what happened before it. Kept small: the newest part only.

use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

static FILE: OnceLock<PathBuf> = OnceLock::new();
static LOCK: Mutex<()> = Mutex::new(());
const MAX: u64 = 300_000;

/// Where the lines go. The launcher says so before it makes its window: when that fails, `start`
/// never runs, and the log the player is asked for said nothing about it (#484, #1220).
pub fn keep_in(data: &std::path::Path) {
    let _ = FILE.set(data.join("launcher-trail.log"));
}

pub fn start(data: &std::path::Path) {
    keep_in(data);
    note(format!("RecompLauncher {} started on {}", env!("CARGO_PKG_VERSION"), crate::assets::os_now()));
}

/// One line, with the date and time.
pub fn note(text: impl AsRef<str>) {
    let Some(f) = FILE.get() else { return };
    let _g = LOCK.lock();
    write(f, text.as_ref());
}

/// The same line from a panic hook: left out when the trail is being written at that moment (a
/// panic inside `note` itself would otherwise wait on its own lock for good).
pub fn note_if_free(text: impl AsRef<str>) {
    let Some(f) = FILE.get() else { return };
    let _g = match LOCK.try_lock() {
        Ok(g) => g,
        Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
        Err(std::sync::TryLockError::WouldBlock) => return,
    };
    write(f, text.as_ref());
}

fn write(f: &std::path::Path, text: &str) {
    // A first start that stops early gets here before its data folder is made (#1220).
    if let Some(folder) = f.parent() {
        let _ = std::fs::create_dir_all(folder);
    }
    if std::fs::metadata(f).map(|m| m.len() > MAX).unwrap_or(false) {
        if let Ok(b) = std::fs::read(f) {
            let keep = &b[b.len() / 2..];
            let from = keep.iter().position(|c| *c == b'\n').map(|i| i + 1).unwrap_or(0);
            let _ = std::fs::write(f, &keep[from..]);
        }
    }
    if let Ok(mut o) = std::fs::OpenOptions::new().create(true).append(true).open(f) {
        let _ = writeln!(o, "{}", line(chrono::Utc::now(), text));
    }
}

/// "2026-12-10 05:20:26 UTC  text": the day too, since the trail can cover weeks (#1055). Lines
/// already in players' logs have the time only; everything that reads the trail takes both.
fn line(at: chrono::DateTime<chrono::Utc>, text: &str) -> String {
    let text: String = text.chars().take(600).collect();
    format!("{}  {}", at.format("%Y-%m-%d %H:%M:%S UTC"), text.replace('\n', " "))
}

/// For a report about one game: its own lines first (the newest of them), under a heading with its
/// id, then the newest part of everything. A report's headline then comes from the right game.
pub fn tail_for(id: &str, bytes: usize) -> Option<String> {
    let all = tail(bytes)?;
    let b = std::fs::read(FILE.get()?).ok()?;
    let text = String::from_utf8_lossy(&b[b.len().saturating_sub(600_000)..]).to_string();
    let mine: Vec<&str> = text.lines().filter(|l| mentions(l, id)).collect();
    let mine = &mine[mine.len().saturating_sub(80)..];
    Some(format!("== {id} ==\n{}\n\n== Everything, newest ==\n{}", mine.join("\n"), since_start(&all)))
}

/// Only the lines since the launcher last started (from its "started on" line), so other days'
/// games stay out of a report.
fn since_start(all: &str) -> &str {
    let mut at = None;
    let mut pos = 0;
    for l in all.split_inclusive('\n') {
        if l.contains("  RecompLauncher ") && l.contains(" started on ") {
            at = Some(pos);
        }
        pos += l.len();
    }
    &all[at.unwrap_or(0)..]
}

/// The line is about this game: its id on its own, not inside another id.
fn mentions(line: &str, id: &str) -> bool {
    if id.is_empty() {
        return false;
    }
    let edge = |c: Option<char>| c.map(|c| !(c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')).unwrap_or(true);
    line.match_indices(id).any(|(i, _)| edge(line[..i].chars().next_back()) && edge(line[i + id.len()..].chars().next()))
}

/// The newest part, for a report.
pub fn tail(bytes: usize) -> Option<String> {
    let b = std::fs::read(FILE.get()?).ok()?;
    let part = &b[b.len().saturating_sub(bytes)..];
    let from = if part.len() < b.len() { part.iter().position(|c| *c == b'\n').map(|i| i + 1).unwrap_or(0) } else { 0 };
    Some(String::from_utf8_lossy(&part[from..]).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_games_lines_are_its_own() {
        assert!(mentions("12:00:00 UTC  Play sos-ps5: SonsOfSparta-PS5.exe", "sos-ps5"));
        assert!(mentions("12:00:00 UTC  Add to Steam (sos-ps5): written", "sos-ps5"));
        assert!(!mentions("12:00:00 UTC  Play sos-ps5-demo: x.exe", "sos-ps5"));
        assert!(!mentions("12:00:00 UTC  Play octr-nitrofueled-pc: Crash.exe", "nitrofueled"));
    }

    #[test]
    fn everything_is_since_the_last_start() {
        let all = "09:00:00 UTC  RecompLauncher 0.90.0 started on windows\n09:01:00 UTC  Play a: a.exe\n10:00:00 UTC  RecompLauncher 0.90.0 started on windows\n10:01:00 UTC  Play b: b.exe\n";
        assert_eq!(since_start(all), "10:00:00 UTC  RecompLauncher 0.90.0 started on windows\n10:01:00 UTC  Play b: b.exe\n");
        assert_eq!(since_start("x\ny\n"), "x\ny\n");
    }

    #[test]
    fn a_line_has_the_date_and_time() {
        let at = chrono::DateTime::from_timestamp(1_796_880_026, 0).unwrap();
        assert_eq!(line(at, "Play sm64:\nsm64.exe"), "2026-12-10 05:20:26 UTC  Play sm64: sm64.exe");
    }

    #[test]
    fn a_written_line_starts_with_todays_date() {
        let dir = std::env::temp_dir().join(format!("trail-date-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("launcher-trail.log");
        let before = chrono::Utc::now().format("%Y-%m-%d ").to_string();
        write(&f, "Play sm64: sm64.exe");
        let after = chrono::Utc::now().format("%Y-%m-%d ").to_string();
        let got = std::fs::read_to_string(&f).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(got.starts_with(&before) || got.starts_with(&after), "{got}");
        let time = &got.as_bytes()[11..19];
        assert!(time.iter().enumerate().all(|(i, c)| if i == 2 || i == 5 { *c == b':' } else { c.is_ascii_digit() }), "{got}");
        assert_eq!(&got[19..], " UTC  Play sm64: sm64.exe\n");
    }

    #[test]
    fn a_line_from_before_the_data_folder_was_made_is_kept() {
        let dir = std::env::temp_dir().join(format!("trail-no-folder-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        write(&dir.join("data").join("launcher-trail.log"), "The launcher stopped: no window");
        let got = std::fs::read_to_string(dir.join("data").join("launcher-trail.log")).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(got.ends_with("  The launcher stopped: no window\n"), "{got}");
    }

    #[test]
    fn a_log_mixing_old_time_only_lines_and_dated_ones_still_reads() {
        let all = "09:00:00 UTC  RecompLauncher 0.90.0 started on windows\n09:01:00 UTC  Play sm64: sm64.exe\n2026-12-10 10:00:00 UTC  RecompLauncher 0.91.0 started on windows\n2026-12-10 10:01:00 UTC  Play sos-ps5: SonsOfSparta-PS5.exe\n";
        assert_eq!(since_start(all), "2026-12-10 10:00:00 UTC  RecompLauncher 0.91.0 started on windows\n2026-12-10 10:01:00 UTC  Play sos-ps5: SonsOfSparta-PS5.exe\n");
        // A newer launcher went back to an older one: its time-only start is still the last start.
        let back = "2026-12-09 09:00:00 UTC  RecompLauncher 0.91.0 started on windows\n10:00:00 UTC  RecompLauncher 0.90.0 started on windows\n10:01:00 UTC  Play sm64: sm64.exe\n";
        assert_eq!(since_start(back), "10:00:00 UTC  RecompLauncher 0.90.0 started on windows\n10:01:00 UTC  Play sm64: sm64.exe\n");
        let sm64: Vec<&str> = all.lines().filter(|l| mentions(l, "sm64")).collect();
        assert_eq!(sm64, ["09:01:00 UTC  Play sm64: sm64.exe"]);
        let sos: Vec<&str> = all.lines().filter(|l| mentions(l, "sos-ps5")).collect();
        assert_eq!(sos, ["2026-12-10 10:01:00 UTC  Play sos-ps5: SonsOfSparta-PS5.exe"]);
        assert!(!mentions("2026-12-10 12:00:00 UTC  Play sos-ps5-demo: x.exe", "sos-ps5"));
    }
}
