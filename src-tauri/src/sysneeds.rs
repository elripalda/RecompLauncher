//! What a game needs from the PC (`system` in its recomplauncher.json), by system: the oldest
//! Windows or macOS it runs on, the oldest glibc for its Linux build, and its graphics API. The
//! launcher compares what it can (the system's version, glibc) with this PC, and says so when the
//! PC is too old. It never stops the game: the developer may be wrong, or the PC may manage.
//!
//! It can also give a minimum and a recommended PC (`minimum`, `recommended`), shared by every
//! system or a system's own, for the game's page. Their text is shown as the developer wrote
//! it. What can be checked (the system's version, glibc, the graphics API, `cpu_features`, and a
//! `ram` that is one plain amount) is marked for this PC when the launcher can tell (requirements,
//! mark_checks).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// `system`: one part for each system the game ships a build for. A part or a key left out is no
/// known need.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct SystemNeeds {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub windows: Option<OsNeeds>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linux: Option<OsNeeds>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub macos: Option<OsNeeds>,
    /// The minimum PC for every system. Kept as written (any JSON), so a key or a value this
    /// launcher doesn't know never stops the file from loading.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minimum: Option<Value>,
    /// The recommended PC for every system, kept the same way.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recommended: Option<Value>,
    /// Anything else about the PC it needs, for every system: plain text, kept as written.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct OsNeeds {
    /// The oldest Windows ("10", "11", or a build like "10.0.19041") or macOS ("13", "14.4").
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub version: String,
    /// The oldest glibc its Linux build runs with ("2.35").
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub glibc: String,
    /// The graphics API it draws with and its oldest version: {"vulkan": "1.3"}.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub graphics: BTreeMap<String, String>,
    /// This system's own minimum: its keys take the place of the shared minimum's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minimum: Option<Value>,
    /// This system's own recommended PC, the same way.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recommended: Option<Value>,
}

/// The graphics APIs `system.*.graphics` names.
pub const GRAPHICS: [&str; 6] = ["vulkan", "opengl", "d3d12", "d3d11", "d3d9", "metal"];

impl SystemNeeds {
    /// The part for a build for `os` ("windows", "linux", "macos"). A Windows build played
    /// through Proton has the Windows part, though nothing of it is checked there.
    pub fn for_build(&self, os: &str) -> Option<&OsNeeds> {
        match os {
            "windows" => self.windows.as_ref(),
            "linux" => self.linux.as_ref(),
            "macos" => self.macos.as_ref(),
            _ => None,
        }
    }
}

/// Something this PC has older than the game asks for: what ("windows", "macos", "glibc"), the
/// oldest the game runs on, and what the PC has.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TooOld {
    pub what: &'static str,
    pub want: String,
    pub have: String,
}

/// What of `needs` a PC on `pc_os` with these versions doesn't have. `build_os` is the build's own
/// system: a Windows build through Proton checks nothing (its Windows version means nothing there,
/// and Proton brings its own libraries). A version the PC can't tell is never counted against it.
pub fn too_old(needs: &OsNeeds, build_os: &str, pc_os: &str, os_version: Option<&str>, glibc: Option<&str>) -> Vec<TooOld> {
    if build_os != pc_os {
        return vec![];
    }
    // Linux has no one version to ask for: its games are checked by glibc.
    if pc_os == "linux" {
        let want = needs.glibc.trim();
        return match glibc {
            Some(have) if !want.is_empty() && !at_least(have, want) => vec![TooOld { what: "glibc", want: want.to_string(), have: have.to_string() }],
            _ => vec![],
        };
    }
    let want = needs.version.trim();
    let Some(have) = os_version.filter(|_| !want.is_empty()) else { return vec![] };
    let windows = pc_os == "windows";
    let ok = if windows { windows_at_least(have, want) } else { at_least(have, want) };
    if ok {
        return vec![];
    }
    vec![TooOld { what: if windows { "windows" } else { "macos" }, want: want.to_string(), have: have.to_string() }]
}

/// Whether version `have` is `want` or newer, part by part as numbers: 2.39 is newer than 2.4.
/// Parts that aren't numbers count as 0, and a missing part as 0 (14 is 14.0).
pub fn at_least(have: &str, want: &str) -> bool {
    let parts = |v: &str| -> Vec<u64> { v.trim().split('.').map(|p| p.trim().parse().unwrap_or(0)).collect() };
    let (h, w) = (parts(have), parts(want));
    for i in 0..h.len().max(w.len()) {
        let (a, b) = (h.get(i).copied().unwrap_or(0), w.get(i).copied().unwrap_or(0));
        if a != b {
            return a > b;
        }
    }
    true
}

/// Windows says it's 10.0.<build> for 10 and 11 alike: Windows 11 is build 22000 and later.
pub fn windows_at_least(have: &str, want: &str) -> bool {
    let build = have.split('.').nth(2).and_then(|b| b.trim().parse::<u64>().ok()).unwrap_or(0);
    match want.trim() {
        "11" => at_least(have, "10") && build >= 22000,
        w => at_least(have, w),
    }
}

/// This PC's glibc ("2.39"), the one the launcher runs with: inside the Flatpak that's the
/// runtime's, which is also the one its games get.
pub fn glibc_version() -> Option<String> {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    {
        extern "C" {
            fn gnu_get_libc_version() -> *const std::os::raw::c_char;
        }
        // SAFETY: glibc returns a pointer to a static, NUL-terminated string.
        let v = unsafe { std::ffi::CStr::from_ptr(gnu_get_libc_version()) };
        return Some(v.to_string_lossy().trim().to_string()).filter(|s| !s.is_empty());
    }
    #[allow(unreachable_code)]
    None
}

