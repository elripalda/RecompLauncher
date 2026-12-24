//! Games that keep their achievements in a file of their own, in their own layout (not ReXGlue's
//! achievements/<TITLE ID>.toml): Unleashed Recompiled's ACH-DATA, Lost Odyssey's achievements.ini,
//! Halo 3's achievements.bin and so on. Where a game's file is and how to read it comes from the
//! website with the game's list (`reader`), so a game is added there, without a launcher release.
//!
//! A reader names the places the file can be and one of three layouts:
//! - `rex`: ReXGlue's own layout, in a place the launcher doesn't look by itself;
//! - `lines`: text, one unlock a line, picked out by a pattern with an `id` and a `time` group;
//! - `records`: binary, a header and then records of one size, each with its id and time.
//!
//! Nothing here writes: the file is read and numbers are taken from it.

use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// The most places a reader names, the longest one, and the longest line pattern.
const MAX_FILES: usize = 24;
const MAX_PATH: usize = 300;
const MAX_LINE: usize = 300;
/// A file bigger than this isn't an unlock file.
pub const MAX_BYTES: u64 = 4 * 1024 * 1024;
/// The most records read from one file, folders looked in for one place, and files kept for it.
const MAX_RECORDS: usize = 10_000;
const MAX_DIRS: usize = 3000;
const MAX_FOUND: usize = 50;
/// How far down `**` goes, and how far a folder the player showed is looked in.
const DEEP: usize = 4;
/// What a place has to start with: the game's folder, or one of the player's own folders.
pub const ROOTS: [&str; 5] = ["{game}", "%APPDATA%", "%LOCALAPPDATA%", "%USERPROFILE%", "%DOCUMENTS%"];
/// A reset moves the file aside under this (see `ach::set_aside_name`): never read as the file.
const SET_ASIDE: &str = ".before-reset-";

/// How one game's own unlock file is found and read.
#[derive(Clone, Debug)]
pub struct Reader {
    /// Where the file can be, each starting with one of `ROOTS`. A folder name can be `*` (any one
    /// folder: a profile id, an XUID) or `**` (any folders, a few levels), and a name can have
    /// `*` in it.
    files: Vec<Vec<String>>,
    layout: Layout,
    /// The file holds more than unlocks (the game's saves too): a reset leaves it where it is.
    shared: bool,
}

#[derive(Clone, Debug)]
enum Layout {
    Rex,
    Lines { line: regex_lite::Regex, time: Time, hex: bool },
    Records(Records),
}

/// How a time is written.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Time {
    /// The file has none.
    None,
    /// Seconds since 1970.
    Unix,
    /// Milliseconds since 1970.
    UnixMs,
    /// A Windows FILETIME: 100 ns since 1601.
    Filetime,
    /// Text, `2026-12-01 18:30:05`, in this PC's own time (lines only).
    Local,
    /// The same text in UTC (lines only).
    Utc,
}

/// A whole number in a record or the header: where it starts and how many bytes it is.
#[derive(Clone, Copy, Debug)]
struct Field {
    at: usize,
    bytes: usize,
}

#[derive(Clone, Debug)]
struct Records {
    /// What the file starts with, when it says what it is.
    magic: Vec<u8>,
    header: usize,
    size: usize,
    big: bool,
    id: Field,
    time: Option<(Field, Time)>,
    /// A record only counts when this number has one of these bits set.
    flag: Option<(Field, u64)>,
    /// The header says how many records there are.
    count: Option<Field>,
    /// The first record with id 0 ends the list (else such records are skipped).
    end_zero: bool,
}

/// The folders a place can start with, on this PC.
#[derive(Clone, Debug, Default)]
pub struct Places {
    pub game: PathBuf,
    pub appdata: Option<PathBuf>,
    pub localappdata: Option<PathBuf>,
    pub home: Option<PathBuf>,
    pub documents: Option<PathBuf>,
}

impl Places {
    fn root(&self, token: &str) -> Option<PathBuf> {
        match token {
            "{game}" => Some(self.game.clone()).filter(|p| !p.as_os_str().is_empty()),
            "%APPDATA%" => self.appdata.clone(),
            "%LOCALAPPDATA%" => self.localappdata.clone(),
            "%USERPROFILE%" => self.home.clone(),
            "%DOCUMENTS%" => self.documents.clone(),
            _ => None,
        }
    }
}

fn uint(v: &Value, key: &str) -> Option<u64> {
    v.get(key).and_then(Value::as_u64)
}

fn field(v: Option<&Value>, name: &str, sizes: &[usize]) -> Result<Field, String> {
    let v = v.ok_or_else(|| format!("{name} is missing"))?;
    let at = uint(v, "at").ok_or_else(|| format!("{name}.at is a whole number"))? as usize;
    let bytes = uint(v, "bytes").ok_or_else(|| format!("{name}.bytes is a whole number"))? as usize;
    if !sizes.contains(&bytes) {
        return Err(format!("{name}.bytes is one of {sizes:?}"));
    }
    Ok(Field { at, bytes })
}

