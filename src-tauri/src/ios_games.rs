//! iOS: games installed and played inside the launcher (plugins/ios-games, src-tauri/ios/games).
//! Get downloads the game's `.ipa` like any other system's file and unpacks it; the games part signs
//! it on the iPhone with the certificate the launcher itself was signed with, and keeps it in the
//! launcher's own folders. Play closes the launcher and opens it again as the game: iOS gives an
//! app's icon one program at a time. So the launcher isn't there while a game is on, and hears how it
//! went the next time it starts (`last`).
//!
//! AltStore and SideStore stay as the other way to get games (ios.rs), picked in Settings.

use serde_json::Value;
use std::path::Path;
#[cfg(target_os = "ios")]
use {
    crate::assets::Asset,
    crate::install::{self, Progress},
    crate::library::{self, Installed},
    crate::{str_of, App, Error, Res},
    serde_json::json,
    std::sync::atomic::{AtomicBool, Ordering},
    std::sync::{Arc, Mutex},
    tauri::{AppHandle, Emitter, Manager},
    tauri_plugin_ios_games::Games,
};

/// Get or Play without a certificate that signs: the window opens its set-up for these instead of
/// showing them (ui/ios.js).
pub const SET_UP_FIRST: &str = "Set up games on this device first.";
pub const SET_UP_AGAIN: &str = "Games need setting up again on this device.";
/// Play for a game whose files aren't there (an iPhone restored from a backup, which leaves the
/// games out and keeps their saves).
pub const GET_AGAIN: &str = "This game's files aren't on this device anymore. Get it again: your saves are still here.";
const OLD_IOS: &str = "This game needs a newer version of iOS than this device has.";
const LOCKED: &str = "This game's app is locked to the App Store, so it can't be installed.";
const NO_APP: &str = "Its download has no iPhone app in it.";
const NOT_PLACED: &str = "The game couldn't be put in place. Check the free space on this device, then try again.";
const NOT_SIGNED: &str = "The game couldn't be signed. Try again. If it keeps happening, set up games again in Settings.";

/// What the games part's answer means for the player: one of the sentences above. The answer itself
/// goes to the trail.
pub fn sentence(why: &str) -> &'static str {
    let word = why.split([':', ' ']).next().unwrap_or("");
    match word {
        "no-certificate" => SET_UP_FIRST,
        "bad-certificate" => SET_UP_AGAIN,
        "old-ios" => OLD_IOS,
        "locked" => LOCKED,
        "no-app" | "not-iphone" => NO_APP,
        "files" => NOT_PLACED,
        _ => NOT_SIGNED,
    }
}

/// The certificate AltStore or SideStore hands over: `recomplauncher://certificate?cert=…&password=…`,
/// its two values, still in base64 for the first. A `+` stays one: this isn't a web form. The
/// stores put the password in as the player typed it, last, so all that follows is the password,
/// also an `&` or a `#`.
pub fn certificate_link(link: &str) -> Option<(String, String)> {
    let (scheme, rest) = link.trim().split_once("://")?;
    let (host, query) = rest.split_once('?')?;
    if !scheme.eq_ignore_ascii_case("recomplauncher") || !host.trim_end_matches('/').eq_ignore_ascii_case("certificate") {
        return None;
    }
    let (query, password) = query.split_once("&password=").unwrap_or((query, ""));
    let mut cert = plain(query.split('&').find_map(|p| p.strip_prefix("cert="))?);
    // A password with a `%` or a space in it makes iOS code the whole link once more. Base64 has no
    // `%` of its own.
    if cert.contains('%') {
        cert = plain(&cert);
    }
    (!cert.is_empty()).then(|| (cert, plain(password)))
}

/// The certificate a computer left with the launcher when it installed it: the same link a store
/// sends, as a file in the launcher's own Documents, there before its first start. It goes as it's
/// read, whatever is in it: a key has no business lying among the player's files.
pub fn certificate_left(documents: &Path) -> Option<(String, String)> {
    let file = documents.join("certificate.link");
    let link = std::fs::read_to_string(&file);
    if file.exists() {
        let _ = std::fs::remove_file(&file);
    }
    certificate_link(&link.ok()?)
}