/// This PC's Windows ("10.0.22631") or macOS ("14.5") version; None on Linux, whose games are
/// checked by glibc instead.
pub fn os_version() -> Option<String> {
    #[cfg(windows)]
    {
        return Some(crate::win::os_version()).filter(|v| !v.is_empty());
    }
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("/usr/bin/sw_vers").arg("-productVersion").output().ok()?;
        return Some(String::from_utf8_lossy(&out.stdout).trim().to_string()).filter(|v| !v.is_empty());
    }
    #[allow(unreachable_code)]
    None
}

/// The keys of a minimum or recommended PC that the page has its own (translated) label for, in
/// the order it shows them. Any other key is shown after them under its own name.
const LEVEL_KEYS: [&str; 5] = ["os", "cpu", "gpu", "ram", "storage"];

/// The processor features a level can ask for in `cpu_features`: free text can't be checked, and
/// an instruction set the build was compiled for can. Only AVX2 for now; any other name is left
/// out (the developer tools name it).
pub const CPU_FEATURES: [&str; 1] = ["avx2"];

/// How much of a line, and of the notes, the page shows: the rest is cut, with an ellipsis, so a
/// long text can't push the rest of the page away.
pub const LINE_MAX: usize = 200;
pub const NOTES_MAX: usize = 600;

/// The minimum and recommended PC a game gives, for its page: every line as the developer wrote it.
#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct Requirements {
    /// Every system's lines, for whatever shows them all: one for every system ("") from the shared
    /// levels, and one for each system whose part gives levels of its own (with the shared ones
    /// under it) that don't come out the same as the shared list.
    pub systems: Vec<SystemReqs>,
    /// The one of `systems` this player's page shows: their build's system when the file has
    /// lines of its own for it, otherwise "" (the shared one). The launcher shows only this one,
    /// so a player on Windows never sees the lines for a Mac. Missing from `systems` when the
    /// file has nothing for them.
    pub yours: String,
    /// `system.notes`, for every system.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub notes: String,
    /// This PC as the launcher knows it, shown beside them for the player to compare.
    pub pc: YourPc,
    /// What the player's build asks for that can be checked, in the table's rows: its system's
    /// version or glibc, its graphics API, the processor's `cpu_features` and a plain `ram`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub checks: Vec<Check>,
}

/// One need that can be checked: its row ("os", "cpu", "gpu" or "ram") and level ("minimum" or
/// "recommended"), and whether this PC has it, for the mark in the Your PC column.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Check {
    pub row: &'static str,
    pub level: &'static str,
    /// "windows", "macos", "glibc", a processor feature ("avx2"), a graphics API ("vulkan")
    /// or "ram".
    pub what: String,
    /// The oldest version, as written, or the memory in GB ("8"); empty for a processor feature.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub version: String,
    /// Whether this PC has it (mark_checks): None when the launcher can't tell.
    pub have: Option<bool>,
}

/// The player's system, processor, graphics card and memory (usage::PcInfo); empty or None when not
/// known. The free space beside Storage is read on its own (install_room), each time it's shown.
#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct YourPc {
    pub os: String,
    pub cpu: String,
    pub gpu: String,
    pub ram_gb: Option<u32>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct SystemReqs {
    /// "windows", "linux", "macos", or "" for every system.
    pub os: String,
    pub minimum: Vec<Line>,
    pub recommended: Vec<Line>,
}

/// One line: its key (one of LEVEL_KEYS, the developer's own key shown as its name, or "" for a
/// level written as plain text) and the text, as written.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Line {
    pub key: String,
    pub text: String,
}

/// A value as the developer wrote it, as plain text: a string as it is, anything else as its JSON.
/// Line breaks are kept; past `max` characters it's cut, with an ellipsis.
fn as_written(v: &Value, max: usize) -> String {
    let text = match v {
        Value::String(s) => s.replace("\r\n", "\n").trim().to_string(),
        Value::Null => String::new(),
        other => other.to_string(),
    };
    if text.chars().count() <= max {
        return text;
    }
    let cut: String = text.chars().take(max).collect();
    format!("{}…", cut.trim_end())
}

/// A level's lines, the system's own keys in place of the shared ones: the known keys first in the
/// page's order, then the rest by name. A level written as plain text instead of keys is kept as
/// one line, so nothing written is lost. Empty values are left out.
fn level_lines(shared: Option<&Value>, own: Option<&Value>) -> Vec<Line> {
    let mut keys: BTreeMap<String, String> = BTreeMap::new();
    for level in [shared, own].into_iter().flatten() {
        let Some(map) = level.as_object() else {
            keys.insert(String::new(), as_written(level, LINE_MAX));
            continue;
        };
        for (k, v) in map {
            let k = k.trim();
            // Checked, not shown as text: it's a check (level_features).
            if k == "cpu_features" {
                continue;
            }
            keys.insert(k.to_string(), as_written(v, LINE_MAX));
        }
    }
    keys.retain(|_, v| !v.is_empty());
    let line = |k: &str, v: &String| Line { key: k.to_string(), text: v.clone() };
    let known = LEVEL_KEYS.iter().filter_map(|k| keys.get(*k).map(|v| line(k, v)));
    let other = keys.iter().filter(|(k, _)| !LEVEL_KEYS.contains(&k.as_str())).map(|(k, v)| line(k, v));
    known.chain(other).collect()
}

/// The names in a `cpu_features` list the launcher knows (CPU_FEATURES), lower case, each once.
fn known_features(v: &Value) -> Vec<String> {
    let names = v.as_array().map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>()).unwrap_or_default();
    let mut out: Vec<String> = vec![];
    for name in names {
        let name = name.trim().to_ascii_lowercase();
        if CPU_FEATURES.contains(&name.as_str()) && !out.contains(&name) {
            out.push(name);
        }
    }
    out
}