fn time_of(s: Option<&str>, text: bool) -> Result<Time, String> {
    Ok(match s {
        None | Some("") | Some("none") => Time::None,
        Some("unix") => Time::Unix,
        Some("unix_ms") => Time::UnixMs,
        Some("filetime") => Time::Filetime,
        Some("local") if text => Time::Local,
        Some("utc") if text => Time::Utc,
        Some(x) => return Err(format!("time \"{x}\" isn't one this launcher knows")),
    })
}

/// A place split into its names. It has to start with one of `ROOTS` and can't climb out of it.
fn place(s: &str) -> Result<Vec<String>, String> {
    if s.len() > MAX_PATH {
        return Err("a place is too long".into());
    }
    let parts: Vec<String> = s.replace('\\', "/").split('/').filter(|p| !p.is_empty()).map(str::to_string).collect();
    if parts.len() < 2 {
        return Err(format!("\"{s}\" names no file"));
    }
    if !ROOTS.contains(&parts[0].as_str()) {
        return Err(format!("\"{s}\" has to start with one of {}", ROOTS.join(", ")));
    }
    for p in &parts[1..] {
        if p == "." || p == ".." || p.chars().any(|c| c.is_control() || ":?\"<>|%{}".contains(c)) {
            return Err(format!("\"{s}\" has a name a place can't have"));
        }
    }
    let last = parts.last().unwrap();
    if last == "*" || last == "**" {
        return Err(format!("\"{s}\" has to end with the file's name"));
    }
    Ok(parts)
}

impl Reader {
    /// The list's `reader`, checked. An error says what's wrong with it (kept in the game's log).
    pub fn from_json(v: &Value) -> Result<Reader, String> {
        let files = v.get("files").and_then(Value::as_array).ok_or("files is a list of places")?;
        if files.is_empty() || files.len() > MAX_FILES {
            return Err(format!("files has 1 to {MAX_FILES} places"));
        }
        let files = files.iter().map(|f| f.as_str().ok_or_else(|| "a place is text".to_string()).and_then(place)).collect::<Result<Vec<_>, _>>()?;
        let layout = match v.get("format").and_then(Value::as_str) {
            Some("rex") => Layout::Rex,
            Some("lines") => {
                let pat = v.get("line").and_then(Value::as_str).ok_or("lines needs line, a pattern")?;
                if pat.len() > MAX_LINE {
                    return Err("line is too long".into());
                }
                let line = regex_lite::Regex::new(pat).map_err(|e| format!("line isn't a pattern: {e}"))?;
                let names: Vec<&str> = line.capture_names().flatten().collect();
                if !names.contains(&"id") {
                    return Err("line needs a group named id: (?P<id>\\d+)".into());
                }
                let time = time_of(v.get("time").and_then(Value::as_str), true)?;
                if time != Time::None && !names.contains(&"time") {
                    return Err("line needs a group named time, or leave time out".into());
                }
                Layout::Lines { line, time, hex: v.get("id_hex").and_then(Value::as_bool).unwrap_or(false) }
            }
            Some("records") => {
                let header = uint(v, "header").unwrap_or(0) as usize;
                let size = uint(v, "record").ok_or("records needs record, each one's size in bytes")? as usize;
                if size == 0 || size > 4096 || header > 65536 {
                    return Err("record is 1 to 4096 bytes, header up to 65536".into());
                }
                let fits = |f: &Field, n: usize, what: &str| if f.at + f.bytes > n { Err(format!("{what} doesn't fit")) } else { Ok(()) };
                let id = field(v.get("id"), "id", &[1, 2, 4])?;
                fits(&id, size, "id")?;
                let time = match v.get("time") {
                    None | Some(Value::Null) => None,
                    Some(t) => {
                        let f = field(Some(t), "time", &[4, 8])?;
                        fits(&f, size, "time")?;
                        Some((f, time_of(t.get("unit").and_then(Value::as_str).or(Some("unix")), false)?))
                    }
                };
                let flag = match v.get("flag") {
                    None | Some(Value::Null) => None,
                    Some(t) => {
                        let f = field(Some(t), "flag", &[1, 2, 4])?;
                        fits(&f, size, "flag")?;
                        Some((f, uint(t, "mask").filter(|m| *m != 0).ok_or("flag.mask is a whole number, not 0")?))
                    }
                };
                let count = match v.get("count") {
                    None | Some(Value::Null) => None,
                    Some(t) => {
                        let f = field(Some(t), "count", &[1, 2, 4])?;
                        fits(&f, header, "count (it's in the header)")?;
                        Some(f)
                    }
                };
                let magic = match v.get("magic").and_then(Value::as_str) {
                    None | Some("") => vec![],
                    Some(h) => hex::decode(h).ok().filter(|m| m.len() <= 32).ok_or("magic is up to 32 bytes, written in hex")?,
                };
                let end_zero = match v.get("end").and_then(Value::as_str) {
                    None | Some("") => false,
                    Some("zero") => true,
                    Some(x) => return Err(format!("end \"{x}\" isn't one this launcher knows")),
                };
                Layout::Records(Records { magic, header, size, big: v.get("big").and_then(Value::as_bool).unwrap_or(false), id, time, flag, count, end_zero })
            }
            Some(x) => return Err(format!("format \"{x}\" isn't one this launcher knows")),
            None => return Err("format is rex, lines or records".into()),
        };
        Ok(Reader { files, layout, shared: v.get("shared").and_then(Value::as_bool).unwrap_or(false) })
    }

