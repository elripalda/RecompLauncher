//! Discord status: "Playing <game>" with the game's cover and the time played, while a game
//! runs, and "Playing RecompLauncher" while the launcher's window is open without one (not while
//! it waits in the tray). A game that shows its own status (`handles_discord_presence`) gets none
//! from the launcher while it runs. Talks to the Discord app on this PC; nothing happens when it
//! isn't open.
//!
//! It needs RecompLauncher's Discord application id: the catalog's top-level `"discord"`, or
//! the one built in.

#[cfg(desktop)]
use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
#[cfg(desktop)]
use std::sync::mpsc::{channel, Sender};
#[cfg(desktop)]
use std::sync::{Mutex, OnceLock};

/// RecompLauncher's application on discord.com/developers (empty until it's made). The catalog's
/// top-level `"discord"` overrides it.
pub const APP_ID: &str = "1565871388504367154";
/// The launcher's logo, shown small in the corner of the game's cover.
#[cfg(desktop)]
const LOGO: &str = "https://recomplauncher.com/assets/logo-512.png";

pub enum Msg {
    Playing { app_id: String, game: String, recomp: String, cover: String, start: u64 },
    /// The game's own line (Recomp Achievements' rich presence) in place of "via RecompLauncher".
    State(String),
    /// A game that shows its own status is running: nothing of the launcher's until it closes.
    OwnPresence,
    Clear,
    /// The launcher is open (app id, since when): "RecompLauncher" shows while no game is running.
    /// None when the Discord status is turned off.
    Idle(Option<(String, u64)>),
    /// The launcher's window came into sight (true) or went to the tray (false). Hidden, the
    /// launcher's line goes; a game's status stays either way.
    Shown(bool),
}

#[cfg(desktop)]
static TX: OnceLock<Mutex<Sender<Msg>>> = OnceLock::new();

/// What Discord is shown: a game, or the launcher itself.
#[cfg(desktop)]
#[derive(Debug, PartialEq)]
enum Show<'a> {
    Game { game: &'a str, recomp: &'a str, cover: &'a str, start: u64, line: &'a str },
    Launcher { start: u64 },
}

#[cfg(desktop)]
fn put(client: &mut Option<(String, DiscordIpcClient)>, app_id: &str, show: Show) {
    if app_id.is_empty() {
        return;
    }
    if client.as_ref().map(|c| c.0 != app_id).unwrap_or(true) {
        if let Some((_, mut c)) = client.take() {
            let _ = c.close();
        }
        let mut c = DiscordIpcClient::new(app_id);
        if c.connect().is_err() {
            return;
        }
        *client = Some((app_id.to_string(), c));
    }
    let Some((_, c)) = client.as_mut() else { return };
    let make = || match &show {
        // "Playing <game>" in the member list and on the profile (the game's name shown in place of
        // the app's), its cover, the time played, and a button to the launcher.
        Show::Game { game, recomp, cover, start, line } => {
            let (game, recomp, cover, line) = (*game, *recomp, *cover, *line);
            // No cover (a game the player added): the launcher's logo instead.
            let assets = if cover.starts_with("https://") {
                activity::Assets::new().large_image(cover).large_text(recomp).small_image(LOGO).small_text("RecompLauncher")
            } else {
                activity::Assets::new().large_image(LOGO).large_text(recomp)
            };
            activity::Activity::new()
                .name(game)
                .activity_type(activity::ActivityType::Playing)
                .status_display_type(activity::StatusDisplayType::Details)
                .details(game)
                .state(if line.is_empty() { "via RecompLauncher" } else { line })
                .timestamps(activity::Timestamps::new().start(*start as i64 * 1000))
                .assets(assets)
                .buttons(vec![activity::Button::new("Get RecompLauncher", "https://recomplauncher.com")])
        }
        // The launcher open, no game: "Playing RecompLauncher" with its logo.
        Show::Launcher { start } => activity::Activity::new()
            .activity_type(activity::ActivityType::Playing)
            .details("In the launcher")
            .timestamps(activity::Timestamps::new().start(*start as i64 * 1000))
            .assets(activity::Assets::new().large_image(LOGO).large_text("RecompLauncher"))
            .buttons(vec![activity::Button::new("Get RecompLauncher", "https://recomplauncher.com")]),
    };
    if c.set_activity(make()).is_err() {
        // Discord was closed and opened again: one more try.
        if c.reconnect().is_ok() {
            let _ = c.set_activity(make());
        }
    }
}

