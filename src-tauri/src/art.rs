//! Customize: the player's own pictures for a game (cover, background, logo, icon, grid), from
//! SteamGridDB or their own files, framed in the window and kept in the launcher's covers folder.
//!
//! The window frames a picture on a canvas and sends back the finished one. A picture from another
//! place (a file, SteamGridDB) can't be cut on the window's canvas, so it comes through here as a
//! `data:` address. The picture as it came is kept beside the finished one, with how it was framed,
//! so Customize can open it again just as it was left.

use crate::library::{folder_name, now, ArtSet, Installed, Library};
use crate::{App, Error, Res};
use base64::Engine as _;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::State;

pub const KINDS: [&str; 5] = ["cover", "hero", "logo", "icon", "grid"];
const MOST: u64 = 30 * 1024 * 1024;

fn covers(st: &App) -> PathBuf {
    st.dir.join("covers")
}

fn ext_for(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "img",
    }
}

fn mime_of(b: &[u8]) -> &'static str {
    match b {
        [b'B', b'M', ..] => "image/bmp",
        _ => crate::media::mime(b),
    }
}

fn data_url(b: &[u8]) -> String {
    format!("data:{};base64,{}", mime_of(b), base64::engine::general_purpose::STANDARD.encode(b))
}

/// A file in the covers folder (never anything else is deleted).
fn remove_ours(st: &App, p: &Path) {
    if p.starts_with(covers(st)) {
        let _ = std::fs::remove_file(p);
    }
}

/// A game that's gone for good (an added recomp taken out, not installed): its own pictures go too.
pub fn drop_set(st: &App, id: &str) {
    let gone = {
        let mut l = st.lib.lock().unwrap();
        if l.installed.contains_key(id) { None } else { l.arts.remove(id) }
    };
    let Some(a) = gone else { return };
    for f in [&a.cover_file, &a.hero_file, &a.logo_file, &a.icon_file, &a.grid_file].into_iter().flatten() {
        remove_ours(st, f);
    }
    if let Some(f) = &a.icon_file {
        remove_ours(st, &f.with_extension("ico"));
    }
    for e in a.art_edit.values() {
        if let Some(s) = e.get("src").and_then(Value::as_str) {
            remove_ours(st, Path::new(s));
        }
    }
    st.save();
}

/// Where a game's own pictures are kept: on it when it's installed, else beside the Library.
trait Holder {
    fn slot(&mut self, kind: &str) -> Option<&mut Option<PathBuf>>;
    fn edits(&mut self) -> &mut serde_json::Map<String, Value>;
}
macro_rules! holder {
    ($t:ty) => {
        impl Holder for $t {
            fn slot(&mut self, kind: &str) -> Option<&mut Option<PathBuf>> {
                match kind {
                    "cover" => Some(&mut self.cover_file),
                    "hero" => Some(&mut self.hero_file),
                    "logo" => Some(&mut self.logo_file),
                    "icon" => Some(&mut self.icon_file),
                    "grid" => Some(&mut self.grid_file),
                    _ => None,
                }
            }
            fn edits(&mut self) -> &mut serde_json::Map<String, Value> {
                &mut self.art_edit
            }
        }
    };
}
holder!(Installed);
holder!(ArtSet);

/// The game's pictures to change: the installed game's, else its own set (made when it's first
/// needed).
fn holder<'a>(l: &'a mut Library, id: &str) -> &'a mut dyn Holder {
    if l.installed.contains_key(id) {
        l.installed.get_mut(id).unwrap()
    } else {
        l.arts.entry(id.to_string()).or_default()
    }
}

/// What the window keeps for the game after a change: the installed game, or its pictures alone
/// (`art_only`) for one that isn't installed.
fn after(l: &mut Library, id: &str) -> Value {
    if let Some(g) = l.installed.get(id) {
        return serde_json::to_value(g).unwrap_or(Value::Null);
    }
    if l.arts.get(id).map(ArtSet::is_empty).unwrap_or(false) {
        l.arts.remove(id);
    }
    let mut v = serde_json::to_value(l.arts.get(id).cloned().unwrap_or_default()).unwrap_or_else(|_| json!({}));
    v["art_only"] = Value::Bool(true);
    v
}