    /// A reset can set the file aside: it holds unlocks and nothing else.
    pub fn movable(&self) -> bool {
        !self.shared
    }

    /// The places as they were written, for the game's log.
    pub fn places(&self) -> Vec<String> {
        self.files.iter().map(|f| f.join("/")).collect()
    }

    /// The unlocks in the file: id -> when (Unix seconds; 0 when the file doesn't say, or says a
    /// time that can't be right). `rex` reads ReXGlue's layout. A number no achievement can have
    /// (over `max_id`) is left out.
    pub fn read(&self, bytes: &[u8], max_id: u32, rex: impl Fn(&str) -> BTreeMap<u32, u64>) -> BTreeMap<u32, u64> {
        let mut out = match &self.layout {
            Layout::Rex => rex(&text_of(bytes)),
            Layout::Lines { line, time, hex } => read_lines(&text_of(bytes), line, *time, *hex),
            Layout::Records(r) => read_records(bytes, r),
        };
        out.retain(|id, _| *id >= 1 && *id <= max_id);
        out
    }

    /// Every file there is in the reader's places.
    pub fn candidates(&self, at: &Places) -> Vec<PathBuf> {
        let mut out = vec![];
        for f in &self.files {
            let Some(root) = at.root(&f[0]) else { continue };
            let mut budget = MAX_DIRS;
            walk(&root, &f[1..], 0, &mut budget, &mut out);
        }
        one_each(out)
    }

    /// The reader's file in a folder the player showed, or where it was found before: the file's
    /// name in that folder or the folders in it.
    pub fn in_folder(&self, folder: &Path) -> Vec<PathBuf> {
        let names: Vec<&str> = self.files.iter().filter_map(|f| f.last()).map(String::as_str).collect();
        let mut out = vec![];
        let mut budget = MAX_DIRS;
        let mut stack = vec![(folder.to_path_buf(), 0usize)];
        while let Some((d, depth)) = stack.pop() {
            if budget == 0 || out.len() >= MAX_FOUND {
                break;
            }
            budget -= 1;
            for e in std::fs::read_dir(&d).into_iter().flatten().flatten().take(2000) {
                let Ok(t) = e.file_type() else { continue };
                let name = e.file_name().to_string_lossy().to_string();
                if t.is_dir() {
                    if depth < DEEP {
                        stack.push((e.path(), depth + 1));
                    }
                } else if !name.contains(SET_ASIDE) && names.iter().any(|n| name_fits(n, &name)) {
                    out.push(e.path());
                }
            }
        }
        one_each(out)
    }
}

/// `name` fits the pattern: the same name (whatever its case), with `*` for any run of letters.
fn name_fits(pattern: &str, name: &str) -> bool {
    let (p, n) = (pattern.to_lowercase(), name.to_lowercase());
    if !p.contains('*') {
        return p == n;
    }
    let parts: Vec<&str> = p.split('*').collect();
    let mut rest = n.as_str();
    for (i, part) in parts.iter().enumerate() {
        if i == 0 {
            let Some(r) = rest.strip_prefix(part) else { return false };
            rest = r;
        } else if i == parts.len() - 1 {
            return rest.ends_with(part);
        } else {
            let Some(at) = rest.find(part) else { return false };
            rest = &rest[at + part.len()..];
        }
    }
    true
}

/// The files under `dir` that the rest of a place leads to.
fn walk(dir: &Path, rest: &[String], deep: usize, budget: &mut usize, out: &mut Vec<PathBuf>) {
    if *budget == 0 || out.len() >= MAX_FOUND {
        return;
    }
    let Some(seg) = rest.first() else { return };
    let last = rest.len() == 1;
    if seg == "**" {
        // No folder at all, or any folder (a few levels down).
        walk(dir, &rest[1..], 0, budget, out);
        if deep < DEEP {
            *budget -= 1;
            for e in std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).take(300) {
                walk(&e.path(), rest, deep + 1, budget, out);
            }
        }
        return;
    }
    if !seg.contains('*') {
        // A plain name: straight to it. On a disk that tells upper case from lower, the name as
        // the game wrote it can differ from the place's, so the folder is read when that misses.
        let p = dir.join(seg);
        let p = if p.exists() { Some(p) } else { std::fs::read_dir(dir).into_iter().flatten().flatten().find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(seg)).map(|e| e.path()) };
        match p {
            Some(p) if last => {
                if p.is_file() {
                    out.push(p);
                }
            }
            Some(p) => walk(&p, &rest[1..], 0, budget, out),
            None => {}
        }
        return;
    }
    *budget -= 1;
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten().take(2000) {
        let name = e.file_name().to_string_lossy().to_string();
        if !name_fits(seg, &name) || name.contains(SET_ASIDE) {
            continue;
        }
        let dir_here = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if last && !dir_here {
            out.push(e.path());
        } else if !last && dir_here {
            walk(&e.path(), &rest[1..], 0, budget, out);
        }
    }
}