/// %-codes read back to what they stand for.
fn plain(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let code = (b[i] == b'%').then(|| s.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(code.unwrap_or(b[i]));
        i += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// How the last game went, from what it wrote down as it ran (RLGuest.m).
#[derive(Debug, PartialEq)]
pub struct Last {
    pub game: String,
    /// When it started, and how long it was on the screen, in seconds.
    pub started: u64,
    pub secs: u64,
    /// "ended" (by itself, or left and closed), "stopped" (while it was on the screen: a crash, or
    /// iOS short of memory) or "never" (it didn't get as far as its first screen).
    pub how: &'static str,
    /// What it, or iOS, said about it.
    pub error: String,
}

pub fn last_from(answer: &Value) -> Option<Last> {
    let l = answer.get("last")?;
    let text = |k: &str| l.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    let num = |k: &str| l.get(k).and_then(Value::as_f64).unwrap_or(0.0).max(0.0) as u64;
    let game = text("game");
    if game.is_empty() {
        return None;
    }
    let how = match text("state").as_str() {
        "quit" | "away" => "ended",
        "on" => "stopped",
        _ => "never",
    };
    // A clock moved while the game was on can't make a session of years.
    let (started, ended) = (num("started"), num("ended"));
    let longest = ended.saturating_sub(started).saturating_add(5);
    let secs = if started > 0 && ended >= started { num("played").min(longest) } else { num("played").min(24 * 3600) };
    Some(Last { game, started, secs, how, error: text("error") })
}

#[cfg(target_os = "ios")]
fn part(app: &AppHandle) -> Option<tauri::State<'_, Games<tauri::Wry>>> {
    app.try_state::<Games<tauri::Wry>>()
}

/// One of the games part's commands (RLGames.m), with its answer.
#[cfg(target_os = "ios")]
async fn ask(app: &AppHandle, cmd: &str, args: Value) -> Result<Value, String> {
    let Some(games) = part(app) else { return Err("the window isn't up yet".into()) };
    games.run(cmd, args, |_| {}).await
}

/// Whether this app has the games part in it. An app built without it (a developer's own build)
/// gets its games through AltStore or SideStore.
#[cfg(target_os = "ios")]
async fn here(app: &AppHandle) -> bool {
    static HERE: Mutex<Option<bool>> = Mutex::new(None);
    if let Some(known) = *HERE.lock().unwrap() {
        return known;
    }
    let answer = match part(app) {
        None => return false,
        Some(_) => !matches!(ask(app, "status", json!({})).await, Err(why) if why == tauri_plugin_ios_games::MISSING),
    };
    *HERE.lock().unwrap() = Some(answer);
    answer
}

/// Where Get puts games: inside the launcher unless the player picked AltStore or SideStore
/// (`ios_get` in the window's settings).
#[cfg(target_os = "ios")]
pub async fn inside(app: &AppHandle, st: &App) -> bool {
    let picked = st.lib.lock().unwrap().settings.ui.get("ios_get").and_then(Value::as_str).unwrap_or("").to_string();
    !matches!(picked.as_str(), "altstore" | "sidestore") && here(app).await
}

/// The window's questions (the `ios_games` command): `status` (is there a certificate, until when,
/// which store installed the launcher), `last`, `check`, `ask`, `pick`, `forget`, `files`, `show`.
#[cfg(target_os = "ios")]
pub async fn from_window(app: &AppHandle, st: &App, cmd: &str, args: Value) -> Res<Value> {
    match cmd {
        "status" => {
            if !here(app).await {
                return Ok(json!({ "part": false }));
            }
            let mut answer = ask(app, "status", json!({})).await.map_err(Error::Msg)?;
            if let Some(o) = answer.as_object_mut() {
                o.insert("part".into(), Value::Bool(true));
            }
            Ok(answer)
        }
        "last" => last(app, st).await,
        "check" | "ask" | "pick" | "forget" | "files" | "show" => {
            let answer = ask(app, cmd, args).await;
            match &answer {
                Ok(v) if cmd != "files" => crate::trail::note(format!("Games (iOS): {cmd}: {v}")),
                Err(why) if why != "cancelled" => crate::trail::note(format!("Games (iOS): {cmd}: {why}")),
                _ => {}
            }
            answer.map_err(|why| if why == "cancelled" { Error::Cancelled } else { Error::Msg(NOT_PLACED.into()) })
        }
        _ => Err(Error::Msg(format!("ios_games: {cmd}"))),
    }
}

/// The certificate a store sent back (`certificate_link`): kept by the games part, which tries it.
/// The window hears how it went as `ios-certificate`. Neither value is ever written down here.
#[cfg(target_os = "ios")]
pub fn take_certificate(app: &AppHandle, cert: String, password: String) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // The launcher can have been started by this link: its Swift side comes up with the window.
        for _ in 0..50 {
            if part(&app).is_some() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        let answer = ask(&app, "keep", json!({ "cert": cert, "password": password })).await.unwrap_or_else(|why| json!({ "ok": false, "why": why }));
        crate::trail::note(format!("Games (iOS): a certificate came in: {answer}"));
        let _ = app.emit("ios-certificate", answer);
    });
}

