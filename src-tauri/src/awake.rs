//! Keeps the PC from going to sleep by itself while a game is built. A build can take hours with
//! nobody at the PC, and a system counts key presses and the mouse, not the work it's doing: it
//! went to sleep after its set time, and the build stood still until the player came back.
//!
//! Only that kind of sleep is held off. The screen still turns off, and closing the lid, the power
//! button and choosing Sleep work as always. A system that can't be asked sleeps as it did before:
//! that's never a reason to hold up a build, or to fail one.

pub use sys::hold;

/// SetThreadExecutionState: ES_SYSTEM_REQUIRED without ES_DISPLAY_REQUIRED, so the screen may turn
/// off. ES_CONTINUOUS makes it last until the next call.
#[cfg(windows)]
mod sys {
    use std::marker::PhantomData;
    use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};

    /// Held until it's dropped. Windows keeps the request with the thread that made it, so it has
    /// to be given back there: the raw pointer keeps this from being moved to another thread.
    pub struct Awake(PhantomData<*const ()>);

    pub fn hold(_game: &str) -> Awake {
        unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
        Awake(PhantomData)
    }

    impl Drop for Awake {
        fn drop(&mut self) {
            unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// What this thread asks of Windows now: each call answers what was set before it.
        fn asked() -> windows::Win32::System::Power::EXECUTION_STATE {
            let before = unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            unsafe { SetThreadExecutionState(before) };
            before
        }

        #[test]
        fn the_pc_is_kept_awake_only_while_its_held() {
            let awake = hold("Example Game");
            assert_eq!(asked(), ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
            drop(awake);
            assert_eq!(asked(), ES_CONTINUOUS);
        }
    }
}

/// macOS's own caffeinate: -i holds off idle sleep alone, and -w ends it with the launcher, should
/// that be gone before the build is.
#[cfg(target_os = "macos")]
mod sys {
    use std::process::{Child, Command};

    /// Held until it's dropped.
    pub struct Awake(Option<Child>);

    pub fn hold(_game: &str) -> Awake {
        let launcher = std::process::id().to_string();
        Awake(Command::new("/usr/bin/caffeinate").args(["-i", "-w", &launcher]).spawn().ok())
    }

    impl Drop for Awake {
        fn drop(&mut self) {
            let Some(caffeinate) = &mut self.0 else { return };
            let _ = caffeinate.kill();
            let _ = caffeinate.wait();
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::time::{Duration, Instant};

        /// Whether macOS lists this process as one that holds off sleep, once that's `want` or
        /// after ten seconds: it takes a moment to hear of either.
        fn listed(pid: u32, want: bool) -> bool {
            let until = Instant::now() + Duration::from_secs(10);
            loop {
                let list = Command::new("/usr/bin/pmset").args(["-g", "assertions"]).output().unwrap();
                let list = String::from_utf8_lossy(&list.stdout).to_string();
                let line = list.lines().find(|l| l.contains(&format!("pid {pid}(")));
                let held = line.is_some_and(|l| l.contains("PreventUserIdleSystemSleep"));
                if held == want || Instant::now() > until {
                    return held;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }

        #[test]
        fn the_pc_is_kept_awake_only_while_its_held() {
            let awake = hold("Example Game");
            let pid = awake.0.as_ref().unwrap().id();
            assert!(listed(pid, true));
            drop(awake);
            assert!(!listed(pid, false));
        }
    }
}

/// The desktop's Inhibit portal, which the Flatpak can reach too.
#[cfg(target_os = "linux")]
mod sys {
    use std::collections::HashMap;
    use std::sync::mpsc::{channel, Receiver, Sender};
    use zbus::blocking::{Connection, Proxy};
    use zbus::zvariant::{OwnedObjectPath, Value};

    const DEST: &str = "org.freedesktop.portal.Desktop";
    /// The portal's flag for sleep. Its flag for an idle PC (8) would keep the screen on too. GNOME
    /// before 50, with systemd 257 or newer, also refuses Suspend from its menu while this is held
    /// by any app; GNOME 50 put that right.
    const SUSPEND: u32 = 4;

    /// Held until it's dropped.
    pub struct Awake {
        _held: Sender<()>,
    }

    /// Asked for, and given back, on a thread of its own: a desktop that's slow to answer, or never
    /// does, doesn't keep the build waiting.
    pub fn hold(game: &str) -> Awake {
        let (held, given_back) = channel();
        let game = game.to_string();
        std::thread::spawn(move || {
            if let Err(e) = ask(&game, &given_back) {
                crate::trail::note(format!("Inhibit portal: {e}"));
            }
        });
        Awake { _held: held }
    }

    /// `game`: what the desktop shows as the reason, where it lists what keeps the PC awake.
    fn ask(game: &str, given_back: &Receiver<()>) -> zbus::Result<()> {
        let conn = Connection::session()?;
        let portal = Proxy::new(&conn, DEST, "/org/freedesktop/portal/desktop", "org.freedesktop.portal.Inhibit")?;
        let options: HashMap<&str, Value> = HashMap::from([("reason", Value::from(game))]);
        let request: OwnedObjectPath = portal.call("Inhibit", &("", SUSPEND, options))?;
        // Nothing is ever sent: this waits until Awake is dropped.
        let _ = given_back.recv();
        let request = Proxy::new(&conn, DEST, request.as_str(), "org.freedesktop.portal.Request")?;
        request.call_method("Close", &())?;
        Ok(())
    }
}

/// Phones: no game is built there (profile::find).
#[cfg(mobile)]
mod sys {
    pub struct Awake;

    pub fn hold(_game: &str) -> Awake {
        Awake
    }
}
