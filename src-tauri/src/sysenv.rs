//! Programs RecompLauncher starts (games, their setups, Proton, Steam) get the PC's own
//! environment, not the launcher's. Run as an AppImage, the launcher's environment points at the
//! libraries inside it (LD_LIBRARY_PATH and friends), and a game that inherits that loads the
//! launcher's OpenSSL or GTK instead of its own and quits at once.

use std::ffi::OsString;
use std::sync::OnceLock;

/// Variables an AppImage sets for itself: gone for the programs it starts.
const OWN: [&str; 5] = ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "APPIMAGE_EXTRACT_AND_RUN"];
/// Lists of folders an AppImage adds its own to: those taken back out.
const LISTS: [&str; 17] = [
    "LD_LIBRARY_PATH", "LD_PRELOAD", "PATH", "XDG_DATA_DIRS", "XDG_CONFIG_DIRS", "GSETTINGS_SCHEMA_DIR", "GST_PLUGIN_SYSTEM_PATH", "GST_PLUGIN_SYSTEM_PATH_1_0",
    "GST_PLUGIN_PATH", "GST_PLUGIN_PATH_1_0", "GIO_MODULE_DIR", "GDK_PIXBUF_MODULE_FILE", "GTK_PATH", "QT_PLUGIN_PATH", "PYTHONPATH", "PERLLIB", "GI_TYPELIB_PATH",
];
/// Settings the launcher's own AppImage forces for itself, by the values it forces: linuxdeploy's
/// GTK hook pins the theme to Adwaita (a custom theme breaks inside an AppImage), and its AppRun
/// stops Python writing bytecode. A game uses the PC's own GTK and Python, so it gets the player's
/// theme back; a theme the player set themselves (anything else) stays.
const FORCED: [(&str, &[&str]); 2] = [("GTK_THEME", &["Adwaita:light", "Adwaita:dark"]), ("PYTHONDONTWRITEBYTECODE", &["1"])];
/// Single paths an AppImage points into itself: gone when they do. Its GStreamer hook points the
/// plugin scanner and PTP helper at its own copies, which can't load a game's own GStreamer plugins.
const SINGLE: [&str; 7] = ["PYTHONHOME", "GTK_EXE_PREFIX", "GTK_DATA_PREFIX", "GST_PLUGIN_SCANNER", "GST_PLUGIN_SCANNER_1_0", "GST_PTP_HELPER_1_0", "GTK_IM_MODULE_FILE"];

/// One change to make: a variable set to a value, or taken away.
type Change = (&'static str, Option<OsString>);

// Marks the NVIDIA setting added by this launcher, so games keep the player's own sync policy.
const OWN_NV_SYNC: &str = "RL_WEBKIT_NV_SYNC";
// Marks the allocator setting added by this launcher for WebKit's processes (`tune_allocator`), so
// the programs it starts don't get it.
const OWN_TUNABLES: &str = "RL_WEBKIT_TUNABLES";

fn inside(entry: &str, appdir: &str) -> bool {
    (!appdir.is_empty() && entry.starts_with(appdir)) || entry.contains("/.mount_") || entry.contains("/tmp/appimage")
}

/// AppImage paths and launcher-added graphics settings to remove from child programs.
pub fn changes_from(get: &dyn Fn(&str) -> Option<String>) -> Vec<Change> {
    let mut out = Vec::new();
    if get(OWN_NV_SYNC).as_deref() == Some("1") {
        out.extend([(OWN_NV_SYNC, None), ("__NV_DISABLE_EXPLICIT_SYNC", None)]);
    }
    if get(OWN_TUNABLES).as_deref() == Some("1") {
        out.extend([(OWN_TUNABLES, None), ("GLIBC_TUNABLES", None)]);
    }
    let appdir = get("APPDIR").unwrap_or_default();
    if appdir.is_empty() && get("APPIMAGE").is_none() {
        return out;
    }
    let appdir = appdir.trim_end_matches('/').to_string();
    out.extend(OWN.iter().filter(|k| get(k).is_some()).map(|k| (*k, None)));
    out.extend(FORCED.iter().filter(|(k, v)| get(k).is_some_and(|now| v.contains(&now.as_str()))).map(|(k, _)| (*k, None)));
    for k in LISTS {
        let Some(v) = get(k) else { continue };
        let kept: Vec<&str> = v.split(':').filter(|e| !e.is_empty() && !inside(e, &appdir)).collect();
        if kept.len() == v.split(':').filter(|e| !e.is_empty()).count() {
            continue;
        }
        let mut kept: Vec<String> = kept.into_iter().map(str::to_string).collect();
        // Apps installed as Flatpaks (often the browser) are listed from these: kept in view.
        if k == "XDG_DATA_DIRS" {
            let home = get("HOME").unwrap_or_default();
            for d in [format!("{home}/.local/share/flatpak/exports/share"), "/var/lib/flatpak/exports/share".to_string(), "/usr/local/share".to_string(), "/usr/share".to_string()] {
                if !kept.contains(&d) && std::path::Path::new(&d).is_dir() && !home.is_empty() {
                    kept.push(d);
                }
            }
        }
        out.push((k, if kept.is_empty() { None } else { Some(OsString::from(kept.join(":"))) }));
    }
    for k in SINGLE {
        if get(k).map(|v| inside(&v, &appdir)).unwrap_or(false) {
            out.push((k, None));
        }
    }
    // PATH can't go altogether: the usual places, when the AppImage's were all there was.
    if let Some(i) = out.iter().position(|(k, v)| *k == "PATH" && v.is_none()) {
        out[i].1 = Some("/usr/local/bin:/usr/bin:/bin".into());
    }
    out
}

fn changes() -> &'static [Change] {
    static C: OnceLock<Vec<Change>> = OnceLock::new();
    C.get_or_init(|| if cfg!(any(test, target_os = "linux")) { changes_from(&|k| std::env::var(k).ok()) } else { vec![] })
}

/// A variable as the programs the launcher starts get it: the PC's own value, without the
/// launcher's AppImage folders in it.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn for_games(k: &str) -> Option<OsString> {
    match changes().iter().find(|(name, _)| *name == k) {
        Some((_, v)) => v.clone(),
        None => std::env::var_os(k),
    }
}

fn apply_changes(c: &mut std::process::Command, list: &[Change]) {
    let explicit: Vec<OsString> = c.get_envs().map(|(k, _)| k.to_os_string()).collect();
    for (k, v) in list {
        if explicit.iter().any(|e| e.as_os_str() == std::ffi::OsStr::new(*k)) {
            continue;
        }
        match v {
            Some(v) => c.env(*k, v),
            None => c.env_remove(*k),
        };
    }
}

pub fn clean_std(c: &mut std::process::Command) {
    apply_changes(c, changes());
}