/// A picture to frame: from the player's file (`path`) or the web (`url`, SteamGridDB's or the
/// site's). Kept in the covers folder as it came; returns { src, data }.
#[tauri::command]
pub async fn art_source(st: State<'_, App>, id: String, kind: String, path: Option<String>, url: Option<String>) -> Res<Value> {
    if !KINDS.contains(&kind.as_str()) {
        return Err(Error::Msg("That isn't a kind of picture.".into()));
    }
    let bytes = match (path.filter(|p| !p.trim().is_empty()), url.filter(|u| !u.trim().is_empty())) {
        (Some(p), _) => {
            let p = PathBuf::from(p);
            if std::fs::metadata(&p).map(|m| m.len() > MOST).unwrap_or(true) {
                return Err(Error::Msg("That picture is too big (30 MB at most).".into()));
            }
            tokio::fs::read(&p).await?
        }
        (None, Some(u)) => {
            if !u.starts_with("https://") {
                return Err(Error::Msg("That picture isn't on a secure address.".into()));
            }
            let r = st.http.get(&u).timeout(std::time::Duration::from_secs(40)).send().await?;
            if !r.status().is_success() {
                return Err(Error::Msg(format!("The picture's site answered {}.", r.status().as_u16())));
            }
            if r.content_length().unwrap_or(0) > MOST {
                return Err(Error::Msg("That picture is too big (30 MB at most).".into()));
            }
            r.bytes().await?.to_vec()
        }
        _ => return Err(Error::Msg("Pick a picture first.".into())),
    };
    let mime = mime_of(&bytes);
    if !mime.starts_with("image/") || mime == "image/svg+xml" {
        return Err(Error::Msg("Pick a picture: PNG, JPG, WebP, GIF or BMP.".into()));
    }
    std::fs::create_dir_all(covers(&st))?;
    let src = covers(&st).join(format!("{}-{kind}-src-{}.{}", folder_name(&id), now(), if mime == "image/bmp" { "bmp" } else { ext_for(mime) }));
    tokio::fs::write(&src, &bytes).await?;
    Ok(json!({ "src": src, "data": data_url(&bytes) }))
}

/// A Grid picture made from the game's own background and logo, for a game with none yet: the
/// background filled to 920x430 with the logo in the middle, as Steam's wide picture is made. Each
/// comes as the window shows it: a web address, a `local:` file of the player's own, or a `data:`
/// address (a picture framed in Customize and not saved yet). Kept like any picture to frame:
/// returns { src, data }.
#[tauri::command]
pub async fn art_made(st: State<'_, App>, id: String, hero: String, logo: Option<String>) -> Res<Value> {
    let hero = picture_at(&st, &hero).await.ok_or_else(|| Error::Msg("It has no background to make one from.".into()))?;
    let logo = match logo.filter(|l| !l.trim().is_empty()) {
        Some(l) => picture_at(&st, &l).await.unwrap_or_default(),
        None => vec![],
    };
    let made = crate::wide_capsule(&hero, &logo).ok_or_else(|| Error::Msg("Its background couldn't be read.".into()))?;
    std::fs::create_dir_all(covers(&st))?;
    let src = covers(&st).join(format!("{}-grid-src-{}.jpg", folder_name(&id), now()));
    tokio::fs::write(&src, &made).await?;
    Ok(json!({ "src": src, "data": data_url(&made) }))
}

/// A picture as the window shows it (see `art_made`). Only the player's own pictures are read from
/// this PC.
async fn picture_at(st: &App, at: &str) -> Option<Vec<u8>> {
    let at = at.trim();
    if let Some(f) = at.strip_prefix("local:") {
        let p = PathBuf::from(f);
        return if p.starts_with(covers(st)) { tokio::fs::read(&p).await.ok() } else { None };
    }
    if let Some(d) = at.strip_prefix("data:") {
        let (_, body) = d.split_once(',')?;
        return base64::engine::general_purpose::STANDARD.decode(body.trim()).ok().filter(|b| !b.is_empty() && b.len() as u64 <= MOST);
    }
    crate::media::get(&st.http, &st.dir.join("cache/img"), at).await.filter(|b| !b.is_empty())
}