/// One path per file (the same file reached two ways counts once), in order.
fn one_each(mut files: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen = std::collections::HashSet::new();
    files.retain(|p| seen.insert(std::fs::canonicalize(p).unwrap_or_else(|_| p.clone())));
    files.sort();
    files
}

/// The file as text: UTF-8 (with or without its mark), or UTF-16 when it starts with that mark.
fn text_of(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = bytes[2..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        return String::from_utf16_lossy(&units);
    }
    String::from_utf8_lossy(bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes)).into_owned()
}

/// A time that can be an unlock's (2005, when the Xbox 360 came out, to 2100), else 0: not known.
fn sane(t: u64) -> u64 {
    if (1_104_537_600..4_102_444_800).contains(&t) { t } else { 0 }
}

fn filetime_unix(ft: u64) -> u64 {
    (ft / 10_000_000).saturating_sub(11_644_473_600)
}

/// `2026-12-01 18:30:05` (or with a T) as Unix seconds, read as this PC's own time or as UTC.
fn text_time(s: &str, local: bool) -> u64 {
    use chrono::TimeZone;
    let s = s.trim();
    let Some(naive) = ["%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y/%m/%d %H:%M:%S"].iter().find_map(|f| chrono::NaiveDateTime::parse_from_str(s, f).ok()) else { return 0 };
    let secs = if local { chrono::Local.from_local_datetime(&naive).earliest().map(|d| d.timestamp()) } else { Some(naive.and_utc().timestamp()) };
    secs.filter(|t| *t > 0).map(|t| sane(t as u64)).unwrap_or(0)
}

fn read_lines(text: &str, line: &regex_lite::Regex, time: Time, hex: bool) -> BTreeMap<u32, u64> {
    let mut out = BTreeMap::new();
    for l in text.lines().take(100_000) {
        let Some(c) = line.captures(l) else { continue };
        let Some(id) = c.name("id").map(|m| m.as_str().trim()) else { continue };
        let id = match id.strip_prefix("0x").or_else(|| id.strip_prefix("0X")) {
            Some(h) => u32::from_str_radix(h, 16).ok(),
            None if hex => u32::from_str_radix(id, 16).ok(),
            None => id.parse().ok(),
        };
        let Some(id) = id else { continue };
        let t = c.name("time").map(|m| m.as_str().trim()).unwrap_or("");
        let at = match time {
            Time::None => 0,
            Time::Unix => t.parse::<u64>().map(sane).unwrap_or(0),
            Time::UnixMs => t.parse::<u64>().map(|v| sane(v / 1000)).unwrap_or(0),
            Time::Filetime => t.parse::<u64>().map(|v| sane(filetime_unix(v))).unwrap_or(0),
            Time::Local => text_time(t, true),
            Time::Utc => text_time(t, false),
        };
        out.entry(id).or_insert(at);
    }
    out
}

/// A whole number of 1, 2, 4 or 8 bytes.
fn number(b: &[u8], f: Field, big: bool) -> u64 {
    let s = &b[f.at..f.at + f.bytes];
    let mut v = 0u64;
    if big {
        for x in s {
            v = (v << 8) | *x as u64;
        }
    } else {
        for x in s.iter().rev() {
            v = (v << 8) | *x as u64;
        }
    }
    v
}

