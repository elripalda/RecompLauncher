//! The program a plugin brings, an emulator for example: its plugin.json names one download for each
//! system, with its SHA-256 and size. The launcher itself downloads it and puts it in the Library,
//! and only after a press by the player.

use crate::plugins::{good_platform, good_rel, runs_here, site_matches, UNKNOWN_SYSTEM};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// The kinds of program the Library has a tab for. Another kind is for a newer launcher and is left
/// out, so the plugin still installs here.
const KINDS: &[&str] = &["emulator"];

/// The program as this system gets it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Program {
    pub kind: String,
    pub name: String,
    pub version: String,
    /// The recomplauncher.json in the plugin's folder that says how the program is set up.
    pub manifest: Option<String>,
    /// What its page in the Library says about it.
    pub about: Vec<About>,
    pub url: String,
    /// The host in `url`: where the player is told it comes from.
    pub site: String,
    pub sha256: String,
    pub size: u64,
    /// The plugin's own page downloads other things too (rl.install.zip). Without it the player isn't
    /// told that the plugin downloads add-ons, and it can't.
    pub own_downloads: bool,
    /// The launcher offers no way to report a problem with it, or with a game played with it.
    pub no_reports: bool,
    /// The consoles it plays, by their ids (consoles.rs). Empty: it doesn't say.
    pub consoles: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct About {
    #[serde(default)]
    pub title: String,
    pub text: Vec<String>,
}

/// `program` as plugin.json writes it.
#[derive(Deserialize)]
struct Written {
    name: String,
    version: String,
    #[serde(default)]
    manifest: Option<String>,
    #[serde(default)]
    about: Vec<About>,
    #[serde(default)]
    own_downloads: bool,
    #[serde(default)]
    no_reports: bool,
    #[serde(default)]
    consoles: Vec<String>,
    downloads: BTreeMap<String, Download>,
}

#[derive(Clone, Deserialize)]
struct Download {
    url: String,
    sha256: String,
    size: u64,
    /// Its own setup file instead of the program's, for a system where the program keeps its files
    /// somewhere else.
    #[serde(default)]
    manifest: Option<String>,
}

const UNREADABLE: &str = "The program it brings needs a name, a version and a download with its url, sha256 and size.";
const NO_PERMISSION: &str = "To bring a program it needs the install permission.";
const SITE: &str = "The program it brings has to come over https from one of the sites it lists.";
const SETUP: &str = "The program's recomplauncher.json has to be a file inside the plugin.";

/// The program in a plugin's `provides`. None when it brings none, or none for this system.
pub(crate) fn program_in(provides: &[Value], permissions: &[String], sites: &[String]) -> Result<Option<Program>, String> {
    let known = |p: &&Value| p["kind"].as_str().is_some_and(|k| KINDS.contains(&k)) && !p["program"].is_null();
    let Some(entry) = provides.iter().find(known) else { return Ok(None) };
    let written = Written::deserialize(&entry["program"]).map_err(|_| UNREADABLE)?;
    let name = short(&written.name, 80);
    let version = short(&written.version, 24);
    if name.is_empty() || version.is_empty() || written.downloads.is_empty() {
        return Err(UNREADABLE.into());
    }
    if !permissions.iter().any(|p| p == "install") {
        return Err(NO_PERMISSION.into());
    }
    check_setup(written.manifest.as_deref())?;
    // Every system's, so a mistake in one shows wherever the plugin is tried.
    for (system, download) in &written.downloads {
        if !good_platform(system) {
            return Err(UNKNOWN_SYSTEM.into());
        }
        check_setup(download.manifest.as_deref())?;
        check_download(download, sites)?;
    }
    let here = written.downloads.into_iter().find(|(system, _)| runs_here(std::slice::from_ref(system)));
    let Some((_, download)) = here else { return Ok(None) };
    Ok(Some(Program {
        kind: entry["kind"].as_str().unwrap_or_default().into(),
        name,
        version,
        manifest: download.manifest.or(written.manifest),
        about: about(written.about),
        site: host_of(&download.url).unwrap_or_default(),
        url: download.url,
        sha256: download.sha256.trim().to_lowercase(),
        size: download.size,
        own_downloads: written.own_downloads,
        no_reports: written.no_reports,
        // One this launcher doesn't know can be for a newer one.
        consoles: written.consoles.into_iter().filter(|id| crate::consoles::console(id).is_some()).collect(),
    }))
}

fn short(text: &str, most: usize) -> String {
    text.trim().chars().take(most).collect()
}

fn host_of(url: &str) -> Option<String> {
    let url = reqwest::Url::parse(url).ok().filter(|u| u.scheme() == "https")?;
    Some(url.host_str()?.to_lowercase())
}

fn check_setup(file: Option<&str>) -> Result<(), String> {
    if file.is_some_and(|file| !good_rel(file)) {
        return Err(SETUP.into());
    }
    Ok(())
}

fn check_download(d: &Download, sites: &[String]) -> Result<(), String> {
    let host = host_of(&d.url).ok_or(SITE)?;
    if !sites.iter().any(|s| site_matches(s, &host)) {
        return Err(SITE.into());
    }
    if d.size == 0 || crate::plugins::checksum(&d.sha256).is_err() {
        return Err(UNREADABLE.into());
    }
    Ok(())
}

