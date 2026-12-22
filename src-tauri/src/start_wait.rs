//! The small window a slow shortcut start shows: the game's picture, what the start is waiting for,
//! and Cancel (ui/starting.html). The launcher has no window of its own then, so without it a player
//! whose site doesn't answer sees nothing for ten seconds or more and presses again.
//!
//! The wait, the window and Cancel are one task (`watched`), so the window can't open after the game
//! started or outlive the start.

#[cfg(mobile)]
#[allow(unused_imports)]
use crate::mobile::*;
use crate::App;
use serde_json::{json, Value};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

/// A start quicker than this shows nothing.
pub const SLOW: Duration = Duration::from_secs(2);

/// Every start's window is `starting-<n>`: two games can be on their way at once.
const LABEL: &str = "starting-";

/// A start the player can cancel. Cancelled stays cancelled.
#[derive(Clone)]
pub struct Cancel(watch::Sender<bool>);

impl Cancel {
    pub fn new() -> Self {
        Self(watch::Sender::new(false))
    }

    pub fn ask(&self) {
        self.0.send_replace(true);
    }

    async fn wait(&self) {
        // It only fails with the sender gone, and `self` holds it.
        let _ = self.0.subscribe().wait_for(|asked| *asked).await;
    }
}

/// Runs `work` to its end, with a window open from `after` until then. None when the player
/// cancelled: `work` is dropped where it waits, except while `writing` says a save is being put in
/// place, which is finished first so it's never half there.
pub async fn watched<T, W>(work: impl Future<Output = T>, after: Duration, cancel: &Cancel, writing: impl Fn() -> bool, open: impl FnOnce() -> Option<W>, close: impl FnOnce(W)) -> Option<T> {
    tokio::pin!(work);
    let slow = tokio::time::sleep(after);
    tokio::pin!(slow);
    let mut open = Some(open);
    let mut window = None;
    let done = loop {
        tokio::select! {
            biased;
            _ = cancel.wait() => break None,
            done = &mut work => break Some(done),
            _ = &mut slow, if open.is_some() => window = open.take().and_then(|open| open()),
        }
    };
    if let Some(w) = window {
        close(w);
    }
    if done.is_none() {
        while writing() {
            tokio::select! {
                biased;
                _ = &mut work => break,
                _ = tokio::time::sleep(Duration::from_millis(20)) => {}
            }
        }
    }
    done
}

/// What the start waits for now ("check", "down", "up": the save-sync event's words, or "shader"),
/// for a window that opens in the middle of it. Empty when nothing is going on.
static DOING: Mutex<String> = Mutex::new(String::new());

pub fn doing(app: &AppHandle, what: &str) {
    let what = if what == "idle" { "" } else { what };
    *DOING.lock().unwrap() = what.to_string();
    let _ = app.emit("starting-doing", what);
}

/// One of those until it's dropped, however its work ends (cancelled too).
pub struct Doing(AppHandle);

impl Doing {
    pub fn begin(app: &AppHandle, what: &str) -> Self {
        doing(app, what);
        Self(app.clone())
    }
}

impl Drop for Doing {
    fn drop(&mut self) {
        doing(&self.0, "idle");
    }
}

/// The starts whose window is open: its label, the game's id and how to cancel it.
static OPEN: Mutex<Vec<(String, String, Cancel)>> = Mutex::new(Vec::new());

/// The window for a start of `id`. None on a phone, where the app is one window.
pub fn open(app: &AppHandle, id: &str, cancel: &Cancel) -> Option<tauri::WebviewWindow> {
    if cfg!(mobile) {
        return None;
    }
    static COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let label = format!("{LABEL}{}", COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    OPEN.lock().unwrap().push((label.clone(), id.to_string(), cancel.clone()));
    let built = tauri::WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::App("starting.html".into()))
        .title("RecompLauncher")
        .inner_size(640.0, 360.0)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .center()
        .skip_taskbar(true)
        .focused(false)
        .build();
    let w = match built {
        Ok(w) => w,
        Err(e) => {
            crate::trail::note(format!("Starting window: {e}"));
            forget(&label);
            return None;
        }
    };
    // Closed by the player some other way (Alt+F4, the task switcher): that's Cancel too.
    let cancel = cancel.clone();
    w.on_window_event(move |ev| {
        if matches!(ev, tauri::WindowEvent::Destroyed) {
            cancel.ask();
        }
    });
    // Windows gives a shortcut's launcher the focus though its window is hidden, so Esc went
    // nowhere. It's passed on only then: never taken from another program.
    if app.get_webview_window("main").is_some_and(|main| main.is_focused().unwrap_or(false)) {
        let _ = w.set_focus();
    }
    #[cfg(target_os = "linux")]
    keys_to_page(&w);
    Some(w)
}

