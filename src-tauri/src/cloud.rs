//! The player's RecompStore account, and cloud saves.
//!
//! Signing in: the launcher asks recomplauncher.com for a short code, opens the browser on the
//! page that approves it (or shows the code and a QR code in Big Picture mode), and waits. Once the
//! player says yes on the website, the launcher gets a token for this PC. The website keeps a list
//! of PCs, so one can be signed out from there. No password ever passes through the launcher.
//!
//! Cloud saves: after each session a game's new save copy (saves.rs) goes up to the account, which
//! keeps the newest five per game, up to 300 MB in all. Before a game starts, a newer copy from
//! another PC is put in place first; if both changed, the player picks. docs/LAUNCHER-API.md has the
//! website's side.

use crate::library::Installed;
use crate::saves::{self, Spot};
use crate::{catalog, notice, App, Error};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

type Res<T> = Result<T, Error>;

fn api() -> String {
    format!("{}/api/launcher.php", catalog::base())
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct User {
    #[serde(default)]
    pub uid: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub avatar: String,
    /// The developer page this account runs, when the website says it's a verified developer:
    /// {slug, name, verified}. Settings > Developers only shows for them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dev: Option<serde_json::Value>,
    /// The account's Show sponsored content from the website: false when it's off for the account
    /// there, so it's off in the launcher too (app.js `sponsAccountOff`). Missing from older answers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sponsored: Option<bool>,
    /// The Patreon tier the account supports at now, from the website: {tier, name}. Missing when it
    /// supports at none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supporter: Option<serde_json::Value>,
    /// The account's Patreon, from the website: {linked, until, last}. `until` and `last` are for a
    /// membership that ended. Missing from older answers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub patreon: Option<serde_json::Value>,
}

/// account.json in the app's data folder. Windows keeps the token sealed (secret.rs); elsewhere
/// it stays in the owner-only file. Older Windows accounts migrate on their first read.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Account {
    #[serde(default)]
    token: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    sealed: String,
    user: User,
}

fn file(dir: &Path) -> PathBuf {
    dir.join("account.json")
}

// Account checks and background refreshes can run together. Keep a reader from seeing a
// truncated write, and keep simultaneous refreshes from overwriting parts of each other's JSON.
static ACCOUNT_FILE: Mutex<()> = Mutex::new(());

fn load(dir: &Path) -> Option<Account> {
    let _guard = ACCOUNT_FILE.lock().unwrap();
    let mut a = std::fs::read(file(dir)).ok().and_then(|b| serde_json::from_slice::<Account>(&b).ok())?;
    if !a.sealed.is_empty() {
        a.token = crate::secret::open(&a.sealed)?;
    } else if cfg!(windows) && !a.token.is_empty() {
        // Only Windows has a credential store. A plain token is already the saved format on
        // Linux and macOS, so reading it must not rewrite the account every time.
        store_locked(dir, &a);
    }
    Some(a).filter(|a| !a.token.is_empty())
}

/// This PC's sign-in token, when signed in.
pub fn token(dir: &Path) -> Option<String> {
    load(dir).map(|a| a.token)
}

fn store(dir: &Path, a: &Account) {
    let _guard = ACCOUNT_FILE.lock().unwrap();
    store_locked(dir, a);
}

/// Takes the sign-in off this PC, then tells the window. While its file can't be removed the player
/// is still signed in, so nothing is told and the reason comes back.
fn sign_out_here(dir: &Path, tell: impl FnOnce()) -> Res<()> {
    {
        let _guard = ACCOUNT_FILE.lock().unwrap();
        match std::fs::remove_file(file(dir)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
        let _ = std::fs::remove_file(dir.join("account.json.tmp"));
        crate::secret::forget();
    }
    tell();
    Ok(())
}

/// The caller holds ACCOUNT_FILE, including during migration from load().
fn store_locked(dir: &Path, a: &Account) {
    let mut keep = a.clone();
    if let Some(s) = crate::secret::seal(&a.token) {
        keep.sealed = s;
        keep.token = String::new();
    } else {
        keep.sealed = String::new();
    }
    // Replace only after a complete private copy exists. A stopped or failed write must
    // leave the previous sign-in intact; ACCOUNT_FILE also protects this staging path.
    let temp = dir.join("account.json.tmp");
    let saved = crate::secret::write_private(&temp, &serde_json::to_vec_pretty(&keep).unwrap_or_default())
        .and_then(|_| std::fs::rename(&temp, file(dir)));
    if let Err(e) = saved {
        let _ = std::fs::remove_file(&temp);
        crate::trail::note(format!("Account: couldn't save sign-in ({e})"));
    }
}

pub fn signed_in(dir: &Path) -> bool {
    load(dir).is_some()
}

/// The id used for an account signed in without one (account_uid).
const NO_UID: &str = "signed-in-without-id";

/// The account's id for playtime and save scoping (`NO_UID` when the website gave no id).
fn uid_of_account(a: &Account) -> String {
    if a.user.uid.is_empty() { NO_UID.into() } else { a.user.uid.clone() }
}

/// The signed-in account's id, empty when nobody is. For the save notes (saves::state), which
/// are read often: it reads account.json only, never the sealed token.
pub(crate) fn account_uid(dir: &Path) -> String {
    let _guard = ACCOUNT_FILE.lock().unwrap();
    let Some(a) = std::fs::read(file(dir)).ok().and_then(|b| serde_json::from_slice::<Account>(&b).ok()) else {
        return String::new();
    };
    if a.token.is_empty() && a.sealed.is_empty() {
        return String::new();
    }
    // Signed in, but the website gave no id: still somebody, so what this account syncs sticks.
    // Its notes start fresh once an id comes, which is the safe first-sync path.
    uid_of_account(&a)
}

/// Tests sign in by writing account.json as it is kept off Windows (a plain token). Only
/// `account_uid` reads it there, so no test reaches Windows' Credential Manager.
#[cfg(test)]
pub(crate) fn sign_in_for_tests(dir: &Path, uid: &str) {
    let a = Account { token: format!("test-token-{uid}"), user: User { uid: uid.into(), ..Default::default() }, ..Default::default() };
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(file(dir), serde_json::to_vec(&a).unwrap()).unwrap();
}

#[cfg(test)]
pub(crate) fn sign_out_for_tests(dir: &Path) {
    let _ = std::fs::remove_file(file(dir));
}

/// Whether the account a cloud request went out under is still the one signed in. A save that
/// went up to (or came down from) one account must not be noted as synced for the next.
fn still_signed_in_as(dir: &Path, a: &Account, id: &str) -> bool {
    let same = account_uid(dir) == a.user.uid;
    if !same {
        crate::trail::note(format!("Cloud saves: {id}'s sync finished after the account changed, so it isn't noted as synced"));
    }
    same
}

/// The website said this PC's token is no good any more (signed out from the website).
fn forget(app: &AppHandle) -> Res<()> {
    let st = app.state::<App>();
    sign_out_here(&st.dir, || {
        sync_account_play(&st);
        forget_peeks();
        let _ = app.emit("account", json!({"signedIn": false}));
    })
}

/// Cloud saves paused on the site (it answered 423), or not reachable for them (403, a block in
/// front of the site): no more uploads until the launcher starts again, and saves stay on this PC.
static PAUSED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
pub(crate) fn paused() -> bool {
    PAUSED.load(std::sync::atomic::Ordering::Relaxed)
}
/// What the site says while cloud saves are paused, when it doesn't say it itself.
const PAUSED_TEXT: &str = "Cloud saves are paused for now. Your saves on this PC are safe.";
/// Larger than this, a copy isn't sent (the site and what's in front of it refuse bigger ones).
const MAX_UPLOAD: usize = 95 * 1024 * 1024;

/// The address a save going up or coming down is gated by (net.rs rests it on its own, so one
/// cut-off upload never marks the whole site Offline).
fn save_url(action: &str) -> String {
    post_gate(action)
}

/// The account's cloud saves are full (the site answered 413): no copies go up on their own until
/// a saves list shows room for the one refused, or an hour passes. Said once, not on every try.
/// (When it said so, on the clock that counts sleep, and the size of the copy it refused.)
static FULL: Mutex<Option<(crate::clock::Mark, u64)>> = Mutex::new(None);
static FULL_TOLD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
// No size here: the site sets it (300 MB now) and says it in its own answer.
const FULL_TEXT: &str = "Your cloud saves are full. The newest save of each game is always kept, so make room by deleting another game's cloud saves on your account page at recomplauncher.com. Your saves stay on this PC.";
const FULL_REST: std::time::Duration = std::time::Duration::from_secs(3600);

fn full_now() -> bool {
    let mut f = FULL.lock().unwrap();
    match *f {
        Some((at, _)) if at.elapsed() < FULL_REST => true,
        Some(_) => {
            *f = None;
            false
        }
        None => false,
    }
}

fn set_full(size: u64) {
    *FULL.lock().unwrap() = Some((crate::clock::Mark::now(), size));
}

/// A saves list says how much room is left: enough for the copy that was refused, and uploads
/// start again.
fn room_now(used: u64, quota: u64) {
    let mut f = FULL.lock().unwrap();
    if let Some((_, size)) = *f {
        if quota > 0 && quota.saturating_sub(used) >= size {
            *f = None;
            FULL_TOLD.store(false, std::sync::atomic::Ordering::Relaxed);
            crate::trail::note("Cloud saves: there's room again, uploads go on");
        }
    }
}

fn is_full(e: &Error) -> bool {
    e.to_string().contains("cloud saves are full")
}

/// A copy that didn't go up whole (cut off, too slow, "didn't arrive whole"): tried again after 1,
/// 5, 15 and then 60 minutes, so at most a few tries an hour, whatever else asks for it. The next try
/// is on the clock that counts sleep: a wait that ran out while the PC slept is over when it wakes.
static TRIES: Mutex<Option<std::collections::HashMap<String, (u32, crate::clock::Mark)>>> = Mutex::new(None);
const UPLOAD_WAITS: [u64; 4] = [60, 300, 900, 3600];

fn copy_key(id: &str, name: &str) -> String {
    format!("{id}/{name}")
}

/// Seconds until this copy may be tried again (None: now).
fn copy_wait_left(id: &str, name: &str) -> Option<u64> {
    let t = TRIES.lock().unwrap();
    let (_, next) = t.as_ref()?.get(&copy_key(id, name))?;
    let left = next.saturating_duration_since(crate::clock::Mark::now()).as_secs();
    (left > 0).then_some(left)
}

/// The soonest any copy waiting this way may be tried again (None: none is waiting). One whose time
/// is over isn't waiting: a copy a newer one replaced is never tried again and stays here, and
/// counting it as 0 seconds had the uploads tried again without a pause until the newer one's turn.
fn next_copy_try() -> Option<u64> {
    let t = TRIES.lock().unwrap();
    let now = crate::clock::Mark::now();
    let left = t.as_ref()?.values().map(|(_, next)| next.saturating_duration_since(now).as_secs());
    left.filter(|secs| *secs > 0).min()
}

fn copy_failed(id: &str, name: &str, why: &str) -> u64 {
    let mut t = TRIES.lock().unwrap();
    let e = t.get_or_insert_with(Default::default).entry(copy_key(id, name)).or_insert((0, crate::clock::Mark::now()));
    e.0 = e.0.saturating_add(1);
    let secs = UPLOAD_WAITS[(e.0 as usize - 1).min(UPLOAD_WAITS.len() - 1)];
    e.1 = crate::clock::Mark::now() + std::time::Duration::from_secs(secs);
    crate::trail::note(format!("Cloud saves: upload of {id} failed ({why}), next try in {secs}s"));
    secs
}

fn copy_went_up(id: &str, name: &str) {
    if let Some(t) = TRIES.lock().unwrap().as_mut() {
        t.remove(&copy_key(id, name));
    }
}

/// The site answered, but with something that can't be read: the same as no connection, so nothing
/// is decided from it, the site rests (net.rs) and what was asked is tried again after that.
/// `why`: for the log.
fn unreadable(asked: &str, why: &str) -> Error {
    crate::net::bad_answer(asked, why);
    Error::Net("The website didn't answer properly. Try again in a moment.".into())
}

/// `asked`: the address the request was gated by (net.rs).
async fn answer(app: &AppHandle, r: reqwest::Response, asked: &str) -> Res<Value> {
    let signed_out = r.status().as_u16() == 401;
    let said = read_answer(r, asked).await;
    if signed_out {
        if let Err(e) = forget(app) {
            crate::trail::note(format!("Account: couldn't remove the sign-in ({e})"));
        }
    }
    said
}

/// What the site said, or why it's no use. A success that isn't a JSON object, or was cut off, is
/// no answer: a sign-in page of the network, a web filter's notice, a server's warning in front
/// of the answer. Read as nothing said, it looked like an account without saves or saved games, or
/// like a save that had arrived.
async fn read_answer(r: reqwest::Response, asked: &str) -> Res<Value> {
    let code = r.status().as_u16();
    let action = r.url().query_pairs().find(|(k, _)| k == "a").map(|(_, v)| v.to_string()).unwrap_or_default();
    let cloud = matches!(action.as_str(), "saves" | "save-get" | "save-put" | "save-start" | "save-done" | "save-delete");
    let read = match r.json::<Value>().await {
        Ok(v) if v.is_object() => Ok(v),
        Ok(_) => Err(crate::net::NOT_ASKED.to_string()),
        Err(e) => Err(crate::net::why_failed(&e)),
    };
    let v = read.as_ref().unwrap_or(&Value::Null);
    let said = v.get("error").and_then(Value::as_str).map(str::trim).filter(|w| !w.is_empty() && w.len() <= 300).map(String::from);
    if code == 423 {
        PAUSED.store(true, std::sync::atomic::Ordering::Relaxed);
        return Err(Error::Msg(said.unwrap_or_else(|| PAUSED_TEXT.into())));
    }
    // Cloud saves blocked before the site (Cloudflare): not a sign-in problem.
    if code == 403 && cloud {
        PAUSED.store(true, std::sync::atomic::Ordering::Relaxed);
        return Err(Error::Msg(said.unwrap_or_else(|| "Cloud saves aren't available right now. Your saves on this PC are safe.".into())));
    }
    if code == 401 {
        return Err(Error::Msg("You were signed out. Sign in again to use cloud saves.".into()));
    }
    // The site having trouble (blocked, busy, down): the same as no connection, so it's quiet.
    // Unless it says why itself (cloud saves paused for a while, say): then that's what shows,
    // still as the site being unavailable, so saves waiting to go up are tried again later.
    if crate::net::trouble_status(code) {
        if let Some(why) = said {
            return Err(Error::Net(why));
        }
        return Err(Error::Net("Can't reach recomplauncher.com right now.".into()));
    }
    if code >= 400 || v.get("ok") == Some(&Value::Bool(false)) {
        let why = v.get("error").and_then(Value::as_str).map(String::from).unwrap_or_else(|| format!("The website didn't answer properly ({code}). Try again in a moment."));
        return Err(Error::Msg(why));
    }
    read.map_err(|why| unreadable(asked, &why))
}

fn net(e: reqwest::Error) -> Error {
    Error::Net(if e.is_timeout() || e.is_connect() { "Can't reach recomplauncher.com right now.".into() } else { e.to_string() })
}

async fn get(app: &AppHandle, q: &[(&str, &str)]) -> Res<Value> {
    let st = app.state::<App>();
    let a = load(&st.dir).ok_or_else(|| Error::Msg("Sign in first.".into()))?;
    let url = api();
    let r = crate::net::send(st.http.get(&url).query(q).bearer_auth(&a.token).header("X-RL-Token", a.token.as_str()).timeout(crate::net::QUICK), &url, true).await?;
    answer(app, r, &url).await
}

/// The address a call to the launcher API is gated by: with its action, so net.rs rests cloud saves,
/// usage and playtime on their own (net::key), and only the site's own trouble marks it Offline.
pub(crate) fn post_gate(action: &str) -> String {
    format!("{}?a={action}", api())
}

async fn post(app: &AppHandle, a_: &str, body: Value, token: bool) -> Res<Value> {
    let st = app.state::<App>();
    let url = api();
    let mut req = st.http.post(&url).query(&[("a", a_)]).json(&body).timeout(crate::net::QUICK);
    if token {
        let a = load(&st.dir).ok_or_else(|| Error::Msg("Sign in first.".into()))?;
        req = req.bearer_auth(&a.token).header("X-RL-Token", a.token.as_str());
    }
    let gate = post_gate(a_);
    answer(app, crate::net::send(req, &gate, true).await?, &gate).await
}

// ---------- the saved list, kept with the account ----------

/// The account's saved PC games (the website's library): {saved: [{id, at}]}. Installed games stay
/// per PC; only the saved ("Not installed") list goes with the account.
#[tauri::command]
pub async fn library_pull(app: AppHandle) -> Res<Value> {
    get(&app, &[("a", "library")]).await
}

/// Saves or unsaves games on the account: one (`game`), or up to 500 at once for the first merge.
#[tauri::command]
pub async fn library_push(app: AppHandle, games: Vec<String>, on: bool) -> Res<Value> {
    let games: Vec<String> = games.into_iter().filter(|g| !g.is_empty() && g.len() <= 200).take(500).collect();
    if games.is_empty() {
        return Ok(json!({}));
    }
    let body = if games.len() == 1 { json!({ "game": games[0], "on": on }) } else { json!({ "games": games, "on": on }) };
    post(&app, "library-save", body, true).await
}

// ---------- playtime, kept with the account ----------
//
// Each PC sends its own running total per game; the website adds the PCs up (docs/LAUNCHER-API.md).
// Quiet on purpose: playtime is extra, so any failure (no connection, a site without these calls
// yet) just leaves this PC's own numbers showing. It never signs the player out, because a site
// that doesn't know the call answers 401 before it looks at the token.

/// What the website said last (playtime_pull), for the quick menu: it opens over a game and can't
/// wait for the website.
static ACCOUNT_PLAY: Mutex<AccountPlay> = Mutex::new(AccountPlay { uid: String::new(), totals: Value::Null });

/// The website's totals, and the account they are of: after a sign-out and another sign-in the
/// first account's time isn't the player's.
struct AccountPlay {
    uid: String,
    totals: Value,
}

/// A game's play time in seconds with the account's other PCs in it, from this PC's own time (`here`).
pub fn played_everywhere(dir: &std::path::Path, id: &str, here: u64) -> u64 {
    let Some(a) = load(dir) else { return here };
    larger_total(&ACCOUNT_PLAY.lock().unwrap(), &a.user.uid, id, here)
}

/// The account's total already counts this PC, but may not have its newest session yet: the larger
/// one wins (as ui/games.js withAccount).
fn larger_total(account: &AccountPlay, uid: &str, id: &str, here: u64) -> u64 {
    if account.uid != uid {
        return here;
    }
    account.totals["games"][id]["secs"].as_u64().unwrap_or(0).max(here)
}

async fn play_call(req: reqwest::RequestBuilder, url: &str) -> Option<Value> {
    let r = crate::net::send(req.timeout(crate::net::QUICK), url, false).await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    let v: Value = r.json().await.ok()?;
    (v.get("ok") != Some(&Value::Bool(false))).then_some(v)
}

/// Which PC this play time is from, for the website, the same however often the player signs out
/// and back in. The website tells PCs apart by their sign-in, so without it each new sign-in
/// would be another PC sending the same running totals, and they'd count twice. Its own file,
/// not the usage ID: that one only goes when the player shares usage, and Settings can reset it.
/// It stays with the play time it counts: new data, new totals, a new ID.
fn play_id(dir: &std::path::Path) -> String {
    crate::usage::random_id(dir, "play.id")
}

pub(crate) fn legacy_play_id(dir: &std::path::Path) -> String {
    play_id(dir)
}

/// Aligns local playtime and `play_id` with the signed-in account ("" when signed out), saving when changed.
fn sync_account_play(st: &App) -> String {
    let legacy = play_id(&st.dir);
    let (pc, uid, changed) = {
        let mut l = st.lib.lock().unwrap();
        // Read under the library lock so a sign-in or sign-out can't finish between read and sync.
        let uid = account_uid(&st.dir);
        let changed = l.sync_play_account(&uid, &legacy, crate::usage::new_id);
        (l.active_play_id.clone(), uid, changed)
    };
    if changed {
        st.save();
    }
    let mut cached = ACCOUNT_PLAY.lock().unwrap();
    if cached.uid != uid {
        *cached = AccountPlay { uid: String::new(), totals: Value::Null };
    }
    pc
}

/// Reads `account.json` once under `ACCOUNT_FILE`.
/// Returns `Err` if the file exists but can't be parsed, `Ok((uid, token))` otherwise
/// (`uid` is `""` when signed out; `token` is `None` when signed out or sealed token can't be opened).
fn read_account_state(dir: &Path) -> Res<(String, Option<String>)> {
    let _guard = ACCOUNT_FILE.lock().unwrap();
    let raw = match std::fs::read(file(dir)) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((String::new(), None)),
        Err(e) => return Err(e.into()),
    };
    let mut a = serde_json::from_slice::<Account>(&raw)
        .map_err(|_| Error::Msg("Couldn't read the saved sign-in.".into()))?;
    if a.token.is_empty() && a.sealed.is_empty() {
        return Ok((String::new(), None));
    }
    let uid = uid_of_account(&a);
    let token = if !a.sealed.is_empty() {
        crate::secret::open(&a.sealed)
    } else if cfg!(windows) {
        store_locked(dir, &a);
        Some(std::mem::take(&mut a.token))
    } else {
        Some(std::mem::take(&mut a.token))
    };
    Ok((uid, token))
}

/// Sends this PC's time to the account: for `games` only (after a session), or all of it.
/// True when the website took it.
#[tauri::command]
pub async fn playtime_push(app: AppHandle, games: Option<Vec<String>>) -> Res<bool> {
    let st = app.state::<App>();
    let legacy = play_id(&st.dir);
    let since = crate::library::now().saturating_sub(crate::library::PLAY_RECENT_SECS);
    // Lock `st.lib` before reading `account.json` so a concurrent sign-in can't leave
    // `play_owner` pointing back at the previous account.
    let (token, entries, pc, changed) = {
        let mut l = st.lib.lock().unwrap();
        let Ok((uid, Some(token))) = read_account_state(&st.dir) else { return Ok(false) };
        let changed = l.sync_play_account(&uid, &legacy, crate::usage::new_id);
        let entries = l.play_entries(games.as_deref(), since);
        (token, entries, l.active_play_id.clone(), changed)
    };
    if changed {
        st.save();
    }
    let url = format!("{}?a=play", api());
    for chunk in entries.chunks(500) {
        let body = json!({ "pc": pc, "games": chunk });
        let req = st.http.post(&url).json(&body).bearer_auth(&token).header("X-RL-Token", token.as_str());
        if play_call(req, &url).await.is_none() {
            return Ok(false);
        }
    }
    Ok(true)
}

/// The account's totals over all its PCs: {games: {id: {secs, last, count, longest, recent}},
/// titles: {title: {secs, last}}}.
/// Null when signed out or the website can't say.
#[tauri::command]
pub async fn playtime_pull(app: AppHandle) -> Res<Value> {
    let st = app.state::<App>();
    let Some(a) = load(&st.dir) else { return Ok(Value::Null) };
    let url = format!("{}?a=play", api());
    let req = st.http.get(&url).bearer_auth(&a.token).header("X-RL-Token", a.token.as_str());
    let totals = play_call(req, &url).await.unwrap_or(Value::Null);
    *ACCOUNT_PLAY.lock().unwrap() = AccountPlay { uid: a.user.uid, totals: totals.clone() };
    Ok(totals)
}

/// Resets a game's play time on this PC (`Library::reset_play`), then on the account: the
/// website keeps the larger of what it has and what's sent, so sending less isn't enough. It
/// drops this PC's rows for the game, and the push after it sends what's left (a recomp whose
/// one game was reset). Other PCs keep their own time. -> {account}: true when the website
/// cleared it, false when it couldn't (offline, an older site), null when signed out.
#[tauri::command]
pub async fn playtime_reset(app: AppHandle, id: String) -> Res<Value> {
    let st = app.state::<App>();
    if crate::is_running(&st, &id) {
        return Err(Error::Msg(crate::CLOSE_FIRST.into()));
    }
    let legacy = play_id(&st.dir);
    // Lock `st.lib` before reading `account.json` so sign-in can't finish between the read and sync.
    // Unreadable account files return an error instead of resetting signed-out history by mistake.
    let (uid, token, ids, pc) = {
        let mut l = st.lib.lock().unwrap();
        let (uid, token) = read_account_state(&st.dir)?;
        l.sync_play_account(&uid, &legacy, crate::usage::new_id);
        let ids = l.reset_play(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        (uid, token, ids, l.active_play_id.clone())
    };
    st.save();
    if uid.is_empty() {
        return Ok(json!({ "account": null }));
    }
    let Some(token) = token else { return Ok(json!({ "account": false })) };
    let url = format!("{}?a=play-clear", api());
    let body = json!({ "pc": pc, "games": ids });
    let req = st.http.post(&url).json(&body).bearer_auth(&token).header("X-RL-Token", token.as_str());
    let cleared = play_call(req, &url).await.is_some();
    if cleared {
        playtime_push(app.clone(), Some(ids)).await?;
    }
    Ok(json!({ "account": cleared }))
}

/// Sponsor spots for this account in the app ({s: [{id, slot, img, alt, house}]}). Quiet like play time:
/// signed out, offline or an older website all just give nothing.
#[tauri::command]
pub async fn spons_mine(app: AppHandle) -> Res<Value> {
    let st = app.state::<App>();
    let Some(a) = load(&st.dir) else { return Ok(Value::Null) };
    let url = format!("{}?a=spons", api());
    let req = st.http.get(&url).bearer_auth(&a.token).header("X-RL-Token", a.token.as_str());
    Ok(play_call(req, &url).await.unwrap_or(Value::Null))
}

/// Home's order from the website (admin: Launcher > Home page): which rows go where, the info boxes
/// and banners between them. Signed in, it also has the blocks for App Testers. The last good
/// answer is kept on disk so Home stays the same offline; null when there has never been one,
/// and Home keeps its built-in order.
#[tauri::command]
pub async fn home_layout(app: AppHandle) -> Res<Value> {
    let st = app.state::<App>();
    let file = st.dir.join("cache/home.json");
    let acct = load(&st.dir);
    let me = if acct.is_some() { "&me=1" } else { "" };
    let url = format!("{}/api/home.php?page=app{me}", crate::catalog::base());
    let mut req = st.http.get(&url).timeout(crate::net::QUICK);
    if let Some(a) = &acct {
        req = req.bearer_auth(&a.token).header("X-RL-Token", a.token.as_str());
    }
    if let Some(v) = home_fetch(req, &url).await {
        crate::catalog::save(&file, &v);
        return Ok(v);
    }
    Ok(crate::catalog::load(&file).filter(home_ok).unwrap_or(Value::Null))
}

async fn home_fetch(req: reqwest::RequestBuilder, url: &str) -> Option<Value> {
    let r = crate::net::send(req, url, false).await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    let v: Value = r.json().await.ok()?;
    home_ok(&v).then_some(v)
}

/// A Home list this launcher can read: version 1 with its items. A newer version is left alone, so
/// a later change to the format can't break Home here.
fn home_ok(v: &Value) -> bool {
    v.get("v").and_then(Value::as_u64) == Some(1) && v.get("items").map(Value::is_array).unwrap_or(false)
}

/// The announcement bar the website's admin sets (Launcher > Announcement bar): `{v: 1, bar}` from
/// the static /announce.json, where `bar` is null when there's nothing to show. Null when the site
/// can't be reached or the answer is a version this launcher can't read; the page keeps what it had.
#[tauri::command]
pub async fn announce(app: AppHandle) -> Res<Value> {
    let st = app.state::<App>();
    let url = format!("{}/announce.json", crate::catalog::base());
    let Ok(r) = crate::net::send(st.http.get(&url).timeout(crate::net::QUICK), &url, false).await else { return Ok(Value::Null) };
    if !r.status().is_success() {
        return Ok(Value::Null);
    }
    let v: Value = r.json().await.unwrap_or(Value::Null);
    Ok(if announce_ok(&v) { v } else { Value::Null })
}

/// Version 1, with a bar that's either null or an object.
fn announce_ok(v: &Value) -> bool {
    v.get("v").and_then(Value::as_u64) == Some(1) && v.get("bar").map(|b| b.is_null() || b.is_object()).unwrap_or(false)
}

/// The website's support page (recomplauncher.com/support): where Patreon and Ko-fi are, and the
/// names on its Thank You wall. The Support Us page and the About window show it.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SupportWall {
    /// Empty while Patreon is switched off on the website.
    #[serde(default)]
    patreon: String,
    #[serde(default)]
    kofi: String,
    /// By tier: ultra, overdrive, boost, spark.
    #[serde(default)]
    tiers: SupportTiers,
    #[serde(default)]
    kofi_names: Vec<WallName>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct SupportTiers {
    #[serde(default)]
    ultra: Vec<WallName>,
    #[serde(default)]
    overdrive: Vec<WallName>,
    #[serde(default)]
    boost: Vec<WallName>,
    #[serde(default)]
    spark: Vec<WallName>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct WallName {
    name: String,
    /// Their gamer profile, for a name that has one.
    #[serde(default)]
    profile: String,
    #[serde(default)]
    avatar: String,
}

#[tauri::command]
pub async fn supporters(app: AppHandle) -> Res<SupportWall> {
    let st = app.state::<App>();
    let url = format!("{}/api/supporters.php", crate::catalog::base());
    let r = crate::net::send(st.http.get(&url).timeout(crate::net::QUICK), &url, false).await?;
    if !r.status().is_success() {
        return Err(Error::Msg("The names couldn't be loaded.".into()));
    }
    support_wall(&r.bytes().await?)
}

fn support_wall(body: &[u8]) -> Res<SupportWall> {
    let mut v: Value = serde_json::from_slice(body)?;
    // PHP writes a wall with nobody on a tier as an empty list, not an empty object.
    if v.get("tiers").is_some_and(Value::is_array) {
        v["tiers"] = json!({});
    }
    Ok(serde_json::from_value(v)?)
}

/// A sponsor spot was on screen: one view, sent and forgotten.
#[tauri::command]
pub async fn spons_seen(app: AppHandle, id: u64) -> Res<()> {
    let st = app.state::<App>();
    let http = st.http.clone();
    let url = format!("{}/api/spons.php?seen={id}", crate::catalog::base());
    tauri::async_runtime::spawn(async move {
        let _ = crate::net::send(http.post(&url).timeout(crate::net::QUICK), &url, false).await;
    });
    Ok(())
}

// ---------- signing in ----------

/// The sign-in that's waiting for the player to approve it on the website.
static LINK: Mutex<Option<String>> = Mutex::new(None);

#[derive(Serialize)]
pub struct LinkStart {
    code: String,
    url: String,
    qr: String,
    interval: u64,
    expires: u64,
}

fn qr_svg(text: &str) -> String {
    qrcode::QrCode::new(text.as_bytes())
        .map(|q| {
            q.render::<qrcode::render::svg::Color>()
                .min_dimensions(220, 220)
                .dark_color(qrcode::render::svg::Color("#0B1220"))
                .light_color(qrcode::render::svg::Color("#F4F8FC"))
                .quiet_zone(true)
                .build()
        })
        .unwrap_or_default()
}

/// A code for this PC. `create`: the website shows "make an account" first.
#[tauri::command]
pub async fn account_start(app: AppHandle, create: bool) -> Res<LinkStart> {
    let v = post(&app, "link-start", json!({"device": saves::device_name(), "os": std::env::consts::OS, "version": env!("CARGO_PKG_VERSION")}), false).await?;
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let (code, poll) = (s("code"), s("poll"));
    if code.is_empty() || poll.is_empty() {
        return Err(Error::Msg("The website didn't answer properly. Try again in a moment.".into()));
    }
    *LINK.lock().unwrap() = Some(poll);
    let mut url = s("url");
    if create {
        url.push_str(if url.contains('?') { "&new=1" } else { "?new=1" });
    }
    Ok(LinkStart {
        qr: qr_svg(&url),
        code,
        url,
        interval: v.get("interval").and_then(Value::as_u64).unwrap_or(3).max(2),
        expires: v.get("expires").and_then(Value::as_u64).unwrap_or(600),
    })
}

/// Has the player approved it yet? "pending", "ok", "expired" or "denied".
#[tauri::command]
pub async fn account_poll(app: AppHandle) -> Res<Value> {
    let Some(poll) = LINK.lock().unwrap().clone() else { return Ok(json!({"status": "expired"})) };
    let v = post(&app, "link-poll", json!({"poll": poll}), false).await?;
    let status = v.get("status").and_then(Value::as_str).unwrap_or("pending").to_string();
    if status == "ok" {
        let token = v.get("token").and_then(Value::as_str).unwrap_or("").to_string();
        let user: User = serde_json::from_value(v.get("account").cloned().unwrap_or(Value::Null)).unwrap_or_default();
        if token.is_empty() {
            return Err(Error::Msg("The website didn't answer properly. Try again in a moment.".into()));
        }
        if user.uid.is_empty() {
            crate::trail::note("Account: signed in, but the website gave no account id");
        }
        let st = app.state::<App>();
        store(&st.dir, &Account { token, user: user.clone(), ..Default::default() });
        sync_account_play(&st);
        forget_peeks();
        *LINK.lock().unwrap() = None;
        let _ = app.emit("account", json!({"signedIn": true, "user": user}));
        // Anything that was waiting to go up.
        let app2 = app.clone();
        tauri::async_runtime::spawn(async move { upload_pending(&app2).await });
        return Ok(json!({"status": "ok", "user": user}));
    }
    if status != "pending" {
        *LINK.lock().unwrap() = None;
    }
    Ok(json!({"status": status}))
}

#[tauri::command(async)]
pub fn account_cancel() {
    *LINK.lock().unwrap() = None;
}

/// Who's signed in, and how much of their cloud space is used (asked of the website when it can be).
#[tauri::command]
pub async fn account_state(app: AppHandle, fresh: bool) -> Res<Value> {
    let st = app.state::<App>();
    let Some(a) = load(&st.dir) else { return Ok(json!({"signedIn": false})) };
    if !fresh {
        return Ok(json!({"signedIn": true, "user": a.user}));
    }
    // No answer: the account shows as offline, and the site is asked again later (see net.rs).
    let r = get(&app, &[("a", "me")]).await;
    let why = match &r {
        Err(e) => e.to_string(),
        Ok(_) => String::new(),
    };
    match r {
        Ok(v) => {
            let mut user: User = serde_json::from_value(v.get("account").cloned().unwrap_or(Value::Null)).unwrap_or(a.user.clone());
            // The id ties the save notes to this account (saves::state): an answer without one
            // must not make them look like another account's.
            if user.uid.is_empty() {
                user.uid = a.user.uid.clone();
            }
            store(&st.dir, &Account { token: a.token, user: user.clone(), ..Default::default() });
            Ok(json!({"signedIn": true, "user": user, "used": v.pointer("/saves/used"), "quota": v.pointer("/saves/quota")}))
        }
        Err(Error::Net(_)) => Ok(json!({"signedIn": true, "user": a.user, "offline": true, "why": why})),
        Err(e) if !signed_in(&st.dir) => Err(e),
        Err(_) => Ok(json!({"signedIn": true, "user": a.user, "offline": true, "why": why})),
    }
}

#[tauri::command]
pub async fn account_signout(app: AppHandle) -> Res<()> {
    let _ = post(&app, "signout", json!({}), true).await;
    forget(&app)
}

// ---------- a game's saves ----------

/// The game as its saves see it. `cloud` is always set here: a game never switched on its own
/// takes what the player picked for every game, so the checks below only read `cloud`.
fn game(st: &App, id: &str) -> Res<Installed> {
    let g = st.lib.lock().unwrap().installed.get(id).cloned();
    // One game of several with saves of its own: its copies are its own, on the recomp's install.
    let g = g.or_else(|| own_saves(st, id).map(|p| p.g));
    let mut g = g.ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    g.cloud = Some(g.cloud_on(&st.lib.lock().unwrap().settings.ui));
    Ok(g)
}

/// One game of a recomp that carries several, when it declares its own saves.
fn own_saves(st: &App, id: &str) -> Option<crate::GamePick> {
    crate::game_of(st, id).filter(|p| p.game.has_own_saves())
}

/// Where this game's saves are, best first.
pub fn spots_of(st: &App, id: &str, g: &Installed) -> Vec<Spot> {
    // Android: only the places the Android build keeps its saves in shared storage. The PC build's
    // (its profile, a recomp's games, the player's picks) are other files, in folders a phone
    // doesn't have.
    // Named folders win over a save door: that's how the store corrects a game.
    if cfg!(target_os = "android") {
        let cat = crate::cached_catalog(st);
        let entry = catalog::app(&cat, id).cloned().unwrap_or(Value::Null);
        let named = catalog_saves(&entry, true);
        if !named.is_empty() {
            return saves::spots(&[], &named, g);
        }
        return saves::spots(&crate::door::templates(id), &[], g);
    }
    if let Some(p) = own_saves(st, id) {
        // Only the game's own: the recomp's other places are the other games'. Its override too:
        // that's the recomp's, and one folder can't stand in for every game's.
        let mut g = g.clone();
        g.save_place = Default::default();
        g.more_save_places.clear();
        return named_spots(p.game.saves, vec![], &g);
    }
    let named = named_of(st, id, g);
    // Asked only with an override set: most games have none, and it takes the library's lock.
    let Some(over) = override_of(st, id, g) else { return named };
    saves::with_override(named, Some(over), crate::player_sets_up(st, id))
}

/// Where its developer, the catalog or the player's own picks say it saves, without the override.
fn named_of(st: &App, id: &str, g: &Installed) -> Vec<Spot> {
    let entry = crate::cached_entry(&st.dir, id);
    let profile_saves = crate::profile::find_for(&g, &entry).map(|p| p.saves).unwrap_or_default();
    let mut named = named_spots(profile_saves, catalog_saves(&entry, false), g);
    // A folder of the launcher's own, picked by hand before that was refused, is no answer.
    named.retain(|s| s.from != "player" || !is_launchers_own(st, id, g, &s.template));
    named
}

fn is_launchers_own(st: &App, id: &str, g: &Installed, template: &str) -> bool {
    saves::launchers_own(&saves::resolve_for(template, g), &st.dir, id)
}

/// The folder the player put in place of the named one, unless it's the launcher's own.
fn override_of<'a>(st: &App, id: &str, g: &'a Installed) -> Option<&'a str> {
    g.save_override.as_deref().filter(|t| !is_launchers_own(st, id, g, t))
}

