//! Where the launcher's server is, and how gently it's asked.
//!
//! Every request to the RecompLauncher server goes through `send`. When a site answers with
//! trouble (no answer, a timeout, 403, 408, 429 or a 5xx), the launcher stops asking that site for
//! a while: 30 seconds at first, doubling up to an hour, with a random part so launchers don't all
//! come back at the same moment. A Retry-After from the site is respected. While a site is resting,
//! the launcher works from what it has on disk, and the window shows a small "Offline" mark.
//! A request that couldn't connect at all (no network yet, just after sleep, a Wi-Fi drop) never
//! reached the site, so that site is asked again every 15 to 20 seconds instead: the mark goes
//! within seconds of the connection coming back.
//! The log (launcher-trail.log) says each time what was asked, why it failed and how long it had
//! taken, and which failure put the site to rest as Offline.

use crate::clock::Mark;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// The RecompLauncher server: the list, release info, accounts, cloud saves, logs and stats. Move
/// the API to its own address (api.recomplauncher.com, say) by changing this one line.
pub const API_BASE: &str = "https://recomplauncher.com";

/// Smaller copies of the site's pictures (made once on the server, cached by Cloudflare), as the
/// website's own thumb() helper asks for them: ?f=<file in /media>&w=<width>.
pub const THUMBS: &str = "https://recompstore.com/api/thumb.php";

/// The website people open in their browser (download page, links). Not used for requests.
pub const SITE: &str = "https://recomplauncher.com";

/// The server to ask: `API_BASE`, or RL_API for testing against a local copy of the site.
pub fn base() -> String {
    std::env::var("RL_API").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| API_BASE.into()).trim_end_matches('/').to_string()
}

/// How long a quick question to the server may take.
pub const QUICK: Duration = Duration::from_secs(10);
/// A bigger answer: a picture for a shortcut, or the list, which has this long to begin and then as
/// long as it keeps coming (see `body`).
pub const LONGER: Duration = Duration::from_secs(20);
/// A save going up or coming down, or a log being sent.
pub const TRANSFER: Duration = Duration::from_secs(60);
/// The most the whole of an answer read with `body` may take while it keeps coming: the list is a
/// few megabytes, which a slow connection needs a minute or more for.
pub const MOST: Duration = Duration::from_secs(180);

const FIRST_WAIT: u64 = 30;
/// The rest after a request that couldn't connect at all (plus up to 5 seconds at random). It
/// never reached the site, so asking again soon costs the site nothing, and it doesn't grow.
const NO_LINK_WAIT: u64 = 15;
/// While requests keep failing to connect, the log says so once in this long, not on every try.
const NO_LINK_SAY_EVERY: Duration = Duration::from_secs(600);
/// The longest rest for release info, pictures, saves and usage.
const MOST_WAIT: u64 = 3600;
/// The longest the site itself rests (the list, the account, updates): five minutes, then it's
/// asked again (see probe), so an Offline mark never sticks for hours after the site is back.
/// Achievements and profiles too, so unlocks don't wait for hours.
const SITE_MOST_WAIT: u64 = 300;
/// A request the player asked for themselves still waits this long after the last try.
const PLAYER_GAP: Duration = Duration::from_secs(30);

/// Its times are on the clock that counts sleep (clock.rs): a rest that ran out while the PC slept
/// is over when it wakes.
#[derive(Default)]
struct Gate {
    fails: u32,
    until: Option<Mark>,
    last_try: Option<Mark>,
    /// When the last failure was counted: requests already on their way then don't count again.
    last_fail: Option<Mark>,
    /// A non-trouble answer cleared this cooldown. Older in-flight failures cannot reopen it.
    last_good: Option<Mark>,
    /// When the log last said this site couldn't be reached (see NO_LINK_SAY_EVERY).
    said: Option<Mark>,
}

/// What kind of failure it was: it decides how long the site rests.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Failed {
    /// It couldn't connect at all: no network, a name that couldn't be looked up, a refused or
    /// blocked connection. The request never reached the site.
    NoLink,
    /// No answer in time, or one that was cut off, refused (403) or wasn't what was asked for.
    NoAnswer,
    /// The site answered that it's busy (429 or a 5xx).
    Busy,
}

impl Failed {
    fn of(e: &reqwest::Error) -> Self {
        if e.is_connect() {
            Failed::NoLink
        } else {
            Failed::NoAnswer
        }
    }
}

static GATES: Mutex<Option<HashMap<String, Gate>>> = Mutex::new(None);
static OFFLINE: AtomicBool = AtomicBool::new(false);
/// The server answered, but with trouble (a 5xx or 429): it's busy, not this PC offline.
static BUSY: AtomicBool = AtomicBool::new(false);
static APP: OnceLock<AppHandle> = OnceLock::new();
static SALT: AtomicU64 = AtomicU64::new(0);

pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

/// The running launcher, for code that tells the window something without being handed it.
pub fn app() -> Option<&'static AppHandle> {
    APP.get()
}

/// Is the server resting (it had trouble and isn't being asked right now)?
pub fn offline() -> bool {
    OFFLINE.load(Ordering::Relaxed)
}

/// While resting: was it the server saying it's busy (it answered 5xx or 429), rather than no
/// answer at all? The window then says the website is busy and the launcher is retrying.
pub fn busy() -> bool {
    OFFLINE.load(Ordering::Relaxed) && BUSY.load(Ordering::Relaxed)
}

/// While resting: did the last tries get no answer at all? Asking such a site again usually costs
/// the whole of a request's time, where a busy one says so within moments.
pub fn silent() -> bool {
    offline() && !busy()
}

/// A random number from 0 up to (not including) 1.
pub fn random() -> f64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    h.write_u64(SALT.fetch_add(1, Ordering::Relaxed));
    (h.finish() >> 11) as f64 / (1u64 << 53) as f64
}

/// `secs`, stretched by up to `extra` (0.2 = up to 20% more) at random, so timers on different PCs
/// drift apart.
pub fn spread(secs: u64, extra: f64) -> Duration {
    Duration::from_secs_f64(secs as f64 * (1.0 + extra * random()))
}

fn host(url: &str) -> String {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_ascii_lowercase)).unwrap_or_default()
}

/// What a failure puts to rest: the whole site, except release info (gh.php passes on GitHub's own
/// trouble with one repo, which says nothing about the site), which rests on its own, and pictures
/// (a page of covers asked for at once can meet the site's limit, which says nothing about the
/// rest of it: the list, updates and reports carry on).
///
/// Cloud saves going up or coming down rest on their own ("{host}/saves"): a big upload that's cut
/// off or too slow says nothing about the list or the account. So does usage and logs
/// ("{host}/stats"), and playtime ("{host}/play"), which a site without that call yet fails
/// every time. So do the plugin list and its zips ("{host}/plugins"): a zip that can't be had says
/// nothing about the catalog or the account. So do achievements ("{host}/ach") and profiles
/// ("{host}/profile"), which are beside pictures on their host. Only the site's own gate marks it
/// Offline.
fn key(url: &str) -> String {
    let h = host(url);
    let parsed = reqwest::Url::parse(url).ok();
    let path = parsed.as_ref().map(|u| u.path().to_string()).unwrap_or_default();
    let action = parsed.as_ref().and_then(|u| u.query_pairs().find(|(k, _)| k == "a").map(|(_, v)| v.to_string())).unwrap_or_default();
    if path.ends_with("/api/launcher.php") && matches!(action.as_str(), "save-put" | "save-start" | "save-done" | "save-get" | "save-delete") {
        format!("{h}/saves")
    } else if path.ends_with("/api/launcher.php") && action == "play" {
        format!("{h}/play")
    } else if path.ends_with("/api/launcher-ping.php") || path.ends_with("/api/logs.php") || (path.ends_with("/api/launcher.php") && matches!(action.as_str(), "events" | "hello" | "report")) {
        format!("{h}/stats")
    } else if path.ends_with("/api/gh.php") {
        format!("{h}/gh")
    } else if path.ends_with("/api/gl.php") {
        format!("{h}/gl")
    } else if path.ends_with("/api/sf.php") {
        format!("{h}/sf")
    } else if path.ends_with("/api/ach.php") {
        format!("{h}/ach")
    } else if path.ends_with("/api/profile.php") {
        format!("{h}/profile")
    } else if path.starts_with("/plugins/") {
        format!("{h}/plugins")
    } else if path.starts_with("/media/") || path.ends_with("/api/thumb.php") || url.starts_with(THUMBS) {
        format!("{h}/pictures")
    } else {
        h
    }
}