/// Big Picture's backdrop from the player's own picture (Settings, Backdrop: Your Picture), copied
/// into the covers folder (the window may only show pictures from there). Returns where it's kept.
#[tauri::command]
pub async fn backdrop_pick(st: State<'_, App>, path: String) -> Res<String> {
    let p = PathBuf::from(path.trim());
    let size = std::fs::metadata(&p).map_err(|_| Error::Msg("That picture isn't there any more.".into()))?.len();
    if size > MOST {
        return Err(Error::Msg("That picture is too big (30 MB at most).".into()));
    }
    let bytes = tokio::fs::read(&p).await?;
    let kept = keep_backdrop(&covers(&st), &bytes, now())?;
    Ok(kept.to_string_lossy().into_owned())
}

/// Keeps a backdrop picture in its own folder under covers, and only the newest one: the picture
/// before it goes. Only pictures (no SVG, which can run script).
fn keep_backdrop(covers: &Path, bytes: &[u8], stamp: u64) -> Res<PathBuf> {
    let mime = mime_of(bytes);
    if !mime.starts_with("image/") || mime == "image/svg+xml" {
        return Err(Error::Msg("Pick a picture: PNG, JPG, WebP, GIF or BMP.".into()));
    }
    let dir = covers.join("backdrop");
    std::fs::create_dir_all(&dir)?;
    let ext = if mime == "image/bmp" { "bmp" } else { ext_for(mime) };
    let file = dir.join(format!("backdrop-{stamp}.{ext}"));
    std::fs::write(&file, bytes)?;
    for old in std::fs::read_dir(&dir)?.flatten().map(|e| e.path()).filter(|q| *q != file) {
        let _ = std::fs::remove_file(old);
    }
    Ok(file)
}

/// What Customize needs to open a picture the player framed before: { src, data, x, y, zoom }.
#[tauri::command]
pub async fn art_open(st: State<'_, App>, id: String, kind: String) -> Res<Value> {
    let edit = {
        let l = st.lib.lock().unwrap();
        l.installed.get(&id).map(|g| &g.art_edit).or_else(|| l.arts.get(&id).map(|a| &a.art_edit)).and_then(|e| e.get(&kind).cloned())
    };
    let Some(mut e) = edit else { return Ok(Value::Null) };
    let src = e.get("src").and_then(Value::as_str).map(PathBuf::from).filter(|p| p.is_file());
    let Some(src) = src else { return Ok(Value::Null) };
    let bytes = tokio::fs::read(&src).await?;
    e["data"] = Value::String(data_url(&bytes));
    Ok(e)
}