/// How long each part of an install took, for the trail (Copy Logs): "it takes longer sometimes" can
/// be the project's server, the player's network or the iPhone itself, and only this tells which.
#[cfg(any(target_os = "ios", test))]
pub struct Took {
    since: std::time::Instant,
    parts: Vec<(&'static str, f64)>,
}

#[cfg(any(target_os = "ios", test))]
impl Took {
    #[cfg(target_os = "ios")]
    pub fn new() -> Took {
        Took { since: std::time::Instant::now(), parts: vec![] }
    }

    /// The part that just ended.
    pub fn done(&mut self, what: &'static str) {
        let secs = self.since.elapsed().as_secs_f64();
        let before: f64 = self.parts.iter().map(|p| p.1).sum();
        self.parts.push((what, secs - before));
    }

    fn line(&self, bytes: u64) -> String {
        let all: f64 = self.parts.iter().map(|p| p.1).sum();
        let parts: Vec<String> = self.parts.iter().map(|(what, secs)| format!("{what} {secs:.1}")).collect();
        format!("{:.1} MB in {all:.1} s ({})", bytes as f64 / 1e6, parts.join(", "))
    }
}

/// Keeps iOS from turning the screen off, and from stopping the launcher the moment it's left, while
/// a game is being got.
#[cfg(target_os = "ios")]
struct Awake(AppHandle);

#[cfg(target_os = "ios")]
static AWAKE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

#[cfg(target_os = "ios")]
impl Awake {
    fn new(app: &AppHandle) -> Awake {
        if AWAKE.fetch_add(1, Ordering::SeqCst) == 0 {
            Awake::say(app, true);
        }
        Awake(app.clone())
    }

    fn say(app: &AppHandle, on: bool) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { ask(&app, "awake", json!({ "on": on })).await });
    }
}

#[cfg(target_os = "ios")]
impl Drop for Awake {
    fn drop(&mut self) {
        if AWAKE.fetch_sub(1, Ordering::SeqCst) == 1 {
            Awake::say(&self.0, false);
        }
    }
}

/// The release Get settled on.
#[cfg(target_os = "ios")]
pub struct Pick {
    pub entry: Value,
    pub repo: String,
    pub tag: String,
    /// An older release the player picked: no update is offered over it.
    pub picked: bool,
    pub asset: Asset,
    /// Counting since the install began.
    pub took: Took,
}