fn is_api(k: &str) -> bool {
    k == host(&base())
}

/// How long to wait after the `fails`-th failure in a row: a random time between half the step and
/// the whole of it (never under 30 seconds, never over `most`; the first is 30 to 45 seconds).
/// Steps: 30 s, 60 s, 2 min ... up to `most`.
fn wait_after(fails: u32, r: f64, most: u64) -> u64 {
    let step = FIRST_WAIT.saturating_mul(1u64 << fails.saturating_sub(1).min(20)).min(most);
    let lo = (step / 2).max(FIRST_WAIT).min(most);
    let hi = step.max(lo + 15).min(most);
    lo + ((hi.saturating_sub(lo)) as f64 * r).round() as u64
}

/// The longest a gate rests: five minutes for the site itself, achievements and profiles, an hour
/// for the rest.
fn most_wait(k: &str) -> u64 {
    let short = is_api(k) || k.ends_with("/ach") || k.ends_with("/profile");
    if short { SITE_MOST_WAIT } else { MOST_WAIT }
}

/// Retry-After, in seconds or as a date. Capped at six hours.
fn retry_after(r: &reqwest::Response) -> Option<u64> {
    let v = r.headers().get(reqwest::header::RETRY_AFTER)?.to_str().ok()?.trim().to_string();
    let secs = match v.parse::<u64>() {
        Ok(s) => s,
        Err(_) => {
            let when = chrono::DateTime::parse_from_rfc2822(&v).ok()?;
            (when.timestamp() - chrono::Utc::now().timestamp()).max(0) as u64
        }
    };
    Some(secs.min(6 * 3600))
}

/// Statuses that mean "the site is having trouble, leave it alone for a bit".
pub fn trouble_status(code: u16) -> bool {
    matches!(code, 403 | 408 | 429) || (500..600).contains(&code)
}

/// Called once each time the site comes back after being Offline (lib.rs asks for the list again).
static ON_BACK: OnceLock<fn(&AppHandle)> = OnceLock::new();

pub fn on_back(f: fn(&AppHandle)) {
    let _ = ON_BACK.set(f);
}

/// `because`: the request that tipped it into Offline and why it failed, for the log.
fn set_offline(v: bool, answered: bool, because: &str) {
    let busy_changed = v && BUSY.swap(answered, Ordering::Relaxed) != answered;
    let was = OFFLINE.swap(v, Ordering::Relaxed);
    if was != v || busy_changed {
        if was != v {
            crate::trail::note(&if !v { "note: Online again".to_string() } else if because.is_empty() { "note: the site is resting (Offline)".to_string() } else { format!("note: the site is resting (Offline) after {because}") });
        }
        if let Some(app) = APP.get() {
            let _ = app.emit("net", serde_json::json!({ "offline": v, "busy": v && answered }));
            if was && !v {
                if let Some(f) = ON_BACK.get() {
                    f(app);
                }
            }
        }
    }
}

/// While Offline: once the site's rest is over, one quick question to it (the list's headers,
/// nothing downloaded). An answer clears Offline by itself, with nothing for the player to do;
/// no answer rests it again (five minutes at most, 15 to 20 seconds when it couldn't connect).
pub async fn probe(http: &reqwest::Client) -> bool {
    let url = format!("{}/pc-catalog.json", base());
    if !offline() || wait_left(&url) > 0 {
        return false;
    }
    matches!(send(http.head(&url).timeout(QUICK), &url, false).await, Ok(r) if !trouble_status(r.status().as_u16()))
}

fn gate_rests(g: &HashMap<String, Gate>, k: &str, player: bool) -> bool {
    let Some(gate) = g.get(k) else { return false };
    match gate.until {
        Some(u) if Mark::now() < u => !(player && gate.last_try.map(|t| t.elapsed() >= PLAYER_GAP).unwrap_or(true)),
        _ => false,
    }
}

/// Should a request to this address be skipped right now? `player`: the player asked for it
/// (a button, opening a page), which goes through once 30 seconds have passed since the last try.
pub fn resting(url: &str, player: bool) -> bool {
    let (h, k) = (host(url), key(url));
    let mut g = GATES.lock().unwrap();
    let g = g.get_or_insert_with(HashMap::new);
    gate_rests(g, &h, player) || (k != h && gate_rests(g, &k, player))
}

fn tried(url: &str) {
    let mut g = GATES.lock().unwrap();
    g.get_or_insert_with(HashMap::new).entry(key(url)).or_default().last_try = Some(Mark::now());
}

fn went_well(url: &str) {
    let (h, k) = (host(url), key(url));
    {
        let mut g = GATES.lock().unwrap();
        let g = g.get_or_insert_with(HashMap::new);
        // An answer means the site is up; release info's own rest ends only with an answer about it.
        for x in [&h, &k] {
            let gate = g.entry(x.clone()).or_default();
            gate.fails = 0;
            gate.until = None;
            gate.last_good = Some(Mark::now());
            gate.said = None;
        }
        // Keep the indicator and its event ordered with the gate transition on other threads.
        if is_api(&h) {
            set_offline(false, false, "");
        }
    }
}

/// `started`: when the failed request was sent. Requests that were already on their way when an
/// earlier failure was counted don't count again (an outage is one failure, not ten).
fn went_badly(url: &str, after: Option<u64>, started: Mark) {
    went_badly_as(url, after, started, Failed::NoAnswer, "")
}

/// What was asked, for the log: the address's path and its action (`a=`), never the rest of the
/// address. "/pc-catalog.json", "/api/launcher.php?a=me".
fn asked(url: &str) -> String {
    let Ok(u) = reqwest::Url::parse(url) else { return String::new() };
    match u.query_pairs().find(|(k, _)| k == "a") {
        Some((_, a)) => format!("{}?a={a}", u.path()),
        None => u.path().to_string(),
    }
}

/// Why a request got no answer, in a few words for the log: it took too long, the secure
/// connection failed or was cut while it opened (what a filter, antivirus or VPN blocking the site
/// by name does), it couldn't connect, the answer was cut off, or it failed another way, with the
/// deepest reason underneath (a refused connection, a name that couldn't be looked up).
pub(crate) fn why_failed(e: &reqwest::Error) -> String {
    let kind = if e.is_timeout() {
        "it took too long"
    } else if tls_failed(e) {
        "the secure connection failed"
    } else if handshake_cut(e) {
        "the connection was cut while it opened"
    } else if e.is_connect() {
        "couldn't connect"
    } else if e.is_body() || e.is_decode() {
        "the answer was cut off"
    } else {
        "the request failed"
    };
    match causes(e).last() {
        Some(under) if !e.is_timeout() => format!("{kind} ({})", under.to_string().chars().take(160).collect::<String>()),
        _ => kind.to_string(),
    }
}

/// Why a trouble status counts as trouble, for the log. A 403 from Cloudflare's own check page
/// (some networks and VPNs get one) is said as such: that's the network, not the site being busy.
fn why_status(r: &reqwest::Response) -> String {
    let code = r.status().as_u16();
    let challenge = r.headers().get("cf-mitigated").and_then(|v| v.to_str().ok()).is_some_and(|v| v.eq_ignore_ascii_case("challenge"));
    if code == 403 && challenge {
        "it answered 403, Cloudflare's check page".to_string()
    } else {
        format!("it answered {code}")
    }
}