/// A level's `cpu_features` the launcher knows, the system's own list in place of the shared one.
fn level_features(shared: Option<&Value>, own: Option<&Value>) -> Vec<String> {
    let list = |level: Option<&Value>| level.and_then(|l| l.get("cpu_features")).map(known_features);
    list(own).or_else(|| list(shared)).unwrap_or_default()
}

/// A `ram` line's memory in GB when its whole text is one plain amount: "8 GB", "16 GB RAM", "8 GB of
/// memory". Anything more ("8 GB (16 GB with integrated graphics)") is the developer's to explain, so
/// it's never guessed at.
fn plain_gb(text: &str) -> Option<u32> {
    let text = text.trim().to_ascii_lowercase();
    let (amount, unit) = text.split_at(text.find(|c: char| !c.is_ascii_digit())?);
    let unit = unit.split_whitespace().collect::<Vec<_>>().join(" ");
    let plain = matches!(unit.as_str(), "gb" | "gb ram" | "gb memory" | "gb of ram" | "gb of memory");
    amount.parse().ok().filter(|gb| plain && *gb > 0)
}

/// Whether a PC that reports `have` GB was sold with `need` GB. The system and built-in graphics keep
/// some for themselves (a 16 GB Steam Deck reports 15, an 8 GB laptop 7), so up to a sixth may be
/// missing: less than the step down to the next size sold (6, 12 or 24 GB).
fn enough_ram(have: u32, need: u32) -> bool {
    f64::from(have) >= (f64::from(need) * 5.0 / 6.0).round()
}

/// The checks for a build for `build_os`: its system's version (glibc for Linux) and graphics APIs
/// as minimum needs, and the processor features and plain memory each level asks for. Not checked
/// yet (have: None).
fn checks_for(needs: &SystemNeeds, build_os: &str) -> Vec<Check> {
    let part = needs.for_build(build_os);
    let check_for = |row, level, what: &str, version: &str| Check { row, level, what: what.to_string(), version: version.trim().to_string(), have: None };
    let mut out = vec![];
    if let Some(p) = part {
        let os_what = if build_os == "linux" { "glibc" } else { build_os };
        let os_version = if build_os == "linux" { &p.glibc } else { &p.version };
        if !os_version.trim().is_empty() {
            out.push(check_for("os", "minimum", os_what, os_version));
        }
        for (api, version) in &p.graphics {
            out.push(check_for("gpu", "minimum", api, version));
        }
    }
    let own_min = part.and_then(|p| p.minimum.as_ref());
    let own_rec = part.and_then(|p| p.recommended.as_ref());
    for f in level_features(needs.minimum.as_ref(), own_min) {
        out.push(check_for("cpu", "minimum", &f, ""));
    }
    for f in level_features(needs.recommended.as_ref(), own_rec) {
        out.push(check_for("cpu", "recommended", &f, ""));
    }
    for (level, lines) in [("minimum", level_lines(needs.minimum.as_ref(), own_min)), ("recommended", level_lines(needs.recommended.as_ref(), own_rec))] {
        let ram = lines.iter().find(|l| l.key == "ram").and_then(|l| plain_gb(&l.text));
        if let Some(gb) = ram {
            out.push(check_for("ram", level, "ram", &gb.to_string()));
        }
    }
    out
}

/// What the launcher knows about this PC, for mark_checks. A None is something it can't tell.
pub struct PcFacts<'a> {
    /// The PC's system: "windows", "linux" or "macos".
    pub os: &'a str,
    /// Windows' ("10.0.22631") or macOS's ("14.5") version.
    pub os_version: Option<&'a str>,
    pub glibc: Option<&'a str>,
    /// Whether a Vulkan driver is there.
    pub vulkan: Option<bool>,
    /// Its version, where the launcher can read it (dllcheck::vulkan_here).
    pub vulkan_version: Option<&'a str>,
    /// Whether the processor has a feature (pc_has).
    pub feature: &'a dyn Fn(&str) -> Option<bool>,
    /// The memory it reports, in whole GB (usage::PcInfo).
    pub ram_gb: Option<u32>,
}

/// Marks each check for this PC: Some(true) when it has it, Some(false) when it doesn't, None when
/// the launcher can't tell (a Direct3D level, a system the build isn't played on, like a Windows
/// build through Proton, or a version it can't read). Vulkan counts as there when its
/// driver is, unless its version is known and older.
pub fn mark_checks(checks: &mut [Check], pc: &PcFacts) {
    for p in checks.iter_mut() {
        p.have = match p.row {
            "cpu" => (pc.feature)(&p.what),
            "gpu" if p.what == "vulkan" => pc.vulkan.map(|there| there && pc.vulkan_version.is_none_or(|have| at_least(have, &p.version))),
            "os" => os_has(p, pc),
            "ram" => pc.ram_gb.zip(p.version.parse().ok()).map(|(have, need)| enough_ram(have, need)),
            _ => None,
        };
    }
}

fn os_has(p: &Check, pc: &PcFacts) -> Option<bool> {
    match p.what.as_str() {
        "glibc" if pc.os == "linux" => pc.glibc.map(|have| at_least(have, &p.version)),
        "windows" if pc.os == "windows" => pc.os_version.map(|have| windows_at_least(have, &p.version)),
        "macos" if pc.os == "macos" => pc.os_version.map(|have| at_least(have, &p.version)),
        _ => None,
    }
}

