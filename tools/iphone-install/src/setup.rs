//! The install from start to end: signing in, signing the app for this iPhone, putting it there.

use crate::{apple, ask, phone, say, Answers};
use isideload::dev::certificates::DevelopmentCertificate;
use isideload::dev::developer_session::DevicesApi;
use isideload::sideload::builder::{ExtensionsBehavior, ExtensionsBehaviorSelection, MaxCertsBehavior, SideloaderBuilder, TeamSelection};
use isideload::sideload::cert_identity::CertificateIdentity;
use isideload::util::device::IdeviceInfo;
use rootcause::prelude::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const COMPUTER: &str = "RecompLauncher";

/// Why it stopped: a word the launcher has a sentence for, and what was really said, for its log.
#[derive(Debug)]
pub struct Stopped {
    pub word: &'static str,
    pub detail: String,
}

fn stopped(word: &'static str) -> impl Fn(Report) -> Stopped {
    move |why| {
        let detail = plainly(&why);
        Stopped { word: word_for(&detail).unwrap_or(word), detail }
    }
}

/// What was really said, from the outside in, without the places in the code: the log keeps only the
/// first few hundred letters of a line, and those filled it.
pub fn plainly(why: &Report) -> String {
    let parts: Vec<String> = why.iter_reports().map(|r| r.format_current_context().to_string()).collect();
    parts.join(": ")
}

/// Apple's answers that mean something the player can act on, whichever step they came at.
pub fn word_for(said: &str) -> Option<&'static str> {
    let has = |parts: &[&str]| parts.iter().any(|p| said.contains(p));
    if has(&["-20101", "-20970", "-22406"]) {
        return Some("password");
    }
    if has(&["-20209", "-20283"]) {
        return Some("account-locked");
    }
    if has(&["No 2FA code", "No 2FA method"]) {
        return Some("stopped");
    }
    // Ten new app ids a week, on a free Apple ID.
    if has(&["9120", "maximum App ID limit"]) {
        return Some("too-many-ids");
    }
    // Three apps at a time, on a free Apple ID.
    if has(&["maximum number of installed apps", "0xe8008021"]) {
        return Some("too-many-apps");
    }
    if has(&["7460"]) {
        return Some("certificates");
    }
    if has(&["No helper answers"]) {
        return Some("helper");
    }
    if has(&["429 Too Many", "503 Service"]) {
        return Some("busy");
    }
    if has(&["No space left"]) {
        return Some("space");
    }
    None
}

fn step(name: &str, pct: u64) {
    say(json!({ "step": name, "pct": pct }));
}