/// `kind`: how it failed (see Failed). `why`: what went wrong, for the log (see why_failed); the
/// failed request's address and how long it took are added to it.
fn went_badly_as(url: &str, after: Option<u64>, started: Mark, kind: Failed, why: &str) {
    let k = key(url);
    let why = described(url, why, started.elapsed());
    let (secs, say) = {
        let mut g = GATES.lock().unwrap();
        let gate = g.get_or_insert_with(HashMap::new).entry(k.clone()).or_default();
        // A successful answer after this request started already established that the site
        // recovered. Discard the old failure before it changes the cooldown or Offline mark.
        if gate.last_good.map(|t| started < t).unwrap_or(false) {
            return;
        }
        let counted = gate.last_fail.map(|t| started < t).unwrap_or(false);
        if !counted {
            gate.fails = gate.fails.saturating_add(1);
            // Two count toward Offline, but no more: they cost the site nothing, so the waits
            // after real trouble once the connection is back start low.
            if kind == Failed::NoLink {
                gate.fails = gate.fails.min(2);
            }
            gate.last_fail = Some(Mark::now());
        }
        let mut secs = match kind {
            Failed::NoLink => NO_LINK_WAIT + (5.0 * random()).round() as u64,
            _ => wait_after(gate.fails.max(1), random(), most_wait(&k)),
        };
        if let Some(a) = after {
            // The site said when: then, plus a little so everyone doesn't come back together.
            // Still never past the longest rest of a gate that rests for minutes only.
            secs = secs.max(a + (a as f64 * 0.25 * random()).min(300.0) as u64);
            if most_wait(&k) == SITE_MOST_WAIT {
                secs = secs.min(SITE_MOST_WAIT);
            }
        }
        let until = Mark::now() + Duration::from_secs(secs);
        let longer = gate.until.is_some_and(|u| u > until);
        // Never shortened by a later failure of the same outage.
        if counted && longer {
            return;
        }
        // Nor by one that couldn't connect: a longer rest the busy site asked for still holds.
        if longer && kind == Failed::NoLink {
            secs = gate.until.map(|u| u.saturating_duration_since(Mark::now()).as_secs()).unwrap_or(secs);
        } else {
            gate.until = Some(until);
        }
        // One hiccup does not mean Offline. Publish this while the gate is still locked so a
        // successful recovery cannot be followed by an older failure's delayed indicator update.
        if is_api(&k) && gate.fails >= 2 {
            set_offline(true, kind == Failed::Busy, &why);
        }
        let say = say_now(gate.said, kind);
        if say && kind == Failed::NoLink {
            gate.said = Some(Mark::now());
        }
        (secs, say)
    };
    if say {
        crate::trail::note(&rest_note(&k, &why, secs, kind));
    }
}

/// Whether a failure goes in the log. One that couldn't connect is said the first time, then once
/// every ten minutes while it lasts: the site is asked again every few seconds meanwhile, and a line
/// each time would push everything else out of the log.
fn say_now(said: Option<Mark>, kind: Failed) -> bool {
    kind != Failed::NoLink || said.is_none_or(|t| t.elapsed() >= NO_LINK_SAY_EVERY)
}

/// A failure as the log says it: what was asked, what went wrong and how long it had taken.
/// Empty when nothing was said about it.
fn described(url: &str, why: &str, took: Duration) -> String {
    if why.is_empty() {
        return String::new();
    }
    format!("{}: {why}, after {:.1} s", asked(url), took.as_secs_f64())
}

/// The log's line for a rest. `why` from `described`.
fn rest_note(k: &str, why: &str, secs: u64, kind: Failed) -> String {
    if kind == Failed::NoLink {
        return format!("note: {k} couldn't be reached ({why}); asking again in {secs}s");
    }
    if why.is_empty() {
        format!("note: {k} was slow or busy; resting {secs}s")
    } else {
        format!("note: {k} was slow or busy ({why}); resting {secs}s")
    }
}

/// Said for an answer that isn't what was asked for (a hosting page instead of the list, say).
pub const NOT_ASKED: &str = "the answer wasn't what was asked for";

/// An answer came, but not one that makes sense (a hosting page instead of the list, say), or it
/// was cut off: treated like the site having trouble. `why`: NOT_ASKED, or why_failed's words for
/// an answer that stopped coming.
pub fn bad_answer(url: &str, why: &str) {
    went_badly_as(url, None, Mark::now(), Failed::NoAnswer, why);
}

/// Seconds until this address can be asked again (0 when it can be now).
pub fn wait_left(url: &str) -> u64 {
    let g = GATES.lock().unwrap();
    let left = |k: &str| g.as_ref().and_then(|m| m.get(k)).and_then(|gate| gate.until).map(|u| u.saturating_duration_since(Mark::now()).as_secs()).unwrap_or(0);
    left(&host(url)).max(left(&key(url)))
}

tokio::task_local! {
    /// Set for what the player asked for straight away (Upload Now, Check Again): the site is asked
    /// even while it rests.
    static NOW: bool;
}

/// Runs `f` with every request in it sent straight away, resting or not: only for a button the
/// player pressed to try again now.
pub async fn now<F: std::future::Future>(f: F) -> F::Output {
    NOW.scope(true, f).await
}

/// Inside `now()`?
pub fn forced() -> bool {
    NOW.try_with(|v| *v).unwrap_or(false)
}

/// The one way to ask the server. A site that's resting isn't asked at all; trouble makes it rest.
/// The answer comes back whatever its status, for the caller to read.
pub async fn send(rb: reqwest::RequestBuilder, url: &str, player: bool) -> Result<reqwest::Response, crate::Error> {
    send_allowing(rb, url, player, &[]).await
}

/// `send`, where some statuses are a normal answer and not trouble: the Android list's 403 (signed
/// out, or not a tester) mustn't make the whole site rest.
pub async fn send_allowing(rb: reqwest::RequestBuilder, url: &str, player: bool, normal: &[u16]) -> Result<reqwest::Response, crate::Error> {
    send_checked(rb, None, url, player, normal, None).await
}

/// Asks one of the website's pages for achievements or profiles (`api`) for `action`. Its 403 (not a
/// tester, a hidden profile) is a normal answer. `player` as in `resting`.
pub async fn ask_page(rb: reqwest::RequestBuilder, api: &str, action: &str, player: bool) -> Result<reqwest::Response, crate::Error> {
    send_allowing(rb.query(&[("a", action)]), &format!("{api}?a={action}"), player, &[403]).await
}

/// `send_allowing` for an answer that can be big (the list): the answer has `start` to begin
/// coming, and the request's own timeout is the most the whole of it may take. Read it with
/// `body`, which keeps reading while it keeps coming.
pub async fn send_starting_within(rb: reqwest::RequestBuilder, url: &str, player: bool, normal: &[u16], start: Duration) -> Result<reqwest::Response, crate::Error> {
    send_checked(rb, None, url, player, normal, Some(start)).await
}

/// `send` for a body that's a stream, with the caller's spare copy of it (see ech::send_with_spare).
pub async fn send_with_spare(rb: reqwest::RequestBuilder, spare: reqwest::RequestBuilder, url: &str, player: bool) -> Result<reqwest::Response, crate::Error> {
    send_checked(rb, Some(spare), url, player, &[], None).await
}

