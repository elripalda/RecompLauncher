//! Closing the launcher, asked by the player: the window's X, the tray's Quit, Big Picture's Quit
//! and the Mac menu's Quit (Cmd+Q) all come here. When something is under way that closing would cut short (unfinished.rs),
//! the window asks first (closing.js); otherwise the launcher closes at once.
//!
//! Only those four. `--quit` and a shortcut's launcher whose game has ended close it themselves,
//! and the launcher's own update has a question of its own (unfinished::update_asks). The PC
//! closes it too as it shuts down or signs out: Windows and macOS end the launcher without closing
//! its window first. KDE does close every window first, as the X would, and holds up the sign-out
//! until they're gone, so it's asked whether that's what this is.

use crate::unfinished::{self, Work};
use crate::{trail, tray, App};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Way {
    /// The window's X, and whatever else closes a window (Alt+F4, the taskbar).
    Window,
    /// Quit in the tray's menu, in Big Picture and in the Mac's menu bar.
    Quit,
}

/// The Mac menu's Quit, by its own id: the tray's handler hears every menu, and closes on "quit".
#[cfg(target_os = "macos")]
pub const MAC_QUIT: &str = "mac-quit";

/// The Mac's menu bar: the usual one, with a Quit that asks. The usual Quit ends the app itself,
/// with no word to the launcher first.
#[cfg(target_os = "macos")]
pub fn mac_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem};
    let menu = Menu::default(app)?;
    // The launcher's own menu comes first, and Quit is the last thing in it.
    if let Some(own) = menu.items()?.first().and_then(|m| m.as_submenu()) {
        if let Some(last) = own.items()?.len().checked_sub(1) {
            own.remove_at(last)?;
        }
        own.append(&MenuItem::with_id(app, MAC_QUIT, "Quit RecompLauncher", true, Some("Cmd+Q"))?)?;
    }
    Ok(menu)
}

/// What decides how a close goes.
struct Now {
    close_to_tray: bool,
    has_tray: bool,
    /// Started by a shortcut, with no window to ask in.
    no_window: bool,
    /// Steam Deck's Gaming Mode: no window has an X there, so only Steam closes one.
    gaming_mode: bool,
    unfinished: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Step {
    Hide,
    Close,
    Ask,
}

fn step(way: Way, now: &Now) -> Step {
    if way == Way::Window && now.close_to_tray && now.has_tray {
        return Step::Hide;
    }
    let from_steam = way == Way::Window && now.gaming_mode;
    if !now.unfinished || now.no_window || from_steam {
        return Step::Close;
    }
    Step::Ask
}

/// The player asked to close the launcher.
pub fn asked(app: &AppHandle, way: Way) {
    let st = app.state::<App>();
    let now = Now {
        close_to_tray: st.lib.lock().unwrap().settings.close_to_tray,
        has_tray: app.tray_by_id("main").is_some(),
        no_window: st.headless.load(Ordering::Relaxed),
        gaming_mode: crate::sysenv::gaming_mode(),
        unfinished: !unfinished::now(&st).is_empty(),
    };
    match step(way, &now) {
        Step::Hide if to_tray(app) => crate::say_setups_go_on(app),
        Step::Ask => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { ask(app, way).await });
        }
        _ => app.exit(0),
    }
}

/// Hides the window, with the launcher going on by the clock. False when it couldn't be hidden.
fn to_tray(app: &AppHandle) -> bool {
    let Some(w) = app.get_webview_window("main") else { return false };
    if w.hide().is_err() {
        return false;
    }
    crate::HIDDEN.store(true, Ordering::Relaxed);
    crate::away(&w.as_ref().window(), true);
    crate::discord::send(crate::discord::Msg::Shown(false));
    tray::hid(app);
    true
}

/// How long the page gets to show the question. One that's dead or stuck never does, and then the
/// launcher closes: a player must always be able to close it.
const ANSWERS_WITHIN: Duration = Duration::from_secs(5);
/// A window that has to be made again first (webview_crash.rs) loads its whole page.
const NEW_WINDOW_ANSWERS_WITHIN: Duration = Duration::from_secs(20);
/// The question is sent again this often until then: a page still loading misses the first one.
const SENT_EVERY: Duration = Duration::from_millis(500);