/// Whether a folder the player picked for this game is one of the launcher's own.
fn picked_launchers_own(st: &App, id: &str, g: &Installed) -> bool {
    let mut picked = g.save_place.iter().chain(&g.more_save_places).chain(&g.save_override);
    picked.any(|t| is_launchers_own(st, id, g, t))
}

/// The save places the catalog names for a game. On Android, its Android build's: folders in the
/// phone's shared storage (`android_saves`, docs/BUILDING.md), as the game's own folder there is out
/// of the launcher's reach.
fn catalog_saves(entry: &Value, android: bool) -> Vec<String> {
    if android {
        return string_list(android_side(entry), "android_saves").into_iter().filter(|t| saves::storage_place_ok(t)).collect();
    }
    string_list(entry, "saves")
}

fn string_list(v: &Value, k: &str) -> Vec<String> {
    v.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// Where a game's Android save places come from. The listing's own (set on the website) when it has
/// them, as that is how the store corrects a game; else the developer's recomplauncher.json, which
/// the catalog carries as `launcher`. Both keys are read from the same side, so `android_saves_shared`
/// always describes the folders actually used. Not from `launcher_for`: its files are for the PC
/// builds alone, and say nothing about a phone's.
fn android_side(entry: &Value) -> &Value {
    let has = |v: &Value| v.get("android_saves").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
    if has(entry) {
        return entry;
    }
    match entry.get("launcher") {
        Some(dev) if has(dev) => dev,
        _ => entry,
    }
}

/// The game's name in cloud saves. A phone's copies go under `<id>.android`, apart from a PC's: the
/// Android build of a game keeps other files in other places, and a PC restoring them (or a phone
/// restoring a PC's) would put them where they don't belong. Not for a game whose catalog entry says
/// its phone and PC builds share saves (`android_saves_shared`): the phone uses the PC's copies, and
/// restore puts each of the copy's save folders in this device's folder at the same place in the list.
fn cloud_id(st: &App, id: &str) -> String {
    let android = cfg!(target_os = "android");
    let has_door = !crate::door::templates(id).is_empty();
    let shared = android && catalog::app(&crate::cached_catalog(st), id).is_some_and(|e| shares_saves(e, has_door));
    cloud_id_for(id, android && !shared)
}

/// Its Android build saves the same files as its PC build, in the same folders in the same order.
/// Only with the Android save folders named, or reached through the game's save door: without them
/// the phone has nothing to share. A door names no folders, so the developer's `android_saves_shared`
/// counts for it as well as the listing's.
fn shares_saves(entry: &Value, has_door: bool) -> bool {
    let says = |v: &Value| v.get("android_saves_shared").and_then(Value::as_bool) == Some(true);
    if !catalog_saves(entry, true).is_empty() {
        return says(android_side(entry));
    }
    has_door && (says(entry) || entry.get("launcher").is_some_and(says))
}

fn cloud_id_for(id: &str, android: bool) -> String {
    if android {
        format!("{id}.android")
    } else {
        id.to_string()
    }
}

/// Android without All files access: the game's save folders can't be read, so nothing is copied,
/// restored or compared (an unreadable folder must never look like one with no save in it). A fixed
/// text, so the window can translate it.
pub const FILES_ACCESS: &str = "Allow All files access for RecompLauncher so it can reach this game's saves.";

/// Checked before anything reads or writes a game's save folders. Only folders in shared storage
/// need All files access; a game's save door (door.rs) doesn't.
fn can_reach(spots: &[Spot]) -> Res<()> {
    let in_storage = spots.iter().any(|s| s.template.starts_with("{storage}"));
    if cfg!(target_os = "android") && in_storage && saves::storage().is_none() {
        return Err(Error::Msg(FILES_ACCESS.into()));
    }
    Ok(())
}

/// `can_reach`, then the launcher's copy of saves behind a save door brought up to date, so what is
/// read next is what the game has now.
async fn reach(spots: &[Spot], g: &Installed) -> Res<()> {
    can_reach(spots)?;
    if !spots.iter().any(|s| crate::door::is_door(&s.template)) {
        return Ok(());
    }
    let (spots, g) = (spots.to_vec(), g.clone());
    blocking(move || crate::door::pull(&g, &spots)).await?
}

/// The save folders a profile names are the developer's only when the profile came with the
/// game's own release. One RecompLauncher keeps for the game (in the catalog, or built into the
/// launcher) is ours, and the Saves tab says so: "Set by RecompLauncher".
fn named_spots(profile_saves: Vec<String>, from_cat: Vec<String>, g: &Installed) -> Vec<Spot> {
    let developers = crate::profile::release_profile(&g.path).is_some();
    if developers || profile_saves.is_empty() {
        return saves::spots(&profile_saves, &from_cat, g);
    }
    saves::spots(&[], &profile_saves, g)
}

/// Nobody (the player, the developer or the catalog) has said where the game saves. A fixed text,
/// so the window can translate it.
pub(crate) const SAVES_UNKNOWN: &str = "The launcher doesn't know where this game saves. Open its Saves tab and press Pick a Folder.";

/// Where this game's copies are (see saves::dir_of). A copy still waiting to go up for a game
/// that isn't installed anymore is looked for where it was kept before: the player's folder, or
/// the launcher's.
fn copies_dir(st: &App, id: &str) -> PathBuf {
    let g = game(st, id).ok();
    saves::place(&st.dir, id, g.as_ref())
}

/// The player's copies folder `to` would put copies in a folder a game saves in, by being in it or
/// because a game's folder of copies in it is that one.
pub(crate) fn copies_over_saves(st: &App, installed: &[Installed], to: &Path) -> bool {
    use crate::files::within;
    let ids: Vec<(String, &Installed)> = installed.iter().flat_map(|g| save_ids(st, g).into_iter().map(move |id| (id, g))).collect();
    let mut places = ids.iter().flat_map(|(id, g)| spots_of(st, id, g).into_iter().map(|s| saves::resolve_for(&s.template, g)));
    places.any(|p| within(to, &p) || ids.iter().any(|(id, _)| within(&p, &to.join(id))))
}

/// The folder the Saves page shows for the copies: the player's, else the library's .backups,
/// where each game's copies sit beside the backups made before its updates (a game kept outside
/// the libraries has its own in the launcher's folder: Open Backups on its Saves tab shows them).
pub fn shown_root(st: &App) -> PathBuf {
    match saves::chosen_root() {
        Some(p) if p.is_dir() => p,
        _ => st.lib.lock().unwrap().settings.library_dir.join(".backups"),
    }
}

/// One game's saves at the same time: two backups of one game never overlap.
static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// How long a save step waits for another to finish before it gives up.
const BUSY_WAIT: std::time::Duration = std::time::Duration::from_secs(90);

/// Waits its turn for the saves, but not forever: something else that's stuck can't keep a
/// backup spinning.
pub(crate) async fn busy() -> Res<tokio::sync::MutexGuard<'static, ()>> {
    busy_for(BUSY_WAIT).await
}

async fn busy_for(wait: std::time::Duration) -> Res<tokio::sync::MutexGuard<'static, ()>> {
    tokio::time::timeout(wait, BUSY.lock())
        .await
        .map_err(|_| Error::Msg("Another save copy is still being made. Try again in a minute.".into()))
}

/// A cloud save is being put in place: a start that's cancelled lets it finish, so the player's saves
/// are never half written.
static WRITING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub(crate) fn writing_a_save() -> bool {
    WRITING.load(std::sync::atomic::Ordering::Relaxed)
}

/// Only one at a time (BUSY), so it's a plain yes or no. Over on every way out.
struct Writing;

impl Writing {
    fn begin() -> Self {
        WRITING.store(true, std::sync::atomic::Ordering::Relaxed);
        Self
    }
}

impl Drop for Writing {
    fn drop(&mut self) {
        WRITING.store(false, std::sync::atomic::Ordering::Relaxed);
    }
}

/// How many saves of closed games aren't copied yet. A game with several saves takes BUSY once for
/// each, so BUSY alone looks free between two of them.
static AFTER_STEPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// One of those, until it's dropped.
struct AfterStep;

impl AfterStep {
    fn begin() -> Self {
        AFTER_STEPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Self
    }
}

impl Drop for AfterStep {
    fn drop(&mut self) {
        AFTER_STEPS.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}

/// Until every closed game's saves are copied and no save step is running: a cancelled start waits
/// for them before the hidden launcher closes. However long that takes (busy gives up after a
/// while): closing earlier would cut them off.
pub(crate) async fn settled() {
    while AFTER_STEPS.load(std::sync::atomic::Ordering::SeqCst) > 0 {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    drop(BUSY.lock().await);
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Res<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| Error::Msg(e.to_string()))
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CloudCopy {
    pub v: String,
    #[serde(default)]
    pub hash: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub made: u64,
    #[serde(default)]
    pub device: String,
    #[serde(default)]
    pub played: u64,
}

/// The copies in the site's answer about a game's saves, none when it names none. None when they
/// can't be read, even if it's only one of them: without it an older copy would look like the newest.
fn copies_in(v: &Value) -> Option<Vec<CloudCopy>> {
    match v.get("versions") {
        None | Some(Value::Null) => Some(vec![]),
        Some(said) => serde_json::from_value(said.clone()).ok(),
    }
}

async fn cloud_list(app: &AppHandle, id: &str) -> Res<(Vec<CloudCopy>, Value)> {
    let v = get(app, &[("a", "saves"), ("game", &cloud_id(&app.state::<App>(), id))]).await?;
    let mut list = copies_in(&v).ok_or_else(|| unreadable(&api(), crate::net::NOT_ASKED))?;
    list.sort_by(|a, b| b.made.cmp(&a.made));
    if let (Some(used), Some(quota)) = (v.get("used").and_then(Value::as_u64), v.get("quota").and_then(Value::as_u64)) {
        room_now(used, quota);
    }
    Ok((list, json!({"used": v.get("used"), "quota": v.get("quota")})))
}

/// Android, the Saves tab: everything the account keeps in cloud saves, from every device, PCs'
/// copies too (`{games: [{game, name, versions}], used, quota}`). A phone's own games end in
/// `.android` (`cloud_id`); the rest are a PC's, which the phone only shows.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub async fn account_saves(app: &AppHandle) -> Res<Value> {
    let v = get(app, &[("a", "saves")]).await?;
    if let (Some(used), Some(quota)) = (v.get("used").and_then(Value::as_u64), v.get("quota").and_then(Value::as_u64)) {
        room_now(used, quota);
    }
    Ok(json!({ "games": v.get("games").cloned().unwrap_or(json!([])), "used": v.get("used"), "quota": v.get("quota") }))
}

const SYNC_CONFLICT: &str = "Both save copies changed. Choose one in Saves → Sync Now.";

/// Before Play, the cloud's newer save couldn't be put in place (a save folder that's read-only
/// on this PC, say). Why goes on the line under it.
const NOT_RESTORED: &str = "Your cloud save couldn't be put in place.";

/// The cloud save downloaded, but it couldn't be kept in the folder of the game's save copies.
const CLOUD_NOT_KEPT: &str = "The cloud save couldn't be kept on this PC.";

/// The file name of a program running from the game's folder that this launcher didn't start: the
/// game opened straight from its .exe, or a mod tool kept beside it. A save put in place under the
/// game could replace what it just saved. Named, because it isn't always the game. Not while the
/// launcher's own setup step runs: its tools run from the game's folder too. Not seen on macOS, or
/// under Wine where the program is Wine's own; the saves are checked again just before anything
/// replaces them (`saves::restore_if_unchanged`) for those.
async fn open_outside(id: &str, g: &Installed) -> Res<Option<String>> {
    if crate::setup_busy(id) {
        return Ok(None);
    }
    let dir = g.path.clone();
    blocking(move || crate::program_running_in(&dir)).await
}

/// Sync Now and restores, when a program runs from the game's folder. Fixed texts so the window
/// can translate them; the program's name goes on the line under it, as it is.
const PROGRAM_OPEN: &str = "A program from this game's folder is still running. Close it, then try again.";

/// Before Play, said in the prompt that offers to play with this PC's save instead.
const PROGRAM_OPEN_PLAY: &str = "A program from this game's folder is already running. Close it to get your cloud save.";

fn still_open(program: &str) -> Error {
    Error::Msg(format!("{PROGRAM_OPEN}\n{program}"))
}

/// Before Play and on the Saves tab, when a save place was too big to look through. Fixed texts
/// without the game's name, so the window can translate them: the player is at that game.
const SYNC_PAUSED: &str = "Cloud saves for this game are paused: its save folder is too big to look through. Pick its save folder under Where it saves to turn them back on.";

/// The same for a folder the developer or the list named: the player can't change that one.
const SYNC_PAUSED_SET: &str = "Its save folder is too big to look through, so cloud saves are paused for this game. Your saves stay on this PC. Its developer can fix where it saves: report it to them.";

/// And for a program whose plugin says `no_reports`: there's nobody to report it to.
const SYNC_PAUSED_NO_REPORTS: &str = "Its save folder is too big to look through, so cloud saves are paused for this game. Your saves stay on this PC.";

fn sync_paused(spots: &[saves::Spot], g: &Installed) -> &'static str {
    if spots.iter().any(|s| s.from == "player") {
        return SYNC_PAUSED;
    }
    if g.no_reports() { SYNC_PAUSED_NO_REPORTS } else { SYNC_PAUSED_SET }
}

/// What's said when this stops a game's sync.
fn why_paused(spots: &[saves::Spot], g: &Installed, too_big: &[saves::LeftOut]) -> String {
    let file = too_big.iter().find_map(|l| l.file.as_ref());
    file.map_or_else(|| sync_paused(spots, g).to_string(), saves::BigFile::said_paused)
}

/// A game's note, for showing. A save that's too big to copy is its problem for as long as the file
/// is there: looked at each time instead of kept, so deleting it is enough. Never written back.
fn state_now(dir: &Path, id: &str, g: &Installed, spots: &[Spot]) -> saves::State {
    let mut s = saves::state(dir, id);
    // Kept from the last look at its folders; whether its plugin takes reports may have changed since.
    if let Some(p) = s.problem.as_mut().filter(|p| p.kind == "too-big-folder") {
        p.text = sync_paused(spots, g).into();
    }
    let Some(file) = saves::first_big_file(dir, id, spots, g) else { return s };
    let syncs = g.cloud == Some(true) && signed_in(dir);
    let (kind, text) = if syncs { (saves::BIG_FILE_PAUSED, file.said_paused()) } else { (saves::BIG_FILE, file.said()) };
    s.problem = Some(saves::Problem { kind: kind.into(), text, at: crate::library::now() });
    s
}

/// Games already told that their cloud saves are paused, so it's said once each time the
/// launcher runs, not before every Play.
static PAUSED_TOLD: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// True the first time it's asked about a game, false after.
fn first_time_paused(id: &str) -> bool {
    let Ok(mut told) = PAUSED_TOLD.lock() else {
        return false;
    };
    if told.iter().any(|t| t == id) {
        return false;
    }
    told.push(id.to_string());
    true
}

/// What to say after a copy when a save too big for it paused the game's sync: once each time the
/// launcher runs. Not `at_start`: when that save is the game's only one no copy ends its session, so
/// each start would say it again for a game nobody touched. Its page says it anyway.
fn big_file_to_say(dir: &Path, id: &str, g: &Installed, spots: &[Spot], at_start: bool) -> Option<String> {
    if at_start {
        return None;
    }
    let why = state_now(dir, id, g, spots).problem.filter(|p| p.kind == saves::BIG_FILE_PAUSED)?;
    first_time_paused(id).then_some(why.text)
}

/// What a game's saves are doing right now, for its page: "check", "up" or "down", then "idle".
/// The page asks saves_status for how it ended.
fn phase(app: &AppHandle, id: &str, what: &str) {
    crate::start_wait::doing(app, what);
    let _ = app.emit("save-sync", json!({"id": id, "phase": what}));
}

/// How often a save going up says how far it's got: often enough to move, not so often that the
/// page redraws for every piece.
const PROGRESS_EVERY: std::time::Duration = std::time::Duration::from_millis(250);
const PROGRESS_CHUNK: usize = 64 * 1024;

/// How much of a save has gone, 0 to 100.
fn percent(sent: usize, total: usize) -> usize {
    if total == 0 {
        return 100;
    }
    sent.min(total) * 100 / total
}

/// A save's bytes as a body that says how far it's got ("save-progress", with a percentage) a few
/// times a second, so the game's page can show it while a big save goes up. It counts what's handed
/// to the connection, so it reaches 100 a moment before the site answers.
fn progress_body(app: &AppHandle, id: &str, bytes: std::sync::Arc<Vec<u8>>) -> reqwest::Body {
    let (app, id) = (app.clone(), id.to_string());
    let total = bytes.len();
    let mut said = std::time::Instant::now();
    let chunks = (0..total).step_by(PROGRESS_CHUNK).map(move |at| {
        let end = (at + PROGRESS_CHUNK).min(total);
        let now = std::time::Instant::now();
        if end == total || now.duration_since(said) >= PROGRESS_EVERY {
            said = now;
            let _ = app.emit("save-progress", json!({"id": id, "pct": percent(end, total)}));
        }
        Ok::<_, std::io::Error>(bytes[at..end].to_vec())
    });
    reqwest::Body::wrap_stream(futures_util::stream::iter(chunks))
}

/// Says "idle" when the work it covers ends, on every way out of it (errors included).
pub(crate) struct Working {
    app: AppHandle,
    id: String,
}

impl Drop for Working {
    fn drop(&mut self) {
        phase(&self.app, &self.id, "idle");
    }
}

fn working(app: &AppHandle, id: &str, what: &str) -> Working {
    phase(app, id, what);
    Working { app: app.clone(), id: id.to_string() }
}

/// The kind of trouble behind a failed upload, as saves_status reports it.
fn problem_kind(e: &Error) -> &'static str {
    if paused() {
        return "paused";
    }
    if is_full(e) {
        return "full";
    }
    if e.to_string().starts_with("This save is too big") {
        return "too-big-copy";
    }
    if matches!(e, Error::Net(_)) {
        return "offline";
    }
    "error"
}

/// Remembers why this game's saves didn't go up, so its page can still say so after the toast is
/// gone. A conflict is kept on its own (upload sets it), not as a problem.
fn note_failure(dir: &Path, id: &str, e: &Error) {
    if e.to_string() == SYNC_CONFLICT {
        return;
    }
    let mut s = saves::state(dir, id);
    s.problem = Some(saves::Problem { kind: problem_kind(e).into(), text: e.to_string(), at: crate::library::now() });
    saves::set_state(dir, id, &s);
}

/// Puts one local copy up if the cloud hasn't changed since the last sync.
async fn upload(app: &AppHandle, id: &str, name: &str) -> Res<()> {
    let r = upload_one(app, id, name).await;
    if let Err(e) = &r {
        note_failure(&app.state::<App>().dir, id, e);
    }
    r
}

async fn upload_one(app: &AppHandle, id: &str, name: &str) -> Res<()> {
    let st = app.state::<App>();
    // One account from the note to the request: a switch meanwhile must not send this note's
    // copy with the next account's token.
    let a = load(&st.dir).ok_or_else(|| Error::Msg("Sign in first.".into()))?;
    let mut state = saves::state(&st.dir, id);
    // Signed in to another account just now: this note isn't that account's to send (the log
    // says so). The copy stays on this PC and goes up with the new account's own sync.
    if !still_signed_in_as(&st.dir, &a, id) {
        return Ok(());
    }
    let copy = saves::manifest(&copies_dir(&st, id).join(name))
        .ok_or_else(|| Error::Msg("That copy is gone.".into()))?;
    let (list, _) = cloud_list(app, id).await?;
    let Some(top) = list.first() else { return upload_copy(app, id, name, 0, &a).await };
    if top.hash == copy.hash {
        state.mark_synced(&copy.hash, top.made, &top.device);
        if state.pending.as_deref() == Some(name) {
            state.pending = None;
        }
        saves::set_state(&st.dir, id, &state);
        return Ok(());
    }
    if top.hash != state.synced_hash {
        state.conflict = Some(top.v.clone());
        saves::set_state(&st.dir, id, &state);
        return Err(Error::Msg(SYNC_CONFLICT.into()));
    }
    upload_copy(app, id, name, top.made.saturating_add(1), &a).await
}

async fn upload_copy(app: &AppHandle, id: &str, name: &str, earliest: u64, a: &Account) -> Res<()> {
    let st = app.state::<App>();
    let path = copies_dir(&st, id).join(name);
    let man = saves::manifest(&path).ok_or_else(|| Error::Msg("That copy is gone.".into()))?;
    if paused() {
        return Err(Error::Msg(PAUSED_TEXT.into()));
    }
    // On its own (not a button): full, or this copy is waiting its turn after a failed try.
    if !crate::net::forced() {
        if full_now() {
            return Err(Error::Msg(FULL_TEXT.into()));
        }
        if let Some(left) = copy_wait_left(id, name) {
            return Err(Error::Net(format!("This save goes up in {left}s (the last try didn't get through).")));
        }
    }
    let body = tokio::fs::read(&path).await?;
    // Too big to go up: it stays on this PC, and isn't tried again (the next copy is).
    if body.len() > MAX_UPLOAD {
        let why = "This save is too big for cloud saves (over 95 MB). It's kept on this PC.";
        let mut s = saves::state(&st.dir, id);
        if s.pending.as_deref() == Some(name) {
            s.pending = None;
        }
        // Kept here, not only said in a toast: with nothing queued, the game's page would
        // otherwise show this copy as waiting to go up for good.
        s.problem = Some(saves::Problem { kind: "too-big-copy".into(), text: why.into(), at: crate::library::now() });
        saves::set_state(&st.dir, id, &s);
        crate::trail::note(format!("Cloud saves: {id}'s copy is {} MB, too big to send", body.len() / (1024 * 1024)));
        return Err(Error::Msg(why.into()));
    }
    let made_at = man.made.max(earliest);
    let (made, played) = (made_at.to_string(), man.played.to_string());
    let size = body.len() as u64;
    let body = std::sync::Arc::new(body);
    // Straight to cloud storage when the site offers it; through the site (save-put) when it
    // doesn't, or when that way didn't work this time.
    match upload_direct(app, id, name, &man, made_at, size, &body).await {
        Direct::Done => return after_upload(app, &st, a, id, name, &man, made_at),
        Direct::Failed(e) => return Err(e),
        Direct::UseSite => {}
    }
    let url = api();
    // Built twice: the body is a stream, read once, and the spare is for sending it again with
    // ECH (ech.rs). The length is set so it goes up whole, not in chunks the site has to join.
    let put = || {
        st.http
            .put(&url)
            .query(&[("a", "save-put"), ("game", &cloud_id(&st, id)), ("hash", &man.hash), ("made", &made), ("played", &played), ("device", &man.device)])
            .bearer_auth(&a.token).header("X-RL-Token", a.token.as_str())
            .header("Content-Type", "application/zip")
            .header("Content-Length", size)
            .body(progress_body(app, id, body.clone()))
            .timeout(std::time::Duration::from_secs(300))
    };
    // The site resting for saves: not a try of this copy, so its own clock isn't moved.
    if !crate::net::forced() && crate::net::resting(&save_url("save-put"), true) {
        return Err(Error::Net("Can't reach recomplauncher.com right now.".into()));
    }
    let _working = working(app, id, "up");
    let r = match crate::net::send_with_spare(put(), put(), &save_url("save-put"), true).await {
        Ok(r) => r,
        Err(e) => {
            copy_failed(id, name, if matches!(e, Error::Net(_)) { "no answer, cut off or too slow" } else { "error" });
            return Err(e);
        }
    };
    let code = r.status().as_u16();
    if let Err(e) = answer(app, r, &save_url("save-put")).await {
        if code == 413 || is_full(&e) {
            set_full(size);
            crate::trail::note(format!("Cloud saves: upload of {id} failed (cloud saves full), no uploads until there's room"));
            return Err(Error::Msg(FULL_TEXT.into()));
        }
        // Cut off on the way (the site says it didn't arrive whole), or the site busy (52x):
        // tried again later, on this copy's own clock.
        if code == 400 || matches!(e, Error::Net(_)) {
            copy_failed(id, name, &format!("{code}"));
        }
        return Err(e);
    }
    after_upload(app, &st, a, id, name, &man, made_at)
}

/// A copy is in the cloud: marked as synced, and no longer waiting to go up.
fn after_upload(_app: &AppHandle, st: &State<'_, App>, a: &Account, id: &str, name: &str, man: &saves::Manifest, made_at: u64) -> Res<()> {
    copy_went_up(id, name);
    if !still_signed_in_as(&st.dir, a, id) {
        return Ok(());
    }
    let mut s = saves::state(&st.dir, id);
    s.mark_synced(&man.hash, made_at, &man.device);
    // The copy waiting is this one or an older one: what's in the cloud now is newer, so it
    // doesn't go up after it.
    if s.pending.as_deref().map(|p| p == name || copy_time(p) <= copy_time(name)).unwrap_or(false) {
        s.pending = None;
    }
    saves::set_state(&st.dir, id, &s);
    Ok(())
}

/// How a copy went straight to cloud storage.
enum Direct {
    /// It's there, checked by the site (or the site already had the same saves).
    Done,
    /// It didn't go, for a reason sending it through the site wouldn't change (full, paused, offline).
    Failed(Error),
    /// Send it through the site (save-put) instead: an older site, cloud storage off there, or the
    /// direct way failed this time.
    UseSite,
}

/// Cloud storage itself turned a copy down or couldn't be reached: copies go through the site
/// until the launcher starts again, so one isn't tried twice every time.
static DIRECT_OFF: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Long enough for the site to read a copy back from cloud storage and check it.
const DONE_WAIT: std::time::Duration = std::time::Duration::from_secs(120);

/// A copy straight to cloud storage: the site gives a short-lived link for exactly this size
/// (save-start), the copy goes up to it, then the site reads it back and checks it (save-done).
/// Slow uploads then never hold the site's own connections.
async fn upload_direct(app: &AppHandle, id: &str, name: &str, man: &saves::Manifest, made_at: u64, size: u64, body: &std::sync::Arc<Vec<u8>>) -> Direct {
    use sha2::Digest;
    if DIRECT_OFF.load(std::sync::atomic::Ordering::Relaxed) {
        return Direct::UseSite;
    }
    let st = app.state::<App>();
    if !crate::net::forced() && crate::net::resting(&save_url("save-start"), true) {
        return Direct::Failed(Error::Net("Can't reach recomplauncher.com right now.".into()));
    }
    let zsha = hex::encode(sha2::Sha256::digest(body.as_slice()));
    let ask = json!({"game": cloud_id(&st, id), "hash": man.hash, "zsha": zsha, "size": size, "made": made_at, "played": man.played, "device": man.device});
    let start = match post(app, "save-start", ask, true).await {
        Ok(v) => v,
        Err(e) if is_full(&e) => {
            set_full(size);
            crate::trail::note(format!("Cloud saves: upload of {id} failed (cloud saves full), no uploads until there's room"));
            return Direct::Failed(Error::Msg(FULL_TEXT.into()));
        }
        Err(e) if paused() || matches!(e, Error::Net(_)) => {
            if matches!(e, Error::Net(_)) {
                copy_failed(id, name, "no answer to save-start");
            }
            return Direct::Failed(e);
        }
        // An older site ("Unknown request."), or anything else it says: the old way.
        Err(_) => return Direct::UseSite,
    };
    if start.get("same").and_then(Value::as_bool) == Some(true) {
        return Direct::Done;
    }
    let (Some(link), Some(up)) = (start.get("url").and_then(Value::as_str), start.get("up").and_then(Value::as_str)) else {
        return Direct::UseSite;
    };
    if start.get("direct").and_then(Value::as_bool) != Some(true) {
        return Direct::UseSite;
    }
    let _working = working(app, id, "up");
    let mut put = st.http.put(link).header("Content-Length", size).body(progress_body(app, id, body.clone())).timeout(std::time::Duration::from_secs(300));
    for (k, v) in start.get("headers").and_then(Value::as_object).into_iter().flatten() {
        if let Some(v) = v.as_str() {
            put = put.header(k.as_str(), v);
        }
    }
    match put.send().await {
        Ok(r) if r.status().is_success() => {}
        Ok(r) => {
            DIRECT_OFF.store(true, std::sync::atomic::Ordering::Relaxed);
            crate::trail::note(format!("Cloud saves: cloud storage turned {id}'s copy down ({}), sending through the site instead", r.status().as_u16()));
            return Direct::UseSite;
        }
        Err(e) => {
            DIRECT_OFF.store(true, std::sync::atomic::Ordering::Relaxed);
            crate::trail::note(format!("Cloud saves: cloud storage not reached for {id} ({}), sending through the site instead", if e.is_timeout() { "too slow" } else { "no connection" }));
            return Direct::UseSite;
        }
    }
    let url = api();
    let Some(a) = load(&st.dir) else {
        return Direct::Failed(Error::Msg("Sign in first.".into()));
    };
    let done = st.http.post(&url).query(&[("a", "save-done")]).json(&json!({"up": up})).bearer_auth(&a.token).header("X-RL-Token", a.token.as_str()).timeout(DONE_WAIT);
    let r = match crate::net::send(done, &save_url("save-done"), true).await {
        Ok(r) => r,
        Err(e) => {
            copy_failed(id, name, "no answer to save-done");
            return Direct::Failed(e);
        }
    };
    let code = r.status().as_u16();
    match answer(app, r, &save_url("save-done")).await {
        Ok(_) => Direct::Done,
        Err(e) => {
            if code == 413 || is_full(&e) {
                set_full(size);
                crate::trail::note(format!("Cloud saves: upload of {id} failed (cloud saves full), no uploads until there's room"));
                return Direct::Failed(Error::Msg(FULL_TEXT.into()));
            }
            // Didn't arrive whole, gone, or the site busy: tried again later, on this copy's own clock.
            if code == 400 || code == 404 || matches!(e, Error::Net(_)) {
                copy_failed(id, name, &format!("save-done {code}"));
            }
            Direct::Failed(e)
        }
    }
}

/// When a local copy was made, from its name ("<time>.zip").
fn copy_time(name: &str) -> u64 {
    name.strip_suffix(".zip").and_then(|n| n.parse().ok()).unwrap_or(0)
}

/// Select a retry only after earlier backups/restores finish, and keep them excluded until the
/// caller finishes uploading it. A restore may have cancelled the queue while this was waiting.
async fn pending_copy(dir: &Path, id: &str, library: &Mutex<crate::library::Library>) -> (tokio::sync::MutexGuard<'static, ()>, Option<String>) {
    let guard = BUSY.lock().await;
    // The game may have been removed or had cloud saves turned off while this retry waited.
    // One game of several keeps its copies under its full id, with the recomp's cloud setting.
    let enabled = {
        let l = library.lock().unwrap();
        let g = l.installed.get(id).or_else(|| crate::games::split(id).and_then(|(r, _)| l.installed.get(r)));
        g.map(|g| g.cloud_on(&l.settings.ui)).unwrap_or(false)
    };
    let pending = if enabled { saves::state(dir, id).pending } else { None };
    (guard, pending)
}