async fn send_checked(rb: reqwest::RequestBuilder, spare: Option<reqwest::RequestBuilder>, url: &str, player: bool, normal: &[u16], start: Option<Duration>) -> Result<reqwest::Response, crate::Error> {
    if !forced() && resting(url, player) {
        if busy() && is_api(&key(url)) {
            return Err(crate::Error::Net(format!("{} is busy, retrying in {}s. Using what's saved on this PC.", host(url), wait_left(url).max(1))));
        }
        return Err(crate::Error::Net(format!("Can't reach {} right now. Using what's saved on this PC.", host(url))));
    }
    tried(url);
    let started = Mark::now();
    // With its name hidden (Encrypted Client Hello) when the usual way is blocked by name, or as
    // Settings → Networking says (ech.rs).
    let sent = crate::ech::send_with_spare(rb, spare);
    let answer = match start {
        None => sent.await,
        Some(start) => match tokio::time::timeout(start, sent).await {
            Ok(answer) => answer,
            // No answer began in time: the same as a request that timed out.
            Err(_) => {
                went_badly(url, None, started);
                return Err(crate::Error::too_long(Some(&host(url))));
            }
        },
    };
    match answer {
        Ok(r) => {
            let code = r.status().as_u16();
            if trouble_status(code) && !normal.contains(&code) {
                let kind = if code == 429 || code >= 500 { Failed::Busy } else { Failed::NoAnswer };
                went_badly_as(url, if matches!(code, 429 | 503) { retry_after(&r) } else { None }, started, kind, &why_status(&r));
            } else {
                went_well(url);
            }
            Ok(r)
        }
        Err(e) => {
            went_badly_as(url, None, started, Failed::of(&e), &why_failed(&e));
            Err(e.into())
        }
    }
}

/// Why an answer read with `body` didn't come whole.
#[derive(Debug)]
pub enum Cut {
    /// Nothing more came for as long as it was given.
    Quiet,
    /// The connection failed, or the request's own timeout ran out.
    Failed(reqwest::Error),
}

impl Cut {
    /// What the window says about it.
    pub fn error(self, url: &str) -> crate::Error {
        match self {
            Cut::Quiet => crate::Error::too_long(Some(&host(url))),
            Cut::Failed(e) => e.into(),
        }
    }

    /// Why, for the log (see why_failed).
    pub fn why(&self) -> String {
        match self {
            Cut::Quiet => "the answer stopped coming".to_string(),
            Cut::Failed(e) => why_failed(e),
        }
    }
}

/// An answer's body, read for as long as it keeps coming: the list on a slow connection takes the
/// time it needs, where a timeout for the whole request cut it off and it never came. It's given up
/// when nothing comes for `quiet`, or the request's own timeout (the most it may take) runs out.
pub async fn body(mut r: reqwest::Response, quiet: Duration) -> Result<Vec<u8>, Cut> {
    // A size it says (none while it comes compressed), never trusted past 16 MB.
    let mut got = Vec::with_capacity(r.content_length().unwrap_or(0).min(16 << 20) as usize);
    loop {
        match tokio::time::timeout(quiet, r.chunk()).await {
            Ok(Ok(Some(piece))) => got.extend_from_slice(&piece),
            Ok(Ok(None)) => return Ok(got),
            Ok(Err(e)) => return Err(Cut::Failed(e)),
            Err(_) => return Err(Cut::Quiet),
        }
    }
}

/// Pictures: not asked while the site rests, and only the site not answering at all (or saying
/// it's busy) makes it rest; one missing or refused picture doesn't.
/// A picture that didn't come, and why, said once each time the launcher runs: a report about
/// missing covers then says what stopped them (a refusal, a blocked connection, a page instead).
pub(crate) fn picture_trouble(url: &str, why: &str) {
    static SAID: AtomicBool = AtomicBool::new(false);
    if !SAID.swap(true, Ordering::Relaxed) {
        crate::trail::note(&format!("note: pictures from {} didn't load ({why})", host(url)));
    }
}

fn picture_went_well(url: &str) {
    let mut g = GATES.lock().unwrap();
    let gate = g.get_or_insert_with(HashMap::new).entry(key(url)).or_default();
    gate.fails = 0;
    gate.until = None;
    gate.last_good = Some(Mark::now());
}