/// Each question's number, and the newest one the page said it shows.
static ASKED: AtomicU64 = AtomicU64::new(0);
static SHOWN: AtomicU64 = AtomicU64::new(0);

async fn ask(app: AppHandle, way: Way) {
    if way == Way::Window && session::ending().await {
        trail::note("Closing: the PC is signing out, so nothing is asked");
        app.exit(0);
        return;
    }
    let can_tray = app.tray_by_id("main").is_some() && session::shows_tray().await;
    let within = if app.get_webview_window("main").is_some() { ANSWERS_WITHIN } else { NEW_WINDOW_ANSWERS_WITHIN };
    // Quit from the tray with the window hidden, or a minimized window closed from the taskbar.
    crate::show_main(&app);
    let n = ASKED.fetch_add(1, Ordering::SeqCst) + 1;
    let work = || unfinished::now(&app.state::<App>());
    let send = |work: Vec<Work>| {
        let _ = app.emit("closing", serde_json::json!({ "n": n, "tray": can_tray, "work": work }));
    };
    match shown_within(within, work, send, || SHOWN.load(Ordering::SeqCst) >= n).await {
        Asked::Shown => return,
        Asked::NothingLeft => {}
        Asked::NoAnswer => trail::note("Closing: the window didn't answer, so nothing was asked"),
    }
    app.exit(0);
}

#[derive(Debug, PartialEq, Eq)]
enum Asked {
    Shown,
    /// The work ended before the question showed, so there's nothing to ask about.
    NothingLeft,
    NoAnswer,
}