/// At most what fits a page: a few short parts, each with a few paragraphs.
fn about(parts: Vec<About>) -> Vec<About> {
    let texts = |part: &About| part.text.iter().map(|t| short(t, 600)).filter(|t| !t.is_empty()).take(6).collect::<Vec<_>>();
    let kept = parts.iter().map(|part| About { title: short(&part.title, 60), text: texts(part) });
    kept.filter(|part| !part.text.is_empty()).take(6).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn download(url: &str) -> Value {
        json!({"url": url, "sha256": "A".repeat(64), "size": 20})
    }

    /// Every system the tests run on gets the same download.
    fn provides(change: impl FnOnce(&mut Value)) -> Vec<Value> {
        let d = download("https://dl.example.org/emu.7z");
        let mut program = json!({"name": "Emu", "version": "2", "manifest": "setup.json", "downloads": {"windows": d, "linux": d, "macos": d}});
        change(&mut program);
        vec![json!({"kind": "emulator", "program": program})]
    }

    fn read(provides: &[Value]) -> Result<Option<Program>, String> {
        program_in(provides, &["install".into()], &["*.example.org".into()])
    }

    #[test]
    fn the_program_says_what_downloads_and_from_where() {
        let p = read(&provides(|_| {})).unwrap().unwrap();
        assert_eq!((p.kind.as_str(), p.name.as_str(), p.version.as_str(), p.size), ("emulator", "Emu", "2", 20));
        assert_eq!((p.site.as_str(), p.sha256), ("dl.example.org", "a".repeat(64)));
    }

    #[test]
    fn the_program_can_be_reported_unless_the_plugin_says_no() {
        let says = |change: fn(&mut Value)| read(&provides(change)).unwrap().unwrap().no_reports;
        assert!(says(|p| p["no_reports"] = json!(true)));
        assert!(!says(|p| p["no_reports"] = json!(false)));
        assert!(!says(|_| {}));
    }

    #[test]
    fn a_console_the_launcher_doesnt_know_is_left_out() {
        let consoles = |change: fn(&mut Value)| read(&provides(change)).unwrap().unwrap().consoles;
        assert_eq!(consoles(|p| p["consoles"] = json!(["gc", "hopstation", "wii"])), ["gc", "wii"]);
        assert!(consoles(|_| {}).is_empty());
    }

    #[test]
    fn a_plugin_without_a_program_brings_none() {
        assert_eq!(read(&[json!({"kind": "emulator"})]), Ok(None));
    }

    #[test]
    fn a_kind_for_a_newer_launcher_is_left_out() {
        assert_eq!(read(&[json!({"kind": "later", "program": {}})]), Ok(None));
    }

    #[test]
    fn a_download_for_another_system_only_is_none_here() {
        let other = if cfg!(windows) { "linux" } else { "windows" };
        let only = provides(|p| p["downloads"] = json!({other: download("https://dl.example.org/emu.7z")}));
        assert_eq!(read(&only), Ok(None));
    }

    #[test]
    fn a_download_needs_its_checksum() {
        assert_eq!(read(&provides(|p| p["downloads"]["linux"]["sha256"] = json!("abc"))), Err(UNREADABLE.into()));
    }

    #[test]
    fn a_download_needs_its_size() {
        assert_eq!(read(&provides(|p| p["downloads"]["linux"]["size"] = json!(0))), Err(UNREADABLE.into()));
    }

    #[test]
    fn a_download_comes_from_a_listed_site() {
        assert_eq!(read(&provides(|p| p["downloads"]["linux"]["url"] = json!("https://example.com/emu.7z"))), Err(SITE.into()));
    }

    #[test]
    fn a_download_comes_over_https() {
        assert_eq!(read(&provides(|p| p["downloads"]["linux"]["url"] = json!("http://dl.example.org/emu.7z"))), Err(SITE.into()));
    }

    #[test]
    fn its_setup_file_stays_inside_the_plugin() {
        assert_eq!(read(&provides(|p| p["manifest"] = json!("../setup.json"))), Err(SETUP.into()));
    }

    #[test]
    fn a_download_can_have_a_setup_file_of_its_own() {
        let own = |p: &mut Value| ["windows", "linux", "macos"].iter().for_each(|system| p["downloads"][system]["manifest"] = json!("here.json"));
        assert_eq!(read(&provides(own)).unwrap().unwrap().manifest.as_deref(), Some("here.json"));
    }

    #[test]
    fn a_download_without_one_takes_the_programs() {
        assert_eq!(read(&provides(|_| {})).unwrap().unwrap().manifest.as_deref(), Some("setup.json"));
    }

    #[test]
    fn a_downloads_setup_file_stays_inside_the_plugin() {
        assert_eq!(read(&provides(|p| p["downloads"]["linux"]["manifest"] = json!("../setup.json"))), Err(SETUP.into()));
    }

    #[test]
    fn it_needs_the_install_permission() {
        assert_eq!(program_in(&provides(|_| {}), &[], &["*.example.org".into()]), Err(NO_PERMISSION.into()));
    }

    #[test]
    fn parts_of_its_text_with_nothing_in_them_are_left_out() {
        let with = provides(|p| p["about"] = json!([{"title": "Controllers", "text": [" Plug one in. ", ""]}, {"title": "Empty", "text": []}]));
        let about = read(&with).unwrap().unwrap().about;
        assert_eq!(about, vec![About { title: "Controllers".into(), text: vec!["Plug one in.".into()] }]);
    }
}