pub async fn send_picture(rb: reqwest::RequestBuilder, url: &str) -> Option<reqwest::Response> {
    if resting(url, false) {
        return None;
    }
    let started = Mark::now();
    match crate::ech::send(rb).await {
        Ok(r) => {
            let code = r.status().as_u16();
            if !r.status().is_success() {
                picture_trouble(url, &format!("the site answered {code}"));
            }
            if matches!(code, 429 | 503) {
                went_badly_as(url, retry_after(&r), started, Failed::Busy, &why_status(&r));
            } else if r.status().is_success() && key(url) != host(url) {
                // Pictures come again: their own rest is over (the site's isn't touched).
                picture_went_well(url);
            }
            Some(r)
        }
        Err(e) => {
            let why = why_failed(&e);
            picture_trouble(url, &why);
            if e.is_connect() || e.is_timeout() {
                went_badly_as(url, None, started, Failed::of(&e), &why);
            }
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_log_says_what_was_asked_and_why_it_failed() {
        let b = base();
        // The path and its action only: nothing else of the address goes in the log.
        assert_eq!(asked(&format!("{b}/api/launcher.php?game=x&a=me&v=2")), "/api/launcher.php?a=me");
        assert_eq!(asked(&format!("{b}/api/play.php?a=scores&fresh=1766400000001")), "/api/play.php?a=scores");
        assert_eq!(asked(&format!("{b}/pc-catalog.json")), "/pc-catalog.json");
        assert_eq!(asked(&format!("{b}/api/gh.php?repo=a/b")), "/api/gh.php");
        let why = described(&format!("{b}/pc-catalog.json"), "it took too long", Duration::from_millis(20_040));
        assert_eq!(why, "/pc-catalog.json: it took too long, after 20.0 s");
        assert_eq!(rest_note("recomplauncher.com", &why, 37, Failed::NoAnswer), "note: recomplauncher.com was slow or busy (/pc-catalog.json: it took too long, after 20.0 s); resting 37s");
        // Nothing said: the line as it always was.
        assert_eq!(described("https://x.example/a", "", Duration::from_secs(3)), "");
        assert_eq!(rest_note("x.example", "", 30, Failed::NoAnswer), "note: x.example was slow or busy; resting 30s");
    }

    #[tokio::test]
    async fn a_request_that_takes_too_long_or_cannot_connect_says_so() {
        // A server that takes the connection and never answers.
        let quiet = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = quiet.local_addr().unwrap();
        tokio::spawn(async move {
            let mut held = vec![];
            while let Ok((c, _)) = quiet.accept().await {
                held.push(c);
            }
        });
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let e = http.get(format!("http://{at}/pc-catalog.json")).timeout(Duration::from_millis(300)).send().await.unwrap_err();
        assert_eq!(why_failed(&e), "it took too long");
        // Nothing listening there any more.
        let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let free = gone.local_addr().unwrap();
        drop(gone);
        let e = http.get(format!("http://{free}/pc-catalog.json")).timeout(Duration::from_secs(5)).send().await.unwrap_err();
        assert!(why_failed(&e).starts_with("couldn't connect"), "{}", why_failed(&e));
    }

    #[test]
    fn waits_grow_and_stay_spread() {
        // First: 30 to 45 s. Then up to double each time, never over an hour.
        let m = MOST_WAIT;
        assert_eq!(wait_after(1, 0.0, m), 30);
        assert_eq!(wait_after(1, 1.0, m), 45);
        assert_eq!(wait_after(2, 0.0, m), 30);
        assert_eq!(wait_after(2, 1.0, m), 60);
        assert_eq!(wait_after(5, 1.0, m), 480);
        assert_eq!(wait_after(5, 0.0, m), 240);
        assert_eq!(wait_after(8, 1.0, m), 3600);
        assert_eq!(wait_after(40, 1.0, m), 3600);
        // At the top, launchers are still spread over half an hour.
        assert_eq!(wait_after(40, 0.0, m), 1800);
        // The site itself never rests more than five minutes.
        assert_eq!(wait_after(40, 1.0, SITE_MOST_WAIT), 300);
        assert_eq!(wait_after(40, 0.0, SITE_MOST_WAIT), 150);
        assert_eq!(wait_after(1, 1.0, SITE_MOST_WAIT), 45);
    }

    #[test]
    fn one_outage_counts_once() {
        let u = "https://outage-test.example/a";
        let before = Mark::now();
        went_badly(u, None, before);
        // Others that were already on their way when it failed.
        went_badly(u, None, before);
        went_badly(u, None, before);
        let fails = GATES.lock().unwrap().as_ref().unwrap().get("outage-test.example").unwrap().fails;
        assert_eq!(fails, 1);
        assert!(wait_left(u) <= 45);
        // A new try after that, failing too, counts.
        went_badly(u, None, Mark::now() + Duration::from_millis(5));
        let fails = GATES.lock().unwrap().as_ref().unwrap().get("outage-test.example").unwrap().fails;
        assert_eq!(fails, 2);
    }

    #[test]
    fn a_recovered_site_is_not_put_back_to_rest_by_an_old_request() {
        let url = "https://recovered-test.example/api/launcher.php";
        let old_request = Mark::now() - Duration::from_secs(1);
        went_badly(url, None, old_request);
        assert!(resting(url, false));
        went_well(url);
        assert!(!resting(url, false));
        // Another request from the same outage finishes late, after recovery was confirmed.
        went_badly(url, None, old_request);
        assert!(!resting(url, false), "a stale failure reopened the site's cooldown");
        assert_eq!(wait_left(url), 0);
        // Requests made after recovery still count when they fail.
        went_badly(url, None, Mark::now());
        assert!(resting(url, false));
    }

    #[test]
    fn the_first_good_answer_also_rejects_older_failures() {
        let url = "https://first-good-test.example/api/launcher.php";
        let old_request = Mark::now() - Duration::from_secs(1);
        went_well(url);
        went_badly(url, None, old_request);
        assert!(!resting(url, false));
    }

    #[test]
    fn picture_recovery_is_remembered_without_clearing_an_api_outage() {
        let picture = "https://picture-recovered-test.example/media/a.jpg";
        let api = "https://picture-recovered-test.example/api/launcher.php";
        let old_request = Mark::now() - Duration::from_secs(1);
        went_badly(api, None, old_request);
        picture_went_well(picture);
        assert!(resting(api, false), "a picture must not clear the site's API outage");
        went_well(api);
        went_badly(picture, None, old_request);
        assert!(!resting(picture, false), "a stale picture failure reopened its cooldown");
    }

    /// The tests that read or change the site's Offline mark, one at a time.
    static SITE: Mutex<()> = Mutex::new(());

    #[test]
    fn the_plugin_list_and_its_zips_rest_on_their_own() {
        let b = base();
        assert_eq!(key(&format!("{b}/plugins/files/gamebanana/1.0.0.zip")), "recomplauncher.com/plugins");
        assert_eq!(key(&format!("{b}/plugins/list.json")), "recomplauncher.com/plugins");
    }

    #[test]
    fn playtime_rests_on_its_own() {
        let b = base();
        assert_eq!(key(&format!("{b}/api/launcher.php?a=play")), "recomplauncher.com/play");
    }

    #[test]
    fn saves_and_usage_rest_on_their_own() {
        let b = base();
        for a in ["save-put", "save-get", "save-delete"] {
            assert_eq!(key(&format!("{b}/api/launcher.php?a={a}&game=x")), "recomplauncher.com/saves", "{a}");
        }
        for a in ["events", "hello", "report"] {
            assert_eq!(key(&format!("{b}/api/launcher.php?a={a}")), "recomplauncher.com/stats", "{a}");
        }
        assert_eq!(key(&format!("{b}/api/launcher-ping.php")), "recomplauncher.com/stats");
        assert_eq!(key(&format!("{b}/api/logs.php")), "recomplauncher.com/stats");
        // The account, the saves list and the list of games are the site itself.
        for u in [format!("{b}/api/launcher.php?a=me"), format!("{b}/api/launcher.php?a=saves&game=x"), format!("{b}/api/launcher.php"), format!("{b}/api/play.php?a=scores&fresh=1766400000001"), format!("{b}/pc-catalog.json")] {
            assert_eq!(key(&u), "recomplauncher.com", "{u}");
        }
    }

    #[test]
    fn a_site_that_cannot_be_reached_is_asked_again_within_seconds() {
        let _one = SITE.lock().unwrap_or_else(|e| e.into_inner());
        let list = format!("{}/pc-catalog.json", base());
        went_well(&list);
        // No network yet: every try fails before it reaches the site.
        for i in 0..6 {
            went_badly_as(&list, None, Mark::now(), Failed::NoLink, "couldn't connect");
            std::thread::sleep(Duration::from_millis(2));
            assert!(wait_left(&list) <= 20, "try {i}: {}s", wait_left(&list));
        }
        assert!(offline(), "two in a row still means Offline");
        // The connection is back: the next try clears it.
        went_well(&list);
        assert!(!offline());
        assert!(!resting(&list, false));
    }

    #[test]
    fn a_site_is_silent_only_while_it_gives_no_answer() {
        let _one = SITE.lock().unwrap_or_else(|e| e.into_inner());
        let list = format!("{}/pc-catalog.json", base());
        let fails = |kind: Failed| {
            went_badly_as(&list, None, Mark::now(), kind, "");
            std::thread::sleep(Duration::from_millis(2));
        };
        went_well(&list);
        fails(Failed::NoAnswer);
        assert!(!silent(), "one hiccup isn't Offline");
        fails(Failed::NoAnswer);
        assert!(silent());
        fails(Failed::Busy);
        assert!(!silent(), "it answered, if only that it's busy");
        fails(Failed::NoAnswer);
        went_well(&list);
        assert!(!silent());
    }

    #[test]
    fn trouble_once_the_connection_is_back_starts_its_waits_low() {
        let u = "https://lost-then-slow-test.example/a";
        for _ in 0..6 {
            went_badly_as(u, None, Mark::now(), Failed::NoLink, "couldn't connect");
            std::thread::sleep(Duration::from_millis(2));
        }
        // The site answers too slowly once: the third failure's wait, not the seventh's.
        went_badly_as(u, None, Mark::now(), Failed::NoAnswer, "it took too long");
        assert!(wait_left(u) <= 120, "{}s", wait_left(u));
    }

    #[test]
    fn a_rest_the_site_asked_for_holds_when_the_connection_drops() {
        let u = "https://asked-rest-test.example/a";
        went_badly_as(u, Some(200), Mark::now(), Failed::Busy, "it answered 503");
        assert!(wait_left(u) >= 199);
        std::thread::sleep(Duration::from_millis(2));
        went_badly_as(u, None, Mark::now(), Failed::NoLink, "couldn't connect");
        assert!(wait_left(u) >= 190, "{}s", wait_left(u));
    }

    #[test]
    fn a_site_that_cannot_be_reached_is_said_once_every_ten_minutes() {
        assert!(say_now(None, Failed::NoLink));
        assert!(!say_now(Some(Mark::now()), Failed::NoLink));
        // Some PCs haven't been on for eleven minutes: nothing to check then.
        if let Some(earlier) = Mark::now().checked_sub(Duration::from_secs(660)) {
            assert!(say_now(Some(earlier), Failed::NoLink));
        }
        // Every other failure is said each time.
        assert!(say_now(Some(Mark::now()), Failed::NoAnswer));
        assert!(say_now(Some(Mark::now()), Failed::Busy));
        let why = described("https://recomplauncher.com/api/launcher.php?a=me", "couldn't connect (dns error)", Duration::from_millis(40));
        assert_eq!(rest_note("recomplauncher.com", &why, 17, Failed::NoLink), "note: recomplauncher.com couldn't be reached (/api/launcher.php?a=me: couldn't connect (dns error), after 0.0 s); asking again in 17s");
    }

    #[tokio::test]
    async fn a_refused_connection_never_reached_the_site_and_a_quiet_one_did() {
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let free = gone.local_addr().unwrap();
        drop(gone);
        let e = http.get(format!("http://{free}/pc-catalog.json")).timeout(Duration::from_secs(5)).send().await.unwrap_err();
        assert_eq!(Failed::of(&e), Failed::NoLink);
        // It took the connection and said nothing: the request got there.
        let quiet = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = quiet.local_addr().unwrap();
        tokio::spawn(async move {
            let mut held = vec![];
            while let Ok((c, _)) = quiet.accept().await {
                held.push(c);
            }
        });
        let e = http.get(format!("http://{at}/pc-catalog.json")).timeout(Duration::from_millis(300)).send().await.unwrap_err();
        assert_eq!(Failed::of(&e), Failed::NoAnswer);
    }

    #[test]
    fn a_failed_save_never_takes_the_site_offline() {
        let _one = SITE.lock().unwrap_or_else(|e| e.into_inner());
        let (save, list) = (format!("{}/api/launcher.php?a=save-put&game=g", base()), format!("{}/pc-catalog.json", base()));
        went_well(&list);
        for _ in 0..4 {
            went_badly_as(&save, None, Mark::now(), Failed::Busy, "");
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(!offline(), "a cut-off upload isn't the site being down");
        assert!(!resting(&list, false), "the list, account and updates carry on");
        assert!(resting(&save, false), "uploads wait their own time");
        went_well(&save);
        assert!(!resting(&save, false));
    }

    #[test]
    fn the_site_rests_five_minutes_at_most() {
        let _one = SITE.lock().unwrap_or_else(|e| e.into_inner());
        let list = format!("{}/pc-catalog.json", base());
        went_well(&list);
        for _ in 0..12 {
            went_badly(&list, Some(6 * 3600), Mark::now());
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(offline());
        assert!(wait_left(&list) <= SITE_MOST_WAIT, "rests {}s", wait_left(&list));
        went_well(&list);
        assert!(!offline());
    }

    #[test]
    fn offline_state_stays_ordered_with_concurrent_gate_transitions() {
        let _one = SITE.lock().unwrap_or_else(|e| e.into_inner());
        let url = format!("{}/api/launcher.php", base());
        let round = std::sync::Barrier::new(3);
        let mismatches = AtomicU64::new(0);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                for _ in 0..3000 {
                    round.wait();
                    went_badly(&url, None, Mark::now());
                    went_badly(&url, None, Mark::now());
                    round.wait();
                }
            });
            scope.spawn(|| {
                for _ in 0..3000 {
                    round.wait();
                    went_well(&url);
                    round.wait();
                }
            });
            for _ in 0..3000 {
                went_well(&url);
                round.wait();
                round.wait();
                let gates = GATES.lock().unwrap();
                let failed = gates.as_ref().unwrap().get(&key(&url)).unwrap().fails >= 2;
                if offline() != failed {
                    mismatches.fetch_add(1, Ordering::Relaxed);
                }
            }
        });
        went_well(&url);
        assert_eq!(mismatches.load(Ordering::Relaxed), 0, "Offline disagreed with the latest completed gate transition");
    }

    #[test]
    fn release_info_rests_on_its_own() {
        let gh = "https://keys-test.example/api/gh.php?repo=a/b";
        let list = "https://keys-test.example/pc-catalog.json";
        went_badly(gh, None, Mark::now());
        assert!(resting(gh, false));
        assert!(!resting(list, false));
        went_badly(list, None, Mark::now());
        assert!(resting("https://keys-test.example/api/gh.php?repo=c/d", false));
        // The site answering again doesn't end release info's own rest (GitHub may still be out).
        went_well(list);
        assert!(!resting(list, false));
        assert!(resting(gh, false));
        went_well(gh);
        assert!(!resting(gh, false));
    }

    #[test]
    fn every_kind_of_project_link_rests_on_its_own() {
        let gh = "https://projects-test.example/api/gh.php?repo=a/b";
        let gl = "https://projects-test.example/api/gl.php?repo=a%2Fb";
        let sf = "https://projects-test.example/api/sf.php?repo=a";
        went_badly(gh, None, Mark::now());
        assert!(!resting(gl, false) && !resting(sf, false));
        went_badly(sf, None, Mark::now());
        assert!(resting(sf, false));
        assert!(!resting("https://projects-test.example/pc-catalog.json", false), "the site itself is fine");
    }

    /// A website at `host` that answers everything with `status`, and how often it was asked.
    fn website(host: &str, status: &'static str) -> (reqwest::Client, std::sync::Arc<AtomicU64>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let http = reqwest::Client::builder().no_proxy().resolve(host, listener.local_addr().unwrap()).build().unwrap();
        let asked = std::sync::Arc::new(AtomicU64::new(0));
        let count = asked.clone();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                count.fetch_add(1, Ordering::Relaxed);
                let _ = stream.read(&mut [0; 4096]);
                let _ = stream.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}").as_bytes());
            }
        });
        (http, asked)
    }

    #[tokio::test]
    async fn achievements_are_not_asked_for_while_the_website_rests() {
        let (http, asked) = website("busy-ach.test", "503 Service Unavailable");
        let api = "http://busy-ach.test/api/ach.php";
        assert!(ask_page(http.get(api), api, "unlocks", false).await.is_ok());
        assert!(ask_page(http.get(api), api, "unlocks", false).await.is_err());
        assert_eq!(asked.load(Ordering::Relaxed), 1);
        // A button the player presses goes anyway.
        assert!(now(ask_page(http.get(api), api, "reset", false)).await.is_ok());
        assert_eq!(asked.load(Ordering::Relaxed), 2);
        assert!(!resting("http://busy-ach.test/media/cover.jpg", false), "pictures carry on");
        assert!(wait_left(api) <= SITE_MOST_WAIT);
    }

    #[tokio::test]
    async fn an_account_that_is_no_tester_does_not_rest_the_website() {
        let (http, asked) = website("no-tester.test", "403 Forbidden");
        let api = "http://no-tester.test/api/ach.php";
        assert!(ask_page(http.get(api), api, "status", false).await.is_ok());
        assert!(ask_page(http.get(api), api, "status", false).await.is_ok());
        assert_eq!(asked.load(Ordering::Relaxed), 2);
    }

    #[test]
    fn unlocks_never_wait_for_hours() {
        let ach = "https://long-ach-test.example/api/ach.php?a=unlocks";
        went_badly(ach, Some(7200), Mark::now());
        assert!(wait_left(ach) <= SITE_MOST_WAIT);
    }

    #[test]
    fn trouble_is_trouble() {
        for c in [403, 408, 429, 500, 502, 503, 504] {
            assert!(trouble_status(c), "{c}");
        }
        for c in [200, 304, 400, 401, 404] {
            assert!(!trouble_status(c), "{c}");
        }
    }

    #[test]
    fn random_is_in_range() {
        for _ in 0..1000 {
            let r = random();
            assert!((0.0..1.0).contains(&r));
        }
        let a: Vec<f64> = (0..20).map(|_| random()).collect();
        assert!(a.windows(2).any(|w| w[0] != w[1]));
    }

    #[test]
    fn pictures_rest_on_their_own() {
        let pic = "https://pics-test.example/media/cover.jpg";
        let api = "https://pics-test.example/api/pc.php";
        went_badly(pic, Some(60), Mark::now());
        assert!(resting(pic, false));
        // The site's list and the rest carry on.
        assert!(!resting(api, false));
        went_well(pic);
        assert!(!resting(pic, false));
    }

    #[test]
    fn resting_sites_are_left_alone() {
        let u = "https://rest-test.example/api/x";
        assert!(!resting(u, false));
        went_badly(u, Some(120), Mark::now());
        assert!(resting(u, false));
        assert!(wait_left(u) >= 119);
        // A button press right after the failed try still waits.
        tried(u);
        assert!(resting(u, true));
        went_well(u);
        assert!(!resting(u, false));
    }
}

