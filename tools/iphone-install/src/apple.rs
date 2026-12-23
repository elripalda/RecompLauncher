//! The player's Apple ID: signing in with it, and staying signed in for the renewal a week later.

use crate::helpers::{apple_said, worth_another, Helpers, HEARD_BY_APPLE, HELPERS};
use crate::{ask, log, say, Answers};
use isideload::anisette::AnisetteDataGenerator;
use isideload::auth::apple_account::{AppToken, AppleAccount, TwoFactorCallbackParams, TwoFactorCallbackResponse};
use isideload::dev::developer_session::DeveloperSession;
use isideload::util::fs_storage::FsStorage;
use isideload::util::keyring_storage::KeyringStorage;
use isideload::util::storage::SideloadingStorage;
use rootcause::prelude::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::sync::RwLock;

const KEPT_AS: &str = "RecompLauncher iPhone";
const SESSION: &str = "session";
/// The helper server that worked last (helpers.rs).
const HELPER: &str = "helper";
/// What Apple calls the part of an account that signs apps. Nothing else in the account opens with it.
const SIGNS_APPS: &str = "xcode.auth";

/// Where the signing key, and this computer's place in the player's Apple ID, stay between two
/// installs: the system's own password store, or a file only the player can read where there's none
/// (a Linux without a keyring).
pub fn storage() -> Box<dyn SideloadingStorage> {
    let ring = KeyringStorage::new(KEPT_AS.into());
    if ring.store("here", "1").is_ok() && matches!(ring.retrieve("here"), Ok(Some(_))) {
        return Box::new(ring);
    }
    Box::new(FsStorage::new(private_folder()))
}

fn private_folder() -> PathBuf {
    let home = || std::env::var_os("HOME").map(|h| Path::new(&h).join(".local/share"));
    let base = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(home).unwrap_or_else(std::env::temp_dir);
    let dir = base.join("recomplauncher-iphone");
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    dir
}

/// Signs in, asking for the code Apple sends. `keep` stays signed in on this computer, with a key
/// from Apple that only signs apps: the password itself is never kept.
pub async fn sign_in(email: &str, password: &str, keep: bool, answers: Answers) -> Result<DeveloperSession, Report> {
    let at = Arc::new(AtomicUsize::new(helper_kept()));
    let asked = Arc::new(AtomicBool::new(false));
    let mut heard = 0;
    let mut account = loop {
        let (answers, was_asked) = (answers.clone(), asked.clone());
        let with_code = move |p: TwoFactorCallbackParams| {
            was_asked.store(true, Ordering::SeqCst);
            code(answers.clone(), p)
        };
        let signing_in = AppleAccount::builder(email).anisette_provider(Helpers::new(at.clone(), storage)?).login(password, with_code);
        let why = match signing_in.await {
            Ok(account) => break account,
            Err(why) => why,
        };
        let (said, now) = (crate::setup::plainly(&why), at.load(Ordering::SeqCst));
        heard += usize::from(apple_said(&said));
        if !worth_another(&said) || now + 1 >= HELPERS.len() {
            keep_helper(0);
            return Err(why);
        }
        log(format!("sign-in helper {}: {said}", now + 1));
        at.store(now + 1, Ordering::SeqCst);
        // Asked for a code already: a second one out of nowhere looks like something's wrong. The next
        // try starts with the next helper, and so does the one after Apple said no often enough.
        if asked.load(Ordering::SeqCst) || heard >= HEARD_BY_APPLE {
            keep_helper(now + 1);
            return Err(why);
        }
    };
    keep_helper(at.load(Ordering::SeqCst));
    let key = account.get_app_token(SIGNS_APPS).await?;
    let id = account.spd.as_ref().and_then(|s| s.get("adsid")?.as_string().map(str::to_string)).ok_or_else(|| report!("Apple sent no account id"))?;
    if keep {
        let session = json!({ "email": email, "id": id, "key": key.token, "duration": key.duration, "expiry": key.expiry });
        storage().store(SESSION, &session.to_string())?;
    } else {
        forget();
    }
    Ok(DeveloperSession::new(key, id, account.grandslam_client.clone(), account.anisette_generator.clone()))
}

/// Which helper worked last, by its place in the list.
fn helper_kept() -> usize {
    let kept = storage().retrieve(HELPER).ok().flatten();
    HELPERS.iter().position(|h| kept.as_deref() == Some(h)).unwrap_or(0)
}

fn keep_helper(at: usize) {
    let _ = storage().store(HELPER, HELPERS[at]);
}

/// The one kept from last time, with the email it belongs to. None: the player signs in again.
pub async fn stayed() -> Option<(String, DeveloperSession)> {
    let kept: Value = serde_json::from_str(&storage().retrieve(SESSION).ok()??).ok()?;
    let text = |k: &str| kept[k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
    let (email, id, token) = (text("email")?, text("id")?, text("key")?);
    let key = AppToken { token, duration: kept["duration"].as_u64()?, expiry: kept["expiry"].as_u64()? };
    let from = Helpers::new(Arc::new(AtomicUsize::new(helper_kept())), storage).ok()?;
    let account = AppleAccount::new(&email, AnisetteDataGenerator::new(Arc::new(RwLock::new(from))), false, None, None).await.ok()?;
    Some((email, DeveloperSession::new(key, id, account.grandslam_client.clone(), account.anisette_generator.clone())))
}

/// The email this computer is signed in with, to show.
pub fn who() -> Option<String> {
    let kept: Value = serde_json::from_str(&storage().retrieve(SESSION).ok()??).ok()?;
    kept["email"].as_str().map(str::to_string)
}

pub fn forget() {
    let _ = storage().delete(SESSION);
}

async fn code(answers: Answers, p: TwoFactorCallbackParams) -> Result<TwoFactorCallbackResponse, Report> {
    let numbers: Vec<Value> = p.numbers.iter().map(|n| json!({ "id": n.id, "last": n.last_two_digits })).collect();
    say(json!({ "ask": "code", "wrong": p.last_error.is_some(), "texted": p.sms, "pick": p.unknown, "numbers": numbers }));
    let answer = ask(&answers, &["code", "text-me", "send-again"]).await;
    Ok(match answer["do"].as_str() {
        Some("code") => TwoFactorCallbackResponse::SubmitCode(digits(answer["value"].as_str().unwrap_or(""))),
        Some("text-me") => TwoFactorCallbackResponse::SendSms(answer["id"].as_u64().unwrap_or(1) as u32),
        // Apple didn't say which way works: its devices are the first to try.
        Some("send-again") if p.unknown => TwoFactorCallbackResponse::SendToDevices,
        Some("send-again") => TwoFactorCallbackResponse::ResendCode,
        _ => TwoFactorCallbackResponse::Abort,
    })
}

/// A code as Apple wants it, typed or pasted with a space or a dash in the middle.
fn digits(typed: &str) -> String {
    typed.chars().filter(char::is_ascii_digit).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_code_is_taken_with_a_space_in_it() {
        assert_eq!(digits(" 123 456 "), "123456");
        assert_eq!(digits("123-456"), "123456");
    }
}