/// The ids an installed recomp's save copies are kept under: its own, and the full id of each of
/// its games that keeps its own saves (one recomp with several games in it).
pub(crate) fn save_ids(st: &App, g: &Installed) -> Vec<String> {
    let games = crate::games_of(st, &g.id, g);
    let own = games.iter().filter(|game| game.has_own_saves()).map(|game| crate::games::full(&g.id, &game.id));
    std::iter::once(g.id.clone()).chain(own).collect()
}

/// What the release of a pack says of its games' saves on its own page: "all" when every game keeps
/// its own, so the release has no folder to pick, "some" when only some do. "" for anything else: no
/// game keeps its own, one game of the pack, one game in several editions (its page goes by the
/// edition played). Not on a phone: its save places are
/// the Android build's (spots_of).
fn games_with_saves(st: &App, id: &str, g: &Installed) -> &'static str {
    if cfg!(target_os = "android") || id != g.id {
        return "";
    }
    let all = crate::games_of(st, id, g);
    if !crate::games::is_pack(&all) {
        return "";
    }
    match all.iter().filter(|x| x.has_own_saves()).count() {
        0 => "",
        n if n == all.len() => "all",
        _ => "some",
    }
}

fn pending_ids(st: &App) -> Vec<String> {
    let installed: Vec<Installed> = {
        let l = st.lib.lock().unwrap();
        l.installed.values().filter(|g| g.cloud_on(&l.settings.ui)).cloned().collect()
    };
    let mut ids: Vec<String> = installed.iter().flat_map(|g| save_ids(st, g)).collect();
    ids.sort();
    ids.dedup();
    ids
}

/// Copies that didn't get up before (offline, or not signed in yet), one after another. Any that
/// still don't make it are tried again once the site can be asked again (see net.rs).
pub async fn upload_pending(app: &AppHandle) {
    let st = app.state::<App>();
    let forced = crate::net::forced();
    if !signed_in(&st.dir) || (!forced && (crate::net::resting(&save_url("save-put"), false) || full_now())) || paused() {
        return;
    }
    let ids = pending_ids(&st);
    let mut no_answer = false;
    for id in ids {
        let (_busy, pending) = pending_copy(&st.dir, &id, &st.lib).await;
        if let Some(name) = pending {
            // Waiting its turn after a failed try: the others still go, and it's tried on its clock.
            if !forced && copy_wait_left(&id, &name).is_some() {
                no_answer = true;
                continue;
            }
            match upload(app, &id, &name).await {
                Ok(()) => {}
                // Paused on the site: the rest wait for the next start.
                Err(_) if paused() => break,
                // Full: none of them go until there's room.
                Err(e) if is_full(&e) => break,
                // The site isn't answering for saves at all: the rest wait, and go when it does.
                Err(Error::Net(_)) if crate::net::resting(&save_url("save-put"), false) => {
                    no_answer = true;
                    break;
                }
                // This copy didn't get through (cut off, too slow, not whole): it's tried again on
                // its own clock, and the others still go.
                Err(_) if copy_wait_left(&id, &name).is_some() => {
                    no_answer = true;
                    continue;
                }
                // Refused for this one (the copy is gone, say): it waits for the next launch.
                Err(_) => continue,
            }
        }
    }
    if no_answer {
        retry_pending_later(app);
    } else {
        RETRIES.store(0, std::sync::atomic::Ordering::SeqCst);
    }
}

static RETRY_PLANNED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static RETRIES: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// Pending copies tried again once the site can be asked again, later each time (30 seconds,
/// doubling up to an hour, plus a random part); only after the site didn't answer.
fn retry_pending_later(app: &AppHandle) {
    if RETRY_PLANNED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let n = RETRIES.fetch_add(1, std::sync::atomic::Ordering::SeqCst).min(7);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // The site's own rest, or the soonest a copy that failed may be tried again.
        let wait = crate::net::wait_left(&save_url("save-put")).max(next_copy_try().unwrap_or((30u64 << n).min(3600)));
        crate::trail::note(format!("Cloud saves: waiting uploads tried again in {wait}s"));
        crate::clock::wait(crate::net::spread(wait, 0.3)).await;
        RETRY_PLANNED.store(false, std::sync::atomic::Ordering::SeqCst);
        if paused() {
            return;
        }
        Box::pin(upload_pending(&app)).await;
    });
}

/// A copy of the saves as they are now, if anything changed, and those saves. A copy that isn't whole
/// stays on this PC (saves::Copy::whole). For a place too big to look through the game's page says so.
async fn copy_now(st: &App, id: &str, g: &Installed, spots: &[saves::Spot]) -> Res<(Option<saves::Copy>, saves::Current)> {
    let (dir, id, g, spots) = (st.dir.clone(), id.to_string(), g.clone(), spots.to_vec());
    let syncs = g.cloud == Some(true) && signed_in(&st.dir);
    blocking(move || {
        let now = saves::current(&dir, &id, &spots, &g);
        if syncs {
            note_folders(&dir, &id, &g, &spots, &now.3);
        }
        let copy = saves::backup_current(&dir, &id, &spots, &g, &now, &[])?;
        Ok((copy, now))
    }).await?
}

/// After a session (and from "Back up now"): a new copy if anything changed, sent up when cloud
/// saves are on. Returns the new copy, if there is one.
pub async fn after_session(app: &AppHandle, id: &str) -> Res<Option<saves::Copy>> {
    copy_and_send(app, id, false).await
}

/// `at_start`: a session finished when the launcher starts (finish_open_sessions).
async fn copy_and_send(app: &AppHandle, id: &str, at_start: bool) -> Res<Option<saves::Copy>> {
    let _busy = busy().await?;
    let st = app.state::<App>();
    folder_free(&st, id)?;
    let g = game(&st, id)?;
    let spots = spots_of(&st, id, &g);
    // Without access the session stays open, and is finished once access is given.
    reach(&spots, &g).await?;
    // The copy ends the session's wait (saves::backup); one that fails to go up is kept as pending.
    let copied = copy_now(&st, id, &g, &spots).await;
    note_copy(&st.dir, id, &g, copied.as_ref().err());
    // Before the error below: there's no copy at all when that save is the game's only one.
    let (dir, id2, g2, spots2) = (st.dir.clone(), id.to_string(), g.clone(), spots.clone());
    if let Some(why) = blocking(move || big_file_to_say(&dir, &id2, &g2, &spots2, at_start)).await? {
        let _ = app.emit("toast", why);
    }
    let (copy, (_, _, _, too_big)) = copied?;
    if g.cloud == Some(true) && signed_in(&st.dir) {
        let folder = too_big.iter().any(|l| l.file.is_none());
        if folder && first_time_paused(id) {
            let _ = app.emit("toast", sync_paused(&spots, &g));
        }
        if let Some(l) = newest_unsent(&st.dir, id, &g) {
            if let Err(e) = upload(app, id, &l.name).await {
                let too_big = e.to_string().starts_with("This save is too big");
                if !too_big {
                    let mut s = saves::state(&st.dir, id);
                    s.pending = Some(l.name.clone());
                    saves::set_state(&st.dir, id, &s);
                }
                if matches!(e, Error::Net(_)) && !paused() {
                    retry_pending_later(app);
                }
                // Paused: said once each time the launcher runs, not after every game.
                static TOLD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
                if e.to_string() == SYNC_CONFLICT {
                    let _ = app.emit("toast", format!("{}: {SYNC_CONFLICT}", g.name));
                } else if too_big {
                    let _ = app.emit("toast", format!("{}: {e}", g.name));
                } else if is_full(&e) {
                    if !FULL_TOLD.swap(true, std::sync::atomic::Ordering::Relaxed) {
                        let _ = app.emit("toast", e.to_string());
                    }
                } else if matches!(e, Error::Net(_)) && e.to_string().starts_with("This save goes up in") {
                    // Waiting its turn after a failed try: nothing new to say.
                } else if !paused() || !TOLD.swap(true, std::sync::atomic::Ordering::Relaxed) {
                    let _ = app.emit("toast", format!("Your save for {} is backed up on this PC. It goes to the cloud next time: {e}", g.name));
                }
            }
        }
    }
    Ok(copy)
}

/// The copy after a session couldn't be written. A fixed text, so the window can translate it.
const NOT_COPIED: &str = "Your save couldn't be copied after you played, so it didn't go to the cloud. Check that the drive its copies go on has room and can be written to (Open Backups shows where they are), then try again.";

/// A copy that couldn't be written is kept as the game's problem: its page says why instead of
/// "Waiting to upload" for good: a drive that's full or read-only, or a Backup Folder the player
/// picked that can't be written to. The next copy that's made clears it.
fn note_copy(dir: &Path, id: &str, g: &Installed, failed: Option<&Error>) {
    let mut s = saves::state(dir, id);
    let was = s.problem.as_ref().is_some_and(|p| p.kind == "copy");
    match failed {
        Some(Error::Io(e)) => {
            crate::trail::note(format!("Saves: {id}'s copy after playing wasn't made (copies go in {}): {e}", saves::dir_of(dir, id, g).display()));
            s.problem = Some(saves::Problem { kind: "copy".into(), text: NOT_COPIED.into(), at: crate::library::now() });
        }
        None if was => s.problem = None,
        _ => return,
    }
    saves::set_state(dir, id, &s);
}

/// When this PC's save was made, for the "which save?" choice: the time of the first copy holding
/// it (the same save is copied again before a restore or a cloud save replaces it). The files'
/// own time is only the fallback: restoring a copy writes them anew, which made an older save look
/// newer than the cloud's.
fn local_save_time(copies: &[saves::Copy], hash: &str, files_time: u64) -> u64 {
    copies.iter().filter(|c| c.hash == hash).map(|c| c.when).min().unwrap_or(files_time)
}

/// Marks a game's session as started (true) or its save as copied after it (false). A session
/// still marked when the launcher starts is finished then (finish_open_sessions).
pub(crate) fn set_after_play(dir: &Path, id: &str, open: bool) {
    let mut s = saves::state(dir, id);
    if s.after_play == open {
        return;
    }
    s.after_play = open;
    saves::set_state(dir, id, &s);
}

/// The step after a game closes, from its end to its save copied (and sent): the status above
/// Play keeps saying "Syncs after you play" until then, instead of an "Up to date" that the
/// session's save may already have made untrue. Ends (idle) on every way out.
pub(crate) fn after_play_step(app: &AppHandle, id: &str) -> AfterPlay {
    AfterPlay { _status: working(app, id, "after"), _step: AfterStep::begin() }
}

/// Both end when it's dropped: the status, and what `settled` waits for.
pub(crate) struct AfterPlay {
    _status: Working,
    _step: AfterStep,
}

/// Sessions the launcher didn't see to the end (it closed or crashed while a game ran, or before
/// the copy after it was made): their saves are copied and sent now. A game that's running again
/// is left to its own session.
pub(crate) async fn finish_open_sessions(app: &AppHandle) {
    let st = app.state::<App>();
    for id in open_sessions(&st.dir.join("saves")) {
        // A game being uninstalled: its session stays open until the folder is gone or kept.
        if crate::save_in_play(&st, &id) || crate::uninstalling(&st, &id) || game(&st, &id).is_err() {
            continue;
        }
        let _step = after_play_step(app, &id);
        match copy_and_send(app, &id, true).await {
            Ok(Some(_)) => {
                let _ = app.emit("saves", json!({"id": id}));
            }
            Ok(None) => {}
            Err(e) => eprintln!("Save copy for {id} after an unfinished session: {e}"),
        }
    }
}

/// The games whose sync notes still mark a session open, by their folders under `saves`.
fn open_sessions(saves_dir: &Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(saves_dir) else { return vec![] };
    let app_dir = saves_dir.parent().unwrap_or(saves_dir);
    rd.flatten()
        .filter_map(|e| e.file_name().to_str().map(String::from))
        .filter(|id| saves::state(app_dir, id).after_play)
        .collect()
}

/// How long a cloud save's download may take.
const DOWNLOAD_WAIT: std::time::Duration = std::time::Duration::from_secs(300);

/// The time left until `by` (a pack's other game before Play), else `wait`.
fn left_until(by: Option<std::time::Instant>, wait: std::time::Duration) -> std::time::Duration {
    by.map_or(wait, |by| by.saturating_duration_since(std::time::Instant::now()))
}

/// A request that has to be answered by `by`, when there is one: None when it wasn't. Safe to cut
/// short: it only reads.
async fn within<T>(by: Option<std::time::Instant>, f: impl std::future::Future<Output = T>) -> Option<T> {
    let Some(by) = by else { return Some(f.await) };
    let left = by.saturating_duration_since(std::time::Instant::now());
    tokio::time::timeout(left, f).await.ok()
}

/// How long Play waits for a site that hasn't been answering (net::silent). Not nothing: the
/// Offline mark can stay for five minutes after the site is back, and a start that didn't ask would
/// miss a newer save from another PC. A site that's back answers in time on nearly every connection.
const SILENT_WAIT: std::time::Duration = std::time::Duration::from_secs(3);

/// `SILENT_WAIT`, or None for a recomp with several games: Play then waits as long as ever, for the
/// recomp and for any one of them. Its own menu can start the others too, and their saves are only
/// looked at when the site answers about the one pressed (`pull_pack_saves`).
fn silent_wait(st: &App, id: &str, g: &Installed) -> Option<std::time::Duration> {
    let games = crate::games_of(st, &crate::recomp_of(st, id), g);
    games.is_empty().then_some(SILENT_WAIT)
}

/// The site's answer about a game's saves. None: not in time. `by`: when it has to be there, if
/// whoever asks can't wait for all of it. `silent`: how long Play waits instead when the site hasn't
/// been answering (`silent_wait`). `saves_here`: whether this PC has saves of the game (`has_saves`).
/// If not, the cloud's may be the only one, so Play waits as long as for any other answer: starting
/// over could send the new save up over it.
async fn waited_for<T: Send + 'static>(
    by: Option<std::time::Instant>,
    silent: Option<std::time::Duration>,
    ask: impl std::future::Future<Output = T> + Send + 'static,
    saves_here: impl std::future::Future<Output = bool>,
) -> Option<T> {
    let Some(wait) = silent else { return within(by, ask).await };
    // On its own, so an answer that comes after the game started still ends Offline.
    let answer = tokio::spawn(ask);
    let waited_enough = async {
        tokio::time::sleep(wait).await;
        saves_here.await
    };
    tokio::select! {
        said = answer => said.ok(),
        true = waited_enough => None,
    }
}

/// Whether this PC surely has saves of the game now. Behind a save door that isn't known: what's
/// here is the launcher's copy from the last look, and the game's storage may be cleared since. The
/// copy isn't brought up to date for this: when the site answers meanwhile, `reach` does that, and
/// two at once would write the same files.
fn has_saves(app_dir: &Path, id: &str, spots: &[Spot], g: &Installed) -> bool {
    let behind_a_door = spots.iter().any(|s| crate::door::is_door(&s.template));
    !behind_a_door && (!saves::collect(spots, g).is_empty() || saves::first_big_file(app_dir, id, spots, g).is_some())
}

/// Gets a cloud copy and puts it in place (what's there now is kept as a local copy first).
/// `checked`: the checksum of the saves the caller looked at before deciding. Then the copy goes
/// in only over those saves, not over ones made while it downloaded. None: the player picked
/// this cloud save themselves, over whatever is there. `picked`: the player chose it, so it goes in
/// even when it was made from the launcher's own copies. `newest`: the cloud's newest copy, which
/// is `c` itself unless the player picked an older one.
async fn take_cloud(app: &AppHandle, id: &str, c: &CloudCopy, newest: &CloudCopy, checked: Option<&str>, picked: bool, by: Option<std::time::Instant>) -> Res<usize> {
    let st = app.state::<App>();
    let a = load(&st.dir).ok_or_else(|| Error::Msg("Sign in first.".into()))?;
    let _working = working(app, id, "down");
    let url = api();
    let req = st
        .http
        .get(&url)
        .query(&[("a", "save-get"), ("game", &cloud_id(&st, id)), ("v", &c.v)])
        .bearer_auth(&a.token).header("X-RL-Token", a.token.as_str())
        .timeout(left_until(by, DOWNLOAD_WAIT));
    // The whole read, retries and all, keeps to `by`: nothing is written until it's done.
    let fetch = async {
        let r = crate::net::send(req, &save_url("save-get"), true).await?;
        if r.status().as_u16() != 200 {
            answer(app, r, &save_url("save-get")).await?;
            return Err(Error::Msg("That cloud save couldn't be downloaded.".into()));
        }
        r.bytes().await.map_err(net)
    };
    let Some(fetched) = within(by, fetch).await else {
        return Err(Error::Msg("That cloud save couldn't be downloaded.".into()));
    };
    let bytes = fetched?;
    let g = game(&st, id)?;
    // Checked after the download too: a big save takes a while, and the game can be opened
    // from its folder meanwhile.
    if let Some(program) = open_outside(id, &g).await? {
        return Err(still_open(&program));
    }
    let _writing = Writing::begin();
    let _doing = crate::unfinished::doing(crate::unfinished::Kind::Save, id);
    let spots = spots_of(&st, id, &g);
    reach(&spots, &g).await?;
    let (dir, id2, v) = (st.dir.clone(), id.to_string(), c.v.clone());
    let checked = checked.map(String::from);
    let n = blocking(move || put_in_place(&dir, &id2, &v, &bytes, &spots, &g, checked.as_deref(), picked)).await??;
    let mut s = saves::state(&st.dir, id);
    // The save is in place either way; only the new account's notes must not claim it as synced.
    if !still_signed_in_as(&st.dir, &a, id) {
        s.last_hash = c.hash.clone();
        saves::set_state(&st.dir, id, &s);
        return Ok(n);
    }
    note_taken(&mut s, c, newest);
    saves::set_state(&st.dir, id, &s);
    Ok(n)
}

/// The downloaded cloud copy `v` put where the game saves (see `take_cloud` for `checked` and
/// `picked`). It waits in the launcher's cache, never with the copies: those can be inside a save
/// place, and the download would then look like a save that changed.
#[allow(clippy::too_many_arguments)]
fn put_in_place(app_dir: &Path, id: &str, v: &str, bytes: &[u8], spots: &[Spot], g: &Installed, checked: Option<&str>, picked: bool) -> Res<usize> {
    let d = app_dir.join("cache");
    let not_kept = |path: &Path, e: std::io::Error| Error::Msg(format!("{CLOUD_NOT_KEPT}\n{}: {e}", path.display()));
    std::fs::create_dir_all(&d).map_err(|e| not_kept(&d, e))?;
    let file = d.join(format!("cloud-{}.download", v.chars().filter(|x| x.is_ascii_alphanumeric()).collect::<String>()));
    std::fs::write(&file, bytes).map_err(|e| not_kept(&file, e))?;
    let put = match checked {
        _ if !picked && saves::made_from_copies(&file, app_dir, g) => Err(Error::Msg(saves::FROM_COPIES.into())),
        Some(hash) => saves::restore_if_unchanged(app_dir, id, &file, spots, g, hash),
        None => saves::restore(app_dir, id, &file, spots, g),
    };
    let _ = std::fs::remove_file(&file);
    put
}

/// What this PC's note says once a cloud copy is in place. Only the newest one makes this PC and
/// the cloud agree. An older one was picked on purpose (Saves > Restore) and is a change here,
/// like one of this PC's own copies (`put_back`): noted as synced with it, Play would put the
/// newest back over it, and noted as synced with the newest, a save the player may never have
/// seen would be replaced by the next upload.
fn note_taken(s: &mut saves::State, taken: &CloudCopy, newest: &CloudCopy) {
    s.put_back(&taken.hash);
    if taken.hash == newest.hash {
        s.mark_synced(&newest.hash, newest.made, &newest.device);
    }
}

/// The cloud save that Play puts in place by itself: another PC saved after this one, and nothing
/// changed here since they last agreed. The Saves tab marks it, so a player doesn't take its
/// Restore button for a step they have to do on every PC. Judged from the last copy made here
/// (the one the tab calls "In the game now"), by the same rule Play uses on the live files.
fn incoming<'a>(s: &saves::State, list: &'a [CloudCopy]) -> Option<&'a CloudCopy> {
    // Anything but settled (both changed and Play asks, a copy waiting to go up, a session not
    // copied yet, a save folder too big to read) and Play won't just bring it in.
    let settled = matches!(s.sync_state(true, true), "up-to-date" | "none");
    if !settled {
        return None;
    }
    let top = list.first()?;
    if top.hash == s.not_saves {
        return None;
    }
    should_restore(&s.last_hash, &s.synced_hash, &top.hash, false).then_some(top)
}

/// Whether the cloud copy can be put in place without replacing locally changed saves.
fn should_restore(local: &str, synced: &str, cloud: &str, empty: bool) -> bool {
    if cloud == local {
        return false;
    }
    let local_changed = !local.is_empty() && local != synced;
    let cloud_changed = cloud != synced;
    // A reset/reinstall can remove the saves while the last synced hash is still remembered.
    // The cloud copy is needed then even if nobody has played on another PC since that sync.
    empty || (cloud_changed && !local_changed)
}

/// Saves are never read from or written into a folder that's being deleted: the copy would be
/// half there, and a cloud save put back would land in a folder about to go.
fn folder_free(st: &App, id: &str) -> Res<()> {
    if crate::uninstalling(st, id) {
        return Err(Error::Msg(crate::UNINSTALLING.into()));
    }
    Ok(())
}

pub(crate) fn reserve_sync(st: &App, id: &str) -> Res<crate::Starting> {
    folder_free(st, id)?;
    let install = crate::recomp_of(st, id);
    let mut starting = crate::STARTING.lock().unwrap();
    if let Some(why) = crate::in_use(st, id, &install, &starting) {
        return Err(Error::Msg(why.into()));
    }
    starting.push(install.clone());
    Ok(crate::Starting(install))
}

/// Upload the checked live save, even if a different save is still in the backup history.
async fn upload_current(app: &AppHandle, id: &str, g: Installed, spots: Vec<Spot>, hash: String, after: u64) -> Res<()> {
    let dir = app.state::<App>().dir.clone();
    let id2 = id.to_string();
    let copy = blocking(move || {
        saves::backup(&dir, &id2, &spots, &g)?;
        saves::list(&dir, &id2, &g).into_iter().next().filter(|c| c.hash == hash && c.whole)
            .ok_or_else(|| Error::Msg("The saves changed. Try syncing again.".into()))
    }).await??;
    // A player can choose a save that was backed up before the current cloud copy.
    let a = load(&app.state::<App>().dir).ok_or_else(|| Error::Msg("Sign in first.".into()))?;
    let r = upload_copy(app, id, &copy.name, after.saturating_add(1), &a).await;
    if let Err(e) = &r {
        note_failure(&app.state::<App>().dir, id, e);
    }
    r
}

/// A save place too big to look through stops this game's sync: kept so its page says so on
/// every launch, not only in the once-per-launch toast. Cleared by the first check that finds
/// every place readable again.
fn note_folders(dir: &Path, id: &str, g: &Installed, spots: &[saves::Spot], too_big: &[saves::LeftOut]) {
    let folder = too_big.iter().any(|l| l.file.is_none());
    note_folder_too_big(dir, id, folder.then(|| sync_paused(spots, g).into()));
}

fn note_folder_too_big(dir: &Path, id: &str, why: Option<String>) {
    let mut s = saves::state(dir, id);
    let was = s.problem.as_ref().is_some_and(|p| p.kind == "too-big-folder");
    if why.is_none() && !was {
        return;
    }
    s.problem = why.map(|text| saves::Problem { kind: "too-big-folder".into(), text, at: crate::library::now() });
    saves::set_state(dir, id, &s);
}

/// Before Play: what to do about the cloud.
/// "play": go ahead. "restored": a newer save from another PC was put in place. "conflict": both
/// changed, the player picks (`local` and `cloud` say what each is). "offline": couldn't check.
#[tauri::command]
pub async fn saves_check(app: AppHandle, id: String, manual: Option<bool>) -> Res<Value> {
    if manual == Some(true) {
        return crate::net::now(check_saves(app, id, Check::Manual)).await;
    }
    check_saves(app, id, Check::Play).await
}

/// Before Play, for a game of the pack other than the one pressed (its release's menu picks the
/// game): its newer cloud save is put in place only when this PC's hasn't changed since the last
/// sync, so nothing needs asking. True when it came down. Saves changed on both sides are left to
/// the copy after the session, which won't send them up over the cloud's. It waits
/// for the cloud's lock only until `by`, and no download begins after it.
pub(crate) async fn pull_if_clean(app: &AppHandle, id: &str, by: std::time::Instant) -> bool {
    match check_saves(app.clone(), id.to_string(), Check::Clean(by)).await {
        Ok(v) => v["action"] == "restored",
        Err(e) => {
            crate::trail::note(format!("Cloud saves: {id}'s cloud save wasn't looked at before Play: {}", e.to_string().replace('\n', " ")));
            false
        }
    }
}

/// Who asks check_saves: Play for the game pressed, Sync Now, or Play for a pack's other games
/// (with the time Play waits for them until).
#[derive(PartialEq)]
enum Check {
    Play,
    Manual,
    Clean(std::time::Instant),
}

async fn check_saves(app: AppHandle, id: String, how: Check) -> Res<Value> {
    let manual = how == Check::Manual;
    let clean_by = match how {
        Check::Clean(by) => Some(by),
        _ => None,
    };
    let st = app.state::<App>();
    let g = game(&st, &id)?;
    if g.cloud != Some(true) || !signed_in(&st.dir) {
        if manual {
            return Err(Error::Msg("Turn on cloud saves for this game first.".into()));
        }
        return Ok(json!({"action": "play"}));
    }
    // A pack's other game waits for the lock only as long as Play waits for it.
    let _busy = busy_for(left_until(clean_by, BUSY_WAIT)).await?;
    let _reserved = reserve_sync(&st, &id)?;
    let _working = working(&app, &id, "check");
    let ask = {
        let (app, id) = (app.clone(), id.clone());
        async move { cloud_list(&app, &id).await }
    };
    let saves_here = async {
        let (dir, id, spots, g) = (st.dir.clone(), id.clone(), spots_of(&st, &id, &g), g.clone());
        blocking(move || has_saves(&dir, &id, &spots, &g)).await.unwrap_or(false)
    };
    let hurry = how == Check::Play && crate::net::silent();
    let silent = if hurry { silent_wait(&st, &id, &g) } else { None };
    let Some(listed) = waited_for(clean_by, silent, ask, saves_here).await else {
        crate::trail::note(format!("Cloud saves: {id}'s cloud save wasn't looked at before Play: the site didn't answer in time"));
        return Ok(json!({"action": "offline"}));
    };
    let (list, _) = match listed {
        Ok(x) => x,
        Err(Error::Net(_)) => return Ok(json!({"action": "offline"})),
        Err(e) => return Err(e),
    };
    let top = list.first();
    if !manual && top.is_none() {
        return Ok(json!({"action": "play"}));
    }
    let spots = spots_of(&st, &id, &g);
    // Android before All files access: the game plays with what's on the phone, and the player is
    // told why nothing came down. Nothing about the sync changes.
    if let Err(e) = reach(&spots, &g).await {
        if manual {
            return Err(e);
        }
        return Ok(json!({"action": "no-access"}));
    }
    // Not knowing where it saves isn't the same as having no saves: a cloud copy put in place now
    // could land beside the real ones, or over them. Nothing syncs until the player picks a folder.
    if spots.is_empty() {
        if manual {
            return Err(Error::Msg(SAVES_UNKNOWN.into()));
        }
        return Ok(json!({"action": "play"}));
    }
    let (dir, id2, g2, spots2) = (st.dir.clone(), id.clone(), g.clone(), spots.clone());
    let (entries, infos, local, too_big) = blocking(move || saves::current(&dir, &id2, &spots2, &g2)).await?;
    if entries.len() != infos.len() {
        return Err(Error::Msg("Some save files couldn't be read. Try syncing again.".into()));
    }
    // A save place was too big to look through, so what this PC has there is unknown, not missing.
    // A cloud copy put in place now could be older than the saves there and replace them. That
    // holds even when other places had saves: the copy writes into every place it holds.
    note_folders(&st.dir, &id, &g, &spots, &too_big);
    if !too_big.is_empty() {
        if manual {
            return Err(saves::too_big_error(&g, &spots, &too_big));
        }
        // Said only for the game pressed: a pack's other game wasn't asked for.
        if clean_by.is_some() {
            crate::trail::note(format!("Cloud saves: {id}'s cloud save wasn't looked at before Play: a save place or a save is too big"));
        } else if first_time_paused(&id) {
            let _ = app.emit("toast", why_paused(&spots, &g, &too_big));
        }
        return Ok(json!({"action": "play"}));
    }
    let s = saves::state(&st.dir, &id);
    let Some(top) = top else {
        if local.is_empty() {
            return Ok(json!({"action": "play"}));
        }
        upload_current(&app, &id, g, spots, local, 0).await?;
        return Ok(json!({"action": "uploaded"}));
    };
    if top.hash == local {
        // Already the same: a conflict or a problem noted before is over too.
        let stale = s.synced_hash != local || s.pending.is_some() || s.conflict.is_some() || s.problem.is_some();
        if stale {
            let mut s = s;
            s.mark_synced(&local, top.made, &top.device);
            s.pending = None;
            saves::set_state(&st.dir, &id, &s);
        }
        return Ok(json!({"action": "play"}));
    }
    if should_restore(&local, &s.synced_hash, &top.hash, entries.is_empty()) {
        // Before Play it doesn't stop the game: the program may be a mod tool, not the game. The
        // player is asked whether to play with this PC's save, as when a restore fails.
        if let Some(program) = open_outside(&id, &g).await? {
            if manual {
                return Err(still_open(&program));
            }
            crate::trail::note(format!("Cloud saves: {id}'s cloud save wasn't put in place: {program} runs from its folder"));
            let why = format!("{PROGRAM_OPEN_PLAY}\n{program}");
            return Ok(json!({"action": "not-restored", "why": why, "cloud": top}));
        }
        if clean_by.is_some_and(|by| std::time::Instant::now() >= by) {
            crate::trail::note(format!("Cloud saves: {id}'s newer cloud save wasn't put in place: no time left before Play"));
            return Ok(json!({"action": "play"}));
        }
        let taken = take_cloud(&app, &id, top, top, Some(&local), false, clean_by).await;
        let failed = |why: &str| matches!(&taken, Err(e) if e.to_string() == why);
        if failed(saves::CHANGED_SINCE_CHECK) {
            ask_next_time(&st.dir, &id, top);
        }
        if failed(saves::FROM_COPIES) {
            note_not_saves(&st.dir, &id, top);
        }
        // Maybe not saves at all: with saves here, the player picks one below.
        let ask = failed(saves::FROM_COPIES) && !entries.is_empty() && clean_by.is_none();
        if !ask {
            // Sync Now says why. Before Play the player is asked whether to play with this PC's save
            // instead (saves_play_without_cloud); nothing about the sync changes until they say so.
            if let (Err(e), false) = (&taken, manual) {
                crate::trail::note(format!("Cloud saves: {id}'s cloud save wasn't put in place: {}", e.to_string().replace('\n', " ")));
                return Ok(json!({"action": "not-restored", "why": e.to_string(), "cloud": top}));
            }
            let n = taken?;
            return Ok(json!({"action": "restored", "files": n, "cloud": top}));
        }
    }
    if top.hash == s.synced_hash {
        if manual {
            upload_current(&app, &id, g, spots, local, top.made).await?;
            return Ok(json!({"action": "uploaded"}));
        }
        // After Play, the local changes go up at the end of the session.
        return Ok(json!({"action": "play"}));
    }
    // Not the game pressed: nobody is asked about it now.
    if clean_by.is_some() {
        return Ok(json!({"action": "play"}));
    }
    // Both changed: kept until the player picks, so the game's page can ask after this prompt.
    let mut s = s;
    s.conflict = Some(top.v.clone());
    saves::set_state(&st.dir, &id, &s);
    let newest = entries.iter().filter_map(|e| std::fs::metadata(&e.abs).ok()?.modified().ok()).max();
    let files_time = newest.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let when = local_save_time(&saves::list(&st.dir, &id, &g), &local, files_time);
    Ok(json!({"action": "conflict", "local": {"when": when, "device": saves::device_name(), "played": g.played_secs, "hash": local}, "cloud": top}))
}

/// The saves here changed while the cloud's came down: the next sync asks which one to keep. Without
/// this it wouldn't when the two last agreed on that cloud save (this PC's saves were gone, say): the
/// new save would go up over it.
fn ask_next_time(dir: &Path, id: &str, cloud: &CloudCopy) {
    let mut s = saves::state(dir, id);
    if s.synced_hash == cloud.hash {
        s.synced_hash.clear();
    }
    s.conflict = Some(cloud.v.clone());
    saves::set_state(dir, id, &s);
}

/// The cloud's newest save is of the launcher's own copies: the page offers Restore for it, instead of
/// saying that Play brings it in.
fn note_not_saves(dir: &Path, id: &str, cloud: &CloudCopy) {
    let mut s = saves::state(dir, id);
    s.not_saves = cloud.hash.clone();
    saves::set_state(dir, id, &s);
}

/// The player's answer when the cloud's save couldn't be put in place before Play: play with this
/// PC's save. The reason stays on the game's page, and the save this session makes never goes up
/// over the cloud's (see `hold_for_pick`).
#[tauri::command]
pub fn saves_play_without_cloud(app: AppHandle, id: String, v: String, hash: String, why: String) {
    let st = app.state::<App>();
    let mut s = saves::state(&st.dir, &id);
    let held = hold_for_pick(&mut s, &v, &hash, &why);
    saves::set_state(&st.dir, &id, &s);
    let how = if held { "held until the player picks a save" } else { "the sync as it was" };
    crate::trail::note(format!("Cloud saves: {id} plays with this PC's save ({how})"));
}