// ---------- the proxy (Settings → Networking) ----------

/// Off, the system's (HTTPS_PROXY / ALL_PROXY / HTTP_PROXY), or the player's own address. Every
/// request the launcher makes (the list, GitHub, downloads, the website) goes through it.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Proxy {
    Off,
    #[default]
    System,
    Custom(reqwest::Url),
}

static PROXY: std::sync::RwLock<Option<Proxy>> = std::sync::RwLock::new(None);

/// Applies the player's setting: "off", "system" (or empty) or "custom" with its address and
/// optional user and password (put into the address, which is how proxies are told).
pub fn set_proxy(mode: &str, url: &str, user: &str, pass: &str) -> Result<(), String> {
    let p = parse_proxy(mode, url, user, pass)?;
    *PROXY.write().unwrap() = Some(p);
    Ok(())
}

#[cfg(test)]
pub fn proxy_is_off() -> bool {
    matches!(*PROXY.read().unwrap(), Some(Proxy::Off))
}

pub fn parse_proxy(mode: &str, url: &str, user: &str, pass: &str) -> Result<Proxy, String> {
    match mode {
        "off" => Ok(Proxy::Off),
        "" | "system" => Ok(Proxy::System),
        "custom" => {
            let url = url.trim();
            let with_scheme = if url.contains("://") { url.to_string() } else { format!("http://{url}") };
            let mut u = reqwest::Url::parse(&with_scheme).map_err(|_| "That isn't a proxy address. Write it like http://127.0.0.1:7890 or socks5://host:1080.".to_string())?;
            if !matches!(u.scheme(), "http" | "https" | "socks5" | "socks5h") || u.host_str().is_none_or(str::is_empty) {
                return Err("The proxy has to be an http, https or socks5 address, like http://127.0.0.1:7890.".into());
            }
            if !user.is_empty() {
                let _ = u.set_username(user);
                let _ = u.set_password(Some(pass).filter(|p| !p.is_empty()));
            }
            Ok(Proxy::Custom(u))
        }
        _ => Err("Pick Off, System or Custom.".into()),
    }
}