/// The finished picture from Customize (`data`, a PNG or JPEG `data:` address), with the picture it
/// was framed from (`src`) and how (`frame`: x, y, zoom). No `data`: back to the usual picture.
#[tauri::command]
pub async fn art_save(st: State<'_, App>, id: String, kind: String, data: Option<String>, src: Option<String>, frame: Option<Value>) -> Res<Value> {
    if !KINDS.contains(&kind.as_str()) {
        return Err(Error::Msg("That isn't a kind of picture.".into()));
    }
    if id.trim().is_empty() || id.len() > 120 || id.contains(['/', '\\']) || id.contains("..") {
        return Err(Error::Msg("That isn't a game.".into()));
    }
    let (old_out, old_src) = {
        let mut l = st.lib.lock().unwrap();
        let g = holder(&mut l, &id);
        let out = g.slot(&kind).and_then(|f| f.clone());
        let src = g.edits().get(&kind).and_then(|e| e.get("src")).and_then(Value::as_str).map(PathBuf::from);
        // Only looked at so far: an empty set made for the look isn't kept (the picture may not come through).
        if l.arts.get(&id).is_some_and(ArtSet::is_empty) {
            l.arts.remove(&id);
        }
        (out, src)
    };
    let new_out = match data.as_deref().filter(|d| !d.is_empty()) {
        Some(d) => {
            let (head, body) = d.split_once(',').ok_or_else(|| Error::Msg("That picture didn't come through.".into()))?;
            let ext = if head.contains("image/png") { "png" } else if head.contains("image/jpeg") { "jpg" } else { return Err(Error::Msg("That picture didn't come through.".into())) };
            let bytes = base64::engine::general_purpose::STANDARD.decode(body.trim()).map_err(|_| Error::Msg("That picture didn't come through.".into()))?;
            if bytes.len() as u64 > MOST {
                return Err(Error::Msg("That picture is too big (30 MB at most).".into()));
            }
            let bytes = if kind == "logo" { trim_logo(&bytes).unwrap_or(bytes) } else { bytes };
            std::fs::create_dir_all(covers(&st))?;
            let stamp = now();
            let file = covers(&st).join(format!("{}-{kind}-{stamp}.{ext}", folder_name(&id)));
            std::fs::write(&file, &bytes)?;
            // An icon as an .ico too: what Windows shortcuts take (a PNG inside, as Windows reads
            // since Vista).
            if kind == "icon" && ext == "png" {
                let _ = std::fs::write(file.with_extension("ico"), ico_from_png(&bytes));
            }
            Some(file)
        }
        None => None,
    };
    let new_src = src.map(PathBuf::from).filter(|p| p.starts_with(covers(&st)) && p.is_file());
    // What isn't used any more goes.
    if let Some(o) = old_out.as_ref().filter(|o| Some(*o) != new_out.as_ref()) {
        remove_ours(&st, o);
        if kind == "icon" {
            remove_ours(&st, &o.with_extension("ico"));
        }
    }
    if let Some(o) = old_src.as_ref().filter(|o| Some(*o) != new_src.as_ref()) {
        remove_ours(&st, o);
    }
    if new_out.is_none() {
        if let Some(s) = new_src.as_ref() {
            remove_ours(&st, s);
        }
    }
    let g = {
        let mut l = st.lib.lock().unwrap();
        let g = holder(&mut l, &id);
        if let Some(f) = g.slot(&kind) {
            *f = new_out.clone();
        }
        match (&new_out, &new_src) {
            (Some(_), Some(s)) => {
                let mut e = json!({ "src": s });
                if let Some(Value::Object(fr)) = frame {
                    for k in ["x", "y", "zoom"] {
                        if let Some(v) = fr.get(k).filter(|v| v.is_number()) {
                            e[k] = v.clone();
                        }
                    }
                }
                g.edits().insert(kind.clone(), e);
            }
            _ => {
                g.edits().remove(&kind);
            }
        }
        after(&mut l, &id)
    };
    st.save();
    Ok(g)
}

/// Below this alpha a pixel counts as see-through: faint glow or noise left in a picture shouldn't
/// keep a margin around a logo.
const CLEAR: u8 = 8;

/// A logo without the see-through margin around it, as a PNG; None when there's none to cut (or
/// it isn't a picture). Customize frames a logo whole in a 2:1 frame, so a wide or tall one comes
/// back with empty bands, and the launcher sizes logos by what the file holds: Big Picture by its
/// height, so the bands made the logo itself small (issue #277).
pub fn trim_logo(bytes: &[u8]) -> Option<Vec<u8>> {
    let img = image::load_from_memory(bytes).ok()?.to_rgba8();
    let (w, h) = img.dimensions();
    let (mut left, mut top, mut right, mut bottom) = (w, h, 0, 0);
    for (x, y, p) in img.enumerate_pixels() {
        if p[3] < CLEAR {
            continue;
        }
        left = left.min(x);
        top = top.min(y);
        right = right.max(x + 1);
        bottom = bottom.max(y + 1);
    }
    // All see-through: nothing to keep, so it's left as it is.
    if right == 0 {
        return None;
    }
    if (left, top, right, bottom) == (0, 0, w, h) {
        return None;
    }
    let cut = image::imageops::crop_imm(&img, left, top, right - left, bottom - top).to_image();
    let mut out = std::io::Cursor::new(Vec::new());
    cut.write_to(&mut out, image::ImageFormat::Png).ok()?;
    Some(out.into_inner())
}