/// Downloads the game, unpacks it, and has it signed and put in place. A new version that fails
/// anywhere on the way leaves the one the player has.
#[cfg(target_os = "ios")]
pub async fn install(app: &AppHandle, st: &App, id: &str, pick: Pick, cancel: Arc<AtomicBool>) -> Res<()> {
    let report = |p: Progress| crate::tell_install(app, p);
    let Pick { entry, repo, tag, picked, asset, mut took } = pick;
    let status = ask(app, "status", json!({})).await.map_err(Error::Msg)?;
    if status.get("certificate").and_then(Value::as_bool) != Some(true) {
        return Err(Error::Msg(SET_UP_FIRST.into()));
    }
    let cache = st.dir.join("cache/ipa");
    std::fs::create_dir_all(&cache)?;
    // The file, the same unpacked, and the version that's there until the new one takes its place.
    if let Some(free) = crate::manage::free_space(&cache) {
        if free < asset.size.saturating_mul(3) {
            return Err(Error::Msg(format!("There isn't enough space on that drive ({} free).", crate::human(free))));
        }
    }
    let _awake = Awake::new(app);
    let got = install::download(&st.http, &asset, &cache, id, cancel.clone(), &report).await?;
    took.done("download");
    if cancel.load(Ordering::Relaxed) {
        return Err(Error::Cancelled);
    }
    report(Progress::step(id, "unpack"));
    let staging = cache.join(format!("{}.unpacked", library::folder_name(id)));
    let _ = std::fs::remove_dir_all(&staging);
    let done = place(app, id, str_of(&entry, "name"), &got.file, &staging, &report, &mut took).await;
    let _ = std::fs::remove_dir_all(&staging);
    let _ = std::fs::remove_file(&got.file);
    let answer = done?;
    let bundle = answer.get("bundle").and_then(Value::as_str).unwrap_or_default().to_string();
    let size = answer.get("size").and_then(Value::as_u64).unwrap_or(asset.size);
    crate::trail::note(format!("Install {id} (iOS): {bundle} {tag} is in the launcher, {}", took.line(asset.size)));

    let prev = st.lib.lock().unwrap().installed.get(id).cloned();
    let folder = st.lib.lock().unwrap().settings.library_dir.join(library::folder_name(id));
    let _ = std::fs::create_dir_all(&folder);
    let now = library::now();
    let rec = Installed {
        id: id.into(),
        name: str_of(&entry, "name").into(),
        repo,
        version: if picked { tag.trim_start_matches(['v', 'V']).to_string() } else { str_of(&entry, "version").into() },
        tag,
        pinned: picked,
        path: folder,
        asset: asset.name.clone(),
        size,
        sha256: got.sha256,
        verified: got.verified,
        bundle,
        inside: true,
        installed_at: prev.as_ref().map(|p| p.installed_at).unwrap_or(now),
        updated_at: now,
        played_secs: prev.as_ref().map(|p| p.played_secs).unwrap_or(0),
        last_played: prev.as_ref().map(|p| p.last_played).unwrap_or(0),
        sessions: prev.as_ref().map(|p| p.sessions.clone()).unwrap_or_default(),
        setup_checked: true,
        ..Default::default()
    };
    {
        let mut l = st.lib.lock().unwrap();
        l.put(id, rec);
        l.settings.asked_location = true;
    }
    let _ = st.try_save();
    st.jobs.lock().unwrap().remove(id);
    report(Progress::new(id, "done", 1, 1));
    Ok(())
}

/// Unpacks the `.ipa` (a zip) beside the download and gives it to the games part, one game at a time.
#[cfg(target_os = "ios")]
async fn place(app: &AppHandle, id: &str, name: &str, ipa: &Path, staging: &Path, report: &(dyn Fn(Progress) + Send + Sync), took: &mut Took) -> Res<Value> {
    let (from, to) = (ipa.to_path_buf(), staging.to_path_buf());
    tokio::task::spawn_blocking(move || install::unpack_ipa(&from, &to)).await.map_err(|e| Error::Msg(e.to_string()))??;
    took.done("unpack");
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    took.done("wait its turn");
    report(Progress::new(id, "installing", 0, 0));
    let Some(games) = part(app) else { return Err(Error::Msg(NOT_PLACED.into())) };
    let (h, game) = (app.clone(), id.to_string());
    let args = json!({ "game": id, "name": name, "dir": staging });
    let step = move |s: Value| {
        let n = |k: &str| s.get(k).and_then(Value::as_u64).unwrap_or(0);
        crate::tell_install(&h, Progress::new(&game, "installing", n("done"), n("total")));
    };
    let answer = games.run("install", args, step).await.map_err(|why| {
        crate::trail::note(format!("Install {id} (iOS): {why}"));
        Error::Msg(sentence(&why).into())
    });
    took.done("sign and place");
    answer
}

/// How many times a game says how to get back to the launcher, over all games.
#[cfg(target_os = "ios")]
const HINTS: u64 = 3;

/// Play. The launcher ends here: what has to be kept is saved before iOS opens it as the game.
#[cfg(target_os = "ios")]
pub async fn launch(app: &AppHandle, st: &App, g: &Installed) -> Res<()> {
    let (ui, quick_menu) = {
        let l = st.lib.lock().unwrap();
        (l.settings.ui.clone(), l.settings.quick_menu)
    };
    let hints = ui.get("ios_hints").and_then(Value::as_u64).unwrap_or(0);
    // The words the game shows, in the launcher's language: the window keeps them here.
    let word = |k: &str| ui.get("ios_words").and_then(|w| w.get(k)).and_then(Value::as_str).unwrap_or("").to_string();
    let mut args = json!({ "game": g.id, "name": g.name, "back": word("back"), "total": g.played_secs });
    // The menu a controller opens over the game. Without its words there is none, and the game has
    // the controller to itself (Settings, Quick Menu Over Games).
    if quick_menu {
        args["menu"] = ui.get("ios_words").cloned().unwrap_or_default();
    }
    if hints < HINTS {
        args["hint"] = Value::String(word("hint"));
    }
    crate::trail::note(format!("Play {} (iOS): {} {} inside the launcher", g.id, g.bundle, g.tag));
    let was = g.last_played;
    {
        let mut l = st.lib.lock().unwrap();
        if let Some(g) = l.installed.get_mut(&g.id) {
            g.last_played = library::now();
        }
        if hints < HINTS {
            l.settings.ui["ios_hints"] = json!(hints + 1);
        }
    }
    st.save();
    if let Err(why) = ask(app, "launch", args).await {
        crate::trail::note(format!("Play {} (iOS): didn't start ({why})", g.id));
        if let Some(g) = st.lib.lock().unwrap().installed.get_mut(&g.id) {
            g.last_played = was;
        }
        st.save();
        return Err(Error::Msg(if why == "no-app" { GET_AGAIN } else { sentence(&why) }.into()));
    }
    Ok(())
}