/// The system's proxy, from the usual variables (the https one for https addresses).
fn system_proxy(target: &reqwest::Url) -> Option<reqwest::Url> {
    let var = |k: &str| std::env::var(k).ok().or_else(|| std::env::var(k.to_ascii_lowercase()).ok()).filter(|v| !v.trim().is_empty());
    let no = var("NO_PROXY").unwrap_or_default();
    let host = target.host_str().unwrap_or("");
    if no.split(',').map(str::trim).any(|n| n == "*" || (!n.is_empty() && (host == n.trim_start_matches('.') || host.ends_with(&format!(".{}", n.trim_start_matches('.')))))) {
        return None;
    }
    let raw = if target.scheme() == "https" { var("HTTPS_PROXY").or_else(|| var("ALL_PROXY")) } else { var("HTTP_PROXY").or_else(|| var("ALL_PROXY")) }?;
    let raw = if raw.contains("://") { raw } else { format!("http://{raw}") };
    reqwest::Url::parse(&raw).ok()
}

/// Where a request to `target` goes through, if anywhere: what the client asks for each request.
pub fn proxy_for(target: &reqwest::Url) -> Option<reqwest::Url> {
    if matches!(target.host_str(), Some("127.0.0.1" | "localhost" | "::1")) {
        return None;
    }
    match PROXY.read().unwrap().clone().unwrap_or_default() {
        Proxy::Off => None,
        Proxy::System => system_proxy(target),
        Proxy::Custom(u) => Some(u),
    }
}

/// The proxy in use, without its password, for Settings. Asked for GitHub, where most requests go.
pub fn proxy_shown() -> Option<String> {
    proxy_shown_for(&reqwest::Url::parse("https://github.com").ok()?)
}

/// The proxy a request to `target` goes through, without its password, for messages ("Couldn't
/// reach the proxy 1.2.3.4:7890").
pub fn proxy_shown_for(target: &reqwest::Url) -> Option<String> {
    let u = proxy_for(target)?;
    Some(format!("{}:{}", u.host_str()?, u.port_or_known_default().unwrap_or(0)))
}

/// Every client the launcher makes asks this for its proxy.
pub fn with_proxy(b: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    b.no_proxy().proxy(reqwest::Proxy::custom(proxy_for))
}

/// Redirects are followed (GitHub's and SourceForge's downloads go through them), but never from
/// https down to plain http.
fn redirects() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|a| {
        if a.previous().len() >= 10 {
            a.error("too many redirects")
        } else if a.url().scheme() != "https" && a.previous().iter().any(|u| u.scheme() == "https") {
            a.error("a redirect away from https")
        } else {
            a.follow()
        }
    })
}

/// The settings of the launcher's client. Here rather than where it's made, so the client that
/// asks the server over Encrypted Client Hello (ech.rs) is the same in everything but its TLS.
pub fn client_builder() -> reqwest::ClientBuilder {
    with_proxy(reqwest::Client::builder())
        .user_agent(concat!("RecompLauncher/", env!("CARGO_PKG_VERSION")))
        .redirect(redirects())
        // Slow DNS or a busy mobile connection can take a while to connect.
        .connect_timeout(Duration::from_secs(15))
}

// ---------- which server a failed download couldn't connect to, and why ----------

/// A client that never follows redirects, so each step of a download link can be asked on its own,
/// and a mod store's picture comes from the address that was checked or not at all.
pub(crate) fn hop_client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| {
        let b = with_proxy(reqwest::Client::builder()).user_agent(concat!("RecompLauncher/", env!("CARGO_PKG_VERSION")));
        b.redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(15)).build().unwrap_or_default()
    })
}

/// The error from the server a download link really failed at. reqwest follows redirects inside
/// itself and labels a failure with the first address, so a project's server that sends every
/// download on to its CDN (git.magicbean.dev to git-cdn.magicbean.dev) got the blame for the CDN.
/// The link is asked again one redirect at a time until a step fails; `None` when every step
/// answers now, or the chain can't be followed (too long, or down to plain http).
pub async fn failed_hop(url: &str) -> Option<reqwest::Error> {
    let mut at = reqwest::Url::parse(url).ok()?;
    for _ in 0..10 {
        // One byte is plenty: only whether it answers, and where it sends the download next.
        let asked = hop_client().get(at.clone()).header(reqwest::header::RANGE, "bytes=0-0").timeout(QUICK).send().await;
        let r = match asked {
            Ok(r) => r,
            Err(e) => return Some(e),
        };
        if !r.status().is_redirection() {
            return None;
        }
        let next = r.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()).and_then(|l| at.join(l).ok())?;
        if next.scheme() != "https" && at.scheme() == "https" {
            return None;
        }
        at = next;
    }
    None
}

/// The errors under this one, outermost first (reqwest's, hyper's, then the system's or TLS's).
fn causes(e: &reqwest::Error) -> Vec<&(dyn std::error::Error + 'static)> {
    let mut out = vec![];
    let mut at = std::error::Error::source(e);
    while let Some(s) = at {
        out.push(s);
        at = s.source();
    }
    out
}

/// The connection opened but the secure handshake didn't finish: what came back wasn't TLS, or
/// its certificate wasn't one to trust. rustls reports both as invalid data. A router filter,
/// antivirus or VPN that blocks a site by name usually does this, where a site that's down or
/// unreachable refuses or never answers instead.
pub fn tls_failed(e: &reqwest::Error) -> bool {
    let ios = causes(e).into_iter().filter_map(|s| s.downcast_ref::<std::io::Error>());
    ios.flat_map(io_kinds).any(|k| k == std::io::ErrorKind::InvalidData)
}

/// The connection opened and was then closed or reset before the secure handshake finished: the
/// other way a filter that blocks a site by name cuts it. A refused or unanswered connection isn't.
pub fn handshake_cut(e: &reqwest::Error) -> bool {
    use std::io::ErrorKind::{ConnectionAborted, ConnectionReset, UnexpectedEof};
    let ios = causes(e).into_iter().filter_map(|s| s.downcast_ref::<std::io::Error>());
    ios.flat_map(io_kinds).any(|k| matches!(k, ConnectionReset | ConnectionAborted | UnexpectedEof))
}