pub fn clean_tokio(c: &mut tokio::process::Command) {
    apply_changes(c.as_std_mut(), changes());
}

/// A Wayland session on wlroots' headless backend, with XWayland there and no GDK backend chosen.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn headless_wayland(wayland: bool, wlr_backends: &str, x_display: bool, gdk_chosen: bool) -> bool {
    wayland && x_display && !gdk_chosen && wlr_backends.split(',').any(|b| b.trim().eq_ignore_ascii_case("headless"))
}

/// This is Steam's Gaming Mode, where Steam is the whole screen (a Steam Deck, or Bazzite and the like).
pub fn gaming_mode() -> bool {
    let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
    let gamescope_on_deck = std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some() && std::env::var_os("SteamDeck").is_some();
    desktop.eq_ignore_ascii_case("gamescope") || gamescope_on_deck
}

/// The launcher's own start on Linux, before any window: when Steam starts it (a Steam shortcut,
/// Gaming Mode on a Steam Deck), Steam hands it Steam's own libraries and overlay, which the
/// launcher's web view can crash on, so it starts itself again without them; and the web view
/// draws with a renderer that works where it runs (see graphics_workarounds).
#[cfg(target_os = "linux")]
pub fn prepare_start(data: Option<std::path::PathBuf>) {
    let var = |k: &str| std::env::var(k).unwrap_or_default();
    let gamescope = var("XDG_CURRENT_DESKTOP").eq_ignore_ascii_case("gamescope") || std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some();
    let from_steam = from_steam(&|k| std::env::var(k).ok());
    // Avoid forcing every NVIDIA Wayland window through the legacy renderer: at high display
    // scales even Settings can fall to ~4 fps. Disabling NVIDIA's explicit sync preserves the
    // accelerated path while avoiding the Wayland protocol error (Tauri #9394, WebKit #324551).
    let nvidia = std::path::Path::new("/proc/driver/nvidia/version").exists();
    let appimage = std::env::var_os("APPIMAGE").is_some();
    // The player's choice in Settings → Appearance wins over the guess; their own variables win over both.
    let mode = data.as_deref().map(graphics_mode).unwrap_or_default();
    let wayland = (std::env::var_os("WAYLAND_DISPLAY").is_some() || var("XDG_SESSION_TYPE").eq_ignore_ascii_case("wayland")) && !var("GDK_BACKEND").starts_with("x11");
    let hardware = has_hardware_rendering();
    // Started by Steam on an AMD or Intel graphics card: drawn on the card, unless the card didn't
    // draw the window the last time this version tried (see GpuCheck).
    let trial = steam_gpu_trial(&mode, gamescope, from_steam, nvidia, hardware);
    let failed = trial && data.as_deref().is_some_and(|d| gpu_check_failed(std::fs::read_to_string(d.join(GPU_CHECK)).ok().as_deref(), env!("CARGO_PKG_VERSION")));
    let graphics = graphics_workarounds(&mode, gamescope, from_steam, nvidia, wayland, appimage, hardware, failed);
    let _ = GPU_CHECK_STATE.set(match (trial, failed) {
        (true, false) => GpuCheck::Trying,
        (true, true) => GpuCheck::FellBack,
        _ => GpuCheck::Off,
    });
    // A headless wlroots session (a game-streaming host's virtual screen): WebKit draws the
    // window's frame there but leaves the page blank. Through XWayland it draws everything.
    if headless_wayland(wayland, &var("WLR_BACKENDS"), std::env::var_os("DISPLAY").is_some(), std::env::var_os("GDK_BACKEND").is_some()) {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    if graphics.explicit_sync_off && std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none() {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
        std::env::set_var(OWN_NV_SYNC, "1");
    }
    if graphics.dmabuf_off && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    if graphics.compositing_off && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
    if std::env::var_os("RL_STEAM_CLEAN").is_some() {
        return;
    }
    let (preload, libs) = (var("LD_PRELOAD"), var("LD_LIBRARY_PATH"));
    let keep_pre = steam_free(&preload, ' ', &["gameoverlayrenderer"]);
    let keep_lib = steam_free(&libs, ':', &["steam-runtime", "ubuntu12_32", "ubuntu12_64", "/steamrt", "pressure-vessel"]);
    if keep_pre == preload && keep_lib == libs {
        return;
    }
    // Steam's overlay, kept aside for the game: Steam finds the game's window through it (Steam
    // Link and Remote Play stream that window; without it they show the desktop, often black).
    let overlay = steam_only(&preload, &["gameoverlayrenderer"]);
    if !overlay.is_empty() {
        std::env::set_var("RL_STEAM_OVERLAY", &overlay);
    }
    for (k, v) in [("LD_PRELOAD", keep_pre), ("LD_LIBRARY_PATH", keep_lib)] {
        if v.is_empty() {
            std::env::remove_var(k);
        } else {
            std::env::set_var(k, v);
        }
    }
    std::env::set_var("RL_STEAM_CLEAN", "1");
    if let Ok(exe) = std::env::current_exe() {
        use std::os::unix::process::CommandExt;
        // Only returns when it couldn't start again; then it carries on as it is.
        let mut again = std::process::Command::new(exe);
        again.args(std::env::args_os().skip(1));
        // Test control's variables left the environment at the start (test_control::take_from_env);
        // this is still the start the tester asked for, so it keeps test control.
        crate::test_control::for_own_restart(&mut again);
        let _ = again.exec();
    }
}

/// The launcher's memory over a long session. glibc gives each thread that allocates its own
/// 64 MB "arena" and keeps the freed parts of it for the rest of the run, so a session that
/// opened a few game pages held tens of MB per worker thread for nothing. Cap the arenas (the
/// launcher is not allocation-bound, so a couple are plenty) and give the freed parts back to
/// the system now and then.
///
/// WebKit's processes, which draw the window, can't be reached that way: they start from this
/// environment instead (`web_allocator`), before any of them does.
#[cfg(all(target_os = "linux", target_env = "gnu"))]
pub fn tune_allocator() {
    for (k, v) in web_allocator(std::env::var_os("GLIBC_TUNABLES").is_some()) {
        std::env::set_var(k, v);
    }
    // glibc's own names, from <malloc.h>: M_ARENA_MAX is -8.
    extern "C" {
        fn mallopt(param: i32, value: i32) -> i32;
        fn malloc_trim(pad: usize) -> i32;
    }
    const M_ARENA_MAX: i32 = -8;
    unsafe { mallopt(M_ARENA_MAX, 2) };
    // A game page asks the core for the catalog, and the burst it leaves in the arenas stays
    // until something trims them: once a minute is often enough to keep a session small.
    std::thread::Builder::new().name("malloc-trim".into()).spawn(|| loop {
        std::thread::sleep(std::time::Duration::from_secs(60));
        unsafe { malloc_trim(0) };
    }).ok();
}

/// Windows and macOS give memory back on their own; glibc is the one that keeps it.
#[cfg(not(all(target_os = "linux", target_env = "gnu")))]
pub fn tune_allocator() {}

/// The allocator setting WebKit's processes start with. glibc hands a big block (a painted tile, a
/// decoded picture) straight back to the system when it's freed, until a block that size has been
/// freed once: from then on blocks that size come from its arenas, and stay there when they're
/// freed. After Big Picture's Storage list the page kept over 150 MB it no longer used, until the
/// system ran short. With the threshold fixed at glibc's own starting point (128 KB), such blocks
/// keep going back. None when the player set GLIBC_TUNABLES: theirs wins. The programs the
/// launcher starts get neither (`changes_from`).
#[cfg(any(test, all(target_os = "linux", target_env = "gnu")))]
fn web_allocator(theirs: bool) -> &'static [(&'static str, &'static str)] {
    if theirs {
        return &[];
    }
    &[("GLIBC_TUNABLES", "glibc.malloc.mmap_threshold=131072"), (OWN_TUNABLES, "1")]
}