#[cfg(desktop)]
fn tx() -> &'static Mutex<Sender<Msg>> {
    TX.get_or_init(|| {
        let (tx, rx) = channel::<Msg>();
        std::thread::spawn(move || {
            let mut client: Option<(String, DiscordIpcClient)> = None;
            let mut status = Status::default();
            for m in rx {
                if !status.take(m) {
                    continue;
                }
                if let Some((app_id, show)) = status.showing() {
                    put(&mut client, app_id, show);
                } else if let Some((_, c)) = client.as_mut() {
                    let _ = c.clear_activity();
                }
            }
        });
        Mutex::new(tx)
    })
}

/// A game the launcher shows, kept to show again with a new line of its own.
#[cfg(desktop)]
struct Game {
    app_id: String,
    game: String,
    recomp: String,
    cover: String,
    start: u64,
    line: String,
}

/// What's going on, as the messages told it, and what Discord shows for it. The game started last
/// decides until no game runs anymore.
#[cfg(desktop)]
#[derive(Default)]
struct Status {
    game: Option<Game>,
    /// A game that shows its own status is running (`handles_discord_presence`).
    shows_itself: bool,
    /// The launcher open with the status on: what shows when no game runs.
    idle: Option<(String, u64)>,
    /// The window starts hidden (it shows once its page is drawn, or never when a shortcut only
    /// starts a game), so the launcher's line waits for it.
    visible: bool,
}

#[cfg(desktop)]
impl Status {
    /// Whether Discord has to be told. It only takes a few updates a minute, so only a real change
    /// goes out: focusing the window says "shown" again and again.
    fn take(&mut self, m: Msg) -> bool {
        match m {
            Msg::State(text) => {
                let Some(g) = self.game.as_mut().filter(|g| g.line != text) else { return false };
                g.line = text;
                true
            }
            Msg::Playing { app_id, game, recomp, cover, start } => {
                let line = self.game.take().filter(|g| g.game == game).map(|g| g.line).unwrap_or_default();
                self.game = Some(Game { app_id, game, recomp, cover, start, line });
                self.shows_itself = false;
                true
            }
            Msg::OwnPresence => {
                self.game = None;
                self.shows_itself = true;
                true
            }
            Msg::Clear => {
                self.game = None;
                self.shows_itself = false;
                true
            }
            Msg::Idle(on) => {
                self.idle = on;
                self.game.is_none()
            }
            Msg::Shown(now) => {
                let changed = now != self.visible;
                self.visible = now;
                changed && self.game.is_none()
            }
        }
    }

    /// What Discord shows now, and the application it shows it as. None: nothing.
    fn showing(&self) -> Option<(&str, Show<'_>)> {
        if let Some(g) = &self.game {
            return Some((&g.app_id, Show::Game { game: &g.game, recomp: &g.recomp, cover: &g.cover, start: g.start, line: &g.line }));
        }
        // "In the launcher" only while the player can see it: closed to the tray, the launcher is
        // just waiting by the clock, and saying they're in it would be wrong.
        if self.shows_itself || !self.visible {
            return None;
        }
        let (app_id, start) = self.idle.as_ref()?;
        Some((app_id, Show::Launcher { start: *start }))
    }
}

/// There's no Discord app for the launcher to talk to on a phone.
#[cfg(mobile)]
pub fn send(_m: Msg) {}