pub async fn install(order: &Value, answers: Answers) -> Result<Value, Stopped> {
    let text = |k: &str| order[k].as_str().unwrap_or("");
    let renew = order["do"] == "renew";
    let provider = phone::provider(text("phone")).await.ok_or_else(|| Stopped { word: "no-phone", detail: String::new() })?;
    let device = IdeviceInfo::from_device(&provider).await.map_err(stopped("no-phone"))?;

    step("sign-in", 0);
    let (email, session) = if renew {
        apple::stayed().await.ok_or_else(|| Stopped { word: "sign-in-again", detail: String::new() })?
    } else {
        let email = text("email").trim();
        // The password as typed: it can begin or end with a space.
        let session = apple::sign_in(email, text("password"), order["keep"] == true, answers.clone()).await.map_err(stopped("sign-in"))?;
        (email.to_string(), session)
    };

    step("sign", 0);
    let mut signer = SideloaderBuilder::new(session, email.clone())
        .team_selection(TeamSelection::First)
        .machine_name(COMPUTER.into())
        .storage(apple::storage())
        .max_certs_behavior(MaxCertsBehavior::Prompt(move |have: Vec<DevelopmentCertificate>| which_to_replace(answers.clone(), have)))
        .extensions_behavior(one_app_id())
        .build();
    let team = signer.get_team().await.map_err(stopped("sign"))?;
    signer.get_dev_session().ensure_device_registered(&team, &device.name, &device.udid, None).await.map_err(stopped("sign"))?;
    let told = |done: f32| async move { step("sign", (done * 100.0) as u64) };
    let (app, _) = signer.sign_app(PathBuf::from(text("ipa")), Some(team.clone()), true, Some(told), None, None).await.map_err(stopped("sign"))?;
    let signed = Signed::read(&app)?;

    step("install", 0);
    isideload::sideload::install::install_app(&provider, &app, |pct| step("install", pct)).await.map_err(stopped("install"))?;
    let _ = std::fs::remove_dir_all(&app);

    step("finish", 0);
    // The same certificate the app was just signed with: games on the iPhone are signed with it too.
    let never: MaxCertsBehavior<NoneReplaced> = MaxCertsBehavior::Error;
    let identity = CertificateIdentity::retrieve(COMPUTER, &email, signer.get_dev_session(), &team, apple::storage().as_ref(), &never).await.map_err(stopped("certificate"))?;
    let secret = one_time_password();
    let p12 = identity.as_p12(&secret).await.map_err(stopped("certificate"))?;
    phone::leave_in_documents(&provider, &signed.id, "certificate.link", certificate_link(&p12, &secret).as_bytes())
        .await
        .map_err(|e| Stopped { word: "certificate", detail: e.to_string() })?;
    let developer_mode = phone::developer_mode(&provider).await;
    let trusted = phone::trust(&provider, &signed.profile).await;
    // Renewing by itself is for when the player isn't thinking of a cable.
    let wifi = (renew || order["keep"] == true) && phone::over_wifi(&provider).await.is_ok();
    let free = !matches!(team.r#type.as_deref(), Some("Individual" | "Company/Organization" | "In-House")) || signed.days < 30;
    Ok(json!({ "free": free, "until": signed.until, "trusted": trusted, "developer_mode": developer_mode, "phone": device.udid, "wifi": wifi }))
}

type NoneReplaced = fn(Vec<DevelopmentCertificate>) -> std::future::Ready<Result<Option<Vec<String>>, Report>>;
type NeverAsked = fn(&[isideload::sideload::bundle::Bundle]) -> std::future::Ready<Result<ExtensionsBehavior, Report>>;

/// One app id for everything in the app: a free Apple ID gets ten a week.
fn one_app_id() -> ExtensionsBehaviorSelection<NeverAsked> {
    ExtensionsBehaviorSelection::Fixed(ExtensionsBehavior::ReuseMain)
}

/// What the signed app says about itself.
struct Signed {
    id: String,
    profile: String,
    until: u64,
    days: u64,
}

impl Signed {
    fn read(app: &Path) -> Result<Self, Stopped> {
        let bad = |what: &str| Stopped { word: "sign", detail: format!("the signed app has no {what}") };
        let info = plist::Value::from_file(app.join("Info.plist")).ok();
        let id = info.as_ref().and_then(|i| i.as_dictionary()?.get("CFBundleIdentifier")?.as_string()).ok_or_else(|| bad("id"))?.to_string();
        let bytes = std::fs::read(app.join("embedded.mobileprovision")).map_err(|_| bad("profile"))?;
        let profile = inner_plist(&bytes).ok_or_else(|| bad("profile"))?;
        let p = profile.as_dictionary().ok_or_else(|| bad("profile"))?;
        let ends = p.get("ExpirationDate").and_then(|d| d.as_date()).map(std::time::SystemTime::from).ok_or_else(|| bad("last day"))?;
        let until = ends.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let days = ends.duration_since(std::time::SystemTime::now()).map(|d| d.as_secs() / 86400).unwrap_or(0);
        let uuid = p.get("UUID").and_then(|u| u.as_string()).unwrap_or("").to_string();
        Ok(Signed { id, profile: uuid, until, days })
    }
}

/// The settings inside a provisioning profile, which is a signed envelope around a plain plist.
fn inner_plist(bytes: &[u8]) -> Option<plist::Value> {
    let find = |what: &[u8]| bytes.windows(what.len()).position(|w| w == what);
    let (from, to) = (find(b"<?xml")?, find(b"</plist>")? + b"</plist>".len());
    plist::Value::from_reader_xml(bytes.get(from..to)?).ok()
}

/// The link AltStore and SideStore send a certificate with (the launcher's ios_games.rs reads it).
fn certificate_link(p12: &[u8], password: &str) -> String {
    use std::fmt::Write;
    let mut cert = String::with_capacity(p12.len() * 4 / 3 + 4);
    const SET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for c in p12.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            match (i <= c.len()).then(|| SET[(n >> (18 - 6 * i) & 63) as usize]) {
                Some(b'+') => cert.push_str("%2B"),
                Some(b'/') => cert.push_str("%2F"),
                Some(b) => cert.push(b as char),
                None => cert.push_str("%3D"),
            }
        }
    }
    let mut link = String::new();
    let _ = write!(link, "recomplauncher://certificate?cert={cert}&password={password}");
    link
}

