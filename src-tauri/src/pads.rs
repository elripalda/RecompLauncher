//! Controllers, through SDL 3's gamepad support on every system: Xbox pads, PlayStation
//! (DualSense, DualShock 4), Switch Pro and Joy-Cons, 8BitDo and the hundreds of others SDL knows,
//! plus any mappings in `gamecontrollerdb.txt` in the launcher's folder.
//! They're read even while a game has focus, so the in-game combos work:
//! View + RB (Create + R1) takes a screenshot, holding View (Create) opens the quick menu. Otherwise buttons go to the launcher's window as `pad` events
//! (while a game runs, only once the player has come back to that window: see `CAME_BACK`):
//! {"b": a | b | x | y | lb | rb | lt | rt | ls | rs | view | menu | guide | up | down | left | right, "kind": xbox | ps | nintendo | steam}.
//! The on-screen keyboard also hears a held X, LB or RB again and again (`pad-held`) and LT being let go
//! (`pad-up`); nothing else listens for those two.
//!
//! SDL runs on one thread of its own, which starts it and makes every SDL call: SDL takes the
//! thread that starts its events for its main thread.

use crate::{ingame, App};
use serde::Serialize;
use sdl3_sys::everything as sdl;
use std::collections::{HashMap, HashSet};
use std::ffi::{c_char, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI16, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Serialize)]
pub struct Pad {
    pub name: String,
    pub kind: &'static str,
}

/// What's plugged in, for Settings.
pub static CONNECTED: Mutex<Vec<Pad>> = Mutex::new(Vec::new());

#[derive(Debug, PartialEq)]
enum Ev {
    Down(&'static str, &'static str),
    Up(&'static str),
    /// SDL had its first look, or is opening a controller, opened one or let one go (see `Told`).
    Pads,
}

/// Valve: the Steam Controller and the Steam Deck. SDL reads a Steam Controller itself; the
/// Deck's controls come through Steam Input.
pub const VALVE: u16 = 0x28DE;

/// Which button icons a controller gets.
fn kind_of(ty: sdl::SDL_GamepadType, vendor: u16) -> &'static str {
    use sdl::SDL_GamepadType as T;
    match ty {
        T::PS3 | T::PS4 | T::PS5 => "ps",
        T::NINTENDO_SWITCH_PRO | T::NINTENDO_SWITCH_JOYCON_LEFT | T::NINTENDO_SWITCH_JOYCON_RIGHT | T::NINTENDO_SWITCH_JOYCON_PAIR | T::GAMECUBE => "nintendo",
        T::STEAM => "steam",
        _ if vendor == VALVE => "steam",
        _ => "xbox",
    }
}

/// A button's name for the launcher. The face buttons go by what's printed on them (SDL knows,
/// per controller), so a Nintendo pad's A is `a` though it sits on the right, and Cross is `a`.
fn button_name(button: sdl::SDL_GamepadButton, label: sdl::SDL_GamepadButtonLabel) -> Option<&'static str> {
    use sdl::SDL_GamepadButton as B;
    use sdl::SDL_GamepadButtonLabel as L;
    let face = match label {
        L::A | L::CROSS => Some("a"),
        L::B | L::CIRCLE => Some("b"),
        L::X | L::SQUARE => Some("x"),
        L::Y | L::TRIANGLE => Some("y"),
        _ => None,
    };
    match button {
        B::SOUTH => face.or(Some("a")),
        B::EAST => face.or(Some("b")),
        B::WEST => face.or(Some("x")),
        B::NORTH => face.or(Some("y")),
        B::BACK => Some("view"),
        B::START => Some("menu"),
        B::GUIDE => Some("guide"),
        B::LEFT_STICK => Some("ls"),
        B::RIGHT_STICK => Some("rs"),
        B::LEFT_SHOULDER => Some("lb"),
        B::RIGHT_SHOULDER => Some("rb"),
        B::DPAD_UP => Some("up"),
        B::DPAD_DOWN => Some("down"),
        B::DPAD_LEFT => Some("left"),
        B::DPAD_RIGHT => Some("right"),
        _ => None,
    }
}

/// The left stick and the triggers of one controller, as presses.
#[derive(Default)]
struct Axes {
    /// An axis counts once it has been seen resting: a wheel, pedal or worn stick that sits
    /// pushed all the way never scrolls on its own.
    rested: [bool; 6],
    /// Where each axis is pushed: -1, 0 or 1.
    dir: [i8; 6],
}

impl Axes {
    /// An axis moved (SDL's -32768..32767, or 0..32767 for a trigger): what's pressed or let go.
    /// `true` is a press.
    fn moved(&mut self, axis: sdl::SDL_GamepadAxis, value: i16) -> Vec<(bool, &'static str)> {
        use sdl::SDL_GamepadAxis as A;
        // Which name each way is: SDL's stick Y is positive downwards.
        let (i, names): (usize, [&'static str; 2]) = match axis {
            // Settings → Controllers can leave the stick out: let go of whatever it was holding.
            A::LEFTX | A::LEFTY if !STICK.load(Ordering::Relaxed) => {
                let i = if axis == A::LEFTX { 0 } else { 1 };
                let held = std::mem::take(&mut self.dir[i]);
                let names = if i == 0 { ["left", "right"] } else { ["up", "down"] };
                return if held == 0 { vec![] } else { vec![(false, if held > 0 { names[1] } else { names[0] })] };
            }
            A::LEFTX => (0, ["left", "right"]),
            A::LEFTY => (1, ["up", "down"]),
            A::LEFT_TRIGGER => (4, ["", "lt"]),
            A::RIGHT_TRIGGER => (5, ["", "rt"]),
            _ => return vec![],
        };
        let v = value as f32 / 32767.0;
        if v.abs() < 0.3 {
            self.rested[i] = true;
        }
        if !self.rested[i] {
            return vec![];
        }
        let dir = if v > 0.6 { 1 } else if v < -0.6 && !names[0].is_empty() { -1 } else { 0 };
        let was = self.dir[i];
        if dir == was {
            return vec![];
        }
        self.dir[i] = dir;
        let name = |d: i8| if d > 0 { names[1] } else { names[0] };
        let mut out = vec![];
        if was != 0 {
            out.push((false, name(was)));
        }
        if dir != 0 {
            out.push((true, name(dir)));
        }
        out
    }
}

/// Buttons already held when the launcher's window gets focus back, such as the A that quit a
/// game: they press nothing in the launcher until they're let go. By name, like every press past
/// SDL's thread, so the same button on two pads (one through Steam Input) counts once.
#[derive(Default)]
struct HeldOver {
    focused: bool,
    down: HashSet<&'static str>,
    stale: HashSet<&'static str>,
}

impl HeldOver {
    /// The window's focus now. Gaining it makes everything held stale.
    fn focus(&mut self, focused: bool) {
        if focused && !self.focused {
            self.stale = self.down.clone();
        }
        self.focused = focused;
    }