/// Logos saved before the margin was cut (see `trim_logo`): cut now, into a new file so the window
/// doesn't keep showing the old one from its cache. True when one changed.
pub fn trim_saved_logos(dir: &Path, l: &mut Library) -> bool {
    let covers = dir.join("covers");
    let slots = l.installed.values_mut().map(|g| &mut g.logo_file).chain(l.arts.values_mut().map(|a| &mut a.logo_file));
    let mut changed = false;
    for slot in slots {
        changed |= retrim(&covers, slot);
    }
    changed
}

fn retrim(covers: &Path, slot: &mut Option<PathBuf>) -> bool {
    let Some(old) = slot.clone().filter(|p| p.starts_with(covers)) else { return false };
    let Some(cut) = std::fs::read(&old).ok().and_then(|b| trim_logo(&b)) else { return false };
    let new = old.with_extension("trim.png");
    if std::fs::write(&new, cut).is_err() {
        return false;
    }
    let _ = std::fs::remove_file(&old);
    *slot = Some(new);
    true
}

/// An .ico holding one PNG (Windows reads these since Vista).
pub fn ico_from_png(png: &[u8]) -> Vec<u8> {
    // Width and height from the PNG's header (0 in an icon entry means 256).
    let dim = |at: usize| -> u8 {
        let v = png.get(at..at + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0);
        if v >= 256 || v == 0 { 0 } else { v as u8 }
    };
    let (w, h) = (dim(16), dim(20));
    let mut out = Vec::with_capacity(22 + png.len());
    out.extend_from_slice(&[0, 0, 1, 0, 1, 0]);
    out.extend_from_slice(&[w, h, 0, 0, 1, 0, 32, 0]);
    out.extend_from_slice(&(png.len() as u32).to_le_bytes());
    out.extend_from_slice(&22u32.to_le_bytes());
    out.extend_from_slice(png);
    out
}

/// SteamGridDB games matching a name, to pick the right one: [{ id, name, year }].
#[tauri::command]
pub async fn art_search(st: State<'_, App>, term: String, key: String) -> Res<Value> {
    crate::ghinfo::search(&st.http, key.trim(), &term).await.map_err(Error::Msg)
}

/// Every cover, background, logo and icon SteamGridDB has for one of its games.
#[tauri::command]
pub async fn art_for(st: State<'_, App>, sgdb: u64, key: String) -> Res<Value> {
    Ok(crate::ghinfo::art_of(&st.http, key.trim(), sgdb).await)
}

#[cfg(test)]
mod tests {
    #[test]
    fn icons_hold_their_png() {
        // A 1x1 PNG's header: width and height at 16 and 20.
        let mut png = vec![0x89, b'P', b'N', b'G', 13, 10, 26, 10, 0, 0, 0, 13, b'I', b'H', b'D', b'R'];
        png.extend_from_slice(&64u32.to_be_bytes());
        png.extend_from_slice(&64u32.to_be_bytes());
        png.extend_from_slice(&[8, 6, 0, 0, 0]);
        let ico = super::ico_from_png(&png);
        assert_eq!(&ico[..6], &[0, 0, 1, 0, 1, 0]);
        assert_eq!(ico[6], 64);
        assert_eq!(ico[7], 64);
        assert_eq!(u32::from_le_bytes([ico[14], ico[15], ico[16], ico[17]]) as usize, png.len());
        assert_eq!(u32::from_le_bytes([ico[18], ico[19], ico[20], ico[21]]), 22);
        assert_eq!(&ico[22..], &png[..]);
    }