#[cfg(desktop)]
pub fn send(m: Msg) {
    let _ = tx().lock().unwrap().send(m);
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    const LAUNCHER: Option<(&str, Show<'static>)> = Some(("123", Show::Launcher { start: 1000 }));

    fn on() -> Msg {
        Msg::Idle(Some(("123".into(), 1000)))
    }

    fn playing(game: &str) -> Msg {
        Msg::Playing { app_id: "123".into(), game: game.into(), recomp: "Recomp".into(), cover: String::new(), start: 2000 }
    }

    /// What shows for a game started with `playing`, with its line.
    fn game<'a>(game: &'a str, line: &'a str) -> Option<(&'a str, Show<'a>)> {
        Some(("123", Show::Game { game, recomp: "Recomp", cover: "", start: 2000, line }))
    }

    fn after(msgs: Vec<Msg>) -> Status {
        let mut s = Status::default();
        for m in msgs {
            s.take(m);
        }
        s
    }

    #[test]
    fn launcher_shows_while_its_window_is_in_sight() {
        assert_eq!(after(vec![on(), Msg::Shown(true)]).showing(), LAUNCHER);
    }

    #[test]
    fn launcher_goes_while_its_window_is_in_the_tray() {
        assert_eq!(after(vec![on(), Msg::Shown(true), Msg::Shown(false)]).showing(), None);
    }

    #[test]
    fn a_game_stays_when_the_window_goes_to_the_tray() {
        let mut s = after(vec![on(), Msg::Shown(true), playing("A")]);
        assert!(!s.take(Msg::Shown(false)));
        assert_eq!(s.showing(), game("A", ""));
    }

    #[test]
    fn nothing_shows_with_the_status_off() {
        assert_eq!(after(vec![Msg::Idle(None), Msg::Shown(true)]).showing(), None);
    }

    #[test]
    fn a_window_shown_twice_is_said_once() {
        let mut s = after(vec![on(), Msg::Shown(true)]);
        assert!(!s.take(Msg::Shown(true)));
    }

    #[test]
    fn a_games_line_shows_until_another_game_starts() {
        let mut s = after(vec![playing("A"), Msg::State("Level 2".into())]);
        assert_eq!(s.showing(), game("A", "Level 2"));
        s.take(playing("B"));
        assert_eq!(s.showing(), game("B", ""));
    }

    #[test]
    fn the_launcher_goes_while_a_game_shows_its_own_status() {
        let mut s = after(vec![on(), Msg::Shown(true)]);
        assert!(s.take(Msg::OwnPresence));
        assert_eq!(s.showing(), None);
    }

    #[test]
    fn the_launcher_comes_back_when_that_game_closes() {
        assert_eq!(after(vec![on(), Msg::Shown(true), Msg::OwnPresence, Msg::Clear]).showing(), LAUNCHER);
    }

    #[test]
    fn an_achievement_line_stays_off_over_a_games_own_status() {
        let mut s = after(vec![on(), Msg::Shown(true), Msg::OwnPresence]);
        assert!(!s.take(Msg::State("Level 2".into())));
        assert_eq!(s.showing(), None);
    }

    #[test]
    fn the_status_turned_off_and_on_stays_off_over_a_games_own() {
        assert_eq!(after(vec![on(), Msg::Shown(true), Msg::OwnPresence, Msg::Idle(None), on()]).showing(), None);
    }

    #[test]
    fn the_window_opened_during_play_stays_off_over_a_games_own() {
        assert_eq!(after(vec![on(), Msg::OwnPresence, Msg::Shown(true)]).showing(), None);
    }

    #[test]
    fn the_game_started_last_decides() {
        assert_eq!(after(vec![playing("A"), Msg::OwnPresence]).showing(), None);
        assert_eq!(after(vec![Msg::OwnPresence, playing("A")]).showing(), game("A", ""));
    }

    #[test]
    fn a_game_started_with_the_status_off_ends_an_earlier_games_own() {
        assert_eq!(after(vec![Msg::Shown(true), Msg::OwnPresence, Msg::Clear, on()]).showing(), LAUNCHER);
    }

    #[test]
    fn a_game_found_outside_then_one_from_the_launcher_then_both_closed() {
        assert_eq!(after(vec![on(), Msg::Shown(true), Msg::OwnPresence, playing("A"), Msg::Clear]).showing(), LAUNCHER);
    }
}