    /// A press or a release came in. A release makes the button fresh again.
    fn saw(&mut self, ev: &Ev) {
        match *ev {
            Ev::Down(n, _) => {
                self.down.insert(n);
            }
            Ev::Up(n) => {
                self.down.remove(n);
                self.stale.remove(n);
            }
            Ev::Pads => {}
        }
    }

    fn stale(&self, name: &str) -> bool {
        self.stale.contains(name)
    }
}

/// Holding Menu (Options) for a second and letting go, on the launcher's own window, switches
/// between the desktop view and Big Picture mode (`menu-hold`). A tap does nothing, so a controller
/// can't flip the view by accident. It's decided as Menu is let go, not while it's held: some
/// controllers turn off when Start is held for 3 seconds (8BitDo's, issue #1177), so a longer hold
/// isn't a switch, and a controller turning off lets go of its buttons as it goes.
#[derive(Default)]
struct MenuHold(Option<(std::time::Instant, &'static str)>);

impl MenuHold {
    /// Shorter is a tap.
    const SHORTEST: std::time::Duration = std::time::Duration::from_millis(900);
    /// This long or longer is something else, such as turning the controller off.
    const LONGEST: std::time::Duration = std::time::Duration::from_millis(2500);

    /// Menu went down, on a controller of this kind. A press the launcher's window doesn't get (a
    /// game has the controller) isn't a hold, even let go of once the game has closed.
    fn down(&mut self, at: std::time::Instant, kind: &'static str, window_gets_it: bool) {
        self.0 = window_gets_it.then_some((at, kind));
    }

    /// The press no longer counts as a hold (View pressed with it, or it went stale).
    fn cancel(&mut self) {
        self.0 = None;
    }

    fn held(&self) -> bool {
        self.0.is_some()
    }

    /// Menu was let go: the controller's kind, if that was a hold that switches the view.
    fn up(&mut self, at: std::time::Instant) -> Option<&'static str> {
        let (since, kind) = self.0.take()?;
        let held = at.saturating_duration_since(since);
        (held > Self::SHORTEST && held < Self::LONGEST).then_some(kind)
    }
}

/// What the launcher's window hears each time a held button repeats, or None for one that doesn't. A
/// direction repeats as more presses, everywhere. X, LB and RB repeat under a name of their own, which
/// only the on-screen keyboard takes (delete, and moving in the text): anywhere else a held X would open
/// and close a game's options.
fn repeats_as(name: &str) -> Option<&'static str> {
    match name {
        "up" | "down" | "left" | "right" => Some("pad"),
        "x" | "lb" | "rb" => Some("pad-held"),
        _ => None,
    }
}

/// Whether the window hears that this button was let go: LT, the on-screen keyboard's Shift, which
/// writes capitals for as long as it's down.
fn tells_let_go(name: &str) -> bool {
    name == "lt"
}

/// A button held down, which repeats like a key on a keyboard: after 0.4 s, then every 0.12 s.
struct Held {
    name: &'static str,
    kind: &'static str,
    event: &'static str,
    since: std::time::Instant,
    last: std::time::Instant,
}

impl Held {
    fn new(name: &'static str, kind: &'static str, at: std::time::Instant) -> Option<Self> {
        Some(Held { name, kind, event: repeats_as(name)?, since: at, last: at })
    }

    fn due(&self, now: std::time::Instant) -> bool {
        let held = now.saturating_duration_since(self.since);
        let rested = now.saturating_duration_since(self.last);
        held > std::time::Duration::from_millis(400) && rested > std::time::Duration::from_millis(120)
    }
}

struct Open {
    pad: *mut sdl::SDL_Gamepad,
    name: String,
    kind: &'static str,
    axes: Axes,
}

fn set_hint(name: *const c_char, value: &CStr) {
    // SAFETY: both are NUL-terminated strings that SDL copies.
    unsafe {
        sdl::SDL_SetHint(name, value.as_ptr());
    }
}

fn list(open: &HashMap<sdl::SDL_JoystickID, Open>) {
    let mut ids: Vec<_> = open.keys().copied().collect();
    ids.sort();
    let mut c = CONNECTED.lock().unwrap();
    c.clear();
    c.extend(ids.iter().map(|id| Pad { name: open[id].name.clone(), kind: open[id].kind }));
    OPEN.store(open.len(), Ordering::Relaxed);
}

/// Start SDL for controllers, on the thread that will make every SDL call from now on.
fn init(mappings: &Path) -> bool {
    // Hints, not environment variables, so the games the launcher starts don't get them.
    // Keep reading while a game is in front.
    set_hint(sdl::SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS, c"1");
    // Leave PlayStation and Switch pads in the mode they started in. Enhanced reports break
    // DirectInput for games that don't use SDL, and a PlayStation pad keeps them until it's
    // switched off.
    set_hint(sdl::SDL_HINT_JOYSTICK_ENHANCED_REPORTS, c"0");
    // DirectInput opens a controller for itself alone, which would keep it from a game.
    // XInput and SDL's own drivers cover the controllers the launcher has always read.
    set_hint(sdl::SDL_HINT_JOYSTICK_DIRECTINPUT, c"0");
    // SDL's Steam Deck driver turns the Deck's trackpad mouse off for as long as it's open.
    // Started from Steam, the Deck's controls come through Steam Input instead.
    // SDL's Steam Controller drivers stay on: they read the controller without Steam. Its
    // trackpad mouse is off while it's open here, and (on the first model) back when it closes.
    set_hint(sdl::SDL_HINT_JOYSTICK_HIDAPI_STEAMDECK, c"0");
    // Closing the launcher (Ctrl+C, the system's own "quit") must still close it.
    set_hint(sdl::SDL_HINT_NO_SIGNAL_HANDLERS, c"1");
    // SAFETY: SDL is started here and only ever called from this thread.
    if !unsafe { sdl::SDL_Init(sdl::SDL_INIT_GAMEPAD) } {
        // SAFETY: SDL_GetError always returns a NUL-terminated string.
        eprintln!("No controllers: {}", unsafe { CStr::from_ptr(sdl::SDL_GetError()) }.to_string_lossy());
        return false;
    }
    // Events nothing here reads, so SDL doesn't queue them: "update complete" comes with
    // every report a controller sends. The joystick-level button, axis and hat events stay:
    // SDL makes the gamepad events from them.
    for t in [
        sdl::SDL_EVENT_JOYSTICK_UPDATE_COMPLETE,
        sdl::SDL_EVENT_GAMEPAD_UPDATE_COMPLETE,
        sdl::SDL_EVENT_GAMEPAD_TOUCHPAD_DOWN,
        sdl::SDL_EVENT_GAMEPAD_TOUCHPAD_MOTION,
        sdl::SDL_EVENT_GAMEPAD_TOUCHPAD_UP,
        sdl::SDL_EVENT_GAMEPAD_SENSOR_UPDATE,
        sdl::SDL_EVENT_JOYSTICK_BATTERY_UPDATED,
        sdl::SDL_EVENT_JOYSTICK_BALL_MOTION,
    ] {
        // SAFETY: SDL is running on this thread.
        unsafe { sdl::SDL_SetEventEnabled(t.0, false) };
    }
    // The player's own mappings, for a controller SDL doesn't know.
    if mappings.is_file() {
        if let Some(p) = mappings.to_str().and_then(|p| CString::new(p).ok()) {
            // SAFETY: a NUL-terminated UTF-8 path, as SDL wants.
            if unsafe { sdl::SDL_AddGamepadMappingsFromFile(p.as_ptr()) } < 0 {
                // SAFETY: SDL_GetError always returns a NUL-terminated string.
                eprintln!("Couldn't read {}: {}", mappings.display(), unsafe { CStr::from_ptr(sdl::SDL_GetError()) }.to_string_lossy());
            }
        }
    }
    true
}

/// The controllers SDL has open, and what they're doing.
#[derive(Default)]
struct Reader {
    open: HashMap<sdl::SDL_JoystickID, Open>,
}

impl Reader {
    /// Close every controller. SDL puts back what it changed when it opened one (a Steam
    /// Controller's trackpad mouse, for one).
    fn close(&mut self) {
        for (_, o) in self.open.drain() {
            // SAFETY: each pad was opened once, and is closed once.
            unsafe { sdl::SDL_CloseGamepad(o.pad) };
        }
        list(&self.open);
    }