async fn shown_within(within: Duration, work: impl Fn() -> Vec<Work>, send: impl Fn(Vec<Work>), shown: impl Fn() -> bool) -> Asked {
    let start = Instant::now();
    let mut sent = None::<Instant>;
    while start.elapsed() < within {
        if shown() {
            return Asked::Shown;
        }
        if sent.is_none_or(|at| at.elapsed() >= SENT_EVERY) {
            let left = work();
            if left.is_empty() {
                return Asked::NothingLeft;
            }
            send(left);
            sent = Some(Instant::now());
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    if shown() { Asked::Shown } else { Asked::NoAnswer }
}

/// The page shows question `n`, or shows an earlier one still.
#[tauri::command]
pub fn closing_shown(n: u64) {
    SHOWN.fetch_max(n, Ordering::SeqCst);
}

/// Close Anyway.
#[tauri::command]
pub fn closing_close(app: AppHandle) {
    app.exit(0);
}

/// Keep Running in the Tray. Only for now: the Close to Tray setting stays as it is.
#[tauri::command]
pub fn closing_tray(app: AppHandle) {
    to_tray(&app);
}

/// What the desktop says about itself. Only Linux has to be asked.
#[cfg(target_os = "linux")]
mod session {
    use std::time::Duration;
    use zbus::blocking::Connection;

    /// A desktop that's slow to answer doesn't keep the question from the player.
    const ANSWERS_WITHIN: Duration = Duration::from_millis(1500);

    /// KDE is signing out, or shutting down or restarting the PC.
    pub async fn ending() -> bool {
        within(kde_is_ending).await
    }

    /// Something shows tray icons. GNOME has nothing for them without an extension, and Gaming
    /// Mode never does.
    pub async fn shows_tray() -> bool {
        !crate::sysenv::gaming_mode() && within(tray_is_watched).await
    }

    /// No answer, or an error (another desktop), is a no.
    async fn within(ask: fn() -> zbus::Result<bool>) -> bool {
        let asked = tokio::task::spawn_blocking(ask);
        matches!(tokio::time::timeout(ANSWERS_WITHIN, asked).await, Ok(Ok(Ok(true))))
    }

    fn kde_is_ending() -> zbus::Result<bool> {
        let desktop = Connection::session()?;
        let answer = desktop.call_method(Some("org.kde.ksmserver"), "/KSMServer", Some("org.kde.KSMServerInterface"), "isShuttingDown", &())?;
        answer.body().deserialize()
    }

    fn tray_is_watched() -> zbus::Result<bool> {
        let desktop = Connection::session()?;
        let bus = zbus::blocking::fdo::DBusProxy::new(&desktop)?;
        Ok(bus.name_has_owner("org.kde.StatusNotifierWatcher".try_into()?)?)
    }
}

#[cfg(not(target_os = "linux"))]
mod session {
    pub async fn ending() -> bool {
        false
    }

    pub async fn shows_tray() -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::unfinished::Kind;

    fn setup() -> Vec<Work> {
        vec![Work::new(Kind::Setup, "game")]
    }

    fn busy() -> Now {
        Now { close_to_tray: false, has_tray: true, no_window: false, gaming_mode: false, unfinished: true }
    }

    #[test]
    fn nothing_under_way_closes_at_once() {
        let now = Now { unfinished: false, ..busy() };
        assert_eq!(step(Way::Window, &now), Step::Close);
        assert_eq!(step(Way::Quit, &now), Step::Close);
    }

    #[test]
    fn something_under_way_asks_first() {
        assert_eq!(step(Way::Window, &busy()), Step::Ask);
        assert_eq!(step(Way::Quit, &busy()), Step::Ask);
    }

    #[test]
    fn close_to_tray_hides_without_asking() {
        let now = Now { close_to_tray: true, ..busy() };
        assert_eq!(step(Way::Window, &now), Step::Hide);
    }

    #[test]
    fn quit_asks_with_close_to_tray_on() {
        let now = Now { close_to_tray: true, ..busy() };
        assert_eq!(step(Way::Quit, &now), Step::Ask);
    }

    #[test]
    fn close_to_tray_without_a_tray_asks() {
        let now = Now { close_to_tray: true, has_tray: false, ..busy() };
        assert_eq!(step(Way::Window, &now), Step::Ask);
    }

    #[test]
    fn a_shortcuts_launcher_without_a_window_never_asks() {
        let now = Now { no_window: true, ..busy() };
        assert_eq!(step(Way::Window, &now), Step::Close);
        assert_eq!(step(Way::Quit, &now), Step::Close);
    }

    #[test]
    fn steam_closing_the_window_in_gaming_mode_never_asks() {
        let now = Now { gaming_mode: true, ..busy() };
        assert_eq!(step(Way::Window, &now), Step::Close);
    }

    #[test]
    fn big_pictures_quit_asks_in_gaming_mode() {
        let now = Now { gaming_mode: true, ..busy() };
        assert_eq!(step(Way::Quit, &now), Step::Ask);
    }

    #[tokio::test]
    async fn a_page_that_never_answers_is_not_waited_for_long() {
        assert_eq!(shown_within(Duration::from_millis(60), setup, |_| {}, || false).await, Asked::NoAnswer);
    }

    #[tokio::test]
    async fn a_page_that_missed_the_question_gets_it_again() {
        let sent = AtomicU64::new(0);
        let send = |_| {
            sent.fetch_add(1, Ordering::SeqCst);
        };
        assert_eq!(shown_within(ANSWERS_WITHIN, setup, send, || sent.load(Ordering::SeqCst) == 2).await, Asked::Shown);
    }

    #[tokio::test]
    async fn work_that_ended_before_the_question_showed_sends_nothing() {
        let sent = AtomicU64::new(0);
        let send = |_| {
            sent.fetch_add(1, Ordering::SeqCst);
        };
        assert_eq!(shown_within(ANSWERS_WITHIN, Vec::new, send, || false).await, Asked::NothingLeft);
        assert_eq!(sent.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn work_that_ends_while_the_page_loads_is_not_waited_for() {
        let sent = AtomicU64::new(0);
        let send = |_| {
            sent.fetch_add(1, Ordering::SeqCst);
        };
        let work = || if sent.load(Ordering::SeqCst) == 0 { setup() } else { vec![] };
        assert_eq!(shown_within(ANSWERS_WITHIN, work, send, || false).await, Asked::NothingLeft);
        assert_eq!(sent.load(Ordering::SeqCst), 1);
    }
}