/// A window opened without asking for the focus has it nowhere inside either: when the desktop gives it
/// the focus all the same (KDE does), Esc still didn't reach the page. This is only within the window.
#[cfg(target_os = "linux")]
fn keys_to_page(w: &tauri::WebviewWindow) {
    let page: &tauri::Webview = w.as_ref();
    let _ = page.set_focus();
}

pub fn close(w: tauri::WebviewWindow) {
    forget(w.label());
    crate::webview_end::close(&w);
}

fn forget(label: &str) {
    OPEN.lock().unwrap().retain(|(l, ..)| l != label);
}

fn open_at(label: &str) -> Option<(String, Cancel)> {
    OPEN.lock().unwrap().iter().find(|(l, ..)| l == label).map(|(_, id, cancel)| (id.clone(), cancel.clone()))
}

#[tauri::command(async)]
pub fn starting_info(app: AppHandle, w: tauri::WebviewWindow) -> Option<Value> {
    let (id, _) = open_at(w.label())?;
    let st = app.state::<App>();
    let (lang, lighter) = {
        let lib = st.lib.lock().unwrap();
        (lib.settings.ui.get("lang").cloned(), lib.settings.lighter)
    };
    let doing = DOING.lock().unwrap().clone();
    let (name, art) = crate::name_and_art_here(&st, &id);
    Some(json!({ "name": name, "picture": art.picture, "logo": art.logo, "lang": lang, "lighter": lighter, "doing": doing }))
}

#[tauri::command]
pub fn starting_cancel(w: tauri::WebviewWindow) {
    if let Some((_, cancel)) = open_at(w.label()) {
        cancel.ask();
    }
}

/// The pictures this PC already has for a game: a file's path, or the web address of one in the
/// picture cache, which rlimg:// then answers from the disk. Empty for none. Nothing is downloaded
/// for a window that's there because the site is slow.
#[derive(Debug, Default, PartialEq)]
pub struct Art {
    pub picture: String,
    pub logo: String,
}

/// The widths the site makes of a cover that still fill the window (ui/app.js THUMB_W).
const COVER_WIDTHS: [u32; 3] = [960, 640, 400];

/// `own`: the player's own (hero, cover, logo) from Customize. `web`: the catalog's addresses.
pub fn art_here(cache: &Path, own: [Option<&PathBuf>; 3], web: [&str; 3]) -> Art {
    let [own_hero, own_cover, own_logo] = own.map(|f| f.filter(|f| f.is_file()).map(|f| f.to_string_lossy().into_owned()));
    let [hero, cover, logo] = web.map(full_address);
    let kept = |url: &String| !url.is_empty() && crate::media::cache_file(cache, url).is_file();
    let mut covers = vec![cover.clone()];
    covers.extend(COVER_WIDTHS.iter().filter_map(|w| small_copy(&cover, *w)));
    Art {
        picture: own_hero.or(Some(hero).filter(kept)).or(own_cover).or(covers.into_iter().find(kept)).unwrap_or_default(),
        logo: own_logo.or(Some(logo).filter(kept)).unwrap_or_default(),
    }
}

fn full_address(url: &str) -> String {
    if url.is_empty() || url.starts_with("http") {
        return url.to_string();
    }
    format!("{}/{}", crate::catalog::base(), url.trim_start_matches('/'))
}