    /// Everything SDL has seen since last time, as presses.
    fn poll(&mut self, tx: &Sender<Ev>) {
        let open = &mut self.open;
        // SAFETY: an SDL_Event is plain data SDL fills in; the union member read is the one
        // its type says.
        let mut ev: sdl::SDL_Event = unsafe { std::mem::zeroed() };
        while unsafe { sdl::SDL_PollEvent(&mut ev) } {
            let ty = sdl::SDL_EventType(unsafe { ev.r#type });
            match ty {
                sdl::SDL_EVENT_GAMEPAD_ADDED => {
                    let id = unsafe { ev.gdevice.which };
                    if open.contains_key(&id) {
                        continue;
                    }
                    // Counted (and the window told) before it's opened: opening it is what starts
                    // a Switch controller sending (see `core_reads`).
                    OPEN.store(open.len() + 1, Ordering::Relaxed);
                    let _ = tx.send(Ev::Pads);
                    // SAFETY: the id is one SDL just announced; a null pad is skipped.
                    let pad = unsafe { sdl::SDL_OpenGamepad(id) };
                    if pad.is_null() {
                        OPEN.store(open.len(), Ordering::Relaxed);
                        let _ = tx.send(Ev::Pads);
                        continue;
                    }
                    let name = unsafe { sdl::SDL_GetGamepadName(pad) };
                    let name = if name.is_null() { "Controller".to_string() } else { unsafe { CStr::from_ptr(name) }.to_string_lossy().into_owned() };
                    let kind = kind_of(unsafe { sdl::SDL_GetGamepadType(pad) }, unsafe { sdl::SDL_GetGamepadVendor(pad) });
                    open.insert(id, Open { pad, name, kind, axes: Axes::default() });
                    list(open);
                }
                sdl::SDL_EVENT_GAMEPAD_REMOVED => {
                    if let Some(o) = open.remove(&unsafe { ev.gdevice.which }) {
                        // SAFETY: opened above, closed once.
                        unsafe { sdl::SDL_CloseGamepad(o.pad) };
                        // A controller that's gone isn't tilting anything.
                        RIGHT_STICK.iter().for_each(|v| v.store(0, Ordering::Relaxed));
                        list(open);
                        let _ = tx.send(Ev::Pads);
                    }
                }
                sdl::SDL_EVENT_GAMEPAD_BUTTON_DOWN | sdl::SDL_EVENT_GAMEPAD_BUTTON_UP => {
                    let b = unsafe { ev.gbutton };
                    let Some(o) = open.get(&b.which) else { continue };
                    let button = sdl::SDL_GamepadButton(b.button as i32);
                    // SAFETY: the pad is open.
                    let label = unsafe { sdl::SDL_GetGamepadButtonLabel(o.pad, button) };
                    if let Some(n) = button_name(button, label) {
                        let _ = tx.send(if b.down { Ev::Down(n, o.kind) } else { Ev::Up(n) });
                    }
                }
                sdl::SDL_EVENT_GAMEPAD_AXIS_MOTION => {
                    let a = unsafe { ev.gaxis };
                    let Some(o) = open.get_mut(&a.which) else { continue };
                    keep_right_stick(sdl::SDL_GamepadAxis(a.axis as i32), a.value);
                    for (down, n) in o.axes.moved(sdl::SDL_GamepadAxis(a.axis as i32), a.value) {
                        let _ = tx.send(if down { Ev::Down(n, o.kind) } else { Ev::Up(n) });
                    }
                }
                _ => {}
            }
        }
    }
}

fn read_sdl(tx: Sender<Ev>, mappings: PathBuf) {
    RUNNING.store(true, Ordering::Relaxed);
    let spawned = std::thread::Builder::new().name("pads".into()).spawn(move || {
        if !init(&mappings) {
            RUNNING.store(false, Ordering::Relaxed);
            return;
        }
        READY.store(true, Ordering::Relaxed);
        let mut reader = Reader::default();
        while !STOP.load(Ordering::Relaxed) {
            reader.poll(&tx);
            // The controllers plugged in when SDL started are open now (see `core_reads`).
            if !LOOKED.swap(true, Ordering::Relaxed) {
                let _ = tx.send(Ev::Pads);
            }
            // During a game the quick menu and the screenshot combo only wait for their buttons: a
            // check every 25 ms is plenty, and leaves the processor to the game. Not slower, even
            // with the quick menu off: SDL reads a controller's state when it's asked, so a quick
            // tap between two checks would be missed.
            let playing = PLAYING.load(Ordering::Relaxed);
            std::thread::sleep(pause(reader.open.is_empty(), in_front(), playing));
        }
        READY.store(false, Ordering::Relaxed);
        LOOKED.store(false, Ordering::Relaxed);
        reader.close();
        // SAFETY: the last SDL call, on SDL's thread.
        unsafe { sdl::SDL_Quit() };
        RUNNING.store(false, Ordering::Relaxed);
    });
    if let Err(e) = spawned {
        RUNNING.store(false, Ordering::Relaxed);
        eprintln!("No controllers: {e}");
    }
}

/// SDL's thread is running (or starting).
static RUNNING: AtomicBool = AtomicBool::new(false);
/// SDL started and is reading controllers.
static READY: AtomicBool = AtomicBool::new(false);
/// The right stick's last position (SDL's -32768..32767, Y positive downwards), for Big Picture's
/// box tilt: on Windows the window can't ask for its own controllers without upsetting them, and
/// on Linux it has none of its own (see `window_stays_off`).
static RIGHT_STICK: [AtomicI16; 2] = [AtomicI16::new(0), AtomicI16::new(0)];

fn keep_right_stick(axis: sdl::SDL_GamepadAxis, value: i16) {
    use sdl::SDL_GamepadAxis as A;
    let i = match axis {
        A::RIGHTX => 0,
        A::RIGHTY => 1,
        _ => return,
    };
    RIGHT_STICK[i].store(value, Ordering::Relaxed);
}

/// The right stick, -1..1 each way, Y positive downwards (as the browser's gamepads have it).
pub fn right_stick() -> [f32; 2] {
    RIGHT_STICK.each_ref().map(|v| (v.load(Ordering::Relaxed) as f32 / 32767.0).clamp(-1.0, 1.0))
}

/// Whether the window must leave controllers to the launcher, waiting a moment if SDL is still
/// starting. On Windows, while SDL reads them, the window must not ask for gamepads
/// (navigator.getGamepads) or listen for them (gamepadconnected, which the window does only on
/// Android): either starts WebView2's own controller reading, Windows.Gaming.Input in its browser
/// process. That keeps hold of an Xbox controller that turned off, and a controller reconnecting
/// through the Xbox Wireless Adapter then switches itself off again (issues #496, #1036).
/// Elsewhere the window's reading does no harm and stays as the fallback for a controller SDL
/// doesn't open.
pub fn window_stays_off() -> bool {
    // Linux has no window reading to fall back on once WebKitGTK's own is off (see webkit_pads):
    // everything comes from the launcher there, the right stick for Big Picture's box tilt too.
    #[cfg(target_os = "linux")]
    if crate::webkit_pads::off() {
        return true;
    }
    if !cfg!(windows) {
        return false;
    }
    let t = std::time::Instant::now();
    while RUNNING.load(Ordering::Relaxed) && !READY.load(Ordering::Relaxed) && t.elapsed() < std::time::Duration::from_secs(3) {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    READY.load(Ordering::Relaxed)
}
/// The launcher is closing: SDL's thread closes the controllers and stops.
static STOP: AtomicBool = AtomicBool::new(false);

/// The launcher is closing: close the controllers properly, so SDL can put back what it changed,
/// waiting half a second at most.
pub fn stop() {
    STOP.store(true, Ordering::Relaxed);
    let t = std::time::Instant::now();
    while RUNNING.load(Ordering::Relaxed) && t.elapsed() < std::time::Duration::from_millis(500) {
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// How many controllers SDL has open, or is opening (`Reader::poll`).
static OPEN: AtomicUsize = AtomicUsize::new(0);
/// SDL has opened the controllers that were plugged in when it started.
static LOOKED: AtomicBool = AtomicBool::new(false);

/// Whether SDL reads a controller now, waiting a moment if it's still starting. Everywhere but
/// Windows (where the window stays out while SDL runs, see `window_stays_off`), the window leaves
/// controllers to the launcher while SDL has one open, and reads them itself only while SDL has
/// none (one SDL doesn't know, or SDL not running). The web view's own reading knows far fewer
/// controllers than SDL and guesses at the buttons of one it has no layout for (WebKitGTK puts each
/// button it doesn't know on a standard one by its number). On Linux a Switch Pro controller on a
/// cable can be one of those, and where the kernel's generic driver has it (no hid-nintendo), that
/// driver misreads the reports SDL starts it sending: buttons flick on and off by themselves, and
/// the window, reading it too, went through the side menu on its own. The window hears whenever
/// it must leave controllers to SDL or may read them again (`pads-window-off`, see `Told`), and is
/// told before SDL opens a controller, since opening it is what starts a Switch controller sending.
pub fn core_reads() -> bool {
    let t = std::time::Instant::now();
    while RUNNING.load(Ordering::Relaxed) && !LOOKED.load(Ordering::Relaxed) && t.elapsed() < std::time::Duration::from_secs(3) {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    OPEN.load(Ordering::Relaxed) > 0
}

/// What the window was last told (`pads-window-off`), so it's told again only when that changes.
#[derive(Default)]
struct Told(Option<bool>);

impl Told {
    /// Whether the window must leave controllers to SDL now, if it hasn't heard it yet: once SDL
    /// has had its first look, with `open` controllers open. On Windows that's for as long as SDL
    /// runs (see `window_stays_off`), so the window is out even if SDL took too long to start for
    /// the window's first question; elsewhere while SDL has one open (see `core_reads`).
    fn news(&mut self, looked: bool, open: usize) -> Option<bool> {
        if !looked {
            return None;
        }
        let off = cfg!(windows) || open > 0;
        if self.0 == Some(off) {
            return None;
        }
        self.0 = Some(off);
        Some(off)
    }
}

/// Start reading controllers. One place decides where each press goes.
pub fn start(app: AppHandle) {
    let (tx, rx) = channel::<Ev>();
    read_sdl(tx, app.state::<App>().dir.join("gamecontrollerdb.txt"));
    std::thread::spawn(move || {
        use std::time::{Duration, Instant};
        let mut view_held = false;
        // Holding View on its own (0.7 s) opens the quick menu while a game runs. Steam and the
        // Xbox Game Bar keep the Guide button and View + Menu for themselves.
        let mut view_since: Option<Instant> = None;
        let mut view_used = false;
        let mut menu = MenuHold::default();
        let mut last_dir = Instant::now();
        let mut last_name = "";
        let mut held: Option<Held> = None;
        let mut held_over = HeldOver::default();
        let mut told = Told::default();
        loop {
            let got = rx.recv_timeout(Duration::from_millis(30));
            held_over.focus(in_front());
            // Menu held as the window got focus back (from a game) isn't a hold here.
            if menu.held() && waits_for_release(&app, &held_over, "menu") {
                menu.cancel();
            }
            let ev = match got {
                Ok(ev) => ev,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if let Some(t) = view_since {
                        if !view_used && t.elapsed() > Duration::from_millis(700) {
                            view_used = true;
                            if QUICK_MENU.load(Ordering::Relaxed) && !app.state::<App>().running.lock().unwrap().is_empty() {
                                ingame::toggle_overlay(&app);
                            }
                        }
                    }
                    if let Some(h) = held.as_mut() {
                        let now = Instant::now();
                        if h.due(now) && !waits_for_release(&app, &held_over, h.name) {
                            h.last = now;
                            send(&app, h.event, h.name, h.kind);
                        }
                    }
                    continue;
                }
                Err(_) => return,
            };
            if ev == Ev::Pads {
                // The window hears whenever it must leave controllers to SDL or may read them again.
                if let Some(off) = told.news(LOOKED.load(Ordering::Relaxed), OPEN.load(Ordering::Relaxed)) {
                    let _ = app.emit_to("main", "pads-window-off", off);
                }
                continue;
            }
            held_over.saw(&ev);
            let stale = matches!(ev, Ev::Down(n, _) if waits_for_release(&app, &held_over, n));
            if stale {
                continue;
            }
            let (name, kind) = match ev {
                Ev::Up("view") => {
                    view_held = false;
                    view_since = None;
                    continue;
                }
                Ev::Up(n) => {
                    if n == "menu" {
                        if let Some(k) = menu.up(Instant::now()) {
                            send(&app, "pad", "menu-hold", k);
                        }
                    }
                    if held.as_ref().is_some_and(|h| h.name == n) {
                        held = None;
                    }
                    if tells_let_go(n) {
                        send(&app, "pad-up", n, "");
                    }
                    continue;
                }
                Ev::Down(n, k) => (n, k),
                Ev::Pads => continue,
            };
            // Menu with View held is a chord other programs use, not a hold.
            if name == "menu" && !view_held {
                menu.down(Instant::now(), kind, window_gets(&app));
            }
            if name == "view" {
                menu.cancel();
                view_held = true;
                view_since = Some(Instant::now());
                view_used = false;
            } else if view_held {
                view_used = true;
            }
            // The same press can arrive twice: the d-pad and stick together, or a PlayStation
            // controller read directly and again through Steam Input's stand-in Xbox controller.
            // Nobody presses one button twice within 70 ms, so the second is dropped.
            if name == last_name && last_dir.elapsed().as_millis() < 70 {
                continue;
            }
            last_name = name;
            last_dir = Instant::now();
            held = Held::new(name, kind, Instant::now());
            let playing = !app.state::<App>().running.lock().unwrap().is_empty();
            if playing && view_held && name == "rb" {
                ingame::take_screenshot(&app);
                continue;
            }
            if quick_menu_takes(&app, name, kind) {
                view_used |= name == "view";
                continue;
            }
            send(&app, "pad", name, kind);
        }
    });
}

/// A button held since before the launcher's window got focus presses nothing there. The quick
/// menu isn't that window: it takes every press as it always has.
fn waits_for_release(app: &AppHandle, held_over: &HeldOver, name: &str) -> bool {
    held_over.stale(name) && !app.state::<App>().overlay_open.load(Ordering::Relaxed)
}

/// Whether a press now goes to the launcher's own window (see `send`).
fn window_gets(app: &AppHandle) -> bool {
    !app.state::<App>().overlay_open.load(Ordering::Relaxed) && main_window_takes(in_front(), PLAYING.load(Ordering::Relaxed), CAME_BACK.load(Ordering::Relaxed))
}

/// What a press does to the quick menu.
#[derive(Debug, PartialEq)]
enum MenuPress {
    /// It isn't up: the press is for the launcher's window.
    NotUp,
    /// View closes it again.
    Closes,
    Gets,
}

fn menu_press(up: bool, playing: bool, name: &str) -> MenuPress {
    if !up {
        return MenuPress::NotUp;
    }
    if playing && name == "view" {
        return MenuPress::Closes;
    }
    MenuPress::Gets
}

/// Gives a press to the quick menu while that's up. False when it isn't. A real controller and test
/// control's (`test_control/mcp.rs`) both ask here.
pub fn quick_menu_takes(app: &AppHandle, name: &str, kind: &str) -> bool {
    let st = app.state::<App>();
    let playing = !st.running.lock().unwrap().is_empty();
    match menu_press(st.overlay_open.load(Ordering::Relaxed), playing, name) {
        MenuPress::NotUp => return false,
        MenuPress::Closes => ingame::hide_overlay(app),
        MenuPress::Gets => send(app, "pad", name, kind),
    }
    true
}

/// The quick menu gets the controller while it's up, focused or not (Windows may not let it take
/// focus from a game); otherwise the launcher's window, when it has focus. The quick menu has no text to
/// type, so only presses (`pad`) go there.
fn send(app: &AppHandle, event: &str, name: &str, kind: &str) {
    let payload = serde_json::json!({"b": name, "kind": kind});
    // emit_to, not a window's emit: in Tauri 2 that one reaches every window, so a press meant for
    // the launcher would also move (and press) the hidden quick menu, and the other way round.
    if app.state::<App>().overlay_open.load(Ordering::Relaxed) {
        if event == "pad" && app.get_webview_window("overlay").is_some() {
            let _ = app.emit_to("overlay", event, payload);
        }
    } else if main_window_takes(in_front(), PLAYING.load(Ordering::Relaxed), CAME_BACK.load(Ordering::Relaxed)) {
        if app.get_webview_window("main").is_some() {
            let _ = app.emit_to("main", event, payload);
        }
    }
}

/// The launcher's window has focus (window events keep this up to date).
pub static FOCUSED: AtomicBool = AtomicBool::new(false);
/// A game is running (its quick menu needs the controller).
pub static PLAYING: AtomicBool = AtomicBool::new(false);
/// The player came back to the launcher's window since the last game started: switched to it, or
/// opened it from the tray or the quick menu. Until then a running game keeps the controller,
/// even if the window still says it has focus: a game whose window opened behind the launcher, or
/// never took focus from it (Steam Deck's Gaming Mode doesn't tell windows), reads the controller
/// in the background, so every press would also move and press things in the launcher.
pub static CAME_BACK: AtomicBool = AtomicBool::new(true);

/// A game just started: the launcher leaves the controller to it until the player comes back.
pub fn game_started() {
    CAME_BACK.store(false, Ordering::Relaxed);
    PLAYING.store(true, Ordering::Relaxed);
}

/// Whether the launcher's window is the one the player uses.
fn in_front() -> bool {
    seen_and_focused(FOCUSED.load(Ordering::Relaxed), crate::HIDDEN.load(Ordering::Relaxed))
}

/// Focus alone doesn't say it: the system can count a hidden window as the focused one, and every press
/// in another program's game then moved and pressed things in a launcher nobody saw (#1727).
fn seen_and_focused(focused: bool, hidden: bool) -> bool {
    focused && !hidden
}

/// Whether the launcher's window gets a press (the quick menu aside).
fn main_window_takes(focused: bool, playing: bool, came_back: bool) -> bool {
    if !focused {
        return false;
    }
    !playing || came_back
}
/// Settings → Controllers: whether the left stick moves around the launcher.
pub static STICK: AtomicBool = AtomicBool::new(true);
/// The player wants the quick menu over games (Settings, While Playing).
pub static QUICK_MENU: AtomicBool = AtomicBool::new(true);

/// How long SDL's thread rests between two checks (see `read_sdl`).
fn pause(none_open: bool, focused: bool, playing: bool) -> std::time::Duration {
    // With no controller connected there's nothing to read: SDL only has to notice one being
    // plugged in, and four checks a second do that. Checking every 10 ms kept a core 1% busy for
    // as long as the launcher was open, for every player without a controller.
    if none_open {
        return std::time::Duration::from_millis(250);
    }
    if !focused && !playing {
        return std::time::Duration::from_millis(60);
    }
    if playing && !focused {
        return std::time::Duration::from_millis(25);
    }
    std::time::Duration::from_millis(10)
}

pub fn connected() -> Vec<Pad> {
    CONNECTED.lock().unwrap().clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_press_while_the_quick_menu_is_up_is_the_menus() {
        assert_eq!(menu_press(true, true, "down"), MenuPress::Gets);
        assert_eq!(menu_press(true, true, "a"), MenuPress::Gets);
    }

    #[test]
    fn view_closes_the_quick_menu() {
        assert_eq!(menu_press(true, true, "view"), MenuPress::Closes);
    }

    #[test]
    fn a_press_without_the_quick_menu_is_the_windows() {
        assert_eq!(menu_press(false, true, "down"), MenuPress::NotUp);
        assert_eq!(menu_press(false, true, "view"), MenuPress::NotUp);
    }

    use sdl::SDL_GamepadAxis as A;
    use sdl::SDL_GamepadButton as B;
    use sdl::SDL_GamepadButtonLabel as L;
    use sdl::SDL_GamepadType as T;

    #[test]
    fn kinds() {
        assert_eq!(kind_of(T::PS5, 0x054C), "ps");
        assert_eq!(kind_of(T::PS4, 0x054C), "ps");
        assert_eq!(kind_of(T::PS3, 0x054C), "ps");
        assert_eq!(kind_of(T::NINTENDO_SWITCH_PRO, 0x057E), "nintendo");
        assert_eq!(kind_of(T::NINTENDO_SWITCH_JOYCON_PAIR, 0x057E), "nintendo");
        assert_eq!(kind_of(T::STEAM, VALVE), "steam");
        // Steam's own controllers show as Steam's even when SDL calls them an Xbox pad.
        assert_eq!(kind_of(T::XBOX360, VALVE), "steam");
        assert_eq!(kind_of(T::XBOXONE, 0x045E), "xbox");
        assert_eq!(kind_of(T::STANDARD, 0x2DC8), "xbox");
        assert_eq!(kind_of(T::UNKNOWN, 0), "xbox");
    }

    #[test]
    fn face_buttons_go_by_what_is_printed() {
        // Xbox: A at the bottom.
        assert_eq!(button_name(B::SOUTH, L::A), Some("a"));
        assert_eq!(button_name(B::NORTH, L::Y), Some("y"));
        // PlayStation: Cross, Circle, Square, Triangle.
        assert_eq!(button_name(B::SOUTH, L::CROSS), Some("a"));
        assert_eq!(button_name(B::EAST, L::CIRCLE), Some("b"));
        assert_eq!(button_name(B::WEST, L::SQUARE), Some("x"));
        assert_eq!(button_name(B::NORTH, L::TRIANGLE), Some("y"));
        // Nintendo: A on the right, B at the bottom, X on top, Y on the left.
        assert_eq!(button_name(B::EAST, L::A), Some("a"));
        assert_eq!(button_name(B::SOUTH, L::B), Some("b"));
        assert_eq!(button_name(B::NORTH, L::X), Some("x"));
        assert_eq!(button_name(B::WEST, L::Y), Some("y"));
        // No label known: by position, like an Xbox pad.
        assert_eq!(button_name(B::SOUTH, L::UNKNOWN), Some("a"));
        assert_eq!(button_name(B::EAST, L::UNKNOWN), Some("b"));
    }

    #[test]
    fn other_buttons() {
        let n = |b| button_name(b, L::UNKNOWN);
        assert_eq!(n(B::BACK), Some("view"));
        assert_eq!(n(B::START), Some("menu"));
        assert_eq!(n(B::GUIDE), Some("guide"));
        assert_eq!(n(B::LEFT_SHOULDER), Some("lb"));
        assert_eq!(n(B::RIGHT_SHOULDER), Some("rb"));
        assert_eq!(n(B::LEFT_STICK), Some("ls"));
        assert_eq!(n(B::RIGHT_STICK), Some("rs"));
        assert_eq!(n(B::DPAD_UP), Some("up"));
        assert_eq!(n(B::DPAD_DOWN), Some("down"));
        assert_eq!(n(B::DPAD_LEFT), Some("left"));
        assert_eq!(n(B::DPAD_RIGHT), Some("right"));
        // Paddles, the touchpad and the share/capture button aren't the launcher's.
        assert_eq!(n(B::TOUCHPAD), None);
        assert_eq!(n(B::MISC1), None);
        assert_eq!(n(B::RIGHT_PADDLE1), None);
    }

    #[test]
    fn stick() {
        let mut a = Axes::default();
        // Not seen resting yet: a stick that starts pushed does nothing.
        assert!(a.moved(A::LEFTX, 32767).is_empty());
        assert!(a.moved(A::LEFTX, 0).is_empty());
        assert_eq!(a.moved(A::LEFTX, 30000), vec![(true, "right")]);
        // Still right: nothing new.
        assert!(a.moved(A::LEFTX, 32767).is_empty());
        // Straight across: right is let go, then left pressed.
        assert_eq!(a.moved(A::LEFTX, -32768), vec![(false, "right"), (true, "left")]);
        // Half way back counts as let go.
        assert_eq!(a.moved(A::LEFTX, -15000), vec![(false, "left")]);
        // SDL's Y is positive downwards.
        assert!(a.moved(A::LEFTY, 0).is_empty());
        assert_eq!(a.moved(A::LEFTY, -32768), vec![(true, "up")]);
        assert_eq!(a.moved(A::LEFTY, 32767), vec![(false, "up"), (true, "down")]);
        // The right stick isn't read.
        assert!(a.moved(A::RIGHTX, 0).is_empty());
        assert!(a.moved(A::RIGHTX, 32767).is_empty());
    }

    #[test]
    fn each_axis_rests_on_its_own() {
        let mut a = Axes::default();
        assert!(a.moved(A::LEFTX, 0).is_empty());
        // X resting doesn't make a Y that sits pushed count.
        assert!(a.moved(A::LEFTY, 32767).is_empty());
        assert_eq!(a.moved(A::LEFTX, 32767), vec![(true, "right")]);
    }

    /// The whole way through SDL, with virtual controllers: SDL starts with the launcher's
    /// settings, makes gamepad events, and the launcher names them. The only test that starts
    /// SDL, so nothing else shares its state.
    #[test]
    fn through_sdl() {
        assert!(init(Path::new("")));
        let (tx, rx) = channel();
        let mut r = Reader::default();
        let attach = |vendor: u16, product: u16| {
            let mut d = sdl::SDL_VirtualJoystickDesc::default();
            d.r#type = sdl::SDL_JOYSTICK_TYPE_GAMEPAD.0 as u16;
            d.vendor_id = vendor;
            d.product_id = product;
            d.naxes = sdl::SDL_GAMEPAD_AXIS_COUNT.0 as u16;
            d.nbuttons = sdl::SDL_GAMEPAD_BUTTON_COUNT.0 as u16;
            d.name = c"Test pad".as_ptr();
            // SAFETY: SDL runs on this test's thread; the description outlives the call.
            let id = unsafe { sdl::SDL_AttachVirtualJoystick(&d) };
            assert_ne!(id.0, 0);
            let j = unsafe { sdl::SDL_OpenJoystick(id) };
            assert!(!j.is_null());
            (id, j)
        };
        // SAFETY (for the calls below): the joysticks are open, on this thread.
        let press = |j, b: B, down| unsafe { assert!(sdl::SDL_SetJoystickVirtualButton(j, b.0, down)) };
        let axis = |j, a: A, v| unsafe { assert!(sdl::SDL_SetJoystickVirtualAxis(j, a.0, v)) };

        // An Xbox One pad.
        let (xid, x) = attach(0x045E, 0x02EA);
        r.poll(&tx);
        assert_eq!(connected().iter().map(|p| p.kind).collect::<Vec<_>>(), vec!["xbox"]);
        // SDL reads a controller: the window leaves them to it, told as it's opened (see core_reads).
        assert_eq!(OPEN.load(Ordering::Relaxed), 1);
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), vec![Ev::Pads]);
        press(x, B::SOUTH, true);
        press(x, B::BACK, true);
        r.poll(&tx);
        press(x, B::SOUTH, false);
        axis(x, A::LEFTX, 0);
        r.poll(&tx);
        axis(x, A::LEFTX, 32767);
        r.poll(&tx);
        let got: Vec<Ev> = rx.try_iter().collect();
        assert_eq!(got, vec![Ev::Down("a", "xbox"), Ev::Down("view", "xbox"), Ev::Up("a"), Ev::Down("right", "xbox")]);
        // The right stick is kept for Big Picture's tilt, not sent as presses.
        axis(x, A::RIGHTY, -32768);
        r.poll(&tx);
        assert_eq!(right_stick(), [0.0, -1.0]);
        assert!(rx.try_iter().next().is_none());

        // A Switch Pro Controller: its A is on the right.
        let (nid, n) = attach(0x057E, 0x2009);
        r.poll(&tx);
        assert!(connected().iter().any(|p| p.kind == "nintendo"), "{:?}", connected());
        assert_eq!(OPEN.load(Ordering::Relaxed), 2);
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), vec![Ev::Pads]);
        press(n, B::EAST, true);
        r.poll(&tx);
        press(n, B::SOUTH, true);
        r.poll(&tx);
        let got: Vec<Ev> = rx.try_iter().collect();
        assert_eq!(got, vec![Ev::Down("a", "nintendo"), Ev::Down("b", "nintendo")]);

        // Unplugged: gone from the list.
        unsafe {
            sdl::SDL_CloseJoystick(x);
            assert!(sdl::SDL_DetachVirtualJoystick(xid));
        }
        r.poll(&tx);
        assert_eq!(connected().iter().map(|p| p.kind).collect::<Vec<_>>(), vec!["nintendo"]);
        assert_eq!(right_stick(), [0.0, 0.0]);
        assert_eq!(OPEN.load(Ordering::Relaxed), 1);
        // What it held is let go, and the router hears it's gone.
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), vec![Ev::Up("right"), Ev::Up("view"), Ev::Pads]);
        // Closing the launcher closes the rest.
        r.close();
        assert!(connected().is_empty(), "{:?}", connected());
        assert_eq!(OPEN.load(Ordering::Relaxed), 0);
        unsafe {
            sdl::SDL_CloseJoystick(n);
            assert!(sdl::SDL_DetachVirtualJoystick(nid));
            sdl::SDL_Quit();
        }
    }