/// Settings → Appearance → Graphics Mode, read from library.json before the window opens.
#[cfg(target_os = "linux")]
fn graphics_mode(data: &std::path::Path) -> String {
    std::fs::read(data.join("library.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v.pointer("/settings/linux_graphics").and_then(|m| m.as_str()).map(str::to_string))
        .unwrap_or_default()
}

/// The file in the data folder that says the graphics card was trying to draw the window and
/// never said it did: "pending <version>".
#[cfg(any(test, target_os = "linux"))]
const GPU_CHECK: &str = "graphics-check";

/// Whether a start by Steam draws on the graphics card this time.
#[cfg(any(test, target_os = "linux"))]
#[derive(Clone, Copy, Debug, PartialEq)]
enum GpuCheck {
    /// Not a start by Steam on Auto, or no card to try.
    Off,
    /// On the card, until the page says it drew (gpu_drew).
    Trying,
    /// On the processor: the card didn't draw the window the last time this version tried.
    FellBack,
}

#[cfg(target_os = "linux")]
static GPU_CHECK_STATE: OnceLock<GpuCheck> = OnceLock::new();

#[cfg(target_os = "linux")]
fn gpu_check_state() -> GpuCheck {
    GPU_CHECK_STATE.get().copied().unwrap_or(GpuCheck::Off)
}

/// Auto, started by Steam (Gaming Mode, or a Steam shortcut), on a graphics card WebKit can draw
/// with that isn't NVIDIA's. Those used to draw on the processor, and Big Picture stuttered on
/// every move on a Steam Deck in Gaming Mode; on the card it's smooth there (#761).
#[cfg(any(test, target_os = "linux"))]
fn steam_gpu_trial(mode: &str, gamescope: bool, from_steam: bool, nvidia: bool, hardware: bool) -> bool {
    mode.is_empty() && (gamescope || from_steam) && hardware && !nvidia
}

/// The card was left trying for this version and the page never said it drew: a window that
/// stayed blank, or a page that stopped before its first picture.
#[cfg(any(test, target_os = "linux"))]
fn gpu_check_failed(file: Option<&str>, version: &str) -> bool {
    file.is_some_and(|f| f.trim() == format!("pending {version}"))
}

/// The window is being shown at start: until the page says it drew, this start counts as one the
/// card didn't draw.
#[cfg(target_os = "linux")]
pub fn gpu_check_shown(data: &std::path::Path) {
    if gpu_check_state() == GpuCheck::Trying {
        let _ = std::fs::write(data.join(GPU_CHECK), format!("pending {}", env!("CARGO_PKG_VERSION")));
    }
}

/// The page drew frames on the card: the next start by Steam draws on it again.
#[cfg(target_os = "linux")]
pub fn gpu_drew(data: &std::path::Path) {
    static TOLD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if gpu_check_state() == GpuCheck::Trying && data.join(GPU_CHECK).exists() {
        let _ = std::fs::remove_file(data.join(GPU_CHECK));
        if !TOLD.swap(true, std::sync::atomic::Ordering::Relaxed) {
            crate::trail::note("Graphics: the graphics card draws the window");
        }
    }
}

/// Graphics Mode changed: Auto tries the card again at the next start.
#[cfg(target_os = "linux")]
pub fn forget_gpu_check(data: &std::path::Path) {
    let _ = std::fs::remove_file(data.join(GPU_CHECK));
}

/// How the window draws, for the trail at start.
#[cfg(target_os = "linux")]
pub fn graphics_note() -> Option<&'static str> {
    match gpu_check_state() {
        GpuCheck::Off => None,
        GpuCheck::Trying => Some("Graphics: started by Steam, drawing on the graphics card"),
        GpuCheck::FellBack => Some("Graphics: started by Steam, drawing on the processor: the graphics card didn't draw the window at the last start (Graphics Mode Faster tries it again)"),
    }
}

#[cfg(any(test, target_os = "linux"))]
#[derive(Debug, Default, PartialEq)]
struct GraphicsWorkarounds {
    dmabuf_off: bool,
    compositing_off: bool,
    explicit_sync_off: bool,
}

/// Direct NVIDIA Wayland launches keep acceleration, with the narrower explicit-sync fix.
/// Starts by Steam (Gaming Mode, a Steam shortcut) draw on an AMD or Intel card, unless it didn't
/// draw the last time (`gpu_failed`). Steam with NVIDIA or no render node, NVIDIA on X11, and
/// AppImages without a render node retain their fallback. Faster and Safer remain explicit
/// choices; environment overrides are applied at startup.
#[cfg(any(test, target_os = "linux"))]
#[allow(clippy::too_many_arguments)]
fn graphics_workarounds(mode: &str, gamescope: bool, from_steam: bool, nvidia: bool, wayland: bool, appimage: bool, hardware: bool, gpu_failed: bool) -> GraphicsWorkarounds {
    let steam = gamescope || from_steam;
    let steam_on_cpu = steam && !(steam_gpu_trial(mode, gamescope, from_steam, nvidia, hardware) && !gpu_failed);
    match mode {
        "fast" => GraphicsWorkarounds::default(),
        "safe" => GraphicsWorkarounds { dmabuf_off: true, compositing_off: true, explicit_sync_off: false },
        _ if nvidia && wayland && hardware && !steam => GraphicsWorkarounds {
            explicit_sync_off: true, ..Default::default()
        },
        _ => GraphicsWorkarounds {
            dmabuf_off: steam_on_cpu || nvidia || (appimage && !hardware),
            compositing_off: nvidia && wayland,
            explicit_sync_off: false,
        },
    }
}

/// Whether the web view draws on the processor: WebKit's safe renderer or its compositing is
/// off, or there's no GPU to draw with. Every frame of anything that keeps moving is then painted
/// by the processor at the window's full size; the hero's slow zoom alone kept a whole core busy
/// while the launcher just sat there. The page leaves such things out (body.cpu-draw).
#[cfg(target_os = "linux")]
pub fn draws_on_cpu() -> bool {
    static CPU: OnceLock<bool> = OnceLock::new();
    *CPU.get_or_init(|| draws_on_cpu_from(&|k| std::env::var(k).ok(), has_hardware_rendering()))
}

/// WebKit reads these as on when they're set to anything but "0".
#[cfg(any(test, target_os = "linux"))]
fn draws_on_cpu_from(get: &dyn Fn(&str) -> Option<String>, hardware: bool) -> bool {
    let on = |k: &str| get(k).is_some_and(|v| v != "0");
    !hardware || on("WEBKIT_DISABLE_DMABUF_RENDERER") || on("WEBKIT_DISABLE_COMPOSITING_MODE")
}

/// Whether the web view can play a sound. It plays through GStreamer, and without its appsink
/// plugin the web view stops the moment a sound starts. Without the others (SOUND_PLUGINS)
/// it plays nothing. An AppImage (run as one or unpacked)
/// carries its own GStreamer, and the PC's plugins, built for another version, can't load into
/// it: it plays with the plugins it carries (bundleMediaFramework in tauri.conf.json) or not at
/// all. Installed any other way, the launcher uses the PC's GStreamer and the PC's plugins.
#[cfg(target_os = "linux")]
pub fn sound_works() -> bool {
    static WORKS: OnceLock<bool> = OnceLock::new();
    *WORKS.get_or_init(sound_check)
}

#[cfg(target_os = "linux")]
fn sound_check() -> bool {
    let appdir = std::env::var_os("APPDIR").filter(|d| !d.is_empty()).map(std::path::PathBuf::from);
    let unpacked = || std::env::current_exe().ok().and_then(|exe| appimage_root(&exe));
    if let Some(root) = appdir.or_else(unpacked) {
        return plays_sounds(&[own_plugins(&root)]);
    }
    let var = |k: &str| std::env::var(k).unwrap_or_default();
    let mut dirs: Vec<std::path::PathBuf> = ["GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_SYSTEM_PATH", "GST_PLUGIN_PATH_1_0", "GST_PLUGIN_PATH"]
        .iter()
        .flat_map(|k| var(k).split(':').filter(|d| !d.is_empty()).map(std::path::PathBuf::from).collect::<Vec<_>>())
        .collect();
    for d in ["/usr/lib/gstreamer-1.0", "/usr/lib64/gstreamer-1.0", "/usr/lib/x86_64-linux-gnu/gstreamer-1.0", "/usr/lib/aarch64-linux-gnu/gstreamer-1.0", "/usr/local/lib/gstreamer-1.0"] {
        dirs.push(d.into());
    }
    plays_sounds(&dirs)
}

/// Where the AppImage the launcher sits in was unpacked: <root>/usr/bin/<launcher> beside its own
/// usr/lib/libgstreamer-1.0.so.0, or with an AppRun at <root>. None for an ordinary install.
#[cfg(any(test, target_os = "linux"))]
fn appimage_root(exe: &std::path::Path) -> Option<std::path::PathBuf> {
    let root = exe.parent().filter(|b| b.ends_with("usr/bin")).and_then(|b| b.parent()).and_then(|u| u.parent())?;
    // /usr/bin itself is an ordinary install: on Arch and others the PC's own GStreamer is in /usr/lib.
    root.parent()?;
    let bundled = root.join("AppRun").exists() || root.join("usr/lib/libgstreamer-1.0.so.0").exists();
    bundled.then(|| root.to_path_buf())
}

/// The plugins an AppImage carries for its own GStreamer, where its AppRun and GStreamer hook point.
#[cfg(any(test, target_os = "linux"))]
fn own_plugins(root: &std::path::Path) -> std::path::PathBuf {
    root.join("usr/lib/gstreamer-1.0")
}

#[cfg(any(test, target_os = "linux"))]
fn plays_sounds(dirs: &[std::path::PathBuf]) -> bool {
    SOUND_PLUGINS.iter().all(|plugin| dirs.iter().any(|d| d.join(plugin).is_file()))
}

/// What the launcher's sounds need, one or two from each package they come in: appsink and Opus
/// from GStreamer's base plugins, WebM and the way to the speakers from its good ones. The whole
/// list an AppImage has to carry is in tools/check-appimage-sound.sh.
#[cfg(any(test, target_os = "linux"))]
const SOUND_PLUGINS: [&str; 4] = ["libgstapp.so", "libgstopus.so", "libgstmatroska.so", "libgstautodetect.so"];

/// A DRM render node means WebKit can draw through the GPU's DMA-BUF path. Without one (a VM,
/// a remote display, software rendering) the default renderer has nothing to bind to. A node
/// that can't be opened (a sandbox, a strict permission) is no use either.
#[cfg(target_os = "linux")]
fn has_hardware_rendering() -> bool {
    let software = |k: &str, bad: &[&str]| std::env::var(k).map(|v| bad.contains(&v.as_str())).unwrap_or(false);
    if software("LIBGL_ALWAYS_SOFTWARE", &["1", "true", "yes"]) || software("GALLIUM_DRIVER", &["llvmpipe", "softpipe", "swrast"]) {
        return false;
    }
    std::fs::read_dir("/dev/dri")
        .map(|dir| {
            dir.flatten().any(|e| {
                let name = e.file_name();
                name.to_string_lossy().starts_with("renderD") && std::fs::OpenOptions::new().read(true).write(true).open(e.path()).is_ok()
            })
        })
        .unwrap_or(false)
}

/// The entries of a preload list that are Steam's own (its overlay), space-separated.
pub fn steam_only(list: &str, keep: &[&str]) -> String {
    list.split([' ', ':']).filter(|e| !e.is_empty() && keep.iter().any(|d| e.contains(d))).collect::<Vec<_>>().join(" ")
}

/// Only Steam's launch identity and saved overlay cross the single-instance handoff. Library
/// paths, preload lists and unrelated variables still come from the receiving launcher's cleanup.
pub type SteamLaunch = std::collections::BTreeMap<String, String>;
const STEAM_VARS: [&str; 8] = [
    "RL_STEAM_OVERLAY", "SteamAppId", "SteamGameId", "SteamOverlayGameId", "SteamClientLaunch",
    "SteamEnv", "STEAM_COMPAT_CLIENT_INSTALL_PATH", "ENABLE_VK_LAYER_VALVE_steam_overlay_1",
];
const STEAM_ARG: &str = "--steam-launch=";

fn steam_launch_from(get: &dyn Fn(&str) -> Option<String>) -> Option<SteamLaunch> {
    let launch: SteamLaunch = STEAM_VARS.iter().filter_map(|k| {
        get(k).filter(|v| !v.is_empty() && !v.contains('\0')).map(|v| (k.to_string(), v))
    }).collect();
    // A graphics override alone doesn't make this a Steam shortcut.
    STEAM_VARS[..6].iter().any(|k| launch.contains_key(*k)).then_some(launch)
}

/// Started by Steam (a Steam shortcut), going by Steam's launch variables.
pub fn from_steam(get: &dyn Fn(&str) -> Option<String>) -> bool {
    steam_launch_from(get).is_some()
}

pub fn steam_launch_from_args(args: &[String]) -> Option<SteamLaunch> {
    if !args.iter().any(|a| a == "--handoff") {
        return None;
    }
    let payload = args.iter().find_map(|a| a.strip_prefix(STEAM_ARG))?;
    if payload.len() > 32768 {
        return None;
    }
    let values: SteamLaunch = serde_json::from_str(payload).ok()?;
    steam_launch_from(&|k| values.get(k).cloned())
}

/// The copy making a Steam shortcut hands its environment to the existing launcher as well as
/// its game ID. The receiving process may have been opened from the desktop, outside Steam.
pub fn play_handoff_args(args: &[String], get: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    let mut rest: Vec<String> = args.iter().skip(1).filter(|a| !a.starts_with(STEAM_ARG)).cloned().collect();
    rest.push("--handoff".into());
    if let Some(payload) = steam_launch_from(get).and_then(|s| serde_json::to_string(&s).ok()).filter(|s| s.len() <= 32768) {
        rest.push(format!("{STEAM_ARG}{payload}"));
    }
    rest
}

/// A game started from a Steam shortcut gets Steam's identity and overlay back (the launcher
/// itself runs without the overlay). A handed-off context applies to this child only.
#[cfg(any(target_os = "linux", all(test, unix)))]
pub fn steam_overlay_for_game(c: &mut tokio::process::Command, launch: Option<&SteamLaunch>) {
    if let Some(launch) = launch {
        for k in &STEAM_VARS[1..] {
            match launch.get(*k) {
                Some(v) => c.env(k, v),
                None => c.env_remove(k),
            };
        }
    }
    let inherited = || std::env::var("RL_STEAM_OVERLAY").ok();
    let Some(overlay) = launch.map(|s| s.get("RL_STEAM_OVERLAY").cloned()).unwrap_or_else(inherited).filter(|o| !o.trim().is_empty()) else { return };
    // Only the overlay's own files, and only ones that are there.
    let ok: Vec<&str> = overlay.split(' ').filter(|e| {
        let p = std::path::Path::new(e);
        p.is_absolute() && p.file_name().is_some_and(|n| n == "gameoverlayrenderer.so") && !e.contains("..") && p.is_file()
    }).collect();
    if ok.is_empty() {
        return;
    }
    // Respect the command's cleaned preload list, including an explicit removal. Reading the
    // launcher's original value here would put AppImage libraries back into the game.
    let cur = c.as_std().get_envs().find(|(k, _)| *k == "LD_PRELOAD")
        .map(|(_, v)| v.map(|s| s.to_string_lossy().into_owned()).unwrap_or_default())
        .unwrap_or_else(|| std::env::var("LD_PRELOAD").unwrap_or_default());
    let mut list: Vec<String> = cur.split([' ', ':']).filter(|e| !e.is_empty()).map(str::to_string).collect();
    for e in ok {
        if !list.iter().any(|x| x == e) {
            list.push(e.to_string());
        }
    }
    c.env("LD_PRELOAD", list.join(" "));
    let layer = launch.map(|s| s.get("ENABLE_VK_LAYER_VALVE_steam_overlay_1").cloned())
        .unwrap_or_else(|| std::env::var("ENABLE_VK_LAYER_VALVE_steam_overlay_1").ok());
    if layer.is_none() {
        c.env("ENABLE_VK_LAYER_VALVE_steam_overlay_1", "1");
    }
}

/// A list of paths (or preloads) without Steam's own entries.
pub fn steam_free(list: &str, sep: char, drop: &[&str]) -> String {
    let sep_s = sep.to_string();
    list.split([sep, if sep == ' ' { ':' } else { sep }]).filter(|e| !e.is_empty() && !drop.iter().any(|d| e.contains(d))).collect::<Vec<_>>().join(&sep_s)
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_headless_wayland_session_goes_through_xwayland() {
        assert!(super::headless_wayland(true, "headless", true, false));
        assert!(super::headless_wayland(true, "headless,libinput", true, false));
        assert!(!super::headless_wayland(true, "drm,libinput", true, false));
        assert!(!super::headless_wayland(true, "headless", false, false));
        assert!(!super::headless_wayland(true, "headless", true, true));
        assert!(!super::headless_wayland(false, "headless", true, false));
    }

    #[test]
    fn steam_shortcut_handoff_carries_its_launch_environment() {
        let env = HashMap::from([
            ("RL_STEAM_OVERLAY", "/steam/ubuntu12_64/gameoverlayrenderer.so"),
            ("SteamAppId", "123"),
            ("SteamGameId", "456"),
            ("SteamOverlayGameId", "456"),
            ("ENABLE_VK_LAYER_VALVE_steam_overlay_1", "0"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_launcher/usr/lib"),
            ("HOME", "/private/home"),
        ]);
        let args = ["launcher", "--play", "metroidprime2port"].map(str::to_string);
        let forwarded = play_handoff_args(&args, &|k| env.get(k).map(|s| s.to_string()));
        assert_eq!(&forwarded[..3], ["--play", "metroidprime2port", "--handoff"]);
        let payload = forwarded.iter().find_map(|a| a.strip_prefix("--steam-launch="))
            .expect("the existing launcher needs the Steam shortcut's environment");
        let values: serde_json::Value = serde_json::from_str(payload).unwrap();
        assert_eq!(values["RL_STEAM_OVERLAY"], "/steam/ubuntu12_64/gameoverlayrenderer.so");
        assert_eq!(values["SteamAppId"], "123");
        assert_eq!(values["SteamGameId"], "456");
        assert_eq!(values["SteamOverlayGameId"], "456");
        assert_eq!(values["ENABLE_VK_LAYER_VALVE_steam_overlay_1"], "0");
        assert!(values.get("HOME").is_none());
        assert!(values.get("LD_LIBRARY_PATH").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn handed_off_steam_environment_applies_only_to_its_game() {
        let root = std::env::temp_dir().join(format!("rl-steam-handoff-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let overlay = root.join("gameoverlayrenderer.so");
        std::fs::write(&overlay, b"").unwrap();
        let args = vec!["--play".into(), "metroidprime2port".into(), "--handoff".into(), format!("--steam-launch={}", serde_json::json!({
            "RL_STEAM_OVERLAY": overlay,
            "SteamAppId": "123",
            "SteamGameId": "456",
            "ENABLE_VK_LAYER_VALVE_steam_overlay_1": "0",
            "HOME": "/unwanted",
            "LD_LIBRARY_PATH": "/unwanted/lib",
        }))];
        let launch = steam_launch_from_args(&args).expect("Steam context must survive a single-instance handoff");
        let mut game = tokio::process::Command::new("game");
        game.env("LD_PRELOAD", "/user/libextra.so").env("SteamAppId", "old").env("SteamOverlayGameId", "old");
        steam_overlay_for_game(&mut game, Some(&launch));
        let env: HashMap<_, _> = game.as_std().get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|s| s.to_string_lossy().into_owned()))).collect();
        assert_eq!(env["LD_PRELOAD"], Some(format!("/user/libextra.so {}", overlay.display())));
        assert_eq!(env["SteamAppId"].as_deref(), Some("123"));
        assert_eq!(env["SteamGameId"].as_deref(), Some("456"));
        assert_eq!(env["SteamOverlayGameId"], None);
        assert_eq!(env["ENABLE_VK_LAYER_VALVE_steam_overlay_1"].as_deref(), Some("0"));
        assert!(!env.contains_key("HOME"));
        assert!(!env.contains_key("LD_LIBRARY_PATH"));
        assert!(!launch.contains_key("HOME"));
        assert!(!launch.contains_key("LD_LIBRARY_PATH"));
        // An explicit cleanup stays removed; only the verified overlay is added back, once.
        let mut default_layer = launch.clone();
        default_layer.remove("ENABLE_VK_LAYER_VALVE_steam_overlay_1");
        let mut clean = tokio::process::Command::new("game");
        clean.env_remove("LD_PRELOAD");
        steam_overlay_for_game(&mut clean, Some(&default_layer));
        steam_overlay_for_game(&mut clean, Some(&default_layer));
        let env: HashMap<_, _> = clean.as_std().get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|s| s.to_string_lossy().into_owned()))).collect();
        assert_eq!(env["LD_PRELOAD"].as_deref(), overlay.to_str());
        assert_eq!(env["ENABLE_VK_LAYER_VALVE_steam_overlay_1"].as_deref(), Some("1"));
        // A later desktop start has no inherited context from the previous shortcut.
        let desktop = play_handoff_args(&["launcher".into(), "--play".into(), "another".into()], &|_| None);
        assert!(steam_launch_from_args(&desktop).is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn invalid_steam_handoffs_do_not_change_the_launch() {
        for args in [
            vec![r#"--steam-launch={"SteamGameId":"123"}"#.to_string()],
            vec!["--handoff".into(), "--steam-launch=not-json".into()],
            vec!["--handoff".into(), r#"--steam-launch={"HOME":"/unwanted"}"#.into()],
            vec!["--handoff".into(), r#"--steam-launch={"SteamGameId":"bad\u0000id"}"#.into()],
        ] {
            assert!(steam_launch_from_args(&args).is_none(), "{args:?}");
        }
    }

    #[test]
    fn steam_entries_are_taken_out() {
        assert_eq!(super::steam_free("/tmp/.mount_x/usr/lib:/home/deck/.steam/root/ubuntu12_32/steam-runtime/lib:/usr/lib", ':', &["steam-runtime", "ubuntu12_32"]), "/tmp/.mount_x/usr/lib:/usr/lib");
        assert_eq!(super::steam_free("/home/deck/.local/share/Steam/ubuntu12_64/gameoverlayrenderer.so", ' ', &["gameoverlayrenderer"]), "");
        // Steam's overlay, kept aside for the game.
        assert_eq!(super::steam_only("/s/ubuntu12_32/gameoverlayrenderer.so:/s/ubuntu12_64/gameoverlayrenderer.so /x/libother.so", &["gameoverlayrenderer"]), "/s/ubuntu12_32/gameoverlayrenderer.so /s/ubuntu12_64/gameoverlayrenderer.so");
        assert_eq!(super::steam_free("/usr/lib", ':', &["steam-runtime"]), "/usr/lib");
    }
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn auto_keeps_acceleration_on_direct_nvidia_wayland_launches() {
        let accelerated = GraphicsWorkarounds { explicit_sync_off: true, ..Default::default() };
        for appimage in [false, true] {
            assert_eq!(graphics_workarounds("", false, false, true, true, appimage, true, false), accelerated);
        }
        // NVIDIA under Steam/Gamescope and a missing render node retain the old fallback, even on Wayland.
        let fallback = GraphicsWorkarounds { dmabuf_off: true, compositing_off: true, explicit_sync_off: false };
        assert_eq!(graphics_workarounds("", true, false, true, true, false, true, false), fallback);
        assert_eq!(graphics_workarounds("", false, true, true, true, false, true, false), fallback);
        assert_eq!(graphics_workarounds("", false, false, true, true, false, false, false), fallback);
    }

    #[test]
    fn explicit_graphics_modes_override_platform_detection() {
        for nvidia in [false, true] {
            for wayland in [false, true] {
                for steam in [false, true] {
                    assert_eq!(graphics_workarounds("fast", steam, steam, nvidia, wayland, true, true, false), GraphicsWorkarounds::default());
                    assert_eq!(graphics_workarounds("safe", steam, steam, nvidia, wayland, true, true, false), GraphicsWorkarounds {
                        dmabuf_off: true, compositing_off: true, explicit_sync_off: false,
                    });
                }
            }
        }
    }

    #[test]
    fn webkits_processes_start_with_the_allocator_threshold_fixed() {
        assert!(web_allocator(false).contains(&("GLIBC_TUNABLES", "glibc.malloc.mmap_threshold=131072")));
    }

    #[test]
    fn the_players_own_allocator_settings_win() {
        assert!(web_allocator(true).is_empty());
    }

    #[test]
    fn games_do_not_inherit_the_launchers_allocator_setting() {
        let env: HashMap<&str, &str> = web_allocator(false).iter().copied().collect();
        let changes = changes_from(&|k| env.get(k).map(|s| s.to_string()));
        assert!(changes.contains(&(OWN_TUNABLES, None)));
        assert!(changes.contains(&("GLIBC_TUNABLES", None)));
    }

    #[test]
    fn games_keep_the_players_own_allocator_settings() {
        assert!(changes_from(&|k| (k == "GLIBC_TUNABLES").then(|| "glibc.malloc.arena_max=1".to_string())).is_empty());
    }

    #[test]
    fn games_do_not_inherit_the_launchers_nvidia_sync_workaround() {
        let env = HashMap::from([(OWN_NV_SYNC, "1"), ("__NV_DISABLE_EXPLICIT_SYNC", "1")]);
        let changes = changes_from(&|k| env.get(k).map(|s| s.to_string()));
        assert!(changes.contains(&(OWN_NV_SYNC, None)));
        assert!(changes.contains(&("__NV_DISABLE_EXPLICIT_SYNC", None)));
        // An explicit player setting, without our marker, belongs to the game's environment.
        for value in ["0", "1"] {
            assert!(changes_from(&|k| (k == "__NV_DISABLE_EXPLICIT_SYNC").then(|| value.to_string())).is_empty());
        }
    }

    #[test]
    fn the_safe_renderer_draws_on_the_processor() {
        let env = HashMap::from([("WEBKIT_DISABLE_DMABUF_RENDERER", "1")]);
        assert!(draws_on_cpu_from(&|k| env.get(k).map(|v| v.to_string()), true));
    }

    #[test]
    fn compositing_off_draws_on_the_processor() {
        let env = HashMap::from([("WEBKIT_DISABLE_COMPOSITING_MODE", "1")]);
        assert!(draws_on_cpu_from(&|k| env.get(k).map(|v| v.to_string()), true));
    }

    #[test]
    fn no_render_node_draws_on_the_processor() {
        assert!(draws_on_cpu_from(&|_| None, false));
    }

    #[test]
    fn the_default_renderer_on_a_gpu_draws_on_the_gpu() {
        assert!(!draws_on_cpu_from(&|_| None, true));
    }

    #[test]
    fn a_variable_set_to_zero_leaves_the_gpu_on() {
        let env = HashMap::from([("WEBKIT_DISABLE_DMABUF_RENDERER", "0"), ("WEBKIT_DISABLE_COMPOSITING_MODE", "0")]);
        assert!(!draws_on_cpu_from(&|k| env.get(k).map(|v| v.to_string()), true));
    }

    #[test]
    fn an_unpacked_appimage_is_found_by_where_the_launcher_sits() {
        let d = std::env::temp_dir().join(format!("rl-gst-root-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let root = d.join("squashfs-root");
        std::fs::create_dir_all(root.join("usr/bin")).unwrap();
        std::fs::create_dir_all(root.join("usr/lib")).unwrap();
        let exe = root.join("usr/bin/recomp-launcher");
        assert_eq!(appimage_root(&exe), None);
        std::fs::write(root.join("usr/lib/libgstreamer-1.0.so.0"), b"").unwrap();
        assert_eq!(appimage_root(&exe), Some(root.clone()));
        // An ordinary install in /usr/bin isn't one.
        assert_eq!(appimage_root(std::path::Path::new("/usr/bin/recomp-launcher")), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_appimage_plays_sound_with_the_plugins_it_carries() {
        let d = std::env::temp_dir().join(format!("rl-gst-own-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let root = d.join("squashfs-root");
        std::fs::create_dir_all(own_plugins(&root)).unwrap();
        // Its plugins folder without them: no sound, whatever the PC has.
        assert!(!plays_sounds(&[own_plugins(&root)]));
        put_plugins(&own_plugins(&root), &SOUND_PLUGINS);
        assert!(plays_sounds(&[own_plugins(&root)]));
        assert_eq!(own_plugins(&root), root.join("usr/lib/gstreamer-1.0"));
        let _ = std::fs::remove_dir_all(&d);
    }

    fn put_plugins(dir: &std::path::Path, names: &[&str]) {
        std::fs::create_dir_all(dir).unwrap();
        for name in names {
            std::fs::write(dir.join(name), b"").unwrap();
        }
    }

    #[test]
    fn sounds_need_the_good_plugins_as_well_as_the_base_ones() {
        let d = std::env::temp_dir().join(format!("rl-gst-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let (base, good) = (d.join("base"), d.join("good"));
        put_plugins(&base, &["libgstapp.so", "libgstopus.so"]);
        assert!(!plays_sounds(&[base.clone(), good.clone()]));
        // On NixOS each package has a folder of its own.
        put_plugins(&good, &["libgstmatroska.so", "libgstautodetect.so"]);
        assert!(plays_sounds(&[base, good]));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn auto_keeps_appimages_on_the_fast_path_when_a_gpu_is_there() {
        // AMD/Intel desktop AppImage: the default renderer is fine and much cheaper.
        assert_eq!(graphics_workarounds("", false, false, false, false, true, true, false), GraphicsWorkarounds::default());
        assert_eq!(graphics_workarounds("", false, false, false, true, true, true, false), GraphicsWorkarounds::default());
        // No render node (a VM, a remote display, software rendering): keep the safe renderer.
        let fallback = GraphicsWorkarounds { dmabuf_off: true, ..Default::default() };
        assert_eq!(graphics_workarounds("", false, false, false, false, true, false, false), fallback);
        // NVIDIA X11 keeps its existing transport workaround.
        assert_eq!(graphics_workarounds("", false, false, true, false, true, true, false), fallback);
    }

    #[test]
    fn steam_starts_draw_on_an_amd_or_intel_card() {
        // Gaming Mode on a Steam Deck, and a Steam shortcut on the desktop, as an AppImage or not (#761).
        for appimage in [false, true] {
            assert_eq!(graphics_workarounds("", true, false, false, false, appimage, true, false), GraphicsWorkarounds::default());
            assert_eq!(graphics_workarounds("", false, true, false, false, appimage, true, false), GraphicsWorkarounds::default());
            assert_eq!(graphics_workarounds("", true, true, false, true, appimage, true, false), GraphicsWorkarounds::default());
        }
        assert!(steam_gpu_trial("", true, false, false, true));
        assert!(steam_gpu_trial("", false, true, false, true));
    }

    #[test]
    fn steam_starts_stay_on_the_processor_where_the_card_cant_or_didnt_draw() {
        let cpu = GraphicsWorkarounds { dmabuf_off: true, ..Default::default() };
        // The card didn't draw the window the last time this version tried.
        assert_eq!(graphics_workarounds("", true, false, false, false, true, true, true), cpu);
        assert_eq!(graphics_workarounds("", false, true, false, false, false, true, true), cpu);
        // No render node.
        assert_eq!(graphics_workarounds("", true, false, false, false, false, false, false), cpu);
        assert!(!steam_gpu_trial("", true, false, false, false));
        // NVIDIA, on X11 or Wayland.
        assert_eq!(graphics_workarounds("", true, false, true, false, false, true, false), cpu);
        assert_eq!(graphics_workarounds("", true, false, true, true, false, true, false), GraphicsWorkarounds { dmabuf_off: true, compositing_off: true, explicit_sync_off: false });
        assert!(!steam_gpu_trial("", true, true, true, true));
        // A start that isn't Steam's is no trial, and a mode the player picked is theirs.
        assert!(!steam_gpu_trial("", false, false, false, true));
        assert!(!steam_gpu_trial("fast", true, false, false, true));
        assert!(!steam_gpu_trial("safe", true, false, false, true));
    }

    #[test]
    fn only_a_pending_check_of_this_version_falls_back() {
        assert!(gpu_check_failed(Some("pending 0.95.0-beta.2"), "0.95.0-beta.2"));
        assert!(gpu_check_failed(Some("pending 0.95.0-beta.2\n"), "0.95.0-beta.2"));
        // A new version tries the card again.
        assert!(!gpu_check_failed(Some("pending 0.95.0-beta.1"), "0.95.0-beta.2"));
        assert!(!gpu_check_failed(None, "0.95.0-beta.2"));
        assert!(!gpu_check_failed(Some(""), "0.95.0-beta.2"));
    }

    #[test]
    fn appimage_folders_are_taken_out() {
        let env: HashMap<&str, &str> = HashMap::from([
            ("APPDIR", "/tmp/.mount_RecompgbHmdl"),
            ("APPIMAGE", "/home/a/RecompLauncher.AppImage"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_RecompgbHmdl/usr/lib:/tmp/.mount_RecompgbHmdl/usr/lib/x86_64-linux-gnu"),
            ("PATH", "/tmp/.mount_RecompgbHmdl/usr/bin:/usr/bin:/bin"),
            ("XDG_DATA_DIRS", "/usr/share"),
            ("PYTHONHOME", "/tmp/.mount_RecompgbHmdl/usr"),
        ]);
        let c = changes_from(&|k| env.get(k).map(|s| s.to_string()));
        let get = |k: &str| c.iter().find(|(n, _)| *n == k).map(|(_, v)| v.clone());
        assert_eq!(get("LD_LIBRARY_PATH"), Some(None));
        assert_eq!(get("PATH"), Some(Some(OsString::from("/usr/bin:/bin"))));
        assert_eq!(get("APPDIR"), Some(None));
        assert_eq!(get("PYTHONHOME"), Some(None));
        assert_eq!(get("XDG_DATA_DIRS"), None); // nothing of the AppImage's in it
        // Not an AppImage: nothing changes.
        assert!(changes_from(&|k| if k == "PATH" { Some("/usr/bin".into()) } else { None }).is_empty());
    }

    #[test]
    fn a_game_never_gets_the_appimages_own_gstreamer_helpers() {
        let env: HashMap<&str, &str> = HashMap::from([
            ("APPDIR", "/tmp/.mount_RecompgbHmdl"),
            ("APPIMAGE", "/home/a/RecompLauncher.AppImage"),
            ("GST_PLUGIN_SYSTEM_PATH_1_0", "/tmp/.mount_RecompgbHmdl/usr/lib/gstreamer-1.0:"),
            ("GST_PLUGIN_PATH_1_0", "/tmp/.mount_RecompgbHmdl/usr/lib/gstreamer-1.0"),
            ("GST_PLUGIN_SCANNER_1_0", "/tmp/.mount_RecompgbHmdl/usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner"),
            ("GST_PTP_HELPER_1_0", "/tmp/.mount_RecompgbHmdl/usr/lib/gstreamer1.0/gstreamer-1.0/gst-ptp-helper"),
        ]);
        let c = changes_from(&|k| env.get(k).map(|s| s.to_string()));
        for k in ["GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_PATH_1_0", "GST_PLUGIN_SCANNER_1_0", "GST_PTP_HELPER_1_0"] {
            assert!(c.contains(&(k, None)), "{k}");
        }
    }

    #[test]
    fn a_gstreamer_helper_the_player_set_reaches_a_game() {
        let theirs: HashMap<&str, &str> = HashMap::from([("APPIMAGE", "/home/a/RecompLauncher.AppImage"), ("GST_PLUGIN_SCANNER_1_0", "/opt/gst/libexec/gst-plugin-scanner")]);
        let c = changes_from(&|k| theirs.get(k).map(|s| s.to_string()));
        assert!(!c.iter().any(|(k, _)| *k == "GST_PLUGIN_SCANNER_1_0"));
    }

    #[test]
    fn the_theme_and_python_setting_the_launchers_appimage_forces_never_reach_a_game() {
        let forced: HashMap<&str, &str> = HashMap::from([("APPIMAGE", "/home/a/RecompLauncher.AppImage"), ("GTK_THEME", "Adwaita:dark"), ("PYTHONDONTWRITEBYTECODE", "1")]);
        let c = changes_from(&|k| forced.get(k).map(|s| s.to_string()));
        assert!(c.contains(&("GTK_THEME", None)));
        assert!(c.contains(&("PYTHONDONTWRITEBYTECODE", None)));
    }

    #[test]
    fn a_theme_the_player_set_reaches_a_game() {
        let theirs: HashMap<&str, &str> = HashMap::from([("APPIMAGE", "/home/a/RecompLauncher.AppImage"), ("GTK_THEME", "Breeze-Dark")]);
        let c = changes_from(&|k| theirs.get(k).map(|s| s.to_string()));
        assert!(!c.iter().any(|(k, _)| *k == "GTK_THEME"));
        // Not run as an AppImage, the launcher's own theme setting is the player's too.
        let native: HashMap<&str, &str> = HashMap::from([("GTK_THEME", "Adwaita:dark")]);
        assert!(changes_from(&|k| native.get(k).map(|s| s.to_string())).is_empty());
    }

    #[test]
    fn clean_keeps_variables_set_explicitly_on_the_command() {
        let mut c = std::process::Command::new("proton");
        c.env("LD_LIBRARY_PATH", "/data/proton/sdl-libs/x86_64");
        let list = vec![("LD_LIBRARY_PATH", None), ("APPDIR", None)];
        super::apply_changes(&mut c, &list);
        let envs: HashMap<_, _> = c.get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|s| s.to_string_lossy().into_owned()))).collect();
        assert_eq!(envs.get("LD_LIBRARY_PATH"), Some(&Some("/data/proton/sdl-libs/x86_64".to_string())));
        assert_eq!(envs.get("APPDIR"), Some(&None));
    }
}

/// Whether this Linux has FUSE 2 (libfuse.so.2), which most AppImages need to mount themselves.
/// Only the launcher's own AppImage asks now (its update restarts it): games are never run as
/// AppImages (see plain.rs).
#[cfg(target_os = "linux")]
pub fn has_fuse2() -> bool {
    let dirs = ["/usr/lib", "/usr/lib64", "/lib", "/lib64", "/usr/lib/x86_64-linux-gnu", "/lib/x86_64-linux-gnu", "/usr/lib/aarch64-linux-gnu", "/run/host/usr/lib", "/run/host/usr/lib64"];
    dirs.iter().any(|d| std::path::Path::new(d).join("libfuse.so.2").exists())
}