/// Playing with this PC's save while the cloud's newer one stays where it is. Only when this PC
/// last agreed with exactly that cloud save (reinstalled, its saves gone) would the save this
/// session makes go up over it: then the sync is forgotten and the cloud copy marked as a
/// conflict, so the upload stops and the player picks one. Otherwise the upload already stops
/// as a conflict (the cloud changed since this PC's last sync), and nothing changes. True when
/// it held the sync.
fn hold_for_pick(s: &mut saves::State, cloud_v: &str, cloud_hash: &str, why: &str) -> bool {
    s.problem = Some(saves::Problem { kind: "error".into(), text: why.to_string(), at: crate::library::now() });
    if cloud_hash.is_empty() || s.synced_hash != cloud_hash {
        return false;
    }
    s.synced_hash.clear();
    s.conflict = Some(cloud_v.to_string());
    true
}

/// A shortcut or tray launch has no conflict prompt, so let the player resolve it in the launcher.
pub async fn sync_quiet(app: &AppHandle, id: &str) -> Res<()> {
    let st = app.state::<App>();
    let save_id = if own_saves(&st, id).is_some() { id.to_string() } else { crate::recomp_of(&st, id) };
    let result = saves_check(app.clone(), save_id, None).await?;
    if result["action"] == "conflict" {
        return Err(Error::Msg(SYNC_CONFLICT.into()));
    }
    // No window to ask in: it stops, and the toast says why, as before.
    if result["action"] == "not-restored" {
        let why = result["why"].as_str().unwrap_or_default();
        return Err(Error::Msg(format!("{NOT_RESTORED}\n{why}")));
    }
    // A pack's game that opens its release's menu: the other games' too, as the window's Play does.
    crate::pull_pack_saves(app, id).await;
    Ok(())
}

/// The player's pick after a conflict: keep this PC's save (it goes up as the newest), or the
/// cloud's (this PC's is kept as a local copy first).
#[tauri::command]
pub async fn saves_pick(app: AppHandle, id: String, keep: String, local_hash: String, cloud_version: String) -> Res<()> {
    let _busy = busy().await?;
    let st = app.state::<App>();
    let g = game(&st, &id)?;
    if g.cloud != Some(true) || !signed_in(&st.dir) {
        return Err(Error::Msg("Turn on cloud saves for this game first.".into()));
    }
    let _reserved = reserve_sync(&st, &id)?;
    crate::net::now(async {
        let changed = || Error::Msg("The saves changed. Try syncing again.".into());
        let (list, _) = cloud_list(&app, &id).await?;
        let top = list.first().filter(|c| c.v == cloud_version).ok_or_else(changed)?;
        let spots = spots_of(&st, &id, &g);
        reach(&spots, &g).await?;
        let (dir, id2, g2, spots2) = (st.dir.clone(), id.clone(), g.clone(), spots.clone());
        let (entries, infos, hash, too_big) = blocking(move || saves::current(&dir, &id2, &spots2, &g2)).await?;
        note_folders(&st.dir, &id, &g, &spots, &too_big);
        if !too_big.is_empty() {
            return Err(saves::too_big_error(&g, &spots, &too_big));
        }
        if hash != local_hash || entries.len() != infos.len() {
            return Err(changed());
        }
        match keep.as_str() {
            "cloud" => take_cloud(&app, &id, top, top, Some(&hash), true, None).await.map(|_| ()),
            "local" => upload_current(&app, &id, g, spots, hash, top.made).await,
            _ => Err(Error::Msg("Choose this PC or the cloud.".into())),
        }
    }).await
}

/// Cloud saves picked for every game (Settings, Account, or the question after signing in): every
/// game follows that again, whatever was switched for one game in its Manage tab before.
#[tauri::command]
pub fn saves_cloud_follow_all(app: AppHandle) -> Res<()> {
    let st = app.state::<App>();
    let mut l = st.lib.lock().unwrap();
    follow_every_game(&mut l);
    st.save_held(&l).map_err(|e| Error::Msg(e.to_string()))
}

fn follow_every_game(l: &mut crate::library::Library) {
    for g in l.installed.values_mut() {
        g.cloud = None;
    }
}

/// Turns cloud saves on or off for a game. On: what's on this PC goes up now (unless the cloud
/// already has something newer, which the next Play sorts out).
#[tauri::command]
pub async fn saves_cloud(app: AppHandle, id: String, on: bool) -> Res<Installed> {
    let st = app.state::<App>();
    let g = {
        let mut l = st.lib.lock().unwrap();
        let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
        g.cloud = Some(on);
        let g = g.clone();
        let _ = st.save_held(&l);
        g
    };
    if on && signed_in(&st.dir) {
        let app2 = app.clone();
        let ids = save_ids(&st, &g);
        tauri::async_runtime::spawn(async move {
            for id in ids {
                let has_cloud = cloud_list(&app2, &id).await.map(|(l, _)| !l.is_empty()).unwrap_or(true);
                if !has_cloud {
                    let _ = after_session(&app2, &id).await;
                    let _ = app2.emit("saves", json!({"id": id}));
                }
            }
        });
    }
    Ok(g)
}

#[derive(Serialize)]
pub struct SpotInfo {
    template: String,
    path: String,
    from: &'static str,
    exists: bool,
}

/// Everything the Saves tab shows.
#[tauri::command]
pub async fn saves_info(app: AppHandle, id: String) -> Res<Value> {
    let st = app.state::<App>();
    let g = game(&st, &id)?;
    let places = spots_of(&st, &id, &g);
    let (dir, id2, g2, places2) = (st.dir.clone(), id.clone(), g.clone(), places.clone());
    let state = blocking(move || state_now(&dir, &id2, &g2, &places2)).await?;
    let spots: Vec<SpotInfo> = places
        .into_iter()
        .map(|s| {
            let p = saves::resolve_for(&s.template, &g);
            let shown = if s.template.contains('*') { p.parent().map(Path::to_path_buf).unwrap_or(p.clone()) } else { p.clone() };
            SpotInfo { exists: shown.exists(), path: p.to_string_lossy().to_string(), template: s.template, from: s.from }
        })
        .collect();
    let swap = override_info(&st, &id, &g);
    let local = saves::list(&st.dir, &id, &g);
    let mut cloud = Value::Null;
    let mut space = Value::Null;
    let mut offline = false;
    let mut next = Value::Null;
    if g.cloud == Some(true) && signed_in(&st.dir) {
        let who = account_uid(&st.dir);
        match cloud_list(&app, &id).await {
            Ok((l, sp)) => {
                // Play brings nothing in while nobody knows where it saves.
                next = incoming(&state, &l).filter(|_| !spots.is_empty()).map(|c| json!(c)).unwrap_or(Value::Null);
                // The badge above Play reads the same list, so it says the same thing.
                keep_peek(&id, &state.synced_hash, &who, &l);
                cloud = serde_json::to_value(l).unwrap_or(Value::Null);
                space = sp;
            }
            // Refused is said too, not only unreachable: without a word the cloud looks empty. After
            // a sign-out from the website the tab asks to sign in instead.
            Err(_) => offline = signed_in(&st.dir),
        }
    }
    let waiting = waiting_copies(&local, &state);
    Ok(json!({
        "spots": spots, "local": local, "cloud": cloud, "space": space, "offline": offline,
        "cloudOn": g.cloud, "signedIn": signed_in(&st.dir), "synced": state.synced_hash, "pending": state.pending.is_some(),
        "waiting": waiting, "status": STATUS_PAGE, "problem": state.problem,
        // The save in the game's folder now (the last copy made or put back), and this PC's name:
        // the tab marks the copy that's current and the ones another PC made.
        "current": state.last_hash, "here": saves::device_name(),
        // The cloud save that another PC made and Play brings in by itself, or null.
        "incoming": next,
        // Seconds until a copy that didn't get through is tried again, and whether the account's
        // cloud saves are full (no uploads until there's room).
        "retryIn": state.pending.as_deref().and_then(|p| copy_wait_left(&id, p)), "full": full_now(),
        "override": swap, "games": games_with_saves(&st, &id, &g),
    }))
}

/// Whether the Saves tab offers Change on the folder its developer or RecompLauncher named, and
/// that folder (still shown while the player's own is used). Null when it doesn't.
fn override_info(st: &App, id: &str, g: &Installed) -> Value {
    if own_saves(st, id).is_some() {
        return Value::Null;
    }
    let named = named_of(st, id, g);
    if !saves::can_override(&named, crate::player_sets_up(st, id)) {
        return Value::Null;
    }
    let path = saves::resolve_for(&named[0].template, g);
    json!({ "on": override_of(st, id, g).is_some(), "by": named[0].from, "path": path.to_string_lossy() })
}

/// Where players see whether the site is having trouble on our side.
const STATUS_PAGE: &str = "https://recomplauncher.com/status";

/// Copies on this PC that haven't gone up yet: the newest ones, back to the one that's in the cloud.
fn waiting_copies(local: &[saves::Copy], s: &saves::State) -> usize {
    let Some(p) = s.pending.as_deref() else { return 0 };
    local.iter().take_while(|c| c.hash != s.synced_hash).filter(|c| c.when >= copy_time(p)).count().max(1)
}

/// Where a game's cloud saves stand, for the badge on its page. Only what this PC knows: it
/// never asks the website, so the page can ask on every draw. The save-sync event says when it
/// changes. `state` is one word (saves::State::sync_state); `problem` says why when it's stuck.
#[tauri::command]
pub async fn saves_status(app: AppHandle, id: String) -> Res<Value> {
    blocking(move || sync_status(&app, &id)).await?
}

fn sync_status(app: &AppHandle, id: &str) -> Res<Value> {
    let st = app.state::<App>();
    let g = game(&st, id)?;
    let spots = spots_of(&st, id, &g);
    let s = state_now(&st.dir, id, &g, &spots);
    let signed = signed_in(&st.dir);
    let local = saves::list(&st.dir, id, &g);
    let retry = s.pending.as_deref().and_then(|p| copy_wait_left(id, p));
    Ok(json!({
        "state": s.sync_state(g.cloud == Some(true), signed),
        "cloudOn": g.cloud, "signedIn": signed,
        "syncedAt": s.synced_at, "syncedMade": s.synced_made, "syncedDevice": s.synced_device,
        "waiting": waiting_copies(&local, &s), "retryIn": retry, "full": full_now(), "paused": paused(),
        "problem": s.problem, "conflict": s.conflict.is_some(), "newest": local.first(),
        // False: nobody has said where it saves, so nothing of it is backed up or synced.
        "known": !spots.is_empty(),
        "games": games_with_saves(&st, id, &g), "kept": !local.is_empty() || seen_in_cloud(&st.dir, id, &s),
        // Where the saves go. Only RecompStore today; named so another cloud can say so later.
        "provider": "recompstore",
    }))
}

/// A game's cloud list as last asked by its page, and the save this PC had synced then. Kept a few
/// minutes, so opening a game's page again doesn't ask the website again; a sync since (another
/// synced save) asks anew, since the list it kept may be the one it just changed. Each list is the
/// account's it was asked for (account_uid), and only that account gets it back.
struct Peek {
    /// On the clock that counts sleep: a list kept before the PC slept is old when it wakes.
    at: crate::clock::Mark,
    synced: String,
    account: String,
    list: Vec<CloudCopy>,
}
static PEEKED: Mutex<Option<std::collections::HashMap<String, Peek>>> = Mutex::new(None);
const PEEK_REST: std::time::Duration = std::time::Duration::from_secs(300);

fn peeked(id: &str, synced: &str, account: &str) -> Option<Vec<CloudCopy>> {
    let kept = PEEKED.lock().unwrap();
    let p = kept.as_ref()?.get(id)?;
    let fresh = p.at.elapsed() < PEEK_REST && p.synced == synced && p.account == account;
    fresh.then(|| p.list.clone())
}

/// `account` is who was signed in when the list was asked for: a reply that comes after a switch
/// stays that account's.
fn keep_peek(id: &str, synced: &str, account: &str, list: &[CloudCopy]) {
    let peek = Peek { at: crate::clock::Mark::now(), synced: synced.to_string(), account: account.to_string(), list: list.to_vec() };
    PEEKED.lock().unwrap().get_or_insert_with(Default::default).insert(id.to_string(), peek);
}

/// Whether this PC knows of a save of `id` in the cloud: one it synced, or one on the list its Saves
/// tab just asked for. Never asks the website.
fn seen_in_cloud(dir: &Path, id: &str, s: &saves::State) -> bool {
    !s.synced_hash.is_empty() || peeked(id, &s.synced_hash, &account_uid(dir)).is_some_and(|l| !l.is_empty())
}

/// On sign-in and sign-out: no list kept for one account is left for the next.
fn forget_peeks() {
    *PEEKED.lock().unwrap() = None;
}

/// Held by the tests that keep or forget lists, since they all share PEEKED.
#[cfg(test)]
static PEEK_TESTS: Mutex<()> = Mutex::new(());

/// For the badge above Play: a newer save from another PC that Play brings in by itself, or null.
/// saves_status never asks the website, so on its own it would call that save "Up to date". This
/// asks about this one game when its page opens, at most every few minutes.
#[tauri::command]
pub async fn saves_peek(app: AppHandle, id: String) -> Res<Value> {
    let st = app.state::<App>();
    let g = game(&st, &id)?;
    let spots = spots_of(&st, &id, &g);
    if g.cloud != Some(true) || !signed_in(&st.dir) || spots.is_empty() || can_reach(&spots).is_err() {
        return Ok(Value::Null);
    }
    let (dir, id2) = (st.dir.clone(), id.clone());
    let state = blocking(move || state_now(&dir, &id2, &g, &spots)).await?;
    let who = account_uid(&st.dir);
    let list = match peeked(&id, &state.synced_hash, &who) {
        Some(list) => list,
        None => {
            // Offline or any other trouble: the badge keeps what this PC knows.
            let Ok((list, _)) = cloud_list(&app, &id).await else { return Ok(Value::Null) };
            keep_peek(&id, &state.synced_hash, &who, &list);
            // Signed in as someone else meanwhile: that list isn't theirs.
            if account_uid(&st.dir) != who {
                return Ok(Value::Null);
            }
            list
        }
    };
    Ok(incoming(&state, &list).map(|c| json!(c)).unwrap_or(Value::Null))
}

fn upload_candidate(dir: &Path, id: &str, g: &Installed, running: bool) -> Res<Option<saves::Copy>> {
    let s = saves::state(dir, id);
    let latest = saves::list(dir, id, g).into_iter().next();
    // The newest local archive can still hold the save from before a restore. During play we
    // cannot replace it with a current backup, so ask the player to close the game first.
    if running && latest.as_ref().map(|l| l.hash != s.last_hash).unwrap_or(false) {
        return Err(Error::Msg("Close the game first to back up and upload its restored save.".into()));
    }
    Ok(newest_unsent(dir, id, g))
}

/// The newest copy, if it's the current save and the cloud doesn't have it. After a restore the
/// newest archive can be the save the player replaced: sending it would make it the cloud's newest.
/// It can also be what a restore found in a folder the game doesn't use anymore. While the note names
/// no current save, no copy is known to be it. One that isn't whole never goes up: another PC would
/// take the saves it's without away.
fn newest_unsent(dir: &Path, id: &str, g: &Installed) -> Option<saves::Copy> {
    let s = saves::state(dir, id);
    let latest = saves::list(dir, id, g).into_iter().next()?;
    if latest.hash == s.synced_hash || !latest.whole {
        return None;
    }
    if latest.hash != s.last_hash {
        return None;
    }
    Some(latest)
}

/// Upload Now, from a game's Saves tab: the current save copied (when the game isn't running)
/// and sent up straight away, and any copies still waiting with it. Asked now, even while the
/// launcher is leaving the website alone after trouble. Then what the tab shows.
#[tauri::command]
pub async fn saves_upload_now(app: AppHandle, id: String) -> Res<Value> {
    let st = app.state::<App>();
    folder_free(&st, &id)?;
    let g = game(&st, &id)?;
    if g.cloud != Some(true) || !signed_in(&st.dir) {
        return Err(Error::Msg("Turn on cloud saves for this game first.".into()));
    }
    let running = crate::is_running(&st, &id);
    let r: Res<()> = crate::net::now(async {
        {
            let _busy = busy().await?;
            // A fresh copy of what's there now (a running game's saves wait until it closes).
            if !running {
                let spots = spots_of(&st, &id, &g);
                reach(&spots, &g).await?;
                let (_, now) = copy_now(&st, &id, &g, &spots).await?;
                if !now.3.is_empty() {
                    return Err(saves::too_big_error(&g, &spots, &now.3));
                }
                saves::all_read(&now)?;
            }
            if let Some(l) = upload_candidate(&st.dir, &id, &g, running)? {
                if let Err(e) = upload(&app, &id, &l.name).await {
                    // It waits, and goes when the site answers again (once: no more tries now).
                    if !e.to_string().starts_with("This save is too big") {
                        let mut s = saves::state(&st.dir, &id);
                        s.pending = Some(l.name.clone());
                        saves::set_state(&st.dir, &id, &s);
                    }
                    return Err(e);
                }
            }
        }
        // It went up: the other games' waiting copies go too.
        upload_pending(&app).await;
        Ok(())
    })
    .await;
    crate::trail::note(format!("Cloud saves: Upload Now for {id}: {}", match &r { Ok(()) => "done".to_string(), Err(e) => e.to_string() }));
    if matches!(r, Err(Error::Net(_))) && !paused() {
        retry_pending_later(&app);
    }
    match r {
        Ok(()) => crate::net::now(saves_info(app.clone(), id)).await,
        Err(Error::Net(_)) => Err(Error::Msg(format!("The website still can't be reached. Your saves are safe on this PC and go up when it's back. See {STATUS_PAGE} for whether it's on our side."))),
        Err(e) => Err(e),
    }
}

/// Check Again (a game's Saves tab, or Retry on the Account screen): the website asked straight
/// away, and any copies waiting go up if it answers. `id`: the game whose tab asked, if any.
#[tauri::command]
pub async fn cloud_retry(app: AppHandle, id: Option<String>) -> Res<Value> {
    let st = app.state::<App>();
    if !signed_in(&st.dir) {
        return Err(Error::Msg("Sign in first.".into()));
    }
    let r = crate::net::now(async {
        let v = get(&app, &[("a", "me")]).await;
        if let Err(Error::Net(e)) = v {
            return Err(Error::Net(e));
        }
        upload_pending(&app).await;
        Ok(())
    })
    .await;
    match r {
        Ok(()) => match id {
            Some(id) => crate::net::now(saves_info(app.clone(), id)).await,
            None => Ok(json!({"ok": true})),
        },
        Err(_) => Err(Error::Msg(format!("The website still can't be reached. Your saves are safe on this PC and go up when it's back. See {STATUS_PAGE} for whether it's on our side."))),
    }
}

/// The Saves page: every installed game's copies on this PC, without asking the website. A pack's
/// games with saves of their own each have a line.
#[tauri::command]
pub async fn saves_overview(app: AppHandle) -> Res<Value> {
    tokio::task::spawn_blocking(move || overview(&app.state::<App>())).await.map_err(|e| Error::Msg(e.to_string()))
}

fn overview(st: &App) -> Value {
    let installed: Vec<Installed> = {
        let l = st.lib.lock().unwrap();
        l.installed.values().map(|v| Installed { cloud: Some(v.cloud_on(&l.settings.ui)), ..v.clone() }).collect()
    };
    // Copies made beside the games while the player's folder was away go to it now that it's back.
    saves::gather(&st.dir, &installed);
    let signed = signed_in(&st.dir);
    let mut out = Vec::new();
    let ids = installed.iter().flat_map(|g| save_ids(st, g).into_iter().map(move |id| (id, g)));
    for (id, g) in ids {
        let local = saves::list(&st.dir, &id, g);
        let spots = spots_of(st, &id, g);
        let state = state_now(&st.dir, &id, g, &spots);
        // Only its games keep saves: they have their own lines.
        if spots.is_empty() && local.is_empty() && id == g.id && save_ids(st, g).len() > 1 {
            continue;
        }
        let found = spots.iter().any(|s| {
            let p = saves::resolve_for(&s.template, g);
            let shown = if s.template.contains('*') { p.parent().map(Path::to_path_buf).unwrap_or(p.clone()) } else { p };
            shown.exists()
        });
        let size: u64 = local.iter().map(|c| c.size).sum();
        out.push(json!({
            "id": id, "copies": local.len(), "size": size, "newest": local.first(),
            "cloudOn": g.cloud, "synced": state.synced_hash, "pending": state.pending.is_some(), "found": found,
            // False: nobody has said where it saves, so nothing of it is backed up.
            "known": !spots.is_empty(),
            "state": state.sync_state(g.cloud == Some(true), signed),
            "problem": state.problem,
        }));
    }
    let chosen = saves::chosen_root();
    json!({ "signedIn": signed, "games": out, "root": shown_root(st), "chosen": chosen, "reachable": chosen.as_ref().map(|p| p.is_dir()).unwrap_or(true) })
}

#[tauri::command]
pub async fn saves_backup(app: AppHandle, id: String) -> Res<Option<saves::Copy>> {
    let st = app.state::<App>();
    if crate::is_running(&st, &id) {
        return Err(Error::Msg(crate::CLOSE_FIRST.into()));
    }
    // Asked for by hand: "nothing changed" would hide that nothing is looked at.
    let g = game(&st, &id)?;
    let spots = spots_of(&st, &id, &g);
    if spots.is_empty() {
        return Err(Error::Msg(SAVES_UNKNOWN.into()));
    }
    reach(&spots, &g).await?;
    after_session(&app, &id).await
}

/// Nothing is using a version's files: no setup, download, file move or session.
fn share_free(st: &App, id: &str) -> bool {
    !crate::setup_busy(id)
        && !st.jobs.lock().unwrap().contains_key(id) && crate::files_busy(st, id).is_none()
        && !st.running.lock().unwrap().contains_key(id) && !st.pids.lock().unwrap().contains_key(id)
}

/// Whether switching completely from `from` to `id` could bring the saves along, asked before the
/// switch is offered (`id` isn't installed yet): "ok", "old" or "new" (nobody has said where that
/// one saves), or "cant" (the launcher can't copy between their save places). `switch_saves`
/// checks again on `id`'s first start, so what can't be known yet is "ok".
/// `tag`: the release the player picked, if not the one Install gets.
#[tauri::command]
pub async fn saves_switch_fit(app: AppHandle, id: String, from: String, tag: Option<String>) -> Res<&'static str> {
    blocking(move || switch_fit(&app.state::<App>(), &id, &from, tag.as_deref())).await?
}

fn switch_fit(st: &App, id: &str, from: &str, tag: Option<&str>) -> Res<&'static str> {
    let old = st.lib.lock().unwrap().installed.get(from).cloned().ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let from_spots = spots_of(st, from, &old);
    if from_spots.is_empty() {
        return Ok("old");
    }
    // A phone's save door is only known once the app is there.
    if cfg!(target_os = "android") {
        return Ok("ok");
    }
    let cat = crate::cached_catalog(st);
    let entry = catalog::app(&cat, id).cloned().unwrap_or(Value::Null);
    let os = crate::os_for(st, &entry, id);
    // Another release than the listed one can come with its own file, which names its save places.
    if tag.is_some_and(|t| !crate::catalog_tag_for(&entry, os).is_some_and(|listed| crate::same_tag(t, &listed))) {
        return Ok("ok");
    }
    let fit = |os: &str| {
        let to_spots = listed_spots(&entry, os);
        if to_spots.is_empty() {
            return "new";
        }
        match switch_pair(&from_spots, &to_spots) {
            Some((from, to)) if saves::switch_fits(from, &old, to) => "ok",
            _ => "cant",
        }
    };
    // On Linux the player may still pick the Windows build, which can save somewhere else.
    if os == "linux" && crate::runs_here(&entry, "windows") && fit("windows") == "ok" {
        return Ok("ok");
    }
    Ok(fit(os))
}

/// Where a game that isn't installed yet will save: what its developer's file or the catalog says.
fn listed_spots(entry: &Value, os: &str) -> Vec<Spot> {
    let named = crate::profile::find(Path::new(""), "", entry, os).map(|p| p.saves).unwrap_or_default();
    saves::spots(&named, &catalog_saves(entry, false), &Installed::default())
}

/// The one save place of each version, when the launcher can copy between them: not some of a
/// folder's files (`*`), and not the launcher's copy behind a save door, which isn't the game's
/// saves until it's pulled.
fn switch_pair<'a>(from: &'a [Spot], to: &'a [Spot]) -> Option<(&'a Spot, &'a Spot)> {
    let ([from], [to]) = (from, to) else { return None };
    let copies = |s: &Spot| !crate::door::is_door(&s.template) && !s.template.contains('*');
    (copies(from) && copies(to)).then_some((from, to))
}

/// Switching completely from `from` to `id` (another version of the same game), on `id`'s first
/// start: `from`'s save goes into `id` when `id` has none yet (saves::switch_save).
/// `bring`: false when the catalog says this game's saves don't work across its versions; only
/// the folder is checked then.
/// -> {result}: "copied", "kept" (`id` has a save of its own, which stays), "nothing" (no save to
/// bring), or "missing": `from`'s folder isn't there (an unplugged drive, say), so nothing was done.
#[tauri::command]
pub async fn saves_switch(app: AppHandle, id: String, from: String, bring: bool) -> Res<Value> {
    let _busy = busy().await?;
    blocking(move || switch_saves(&app.state::<App>(), &id, &from, bring)).await?
}

fn switch_saves(st: &App, id: &str, from: &str, bring: bool) -> Res<Value> {
    let (g, old) = {
        let lib = st.lib.lock().unwrap();
        let pair = lib.installed.get(id).cloned().zip(lib.installed.get(from).cloned());
        pair.ok_or_else(|| Error::Msg("It isn't installed.".into()))?
    };
    if !old.path.is_dir() {
        return Ok(json!({ "result": "missing" }));
    }
    if !bring {
        return Ok(json!({ "result": "nothing" }));
    }
    let busy_now = || Error::Msg("The saves changed or one of the versions is busy. Try again.".into());
    if !share_free(st, id) || !share_free(st, from) {
        return Err(busy_now());
    }
    let from_spots = spots_of(st, from, &old);
    let to_spots = spots_of(st, id, &g);
    if from_spots.is_empty() || to_spots.is_empty() {
        return Err(Error::Msg(SAVES_UNKNOWN.into()));
    }
    let Some((from_spot, spot)) = switch_pair(&from_spots, &to_spots) else {
        return Err(Error::Msg(saves::SWITCH_SAVE_CANT.into()));
    };
    let _reserved = {
        let mut starting = crate::STARTING.lock().unwrap();
        // Checked again while held: a game could have started since the check above.
        if [id, from].into_iter().any(|i| starting.iter().any(|s| s == i) || !share_free(st, i)) {
            return Err(busy_now());
        }
        starting.extend([id.to_string(), from.to_string()]);
        (crate::Starting(id.to_string()), crate::Starting(from.to_string()))
    };
    let result = match saves::switch_save(&st.dir, id, spot, &g, from_spot, &old)? {
        saves::SwitchSave::Copied => "copied",
        saves::SwitchSave::KeptOwn => "kept",
        saves::SwitchSave::Nothing => "nothing",
    };
    crate::trail::note(format!("Switch from {from} to {id}: saves {result}"));
    Ok(json!({ "result": result }))
}

#[cfg(test)]
mod switch_tests {
    use super::*;
    use crate::library::{Installed, Library};

    // Two versions of a game in `d`, each saving to `{install}/saves` (the player's pick), with
    // the old one's folder at `old_dir`.
    // -> the launcher, and the new and old versions' ids: each test its own, as the versions being
    // switched are held while their saves are copied, and the tests run side by side.
    fn two_versions(d: &Path, old_dir: &Path) -> (App, String, String) {
        let tag = d.file_name().unwrap().to_string_lossy().into_owned();
        let (new, old) = (format!("{tag}-new"), format!("{tag}-old"));
        let place = Some("{install}/saves".to_string());
        let mut lib = Library::default();
        lib.installed.insert(old.clone(), Installed { id: old.clone(), name: "Old".into(), path: old_dir.to_path_buf(), save_place: place.clone(), ..Default::default() });
        lib.installed.insert(new.clone(), Installed { id: new.clone(), name: "New".into(), path: d.join("new"), save_place: place, ..Default::default() });
        (crate::tests::app_in(d, lib), new, old)
    }