    /// Only Windows has the Xbox Wireless Adapter trouble (#496): elsewhere the window keeps
    /// its own controller reading as the fallback, unless it has none (Linux, once the window is
    /// made: see webkit_pads; no window is made here).
    #[test]
    #[cfg(not(windows))]
    fn the_window_reads_controllers_outside_windows() {
        assert!(!window_stays_off());
    }

    /// The window hears whether to leave controllers to SDL once SDL has had its first look, and
    /// again only when that changes.
    #[test]
    fn the_window_hears_when_sdl_starts_or_stops_reading_a_controller() {
        let mut t = Told::default();
        // Still starting: the window waits for the core's answer instead.
        assert_eq!(t.news(false, 0), None);
        assert_eq!(t.news(false, 1), None);
        assert_eq!(t.news(true, 1), Some(true));
        assert_eq!(t.news(true, 1), None);
        // A second controller changes nothing for the window.
        assert_eq!(t.news(true, 2), None);
        // SDL let the last one go: elsewhere the window reads them again; on Windows it stays out
        // while SDL runs.
        assert_eq!(t.news(true, 0), if cfg!(windows) { None } else { Some(false) });
        assert_eq!(t.news(true, 0), None);
        assert_eq!(t.news(true, 1), if cfg!(windows) { None } else { Some(true) });
        let mut t = Told::default();
        // Nothing plugged in at the start: elsewhere the window reads them itself; on Windows it
        // stays out all the same.
        assert_eq!(t.news(true, 0), Some(cfg!(windows)));
    }

