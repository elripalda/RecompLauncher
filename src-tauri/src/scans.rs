//! What the store's check says about one exact file. The store scans one file per system of a
//! release, and the player can have (or be about to get) another one of it: the label is that
//! file's own, never the release's.

use serde_json::Value;

/// How the store checked a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// Scanned, and nothing found (or what was found is okayed by the team).
    Ok,
    /// Scanned or being scanned, with no final answer yet.
    Wait,
    /// The scan found something minor, often a false alarm, and the team hasn't okayed it.
    Minor,
    /// The scan found something. What counts as minor or as this is the store's to say.
    Bad,
    /// The store never checked this file.
    None,
}

impl Verdict {
    pub fn word(self) -> &'static str {
        match self {
            Verdict::Ok => "ok",
            Verdict::Wait => "wait",
            Verdict::Minor => "minor",
            Verdict::Bad => "bad",
            Verdict::None => "none",
        }
    }
}

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn is_sha(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// The SHA-256 of a scanned file. The scan's answer doesn't give it on its own, but a VirusTotal
/// report's address is the file's SHA-256. For a file with no report, the games list's `files`
/// (`listed`, given only when it's about this release).
fn scanned_sha<'a>(scanned: &'a Value, listed: Option<&'a Value>) -> &'a str {
    let from_report = text(scanned, "link").split_once("/gui/file/").map(|(_, rest)| rest.split('/').next().unwrap_or(""));
    if let Some(sha) = from_report.filter(|s| is_sha(s)) {
        return sha;
    }
    let mut files = listed.and_then(Value::as_object).into_iter().flat_map(|o| o.values());
    let same = files.find(|f| text(f, "name") == text(scanned, "name"));
    same.map(|f| text(f, "sha256")).filter(|s| is_sha(s)).unwrap_or("")
}

fn verdict_of(scanned: &Value) -> Verdict {
    let reviewed = scanned.get("reviewed").and_then(Value::as_bool).unwrap_or(false);
    match text(scanned, "verdict") {
        "red" => Verdict::Bad,
        "green" => Verdict::Ok,
        "yellow" if reviewed => Verdict::Ok,
        "yellow" => Verdict::Minor,
        _ => Verdict::Wait,
    }
}

/// How the store checked the file called `name` (its SHA-256 `sha256`, "" when it isn't known) of
/// the release `scan` is about, and its report's address. By SHA-256 when both files have one: a
/// file put up again under the same name isn't the one that was scanned, and the same file under
/// another name (the backup's) is. Otherwise by the exact name.
pub fn check(scan: &Value, listed: Option<&Value>, name: &str, sha256: &str) -> (Verdict, String) {
    let same = |f: &&Value| {
        let sha = scanned_sha(f, listed);
        if is_sha(sha) && is_sha(sha256) {
            return sha.eq_ignore_ascii_case(sha256);
        }
        !name.is_empty() && text(f, "name") == name
    };
    let files = scan.get("files").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let Some(file) = files.iter().find(same) else { return (Verdict::None, String::new()) };
    let link = Some(text(file, "link")).filter(|l| l.starts_with("https://")).unwrap_or("");
    (verdict_of(file), link.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const TOOLS: &str = "ba0b65475e846b02d5826070f749e4117e04488f73f578c671e644253399576a";
    const GAME: &str = "1111111111111111111111111111111111111111111111111111111111111111";

    /// Re[in]comp 1.7.0 as the site answers for it: on Windows the toolchain was scanned.
    fn scan(verdict: &str) -> Value {
        let link = format!("https://www.virustotal.com/gui/file/{TOOLS}");
        json!({ "files": [{ "name": "reincomp-toolchain-1.7.0-windows-x86_64.zip", "for": ["windows"], "verdict": verdict, "link": link }] })
    }

    #[test]
    fn the_scanned_file_is_safe_with_its_report() {
        let (v, link) = check(&scan("green"), None, "reincomp-toolchain-1.7.0-windows-x86_64.zip", TOOLS);
        assert_eq!(v, Verdict::Ok);
        assert!(link.ends_with(TOOLS));
    }

    #[test]
    fn another_file_of_the_same_release_is_not_checked_and_has_no_report() {
        let got = check(&scan("green"), None, "reincomp-1.7.0-windows-x86_64.zip", GAME);
        assert_eq!(got, (Verdict::None, String::new()));
    }

    #[test]
    fn a_file_with_no_known_sha_goes_by_its_exact_name() {
        assert_eq!(check(&scan("green"), None, "reincomp-toolchain-1.7.0-windows-x86_64.zip", "").0, Verdict::Ok);
        assert_eq!(check(&scan("green"), None, "reincomp-1.7.0-windows-x86_64.zip", "").0, Verdict::None);
    }

    #[test]
    fn a_file_replaced_under_the_same_name_is_not_checked() {
        assert_eq!(check(&scan("green"), None, "reincomp-toolchain-1.7.0-windows-x86_64.zip", GAME).0, Verdict::None);
    }

    #[test]
    fn the_same_file_under_another_name_is_safe() {
        assert_eq!(check(&scan("green"), None, "from-the-backup.zip", &TOOLS.to_uppercase()).0, Verdict::Ok);
    }

    /// Dusklight v2.0.3: the site scanned only the Windows zip. A Linux or Mac player gets another file.
    #[test]
    fn a_build_for_a_system_the_store_never_scanned_is_not_checked() {
        let link = format!("https://www.virustotal.com/gui/file/{TOOLS}");
        let scan = json!({ "files": [{ "name": "Dusklight-v2.0.3-win32-x86_64.zip", "for": ["windows"], "verdict": "green", "link": link }] });
        assert_eq!(check(&scan, None, "Dusklight-v2.0.3-linux-x86_64.AppImage", GAME), (Verdict::None, String::new()));
        assert_eq!(check(&scan, None, "Dusklight-v2.0.3-linux-x86_64.AppImage", "").0, Verdict::None);
    }

    #[test]
    fn a_file_scanned_without_a_report_takes_its_sha_from_the_games_list() {
        let scan = json!({ "files": [{ "name": "Big.zip", "verdict": "green", "scanner": "clamav" }] });
        let listed = json!({ "windows": { "name": "Big.zip", "sha256": TOOLS, "scan": "green" } });
        assert_eq!(check(&scan, Some(&listed), "Big.zip", GAME).0, Verdict::None);
        assert_eq!(check(&scan, Some(&listed), "Big.zip", TOOLS).0, Verdict::Ok);
    }

    #[test]
    fn a_bad_file_is_bad_and_only_that_file() {
        assert_eq!(check(&scan("red"), None, "reincomp-toolchain-1.7.0-windows-x86_64.zip", TOOLS).0, Verdict::Bad);
        assert_eq!(check(&scan("red"), None, "reincomp-1.7.0-windows-x86_64.zip", GAME).0, Verdict::None);
    }

    #[test]
    fn a_minor_flag_is_said_with_its_report() {
        let (v, link) = check(&scan("yellow"), None, "", TOOLS);
        assert_eq!(v, Verdict::Minor);
        assert!(link.ends_with(TOOLS));
    }

    #[test]
    fn a_minor_flag_the_team_okayed_is_safe() {
        let mut okayed = scan("yellow");
        okayed["files"][0]["reviewed"] = json!(true);
        assert_eq!(check(&okayed, None, "", TOOLS).0, Verdict::Ok);
    }

    #[test]
    fn a_check_that_is_not_finished_waits() {
        assert_eq!(check(&scan("grey"), None, "", TOOLS).0, Verdict::Wait);
    }

    #[test]
    fn each_answer_has_a_word_of_its_own() {
        let words = [Verdict::Ok, Verdict::Wait, Verdict::Minor, Verdict::Bad, Verdict::None].map(Verdict::word);
        assert_eq!(words, ["ok", "wait", "minor", "bad", "none"]);
    }

    #[test]
    fn a_download_with_no_record_is_not_checked() {
        assert_eq!(check(&scan("green"), None, "", "").0, Verdict::None);
    }

    #[test]
    fn a_release_the_store_never_scanned_is_not_checked() {
        assert_eq!(check(&json!({ "files": [] }), None, "Game.zip", GAME).0, Verdict::None);
    }
}