    fn put_save(dir: &Path, data: &[u8], seconds: u64) {
        std::fs::create_dir_all(dir.join("saves")).unwrap();
        let mut file = std::fs::File::create(dir.join("saves/slot.sav")).unwrap();
        std::io::Write::write_all(&mut file, data).unwrap();
        file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(seconds)).unwrap();
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-switch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("new")).unwrap();
        d
    }

    #[test]
    fn a_switch_from_a_version_on_an_unplugged_drive_touches_nothing() {
        let d = temp("unplugged");
        put_save(&d.join("new"), b"new", 1000);
        let (st, new, old) = two_versions(&d, &d.join("drive-gone/Old"));
        let r = switch_saves(&st, &new, &old, true).unwrap();
        assert_eq!(r["result"], "missing");
        assert_eq!(std::fs::read(d.join("new/saves/slot.sav")).unwrap(), b"new");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch_keeps_the_save_the_new_version_brought_back_from_the_cloud() {
        let d = temp("cloud");
        put_save(&d.join("old"), b"older, from this PC", 1000);
        put_save(&d.join("new"), b"newer, from the cloud", 5000);
        let (st, new, old) = two_versions(&d, &d.join("old"));
        let r = switch_saves(&st, &new, &old, true).unwrap();
        assert_eq!(r["result"], "kept");
        assert_eq!(std::fs::read(d.join("new/saves/slot.sav")).unwrap(), b"newer, from the cloud");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_switch_brings_the_old_save_to_a_version_that_has_none() {
        let d = temp("copy");
        put_save(&d.join("old"), b"progress", 1000);
        let (st, new, old) = two_versions(&d, &d.join("old"));
        let r = switch_saves(&st, &new, &old, true).unwrap();
        assert_eq!(r["result"], "copied");
        assert_eq!(std::fs::read(d.join("new/saves/slot.sav")).unwrap(), b"progress");
        let _ = std::fs::remove_dir_all(&d);
    }

    // What a switch to a version that isn't installed yet is offered, with its catalog `entry`. The
    // old version saves to `old_place` and has `old_files` in its folder.
    fn fit(name: &str, old_place: Option<&str>, old_files: &[&str], mut entry: Value, tag: Option<&str>) -> &'static str {
        let d = temp(name);
        let (st, new, old) = two_versions(&d, &d.join("old"));
        {
            let mut lib = st.lib.lock().unwrap();
            lib.installed.remove(&new);
            lib.installed.get_mut(&old).unwrap().save_place = None;
        }
        for f in old_files {
            let f = d.join("old").join(f);
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, b"progress").unwrap();
        }
        entry["id"] = json!(new);
        let old_entry = json!({ "id": old, "saves": Vec::from_iter(old_place) });
        std::fs::create_dir_all(d.join("cache")).unwrap();
        std::fs::write(d.join("cache/pc-catalog.json"), json!({ "apps": [entry, old_entry] }).to_string()).unwrap();
        let r = switch_fit(&st, &new, &old, tag).unwrap();
        let _ = std::fs::remove_dir_all(&d);
        r
    }

    #[test]
    fn a_switch_is_offered_only_when_both_save_places_are_known() {
        let mine = Some("{install}/saves");
        assert_eq!(fit("fit-ok", mine, &[], json!({ "saves": ["{install}/saves"] }), None), "ok");
        assert_eq!(fit("fit-new", mine, &[], json!({ "saves": [] }), None), "new");
        assert_eq!(fit("fit-old", None, &[], json!({ "saves": ["{install}/saves"] }), None), "old");
    }

    #[test]
    fn a_switch_is_not_offered_between_save_places_that_cant_be_copied() {
        let to = |place: &str| json!({ "saves": [place] });
        assert_eq!(fit("fit-two", Some("{install}/saves"), &[], json!({ "saves": ["{install}/a", "{install}/b"] }), None), "cant");
        assert_eq!(fit("fit-some", Some("{install}/*.sav"), &[], to("{install}/saves"), None), "cant");
        assert_eq!(fit("fit-to-some", Some("{install}/slot.sav"), &["slot.sav"], to("{install}/saves/*.sav"), None), "cant");
        assert_eq!(fit("fit-file-dir", Some("{install}/slot.sav"), &["slot.sav"], to("{install}/saves"), None), "cant");
        assert_eq!(fit("fit-file-file", Some("{install}/slot.sav"), &["slot.sav"], to("{install}/saves/slot.sav"), None), "ok");
        assert_eq!(fit("fit-dir-dir", Some("{install}/saves"), &["saves/slot.sav"], to("{install}/data"), None), "ok");
    }

    #[test]
    fn a_picked_release_that_isnt_the_listed_one_is_checked_on_its_first_start() {
        let entry = json!({ "tag": "v2.0", "saves": [] });
        assert_eq!(fit("fit-listed", Some("{install}/saves"), &[], entry.clone(), Some("2.0")), "new");
        assert_eq!(fit("fit-picked", Some("{install}/saves"), &[], entry, Some("v1.0")), "ok");
    }

    #[test]
    fn a_switch_whose_saves_dont_carry_over_only_checks_the_folder() {
        let d = temp("no-saves");
        put_save(&d.join("old"), b"progress", 1000);
        let (st, new, old) = two_versions(&d, &d.join("old"));
        let r = switch_saves(&st, &new, &old, false).unwrap();
        assert_eq!(r["result"], "nothing");
        assert!(!d.join("new/saves/slot.sav").exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// Checks a catalog title's other installed recomps, or copies the one the player just approved.
#[tauri::command]
pub async fn saves_share(app: AppHandle, id: String, selection: Option<Value>) -> Res<Option<Value>> {
    let _busy = busy().await?;
    blocking(move || {
        let st = app.state::<App>();
        let cat = crate::cached_catalog(&st);
        let changed = || Error::Msg("The saves changed or one of the versions is busy. Try again.".into());
        let unavailable = || if selection.is_some() { Err(changed()) } else { Ok(None) };
        let title = |id: &str| catalog::app(&cat, id).and_then(|a| a.get("title")).and_then(Value::as_str).filter(|s| !s.is_empty());
        let Some(group) = title(&id) else { return unavailable() };
        let (target, peers) = {
            let lib = st.lib.lock().unwrap();
            let Some(target) = lib.installed.get(&id).cloned() else { return unavailable() };
            let peers: Vec<_> = lib.installed.values().filter(|g| g.id != id && title(&g.id) == Some(group)).cloned().collect();
            (target, peers)
        };
        let available = |id: &str| share_free(&st, id);
        let offer = || {
            if !available(&id) || crate::STARTING.lock().unwrap().contains(&id) {
                return None;
            }
            let mut candidates: Vec<_> = peers.iter().filter_map(|g| {
                if !available(&g.id) || crate::STARTING.lock().unwrap().contains(&g.id) {
                    return None;
                }
                let spots = spots_of(&st, &g.id, g);
                let [spot] = spots.as_slice() else { return None };
                // The launcher's copy behind a save door isn't the game's saves until it's pulled.
                if crate::door::is_door(&spot.template) {
                    return None;
                }
                saves::share_file(spot, g, None).map(|file| (g, file))
            }).collect();
            candidates.sort_unstable_by(|(a, af), (b, bf)| bf.modified.cmp(&af.modified).then_with(|| a.id.cmp(&b.id)));
            let spots = spots_of(&st, &id, &target);
            let [spot] = spots.as_slice() else { return None };
            if crate::door::is_door(&spot.template) {
                return None;
            }
            let (g, source, destination) = candidates.into_iter().find_map(|(g, source)| {
                let (source, destination) = saves::share_pair(spot, &target, source)?;
                Some((g, source, destination))
            })?;
            saves::newer_save(&source, &destination).then(|| (g, source, destination, spot.clone()))
        };
        let Some((g, source, destination, spot)) = offer() else {
            return unavailable();
        };
        let token = json!({ "id": g.id, "source": source, "destination": destination });
        if let Some(selection) = selection {
            if token != selection {
                return Err(changed());
            }
            let _reserved = {
                let mut starting = crate::STARTING.lock().unwrap();
                if [&id, &g.id].into_iter().any(|i| starting.contains(i) || !available(i)) {
                    return Err(changed());
                }
                starting.extend([id.clone(), g.id.clone()]);
                (crate::Starting(id.clone()), crate::Starting(g.id.clone()))
            };
            saves::share_save(&st.dir, &id, &spot, &target, &source, &destination)?;
            return Ok(None);
        }
        Ok(Some(json!({
            "selection": token, "name": g.name, "sourceWhen": source.when(), "destinationWhen": destination.when()
        })))
    }).await?
}

/// Puts a copy back: one of this PC's (`name`) or a cloud one (`v`).
#[tauri::command]
pub async fn saves_restore(app: AppHandle, id: String, name: Option<String>, v: Option<String>) -> Res<usize> {
    let st = app.state::<App>();
    if crate::is_running(&st, &id) {
        return Err(Error::Msg(crate::CLOSE_FIRST.into()));
    }
    folder_free(&st, &id)?;
    let _busy = BUSY.lock().await;
    if let Some(v) = v {
        let (list, _) = cloud_list(&app, &id).await?;
        let c = list.iter().find(|c| c.v == v).ok_or_else(|| Error::Msg("That cloud save is gone.".into()))?;
        let newest = list.first().unwrap_or(c);
        return take_cloud(&app, &id, c, newest, None, true, None).await;
    }
    let name = name.unwrap_or_default();
    if name.contains('/') || name.contains('\\') || !name.ends_with(".zip") {
        return Err(Error::Msg("That isn't one of its save copies.".into()));
    }
    let g = game(&st, &id)?;
    if let Some(program) = open_outside(&id, &g).await? {
        return Err(still_open(&program));
    }
    let spots = spots_of(&st, &id, &g);
    reach(&spots, &g).await?;
    let (dir, id2) = (st.dir.clone(), id.clone());
    let file = saves::dir_of(&st.dir, &id, &g).join(&name);
    let _doing = crate::unfinished::doing(crate::unfinished::Kind::Save, &id);
    blocking(move || saves::restore(&dir, &id2, &file, &spots, &g)).await?
}

/// Deletes one of a game's cloud saves. Never its newest: that's the one the next PC brings in
/// and the one this PC last synced with, so without it an older copy would look like the newest.
#[tauri::command]
pub async fn saves_cloud_delete(app: AppHandle, id: String, v: String) -> Res<()> {
    let _busy = BUSY.lock().await;
    let (list, _) = cloud_list(&app, &id).await?;
    if !deletable(&list, &v) {
        return Err(Error::Msg("The newest cloud save stays: the next PC you play on brings it in.".into()));
    }
    let r = post(&app, "save-delete", json!({"game": cloud_id(&app.state::<App>(), &id), "v": v}), true).await?;
    if let (Some(used), Some(quota)) = (r.get("used").and_then(Value::as_u64), r.get("quota").and_then(Value::as_u64)) {
        room_now(used, quota);
    }
    Ok(())
}

/// A cloud save that can go: one of the list (newest first) that isn't its newest.
fn deletable(list: &[CloudCopy], v: &str) -> bool {
    list.iter().skip(1).any(|c| c.v == v)
}

/// Deletes every cloud save of a game but its newest (the Save History's Delete Older Cloud Saves),
/// for the same reason saves_cloud_delete keeps that one. -> how many went
#[tauri::command]
pub async fn saves_cloud_delete_older(app: AppHandle, id: String) -> Res<u32> {
    let _busy = BUSY.lock().await;
    let (list, _) = cloud_list(&app, &id).await?;
    let game = cloud_id(&app.state::<App>(), &id);
    let mut gone = 0;
    for v in older_copies(&list) {
        let r = post(&app, "save-delete", json!({"game": game, "v": v}), true).await?;
        gone += 1;
        if let (Some(used), Some(quota)) = (r.get("used").and_then(Value::as_u64), r.get("quota").and_then(Value::as_u64)) {
            room_now(used, quota);
        }
    }
    Ok(gone)
}

/// The copies Delete Older Cloud Saves removes: all of the list (newest first) but its newest.
fn older_copies(list: &[CloudCopy]) -> Vec<String> {
    list.iter().skip(1).map(|c| c.v.clone()).filter(|v| !v.is_empty()).collect()
}

/// A save folder the player picks isn't the home folder, one all apps share or Steam's
/// (saves::shared_refused): the file browser lists ~/.config and the like, so it can be picked. Nor
/// one the launcher keeps its copies in (saves::own_refused).
fn can_be_save_folder(st: &App, id: &str, dir: &Path) -> Res<()> {
    let steam = crate::shortcuts::steam_dir();
    let shared = saves::shared_refused(dir, dirs::home_dir().as_deref(), steam.as_deref());
    match shared.or_else(|| saves::own_refused(dir, &st.dir, id)) {
        Some(why) => Err(Error::Msg(why.into())),
        None => Ok(()),
    }
}

/// The player's own answer to where the game saves (a folder they picked), or None to forget it.
/// It only counts while neither the developer nor the catalog names a folder (saves::spots).
#[tauri::command(async)]
pub fn saves_set_place(st: State<'_, App>, id: String, path: Option<String>) -> Res<Installed> {
    set_place(&st, &id, path)
}

fn set_place(st: &App, id: &str, path: Option<String>) -> Res<Installed> {
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let was_ours = picked_launchers_own(st, id, g);
    g.save_place = match path.filter(|p| !p.trim().is_empty()) {
        Some(p) => {
            let p = PathBuf::from(p);
            if !p.is_dir() {
                return Err(Error::Msg("That folder couldn't be found.".into()));
            }
            can_be_save_folder(st, id, &p)?;
            Some(saves::templatize_for(&p, g))
        }
        None => None,
    };
    g.more_save_places.clear();
    let g = g.clone();
    let _ = st.save_held(&l);
    if was_ours {
        saves::forget_synced(&st.dir, id);
    }
    Ok(g)
}

/// The player's folder in place of the one its developer or RecompLauncher named (a
/// recomplauncher.json that still names an old folder), or None to use the named one again. Only
/// for a game set up without Easy Setup, whose saves are in one named folder (saves::can_override).
#[tauri::command(async)]
pub fn saves_set_override(st: State<'_, App>, id: String, path: Option<String>) -> Res<Installed> {
    let g = game(&st, &id)?;
    let path = path.filter(|p| !p.trim().is_empty());
    let template = match path {
        Some(p) => Some(override_template(&st, &id, &g, &PathBuf::from(p))?),
        None => None,
    };
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let was_ours = picked_launchers_own(&st, &id, g);
    g.save_override = template;
    let g = g.clone();
    let _ = st.save_held(&l);
    if was_ours {
        saves::forget_synced(&st.dir, &id);
    }
    Ok(g)
}

/// `dir` as the game's override, or why it can't be (saves::override_refused).
fn override_template(st: &App, id: &str, g: &Installed, dir: &Path) -> Res<String> {
    let named = named_of(st, id, g);
    if own_saves(st, id).is_some() || !saves::can_override(&named, crate::player_sets_up(st, id)) {
        return Err(Error::Msg(OVERRIDE_NOT_HERE.into()));
    }
    if !dir.is_dir() {
        return Err(Error::Msg("That folder couldn't be found.".into()));
    }
    can_be_save_folder(st, id, dir)?;
    if let Some(why) = saves::override_refused(dir, &g.path, dirs::home_dir().as_deref()) {
        return Err(Error::Msg(why.into()));
    }
    Ok(saves::templatize_for(dir, g))
}

/// A fixed text, so the window can translate it.
pub(crate) const OVERRIDE_NOT_HERE: &str = "Its save folder can only be changed when Easy Setup is skipped for it.";

/// One more folder where the game saves (a launcher with several games in it, each saving in its
/// own folder): the ones it has now stay, and backups and cloud saves cover all of them.
#[tauri::command(async)]
pub fn saves_add_place(st: State<'_, App>, id: String, path: String) -> Res<Installed> {
    add_place(&st, &id, PathBuf::from(path))
}

fn add_place(st: &App, id: &str, p: PathBuf) -> Res<Installed> {
    let g = game(st, id)?;
    if !p.is_dir() {
        return Err(Error::Msg("That folder couldn't be found.".into()));
    }
    can_be_save_folder(st, id, &p)?;
    let now: Vec<String> = spots_of(st, id, &g).into_iter().map(|s| s.template).collect();
    let list = saves::add_place(&now, &p, &g).map_err(Error::Msg)?;
    let was_ours = picked_launchers_own(st, id, &g);
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    g.save_place = list.first().cloned();
    g.more_save_places = list.get(1..).map(<[String]>::to_vec).unwrap_or_default();
    let g = g.clone();
    let _ = st.save_held(&l);
    if was_ours {
        saves::forget_synced(&st.dir, id);
    }
    Ok(g)
}

/// One of the player's save folders taken off the list (the last one: back to the usual place).
#[tauri::command(async)]
pub fn saves_remove_place(st: State<'_, App>, id: String, template: String) -> Res<Installed> {
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(&id).ok_or_else(|| Error::Msg("It isn't installed.".into()))?;
    let mut list: Vec<String> = g.save_place.iter().chain(g.more_save_places.iter()).filter(|t| t.trim() != template.trim()).cloned().collect();
    list.dedup();
    g.save_place = list.first().cloned();
    g.more_save_places = list.get(1..).map(<[String]>::to_vec).unwrap_or_default();
    let g = g.clone();
    let _ = st.save_held(&l);
    Ok(g)
}

#[tauri::command]
pub async fn saves_open(app: AppHandle, id: String) -> Res<()> {
    let st = app.state::<App>();
    let g = game(&st, &id)?;
    let spots = spots_of(&st, &id, &g);
    if spots.is_empty() {
        return Err(Error::Msg(SAVES_UNKNOWN.into()));
    }
    let p = spots
        .iter()
        .map(|s| saves::resolve_for(&s.template, &g))
        .map(|p| if p.is_dir() { p } else { p.parent().map(Path::to_path_buf).unwrap_or(p) })
        .find(|p| p.is_dir())
        .ok_or_else(|| Error::Msg("Its save folder isn't there yet. Play once first.".into()))?;
    crate::open_thing(&app, &p.to_string_lossy(), false)
}

/// Where the launcher keeps this game's save copies (the backups folder the player picked, or
/// saves::dir_of: beside the game in its library, or the launcher's folder): not where the game
/// itself saves.
#[tauri::command]
pub async fn saves_open_backups(app: AppHandle, id: String) -> Res<()> {
    let st = app.state::<App>();
    let g = game(&st, &id)?;
    let d = saves::dir_of(&st.dir, &id, &g);
    std::fs::create_dir_all(&d).map_err(|e| Error::Msg(format!("Couldn't open the backups folder: {e}")))?;
    crate::open_thing(&app, &d.to_string_lossy(), false)
}

// ---------- (0.9.1) games sent from the website, and betas ----------

/// Games sent from recomplauncher.com ("Get it on my PC") that this launcher hasn't handled yet.
#[tauri::command]
pub async fn inbox(app: AppHandle) -> Res<Value> {
    if !signed_in(&app.state::<App>().dir) {
        return Ok(json!({"items": []}));
    }
    let v = get(&app, &[("a", "inbox")]).await?;
    Ok(json!({"items": v.get("items").cloned().unwrap_or(json!([]))}))
}

/// One of them done with: "installing", "installed" (it already was) or "no" (can't run here).
#[tauri::command]
pub async fn inbox_done(app: AppHandle, id: i64, result: String) -> Res<()> {
    post(&app, "inbox-done", json!({"id": id, "result": result}), true).await?;
    Ok(())
}

/// How often a signed-in launcher looks for games sent from the website.
const INBOX_EVERY: u64 = 15 * 60;

/// When the launcher opens, then every fifteen minutes or so while signed in: anything sent from
/// the website goes to the window (which installs it), with a notification when the window is out
/// of sight. Not asked while the site is resting after trouble.
pub fn watch_inbox(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut told: std::collections::HashSet<i64> = Default::default();
        tokio::time::sleep(crate::net::spread(8, 1.0)).await;
        loop {
            if signed_in(&app.state::<App>().dir) && !crate::net::resting(&api(), false) {
                if let Ok(v) = inbox(app.clone()).await {
                    let items: Vec<Value> = v.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
                    let fresh: Vec<Value> = items.into_iter().filter(|i| i.get("id").and_then(Value::as_i64).map(|id| told.insert(id)).unwrap_or(false)).collect();
                    if !fresh.is_empty() {
                        let hidden = app.get_webview_window("main").map(|w| !w.is_visible().unwrap_or(true) || w.is_minimized().unwrap_or(false)).unwrap_or(true);
                        if hidden {
                            for i in &fresh {
                                let name = i.get("name").and_then(Value::as_str).unwrap_or("A game");
                                crate::ingame::notify(&app, &notice::fill("{name} is installing", &[("name", name)]), &notice::word("Sent from recomplauncher.com."));
                            }
                        }
                        let _ = app.emit("inbox", json!({"items": fresh}));
                    }
                }
            }
            crate::clock::wait(crate::net::spread(INBOX_EVERY, 0.2)).await;
        }
    });
}

/// The betas this account can see (open, request, and invite ones it's in), with its status in each.
#[tauri::command]
pub async fn betas(app: AppHandle) -> Res<Value> {
    if !signed_in(&app.state::<App>().dir) {
        return Ok(json!({"betas": []}));
    }
    let v = get(&app, &[("a", "betas")]).await?;
    Ok(json!({"betas": v.get("betas").cloned().unwrap_or(json!([]))}))
}

#[tauri::command]
pub async fn beta_join(app: AppHandle, id: i64) -> Res<Value> {
    post(&app, "beta-join", json!({"id": id}), true).await
}

#[tauri::command]
pub async fn beta_leave(app: AppHandle, id: i64) -> Res<Value> {
    post(&app, "beta-leave", json!({"id": id}), true).await
}

#[cfg(all(test, not(windows)))]
mod account_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn the_accounts_sponsored_choice_is_kept_with_the_account() {
        // Off on the website: read, and kept in account.json for when the website can't be reached.
        let u: User = serde_json::from_value(json!({"uid": "1", "username": "A", "sponsored": false})).unwrap();
        assert_eq!(u.sponsored, Some(false));
        assert_eq!(serde_json::to_value(&u).unwrap()["sponsored"], json!(false));
        // An older answer without it: nothing assumed, nothing written.
        let old: User = serde_json::from_value(json!({"uid": "1"})).unwrap();
        assert_eq!(old.sponsored, None);
        assert!(serde_json::to_value(&old).unwrap().get("sponsored").is_none());
    }

    #[test]
    fn a_copy_that_does_not_get_through_waits_longer_each_time() {
        let (id, name) = ("retry-test", "1700000000.zip");
        assert_eq!(copy_wait_left(id, name), None);
        let waits: Vec<u64> = (0..5).map(|_| copy_failed(id, name, "cut off")).collect();
        assert_eq!(waits, vec![60, 300, 900, 3600, 3600], "a few tries an hour at most");
        assert!(copy_wait_left(id, name).unwrap() > 3500);
        assert!(next_copy_try().unwrap() > 0);
        copy_went_up(id, name);
        assert_eq!(copy_wait_left(id, name), None);
    }

    #[test]
    fn a_replaced_copy_whose_wait_is_over_doesnt_hurry_the_next_try() {
        let (id, replaced, newer) = ("replaced-copy-test", "1700000000.zip", "1700000100.zip");
        let over = (1, crate::clock::Mark::now());
        TRIES.lock().unwrap().get_or_insert_with(Default::default).insert(copy_key(id, replaced), over);
        copy_failed(id, newer, "cut off");
        let next = next_copy_try();
        copy_went_up(id, replaced);
        copy_went_up(id, newer);
        assert!(next.is_some_and(|secs| secs > 30), "{next:?}");
    }

    #[test]
    fn a_full_cloud_stops_uploads_until_there_is_room() {
        const MB: u64 = 1024 * 1024;
        set_full(37 * MB);
        assert!(full_now());
        assert!(is_full(&Error::Msg(FULL_TEXT.into())));
        assert!(is_full(&Error::Msg("Your cloud saves are full (150 MB).".into())));
        // Not enough room for the copy it refused: still full.
        room_now(140 * MB, 150 * MB);
        assert!(full_now());
        room_now(100 * MB, 150 * MB);
        assert!(!full_now());
    }

    /// What the launcher makes of `body`, sent as the site's answer with `status`, and the address it
    /// was asked at. `cut`: the connection ends before the last byte.
    fn read_from_site(name: &str, status: &str, body: &'static str, cut: bool) -> (Res<Value>, String) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let here = format!("http://{}", l.local_addr().unwrap());
        let length = body.len() + usize::from(cut);
        let head = format!("HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n");
        std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let _ = c.read(&mut [0u8; 4096]);
            let _ = c.write_all(head.as_bytes());
            let _ = c.write_all(body.as_bytes());
        });
        // Its own site in net.rs's notes, so no other test sees it rest.
        let asked = format!("https://{name}.example/api/launcher.php");
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let said = rt.block_on(async {
            let http = reqwest::Client::builder().no_proxy().build().unwrap();
            let r = http.get(&here).send().await.unwrap();
            read_answer(r, &asked).await
        });
        (said, asked)
    }

    #[test]
    fn a_page_instead_of_the_answer_is_no_answer() {
        let (said, asked) = read_from_site("page-for-answer", "200 OK", "<html>Sign in to the network</html>", false);
        assert!(matches!(said, Err(Error::Net(_))), "{said:?}");
        assert!(crate::net::resting(&asked, false), "asked again after a rest, like after any trouble");
    }

    #[test]
    fn an_answer_that_was_cut_off_is_no_answer() {
        let (said, _) = read_from_site("cut-answer", "200 OK", r#"{"ok":true,"versions":[]"#, true);
        assert!(matches!(said, Err(Error::Net(_))), "{said:?}");
    }

    #[test]
    fn a_warning_in_front_of_the_answer_is_no_answer() {
        let (said, _) = read_from_site("warned-answer", "200 OK", r#"Warning: low memory {"ok":true}"#, false);
        assert!(matches!(said, Err(Error::Net(_))), "{said:?}");
    }

    #[test]
    fn json_that_isnt_an_object_is_no_answer() {
        let (said, _) = read_from_site("null-answer", "200 OK", "null", false);
        assert!(matches!(said, Err(Error::Net(_))), "{said:?}");
    }

    #[test]
    fn an_answer_that_leaves_things_out_is_still_an_answer() {
        let (said, asked) = read_from_site("short-answer", "200 OK", "{}", false);
        assert_eq!(said.unwrap(), json!({}));
        assert!(!crate::net::resting(&asked, false));
    }

    #[test]
    fn a_refusal_keeps_the_sites_own_words() {
        let (said, asked) = read_from_site("refused-answer", "400 Bad Request", r#"{"ok":false,"error":"Unknown request."}"#, false);
        assert!(matches!(&said, Err(Error::Msg(why)) if why == "Unknown request."), "{said:?}");
        assert!(!crate::net::resting(&asked, false), "it answered");
    }

    #[test]
    fn a_game_without_cloud_saves_has_an_empty_list() {
        assert!(copies_in(&json!({"ok": true, "versions": []})).unwrap().is_empty());
        assert!(copies_in(&json!({"ok": true})).unwrap().is_empty());
        assert!(copies_in(&json!({"ok": true, "versions": null})).unwrap().is_empty());
    }

    #[test]
    fn one_cloud_save_that_cant_be_read_is_not_no_cloud_saves() {
        assert!(copies_in(&json!({"versions": [{"v": "1", "made": 100}, {"v": "2", "made": "today"}]})).is_none());
        assert!(copies_in(&json!({"versions": "none"})).is_none());
        // What an older site leaves out of a copy doesn't make it unreadable.
        assert_eq!(copies_in(&json!({"versions": [{"v": "1"}]})).unwrap().len(), 1);
    }

    struct AccountDir(PathBuf);
    impl AccountDir {
        fn new() -> Self {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!("rl-account-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for AccountDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// What the badge above Play gets for this game, for whoever is signed in now (nothing synced).
    fn badge_list(dir: &Path, id: &str) -> Option<Vec<CloudCopy>> {
        peeked(id, "", &account_uid(dir))
    }

    fn other_pcs_save() -> Vec<CloudCopy> {
        vec![CloudCopy { v: "2".into(), hash: "from-other-pc".into(), ..Default::default() }]
    }

    #[test]
    fn a_list_kept_for_one_account_is_not_the_next_accounts() {
        let _one = PEEK_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = AccountDir::new();
        sign_in_for_tests(&dir.0, "a");
        keep_peek("peek-switch", "", &account_uid(&dir.0), &other_pcs_save());
        // Someone else signs in on this PC; neither has synced this game here. The list is still
        // kept (sign-in clears it too), but the account doesn't match.
        sign_in_for_tests(&dir.0, "b");
        assert!(badge_list(&dir.0, "peek-switch").is_none());
    }

    #[test]
    fn a_reply_asked_for_before_a_switch_stays_the_old_accounts() {
        let _one = PEEK_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = AccountDir::new();
        sign_in_for_tests(&dir.0, "a");
        let asked_as = account_uid(&dir.0);
        sign_in_for_tests(&dir.0, "b");
        forget_peeks();
        // The website's answer to a's question only comes now.
        keep_peek("peek-late", "", &asked_as, &other_pcs_save());
        assert!(badge_list(&dir.0, "peek-late").is_none());
        sign_in_for_tests(&dir.0, "a");
        assert_eq!(badge_list(&dir.0, "peek-late").map(|l| l.len()), Some(1));
    }

    #[test]
    fn the_same_account_uses_its_kept_list_for_a_few_minutes() {
        let _one = PEEK_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = AccountDir::new();
        sign_in_for_tests(&dir.0, "a");
        keep_peek("peek-kept", "", &account_uid(&dir.0), &other_pcs_save());
        assert_eq!(badge_list(&dir.0, "peek-kept").map(|l| l.len()), Some(1));
        // Older than PEEK_REST, it's asked again. (A PC up for less than that has no such mark.)
        if let Some(old) = crate::clock::Mark::now().checked_sub(PEEK_REST) {
            PEEKED.lock().unwrap().as_mut().unwrap().get_mut("peek-kept").unwrap().at = old;
            assert!(badge_list(&dir.0, "peek-kept").is_none());
        }
    }

    #[test]
    fn signing_out_forgets_the_kept_lists() {
        let _one = PEEK_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = AccountDir::new();
        sign_in_for_tests(&dir.0, "a");
        keep_peek("peek-out", "", &account_uid(&dir.0), &other_pcs_save());
        sign_out_for_tests(&dir.0);
        forget_peeks();
        sign_in_for_tests(&dir.0, "a");
        assert!(badge_list(&dir.0, "peek-out").is_none());
    }

    #[test]
    fn reading_a_plain_token_does_not_rewrite_the_account() {
        let dir = AccountDir::new();
        let saved = br#"{"token":"test-token","user":{"uid":"42","username":"Player","avatar":""}}"#;
        crate::secret::write_private(&file(&dir.0), saved).unwrap();
        assert_eq!(token(&dir.0).as_deref(), Some("test-token"));
        assert!(signed_in(&dir.0));
        assert_eq!(std::fs::read(file(&dir.0)).unwrap(), saved);
    }

    #[test]
    fn a_sign_in_that_cant_be_removed_isnt_told_as_signed_out() {
        let dir = AccountDir::new();
        // A folder in its place can't be removed as a file, on any system and for any user.
        std::fs::create_dir(file(&dir.0)).unwrap();
        let told = std::cell::Cell::new(false);
        assert!(sign_out_here(&dir.0, || told.set(true)).is_err());
        assert!(!told.get());
    }

    #[test]
    fn a_sign_in_that_is_gone_already_counts_as_signed_out() {
        let dir = AccountDir::new();
        let told = std::cell::Cell::new(false);
        sign_out_here(&dir.0, || told.set(true)).unwrap();
        assert!(told.get());
    }

    #[test]
    fn a_failed_account_replacement_keeps_the_previous_sign_in() {
        let dir = AccountDir::new();
        let mut account = Account { token: "previous-token".into(), ..Default::default() };
        store(&dir.0, &account);
        // A blocked staging path simulates a failed write without relying on user permissions.
        std::fs::create_dir(dir.0.join("account.json.tmp")).unwrap();
        account.token = "new-token".into();
        store(&dir.0, &account);
        assert_eq!(token(&dir.0).as_deref(), Some("previous-token"));
    }

    #[test]
    fn concurrent_account_refreshes_do_not_lose_the_sign_in() {
        let dir = AccountDir::new();
        let account = Account { token: "test-token".into(), user: User { uid: "42".into(), username: "Player".into(), ..Default::default() }, ..Default::default() };
        store(&dir.0, &account);
        let start = std::sync::Barrier::new(8);
        let missing = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for worker in 0..8 {
                let (path, account, start, missing) = (&dir.0, &account, &start, &missing);
                scope.spawn(move || {
                    start.wait();
                    for turn in 0..100 {
                        if worker % 2 == 0 {
                            let mut refreshed = account.clone();
                            refreshed.user.avatar = "a".repeat(4096 + worker * 31 + turn);
                            store(path, &refreshed);
                        }
                        if token(path).as_deref() != Some("test-token") {
                            missing.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                });
            }
        });
        assert_eq!(missing.load(Ordering::Relaxed), 0, "an account read observed an incomplete refresh");
        assert_eq!(token(&dir.0).as_deref(), Some("test-token"), "the next launch must still be signed in");
    }
}

#[cfg(test)]
mod child_retry_tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;

    struct Fixture(App);

    impl Fixture {
        fn new(games: Value) -> Self {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let dir = std::env::temp_dir().join(format!("rl-child-retry-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            std::fs::create_dir_all(dir.join("cache")).unwrap();
            let cat = json!({ "apps": [{ "id": "series", "games": games }] });
            std::fs::write(dir.join("cache/pc-catalog.json"), serde_json::to_vec(&cat).unwrap()).unwrap();
            let mut lib = crate::library::Library::default();
            lib.installed.insert("series".into(), Installed { id: "series".into(), path: dir.join("install"), cloud: Some(true), ..Default::default() });
            Self(App {
                dir, http: reqwest::Client::new(), lib: Mutex::new(lib), jobs: Mutex::default(),
                running: Mutex::default(), pids: Mutex::default(), started: Mutex::default(),
                download_slot: Arc::new(tokio::sync::Semaphore::new(1)), moving: Mutex::default(), uninstalling: Mutex::default(),
                overlay_open: AtomicBool::new(false), looked: Mutex::default(), headless: AtomicBool::new(false), saving: Default::default(),
            })
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0.dir);
        }
    }

    fn games() -> Value {
        json!([
            { "id": "first", "name": "First", "saves": ["{install}/first.sav"] },
            { "id": "second", "name": "Second", "saves": ["{install}/second.sav"] }
        ])
    }

    /// How long Play of `id` waits while the site gives no answer.
    fn short_wait(games: Value, id: &str) -> Option<std::time::Duration> {
        let fixture = Fixture::new(games);
        let g = game(&fixture.0, id).unwrap();
        silent_wait(&fixture.0, id, &g)
    }

    #[test]
    fn a_recomps_only_game_gets_the_short_wait() {
        assert_eq!(short_wait(json!([]), "series"), Some(SILENT_WAIT));
    }

    #[test]
    fn a_recomp_with_several_games_gets_no_short_wait() {
        assert_eq!(short_wait(games(), "series"), None);
    }

    #[test]
    fn one_game_of_several_gets_no_short_wait() {
        assert_eq!(short_wait(games(), "series--first"), None);
    }

    #[test]
    fn every_game_of_a_pack_runs_while_one_of_them_does() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        assert!(!crate::is_running(st, "series--first"));
        // Kept under the pack's id, whichever of its games was started.
        st.running.lock().unwrap().insert("series".into(), tokio::sync::oneshot::channel().0);
        assert!(crate::is_running(st, "series--first"));
        assert!(crate::is_running(st, "series--second"));
    }

    #[test]
    fn a_sync_says_close_the_game_only_while_it_runs() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        st.running.lock().unwrap().insert("series".into(), tokio::sync::oneshot::channel().0);
        let Err(Error::Msg(why)) = reserve_sync(st, "series") else { panic!("the sync went ahead") };
        assert_eq!(why, crate::CLOSE_FIRST);
    }

    #[test]
    fn a_sync_waits_until_a_game_told_to_close_has_ended() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        st.pids.lock().unwrap().insert("series".into(), 42);
        let Err(Error::Msg(why)) = reserve_sync(st, "series") else { panic!("the sync went ahead") };
        assert_eq!(why, crate::CLOSE_FIRST);
    }

    #[test]
    fn a_second_sync_says_the_saves_are_being_checked() {
        // Its own id: STARTING is shared by every test.
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        let _first = reserve_sync(st, "synced-twice").unwrap();
        let Err(Error::Msg(why)) = reserve_sync(st, "synced-twice") else { panic!("the second sync went ahead") };
        assert_eq!(why, crate::STARTING_OR_SAVES);
    }

    #[test]
    fn a_sync_is_refused_while_the_game_is_being_uninstalled() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        st.uninstalling.lock().unwrap().insert("series".into());
        let Err(Error::Msg(why)) = reserve_sync(st, "series") else { panic!("the sync went ahead") };
        assert_eq!(why, crate::UNINSTALLING);
    }

    #[test]
    fn one_game_of_several_is_not_synced_while_its_recomp_is_being_uninstalled() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        st.uninstalling.lock().unwrap().insert("series".into());
        assert!(folder_free(st, "series--first").is_err());
    }

    #[test]
    fn a_game_nobody_uninstalls_keeps_its_saves_in_reach() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        st.uninstalling.lock().unwrap().insert("other".into());
        assert!(folder_free(st, "series").is_ok());
        assert!(folder_free(st, "series--first").is_ok());
    }

    #[tokio::test]
    async fn retries_find_each_games_queued_save_under_its_full_id() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        sign_in_for_tests(&st.dir, "A");
        saves::set_state(&st.dir, "series", &saves::State { pending: Some("100.zip".into()), ..Default::default() });
        saves::set_state(&st.dir, "series--first", &saves::State { pending: Some("101.zip".into()), ..Default::default() });
        saves::set_state(&st.dir, "series--second", &saves::State { pending: Some("102.zip".into()), ..Default::default() });
        let mut queued = Vec::new();
        for id in pending_ids(st) {
            let (_busy, copy) = pending_copy(&st.dir, &id, &st.lib).await;
            if let Some(copy) = copy { queued.push((id, copy)); }
        }
        assert_eq!(queued, [("series".into(), "100.zip".into()), ("series--first".into(), "101.zip".into()), ("series--second".into(), "102.zip".into())]);
    }

    /// What the Saves page gets for a game: its line, if it has one.
    fn line_of(st: &App, id: &str) -> Option<Value> {
        overview(st)["games"].as_array().unwrap().iter().find(|x| x["id"] == id).cloned()
    }

    #[test]
    fn a_packs_games_with_their_own_saves_are_on_the_saves_page() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        sign_in_for_tests(&st.dir, "A");
        saves::set_state(&st.dir, "series--first", &saves::State { pending: Some("101.zip".into()), ..Default::default() });
        assert_eq!(line_of(st, "series--first").unwrap()["state"], "waiting");
        assert_eq!(line_of(st, "series--second").unwrap()["state"], "none");
        assert!(line_of(st, "series").is_none(), "the pack itself keeps no saves");
    }

    /// What a page is told of its games' saves, for a release with these games.
    fn told_of(games: Value, id: &str) -> &'static str {
        let fixture = Fixture::new(games);
        let g = game(&fixture.0, id).unwrap();
        games_with_saves(&fixture.0, id, &g)
    }

    #[test]
    fn a_pack_whose_games_all_keep_their_own_saves_says_so() {
        assert_eq!(told_of(games(), "series"), "all");
    }

    #[test]
    fn a_pack_where_only_some_games_keep_their_own_saves_says_so() {
        let some = json!([{ "id": "first", "name": "First", "saves": ["{install}/first.sav"] }, { "id": "second", "name": "Second", "saves": [] }]);
        assert_eq!(told_of(some, "series"), "some");
    }

    #[test]
    fn a_pack_whose_games_share_their_saves_is_like_any_release() {
        assert_eq!(told_of(json!([{ "id": "first", "name": "First" }, { "id": "second", "name": "Second" }]), "series"), "");
    }

    #[test]
    fn one_game_of_a_pack_is_told_nothing_of_the_others() {
        assert_eq!(told_of(games(), "series--first"), "");
    }

    #[test]
    fn one_game_in_several_editions_is_not_told_of_as_a_pack() {
        let editions = json!([
            { "id": "first", "name": "Game", "console": "switch", "saves": ["{install}/first.sav"] },
            { "id": "second", "name": "Game", "console": "ps4", "edition_of": "first", "saves": ["{install}/second.sav"] }
        ]);
        let fixture = Fixture::new(json!([]));
        let st = &fixture.0;
        let g = game(st, "series").unwrap();
        std::fs::create_dir_all(&g.path).unwrap();
        std::fs::write(g.path.join("recomplauncher.json"), json!({ "format": 1, "games": editions }).to_string()).unwrap();
        assert!(crate::games::one_game(&crate::games_of(st, "series", &g)).is_some());
        assert_eq!(games_with_saves(st, "series", &g), "");
    }

    /// From a version whose games shared the release's saves: the new one has no folder for it.
    #[test]
    fn a_packs_own_copy_from_before_is_still_listed_and_goes_back() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        let g = game(st, "series").unwrap();
        let save = g.path.join("saves/slot.sav");
        std::fs::create_dir_all(save.parent().unwrap()).unwrap();
        std::fs::write(&save, "old").unwrap();
        let shared = [saves::Spot { template: "{install}/saves".into(), from: "developer" }];
        saves::backup(&st.dir, "series", &shared, &g).unwrap();
        std::fs::remove_file(&save).unwrap();
        let now = spots_of(st, "series", &g);
        let copies = saves::list(&st.dir, "series", &g);
        assert!(now.is_empty() && copies.len() == 1);
        let file = saves::dir_of(&st.dir, "series", &g).join(&copies[0].name);
        saves::restore(&st.dir, "series", &file, &now, &g).unwrap();
        assert_eq!(std::fs::read_to_string(&save).unwrap(), "old");
    }

    #[test]
    fn a_save_this_pc_synced_is_one_in_the_cloud() {
        let fixture = Fixture::new(games());
        let dir = &fixture.0.dir;
        assert!(!seen_in_cloud(dir, "series", &saves::State::default()));
        assert!(seen_in_cloud(dir, "series", &saves::State { synced_hash: "a".into(), ..Default::default() }));
    }

    #[test]
    fn a_save_on_the_list_the_saves_tab_asked_for_is_one_in_the_cloud() {
        let _one = PEEK_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let fixture = Fixture::new(games());
        let dir = &fixture.0.dir;
        sign_in_for_tests(dir, "a");
        keep_peek("seen-empty", "", &account_uid(dir), &[]);
        keep_peek("seen-one", "", &account_uid(dir), &[CloudCopy { v: "2".into(), ..Default::default() }]);
        assert!(!seen_in_cloud(dir, "seen-empty", &saves::State::default()));
        assert!(seen_in_cloud(dir, "seen-one", &saves::State::default()));
    }

    #[test]
    fn a_game_nobody_said_the_save_folder_of_stays_on_the_saves_page() {
        let fixture = Fixture::new(json!([]));
        assert_eq!(line_of(&fixture.0, "series").unwrap()["known"], false);
    }

    #[test]
    fn who_named_a_folder_too_big_decides_what_to_do_about_it() {
        let from = |who| [saves::Spot { template: "{install}/save".into(), from: who }];
        let recomp = Installed::default();
        assert_eq!(sync_paused(&from("player"), &recomp), SYNC_PAUSED);
        assert_eq!(sync_paused(&from("developer"), &recomp), SYNC_PAUSED_SET);
        assert_eq!(sync_paused(&from("catalog"), &recomp), SYNC_PAUSED_SET);
    }

    #[test]
    fn a_program_with_no_reports_and_a_save_folder_too_big_asks_for_none() {
        let by = crate::plugin_games::AddedBy { no_reports: true, ..Default::default() };
        let program = Installed { added_by: Some(by), ..Default::default() };
        let spots = [saves::Spot { template: "{install}/save".into(), from: "developer" }];
        assert_eq!(sync_paused(&spots, &program), SYNC_PAUSED_NO_REPORTS);
    }

    #[test]
    fn a_kept_note_on_a_folder_too_big_follows_no_reports() {
        let d = std::env::temp_dir().join(format!("rl-note-no-reports-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        sign_in_for_tests(&d, "A");
        let spots = [saves::Spot { template: "{install}/save".into(), from: "developer" }];
        let mut g = Installed { id: "emu".into(), path: d.join("emu"), added_by: Some(Default::default()), ..Default::default() };
        note_folder_too_big(&d, "emu", Some(SYNC_PAUSED_SET.into()));
        assert_eq!(state_now(&d, "emu", &g, &spots).problem.unwrap().text, SYNC_PAUSED_SET);
        g.added_by.as_mut().unwrap().no_reports = true;
        assert_eq!(state_now(&d, "emu", &g, &spots).problem.unwrap().text, SYNC_PAUSED_NO_REPORTS);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn shared_saves_do_not_get_a_separate_child_retry() {
        let fixture = Fixture::new(json!([
            { "id": "first", "name": "First", "saves": ["{install}/first.sav"] },
            { "id": "shared", "name": "Shared" }
        ]));
        assert_eq!(pending_ids(&fixture.0), ["series", "series--first"]);
        assert!(game(&fixture.0, "series--shared").is_err());
    }

    #[test]
    fn invalid_child_declarations_never_become_retry_ids() {
        let mut list = games();
        list.as_array_mut().unwrap().push(json!({ "id": "../bad", "name": "Bad", "saves": ["{install}/bad.sav"] }));
        list.as_array_mut().unwrap().push(json!({ "id": "nameless", "saves": ["{install}/bad.sav"] }));
        let fixture = Fixture::new(list);
        assert_eq!(pending_ids(&fixture.0), ["series", "series--first", "series--second"]);
        assert!(game(&fixture.0, "series--../bad").is_err());
        assert!(game(&fixture.0, "series--nameless").is_err());
    }

    #[test]
    fn ordinary_installs_keep_their_existing_retry_id() {
        let fixture = Fixture::new(json!([]));
        assert_eq!(pending_ids(&fixture.0), ["series"]);
    }

    #[test]
    fn disabled_installs_do_not_select_parent_or_child_retries() {
        let fixture = Fixture::new(games());
        fixture.0.lib.lock().unwrap().installed.get_mut("series").unwrap().cloud = Some(false);
        assert!(pending_ids(&fixture.0).is_empty());
        assert_eq!(game(&fixture.0, "series--first").unwrap().cloud, Some(false));
    }

    #[test]
    fn a_game_never_switched_is_off_until_every_game_is_picked() {
        let fixture = Fixture::new(json!([]));
        fixture.0.lib.lock().unwrap().installed.get_mut("series").unwrap().cloud = None;
        assert!(pending_ids(&fixture.0).is_empty());
        assert_eq!(game(&fixture.0, "series").unwrap().cloud, Some(false));
    }

    #[test]
    fn a_game_never_switched_follows_every_game() {
        let fixture = Fixture::new(json!([]));
        {
            let mut l = fixture.0.lib.lock().unwrap();
            l.installed.get_mut("series").unwrap().cloud = None;
            l.settings.ui = json!({ "cloud_all": true });
        }
        assert_eq!(pending_ids(&fixture.0), ["series"]);
        assert_eq!(game(&fixture.0, "series").unwrap().cloud, Some(true));
    }

    #[test]
    fn picking_for_every_game_drops_a_games_own_switch() {
        let fixture = Fixture::new(json!([]));
        {
            let mut l = fixture.0.lib.lock().unwrap();
            l.installed.get_mut("series").unwrap().cloud = Some(false);
            l.settings.ui = json!({ "cloud_all": true });
            follow_every_game(&mut l);
        }
        assert_eq!(fixture.0.lib.lock().unwrap().installed["series"].cloud, None);
        assert_eq!(game(&fixture.0, "series").unwrap().cloud, Some(true));
    }

    #[test]
    fn a_game_switched_off_stays_off_with_every_game() {
        let fixture = Fixture::new(json!([]));
        {
            let mut l = fixture.0.lib.lock().unwrap();
            l.installed.get_mut("series").unwrap().cloud = Some(false);
            l.settings.ui = json!({ "cloud_all": true });
        }
        assert!(pending_ids(&fixture.0).is_empty());
        assert_eq!(game(&fixture.0, "series").unwrap().cloud, Some(false));
    }

    #[tokio::test]
    async fn a_waiting_child_retry_inherits_its_installs_cloud_setting() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        sign_in_for_tests(&st.dir, "A");
        assert_eq!(game(st, "series--first").unwrap().cloud, Some(true));
        saves::set_state(&st.dir, "series--first", &saves::State { pending: Some("101.zip".into()), ..Default::default() });
        let busy = BUSY.lock().await;
        let retry = pending_copy(&st.dir, "series--first", &st.lib);
        tokio::pin!(retry);
        assert!(futures_util::poll!(&mut retry).is_pending());
        st.lib.lock().unwrap().installed.get_mut("series").unwrap().cloud = Some(false);
        drop(busy);
        let (busy, pending) = retry.await;
        assert!(pending.is_none());
        assert_eq!(saves::state(&st.dir, "series--first").pending.as_deref(), Some("101.zip"));
        drop(busy);
        st.lib.lock().unwrap().installed.get_mut("series").unwrap().cloud = Some(true);
        let (_busy, pending) = pending_copy(&st.dir, "series--first", &st.lib).await;
        assert_eq!(pending.as_deref(), Some("101.zip"));
    }

    #[tokio::test]
    async fn a_copy_queued_under_one_account_is_not_sent_for_the_next() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        sign_in_for_tests(&st.dir, "A");
        saves::set_state(&st.dir, "series", &saves::State { pending: Some("100.zip".into()), ..Default::default() });
        sign_in_for_tests(&st.dir, "B");
        let (_busy, copy) = pending_copy(&st.dir, "series", &st.lib).await;
        assert_eq!(copy, None);
    }

    #[test]
    fn a_sync_that_finishes_after_an_account_switch_is_not_noted_for_the_new_one() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        let a = Account { token: "a-token".into(), user: User { uid: "A".into(), ..Default::default() }, ..Default::default() };
        sign_in_for_tests(&st.dir, "A");
        assert!(still_signed_in_as(&st.dir, &a, "series"));
        sign_in_for_tests(&st.dir, "B");
        assert!(!still_signed_in_as(&st.dir, &a, "series"));
    }

    #[test]
    fn another_accounts_sync_point_does_not_bring_in_this_accounts_cloud_save() {
        let fixture = Fixture::new(games());
        let st = &fixture.0;
        sign_in_for_tests(&st.dir, "A");
        let mut s = saves::State { last_hash: "unchanged".into(), ..Default::default() };
        s.mark_synced("unchanged", 100, "Desk-PC");
        saves::set_state(&st.dir, "series", &s);
        sign_in_for_tests(&st.dir, "B");
        let s = saves::state(&st.dir, "series");
        let b_cloud = [CloudCopy { v: "b1".into(), hash: "b-save".into(), ..Default::default() }];
        assert!(incoming(&s, &b_cloud).is_none());
        assert!(!should_restore(&s.last_hash, &s.synced_hash, "b-save", false));
    }
}