    #[test]
    fn with_no_controller_connected_sdl_only_looks_for_one_four_times_a_second() {
        assert_eq!(pause(true, true, false), std::time::Duration::from_millis(250));
    }

    #[test]
    fn a_connected_controller_is_read_every_10_ms_while_the_launcher_has_focus() {
        assert_eq!(pause(false, true, false), std::time::Duration::from_millis(10));
    }

    #[test]
    fn a_connected_controller_is_read_every_25_ms_while_a_game_has_focus() {
        assert_eq!(pause(false, false, true), std::time::Duration::from_millis(25));
    }

    #[test]
    fn a_connected_controller_is_read_every_60_ms_while_the_launcher_waits_in_the_background() {
        assert_eq!(pause(false, false, false), std::time::Duration::from_millis(60));
    }

    #[test]
    fn launcher_window_takes_presses_when_focused_and_no_game_runs() {
        assert!(main_window_takes(true, false, false));
    }

    #[test]
    fn launcher_window_ignores_presses_without_focus() {
        assert!(!main_window_takes(false, false, true));
    }

    #[test]
    fn a_hidden_launcher_window_takes_no_presses_even_when_it_says_it_has_focus() {
        assert!(!main_window_takes(seen_and_focused(true, true), false, true));
    }

    #[test]
    fn the_launcher_window_takes_presses_again_once_it_shows() {
        assert!(main_window_takes(seen_and_focused(true, false), false, true));
    }

