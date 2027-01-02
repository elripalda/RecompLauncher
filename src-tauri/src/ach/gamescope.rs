//! Gamescope shows windows over a game only from Steam's own X display, never from the games'.

use gtk::{gdk, prelude::*};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{AtomEnum, ConnectionExt, PropMode};
use x11rb::rust_connection::RustConnection;
use x11rb::wrapper::ConnectionExt as _;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn is_steams(conn: &RustConnection, screen: usize) -> Result<bool> {
    let atom = conn.intern_atom(false, b"GAMESCOPE_FOCUSED_APP")?.reply()?.atom;
    let root = conn.setup().roots[screen].root;
    Ok(conn.get_property(false, root, atom, AtomEnum::ANY, 0, 1)?.reply()?.type_ != 0)
}

fn steam_display() -> Result<(String, RustConnection)> {
    for socket in std::fs::read_dir("/tmp/.X11-unix")?.flatten() {
        let name = socket.file_name().to_string_lossy().replacen('X', ":", 1);
        let Ok((conn, screen)) = x11rb::connect(Some(&name)) else { continue };
        if is_steams(&conn, screen).unwrap_or(false) {
            return Ok((name, conn));
        }
    }
    Err("Steam's display wasn't found".into())
}

/// Moves the toast window, not shown yet, over the whole of Steam's display.
pub fn move_to_steam(w: &tauri::WebviewWindow) -> Result<()> {
    let win = w.gtk_window()?;
    let first = GtkWindowExt::screen(&win).ok_or("no screen")?;
    let done = cover_game(&win);
    if done.is_err() {
        set_screen(&win, &first);
    }
    done
}

fn set_screen(win: &gtk::ApplicationWindow, screen: &gdk::Screen) {
    win.set_screen(screen);
    win.set_visual(screen.rgba_visual().as_ref());
}

fn cover_game(win: &gtk::ApplicationWindow) -> Result<()> {
    let (name, conn) = steam_display()?;
    let display = gdk::Display::open(&name).ok_or("Steam's display didn't open")?;
    let screen = display.default_screen();
    let root = screen.root_window().ok_or("no root window")?;
    set_screen(win, &screen);
    win.realize();
    let window = win.window().ok_or("no window")?;
    display.sync();
    let id = window.downcast_ref::<gdkx11::X11Window>().ok_or("not X11")?.xid() as u32;
    let overlay = conn.intern_atom(false, b"GAMESCOPE_EXTERNAL_OVERLAY")?.reply()?.atom;
    conn.change_property32(PropMode::REPLACE, id, overlay, AtomEnum::CARDINAL, &[1])?.check()?;
    win.set_resizable(true);
    win.set_default_size(root.width(), root.height());
    window.set_override_redirect(true);
    window.move_resize(0, 0, root.width(), root.height());
    Ok(())
}

pub fn moved(w: &tauri::WebviewWindow) -> bool {
    w.gtk_window().is_ok_and(|win| win.display() != gdk::Display::default().unwrap())
}