fn read_records(bytes: &[u8], r: &Records) -> BTreeMap<u32, u64> {
    let mut out = BTreeMap::new();
    if !bytes.starts_with(&r.magic) || bytes.len() < r.header {
        return out;
    }
    let mut n = ((bytes.len() - r.header) / r.size).min(MAX_RECORDS);
    if let Some(c) = r.count {
        n = n.min(number(bytes, c, r.big) as usize);
    }
    for i in 0..n {
        let rec = &bytes[r.header + i * r.size..r.header + (i + 1) * r.size];
        let id = number(rec, r.id, r.big);
        if id == 0 {
            if r.end_zero {
                break;
            }
            continue;
        }
        if let Some((f, mask)) = r.flag {
            if number(rec, f, r.big) & mask == 0 {
                continue;
            }
        }
        let at = match r.time {
            None | Some((_, Time::None)) => 0,
            Some((f, Time::UnixMs)) => sane(number(rec, f, r.big) / 1000),
            Some((f, Time::Filetime)) => sane(filetime_unix(number(rec, f, r.big))),
            Some((f, _)) => sane(number(rec, f, r.big)),
        };
        if id <= u32::MAX as u64 {
            out.entry(id as u32).or_insert(at);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn no_rex(_: &str) -> BTreeMap<u32, u64> {
        BTreeMap::new()
    }

    fn reader(v: Value) -> Reader {
        Reader::from_json(&v).unwrap()
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-ach-reader-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn put(p: &Path, bytes: &[u8]) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, bytes).unwrap();
    }

    /// Unleashed Recompiled's ACH-DATA (and Marathon Recomp's file): "ACH ", version, checksum,
    /// reserved, then 16-byte records { u16 id, i64 time, 6 bytes kept free }, ending at id 0.
    fn ach_data(unlocks: &[(u16, i64)], records: usize) -> Vec<u8> {
        let mut b = b"ACH ".to_vec();
        b.extend(1u32.to_le_bytes());
        b.extend(0u32.to_le_bytes());
        b.extend(0u32.to_le_bytes());
        for i in 0..records {
            let (id, at) = unlocks.get(i).copied().unwrap_or((0, 0));
            b.extend(id.to_le_bytes());
            b.extend(at.to_le_bytes());
            b.extend([0u8; 6]);
        }
        b
    }

    fn unleashed() -> Reader {
        reader(json!({"files": ["{game}/**/save/ACH-DATA", "%APPDATA%/UnleashedRecomp/save/ACH-DATA", "%USERPROFILE%/.UnleashedRecomp/save/ACH-DATA"],
            "format": "records", "magic": "41434820", "header": 16, "record": 16, "id": {"at": 0, "bytes": 2}, "time": {"at": 2, "bytes": 8, "unit": "unix"}, "end": "zero"}))
    }

    #[test]
    fn unleashed_recompileds_file_gives_each_unlock_and_its_time() {
        let b = ach_data(&[(24, 1_796_000_000), (31, 1_796_000_500), (83, 1_796_003_000)], 50);
        assert_eq!(b.len(), 816);
        let got = unleashed().read(&b, 0xFFFF, no_rex);
        assert_eq!(got, BTreeMap::from([(24, 1_796_000_000), (31, 1_796_000_500), (83, 1_796_003_000)]));
    }

    #[test]
    fn a_file_that_isnt_the_games_gives_nothing() {
        let mut b = ach_data(&[(24, 1_796_000_000)], 50);
        b[0] = b'X';
        assert!(unleashed().read(&b, 0xFFFF, no_rex).is_empty());
        assert!(unleashed().read(b"", 0xFFFF, no_rex).is_empty());
        assert!(unleashed().read(b"ACH ", 0xFFFF, no_rex).is_empty());
    }

    #[test]
    fn records_end_at_the_first_empty_one_and_a_cut_file_reads_what_is_whole() {
        // What's after the first id 0 is old data, not unlocks.
        let mut b = ach_data(&[(24, 1_796_000_000), (0, 0), (40, 1_796_000_900)], 50);
        assert_eq!(unleashed().read(&b, 0xFFFF, no_rex).len(), 1);
        // Cut off in the middle of the second record (the game was writing it).
        b = ach_data(&[(24, 1_796_000_000), (25, 1_796_000_100)], 2);
        b.truncate(16 + 16 + 7);
        assert_eq!(unleashed().read(&b, 0xFFFF, no_rex), BTreeMap::from([(24, 1_796_000_000)]));
    }

    #[test]
    fn a_time_that_cant_be_right_is_not_known_and_a_number_no_achievement_has_is_left_out() {
        let b = ach_data(&[(24, 12), (25, -5), (26, 1_796_000_000)], 50);
        let got = unleashed().read(&b, 0xFFFF, no_rex);
        assert_eq!(got, BTreeMap::from([(24, 0), (25, 0), (26, 1_796_000_000)]));
        assert_eq!(unleashed().read(&b, 25, no_rex).len(), 2);
    }

    #[test]
    fn lost_odysseys_ini_is_an_id_and_a_time_a_line() {
        let r = reader(json!({"files": ["{game}/**/profile/achievements.ini"], "format": "lines", "line": r"^\s*(?P<id>\d+)\s*=\s*(?P<time>\d+)\s*$", "time": "unix"}));
        let text = "# Lost Odyssey achievements\n# id=unix time\n1=1796000000\n 12 = 1796000100 \nbroken=1\n7=\n\n36=1796009999\n";
        assert_eq!(r.read(text.as_bytes(), 0xFFFF, no_rex), BTreeMap::from([(1, 1_796_000_000), (12, 1_796_000_100), (36, 1_796_009_999)]));
    }

    #[test]
    fn the_simpsons_games_file_has_a_cheats_column_after_the_time() {
        let r = reader(json!({"files": ["{game}/**/45410809/achievements.txt"], "format": "lines", "line": r"^\s*(?P<id>\d+)\s+(?P<time>\d+)(\s+\d+)?\s*$", "time": "unix"}));
        let text = "# id unlock_time cheats\r\n32 1796000000 0\r\n77 1796000300 1\r\n";
        assert_eq!(r.read(text.as_bytes(), 0xFFFF, no_rex), BTreeMap::from([(32, 1_796_000_000), (77, 1_796_000_300)]));
    }

    #[test]
    fn crash_of_the_titans_writes_the_date_in_the_pcs_own_time() {
        let r = reader(json!({"files": ["{game}/**/achievements.toml"], "format": "lines", "line": r#"^\s*(?P<id>\d+)\s*=\s*"(?P<time>[^"]+)""#, "time": "local"}));
        let text = "# CrashRecomp: the Xbox 360 achievements unlocked here.\n[unlocked]\n17 = \"2026-12-01 18:30:05\"  # First Blood\n71 = \"not a date\"\n";
        let got = r.read(text.as_bytes(), 0xFFFF, no_rex);
        use chrono::TimeZone;
        let want = chrono::Local.with_ymd_and_hms(2026, 12, 1, 18, 30, 5).earliest().unwrap().timestamp() as u64;
        assert_eq!(got, BTreeMap::from([(17, want), (71, 0)]));
        // The same text as UTC.
        let r = reader(json!({"files": ["{game}/a.toml"], "format": "lines", "line": r#"^(?P<id>\d+) = "(?P<time>[^"]+)""#, "time": "utc"}));
        assert_eq!(r.read(b"17 = \"2026-12-01T18:30:05\"", 0xFFFF, no_rex), BTreeMap::from([(17, 1_796_149_805)]));
    }

    #[test]
    fn halo_3s_file_says_how_many_records_it_has_and_keeps_windows_times() {
        // "H3AC", version, record count, payload size, hash, 4 bytes kept free; then
        // { u32 id, u32 flags, u64 FILETIME }.
        let r = reader(json!({"files": ["{game}/**/profiles/*/achievements.bin", "%LOCALAPPDATA%/Halo3/profiles/*/achievements.bin"],
            "format": "records", "magic": "48334143", "header": 24, "record": 16, "count": {"at": 8, "bytes": 4},
            "id": {"at": 0, "bytes": 4}, "flag": {"at": 4, "bytes": 4, "mask": 131072}, "time": {"at": 8, "bytes": 8, "unit": "filetime"}}));
        let ft = |unix: u64| (unix + 11_644_473_600) * 10_000_000;
        let mut b = b"H3AC".to_vec();
        for v in [1u32, 2, 32, 0, 0] {
            b.extend(v.to_le_bytes());
        }
        for (id, flags, at) in [(6u32, 0x20000u32, ft(1_796_000_000)), (62, 0x20000, ft(1_796_000_700)), (9, 0x20000, ft(1_796_000_900))] {
            b.extend(id.to_le_bytes());
            b.extend(flags.to_le_bytes());
            b.extend(at.to_le_bytes());
        }
        // Two records by the header's count: the third is left over from an older, longer file.
        assert_eq!(r.read(&b, 0xFFFF, no_rex), BTreeMap::from([(6, 1_796_000_000), (62, 1_796_000_700)]));
        // A record without the "achieved" bit isn't an unlock.
        b[24 + 4..24 + 8].copy_from_slice(&0u32.to_le_bytes());
        assert_eq!(r.read(&b, 0xFFFF, no_rex), BTreeMap::from([(62, 1_796_000_700)]));
    }

    #[test]
    fn numbers_can_be_the_other_way_round_and_in_milliseconds() {
        let r = reader(json!({"files": ["{game}/t.dat"], "format": "records", "record": 12, "big": true, "id": {"at": 0, "bytes": 4}, "time": {"at": 4, "bytes": 8, "unit": "unix_ms"}}));
        let mut b = 300u32.to_be_bytes().to_vec();
        b.extend(1_796_000_000_123u64.to_be_bytes());
        b.extend(0u32.to_be_bytes());
        b.extend(0u64.to_be_bytes());
        b.extend(7u32.to_be_bytes());
        b.extend(1_796_000_500_000u64.to_be_bytes());
        // Without "end": "zero", an empty record in the middle is skipped.
        assert_eq!(r.read(&b, 0xFFFF, no_rex), BTreeMap::from([(7, 1_796_000_500), (300, 1_796_000_000)]));
    }

    #[test]
    fn a_rex_file_in_a_place_of_its_own_is_read_the_usual_way() {
        let r = reader(json!({"files": ["%APPDATA%/ElGuslml Recomps/profiles/*/achievements/41560840.toml"], "format": "rex"}));
        let got = r.read(b"\xEF\xBB\xBF[unlocked.8]\nfiletime = 1\n", 0xFFFF, |t| {
            assert!(t.starts_with("[unlocked.8]"));
            BTreeMap::from([(8, 5), (70_000, 5)])
        });
        assert_eq!(got, BTreeMap::from([(8, 5)]));
    }

    #[test]
    fn text_with_a_utf16_mark_is_read_too() {
        let r = reader(json!({"files": ["{game}/a.ini"], "format": "lines", "line": r"^(?P<id>\d+)=(?P<time>\d+)", "time": "unix"}));
        let mut b = vec![0xFF, 0xFE];
        for u in "5=1796000000\r\n".encode_utf16() {
            b.extend(u.to_le_bytes());
        }
        assert_eq!(r.read(&b, 0xFFFF, no_rex), BTreeMap::from([(5, 1_796_000_000)]));
    }

    #[test]
    fn hex_ids_are_read_when_the_file_writes_them_so() {
        let r = reader(json!({"files": ["{game}/a.txt"], "format": "lines", "line": r"^(?P<id>[0-9A-Fa-fx]+)$", "id_hex": true}));
        assert_eq!(r.read(b"1F\n0x20\nzz\n", 0xFFFF, no_rex), BTreeMap::from([(31, 0), (32, 0)]));
    }

    #[test]
    fn the_file_is_found_in_the_games_folder_and_the_players_own() {
        let d = tmp("find");
        let (game, appdata) = (d.join("game"), d.join("AppData").join("Roaming"));
        let at = Places { game: game.clone(), appdata: Some(appdata.clone()), ..Default::default() };
        let r = unleashed();
        assert!(r.candidates(&at).is_empty());
        // Next to the game (portable.txt): in its own folder, however deep the program is.
        put(&game.join("bin").join("win").join("save").join("ACH-DATA"), b"x");
        assert_eq!(r.candidates(&at), vec![game.join("bin").join("win").join("save").join("ACH-DATA")]);
        // And in the player's own folder.
        put(&appdata.join("UnleashedRecomp").join("save").join("ACH-DATA"), b"x");
        assert_eq!(r.candidates(&at).len(), 2);
        // Straight in the game's folder too: ** is also no folder at all.
        let r2 = reader(json!({"files": ["{game}/**/ACH-DATA"], "format": "rex"}));
        put(&game.join("ACH-DATA"), b"x");
        assert_eq!(r2.candidates(&at).len(), 2);
        // A place whose folder this PC doesn't have is passed over.
        let r3 = reader(json!({"files": ["%DOCUMENTS%/x/ACH-DATA"], "format": "rex"}));
        assert!(r3.candidates(&at).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_star_is_any_one_folder_and_part_of_a_name() {
        let d = tmp("star");
        let local = d.join("Local");
        let at = Places { game: d.join("game"), localappdata: Some(local.clone()), ..Default::default() };
        let r = reader(json!({"files": ["%LOCALAPPDATA%/Halo3/profiles/*/achievements.bin", "{game}/saves/slot*.dat"], "format": "rex"}));
        put(&local.join("Halo3").join("profiles").join("E000000000000001").join("achievements.bin"), b"x");
        put(&local.join("Halo3").join("profiles").join("E000000000000002").join("achievements.bin"), b"x");
        // Not two folders down, and not a folder of that name.
        put(&local.join("Halo3").join("profiles").join("a").join("b").join("achievements.bin"), b"x");
        std::fs::create_dir_all(local.join("Halo3").join("profiles").join("c").join("achievements.bin")).unwrap();
        put(&d.join("game").join("saves").join("slot1.dat"), b"x");
        put(&d.join("game").join("saves").join("SLOT2.DAT"), b"x");
        put(&d.join("game").join("saves").join("other.dat"), b"x");
        // A file a reset set aside isn't the game's file any more.
        put(&d.join("game").join("saves").join("slot1.dat.before-reset-1796000000"), b"x");
        let got = r.candidates(&at);
        assert_eq!(got.len(), 4, "{got:?}");
        assert!(got.iter().all(|p| !p.to_string_lossy().contains("before-reset") && !p.ends_with("other.dat")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_folder_the_player_showed_is_looked_in_for_the_files_name() {
        let d = tmp("shown");
        let r = unleashed();
        put(&d.join("mods").join("MyMod").join("save").join("ACH-DATA"), b"x");
        put(&d.join("mods").join("MyMod").join("save").join("SYS-DATA"), b"x");
        put(&d.join("ACH-DATA.before-reset-1"), b"x");
        assert_eq!(r.in_folder(&d), vec![d.join("mods").join("MyMod").join("save").join("ACH-DATA")]);
        assert_eq!(r.in_folder(&d.join("mods").join("MyMod").join("save")).len(), 1);
        assert!(r.in_folder(&d.join("nowhere")).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn names_fit_whatever_their_case() {
        assert!(name_fits("ACH-DATA", "ach-data"));
        assert!(name_fits("slot*.dat", "Slot12.DAT"));
        assert!(name_fits("*.toml", "41560840.toml"));
        assert!(name_fits("user-*", "user-modded"));
        assert!(name_fits("a*b*c", "aXXbYYc"));
        assert!(!name_fits("a*b*c", "aXXcYYb"));
        assert!(!name_fits("slot*.dat", "slot1.dat.bak"));
        assert!(!name_fits("ACH-DATA", "ACH-DATA2"));
    }

    #[test]
    fn a_reader_that_isnt_right_says_why() {
        let bad = |v: Value| Reader::from_json(&v).unwrap_err();
        assert!(bad(json!({})).contains("files"));
        assert!(bad(json!({"files": [], "format": "rex"})).contains("1 to"));
        assert!(bad(json!({"files": ["C:/Windows/x.dat"], "format": "rex"})).contains("start with"));
        assert!(bad(json!({"files": ["/etc/passwd"], "format": "rex"})).contains("start with"));
        assert!(bad(json!({"files": ["{game}/../x.dat"], "format": "rex"})).contains("can't have"));
        assert!(bad(json!({"files": ["{game}/a/%APPDATA%/x"], "format": "rex"})).contains("can't have"));
        assert!(bad(json!({"files": ["{game}"], "format": "rex"})).contains("names no file"));
        assert!(bad(json!({"files": ["{game}/save/*"], "format": "rex"})).contains("end with"));
        assert!(bad(json!({"files": ["{game}/a"]})).contains("format is"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "zip"})).contains("isn't one"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "lines"})).contains("line"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "lines", "line": "("})).contains("pattern"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "lines", "line": r"(\d+)"})).contains("named id"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "lines", "line": r"(?P<id>\d+)", "time": "unix"})).contains("named time"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "lines", "line": r"(?P<id>\d+)=(?P<time>\d+)", "time": "moon"})).contains("isn't one"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "records"})).contains("record"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "records", "record": 16})).contains("id is missing"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "records", "record": 4, "id": {"at": 2, "bytes": 4}})).contains("fit"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "records", "record": 16, "id": {"at": 0, "bytes": 3}})).contains("one of"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "records", "record": 16, "id": {"at": 0, "bytes": 2}, "time": {"at": 2, "bytes": 8, "unit": "local"}})).contains("isn't one"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "records", "record": 16, "id": {"at": 0, "bytes": 2}, "count": {"at": 8, "bytes": 4}})).contains("header"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "records", "record": 16, "id": {"at": 0, "bytes": 2}, "magic": "xyz"})).contains("hex"));
        assert!(bad(json!({"files": ["{game}/a"], "format": "records", "record": 16, "id": {"at": 0, "bytes": 2}, "flag": {"at": 4, "bytes": 4, "mask": 0}})).contains("mask"));
        // A file that holds the saves too isn't moved by a reset.
        assert!(reader(json!({"files": ["{game}/a"], "format": "rex"})).movable());
        assert!(!reader(json!({"files": ["{game}/a"], "format": "rex", "shared": true})).movable());
        // Backslashes are the same as slashes.
        assert_eq!(reader(json!({"files": ["%APPDATA%\\UnleashedRecomp\\save\\ACH-DATA"], "format": "rex"})).places(), vec!["%APPDATA%/UnleashedRecomp/save/ACH-DATA"]);
    }

    /// The starting layouts the website's admin offers (admin/inc/ach_reader.php), as it sends them.
    #[test]
    fn the_websites_starting_layouts_are_all_understood() {
        let all: Value = serde_json::from_str(
            r##"
        [
            {
                "files": [
                    "{game}/**/save/ACH-DATA",
                    "%APPDATA%/UnleashedRecomp/save/ACH-DATA"
                ],
                "format": "records",
                "header": 16,
                "record": 16,
                "id": {
                    "at": 0,
                    "bytes": 2
                },
                "time": {
                    "at": 2,
                    "bytes": 8,
                    "unit": "unix"
                },
                "magic": "41434820",
                "end": "zero"
            },
            {
                "files": [
                    "{game}/**/profiles/*/achievements.bin",
                    "%LOCALAPPDATA%/Halo3/profiles/*/achievements.bin"
                ],
                "format": "records",
                "header": 24,
                "record": 16,
                "id": {
                    "at": 0,
                    "bytes": 4
                },
                "time": {
                    "at": 8,
                    "bytes": 8,
                    "unit": "filetime"
                },
                "count": {
                    "at": 8,
                    "bytes": 4
                },
                "magic": "48334143"
            },
            {
                "files": [
                    "{game}/**/profile/achievements.ini"
                ],
                "format": "lines",
                "line": "^\\s*(?P<id>\\d+)\\s*=\\s*(?P<time>\\d+)\\s*$",
                "time": "unix"
            },
            {
                "files": [
                    "{game}/**/45410809/achievements.txt"
                ],
                "format": "lines",
                "line": "^\\s*(?P<id>\\d+)\\s+(?P<time>\\d+)(\\s+\\d+)?\\s*$",
                "time": "unix"
            },
            {
                "files": [
                    "{game}/**/achievements.toml"
                ],
                "format": "lines",
                "line": "^\\s*(?P<id>\\d+)\\s*=\\s*\"(?P<time>[^\"]+)\"",
                "time": "local"
            },
            {
                "files": [
                    "%APPDATA%/ElGuslml Recomps/profiles/*/achievements/41560840.toml",
                    "{game}/userdata/achievements/41560840.toml"
                ],
                "format": "rex"
            }
        ]
"##,
        )
        .unwrap();
        let all = all.as_array().unwrap();
        assert_eq!(all.len(), 6);
        for v in all {
            let r = Reader::from_json(v).unwrap_or_else(|e| panic!("{e}: {v}"));
            assert!(r.movable());
            assert_eq!(r.places().len(), v["files"].as_array().unwrap().len());
        }
    }
}