    #[test]
    fn a_held_as_the_hidden_window_comes_up_waits_for_its_release() {
        let mut h = HeldOver::default();
        h.focus(seen_and_focused(true, true));
        h.saw(&Ev::Down("a", "xbox"));
        h.focus(seen_and_focused(true, false));
        assert!(h.stale("a"));
    }

    #[test]
    fn game_keeps_the_controller_while_the_launcher_still_has_focus() {
        assert!(!main_window_takes(true, true, false));
    }

    #[test]
    fn launcher_window_takes_presses_after_the_player_comes_back_during_a_game() {
        assert!(main_window_takes(true, true, true));
    }

    #[test]
    fn a_held_across_focus_waits_for_its_release() {
        let mut h = HeldOver::default();
        // The A that quit the game, still down as the launcher comes back.
        h.saw(&Ev::Down("a", "xbox"));
        h.focus(true);
        assert!(h.stale("a"));
        h.saw(&Ev::Down("a", "xbox"));
        assert!(h.stale("a"));
        h.saw(&Ev::Up("a"));
        // Pressed again: a real press.
        h.saw(&Ev::Down("a", "xbox"));
        assert!(!h.stale("a"));
    }

    #[test]
    fn triggers() {
        let mut a = Axes::default();
        // A pedal that sits pressed doesn't count until it's been let go.
        assert!(a.moved(A::LEFT_TRIGGER, 32767).is_empty());
        assert!(a.moved(A::LEFT_TRIGGER, 0).is_empty());
        assert!(a.moved(A::LEFT_TRIGGER, 15000).is_empty());
        assert_eq!(a.moved(A::LEFT_TRIGGER, 25000), vec![(true, "lt")]);
        assert_eq!(a.moved(A::LEFT_TRIGGER, 5000), vec![(false, "lt")]);
        assert!(a.moved(A::RIGHT_TRIGGER, 0).is_empty());
        assert_eq!(a.moved(A::RIGHT_TRIGGER, 32767), vec![(true, "rt")]);
        assert_eq!(a.moved(A::RIGHT_TRIGGER, 0), vec![(false, "rt")]);
    }