    /// A PNG of w x h, see-through but for an opaque w2 x h2 block at (x, y).
    fn logo(w: u32, h: u32, x: u32, y: u32, w2: u32, h2: u32) -> Vec<u8> {
        let img = image::RgbaImage::from_fn(w, h, |px, py| {
            let inside = px >= x && px < x + w2 && py >= y && py < y + h2;
            image::Rgba([200, 30, 30, if inside { 255 } else { 0 }])
        });
        let mut out = std::io::Cursor::new(Vec::new());
        img.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    fn size(png: &[u8]) -> (u32, u32) {
        image::load_from_memory(png).unwrap().to_rgba8().dimensions()
    }

    #[test]
    fn a_framed_logo_loses_its_see_through_bands() {
        // A wide logo fit in Customize's 1000x500 frame: empty above and below.
        let framed = logo(1000, 500, 0, 180, 1000, 140);
        let cut = super::trim_logo(&framed).unwrap();
        assert_eq!(size(&cut), (1000, 140));
    }

    #[test]
    fn a_logo_with_no_margin_is_left_alone() {
        assert!(super::trim_logo(&logo(40, 20, 0, 0, 40, 20)).is_none());
    }

    #[test]
    fn an_all_clear_picture_is_left_alone() {
        assert!(super::trim_logo(&logo(40, 20, 0, 0, 0, 0)).is_none());
    }

    #[test]
    fn a_backdrop_is_kept_and_replaces_the_one_before() {
        let covers = std::env::temp_dir().join(format!("rl-backdrop-{}", std::process::id())).join("covers");
        let _ = std::fs::remove_dir_all(&covers);
        std::fs::create_dir_all(&covers).unwrap();
        // A game's own picture beside it is never touched.
        std::fs::write(covers.join("backdrop-cover-1.png"), b"x").unwrap();
        let first = super::keep_backdrop(&covers, &logo(8, 4, 0, 0, 8, 4), 1).unwrap();
        assert_eq!(first, covers.join("backdrop").join("backdrop-1.png"));
        assert!(first.is_file());
        let second = super::keep_backdrop(&covers, &logo(8, 4, 0, 0, 8, 4), 2).unwrap();
        assert!(second.is_file());
        assert!(!first.exists());
        assert_eq!(std::fs::read_dir(covers.join("backdrop")).unwrap().count(), 1);
        assert!(covers.join("backdrop-cover-1.png").is_file());
        let _ = std::fs::remove_dir_all(covers.parent().unwrap());
    }

    #[test]
    fn only_a_picture_can_be_a_backdrop() {
        let covers = std::env::temp_dir().join(format!("rl-backdrop-no-{}", std::process::id()));
        assert!(super::keep_backdrop(&covers, b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", 1).is_err());
        assert!(super::keep_backdrop(&covers, b"just text", 1).is_err());
        assert!(!covers.join("backdrop").exists() || std::fs::read_dir(covers.join("backdrop")).unwrap().count() == 0);
        let _ = std::fs::remove_dir_all(&covers);
    }

    #[test]
    fn a_saved_logo_is_cut_into_a_new_file() {
        let dir = std::env::temp_dir().join(format!("rl-art-trim-{}", std::process::id()));
        let covers = dir.join("covers");
        std::fs::create_dir_all(&covers).unwrap();
        let old = covers.join("x-logo-1.png");
        std::fs::write(&old, logo(100, 50, 10, 20, 80, 10)).unwrap();
        let mut l = crate::library::Library::default();
        l.arts.entry("x".into()).or_default().logo_file = Some(old.clone());

        assert!(super::trim_saved_logos(&dir, &mut l));
        let new = l.arts["x"].logo_file.clone().unwrap();
        assert_ne!(new, old);
        assert!(!old.exists());
        assert_eq!(size(&std::fs::read(&new).unwrap()), (80, 10));
        // Already cut: nothing more to do.
        assert!(!super::trim_saved_logos(&dir, &mut l));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