/// Whether this PC's processor has a feature of CPU_FEATURES. None on a processor that isn't
/// x86-64, where the x86 instruction sets don't apply the same way.
pub fn pc_has(feature: &str) -> Option<bool> {
    #[cfg(target_arch = "x86_64")]
    {
        return match feature {
            "avx2" => Some(std::arch::is_x86_feature_detected!("avx2")),
            _ => None,
        };
    }
    #[allow(unreachable_code)]
    {
        let _ = feature;
        None
    }
}

/// The game's minimum and recommended PC for its page, as written, and its checks (checks_for), not
/// yet checked (mark_checks). `build_os` is the system the player's build is for (Windows for the
/// Windows build through Proton): `yours` names the lines the launcher shows for it. None when the
/// file gives no level, notes or anything to check.
pub fn requirements(needs: &SystemNeeds, build_os: &str) -> Option<Requirements> {
    let notes = needs.notes.as_ref().map(|n| as_written(n, NOTES_MAX)).unwrap_or_default();
    let checks = checks_for(needs, build_os);
    let mut out = Requirements { systems: vec![], yours: String::new(), notes, pc: YourPc::default(), checks };
    let shared_min = level_lines(needs.minimum.as_ref(), None);
    let shared_rec = level_lines(needs.recommended.as_ref(), None);
    if !shared_min.is_empty() || !shared_rec.is_empty() {
        out.systems.push(SystemReqs { os: String::new(), minimum: shared_min.clone(), recommended: shared_rec.clone() });
    }
    let parts = [("windows", &needs.windows), ("linux", &needs.linux), ("macos", &needs.macos)];
    for (os, part) in parts {
        // A part with only `version`, `glibc` or `graphics` has no lines of its own.
        let Some(part) = part.as_ref().filter(|p| p.minimum.is_some() || p.recommended.is_some()) else { continue };
        let minimum = level_lines(needs.minimum.as_ref(), part.minimum.as_ref());
        let recommended = level_lines(needs.recommended.as_ref(), part.recommended.as_ref());
        // Kept when it empties the shared lines: a system that blanks them needs none of them.
        let same = minimum == shared_min && recommended == shared_rec;
        if same {
            continue;
        }
        out.systems.push(SystemReqs { os: os.to_string(), minimum, recommended });
    }
    if out.systems.iter().any(|s| s.os == build_os) {
        out.yours = build_os.to_string();
    }
    (!out.systems.is_empty() || !out.notes.is_empty() || !out.checks.is_empty()).then_some(out)
}

/// Values in `system` that don't read as a version, and graphics APIs it doesn't know: for the
/// developer tools.
pub fn bad_values(s: &SystemNeeds) -> Vec<String> {
    let looks_like_version = |v: &str| !v.trim().is_empty() && v.trim().split('.').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()));
    let mut out = vec![];
    for (os, part) in [("windows", &s.windows), ("linux", &s.linux), ("macos", &s.macos)] {
        let Some(part) = part else { continue };
        if !part.version.is_empty() && !looks_like_version(&part.version) {
            out.push(format!("system.{os}.version \"{}\"", part.version));
        }
        if !part.glibc.is_empty() && (os != "linux" || !looks_like_version(&part.glibc)) {
            out.push(format!("system.{os}.glibc \"{}\"", part.glibc));
        }
        if os == "linux" && !part.version.is_empty() {
            out.push("system.linux.version (Linux builds give glibc instead)".to_string());
        }
        for (api, v) in &part.graphics {
            if !GRAPHICS.contains(&api.as_str()) {
                out.push(format!("system.{os}.graphics.{api}"));
            } else if !v.is_empty() && !v.split(['.', '_']).all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())) {
                out.push(format!("system.{os}.graphics.{api} \"{v}\""));
            }
        }
    }
    out
}

/// What of the minimum and recommended PCs the page shows differently from the rest, for the
/// developer tools: a value that isn't text (shown as its JSON) and a level that isn't an object
/// (shown as one line). Any key is allowed, so a key of the project's own is never named here.
pub fn level_notes(s: &SystemNeeds) -> Vec<String> {
    let shared = [("system", &s.minimum, &s.recommended)];
    let own = [("system.windows", &s.windows), ("system.linux", &s.linux), ("system.macos", &s.macos)];
    let own = own.into_iter().filter_map(|(at, p)| p.as_ref().map(|p| (at, &p.minimum, &p.recommended)));
    let mut out = vec![];
    if s.notes.as_ref().is_some_and(|n| !n.is_string()) {
        out.push("system.notes isn't text".to_string());
    }
    for (at, min, rec) in shared.into_iter().chain(own) {
        for (name, level) in [("minimum", min), ("recommended", rec)] {
            let Some(level) = level else { continue };
            let Some(map) = level.as_object() else {
                out.push(format!("{at}.{name} isn't an object"));
                continue;
            };
            for (k, v) in map {
                if k.trim() == "cpu_features" {
                    out.extend(feature_notes(&format!("{at}.{name}.cpu_features"), v));
                    continue;
                }
                if !v.is_string() {
                    out.push(format!("{at}.{name}.{k} isn't text"));
                }
            }
        }
    }
    out
}