    #[test]
    fn a_held_direction_repeats_as_more_presses() {
        for name in ["up", "down", "left", "right"] {
            assert_eq!(repeats_as(name), Some("pad"));
        }
    }

    #[test]
    fn a_held_x_or_bumper_repeats_only_for_the_on_screen_keyboard() {
        for name in ["x", "lb", "rb"] {
            assert_eq!(repeats_as(name), Some("pad-held"));
        }
    }

    #[test]
    fn no_other_button_repeats() {
        for name in ["a", "b", "y", "lt", "rt", "ls", "rs", "view", "menu", "guide"] {
            assert_eq!(repeats_as(name), None);
        }
    }

    #[test]
    fn only_lt_is_told_as_it_is_let_go() {
        let names = ["a", "b", "x", "y", "lb", "rb", "lt", "rt", "ls", "rs", "view", "menu", "guide", "up", "down", "left", "right"];
        let told: Vec<_> = names.into_iter().filter(|n| tells_let_go(n)).collect();
        assert_eq!(told, ["lt"]);
    }

    #[test]
    fn a_held_button_repeats_after_400_ms_and_then_every_120() {
        use std::time::{Duration, Instant};
        let t = Instant::now();
        let after = |ms| t + Duration::from_millis(ms);
        let mut h = Held::new("x", "xbox", t).unwrap();
        assert!(!h.due(after(400)));
        assert!(h.due(after(401)));
        h.last = after(401);
        assert!(!h.due(after(521)));
        assert!(h.due(after(522)));
    }