/// Something between the player and the site stopped the connection, without answering in its place
/// (tls_failed): a filter that cut it in the handshake, or a program on this PC that doesn't let
/// the launcher connect (Windows' error 10013, "forbidden by its access permissions").
pub fn stopped_on_the_way(e: &reqwest::Error) -> bool {
    let ios = causes(e).into_iter().filter_map(|s| s.downcast_ref::<std::io::Error>());
    handshake_cut(e) || ios.flat_map(io_kinds).any(|k| k == std::io::ErrorKind::PermissionDenied)
}

/// An io error's kind and the kinds of the io errors it wraps. reqwest wraps rustls's InvalidData
/// in one of kind Other, and an io error's `source()` skips the error it wraps, so `get_ref` it is.
fn io_kinds(e: &std::io::Error) -> Vec<std::io::ErrorKind> {
    let mut out = vec![];
    let mut at = Some(e);
    while let Some(i) = at {
        out.push(i.kind());
        at = i.get_ref().and_then(|inner| inner.downcast_ref::<std::io::Error>());
    }
    out
}

/// The deepest reason under an error, in its own words, for the trail ("received corrupt message
/// of type InvalidContentType", "Connection refused"). reqwest's own text alone says only "error
/// sending request".
pub fn cause(e: &reqwest::Error) -> String {
    causes(e).last().map(|s| s.to_string()).unwrap_or_else(|| e.to_string())
}

#[cfg(test)]
mod connection_failure_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// A server that answers anything with a plain-text page, the way a blocking filter answers a
    /// secure connection it won't let through. Its port.
    fn plain_text_server() -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for s in l.incoming().flatten() {
                let mut s = s;
                let _ = s.read(&mut [0u8; 1024]);
                let _ = s.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
            }
        });
        port
    }

    /// A plain http server whose every answer sends the download on to `to`. Its port.
    fn redirect_server(to: String) -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for s in l.incoming().flatten() {
                let mut s = s;
                let _ = s.read(&mut [0u8; 1024]);
                let _ = s.write_all(format!("HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\n\r\n").as_bytes());
            }
        });
        port
    }

    fn closed_port() -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    }

    fn get_error(url: &str) -> reqwest::Error {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(reqwest::Client::new().get(url).send()).unwrap_err()
    }

    #[test]
    fn a_handshake_answered_in_plain_text_is_a_secure_connection_failure() {
        let e = get_error(&format!("https://127.0.0.1:{}/", plain_text_server()));
        assert!(e.is_connect());
        assert!(tls_failed(&e), "{}", cause(&e));
    }

    #[test]
    fn a_secure_connection_failure_says_so_and_names_the_server() {
        let e = get_error(&format!("https://127.0.0.1:{}/", plain_text_server()));
        let msg = crate::Error::from(e).to_string();
        assert!(msg.starts_with("Couldn't open a secure connection to 127.0.0.1."), "{msg}");
    }

    #[test]
    fn a_refused_connection_is_not_a_secure_connection_failure() {
        let e = get_error(&format!("https://127.0.0.1:{}/", closed_port()));
        assert!(e.is_connect());
        assert!(!tls_failed(&e));
        assert!(!stopped_on_the_way(&e));
    }

    /// A server that reads the greeting and closes the connection without a word, as a filter does.
    fn cutting_server() -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for s in l.incoming().flatten() {
                let mut s = s;
                let _ = s.read(&mut [0u8; 1024]);
            }
        });
        port
    }

    #[test]
    fn a_connection_closed_in_the_handshake_is_cut() {
        let e = get_error(&format!("https://127.0.0.1:{}/", cutting_server()));
        assert!(e.is_connect());
        assert!(handshake_cut(&e), "{}", cause(&e));
    }

    #[test]
    fn a_connection_cut_in_the_handshake_names_what_may_block_it() {
        let e = get_error(&format!("https://127.0.0.1:{}/", cutting_server()));
        let msg = crate::Error::from(e).to_string();
        assert!(msg.starts_with("Couldn't open a secure connection to 127.0.0.1."), "{msg}");
    }

    #[test]
    fn a_cut_connection_that_went_past_the_proxy_does_not_blame_it() {
        let _turn = super::proxy_tests::SETTING.lock().unwrap_or_else(|p| p.into_inner());
        // A proxy is set, but an address on this PC never goes through it.
        set_proxy("custom", &format!("http://127.0.0.1:{}", closed_port()), "", "").unwrap();
        let e = get_error(&format!("https://127.0.0.1:{}/", cutting_server()));
        let msg = crate::Error::from(e).to_string();
        set_proxy("system", "", "", "").unwrap();
        assert!(msg.starts_with("Couldn't open a secure connection to 127.0.0.1."), "{msg}");
    }

    #[test]
    fn the_cause_is_the_deepest_reason() {
        let e = get_error(&format!("https://127.0.0.1:{}/", plain_text_server()));
        assert_ne!(cause(&e), e.to_string());
    }

    #[test]
    fn the_failed_hop_is_the_server_the_link_was_sent_on_to() {
        let cdn = plain_text_server();
        let start = redirect_server(format!("https://127.0.0.1:{cdn}/file.zip"));
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let e = rt.block_on(failed_hop(&format!("http://127.0.0.1:{start}/file.zip"))).unwrap();
        assert_eq!(e.url().and_then(|u| u.port()), Some(cdn));
        assert!(tls_failed(&e));
    }

    #[test]
    fn a_link_that_answers_has_no_failed_hop() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for s in l.incoming().flatten() {
                let mut s = s;
                let _ = s.read(&mut [0u8; 1024]);
                let _ = s.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 1\r\n\r\nx");
            }
        });
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        assert!(rt.block_on(failed_hop(&format!("http://127.0.0.1:{port}/file.zip"))).is_none());
    }
}

#[cfg(test)]
pub(crate) mod proxy_tests {
    use super::*;

    /// The proxy is one setting for the whole program: tests that change it take turns.
    pub(crate) static SETTING: Mutex<()> = Mutex::new(());

    #[test]
    fn the_proxy_setting_reads_and_rejects_clearly() {
        assert_eq!(parse_proxy("off", "", "", ""), Ok(Proxy::Off));
        assert_eq!(parse_proxy("", "", "", ""), Ok(Proxy::System));
        let Ok(Proxy::Custom(u)) = parse_proxy("custom", "127.0.0.1:7890", "me", "pw") else { panic!() };
        assert_eq!(u.as_str(), "http://me:pw@127.0.0.1:7890/");
        let Ok(Proxy::Custom(u)) = parse_proxy("custom", "socks5://10.0.0.2:1080", "", "") else { panic!() };
        assert_eq!(u.scheme(), "socks5");
        assert!(parse_proxy("custom", "ftp://x:21", "", "").unwrap_err().contains("http, https or socks5"));
        assert!(parse_proxy("custom", "", "", "").is_err());
        assert!(parse_proxy("custom", "http://", "", "").is_err());
    }

    #[test]
    fn a_dead_proxy_fails_fast_with_its_address() {
        let _turn = SETTING.lock().unwrap_or_else(|p| p.into_inner());
        // Nothing listens on this port: the request through it fails at once (not a hang), and
        // the error names the proxy.
        let dead = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = dead.local_addr().unwrap().port();
        drop(dead);
        set_proxy("custom", &format!("http://127.0.0.1:{port}"), "", "").unwrap();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let c = with_proxy(reqwest::Client::builder()).connect_timeout(Duration::from_secs(5)).build().unwrap();
        let started = std::time::Instant::now();
        let e = rt.block_on(c.get("https://example.invalid/").send()).unwrap_err();
        assert!(started.elapsed() < Duration::from_secs(6));
        let msg = crate::Error::from(e).to_string();
        assert!(msg.contains(&format!("127.0.0.1:{port}")), "{msg}");
        set_proxy("system", "", "", "").unwrap();
        // Off: never one, whatever the variables say.
        set_proxy("off", "", "", "").unwrap();
        assert_eq!(proxy_for(&reqwest::Url::parse("https://github.com").unwrap()), None);
        set_proxy("system", "", "", "").unwrap();
    }
}