/// A `cpu_features` list that isn't one, and names in it the launcher doesn't check.
fn feature_notes(at: &str, v: &Value) -> Vec<String> {
    let Some(list) = v.as_array() else { return vec![format!("{at} isn't a list")] };
    let known = CPU_FEATURES.join(", ");
    let unknown = list.iter().filter(|n| !n.as_str().is_some_and(|n| CPU_FEATURES.contains(&n.trim().to_ascii_lowercase().as_str())));
    unknown.map(|n| format!("{at}: {n} isn't checked (only {known})")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn needs(json: &str) -> SystemNeeds {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn versions_compare_as_numbers_part_by_part() {
        assert!(at_least("2.39", "2.35"));
        assert!(at_least("2.35", "2.35"));
        assert!(!at_least("2.31", "2.35"));
        assert!(at_least("2.39", "2.4"), "39 is more than 4");
        assert!(at_least("14", "14.0"));
        assert!(!at_least("13.6", "14"));
    }

    #[test]
    fn windows_11_is_told_by_its_build() {
        assert!(windows_at_least("10.0.22631", "11"));
        assert!(!windows_at_least("10.0.19045", "11"));
        assert!(windows_at_least("10.0.19045", "10"));
        assert!(!windows_at_least("10.0.17763", "10.0.19041"));
    }

    #[test]
    fn an_old_glibc_is_named_with_both_versions() {
        let n = needs(r#"{"linux":{"glibc":"2.35","graphics":{"vulkan":"1.3"}}}"#);
        let got = too_old(n.for_build("linux").unwrap(), "linux", "linux", None, Some("2.31"));
        assert_eq!(got, vec![TooOld { what: "glibc", want: "2.35".into(), have: "2.31".into() }]);
        assert!(too_old(n.for_build("linux").unwrap(), "linux", "linux", None, Some("2.39")).is_empty());
    }

    #[test]
    fn an_old_windows_or_mac_is_named() {
        let n = needs(r#"{"windows":{"version":"11"},"macos":{"version":"14"}}"#);
        let win = too_old(n.for_build("windows").unwrap(), "windows", "windows", Some("10.0.19045"), None);
        assert_eq!(win[0].what, "windows");
        let mac = too_old(n.for_build("macos").unwrap(), "macos", "macos", Some("13.6"), None);
        assert_eq!(mac, vec![TooOld { what: "macos", want: "14".into(), have: "13.6".into() }]);
    }

    #[test]
    fn a_windows_build_through_proton_checks_nothing() {
        let n = needs(r#"{"windows":{"version":"11"}}"#);
        assert!(too_old(n.for_build("windows").unwrap(), "windows", "linux", None, Some("2.17")).is_empty());
    }

    #[test]
    fn what_the_pc_cant_tell_is_never_counted_against_it() {
        let n = needs(r#"{"linux":{"glibc":"2.35"},"windows":{"version":"11"}}"#);
        assert!(too_old(n.for_build("linux").unwrap(), "linux", "linux", None, None).is_empty());
        assert!(too_old(n.for_build("windows").unwrap(), "windows", "windows", None, None).is_empty());
    }

    #[test]
    fn a_part_left_out_is_no_need() {
        let n = needs(r#"{"linux":{"glibc":"2.35"}}"#);
        assert!(n.for_build("windows").is_none());
        assert!(n.for_build("macos").is_none());
    }

    #[test]
    fn this_pcs_glibc_reads_as_a_version() {
        #[cfg(all(target_os = "linux", target_env = "gnu"))]
        assert!(glibc_version().is_some_and(|v| at_least(&v, "2.17")));
        #[cfg(not(all(target_os = "linux", target_env = "gnu")))]
        assert!(glibc_version().is_none());
    }

    #[test]
    fn values_that_arent_versions_or_apis_are_named() {
        let n = needs(r#"{"linux":{"glibc":"new","version":"22.04","graphics":{"vulkan":"1.3","dx12":"12"}},"windows":{"version":"11","graphics":{"d3d12":"12_0"}}}"#);
        let bad = bad_values(&n);
        assert!(bad.iter().any(|b| b.contains("glibc \"new\"")), "{bad:?}");
        assert!(bad.iter().any(|b| b.contains("system.linux.version")), "{bad:?}");
        assert!(bad.iter().any(|b| b.contains("graphics.dx12")), "{bad:?}");
        assert!(!bad.iter().any(|b| b.contains("d3d12") || b.contains("vulkan")), "{bad:?}");
    }

    fn lines(l: &[Line]) -> Vec<(&str, &str)> {
        l.iter().map(|x| (x.key.as_str(), x.text.as_str())).collect()
    }

    #[test]
    fn nothing_declared_means_no_list() {
        assert!(requirements(&needs("{}"), "windows").is_none());
        // Only a version or graphics for another system: nothing for this build.
        assert!(requirements(&needs(r#"{"macos":{"version":"13","graphics":{"metal":"3"}}}"#), "windows").is_none());
        // Empty levels and empty values give nothing to show either.
        assert!(requirements(&needs(r#"{"minimum":{},"recommended":{"ram":""},"notes":""}"#), "windows").is_none());
    }

    #[test]
    fn shared_levels_with_no_system_parts_are_one_list() {
        let r = requirements(&needs(r#"{"minimum":{"ram":"8 GB"},"recommended":{"ram":"16 GB"}}"#), "linux").unwrap();
        assert_eq!(r.systems.len(), 1);
        assert_eq!(r.systems[0].os, "");
        assert_eq!(lines(&r.systems[0].minimum), [("ram", "8 GB")]);
        assert_eq!(lines(&r.systems[0].recommended), [("ram", "16 GB")]);
    }

    #[test]
    fn a_systems_own_keys_take_the_place_of_the_shared_ones() {
        let n = needs(r#"{"windows":{"version":"10"},"macos":{"minimum":{"cpu":"Apple M1 or newer"}},"minimum":{"cpu":"Intel 4th gen","ram":"8 GB"}}"#);
        let r = requirements(&n, "windows").unwrap();
        let mac = r.systems.iter().find(|s| s.os == "macos").unwrap();
        let shared = r.systems.iter().find(|s| s.os.is_empty()).unwrap();
        assert_eq!(lines(&mac.minimum), [("cpu", "Apple M1 or newer"), ("ram", "8 GB")]);
        assert_eq!(lines(&shared.minimum), [("cpu", "Intel 4th gen"), ("ram", "8 GB")]);
    }

    #[test]
    fn a_player_sees_their_own_systems_lines() {
        let n = needs(r#"{"linux":{"minimum":{"os":"SteamOS 3.6"}},"minimum":{"ram":"8 GB"}}"#);
        assert_eq!(requirements(&n, "linux").unwrap().yours, "linux");
    }

    #[test]
    fn a_windows_player_sees_the_shared_lines_and_never_the_macs() {
        let n = needs(r#"{"macos":{"minimum":{"cpu":"Apple M1"}},"minimum":{"ram":"8 GB"}}"#);
        let r = requirements(&n, "windows").unwrap();
        assert_eq!(r.yours, "");
        // The Mac's lines are still there for whatever shows every system.
        assert!(r.systems.iter().any(|s| s.os == "macos"));
    }

    #[test]
    fn the_windows_build_through_proton_gets_the_windows_lines() {
        // On Linux with only a Windows build, the core asks for "windows" (os_for).
        let n = needs(r#"{"windows":{"minimum":{"os":"Windows 10"}},"linux":{"minimum":{"os":"SteamOS"}}}"#);
        let r = requirements(&n, "windows").unwrap();
        let yours = r.systems.iter().find(|s| s.os == r.yours).unwrap();
        assert_eq!(lines(&yours.minimum), [("os", "Windows 10")]);
    }

    #[test]
    fn a_system_with_nothing_of_its_own_has_nothing_to_show_for_it() {
        // Only the Mac has lines and there are no shared ones: a Windows player sees no list.
        let n = needs(r#"{"macos":{"minimum":{"cpu":"Apple M1"}}}"#);
        let r = requirements(&n, "windows").unwrap();
        assert!(!r.systems.iter().any(|s| s.os == r.yours));
    }

    #[test]
    fn a_system_that_blanks_the_shared_lines_shows_none_of_them() {
        let n = needs(r#"{"minimum":{"cpu":"Intel"},"macos":{"minimum":{"cpu":""}}}"#);
        let r = requirements(&n, "macos").unwrap();
        let yours = r.systems.iter().find(|s| s.os == r.yours).unwrap();
        assert!(yours.minimum.is_empty());
    }

    #[test]
    fn the_same_lines_on_every_system_are_one_list() {
        let n = needs(r#"{"windows":{"version":"10","minimum":{"ram":"8 GB"}},"linux":{"glibc":"2.35"},"minimum":{"ram":"8 GB"}}"#);
        let r = requirements(&n, "windows").unwrap();
        assert_eq!(r.systems.len(), 1);
        assert_eq!(r.systems[0].os, "");
        assert_eq!(r.yours, "");
    }

    #[test]
    fn known_keys_come_in_the_pages_order_and_others_after_under_their_own_name() {
        // cores and vram are no fields of ours: shown as written, under their own names.
        let n = needs(r#"{"minimum":{"vram":"2 GB","ram":"8 GB","cores":"4","os":"Windows 10","storage":"12 GB","gpu":"GTX 960","cpu":"Haswell"}}"#);
        let r = requirements(&n, "windows").unwrap();
        let keys: Vec<&str> = r.systems[0].minimum.iter().map(|l| l.key.as_str()).collect();
        assert_eq!(keys, ["os", "cpu", "gpu", "ram", "storage", "cores", "vram"]);
    }

    #[test]
    fn values_that_arent_text_are_shown_as_written() {
        let r = requirements(&needs(r#"{"minimum":{"ram":8,"threads":[4]}}"#), "windows").unwrap();
        assert_eq!(lines(&r.systems[0].minimum), [("ram", "8"), ("threads", "[4]")]);
    }

    #[test]
    fn a_level_written_as_plain_text_is_one_line_without_a_label() {
        let r = requirements(&needs(r#"{"minimum":"Any PC from the last ten years"}"#), "windows").unwrap();
        assert_eq!(lines(&r.systems[0].minimum), [("", "Any PC from the last ten years")]);
    }

    #[test]
    fn notes_are_for_every_system_and_alone_are_enough_for_a_list() {
        let r = requirements(&needs(r#"{"notes":"Keep Intel graphics drivers\r\nup to date."}"#), "windows").unwrap();
        assert!(r.systems.is_empty());
        assert_eq!(r.notes, "Keep Intel graphics drivers\nup to date.");
    }

    #[test]
    fn long_text_is_cut_with_an_ellipsis() {
        let long = "é".repeat(LINE_MAX + 50);
        let r = requirements(&needs(&format!(r#"{{"minimum":{{"gpu":"{long}"}},"notes":"{}"}}"#, "n".repeat(NOTES_MAX + 1))), "windows").unwrap();
        let gpu = &r.systems[0].minimum[0].text;
        assert_eq!(gpu.chars().count(), LINE_MAX + 1);
        assert!(gpu.ends_with('…'));
        assert_eq!(r.notes.chars().count(), NOTES_MAX + 1);
        // At the limit, nothing is cut.
        let exact = requirements(&needs(&format!(r#"{{"minimum":{{"cpu":"{}"}}}}"#, "c".repeat(LINE_MAX))), "windows").unwrap();
        assert!(!exact.systems[0].minimum[0].text.ends_with('…'));
    }

    #[test]
    fn a_file_with_odd_levels_still_loads() {
        // A newer project or a mistake in these never costs the game its setup.
        let p: crate::profile::Profile = serde_json::from_str(r#"{"format":1,"system":{"minimum":["x"],"notes":3,"windows":{"recommended":7}}}"#).unwrap();
        assert!(p.system.is_some());
    }

    #[test]
    fn the_developer_tools_name_values_that_arent_text_and_never_a_key_of_the_projects_own() {
        let n = needs(r#"{"minimum":{"ram":"8 GB","vram":2},"linux":{"recommended":"fast"},"notes":["a"]}"#);
        let notes = level_notes(&n);
        assert!(notes.iter().any(|x| x == "system.minimum.vram isn't text"), "{notes:?}");
        assert!(notes.iter().any(|x| x == "system.linux.recommended isn't an object"), "{notes:?}");
        assert!(notes.iter().any(|x| x == "system.notes isn't text"), "{notes:?}");
        assert!(!notes.iter().any(|x| x.contains(".ram")), "{notes:?}");
    }

    #[test]
    fn a_key_of_the_projects_own_written_as_text_gets_no_note() {
        assert!(level_notes(&needs(r#"{"minimum":{"vram":"2 GB"},"windows":{"recommended":{"Visual C++":"2022"}}}"#)).is_empty());
    }

    fn checks(json: &str, os: &str) -> Vec<(&'static str, &'static str, String, String)> {
        let r = requirements(&needs(json), os).unwrap();
        r.checks.into_iter().map(|p| (p.row, p.level, p.what, p.version)).collect()
    }
    fn p(row: &'static str, level: &'static str, what: &str, version: &str) -> (&'static str, &'static str, String, String) {
        (row, level, what.to_string(), version.to_string())
    }

    #[test]
    fn cpu_features_are_checks_not_lines() {
        let r = requirements(&needs(r#"{"minimum":{"cpu":"Intel 4th gen","cpu_features":["avx2"]}}"#), "windows").unwrap();
        assert_eq!(lines(&r.systems[0].minimum), [("cpu", "Intel 4th gen")]);
        assert_eq!(checks(r#"{"minimum":{"cpu_features":["AVX2"]}}"#, "windows"), [p("cpu", "minimum", "avx2", "")]);
    }

    #[test]
    fn a_cpu_feature_the_launcher_doesnt_check_is_left_out() {
        assert_eq!(checks(r#"{"minimum":{"cpu_features":["fma","avx2","avx2"]}}"#, "windows"), [p("cpu", "minimum", "avx2", "")]);
    }

    #[test]
    fn a_recommended_cpu_feature_is_a_recommended_check() {
        assert_eq!(checks(r#"{"recommended":{"cpu_features":["avx2"]}}"#, "windows"), [p("cpu", "recommended", "avx2", "")]);
    }

    #[test]
    fn a_systems_own_cpu_features_take_the_place_of_the_shared_ones() {
        let json = r#"{"macos":{"minimum":{"cpu_features":[]}},"minimum":{"cpu_features":["avx2"]}}"#;
        assert!(requirements(&needs(json), "macos").is_none());
        assert_eq!(checks(json, "windows"), [p("cpu", "minimum", "avx2", "")]);
    }

    #[test]
    fn the_builds_version_and_graphics_are_minimum_checks() {
        let json = r#"{"windows":{"version":"10.0.19041","graphics":{"vulkan":"1.3","d3d12":"12_0"}},"linux":{"glibc":"2.35"}}"#;
        assert_eq!(checks(json, "windows"), [p("os", "minimum", "windows", "10.0.19041"), p("gpu", "minimum", "d3d12", "12_0"), p("gpu", "minimum", "vulkan", "1.3")]);
        assert_eq!(checks(json, "linux"), [p("os", "minimum", "glibc", "2.35")]);
    }

    #[test]
    fn only_a_version_and_graphics_still_give_the_page_something() {
        let r = requirements(&needs(r#"{"windows":{"version":"10","graphics":{"d3d11":"11_0"}}}"#), "windows").unwrap();
        assert!(r.systems.is_empty());
        assert_eq!(r.checks.len(), 2);
    }

    fn marks(json: &str, build_os: &str, pc: &PcFacts) -> Vec<(String, Option<bool>)> {
        let mut r = requirements(&needs(json), build_os).unwrap();
        mark_checks(&mut r.checks, pc);
        r.checks.into_iter().map(|p| (p.what, p.have)).collect()
    }
    const LAS: &str = r#"{"windows":{"version":"10.0.19041","graphics":{"vulkan":"1.3","d3d12":"12_0"}},"minimum":{"cpu_features":["avx2"]}}"#;

    #[test]
    fn an_old_pc_without_avx2_is_marked_missing_and_its_vulkan_had() {
        let no_avx2 = |_: &str| Some(false);
        let pc = PcFacts { os: "windows", os_version: Some("10.0.17763"), glibc: None, vulkan: Some(true), vulkan_version: None, feature: &no_avx2, ram_gb: None };
        let want = [("windows", Some(false)), ("d3d12", None), ("vulkan", Some(true)), ("avx2", Some(false))];
        assert_eq!(marks(LAS, "windows", &pc), want.map(|(w, h)| (w.to_string(), h)));
    }

    #[test]
    fn a_new_pc_has_everything_it_can_tell() {
        let has_avx2 = |_: &str| Some(true);
        let pc = PcFacts { os: "windows", os_version: Some("10.0.26100"), glibc: None, vulkan: Some(true), vulkan_version: None, feature: &has_avx2, ram_gb: None };
        let want = [("windows", Some(true)), ("d3d12", None), ("vulkan", Some(true)), ("avx2", Some(true))];
        assert_eq!(marks(LAS, "windows", &pc), want.map(|(w, h)| (w.to_string(), h)));
    }

    #[test]
    fn an_older_vulkan_than_the_game_needs_is_marked_missing() {
        let f = |_: &str| None;
        let marked = |have| marks(r#"{"windows":{"graphics":{"vulkan":"1.3"}}}"#, "windows", &PcFacts { os: "windows", os_version: None, glibc: None, vulkan: Some(true), vulkan_version: Some(have), feature: &f, ram_gb: None });
        assert_eq!(marked("1.2.189"), [("vulkan".to_string(), Some(false))]);
        assert_eq!(marked("1.3.0"), [("vulkan".to_string(), Some(true))]);
    }

    #[test]
    fn what_the_launcher_cant_tell_has_no_mark() {
        let f = |_: &str| None;
        let pc = PcFacts { os: "windows", os_version: None, glibc: None, vulkan: None, vulkan_version: None, feature: &f, ram_gb: None };
        assert!(marks(LAS, "windows", &pc).iter().all(|(_, h)| h.is_none()));
    }

    #[test]
    fn a_windows_build_through_proton_gets_no_windows_mark() {
        let f = |_: &str| Some(true);
        let pc = PcFacts { os: "linux", os_version: None, glibc: Some("2.39"), vulkan: Some(true), vulkan_version: None, feature: &f, ram_gb: None };
        assert_eq!(marks(r#"{"windows":{"version":"10"}}"#, "windows", &pc), [("windows".to_string(), None)]);
    }

    #[test]
    fn an_old_glibc_is_marked_missing() {
        let f = |_: &str| None;
        let pc = PcFacts { os: "linux", os_version: None, glibc: Some("2.31"), vulkan: None, vulkan_version: None, feature: &f, ram_gb: None };
        assert_eq!(marks(r#"{"linux":{"glibc":"2.35"}}"#, "linux", &pc), [("glibc".to_string(), Some(false))]);
    }

    #[test]
    fn a_ram_that_is_one_plain_amount_is_checked() {
        for (text, gb) in [("8 GB", 8), ("16 GB RAM", 16), ("8 GB of memory", 8), (" 32gb ", 32), ("4 GB of RAM", 4)] {
            assert_eq!(plain_gb(text), Some(gb), "{text}");
        }
    }

    #[test]
    fn a_ram_that_says_more_than_an_amount_is_never_guessed_at() {
        for text in ["8 GB (16 GB with integrated graphics)", "Tested with 8 GB", "8 GB + 16 GB page file", "8 GB or more for the build", "8-16 GB", "1.5 GB", "512 MB", "8", "GB", "0 GB", ""] {
            assert_eq!(plain_gb(text), None, "{text}");
        }
        assert!(requirements(&needs(r#"{"minimum":{"ram":"Tested with 8 GB"}}"#), "windows").unwrap().checks.is_empty());
    }

    #[test]
    fn each_level_and_a_systems_own_ram_are_checked() {
        let json = r#"{"minimum":{"ram":"8 GB"},"recommended":{"ram":"16 GB"},"linux":{"minimum":{"ram":"4 GB"}}}"#;
        assert_eq!(checks(json, "windows"), [p("ram", "minimum", "ram", "8"), p("ram", "recommended", "ram", "16")]);
        assert_eq!(checks(json, "linux"), [p("ram", "minimum", "ram", "4"), p("ram", "recommended", "ram", "16")]);
    }

    /// The mark for a PC whose system reports `gb` of memory, rounded as usage::read_pc rounds it.
    fn ram_mark(gb: f64, need: &str) -> Option<bool> {
        let f = |_: &str| None;
        let pc = PcFacts { os: "windows", os_version: None, glibc: None, vulkan: None, vulkan_version: None, feature: &f, ram_gb: Some(gb.round() as u32) };
        marks(&format!(r#"{{"minimum":{{"ram":"{need}"}}}}"#), "windows", &pc)[0].1
    }

    #[test]
    fn a_pc_that_reports_a_bit_less_than_it_was_sold_with_has_enough() {
        for (gb, need) in [(3.4, "4 GB"), (7.4, "8 GB"), (7.8, "8 GB"), (8.0, "8 GB"), (14.6, "16 GB"), (15.3, "16 GB"), (15.9, "16 GB"), (31.2, "32 GB"), (62.7, "64 GB")] {
            assert_eq!(ram_mark(gb, need), Some(true), "{gb} for {need}");
        }
    }

    #[test]
    fn the_next_size_down_is_too_little() {
        for (gb, need) in [(1.9, "4 GB"), (3.9, "8 GB"), (6.0, "8 GB"), (7.8, "16 GB"), (12.0, "16 GB"), (24.0, "32 GB"), (48.0, "64 GB")] {
            assert_eq!(ram_mark(gb, need), Some(false), "{gb} for {need}");
        }
    }

    #[test]
    fn between_the_two_amounts_only_the_recommended_one_is_missing() {
        let f = |_: &str| None;
        let pc = PcFacts { os: "windows", os_version: None, glibc: None, vulkan: None, vulkan_version: None, feature: &f, ram_gb: Some(8) };
        let marked = marks(r#"{"minimum":{"ram":"8 GB"},"recommended":{"ram":"16 GB"}}"#, "windows", &pc);
        assert_eq!(marked, [("ram".to_string(), Some(true)), ("ram".to_string(), Some(false))]);
    }

    #[test]
    fn memory_that_isnt_known_has_no_answer() {
        let f = |_: &str| None;
        let pc = PcFacts { os: "windows", os_version: None, glibc: None, vulkan: None, vulkan_version: None, feature: &f, ram_gb: None };
        assert_eq!(marks(r#"{"minimum":{"ram":"8 GB"}}"#, "windows", &pc), [("ram".to_string(), None)]);
    }

    #[test]
    fn the_developer_tools_name_cpu_features_the_launcher_doesnt_check() {
        let notes = level_notes(&needs(r#"{"minimum":{"cpu_features":["avx2","fma"]},"windows":{"recommended":{"cpu_features":"avx2"}}}"#));
        assert_eq!(notes, ["system.minimum.cpu_features: \"fma\" isn't checked (only avx2)", "system.windows.recommended.cpu_features isn't a list"]);
    }
}