#[cfg(test)]
mod play_id_tests {
    use super::{larger_total, play_id, AccountPlay};
    use serde_json::json;

    fn data_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("rl-play-id-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_quick_menus_total_has_the_accounts_other_pcs_in_it() {
        let account = AccountPlay { uid: "1".into(), totals: json!({ "games": { "zelda": { "secs": 7200, "last": 5 } } }) };
        assert_eq!(larger_total(&account, "1", "zelda", 3600), 7200);
        assert_eq!(larger_total(&account, "1", "zelda", 9000), 9000, "this PC's newest session isn't on the website yet");
        assert_eq!(larger_total(&account, "1", "other", 60), 60);
        let none = AccountPlay { uid: "1".into(), totals: serde_json::Value::Null };
        assert_eq!(larger_total(&none, "1", "zelda", 3600), 3600);
    }

    #[test]
    fn another_accounts_total_isnt_shown() {
        let account = AccountPlay { uid: "1".into(), totals: json!({ "games": { "zelda": { "secs": 7200, "last": 5 } } }) };
        assert_eq!(larger_total(&account, "2", "zelda", 3600), 3600);
    }

    #[test]
    fn play_id_stays_the_same() {
        let dir = data_dir("same");
        let first = play_id(&dir);
        assert_eq!(first.len(), 32);
        assert_eq!(play_id(&dir), first);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn play_id_is_not_the_usage_id() {
        let dir = data_dir("apart");
        assert_ne!(play_id(&dir), crate::usage::install_id(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod sync_tests {
    use super::{first_time_paused, hold_for_pick, incoming, note_taken, should_restore, CloudCopy};
    use crate::saves::State;

    fn cloud(v: &str, hash: &str) -> CloudCopy {
        CloudCopy { v: v.into(), hash: hash.into(), ..Default::default() }
    }

    fn agreed_on(hash: &str) -> State {
        State { last_hash: hash.into(), synced_hash: hash.into(), ..Default::default() }
    }

    #[test]
    fn an_older_cloud_save_picked_on_purpose_stays_at_the_next_play() {
        let list = [cloud("2", "newest"), cloud("1", "older")];
        let mut s = agreed_on("newest");
        note_taken(&mut s, &list[1], &list[0]);
        assert_eq!(s.last_hash, "older");
        assert!(incoming(&s, &list).is_none(), "the newest copy isn't brought in over the one picked");
        assert!(!should_restore(&s.last_hash, &s.synced_hash, "newest", false));
    }

    #[test]
    fn the_newest_cloud_save_put_in_place_is_synced_with_it() {
        let list = [cloud("2", "newest"), cloud("1", "older")];
        let mut s = agreed_on("older");
        note_taken(&mut s, &list[0], &list[0]);
        assert_eq!((s.last_hash.as_str(), s.synced_hash.as_str()), ("newest", "newest"));
        assert!(incoming(&s, &list).is_none());
    }

    #[test]
    fn a_newer_save_from_another_pc_comes_in_on_play() {
        let list = [cloud("2", "from-other-pc"), cloud("1", "old")];
        assert_eq!(incoming(&agreed_on("old"), &list).map(|c| c.v.as_str()), Some("2"));
    }

    #[test]
    fn a_new_pc_with_no_saves_yet_gets_the_cloud_save_on_play() {
        let list = [cloud("1", "from-other-pc")];
        assert_eq!(incoming(&State::default(), &list).map(|c| c.v.as_str()), Some("1"));
    }

    #[test]
    fn the_save_in_the_game_now_is_not_incoming() {
        assert!(incoming(&agreed_on("same"), &[cloud("1", "same")]).is_none());
    }

    #[test]
    fn nothing_is_incoming_when_this_pc_changed_its_save_too() {
        let s = State { last_hash: "played-here".into(), synced_hash: "old".into(), ..Default::default() };
        assert!(incoming(&s, &[cloud("2", "from-other-pc")]).is_none());
    }

    #[test]
    fn nothing_is_incoming_while_a_conflict_waits_for_a_pick() {
        let s = State { conflict: Some("2".into()), ..agreed_on("old") };
        assert!(incoming(&s, &[cloud("2", "from-other-pc")]).is_none());
    }

    #[test]
    fn nothing_is_incoming_before_the_last_session_is_copied() {
        let s = State { after_play: true, ..agreed_on("old") };
        assert!(incoming(&s, &[cloud("2", "from-other-pc")]).is_none());
    }

    #[test]
    fn nothing_is_incoming_while_a_copy_waits_to_go_up() {
        let s = State { pending: Some("copy.zip".into()), ..agreed_on("old") };
        assert!(incoming(&s, &[cloud("2", "from-other-pc")]).is_none());
    }

    #[test]
    fn nothing_is_incoming_while_its_save_folder_is_too_big_to_read() {
        let problem = crate::saves::Problem { kind: "too-big-folder".into(), text: String::new(), at: 0 };
        let s = State { problem: Some(problem), ..agreed_on("old") };
        assert!(incoming(&s, &[cloud("2", "from-other-pc")]).is_none());
    }

    #[test]
    fn a_game_page_opened_again_uses_the_list_it_just_asked_for() {
        let _one = super::PEEK_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        super::keep_peek("peek-same", "synced", "a", &[cloud("2", "from-other-pc")]);
        assert_eq!(super::peeked("peek-same", "synced", "a").map(|l| l.len()), Some(1));
    }

    #[test]
    fn a_sync_since_the_last_look_asks_the_cloud_again() {
        let _one = super::PEEK_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        super::keep_peek("peek-synced", "before", "a", &[cloud("2", "from-other-pc")]);
        assert!(super::peeked("peek-synced", "after", "a").is_none());
    }

    #[test]
    fn nothing_is_incoming_from_an_empty_cloud() {
        assert!(incoming(&agreed_on("old"), &[]).is_none());
    }

    #[test]
    fn paused_sync_is_said_once_per_game() {
        assert!(first_time_paused("paused-a"));
        assert!(!first_time_paused("paused-a"));
        assert!(first_time_paused("paused-b"));
    }

    #[test]
    fn missing_local_saves_restore_even_when_the_cloud_has_not_changed() {
        // The game was reset/reinstalled, but the launcher still remembers its last sync.
        assert!(should_restore("", "last-save", "last-save", true));
    }

    const WHY: &str = "The save couldn't be written to its folder.";

    #[test]
    fn playing_without_the_cloud_save_this_pc_last_synced_never_uploads_over_it() {
        // Reinstalled on a PC that synced the cloud's save before, whose save folder is read-only now.
        let mut s = agreed_on("progress");
        assert!(hold_for_pick(&mut s, "v7", "progress", WHY));
        // The upload after the session goes up only when the cloud's save is the one last synced.
        assert_ne!(s.synced_hash, "progress");
    }

    #[test]
    fn playing_without_the_cloud_save_this_pc_last_synced_asks_the_player_to_pick() {
        let mut s = agreed_on("progress");
        hold_for_pick(&mut s, "v7", "progress", WHY);
        assert_eq!(s.conflict.as_deref(), Some("v7"));
        assert_eq!(s.sync_state(true, true), "conflict");
    }

    #[test]
    fn playing_without_a_cloud_save_from_another_pc_leaves_the_sync_as_it_was() {
        // The cloud changed since this PC's last sync: the upload already stops as a conflict.
        let mut s = agreed_on("progress");
        assert!(!hold_for_pick(&mut s, "v8", "from-other-pc", WHY));
        assert_eq!(s.synced_hash, "progress");
        assert!(s.conflict.is_none());
    }

    #[test]
    fn playing_without_the_cloud_save_keeps_why_for_the_games_page() {
        let mut s = agreed_on("progress");
        hold_for_pick(&mut s, "v8", "from-other-pc", WHY);
        assert_eq!(s.problem.map(|p| p.text).as_deref(), Some(WHY));
    }

    #[test]
    fn automatic_restore_preserves_existing_sync_and_conflict_rules() {
        for (local, synced, cloud, empty, restore) in [
            ("same", "same", "same", false, false),
            ("same", "previous", "same", false, false),
            ("previous", "previous", "new-cloud", false, true),
            ("new-local", "previous", "previous", false, false),
            ("new-local", "previous", "new-cloud", false, false),
            ("", "", "new-cloud", true, true),
            ("", "previous", "new-cloud", true, true),
            // Files whose checksums could not be read are not the same as missing files.
            ("", "previous", "previous", false, false),
        ] {
            assert_eq!(should_restore(local, synced, cloud, empty), restore, "local={local}, synced={synced}, cloud={cloud}, empty={empty}");
        }
    }

    #[tokio::test]
    async fn a_waiting_retry_does_not_keep_the_archive_superseded_by_a_restore() {
        use super::*;
        let dir = std::env::temp_dir().join(format!("rl-save-retry-{}", std::process::id()));
        let app = dir.join("app");
        let inst = dir.join("game");
        std::fs::create_dir_all(inst.join("save")).unwrap();
        let path = inst.join("save/slot.sav");
        let game = Installed { id: "g".into(), path: inst, cloud: Some(true), ..Default::default() };
        let mut library = crate::library::Library::default();
        library.installed.insert("g".into(), game.clone());
        let library = Mutex::new(library);
        let spots = vec![Spot { template: "{install}/save".into(), from: "developer" }];
        std::fs::write(&path, "chosen save").unwrap();
        let chosen = saves::backup(&app, "g", &spots, &game).unwrap().unwrap();
        std::fs::write(&path, "superseded save").unwrap();
        let queued = saves::backup(&app, "g", &spots, &game).unwrap().unwrap();
        saves::set_state(&app, "g", &saves::State { pending: Some(queued.name.clone()), ..Default::default() });

        // Restore owns BUSY. Poll the retry once so it really waits before completing restore.
        let restoring = BUSY.lock().await;
        let retry = pending_copy(&app, "g", &library);
        tokio::pin!(retry);
        assert!(futures_util::poll!(&mut retry).is_pending());
        saves::restore(&app, "g", &saves::dir_of(&app, "g", &game).join(&chosen.name), &spots, &game).unwrap();
        drop(restoring);

        let (_upload, pending) = retry.await;
        assert!(pending.is_none(), "read the queue after restore completes, not before waiting for it");
        assert_eq!(std::fs::read_to_string(path).unwrap(), "chosen save");
        assert!(saves::dir_of(&app, "g", &game).join(queued.name).is_file());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_waiting_retry_respects_cloud_saves_being_turned_off() {
        use super::*;
        let dir = std::env::temp_dir().join(format!("rl-save-retry-disabled-{}", std::process::id()));
        let mut library = crate::library::Library::default();
        library.installed.insert("g".into(), Installed { cloud: Some(true), ..Default::default() });
        let library = Mutex::new(library);
        sign_in_for_tests(&dir, "A");
        saves::set_state(&dir, "g", &saves::State { pending: Some("123.zip".into()), ..Default::default() });
        let busy = BUSY.lock().await;
        let retry = pending_copy(&dir, "g", &library);
        tokio::pin!(retry);
        assert!(futures_util::poll!(&mut retry).is_pending());
        library.lock().unwrap().installed.get_mut("g").unwrap().cloud = Some(false);
        drop(busy);
        let (upload, pending) = retry.await;
        assert!(pending.is_none(), "a disabled game must not upload after waiting for another save operation");
        assert_eq!(saves::state(&dir, "g").pending.as_deref(), Some("123.zip"), "keep the copy queued if cloud saves are enabled later");
        drop(upload);
        library.lock().unwrap().installed.get_mut("g").unwrap().cloud = Some(true);
        let (_upload, pending) = pending_copy(&dir, "g", &library).await;
        assert_eq!(pending.as_deref(), Some("123.zip"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn uploading_during_play_cannot_send_the_pre_restore_archive() {
        use super::*;
        let dir = std::env::temp_dir().join(format!("rl-save-upload-running-{}", std::process::id()));
        let app = dir.join("app");
        let inst = dir.join("game");
        std::fs::create_dir_all(inst.join("save")).unwrap();
        let path = inst.join("save/slot.sav");
        let game = Installed { id: "g".into(), path: inst, ..Default::default() };
        let spots = vec![Spot { template: "{install}/save".into(), from: "developer" }];
        std::fs::write(&path, "chosen save").unwrap();
        let chosen = saves::backup(&app, "g", &spots, &game).unwrap().unwrap();
        std::fs::write(&path, "superseded save").unwrap();
        let previous = saves::backup(&app, "g", &spots, &game).unwrap().unwrap();
        assert_eq!(upload_candidate(&app, "g", &game, true).unwrap().unwrap().hash, previous.hash);
        saves::restore(&app, "g", &saves::dir_of(&app, "g", &game).join(&chosen.name), &spots, &game).unwrap();
        assert!(matches!(upload_candidate(&app, "g", &game, true), Err(Error::Msg(_))), "ask the player to close the game rather than upload the superseded save");
        // Closing the game makes a current backup; Upload Now can then send the chosen save.
        saves::backup(&app, "g", &spots, &game).unwrap().unwrap();
        assert_eq!(upload_candidate(&app, "g", &game, false).unwrap().unwrap().hash, chosen.hash);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_emptied_save_folder_cannot_send_the_pre_restore_archive() {
        use super::*;
        let dir = std::env::temp_dir().join(format!("rl-save-upload-emptied-{}", std::process::id()));
        let app = dir.join("app");
        let inst = dir.join("game");
        std::fs::create_dir_all(inst.join("save")).unwrap();
        let path = inst.join("save/slot.sav");
        let game = Installed { id: "g".into(), path: inst, ..Default::default() };
        let spots = vec![Spot { template: "{install}/save".into(), from: "developer" }];
        std::fs::write(&path, "chosen save").unwrap();
        let chosen = saves::backup(&app, "g", &spots, &game).unwrap().unwrap();
        std::fs::write(&path, "superseded save").unwrap();
        saves::backup(&app, "g", &spots, &game).unwrap().unwrap();
        saves::restore(&app, "g", &saves::dir_of(&app, "g", &game).join(&chosen.name), &spots, &game).unwrap();
        let mut state = saves::state(&app, "g");
        state.synced_hash = chosen.hash.clone();
        saves::set_state(&app, "g", &state);
        std::fs::remove_file(&path).unwrap();
        assert!(saves::backup(&app, "g", &spots, &game).unwrap().is_none());
        assert!(upload_candidate(&app, "g", &game, false).unwrap().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
mod status_tests {
    use super::*;

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-cloud-status-{n}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn cloud_copy(v: &str) -> CloudCopy {
        CloudCopy { v: v.into(), ..Default::default() }
    }

    fn copy_made(when: u64, hash: &str) -> saves::Copy {
        saves::Copy { name: format!("{when}.zip"), when, size: 1, files: 1, hash: hash.into(), device: String::new(), played: 0, whole: true }
    }

    #[test]
    fn a_restored_save_is_dated_by_its_copy_not_by_when_it_was_written_back() {
        let copies = [copy_made(300, "new"), copy_made(100, "old")];
        assert_eq!(local_save_time(&copies, "old", 500), 100);
    }

    #[test]
    fn a_save_copied_twice_is_dated_by_its_first_copy() {
        let copies = [copy_made(400, "old"), copy_made(300, "new"), copy_made(100, "old")];
        assert_eq!(local_save_time(&copies, "old", 500), 100);
    }

    #[test]
    fn a_save_no_copy_holds_is_dated_by_its_files() {
        assert_eq!(local_save_time(&[copy_made(300, "new")], "changed", 500), 500);
    }

    #[test]
    fn a_session_started_is_open_until_its_save_is_copied() {
        let d = tmp("after-play");
        set_after_play(&d, "g", true);
        assert_eq!(open_sessions(&d.join("saves")), vec!["g".to_string()]);
        set_after_play(&d, "g", false);
        assert!(open_sessions(&d.join("saves")).is_empty());
    }

    #[test]
    fn a_game_with_no_open_session_is_not_finished_at_start() {
        let d = tmp("after-play-none");
        saves::set_state(&d, "g", &saves::State { last_hash: "a".into(), ..Default::default() });
        assert!(open_sessions(&d.join("saves")).is_empty());
    }

    #[test]
    fn the_newest_cloud_save_is_never_deleted() {
        assert!(!deletable(&[cloud_copy("new"), cloud_copy("old")], "new"));
    }

    #[test]
    fn an_older_cloud_save_can_be_deleted() {
        assert!(deletable(&[cloud_copy("new"), cloud_copy("old")], "old"));
    }

    #[test]
    fn delete_older_keeps_only_the_newest() {
        assert_eq!(older_copies(&[cloud_copy("new"), cloud_copy("mid"), cloud_copy("old")]), vec!["mid".to_string(), "old".to_string()]);
        assert!(older_copies(&[cloud_copy("new")]).is_empty());
        assert!(older_copies(&[]).is_empty());
    }

    #[test]
    fn a_cloud_save_that_is_not_there_is_not_deleted() {
        assert!(!deletable(&[cloud_copy("new"), cloud_copy("old")], "gone"));
    }

    #[test]
    fn save_folders_from_a_profile_the_release_has_are_the_developers() {
        let d = tmp("release-profile");
        std::fs::write(d.join("recomplauncher.json"), r#"{"format":1}"#).unwrap();
        let g = Installed { path: d, ..Default::default() };
        assert_eq!(named_spots(vec!["{install}/save".into()], vec![], &g)[0].from, "developer");
    }

    #[test]
    fn save_folders_from_a_profile_we_keep_are_recomplaunchers() {
        let g = Installed { path: tmp("our-profile"), ..Default::default() };
        assert_eq!(named_spots(vec!["{install}/save".into()], vec![], &g)[0].from, "catalog");
    }

    #[test]
    fn a_full_cloud_is_its_own_problem() {
        assert_eq!(problem_kind(&Error::Msg(FULL_TEXT.into())), "full");
    }

    #[test]
    fn a_copy_over_the_limit_is_too_big() {
        let e = Error::Msg("This save is too big for cloud saves (over 95 MB). It's kept on this PC.".into());
        assert_eq!(problem_kind(&e), "too-big-copy");
    }

    #[test]
    fn no_connection_is_offline() {
        assert_eq!(problem_kind(&Error::Net("Can't reach recomplauncher.com right now.".into())), "offline");
    }

    #[test]
    fn any_other_refusal_is_an_error() {
        assert_eq!(problem_kind(&Error::Msg("That copy is gone.".into())), "error");
    }

    #[test]
    fn a_failed_upload_is_remembered() {
        let d = tmp("failed");
        sign_in_for_tests(&d, "A");
        note_failure(&d, "g", &Error::Net("Can't reach recomplauncher.com right now.".into()));
        let p = saves::state(&d, "g").problem.unwrap();
        assert_eq!(p.kind, "offline");
        assert_eq!(p.text, "Can't reach recomplauncher.com right now.");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_conflict_is_not_recorded_as_a_problem() {
        let d = tmp("conflict");
        note_failure(&d, "g", &Error::Msg(SYNC_CONFLICT.into()));
        assert!(saves::state(&d, "g").problem.is_none());
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_readable_folder_again_clears_the_folder_problem() {
        let d = tmp("folder");
        sign_in_for_tests(&d, "A");
        note_folder_too_big(&d, "g", Some(SYNC_PAUSED.into()));
        assert_eq!(saves::state(&d, "g").problem.unwrap().kind, "too-big-folder");
        note_folder_too_big(&d, "g", None);
        assert!(saves::state(&d, "g").problem.is_none());
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_readable_folder_keeps_other_problems() {
        let d = tmp("folder-other");
        sign_in_for_tests(&d, "A");
        note_failure(&d, "g", &Error::Msg(FULL_TEXT.into()));
        note_folder_too_big(&d, "g", None);
        assert_eq!(saves::state(&d, "g").problem.unwrap().kind, "full");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_that_cant_be_written_is_said_and_the_next_copy_clears_it() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("not-copied");
        let app = d.join("app");
        sign_in_for_tests(&app, "A");
        // The folder the copies go in can't be written to (a full or read-only drive): a game kept
        // outside the libraries has its copies in the launcher's folder.
        let inst = d.join("mine").join("game");
        let protected = app.join("backups");
        std::fs::create_dir_all(&protected).unwrap();
        std::fs::create_dir_all(inst.join("save")).unwrap();
        std::fs::write(inst.join("save/slot.sav"), "a save").unwrap();
        let game = Installed { id: "g".into(), path: inst, files_in_place: true, ..Default::default() };
        let spots = vec![Spot { template: "{install}/save".into(), from: "catalog" }];
        let mode = |m| std::fs::set_permissions(&protected, std::fs::Permissions::from_mode(m)).unwrap();
        mode(0o555);
        // Root writes there anyway: nothing to check then.
        if std::fs::write(protected.join("probe"), "").is_ok() {
            mode(0o755);
            std::fs::remove_dir_all(d).unwrap();
            return;
        }
        let failed = saves::backup(&app, "g", &spots, &game);
        note_copy(&app, "g", &game, failed.as_ref().err());
        let p = saves::state(&app, "g").problem.unwrap();
        assert_eq!((p.kind.as_str(), p.text.as_str()), ("copy", NOT_COPIED));
        mode(0o755);
        let made = saves::backup(&app, "g", &spots, &game);
        assert!(made.as_ref().unwrap().is_some());
        note_copy(&app, "g", &game, made.as_ref().err());
        assert!(saves::state(&app, "g").problem.is_none());
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_copy_keeps_other_problems() {
        let d = tmp("copy-other");
        sign_in_for_tests(&d, "A");
        let game = Installed { id: "g".into(), ..Default::default() };
        note_failure(&d, "g", &Error::Msg(FULL_TEXT.into()));
        note_copy(&d, "g", &game, None);
        note_copy(&d, "g", &game, Some(&Error::Msg("A save folder that's too big.".into())));
        assert_eq!(saves::state(&d, "g").problem.unwrap().kind, "full");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn nothing_waits_without_a_queued_copy() {
        let local = vec![saves::Copy { name: "200.zip".into(), when: 200, size: 1, files: 1, hash: "b".into(), device: String::new(), played: 0, whole: true }];
        let s = saves::State { synced_hash: "a".into(), ..Default::default() };
        assert_eq!(waiting_copies(&local, &s), 0);
    }
}

#[cfg(test)]
mod progress_tests {
    use super::percent;

    #[test]
    fn half_a_save_sent_is_fifty_percent() {
        assert_eq!(percent(50, 100), 50);
    }

    #[test]
    fn percent_rounds_down_so_it_says_100_only_when_all_is_sent() {
        assert_eq!(percent(999, 1000), 99);
    }

    #[test]
    fn an_empty_save_is_all_sent() {
        assert_eq!(percent(0, 0), 100);
    }
}

#[cfg(test)]
mod home_tests {
    use super::home_ok;
    use serde_json::json;

    #[test]
    fn home_list_version_one_is_read() {
        assert!(home_ok(&json!({"v": 1, "items": []})));
    }

    #[test]
    fn home_list_of_a_newer_version_is_left_alone() {
        assert!(!home_ok(&json!({"v": 2, "items": []})));
    }

    #[test]
    fn home_list_without_items_is_left_alone() {
        assert!(!home_ok(&json!({"v": 1, "error": "Try again in a moment."})));
    }
}

#[cfg(test)]
mod android_tests {
    use super::*;

    #[test]
    fn a_pc_reads_the_save_places_it_always_did() {
        let e = json!({"saves": ["{local}/X"], "android_saves": ["{storage}/x"]});
        assert_eq!(catalog_saves(&e, false), vec!["{local}/X".to_string()]);
    }

    #[test]
    fn a_phone_reads_its_android_save_places_only_inside_shared_storage() {
        let e = json!({"saves": ["{local}/X"], "android_saves": ["{storage}/x", "{storage}/../y", "{storage}/Android/data/z"]});
        assert_eq!(catalog_saves(&e, true), vec!["{storage}/x".to_string()]);
    }

    #[test]
    fn a_phone_keeps_its_cloud_copies_apart_from_a_pcs() {
        assert_eq!(cloud_id_for("srb2kart", false), "srb2kart");
        assert_eq!(cloud_id_for("srb2kart", true), "srb2kart.android");
    }

    #[test]
    fn a_game_shares_phone_and_pc_saves_only_when_its_entry_says_so_and_names_phone_folders() {
        assert!(shares_saves(&json!({"android_saves_shared": true, "android_saves": ["{storage}/srb2kart"]}), false));
        assert!(!shares_saves(&json!({"android_saves": ["{storage}/srb2kart"]}), false));
        assert!(!shares_saves(&json!({"android_saves_shared": true}), false));
        assert!(!shares_saves(&json!({"android_saves_shared": true, "android_saves": ["{storage}/Android/data/com.x"]}), false));
        assert!(!shares_saves(&json!({"android_saves_shared": "yes", "android_saves": ["{storage}/srb2kart"]}), false));
    }

    #[test]
    fn a_phone_reads_the_developers_android_save_places_when_the_listing_has_none() {
        let e = json!({"launcher": {"android_saves": ["{storage}/MyGame/saves"], "android_saves_shared": true}});
        assert_eq!(catalog_saves(&e, true), vec!["{storage}/MyGame/saves".to_string()]);
        assert!(shares_saves(&e, false));
    }

    #[test]
    fn a_phone_reads_nothing_from_a_file_for_a_pc_build_alone() {
        let e = json!({"launcher": null, "launcher_for": {"windows": {"android_saves": ["{storage}/MyGame/saves"], "android_saves_shared": true}}});
        assert!(catalog_saves(&e, true).is_empty());
        assert!(!shares_saves(&e, true));
    }

    #[test]
    fn the_listings_android_save_places_win_over_the_developers() {
        let e = json!({"android_saves": ["{storage}/Fixed"], "launcher": {"android_saves": ["{storage}/Dev"], "android_saves_shared": true}});
        assert_eq!(catalog_saves(&e, true), vec!["{storage}/Fixed".to_string()]);
        assert!(!shares_saves(&e, false));
    }

    #[test]
    fn a_game_with_a_save_door_shares_phone_and_pc_saves_when_the_developer_says_so() {
        let e = json!({"launcher": {"android_saves_shared": true}});
        assert!(shares_saves(&e, true));
        assert!(!shares_saves(&e, false));
        assert!(shares_saves(&json!({"android_saves_shared": true}), true));
        assert!(!shares_saves(&json!({"launcher": {}}), true));
    }

    #[test]
    fn named_android_save_places_decide_sharing_even_with_a_save_door() {
        let e = json!({"android_saves": ["{storage}/Fixed"], "launcher": {"android_saves_shared": true}});
        assert!(!shares_saves(&e, true));
    }

    #[test]
    fn a_pc_never_reads_the_developers_android_save_places() {
        let e = json!({"launcher": {"android_saves": ["{storage}/MyGame/saves"]}});
        assert!(catalog_saves(&e, false).is_empty());
    }
}

#[cfg(test)]
mod support_tests {
    use super::*;

    #[test]
    fn the_support_wall_is_read_by_tier_with_the_ko_fi_names() {
        let body = json!({"ok": true, "patreon": "https://www.patreon.com/x", "kofi": "https://ko-fi.com/x",
            "tiers": {"ultra": [{"name": "Ana", "profile": "ana", "avatar": "/media/avatars/a.png", "since": "Dec 2026"}], "spark": [{"name": "Cy"}]},
            "kofiNames": [{"name": "Bo"}]});
        let wall = support_wall(body.to_string().as_bytes()).unwrap();
        assert_eq!(wall.tiers.ultra, vec![WallName { name: "Ana".into(), profile: "ana".into(), avatar: "/media/avatars/a.png".into() }]);
        assert_eq!(wall.tiers.spark[0].name, "Cy");
        assert_eq!(serde_json::to_value(&wall).unwrap()["kofiNames"][0]["name"], "Bo");
    }

    #[test]
    fn a_wall_with_nobody_on_a_tier_is_read() {
        let wall = support_wall(br#"{"ok":true,"patreon":"","kofi":"https://ko-fi.com/x","tiers":[],"kofiNames":[]}"#).unwrap();
        assert_eq!(wall.tiers, SupportTiers::default());
    }

    #[test]
    fn an_answer_that_isnt_the_wall_is_an_error() {
        assert!(support_wall(b"<html>").is_err());
    }

    #[test]
    fn the_accounts_tier_is_kept_with_the_account() {
        let u: User = serde_json::from_value(json!({"uid": "1", "supporter": {"tier": "boost", "name": "Boost"}})).unwrap();
        assert_eq!(serde_json::to_value(&u).unwrap()["supporter"]["tier"], "boost");
        let none: User = serde_json::from_value(json!({"uid": "1", "supporter": null})).unwrap();
        assert_eq!(none.supporter, None);
        let linked: User = serde_json::from_value(json!({"uid": "1", "patreon": {"linked": true}})).unwrap();
        assert_eq!(serde_json::to_value(&linked).unwrap()["patreon"]["linked"], true);
    }
}

#[cfg(test)]
mod settled_tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn a_cancelled_start_waits_between_two_saves_of_a_closed_game() {
        let step = AfterStep::begin();
        assert!(tokio::time::timeout(Duration::from_millis(200), settled()).await.is_err());
        drop(step);
        assert!(tokio::time::timeout(Duration::from_secs(10), settled()).await.is_ok());
    }
}

#[cfg(test)]
mod deadline_tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn without_a_deadline_the_usual_wait_holds() {
        assert_eq!(left_until(None, DOWNLOAD_WAIT), DOWNLOAD_WAIT);
    }

    #[test]
    fn a_passed_deadline_leaves_no_time() {
        let by = Instant::now() - Duration::from_secs(1);
        assert_eq!(left_until(Some(by), DOWNLOAD_WAIT), Duration::ZERO);
    }

    #[test]
    fn a_request_still_going_at_the_deadline_is_cut_short() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        let by = Instant::now() + Duration::from_millis(20);
        let cut = rt.block_on(async { within(Some(by), tokio::time::sleep(Duration::from_secs(5))).await });
        assert!(cut.is_none());
    }

    #[test]
    fn a_request_done_before_the_deadline_keeps_its_answer() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        let by = Instant::now() + Duration::from_secs(5);
        let done = rt.block_on(async { within(Some(by), async { 7 }).await });
        assert_eq!(done, Some(7));
    }
}

/// Play while the site hasn't been answering. None: the game starts with this PC's save.
#[cfg(test)]
mod silent_site_tests {
    use super::*;
    use std::time::Duration;
    use tokio::sync::oneshot;
    use tokio::time::timeout;

    const MOMENT: Duration = Duration::from_millis(10);
    const LONG: Duration = Duration::from_secs(10);

    #[tokio::test]
    async fn play_goes_on_when_the_site_stays_silent() {
        let ask = std::future::pending::<u8>();
        let play = waited_for(None, Some(MOMENT), ask, async { true });
        assert_eq!(timeout(LONG, play).await, Ok(None));
    }

    #[tokio::test]
    async fn an_answer_after_play_went_on_is_still_heard() {
        let (answers, site) = oneshot::channel::<()>();
        let (hears, heard) = oneshot::channel::<()>();
        let ask = async move {
            let _ = site.await;
            let _ = hears.send(());
        };
        let play = waited_for(None, Some(MOMENT), ask, async { true });
        assert_eq!(timeout(LONG, play).await, Ok(None));
        answers.send(()).unwrap();
        assert_eq!(timeout(LONG, heard).await, Ok(Ok(())));
    }

    #[tokio::test]
    async fn a_site_thats_back_is_heard_before_play() {
        let ask = async {
            tokio::time::sleep(MOMENT).await;
            7
        };
        assert_eq!(waited_for(None, Some(LONG), ask, async { true }).await, Some(7));
    }

    #[tokio::test]
    async fn without_a_save_here_play_waits_for_the_clouds() {
        let ask = async {
            tokio::time::sleep(MOMENT * 20).await;
            7
        };
        assert_eq!(waited_for(None, Some(MOMENT), ask, async { false }).await, Some(7));
    }

    /// A game with one save file in the only place it keeps saves.
    fn game_with_a_save(name: &str, place: &str) -> (Installed, Vec<Spot>) {
        let path = std::env::temp_dir().join(format!("rl-silent-site-{name}-{}", std::process::id()));
        let g = Installed { id: "g".into(), path, ..Default::default() };
        let spots = vec![Spot { template: place.into(), from: "developer" }];
        let folder = saves::resolve_for(place, &g);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("slot.sav"), "a save").unwrap();
        (g, spots)
    }

    #[test]
    fn saves_in_a_folder_count_as_here() {
        let (g, spots) = game_with_a_save("folder", "{install}/save");
        let here = has_saves(&g.path.join("app"), "g", &spots, &g);
        std::fs::remove_dir_all(&g.path).unwrap();
        assert!(here);
    }

    #[test]
    fn an_old_copy_of_saves_behind_a_door_doesnt_count_as_here() {
        let (g, spots) = game_with_a_save("door", "{door}/0");
        let copied = saves::collect(&spots, &g).len();
        let here = has_saves(&g.path.join("app"), "g", &spots, &g);
        std::fs::remove_dir_all(&g.path).unwrap();
        assert_eq!(copied, 1);
        assert!(!here);
    }
}

/// Copies put back on purpose, with real save folders: what the next Play does about the cloud's
/// newest save, and whether the save made then may go up over it.
#[cfg(test)]
mod put_back_tests {
    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("rl-put-back-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    struct Pc {
        app: PathBuf,
        game: Installed,
        spots: Vec<Spot>,
        /// The one of `spots` its game saves in.
        used: usize,
    }

    /// A save in the cloud, and the archive the website holds for it.
    struct Sent {
        copy: CloudCopy,
        archive: PathBuf,
    }

    #[derive(Debug, PartialEq)]
    enum Play {
        KeepsThisPcs,
        TakesTheClouds,
        Asks,
    }

    impl Pc {
        fn new(dir: &Folder, name: &str) -> Self {
            let app = dir.0.join(name).join("app");
            let path = dir.0.join(name).join("game");
            std::fs::create_dir_all(&path).unwrap();
            sign_in_for_tests(&app, "A");
            let game = Installed { id: "g".into(), path, cloud: Some(true), ..Default::default() };
            let mut pc = Self { app, game, spots: vec![], used: 0 };
            pc.saves_in(&["{install}/save"]);
            pc
        }

        fn saves_in(&mut self, folders: &[&str]) {
            self.spots = folders.iter().map(|f| Spot { template: f.to_string(), from: "developer" }).collect();
        }

        fn slot(&self) -> PathBuf {
            self.slot_in(self.used)
        }

        fn slot_in(&self, place: usize) -> PathBuf {
            saves::resolve_for(&self.spots[place].template, &self.game).join("slot.sav")
        }

        /// A session: the game writes its save, and the launcher copies it.
        fn plays(&self, text: &str) -> saves::Copy {
            std::fs::create_dir_all(self.slot().parent().unwrap()).unwrap();
            std::fs::write(self.slot(), text).unwrap();
            saves::backup(&self.app, "g", &self.spots, &self.game).unwrap().unwrap()
        }

        fn archive(&self, copy: &saves::Copy) -> PathBuf {
            saves::dir_of(&self.app, "g", &self.game).join(&copy.name)
        }

        fn sends(&self, v: &str, text: &str) -> Sent {
            let made = self.plays(text);
            let copy = CloudCopy { v: v.into(), hash: made.hash.clone(), made: made.when, ..Default::default() };
            self.synced_with(&copy);
            Sent { copy, archive: self.archive(&made) }
        }

        /// A session, and the copy the launcher sends up after it, if any.
        fn sends_what_goes_up(&self, text: &str) -> Option<Sent> {
            self.plays(text);
            let up = newest_unsent(&self.app, "g", &self.game)?;
            let copy = CloudCopy { v: "1".into(), hash: up.hash.clone(), made: up.when, ..Default::default() };
            Some(Sent { copy, archive: self.archive(&up) })
        }

        fn synced_with(&self, c: &CloudCopy) {
            let mut s = saves::state(&self.app, "g");
            s.mark_synced(&c.hash, c.made, &c.device);
            saves::set_state(&self.app, "g", &s);
        }

        /// What take_cloud does once the copy is downloaded.
        fn takes(&self, sent: &Sent, newest: &Sent) {
            saves::restore(&self.app, "g", &sent.archive, &self.spots, &self.game).unwrap();
            let mut s = saves::state(&self.app, "g");
            note_taken(&mut s, &sent.copy, &newest.copy);
            saves::set_state(&self.app, "g", &s);
        }

        /// What check_saves decides before Play, in its order.
        fn at_play(&self, newest: &Sent) -> Play {
            let (entries, _, local, _) = saves::current(&self.app, "g", &self.spots, &self.game);
            let synced = saves::state(&self.app, "g").synced_hash;
            let cloud = &newest.copy.hash;
            if *cloud == local {
                return Play::KeepsThisPcs;
            }
            if should_restore(&local, &synced, cloud, entries.is_empty()) {
                return Play::TakesTheClouds;
            }
            if *cloud == synced { Play::KeepsThisPcs } else { Play::Asks }
        }

        /// Whether the save of a session played now goes up over the cloud's newest (upload_one).
        fn next_save_goes_over(&self, newest: &Sent) -> bool {
            self.plays("played after the restore");
            let waiting = newest_unsent(&self.app, "g", &self.game).is_some();
            waiting && saves::state(&self.app, "g").synced_hash == newest.copy.hash
        }

        fn save(&self) -> String {
            std::fs::read_to_string(self.slot()).unwrap()
        }
    }

    /// A library game whose save place was picked by hand: the launcher's backup folder of it.
    fn saves_in_its_backup_folder(dir: &Folder) -> Pc {
        let library = dir.0.join("lib");
        let app = dir.0.join("app");
        let game = Installed { id: "g".into(), path: library.join("Game"), cloud: Some(true), ..Default::default() };
        std::fs::create_dir_all(&game.path).unwrap();
        crate::library::add_library_for_tests(&library);
        sign_in_for_tests(&app, "A");
        let backups = crate::backups_dir(&app, &game);
        std::fs::create_dir_all(backups.join("saves")).unwrap();
        let spots = vec![Spot { template: backups.to_string_lossy().into_owned(), from: "player" }];
        Pc { app, game, spots, used: 0 }
    }

    #[test]
    fn a_cloud_save_can_be_put_in_a_folder_that_holds_the_launchers_copies() {
        let dir = Folder::new("in-backups");
        let pc = saves_in_its_backup_folder(&dir);
        let sent = Pc::new(&dir, "deck").sends("1", "from the deck");
        let bytes = std::fs::read(&sent.archive).unwrap();
        let checked = saves::current(&pc.app, "g", &pc.spots, &pc.game).2;
        let put = put_in_place(&pc.app, "g", "1", &bytes, &pc.spots, &pc.game, Some(&checked), false);
        assert_eq!(put.map_err(|e| e.to_string()), Ok(1));
    }

    #[test]
    fn a_save_made_during_the_download_is_asked_about_the_next_time() {
        let dir = Folder::new("asked");
        let pc = Pc::new(&dir, "desk");
        // The cloud's newest is the one last synced, and the saves here were gone.
        let newest = pc.sends("1", "newest");
        pc.plays("made meanwhile");
        ask_next_time(&pc.app, "g", &newest.copy);
        assert_eq!(pc.at_play(&newest), Play::Asks);
        assert_eq!(saves::state(&pc.app, "g").conflict.as_deref(), Some("1"));
    }

    #[test]
    fn an_older_cloud_save_is_played_and_goes_up_as_the_newest() {
        let dir = Folder::new("older");
        let pc = Pc::new(&dir, "desk");
        let older = pc.sends("1", "older");
        let newest = pc.sends("2", "newest");
        pc.takes(&older, &newest);
        assert_eq!(pc.at_play(&newest), Play::KeepsThisPcs);
        assert_eq!(pc.save(), "older");
        assert!(pc.next_save_goes_over(&newest));
    }

    #[test]
    fn a_save_another_pc_sends_after_the_pick_is_asked_about() {
        let dir = Folder::new("sent-after");
        let pc = Pc::new(&dir, "desk");
        let older = pc.sends("1", "older");
        let newest = pc.sends("2", "newest");
        pc.takes(&older, &newest);
        let later = Pc::new(&dir, "deck").sends("3", "from the deck");
        assert_eq!(pc.at_play(&later), Play::Asks);
        assert!(!pc.next_save_goes_over(&later));
    }

    #[test]
    fn a_newer_cloud_save_the_player_had_not_seen_is_asked_about() {
        let dir = Folder::new("unseen");
        let pc = Pc::new(&dir, "desk");
        let older = pc.sends("1", "older");
        pc.sends("2", "newest the tab showed");
        let unseen = Pc::new(&dir, "deck").sends("3", "from the deck");
        pc.takes(&older, &unseen);
        assert_eq!(pc.at_play(&unseen), Play::Asks);
        assert!(!pc.next_save_goes_over(&unseen));
    }

    #[test]
    fn picking_the_last_synced_cloud_save_asks_about_an_unseen_newer_one() {
        let dir = Folder::new("unseen-synced");
        let pc = Pc::new(&dir, "desk");
        let synced = pc.sends("1", "last synced");
        let unseen = Pc::new(&dir, "deck").sends("2", "from the deck");
        pc.takes(&synced, &unseen);
        assert_eq!(pc.at_play(&unseen), Play::Asks);
        assert!(!pc.next_save_goes_over(&unseen));
    }

    #[test]
    fn an_older_save_put_in_a_former_folder_does_not_let_this_pcs_go_over_the_newest() {
        let dir = Folder::new("folder-count");
        let mut pc = Pc::new(&dir, "desk");
        let older = pc.sends("1", "older");
        pc.saves_in(&["{install}/new", "{install}/more"]);
        pc.sends("2", "last synced");
        pc.plays("played here since");
        let newest = Pc::new(&dir, "deck").sends("3", "from the deck");
        pc.takes(&older, &newest);
        assert_eq!(pc.save(), "played here since", "the copy went into the folder it was made from");
        assert_eq!(pc.at_play(&newest), Play::Asks);
        assert!(!pc.next_save_goes_over(&newest));
    }

    /// A PC that hasn't copied this game's save yet takes one from the cloud into the folder it was
    /// made from, and that fails after what the folder held was copied.
    #[test]
    fn a_former_folders_save_is_never_sent_as_this_pcs() {
        let dir = Folder::new("former-not-sent");
        let cloud = Pc::new(&dir, "deck").sends("1", "from the deck");
        let mut pc = Pc::new(&dir, "desk");
        std::fs::create_dir_all(pc.slot().with_extension("rl-part")).unwrap();
        std::fs::write(pc.slot(), "in the former folder").unwrap();
        pc.saves_in(&["{install}/new", "{install}/more"]);

        assert!(saves::restore(&pc.app, "g", &cloud.archive, &pc.spots, &pc.game).is_err());

        assert_eq!(saves::list(&pc.app, "g", &pc.game).len(), 1);
        assert!(newest_unsent(&pc.app, "g", &pc.game).is_none());
    }

    /// One of this PC's two save folders gets too big to look through, and a second PC takes what
    /// goes up from here.
    #[test]
    fn a_second_pc_keeps_its_saves_when_a_folder_is_too_big_on_this_one() {
        let dir = Folder::new("left-out");
        let (mut desk, mut deck) = (Pc::new(&dir, "desk"), Pc::new(&dir, "deck"));
        desk.saves_in(&["{install}/save", "{install}/more"]);
        deck.saves_in(&["{install}/save", "{install}/more"]);
        let other = deck.game.path.join("more/other.sav");
        std::fs::create_dir_all(other.parent().unwrap()).unwrap();
        std::fs::write(&other, "other").unwrap();
        deck.plays("on the deck");

        crate::saves::tests::fill_past_the_limit(&desk.game.path.join("more"));
        let sent = desk.sends_what_goes_up("on the desk");
        if let Some(sent) = &sent {
            deck.takes(sent, sent);
        }

        assert_eq!(std::fs::read_to_string(&other).unwrap(), "other");
        assert_eq!(saves::list(&desk.app, "g", &desk.game).len(), 1, "its copy stays on the PC that made it");
    }

    /// A game that saves in another folder on each system, with every folder in its list.
    const PER_SYSTEM: [&str; 3] = ["{install}/portable", "{install}/config", "{install}/local"];
    /// Two places that are one folder, as {config} and {local} are on a Mac.
    const ON_A_MAC: [&str; 2] = ["{data}/saves", "{install}/recompdata/saves"];
    const ON_WINDOWS: [&str; 2] = ["{install}/config", "{install}/local"];

    fn pc_saving_in(dir: &Folder, name: &str, places: &[&str], used: usize) -> Pc {
        let mut pc = Pc::new(dir, name);
        pc.saves_in(places);
        pc.used = used;
        pc
    }

    fn windows_and_linux(dir: &Folder) -> (Pc, Pc) {
        (pc_saving_in(dir, "windows", &PER_SYSTEM, 2), pc_saving_in(dir, "linux", &PER_SYSTEM, 1))
    }

    /// A copy as it comes from another PC. All PCs here run on this one, so its name and its places
    /// (folders of their own there, one folder on a Mac) are written in afterwards.
    fn from_another_pc(sent: Sent, places: &[&str]) -> Sent {
        rewritten(sent, |man| {
            man["device"] = "another PC".into();
            man["spots"] = json!(places);
            // As a launcher from before copies said it.
            man.as_object_mut().unwrap().remove("build");
        })
    }

    /// The copy with something else in its `rlsave.json`.
    fn rewritten(sent: Sent, change: impl Fn(&mut Value)) -> Sent {
        let man = saves::manifest(&sent.archive).unwrap();
        let mut said = serde_json::to_value(&man).unwrap();
        change(&mut said);
        let archive = sent.archive.with_extension(if sent.archive.extension().unwrap() == "zip" { "download" } else { "again" });
        let mut from = zip::ZipArchive::new(std::fs::File::open(&sent.archive).unwrap()).unwrap();
        let mut to = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
        to.start_file("rlsave.json", zip::write::SimpleFileOptions::default()).unwrap();
        serde_json::to_writer(&mut to, &said).unwrap();
        for f in &man.files {
            to.raw_copy_file(from.by_name(&format!("{}/{}", f.spot, f.rel)).unwrap()).unwrap();
        }
        to.finish().unwrap();
        Sent { copy: sent.copy, archive }
    }

    #[test]
    fn a_pc_with_no_save_yet_takes_no_save_away_on_the_first_one() {
        let dir = Folder::new("systems-none");
        let (windows, linux) = windows_and_linux(&dir);
        let first = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&first, &first);
        let second = from_another_pc(linux.sends("2", "linux 1h"), &PER_SYSTEM);
        assert_eq!(windows.at_play(&second), Play::TakesTheClouds);
        windows.takes(&second, &second);
        assert_eq!(windows.save(), "windows 50h");
    }

    #[test]
    fn picking_another_systems_cloud_save_leaves_the_save_the_game_reads() {
        let dir = Folder::new("systems-cloud");
        let (windows, linux) = windows_and_linux(&dir);
        linux.plays("linux 30h");
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        assert_eq!(linux.at_play(&cloud), Play::Asks);
        linux.takes(&cloud, &cloud);
        assert_eq!(linux.save(), "linux 30h");
    }

    #[test]
    fn a_save_kept_on_one_system_takes_none_away_on_the_other() {
        let dir = Folder::new("systems-local");
        let (windows, linux) = windows_and_linux(&dir);
        windows.sends("1", "windows 50h");
        let kept = from_another_pc(linux.sends("2", "linux 30h"), &PER_SYSTEM);
        assert_eq!(windows.at_play(&kept), Play::TakesTheClouds, "nobody is asked on Windows");
        windows.takes(&kept, &kept);
        assert_eq!(windows.save(), "windows 50h");
    }

    #[test]
    fn a_save_both_systems_changed_stays_in_the_folder_the_game_reads() {
        let dir = Folder::new("systems-both");
        let (windows, linux) = windows_and_linux(&dir);
        let first = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&first, &first);
        linux.plays("linux 1h, offline");
        let second = from_another_pc(windows.sends("2", "windows 51h"), &PER_SYSTEM);
        assert_eq!(linux.at_play(&second), Play::Asks);
        linux.takes(&second, &second);
        assert_eq!(linux.save(), "linux 1h, offline");
    }

    /// A Mac, and a Windows PC that has the Mac's save and played on: what Windows sends has both.
    fn mac_and_windows(dir: &Folder) -> (Pc, Pc, Sent) {
        let mac = pc_saving_in(dir, "mac", &ON_A_MAC, 0);
        let windows = pc_saving_in(dir, "windows", &ON_WINDOWS, 0);
        let first = from_another_pc(mac.sends("1", "mac 1h"), &ON_WINDOWS);
        windows.takes(&first, &first);
        let both = from_another_pc(windows.sends("2", "windows 2h"), &ON_A_MAC);
        (mac, windows, both)
    }

    #[test]
    fn a_mac_gets_the_newer_of_two_saves_for_one_folder() {
        let dir = Folder::new("mac-newer");
        let (mac, _, both) = mac_and_windows(&dir);
        assert_eq!(mac.at_play(&both), Play::TakesTheClouds);
        mac.takes(&both, &both);
        assert_eq!(mac.save(), "windows 2h");
    }

    #[test]
    fn a_mac_that_played_on_knows_the_old_save_from_its_last_sync() {
        let dir = Folder::new("mac-synced");
        let (mac, windows, both) = mac_and_windows(&dir);
        mac.takes(&both, &both);
        mac.plays("mac 3h, offline");
        let newer = from_another_pc(windows.sends("3", "windows 3h"), &ON_A_MAC);
        assert_eq!(mac.at_play(&newer), Play::Asks);
        mac.takes(&newer, &newer);
        assert_eq!(mac.save(), "windows 3h");
    }

    #[test]
    fn a_mac_can_take_the_cloud_save_it_last_synced_again() {
        let dir = Folder::new("mac-again");
        let (mac, _, both) = mac_and_windows(&dir);
        mac.takes(&both, &both);
        mac.plays("mac 3h");
        mac.takes(&both, &both);
        assert_eq!(mac.save(), "windows 2h");
    }

    #[test]
    fn a_mac_that_takes_the_same_cloud_save_twice_keeps_the_newer_one() {
        let dir = Folder::new("mac-twice");
        let (mac, _, both) = mac_and_windows(&dir);
        mac.takes(&both, &both);
        mac.takes(&both, &both);
        assert_eq!(mac.save(), "windows 2h");
    }

    #[test]
    fn a_mac_keeps_the_newer_save_when_only_another_file_changed() {
        let dir = Folder::new("mac-other-file");
        let on_a_mac = [ON_A_MAC[0], ON_A_MAC[1], "{install}/states"];
        let on_windows = [ON_WINDOWS[0], ON_WINDOWS[1], "{install}/states"];
        let mac = pc_saving_in(&dir, "mac", &on_a_mac, 0);
        let windows = pc_saving_in(&dir, "windows", &on_windows, 0);
        let first = from_another_pc(mac.sends("1", "mac 1h"), &on_windows);
        windows.takes(&first, &first);
        let both = from_another_pc(windows.sends("2", "windows 2h"), &on_a_mac);
        mac.takes(&both, &both);
        std::fs::create_dir_all(windows.slot_in(2).parent().unwrap()).unwrap();
        std::fs::write(windows.slot_in(2), "a state").unwrap();
        let with_a_state = from_another_pc(windows.sends("3", "windows 2h"), &on_a_mac);
        mac.takes(&with_a_state, &with_a_state);
        assert_eq!(mac.save(), "windows 2h");
        assert_eq!(std::fs::read_to_string(mac.slot_in(2)).unwrap(), "a state");
    }

    #[test]
    fn a_mac_can_take_a_cloud_save_again_after_it_sent_its_own() {
        let dir = Folder::new("mac-sent");
        let (mac, _, both) = mac_and_windows(&dir);
        mac.takes(&both, &both);
        mac.sends("3", "mac 3h");
        mac.takes(&both, &both);
        assert_eq!(mac.save(), "windows 2h");
    }

    #[test]
    fn a_mac_gets_the_old_save_the_player_went_back_to_on_windows() {
        let dir = Folder::new("mac-went-back");
        let (mac, windows, both) = mac_and_windows(&dir);
        mac.takes(&both, &both);
        let own = from_another_pc(mac.sends("3", "mac 3h"), &ON_WINDOWS);
        windows.takes(&own, &own);
        let went_back = from_another_pc(windows.sends("4", "mac 1h"), &ON_A_MAC);
        mac.takes(&went_back, &went_back);
        assert_eq!(mac.save(), "mac 1h");
    }

    #[test]
    fn a_mac_still_knows_the_old_save_after_it_put_back_a_copy_of_its_own() {
        let dir = Folder::new("mac-own-copy");
        let (mac, _, both) = mac_and_windows(&dir);
        mac.takes(&both, &both);
        let own = mac.plays("windows 2h");
        mac.plays("mac 3h");
        saves::restore(&mac.app, "g", &mac.archive(&own), &mac.spots, &mac.game).unwrap();
        mac.takes(&both, &both);
        assert_eq!(mac.save(), "windows 2h");
    }

    #[test]
    fn a_mac_that_knows_neither_save_changes_nothing() {
        let dir = Folder::new("mac-neither");
        let (_, _, both) = mac_and_windows(&dir);
        let mac = pc_saving_in(&dir, "new-mac", &ON_A_MAC, 0);
        mac.plays("its own");
        let said = saves::restore(&mac.app, "g", &both.archive, &mac.spots, &mac.game).unwrap_err().to_string();
        assert!(said.starts_with(saves::TWO_SAVES), "{said}");
        assert_eq!(mac.save(), "its own");
    }

    #[test]
    fn a_mac_takes_a_save_that_was_old_once_from_the_place_it_was_not_old_in() {
        let dir = Folder::new("mac-swapped");
        let mac = pc_saving_in(&dir, "mac", &ON_A_MAC, 0);
        let windows = pc_saving_in(&dir, "windows", &ON_WINDOWS, 1);
        let third = pc_saving_in(&dir, "third", &ON_A_MAC, 0);
        let first = from_another_pc(mac.sends("1", "mac 1h"), &ON_WINDOWS);
        windows.takes(&first, &first);
        let both = from_another_pc(windows.sends("2", "windows 2h"), &ON_A_MAC);
        mac.takes(&both, &both);
        assert_eq!(mac.save(), "windows 2h");
        let same = from_another_pc(third.sends("3", "windows 2h"), &ON_WINDOWS);
        windows.takes(&same, &same);
        let went_back = from_another_pc(windows.sends("4", "mac 1h"), &ON_A_MAC);
        mac.takes(&went_back, &went_back);
        assert_eq!(mac.save(), "mac 1h");
    }

    /// The game's own file says which of these places are the same save on another system.
    fn says_where_it_saves(pc: &Pc, folders: &[&str]) {
        let (last, tested) = folders.split_last().unwrap();
        let mut list: Vec<Value> = tested.iter().enumerate().map(|(i, f)| json!({"path": f, "if": format!("{{install}}/is-{i}")})).collect();
        list.push(json!({"path": last}));
        let saves: Vec<&String> = pc.spots.iter().map(|s| &s.template).collect();
        let file = json!({"format": 1, "saves": saves, "folders": {"saves": list}});
        std::fs::write(pc.game.path.join("recomplauncher.json"), file.to_string()).unwrap();
    }

    /// Windows saves in the second place and has a launcher from before this, Linux in the third.
    fn old_windows_and_linux(dir: &Folder) -> (Pc, Pc) {
        let (windows, linux) = windows_and_linux(dir);
        says_where_it_saves(&linux, &PER_SYSTEM);
        (Pc { used: 1, ..windows }, Pc { used: 2, ..linux })
    }

    #[test]
    fn a_save_from_another_system_goes_where_this_pc_saves() {
        let dir = Folder::new("here-own");
        let (windows, linux) = old_windows_and_linux(&dir);
        linux.plays("linux 1h");
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&cloud, &cloud);
        assert_eq!(linux.save(), "windows 50h");
        assert!(!linux.slot_in(1).exists(), "nothing goes in the folder the game here doesn't read");
    }

    #[test]
    fn the_next_save_goes_there_too_without_playing_in_between() {
        let dir = Folder::new("here-next");
        let (windows, linux) = old_windows_and_linux(&dir);
        linux.plays("linux 1h");
        for (v, text) in [("1", "windows 50h"), ("2", "windows 51h")] {
            let cloud = from_another_pc(windows.sends(v, text), &PER_SYSTEM);
            linux.takes(&cloud, &cloud);
            assert_eq!(linux.save(), text);
        }
    }

    #[test]
    fn an_older_save_never_goes_over_the_newer_one_when_both_pcs_changed() {
        let dir = Folder::new("here-both");
        let (windows, linux) = old_windows_and_linux(&dir);
        let first = from_another_pc(linux.sends("1", "linux 1h"), &PER_SYSTEM);
        windows.takes(&first, &first);
        linux.plays("linux 2h, offline");
        // What Windows sends has its own save, and the Linux one from before in Linux's folder.
        let cloud = from_another_pc(windows.sends("2", "windows 50h"), &PER_SYSTEM);
        assert_eq!(linux.at_play(&cloud), Play::Asks);
        linux.takes(&cloud, &cloud);
        assert_eq!(linux.save(), "windows 50h");
    }

    #[test]
    fn a_save_left_in_the_other_systems_folder_goes_once_this_pc_has_its_own() {
        let dir = Folder::new("here-left");
        let (windows, linux) = old_windows_and_linux(&dir);
        let first = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&first, &first);
        assert!(linux.slot_in(1).exists(), "no save of its own: where the copy had it");
        linux.plays("linux 1h");
        let second = from_another_pc(windows.sends("2", "windows 51h"), &PER_SYSTEM);
        linux.takes(&second, &second);
        assert_eq!(linux.save(), "windows 51h");
        assert!(!linux.slot_in(1).exists());
        let kept: Vec<String> = saves::list(&linux.app, "g", &linux.game).into_iter().map(|c| c.hash).collect();
        assert!(kept.len() == 1, "what was there is in a copy");
    }

    #[test]
    fn a_save_another_pc_left_here_is_not_this_pcs_own() {
        let dir = Folder::new("here-untouched");
        let (windows, linux) = old_windows_and_linux(&dir);
        let first = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&first, &first);
        let mac = pc_saving_in(&dir, "mac", &PER_SYSTEM, 2);
        let second = from_another_pc(mac.sends("2", "mac 51h"), &PER_SYSTEM);
        linux.takes(&second, &second);
        assert_eq!(linux.save(), "mac 51h", "not in the folder of the Windows save");
    }

    #[test]
    fn a_save_changed_here_is_this_pcs_own_wherever_it_came_from() {
        let dir = Folder::new("here-changed");
        let (windows, linux) = old_windows_and_linux(&dir);
        let first = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&first, &first);
        let linux = Pc { used: 1, ..linux };
        linux.plays("played on, in the same folder");
        let mac = pc_saving_in(&dir, "mac", &PER_SYSTEM, 2);
        let second = from_another_pc(mac.sends("2", "mac 51h"), &PER_SYSTEM);
        linux.takes(&second, &second);
        assert_eq!(linux.save(), "mac 51h");
    }

    #[test]
    fn with_saves_of_its_own_in_two_folders_a_copy_goes_where_it_was() {
        let dir = Folder::new("here-two");
        let (windows, linux) = old_windows_and_linux(&dir);
        linux.plays("linux 1h");
        std::fs::create_dir_all(linux.slot_in(0).parent().unwrap()).unwrap();
        std::fs::write(linux.slot_in(0), "portable 1h").unwrap();
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&cloud, &cloud);
        assert_eq!(linux.save(), "linux 1h");
        assert_eq!(std::fs::read_to_string(linux.slot_in(1)).unwrap(), "windows 50h");
    }

    #[test]
    fn a_save_in_data_stays_in_data() {
        let dir = Folder::new("here-data");
        let places = ["{data}/saves", "{install}/old/saves"];
        let (desk, deck) = (pc_saving_in(&dir, "desk", &places, 0), pc_saving_in(&dir, "deck", &places, 0));
        says_where_it_saves(&deck, &places);
        std::fs::create_dir_all(deck.slot_in(1).parent().unwrap()).unwrap();
        std::fs::write(deck.slot_in(1), "from an older version").unwrap();
        let cloud = from_another_pc(desk.sends("1", "from the desk"), &places);
        deck.takes(&cloud, &cloud);
        assert_eq!(deck.save(), "from the desk");
    }

    #[test]
    fn save_states_go_where_the_games_other_saves_are() {
        let dir = Folder::new("here-states");
        let places = ["{install}/config/saves", "{install}/local/saves", "{install}/config/states", "{install}/local/states"];
        let (windows, linux) = (pc_saving_in(&dir, "windows", &places, 0), pc_saving_in(&dir, "linux", &places, 1));
        says_where_it_saves(&linux, &["{install}/config", "{install}/local"]);
        linux.plays("linux 1h");
        std::fs::create_dir_all(windows.slot_in(2).parent().unwrap()).unwrap();
        std::fs::write(windows.slot_in(2), "a state").unwrap();
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &places);
        linux.takes(&cloud, &cloud);
        assert_eq!(linux.save(), "windows 50h");
        assert_eq!(std::fs::read_to_string(linux.slot_in(3)).unwrap(), "a state");
    }

    #[test]
    fn two_saves_nobody_can_tell_apart_go_where_they_were() {
        let dir = Folder::new("here-unsettled");
        let (windows, linux) = old_windows_and_linux(&dir);
        linux.plays("linux 1h");
        std::fs::create_dir_all(windows.slot_in(0).parent().unwrap()).unwrap();
        std::fs::write(windows.slot_in(0), "portable 9h").unwrap();
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&cloud, &cloud);
        assert_eq!(linux.save(), "linux 1h");
        assert_eq!(std::fs::read_to_string(linux.slot_in(0)).unwrap(), "portable 9h");
    }

    #[test]
    fn the_same_save_in_another_folder_is_not_a_change() {
        let dir = Folder::new("here-same");
        let (windows, linux) = old_windows_and_linux(&dir);
        linux.plays("linux 1h");
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&cloud, &cloud);
        assert_eq!(linux.at_play(&cloud), Play::KeepsThisPcs);
        assert!(linux.sends_what_goes_up("windows 50h").is_none(), "a session that changed nothing sends nothing");
        let newer = from_another_pc(windows.sends("2", "windows 51h"), &PER_SYSTEM);
        assert_eq!(linux.at_play(&newer), Play::TakesTheClouds, "nobody is asked");
        assert!(linux.sends_what_goes_up("linux 52h").is_some());
        assert_eq!(linux.at_play(&newer), Play::Asks);
    }

    /// The same copy, from a build for another system.
    fn from_another_build(sent: Sent, places: &[&str]) -> Sent {
        rewritten(from_another_pc(sent, places), |man| man["build"] = "another system".into())
    }

    /// A PC without a save yet that takes the other system's, and the place the save is in then.
    fn first_save_goes_to(linux: &Pc, cloud: &Sent) -> usize {
        linux.takes(cloud, cloud);
        let places: Vec<usize> = (0..linux.spots.len()).filter(|&i| linux.slot_in(i).exists()).collect();
        assert_eq!(places.len(), 1);
        places[0]
    }

    #[test]
    fn a_first_save_from_another_build_goes_where_the_games_file_says() {
        let dir = Folder::new("first-build");
        let (windows, linux) = old_windows_and_linux(&dir);
        let cloud = from_another_build(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        assert_eq!(first_save_goes_to(&linux, &cloud), 2);
        assert_eq!(linux.at_play(&cloud), Play::KeepsThisPcs);
    }

    #[test]
    fn what_is_there_decides_which_folder_the_games_file_means() {
        let dir = Folder::new("first-if");
        let (windows, linux) = old_windows_and_linux(&dir);
        std::fs::write(linux.game.path.join("is-0"), "").unwrap();
        let cloud = from_another_build(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        assert_eq!(first_save_goes_to(&linux, &cloud), 0);
    }

    #[test]
    fn a_first_save_from_the_same_build_goes_where_it_was() {
        let dir = Folder::new("first-same");
        let (windows, linux) = old_windows_and_linux(&dir);
        let build = saves::build_of(&linux.game);
        let cloud = rewritten(from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM), |man| man["build"] = build.into());
        assert_eq!(first_save_goes_to(&linux, &cloud), 1);
    }

    #[test]
    fn a_first_save_that_doesnt_say_its_build_goes_where_it_was() {
        let dir = Folder::new("first-old");
        let (windows, linux) = old_windows_and_linux(&dir);
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        assert_eq!(first_save_goes_to(&linux, &cloud), 1);
    }

    #[test]
    fn a_first_save_goes_where_it_was_before_the_game_is_set_up() {
        let dir = Folder::new("first-setup");
        let (windows, linux) = old_windows_and_linux(&dir);
        let file = linux.game.path.join("recomplauncher.json");
        let mut says: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        says["game"] = json!({"kind": "iso", "label": "your disc"});
        says["start"] = json!({"program": ["game"]});
        std::fs::write(&file, says.to_string()).unwrap();
        let cloud = from_another_build(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        assert_eq!(first_save_goes_to(&linux, &cloud), 1);
    }

    #[test]
    fn a_first_save_goes_where_it_was_when_only_the_games_own_folder_tells() {
        let dir = Folder::new("first-own-if");
        let places = ["{install}/config/saves", "{install}/local/saves"];
        let (windows, linux) = (pc_saving_in(&dir, "windows", &places, 0), pc_saving_in(&dir, "linux", &places, 1));
        let folders = json!([{"path": places[0], "if": "{install}/config/settings.ini"}, {"path": places[1]}]);
        let file = json!({"format": 1, "saves": places, "folders": {"saves": folders}});
        std::fs::write(linux.game.path.join("recomplauncher.json"), file.to_string()).unwrap();
        let cloud = from_another_build(windows.sends("1", "windows 50h"), &places);
        assert_eq!(first_save_goes_to(&linux, &cloud), 0);
    }

    #[test]
    fn a_first_save_goes_in_the_folder_of_a_flatpak() {
        let dir = Folder::new("first-flatpak");
        let places = ["{install}/app/config/game/save", "{install}/save", "{install}/config/game/save"];
        let (windows, mut flatpak) = (pc_saving_in(&dir, "windows", &places, 2), pc_saving_in(&dir, "deck", &places, 0));
        let folders = json!([{"path": places[0], "if": "{install}/game.flatpak"}, {"path": places[1], "if": "{install}/portable.txt"}, {"path": places[2]}]);
        let file = json!({"format": 1, "saves": places, "folders": {"saves": folders}});
        std::fs::write(flatpak.game.path.join("recomplauncher.json"), file.to_string()).unwrap();
        std::fs::write(flatpak.game.path.join("game.flatpak"), "").unwrap();
        flatpak.game.exe = Some("game.flatpak".into());
        assert_eq!(saves::build_of(&flatpak.game), "flatpak");
        let cloud = from_another_build(windows.sends("1", "windows 50h"), &places);
        assert_eq!(first_save_goes_to(&flatpak, &cloud), 0);
    }

    #[test]
    fn a_copy_says_which_build_made_it_and_what_it_says_more_is_no_trouble() {
        let dir = Folder::new("first-unknown");
        let (windows, linux) = old_windows_and_linux(&dir);
        let sent = windows.sends("1", "windows 50h");
        assert_eq!(saves::manifest(&sent.archive).unwrap().build, saves::build_of(&windows.game));
        let cloud = rewritten(from_another_pc(sent, &PER_SYSTEM), |man| man["from_a_later_launcher"] = json!({"a": 1}));
        linux.takes(&cloud, &cloud);
        assert_eq!(std::fs::read_to_string(linux.slot_in(1)).unwrap(), "windows 50h");
    }

    #[test]
    fn what_a_restore_that_failed_halfway_left_is_not_this_pcs_own_save() {
        let dir = Folder::new("here-halfway");
        let (windows, linux) = old_windows_and_linux(&dir);
        std::fs::create_dir_all(windows.slot_in(1).parent().unwrap()).unwrap();
        std::fs::write(windows.slot_in(1).with_file_name("z.sav"), "more").unwrap();
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        let in_the_way = linux.slot_in(1).with_file_name("z.rl-part");
        std::fs::create_dir_all(&in_the_way).unwrap();
        assert!(saves::restore(&linux.app, "g", &cloud.archive, &linux.spots, &linux.game).is_err());
        assert!(linux.slot_in(1).exists());
        std::fs::remove_dir(&in_the_way).unwrap();
        linux.takes(&cloud, &cloud);

        let next = from_another_build(windows.sends("2", "windows 51h"), &PER_SYSTEM);
        linux.takes(&next, &next);
        assert_eq!(linux.save(), "windows 51h");
    }

    #[test]
    fn a_save_the_game_did_not_take_through_its_door_leaves_no_note() {
        let dir = Folder::new("here-door");
        let desk = Pc::new(&dir, "desk");
        let phone = pc_saving_in(&dir, "phone", &["{door}/0"], 0);
        let cloud = from_another_pc(desk.sends("1", "desk 1h"), &["{install}/save"]);
        // No game here has a door, so this one can't be reached.
        let said = saves::restore(&phone.app, "g", &cloud.archive, &phone.spots, &phone.game).unwrap_err().to_string();
        assert_eq!(said, crate::door::DOOR_GONE);
        assert!(saves::state(&phone.app, "g").from_others.is_empty());
    }

    #[test]
    fn a_save_that_came_from_another_place_can_be_replaced_by_another_versions() {
        let dir = Folder::new("here-shared");
        let places = ["{install}/old", "{install}/save"];
        let old = pc_saving_in(&dir, "old", &places, 1);
        let (here, newer) = (pc_saving_in(&dir, "here", &places[1..], 0), pc_saving_in(&dir, "newer", &places[1..], 0));
        let cloud = from_another_pc(old.sends("1", "old 1h"), &places);
        here.takes(&cloud, &cloud);
        newer.plays("newer 2h");
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        std::fs::File::options().write(true).open(newer.slot_in(0)).unwrap().set_modified(later).unwrap();

        let spot = &here.spots[0];
        let source = saves::share_file(spot, &newer.game, None).unwrap();
        let (source, target) = saves::share_pair(spot, &here.game, source).unwrap();
        saves::share_save(&here.app, "g", spot, &here.game, &source, &target).unwrap();
        assert_eq!(here.save(), "newer 2h");
    }

    #[test]
    fn a_copy_made_of_a_save_in_another_folder_is_still_the_same_save_on_both_pcs() {
        let dir = Folder::new("here-copied");
        let (windows, linux) = old_windows_and_linux(&dir);
        says_where_it_saves(&windows, &PER_SYSTEM);
        linux.plays("linux 1h");
        let cloud = from_another_pc(windows.sends("1", "windows 50h"), &PER_SYSTEM);
        linux.takes(&cloud, &cloud);
        let made = saves::backup(&linux.app, "g", &linux.spots, &linux.game).unwrap().unwrap();
        assert_eq!(made.hash, cloud.copy.hash);
        assert!(newest_unsent(&linux.app, "g", &linux.game).is_none(), "nothing goes up from Linux");

        // The first PC gets that copy: the same save, with its files in Linux's folder.
        let same = CloudCopy { v: "2".into(), hash: made.hash.clone(), made: made.when, ..Default::default() };
        let same = from_another_pc(Sent { copy: same, archive: linux.archive(&made) }, &PER_SYSTEM);
        assert_eq!(windows.at_play(&same), Play::KeepsThisPcs);
        windows.plays("windows 51h");
        windows.takes(&same, &same);
        assert_eq!(windows.save(), "windows 50h");
        assert!(!windows.slot_in(2).exists());
        assert_eq!(windows.at_play(&same), Play::KeepsThisPcs);
        assert!(windows.sends_what_goes_up("windows 50h").is_none(), "nothing goes up from Windows");

        // And the PC that made it puts it back by hand, after it played on.
        linux.plays("linux 52h");
        saves::restore(&linux.app, "g", &linux.archive(&made), &linux.spots, &linux.game).unwrap();
        assert_eq!(linux.save(), "windows 50h");
        assert!(!linux.slot_in(1).exists());
        assert_eq!(linux.at_play(&cloud), Play::KeepsThisPcs);
        linux.synced_with(&cloud.copy);
        assert!(linux.sends_what_goes_up("windows 50h").is_none(), "nothing goes up from Linux");
    }

    /// A game that keeps saves and save states, each in a folder of its own, on every PC.
    fn pc_with_states(dir: &Folder, name: &str) -> Pc {
        let pc = pc_saving_in(dir, name, &["{install}/saves", "{install}/states"], 0);
        std::fs::create_dir_all(pc.slot_in(1).parent().unwrap()).unwrap();
        pc
    }

    #[test]
    fn a_place_another_pcs_copy_has_nothing_from_keeps_its_saves() {
        let dir = Folder::new("states-other");
        let (desk, deck) = (pc_with_states(&dir, "desk"), pc_with_states(&dir, "deck"));
        let cloud = from_another_pc(desk.sends("1", "from the desk"), &["{install}/saves", "{install}/states"]);
        std::fs::write(deck.slot_in(1), "a state").unwrap();
        deck.plays("on the deck");
        deck.takes(&cloud, &cloud);
        assert_eq!(deck.save(), "from the desk");
        assert_eq!(std::fs::read_to_string(deck.slot_in(1)).unwrap(), "a state");
    }

    #[test]
    fn this_pcs_own_copy_empties_a_place_it_has_nothing_from() {
        let dir = Folder::new("states-own");
        let pc = pc_with_states(&dir, "desk");
        let before = pc.sends("1", "before the state");
        std::fs::write(pc.slot_in(1), "a state").unwrap();
        pc.plays("after");
        pc.takes(&before, &before);
        assert_eq!(pc.save(), "before the state");
        assert!(!pc.slot_in(1).exists());
    }

    /// One of this PC's two saves gets too big to copy, and a second PC takes what goes up from here.
    #[test]
    fn a_second_pc_keeps_its_save_when_it_got_too_big_on_this_one() {
        let dir = Folder::new("grew");
        let (desk, deck) = (Pc::new(&dir, "desk"), Pc::new(&dir, "deck"));
        let world = |pc: &Pc| pc.slot().with_file_name("world.sav");
        for pc in [&desk, &deck] {
            std::fs::create_dir_all(pc.slot().parent().unwrap()).unwrap();
            std::fs::write(world(pc), "world").unwrap();
            pc.plays("first");
        }

        grow(&world(&desk));
        if let Some(sent) = desk.sends_what_goes_up("on the desk") {
            deck.takes(&sent, &sent);
        }

        assert_eq!(std::fs::read_to_string(world(&deck)).unwrap(), "world");
        assert_eq!(saves::list(&desk.app, "g", &desk.game).len(), 2, "its copy stays on the PC that made it");
    }

    fn grow(save: &Path) {
        crate::saves::tests::resize(save, 70 * 1024 * 1024);
    }

    /// The state and the problem's kind the game's page gets.
    fn shown(pc: &Pc) -> (String, String) {
        let s = state_now(&pc.app, "g", &pc.game, &pc.spots);
        let state = s.sync_state(pc.game.cloud == Some(true), signed_in(&pc.app));
        (state.to_string(), s.problem.map(|p| p.kind).unwrap_or_default())
    }

    #[test]
    fn a_save_that_got_too_big_pauses_the_sync_until_its_smaller() {
        let dir = Folder::new("grew-paused");
        let pc = Pc::new(&dir, "desk");
        pc.sends("1", "small");
        grow(&pc.slot());
        assert_eq!(shown(&pc), ("problem".into(), saves::BIG_FILE_PAUSED.into()));
        let left = saves::current(&pc.app, "g", &pc.spots, &pc.game).3;
        assert_eq!(why_paused(&pc.spots, &pc.game, &left), "slot.sav is too big to back up (over 64 MB). It's only on this PC, and cloud saves for this game are paused until it's smaller.");
        std::fs::write(pc.slot(), "small").unwrap();
        assert_eq!(shown(&pc), ("up-to-date".into(), String::new()));
    }

    /// A synced game whose only save got too big, with its last session still open after the copy.
    fn only_save_too_big(dir: &Folder, id: &str) -> Pc {
        let pc = Pc::new(dir, "desk");
        std::fs::create_dir_all(pc.slot().parent().unwrap()).unwrap();
        std::fs::write(pc.slot(), "small").unwrap();
        saves::backup(&pc.app, id, &pc.spots, &pc.game).unwrap().unwrap();
        grow(&pc.slot());
        set_after_play(&pc.app, id, true);
        assert!(saves::backup(&pc.app, id, &pc.spots, &pc.game).is_err());
        pc
    }

    #[test]
    fn the_only_save_that_got_too_big_isnt_said_at_every_start() {
        let dir = Folder::new("grew-start");
        let pc = only_save_too_big(&dir, "grew-start");
        assert_eq!(open_sessions(&pc.app.join("saves")), ["grew-start"], "looked at again at the next start");
        assert_eq!(big_file_to_say(&pc.app, "grew-start", &pc.game, &pc.spots, true), None);
    }

    #[test]
    fn the_only_save_that_got_too_big_is_said_once_after_playing() {
        let dir = Folder::new("grew-played");
        let pc = only_save_too_big(&dir, "grew-played");
        let say = |at_start| big_file_to_say(&pc.app, "grew-played", &pc.game, &pc.spots, at_start).is_some();
        assert_eq!([say(true), say(false), say(false)], [false, true, false]);
    }

    #[test]
    fn a_save_that_got_too_big_is_said_with_cloud_saves_off() {
        let dir = Folder::new("grew-off");
        let mut pc = Pc::new(&dir, "desk");
        pc.plays("small");
        pc.game.cloud = Some(false);
        grow(&pc.slot());
        assert_eq!(shown(&pc), ("problem".into(), saves::BIG_FILE.into()));
    }

    #[test]
    fn a_save_that_got_too_big_is_said_signed_out() {
        let dir = Folder::new("grew-signed-out");
        let pc = Pc::new(&dir, "desk");
        pc.plays("small");
        sign_out_for_tests(&pc.app);
        grow(&pc.slot());
        assert_eq!(shown(&pc), ("problem".into(), saves::BIG_FILE.into()));
    }

    #[test]
    fn a_save_thats_too_big_counts_as_here() {
        let dir = Folder::new("grew-here");
        let pc = Pc::new(&dir, "desk");
        pc.plays("small");
        grow(&pc.slot());
        assert!(has_saves(&pc.app, "g", &pc.spots, &pc.game));
    }

    /// Something still holds one of this PC's two saves right after the session, and a second PC takes
    /// what goes up from here.
    #[cfg(unix)]
    #[test]
    fn a_second_pc_keeps_its_saves_when_one_cant_be_read_on_this_one() {
        let dir = Folder::new("unread");
        let (desk, deck) = (Pc::new(&dir, "desk"), Pc::new(&dir, "deck"));
        let second = |pc: &Pc| pc.slot().with_file_name("slot2.sav");
        for pc in [&desk, &deck] {
            std::fs::create_dir_all(pc.slot().parent().unwrap()).unwrap();
            std::fs::write(second(pc), "slot 2").unwrap();
        }
        deck.plays("on the deck");

        crate::saves::tests::while_unreadable(&second(&desk), || {
            if let Some(sent) = desk.sends_what_goes_up("on the desk") {
                deck.takes(&sent, &sent);
            }
            assert_eq!(std::fs::read_to_string(second(&deck)).unwrap(), "slot 2");
            assert_eq!(saves::list(&desk.app, "g", &desk.game).len(), 1, "its copy stays on the PC that made it");
        });
    }

    #[cfg(unix)]
    #[test]
    fn the_next_look_makes_a_whole_copy_that_goes_up() {
        let dir = Folder::new("unread-then-read");
        let desk = Pc::new(&dir, "desk");
        let second = desk.slot().with_file_name("slot2.sav");
        std::fs::create_dir_all(second.parent().unwrap()).unwrap();
        std::fs::write(&second, "slot 2").unwrap();
        crate::saves::tests::while_unreadable(&second, || assert!(desk.sends_what_goes_up("played").is_none()));

        assert!(desk.sends_what_goes_up("played").is_some());

        assert_eq!(saves::list(&desk.app, "g", &desk.game)[0].files, 2);
    }

    #[test]
    fn the_newest_cloud_save_put_in_place_is_synced() {
        let dir = Folder::new("newest");
        let pc = Pc::new(&dir, "desk");
        pc.sends("1", "last synced");
        let newest = Pc::new(&dir, "deck").sends("2", "from the deck");
        pc.takes(&newest, &newest);
        assert_eq!(pc.save(), "from the deck");
        assert_eq!(saves::state(&pc.app, "g").sync_state(true, true), "up-to-date");
        assert!(pc.next_save_goes_over(&newest));
    }

    /// Both PCs played since they last synced, then this PC's own copy of the synced save is put
    /// back, with `who` signed in (None: nobody).
    fn own_copy_of_the_synced_save_put_back(name: &str, who: Option<&str>) -> Play {
        let dir = Folder::new(name);
        let pc = Pc::new(&dir, "desk");
        let synced = pc.sends("1", "last synced");
        pc.plays("played here since");
        let newest = Pc::new(&dir, "deck").sends("2", "from the deck");
        if who.is_none() {
            sign_out_for_tests(&pc.app);
        }
        saves::restore(&pc.app, "g", &synced.archive, &pc.spots, &pc.game).unwrap();
        sign_in_for_tests(&pc.app, "A");
        assert_eq!(pc.save(), "last synced");
        pc.at_play(&newest)
    }

    #[test]
    fn this_pcs_own_copy_of_the_synced_save_is_not_replaced_without_asking() {
        assert_eq!(own_copy_of_the_synced_save_put_back("own", Some("A")), Play::Asks);
    }

    #[test]
    fn this_pcs_own_copy_put_back_signed_out_is_not_replaced_after_signing_in() {
        assert_eq!(own_copy_of_the_synced_save_put_back("own-signed-out", None), Play::Asks);
    }

    #[test]
    fn putting_back_the_save_the_cloud_still_has_asks_nothing() {
        let dir = Folder::new("own-same");
        let pc = Pc::new(&dir, "desk");
        let synced = pc.sends("1", "last synced");
        pc.plays("played here since");
        saves::restore(&pc.app, "g", &synced.archive, &pc.spots, &pc.game).unwrap();
        assert_eq!(pc.at_play(&synced), Play::KeepsThisPcs);
        assert_eq!(pc.save(), "last synced");
    }
}

/// A save folder that was really one of the launcher's own: refused when it's picked, no answer when
/// it was picked before, and what happens to the saves once the right one is.
#[cfg(test)]
mod launchers_own_tests {
    use super::*;
    use crate::library::Library;

    struct Pc(App);

    impl Drop for Pc {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(self.home());
        }
    }

    impl Pc {
        /// The game `g` in a library, with its backup folder beside it. Nobody named its save folder.
        fn new(name: &str) -> Self {
            let home = std::env::temp_dir().join(format!("rl-launchers-own-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&home);
            let (app, library) = (home.join("app"), home.join("lib"));
            std::fs::create_dir_all(library.join("Game")).unwrap();
            std::fs::create_dir_all(library.join(".backups/Game/saves")).unwrap();
            crate::library::add_library_for_tests(&library);
            sign_in_for_tests(&app, "A");
            let mut lib = Library::default();
            lib.installed.insert("g".into(), Installed { id: "g".into(), path: library.join("Game"), cloud: Some(true), ..Default::default() });
            Self(crate::tests::app_in(&app, lib))
        }

        fn home(&self) -> PathBuf {
            self.0.dir.parent().unwrap().to_path_buf()
        }

        fn backups(&self) -> PathBuf {
            self.home().join("lib/.backups/Game")
        }

        /// The game's real save folder, with `text` as its save, if any.
        fn real_folder(&self, text: Option<&str>) -> PathBuf {
            let dir = self.home().join("real");
            std::fs::create_dir_all(&dir).unwrap();
            if let Some(text) = text {
                std::fs::write(dir.join("slot.sav"), text).unwrap();
            }
            dir
        }

        fn g(&self) -> Installed {
            game(&self.0, "g").unwrap()
        }

        fn spots(&self) -> Vec<Spot> {
            spots_of(&self.0, "g", &self.g())
        }

        /// As a launcher from before the refusal left it.
        fn picked_before(&self, dir: &Path) {
            self.0.lib.lock().unwrap().installed.get_mut("g").unwrap().save_place = Some(dir.to_string_lossy().replace('\\', "/"));
        }

        fn picks(&self, dir: &Path) -> Result<Installed, String> {
            set_place(&self.0, "g", Some(dir.to_string_lossy().into_owned())).map_err(|e| e.to_string())
        }

        /// A cloud save another PC made while `folder` was its save folder.
        fn from_another_pc(&self, folder: &Path) -> Vec<u8> {
            std::fs::create_dir_all(folder).unwrap();
            std::fs::write(folder.join("cloud.sav"), "cloud").unwrap();
            let app = self.home().join("other-app");
            let g = Installed { id: "g".into(), path: self.home().join("other/Game"), ..Default::default() };
            let spots = [Spot { template: folder.to_string_lossy().replace('\\', "/"), from: "player" }];
            let copy = saves::backup(&app, "g", &spots, &g).unwrap().unwrap();
            std::fs::read(saves::dir_of(&app, "g", &g).join(copy.name)).unwrap()
        }

        /// The launcher puts the cloud save in place by itself, or because the player `picked` it.
        fn takes(&self, bytes: &[u8], picked: bool) -> Result<usize, String> {
            let (g, spots) = (self.g(), self.spots());
            let checked = saves::current(&self.0.dir, "g", &spots, &g).2;
            put_in_place(&self.0.dir, "g", "1", bytes, &spots, &g, Some(&checked), picked).map_err(|e| e.to_string())
        }

        /// What Sync Now decides about a cloud save with this checksum.
        fn would_restore(&self, cloud: &str) -> bool {
            let (entries, _, local, _) = saves::current(&self.0.dir, "g", &self.spots(), &self.g());
            should_restore(&local, &saves::state(&self.0.dir, "g").synced_hash, cloud, entries.is_empty())
        }
    }

    #[test]
    fn its_backup_folder_cant_be_picked() {
        let pc = Pc::new("pick");
        assert_eq!(pc.picks(&pc.backups()).unwrap_err(), saves::OWN_COPIES);
        assert_eq!(pc.picks(&pc.backups().join("saves")).unwrap_err(), saves::OWN_COPIES);
        assert!(pc.spots().is_empty());
    }

    #[test]
    fn its_backup_folder_cant_be_added() {
        let pc = Pc::new("add");
        pc.picks(&pc.real_folder(None)).unwrap();
        assert_eq!(add_place(&pc.0, "g", pc.backups()).unwrap_err().to_string(), saves::OWN_COPIES);
        assert_eq!(pc.spots().len(), 1);
    }

    /// The catalog names a save folder and the player skipped Easy Setup, so they may put their own
    /// in its place.
    fn with_a_named_folder(name: &str) -> Pc {
        let pc = Pc::new(name);
        std::fs::create_dir_all(pc.0.dir.join("cache")).unwrap();
        std::fs::write(pc.0.dir.join("cache/pc-catalog.json"), json!({ "apps": [{ "id": "g", "saves": ["{install}/save"] }] }).to_string()).unwrap();
        pc.0.lib.lock().unwrap().installed.get_mut("g").unwrap().mode = crate::library::SetupMode::Own;
        pc
    }

    #[test]
    fn its_backup_folder_cant_stand_in_for_the_named_one() {
        let pc = with_a_named_folder("override");
        assert!(override_template(&pc.0, "g", &pc.g(), &pc.real_folder(None)).is_ok());
        assert_eq!(override_template(&pc.0, "g", &pc.g(), &pc.backups()).unwrap_err().to_string(), saves::OWN_COPIES);
    }

    #[test]
    fn the_named_folder_counts_again_when_its_backup_folder_stood_in_for_it() {
        let pc = with_a_named_folder("override-before");
        pc.0.lib.lock().unwrap().installed.get_mut("g").unwrap().save_override = Some(pc.backups().to_string_lossy().into_owned());
        assert_eq!(pc.spots()[0].template, "{install}/save");
        assert_eq!(override_info(&pc.0, "g", &pc.g())["on"], false);
    }

    #[test]
    fn a_backup_folder_picked_before_is_no_answer() {
        let pc = Pc::new("before");
        pc.picked_before(&pc.backups());
        assert!(pc.spots().is_empty());
    }

    #[test]
    fn picking_the_right_folder_leaves_the_copies_and_the_saves_alone() {
        let pc = Pc::new("leaves");
        pc.picked_before(&pc.backups());
        let copy = pc.backups().join("saves/100.zip");
        std::fs::write(&copy, "a copy").unwrap();
        let real = pc.real_folder(Some("real"));
        pc.picks(&real).unwrap();
        assert_eq!(std::fs::read_to_string(copy).unwrap(), "a copy");
        assert_eq!(std::fs::read_to_string(real.join("slot.sav")).unwrap(), "real");
    }

    #[test]
    fn after_the_right_folder_is_picked_the_player_chooses_between_the_saves() {
        let pc = Pc::new("chooses");
        pc.picked_before(&pc.backups());
        // This PC and the cloud agreed on what was in the backup folder, and a copy of it waits.
        let mut s = saves::State { last_hash: "junk".into(), pending: Some("100.zip".into()), ..Default::default() };
        s.mark_synced("junk", 1, "");
        saves::set_state(&pc.0.dir, "g", &s);
        pc.picks(&pc.real_folder(Some("real"))).unwrap();
        let s = saves::state(&pc.0.dir, "g");
        // Not restored, not the save last synced, nothing queued: check_saves then asks.
        assert!(!pc.would_restore("junk"));
        assert_eq!((s.synced_hash.as_str(), s.pending), ("", None));
    }

    #[test]
    fn a_cloud_save_of_backup_files_isnt_put_in_the_real_folder_by_itself() {
        let pc = Pc::new("junk");
        let sent = pc.from_another_pc(&pc.home().join("other/.backups/Game"));
        let real = pc.real_folder(None);
        pc.picks(&real).unwrap();
        assert_eq!(pc.takes(&sent, false).unwrap_err(), saves::FROM_COPIES);
        assert_eq!(std::fs::read_dir(&real).unwrap().count(), 0);
    }

    #[test]
    fn the_page_doesnt_promise_a_cloud_save_of_backup_files() {
        let pc = Pc::new("junk-promise");
        let cloud = |hash: &str| CloudCopy { hash: hash.into(), ..Default::default() };
        note_not_saves(&pc.0.dir, "g", &cloud("junk"));
        let s = saves::state(&pc.0.dir, "g");
        assert!(incoming(&s, &[cloud("junk")]).is_none());
        assert!(incoming(&s, &[cloud("newer, real")]).is_some());
    }

    #[test]
    fn a_cloud_save_of_backup_files_goes_in_when_the_player_picks_it() {
        let pc = Pc::new("junk-picked");
        let sent = pc.from_another_pc(&pc.home().join("other/.backups/Game"));
        let real = pc.real_folder(None);
        pc.picks(&real).unwrap();
        assert_eq!(pc.takes(&sent, true), Ok(1));
        assert!(real.join("cloud.sav").exists());
    }

    #[test]
    fn another_pcs_real_save_still_comes_in_by_itself() {
        let pc = Pc::new("real-cloud");
        let sent = pc.from_another_pc(&pc.home().join("other/saves"));
        let real = pc.real_folder(None);
        pc.picks(&real).unwrap();
        assert_eq!(pc.takes(&sent, false), Ok(1));
        assert!(real.join("cloud.sav").exists());
    }

    #[test]
    fn a_copy_of_backup_files_isnt_put_back_while_nobody_knows_the_save_folder() {
        let pc = Pc::new("unknown");
        let sent = pc.from_another_pc(&pc.backups());
        std::fs::remove_file(pc.backups().join("cloud.sav")).unwrap();
        assert_eq!(pc.takes(&sent, true).unwrap_err(), saves::OWN_COPIES);
        assert!(!pc.backups().join("cloud.sav").exists());
    }

    #[test]
    fn the_download_is_gone_afterwards() {
        let pc = Pc::new("download");
        let sent = pc.from_another_pc(&pc.home().join("other/saves"));
        pc.picks(&pc.real_folder(None)).unwrap();
        pc.takes(&sent, false).unwrap();
        assert_eq!(std::fs::read_dir(pc.0.dir.join("cache")).unwrap().count(), 0);
    }

    #[test]
    fn the_copies_folder_cant_be_where_a_game_saves() {
        let pc = Pc::new("root");
        let real = pc.real_folder(None);
        pc.picks(&real).unwrap();
        let refused = |to: &Path| copies_over_saves(&pc.0, &[pc.g()], to);
        assert!(refused(&real));
        assert!(refused(&real.join("Copies")));
        assert!(!refused(&pc.home().join("Copies")));
        // The game's folder in it would be the one the game saves in.
        let named_like_the_game = pc.home().join("Saves/g");
        std::fs::create_dir_all(&named_like_the_game).unwrap();
        pc.picks(&named_like_the_game).unwrap();
        assert!(refused(&pc.home().join("Saves")));
    }

    #[cfg(unix)]
    #[test]
    fn the_copies_folder_cant_be_in_a_save_folder_by_a_link() {
        let pc = Pc::new("root-link");
        let real = pc.real_folder(None);
        pc.picks(&real).unwrap();
        std::os::unix::fs::symlink(&real, pc.home().join("alias")).unwrap();
        assert!(copies_over_saves(&pc.0, &[pc.g()], &pc.home().join("alias/Copies")));
    }
}