    /// Issue #1177: holding Start for 3 seconds turns an 8BitDo controller off; it mustn't switch
    /// the view on the way.
    #[test]
    fn menu_switches_the_view_when_let_go_after_a_second_or_two() {
        use std::time::{Duration, Instant};
        let t = Instant::now();
        let after = |ms| t + Duration::from_millis(ms);
        let mut m = MenuHold::default();
        // Held a second and let go: a switch, for the controller it came from.
        m.down(t, "ps", true);
        assert!(m.held());
        assert_eq!(m.up(after(1000)), Some("ps"));
        assert!(!m.held());
        // A tap.
        m.down(t, "xbox", true);
        assert_eq!(m.up(after(300)), None);
        m.down(t, "xbox", true);
        assert_eq!(m.up(after(900)), None);
        m.down(t, "xbox", true);
        assert_eq!(m.up(after(2499)), Some("xbox"));
        // Held to turn the controller off: it lets go of Start as it goes, 3 seconds in.
        m.down(t, "xbox", true);
        assert_eq!(m.up(after(3000)), None);
        m.down(t, "xbox", true);
        assert_eq!(m.up(after(2500)), None);
        // View pressed with it, or the window got focus back during it.
        m.down(t, "xbox", true);
        m.cancel();
        assert!(!m.held());
        assert_eq!(m.up(after(1200)), None);
        // A release with no press before it.
        assert_eq!(m.up(after(1200)), None);
        // Pressed while a game had the controller, let go of once it closed.
        m.down(t, "xbox", false);
        assert!(!m.held());
        assert_eq!(m.up(after(1500)), None);
    }
}