/// The address the window asks a tile's cover at (thumbOf in ui/app.js): the Library keeps that
/// copy, seldom the full one.
fn small_copy(url: &str, width: u32) -> Option<String> {
    let (site, file) = url.split_once("/media/")?;
    let ours = site.ends_with("recompstore.com") || site.ends_with("recomplauncher.com");
    (ours && !file.contains('/')).then(|| format!("{}?f={file}&w={width}", crate::net::THUMBS))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    const SOON: Duration = Duration::from_millis(30);

    /// What a start's window did, in order.
    #[derive(Default)]
    struct Seen(RefCell<Vec<&'static str>>);

    impl Seen {
        async fn start<T>(&self, work: impl Future<Output = T>, cancel: &Cancel, writing: impl Fn() -> bool) -> Option<T> {
            let open = || {
                self.0.borrow_mut().push("open");
                Some(())
            };
            watched(work, SOON, cancel, writing, open, |()| self.0.borrow_mut().push("close")).await
        }
    }

    async fn slow_work() -> Result<(), &'static str> {
        tokio::time::sleep(SOON * 5).await;
        Ok(())
    }

    #[tokio::test]
    async fn a_quick_start_shows_nothing() {
        let seen = Seen::default();
        assert_eq!(seen.start(async { 1 }, &Cancel::new(), || false).await, Some(1));
        tokio::time::sleep(SOON * 2).await;
        assert!(seen.0.borrow().is_empty());
    }

    #[tokio::test]
    async fn a_slow_start_shows_the_window_until_it_can_start() {
        let seen = Seen::default();
        assert_eq!(seen.start(slow_work(), &Cancel::new(), || false).await, Some(Ok(())));
        assert_eq!(*seen.0.borrow(), ["open", "close"]);
    }

    #[tokio::test]
    async fn the_window_goes_when_the_start_fails() {
        let seen = Seen::default();
        let fails = async {
            slow_work().await?;
            Err::<(), _>("a save conflict")
        };
        assert_eq!(seen.start(fails, &Cancel::new(), || false).await, Some(Err("a save conflict")));
        assert_eq!(*seen.0.borrow(), ["open", "close"]);
    }

    #[tokio::test]
    async fn cancel_closes_the_window_and_stops_the_start_where_it_waits() {
        let seen = Seen::default();
        let cancel = Cancel::new();
        let went_on = Cell::new(false);
        let work = async {
            tokio::time::sleep(SOON * 2).await;
            cancel.ask();
            tokio::time::sleep(SOON).await;
            went_on.set(true);
        };
        assert_eq!(seen.start(work, &cancel, || false).await, None);
        assert_eq!(*seen.0.borrow(), ["open", "close"]);
        assert!(!went_on.get());
    }

    #[tokio::test]
    async fn cancel_lets_a_save_being_written_finish_and_the_game_still_doesnt_start() {
        let seen = Seen::default();
        let cancel = Cancel::new();
        let (writing, written, went_on) = (Cell::new(false), Cell::new(false), Cell::new(false));
        let work = async {
            writing.set(true);
            cancel.ask();
            tokio::time::sleep(SOON).await;
            written.set(true);
            writing.set(false);
            tokio::time::sleep(SOON * 5).await;
            went_on.set(true);
        };
        assert_eq!(seen.start(work, &cancel, || writing.get()).await, None);
        assert!(written.get());
        assert!(!went_on.get());
    }

    #[tokio::test]
    async fn a_start_cancelled_as_it_becomes_ready_doesnt_start() {
        let cancel = Cancel::new();
        cancel.ask();
        assert_eq!(Seen::default().start(async {}, &cancel, || false).await, None);
    }

    /// A picture cache holding these addresses.
    fn cache_with(tag: &str, urls: &[&str]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rl-starting-{tag}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for u in urls {
            std::fs::write(crate::media::cache_file(&dir, u), b"x").unwrap();
        }
        dir
    }

    const HERO: &str = "https://recompstore.com/media/pc-x-hero.jpg";
    const COVER: &str = "https://recompstore.com/media/pc-x-cover.jpg";
    const LOGO: &str = "https://recompstore.com/media/pc-x-logo.png";

    #[test]
    fn the_wide_picture_and_logo_come_from_the_cache() {
        let dir = cache_with("hero", &[HERO, LOGO, COVER]);
        assert_eq!(art_here(&dir, [None; 3], [HERO, COVER, LOGO]), Art { picture: HERO.into(), logo: LOGO.into() });
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pictures_this_pc_doesnt_have_are_left_out_not_downloaded() {
        let dir = cache_with("none", &[]);
        assert_eq!(art_here(&dir, [None; 3], [HERO, COVER, LOGO]), Art::default());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_librarys_copy_of_the_cover_stands_in_for_a_missing_wide_picture() {
        let copy = format!("{}?f=pc-x-cover.jpg&w=400", crate::net::THUMBS);
        let dir = cache_with("cover", &[&copy]);
        assert_eq!(art_here(&dir, [None; 3], [HERO, COVER, ""]).picture, copy);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_players_own_pictures_come_first() {
        let dir = cache_with("own", &[HERO, LOGO]);
        let mine = dir.join("mine.jpg");
        std::fs::write(&mine, b"x").unwrap();
        let art = art_here(&dir, [Some(&mine), None, None], [HERO, COVER, LOGO]);
        assert_eq!(art, Art { picture: mine.to_string_lossy().into_owned(), logo: LOGO.into() });
        let _ = std::fs::remove_dir_all(&dir);
    }
}