/// Uninstall. `keep`: the game's own folder (saves, settings and the files the player added) stays,
/// and is there again if the player gets the game again. Never on the main thread.
#[cfg(target_os = "ios")]
pub fn remove(app: &AppHandle, id: &str, keep: bool) -> Res<()> {
    let Some(games) = part(app) else { return Err(Error::Msg(NOT_PLACED.into())) };
    let answer = games.run_here("remove", json!({ "game": id, "data": !keep }));
    crate::trail::note(format!("Uninstall {id} (iOS): {}", answer.as_ref().map(|v| v.to_string()).unwrap_or_else(|e| e.clone())));
    answer.map(|_| ()).map_err(|why| Error::Msg(sentence(&why).into()))
}

/// The launcher's start after a game: its play time goes on the game, a link that came while it was
/// on is opened, and the window hears of one that didn't end well. Asked once; `null` with no game.
#[cfg(target_os = "ios")]
async fn last(app: &AppHandle, st: &App) -> Res<Value> {
    static ASKED: AtomicBool = AtomicBool::new(false);
    if ASKED.swap(true, Ordering::SeqCst) || !here(app).await {
        return Ok(Value::Null);
    }
    // A game whose unpacking was cut short, by the launcher being closed.
    for e in std::fs::read_dir(st.dir.join("cache/ipa")).into_iter().flatten().flatten() {
        if e.file_name().to_string_lossy().ends_with(".unpacked") {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
    let answer = ask(app, "status", json!({ "last": true })).await.map_err(Error::Msg)?;
    if let Some(link) = answer.get("link").and_then(Value::as_str).and_then(crate::link_target) {
        crate::open_link(app, link);
    }
    let Some(l) = last_from(&answer) else { return Ok(Value::Null) };
    let short: String = l.error.chars().take(1500).collect();
    crate::trail::note(format!("Play {} (iOS): {} after {} s{}{short}", l.game, l.how, l.secs, if short.is_empty() { "" } else { ": " }));
    let name = {
        let mut lib = st.lib.lock().unwrap();
        let Some(g) = lib.installed.get_mut(&l.game) else { return Ok(Value::Null) };
        g.played_secs += l.secs;
        if l.secs >= 10 {
            g.last_played = l.started + l.secs;
            g.sessions.push([l.started, l.secs]);
            let n = g.sessions.len();
            if n > 500 {
                g.sessions.drain(..n - 500);
            }
        }
        g.name.clone()
    };
    st.save();
    Ok(json!({ "game": l.game, "name": name, "secs": l.secs, "how": l.how, "error": short }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn an_install_says_how_long_each_part_took() {
        let took = Took { since: std::time::Instant::now(), parts: vec![("find", 0.42), ("download", 12.0), ("unpack", 1.04)] };
        assert_eq!(took.line(17_250_000), "17.2 MB in 13.5 s (find 0.4, download 12.0, unpack 1.0)");
    }

    #[test]
    fn each_part_of_an_install_is_timed_from_the_end_of_the_one_before() {
        let from = std::time::Instant::now() - std::time::Duration::from_secs(10);
        let mut took = Took { since: from, parts: vec![("find", 4.0)] };
        took.done("download");
        assert!((took.parts[1].1 - 6.0).abs() < 0.5, "{}", took.parts[1].1);
    }

    #[test]
    fn a_certificate_link_gives_its_two_values_whole() {
        // As AltStore fills the template in: both values %-coded.
        let got = certificate_link("recomplauncher://certificate?cert=MIIK%2Bab%2Fc%3D%3D&password=p%2Bq%26r%20s").unwrap();
        assert_eq!(got, ("MIIK+ab/c==".into(), "p+q&r s".into()));
        // Not coded: a + is still a +.
        assert_eq!(certificate_link("RecompLauncher://certificate/?cert=MII+x=&password=a+b").unwrap(), ("MII+x=".into(), "a+b".into()));
        // As typed: what would end a value in a link is part of the password.
        assert_eq!(certificate_link("recomplauncher://certificate?cert=MIIK%3D&password=me&you=#1?").unwrap(), ("MIIK=".into(), "me&you=#1?".into()));
        // "100% me", which iOS can't have in a link: it codes the lot again.
        assert_eq!(certificate_link("recomplauncher://certificate?cert=MII%252Bx%253D&password=100%25%20me").unwrap(), ("MII+x=".into(), "100% me".into()));
        assert_eq!(certificate_link("recomplauncher://certificate?cert=QQ").unwrap(), ("QQ".into(), String::new()));
        for other in ["recomplauncher://certificate", "recomplauncher://certificate?password=x", "recomplauncher://certificate?cert=", "recomplauncher://game/certificate?cert=a", "https://certificate?cert=a", ""] {
            assert_eq!(certificate_link(other), None, "{other}");
        }
        // Broken codes stay as they came, and don't stop the launcher.
        assert_eq!(plain("a%zz%4"), "a%zz%4");
        assert_eq!(plain("é%C3%A9%"), "éé%");
    }

    #[test]
    fn a_certificate_left_by_a_computer_is_read_once_and_gone() {
        let dir = std::env::temp_dir().join(format!("rl-certificate-left-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("certificate.link");
        assert_eq!(certificate_left(&dir), None);
        std::fs::write(&file, "recomplauncher://certificate?cert=MIIK%3D&password=p%20w\n").unwrap();
        assert_eq!(certificate_left(&dir), Some(("MIIK=".into(), "p w".into())));
        assert!(!file.exists());
        assert_eq!(certificate_left(&dir), None);
        // One that can't be read doesn't stay either.
        std::fs::write(&file, [0xff, 0xfe]).unwrap();
        assert_eq!(certificate_left(&dir), None);
        assert!(!file.exists());
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn a_certificate_is_never_taken_for_a_game_link() {
        assert!(crate::link_target("recomplauncher://certificate?cert=a&password=b").is_none());
    }

    #[test]
    fn how_the_last_game_went() {
        let l = |state: &str| last_from(&json!({ "last": { "game": "sm64", "started": 1000, "ended": 1600, "played": 540, "state": state } })).unwrap();
        assert_eq!(l("quit"), Last { game: "sm64".into(), started: 1000, secs: 540, how: "ended", error: String::new() });
        assert_eq!(l("away").how, "ended");
        assert_eq!(l("on").how, "stopped");
        assert_eq!(l("start").how, "never");
        assert_eq!(l("none").how, "never");
        assert_eq!(last_from(&json!({ "certificate": true })), None);
        assert_eq!(last_from(&json!({ "last": { "state": "on" } })), None);
    }

    #[test]
    fn play_time_is_never_longer_than_the_time_that_passed() {
        let secs = |started: u64, ended: u64, played: u64| last_from(&json!({ "last": { "game": "a", "started": started, "ended": ended, "played": played, "state": "quit" } })).unwrap().secs;
        assert_eq!(secs(1000, 1100, 99), 99);
        assert_eq!(secs(1000, 1100, 90000), 105);
        // The clock went back while it was on.
        assert_eq!(secs(1000, 500, 60), 60);
        assert_eq!(secs(1000, 500, 9_000_000), 86400);
        assert_eq!(secs(1000, 0, 0), 0);
    }

    #[test]
    fn every_answer_has_its_sentence() {
        assert_eq!(sentence("no-certificate"), SET_UP_FIRST);
        assert_eq!(sentence("bad-certificate"), SET_UP_AGAIN);
        assert_eq!(sentence("old-ios 18.0"), OLD_IOS);
        assert_eq!(sentence("files: No space left"), NOT_PLACED);
        assert_eq!(sentence("sign: anything"), NOT_SIGNED);
        assert_eq!(sentence("locked"), LOCKED);
        assert_eq!(sentence(""), NOT_SIGNED);
        assert_eq!(GET_AGAIN, GET_AGAIN.trim());
    }
}