/// A password for the certificate's way from this computer to the iPhone, never shown or kept.
fn one_time_password() -> String {
    use std::hash::{BuildHasher, Hasher};
    // The system's own randomness, as the standard library seeds its maps with it.
    (0..4).map(|_| format!("{:016x}", std::collections::hash_map::RandomState::new().build_hasher().finish())).collect()
}

/// Apple lets an Apple ID have only so many signing certificates. With none left, one that's there has
/// to go, and what it signed (AltStore's apps, say) stops opening until that's signed again: the
/// player picks which, or keeps them all and this stops.
async fn which_to_replace(answers: Answers, have: Vec<DevelopmentCertificate>) -> Result<Option<Vec<String>>, Report> {
    let certificates: Vec<Value> = have
        .iter()
        .filter_map(|c| Some(json!({ "id": c.serial_number.as_ref()?, "name": c.machine_name.clone().or(c.name.clone()).unwrap_or_default() })))
        .collect();
    say(json!({ "ask": "replace", "certificates": certificates }));
    let answer = ask(&answers, &["replace", "keep"]).await;
    let picked = answer["id"].as_str().filter(|id| have.iter().any(|c| c.serial_number.as_deref() == Some(id)));
    Ok(picked.filter(|_| answer["do"] == "replace").map(|id| vec![id.to_string()]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_certificate_link_is_one_the_iphone_app_reads() {
        // 0xfb 0xff 0xfe is "+//+" in base64: both signs, coded.
        assert_eq!(certificate_link(&[0xfb, 0xff, 0xfe], "p"), "recomplauncher://certificate?cert=%2B%2F%2F%2B&password=p");
        assert_eq!(certificate_link(b"a", "p"), "recomplauncher://certificate?cert=YQ%3D%3D&password=p");
        assert_eq!(certificate_link(b"ab", "p"), "recomplauncher://certificate?cert=YWI%3D&password=p");
        assert_eq!(certificate_link(b"abc", "p"), "recomplauncher://certificate?cert=YWJj&password=p");
    }

    #[test]
    fn the_password_for_the_way_is_new_each_time_and_fits_a_link() {
        let (a, b) = (one_time_password(), one_time_password());
        assert_ne!(a, b);
        assert!(a.len() == 64 && a.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn what_apple_says_becomes_a_word_the_player_gets_a_sentence_for() {
        assert_eq!(word_for("Auth error -20101: Your Apple ID or password is incorrect."), Some("password"));
        assert_eq!(word_for("Auth error -20970: Your account information was entered incorrectly."), Some("password"));
        assert_eq!(word_for("Developer error 7460: You already have a current Development certificate"), Some("certificates"));
        assert_eq!(word_for("Developer error 9120: Your maximum App ID limit has been reached."), Some("too-many-ids"));
        assert_eq!(word_for("something else"), None);
    }

    #[test]
    fn a_profile_is_read_out_of_its_envelope() {
        let xml = b"\x30\x82junk<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>UUID</key><string>u-1</string></dict></plist>\x00more";
        let v = inner_plist(xml).unwrap();
        assert_eq!(v.as_dictionary().unwrap().get("UUID").unwrap().as_string(), Some("u-1"));
        assert!(inner_plist(b"none").is_none());
    }
}
