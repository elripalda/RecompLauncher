//! Pictures: covers and banners kept on disk (so they show at once, and offline), and copying a
//! screenshot to the clipboard.
//!
//! The window asks for a picture as rlimg://<the picture's web address>; the first time, it's
//! downloaded and kept in the app's cache folder, after that it comes from there.

use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub fn cache_file(dir: &Path, url: &str) -> PathBuf {
    dir.join(hex::encode(Sha256::digest(url.as_bytes()))[..32].to_string())
}

pub fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn mime(bytes: &[u8]) -> &'static str {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xFF, 0xD8, ..] => "image/jpeg",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        [b'G', b'I', b'F', ..] => "image/gif",
        _ if bytes.starts_with(b"<svg") || bytes.starts_with(b"<?xml") => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

/// A picture on recompstore.com at the same place on the launcher's own site.
fn twin(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://recompstore.com/").or_else(|| url.strip_prefix("https://www.recompstore.com/"))?;
    Some(format!("{}/{rest}", crate::net::base()))
}

/// A background or cover in full: a photo straight in the site's /media folder. Smaller copies come
/// from thumb.php, players' pictures and achievement icons have folders of their own, and logos and
/// icons are see-through, which a JPEG can't be.
fn full_size(url: &str) -> bool {
    let path = reqwest::Url::parse(url).map(|u| u.path().to_ascii_lowercase()).unwrap_or_default();
    let Some(name) = path.strip_prefix("/media/") else { return false };
    !name.contains('/') && (name.ends_with(".jpg") || name.ends_with(".jpeg"))
}

/// The picture, from the cache or the web (then kept).
pub async fn get(http: &reqwest::Client, dir: &Path, url: &str) -> Option<Vec<u8>> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return None;
    }
    let file = cache_file(dir, url);
    if let Ok(b) = tokio::fs::read(&file).await {
        return Some(b);
    }
    // A few at a time: a page of covers asked for all at once can meet the site's limit.
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(6);
    // At most half of those full-size: Home asks for every background it may show later before the
    // covers in view, and six backgrounds at once kept the covers waiting. This place is taken
    // first, so a background that has to wait doesn't hold one a cover could use.
    static FULL_SIZE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
    let _full_size = if full_size(url) { Some(FULL_SIZE.acquire().await.ok()?) } else { None };
    let _slot = SLOTS.acquire().await.ok()?;
    // Fetched by another request while this one waited.
    if let Ok(b) = tokio::fs::read(&file).await {
        return Some(b);
    }
    // A site that's resting after trouble isn't asked: the picture shows next time.
    let ask = |u: String| async move { crate::net::send_picture(http.get(&u).timeout(std::time::Duration::from_secs(30)), &u).await.filter(|r| r.status().is_success()) };
    let mut r = ask(url.to_string()).await;
    // The store's address blocked or cut off on this PC (some countries' providers do): the same
    // picture from the launcher's own site, which serves the same files.
    if r.is_none() {
        if let Some(t) = twin(url) {
            r = ask(t).await;
        }
    }
    let r = r?;
    let b = r.bytes().await.ok()?.to_vec();
    if !mime(&b).starts_with("image/") {
        crate::net::picture_trouble(url, "what came back isn't a picture");
    }
    if mime(&b).starts_with("image/") {
        let _ = tokio::fs::create_dir_all(dir).await;
        let tmp = file.with_extension("tmp");
        if tokio::fs::write(&tmp, &b).await.is_ok() {
            let _ = tokio::fs::rename(&tmp, &file).await;
        }
    }
    Some(b)
}

/// Fetch any of these not cached yet, six at a time, in the background.
pub async fn prefetch(http: reqwest::Client, dir: PathBuf, urls: Vec<String>) {
    let todo: Vec<String> = urls.into_iter().filter(|u| !cache_file(&dir, u).exists()).collect();
    futures_util::stream::iter(todo)
        .map(|u| {
            let (h, d) = (http.clone(), dir.clone());
            async move {
                let _ = get(&h, &d, &u).await;
            }
        })
        .buffer_unordered(6)
        .collect::<Vec<_>>()
        .await;
}

/// Put a PNG on the clipboard, to paste into Discord, X or anywhere.
#[cfg(desktop)]
pub fn copy_image(path: &Path) -> Result<(), String> {
    let img = image::open(path).map_err(|e| e.to_string())?.to_rgba8();
    let (w, h) = img.dimensions();
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.set_image(arboard::ImageData { width: w as usize, height: h as usize, bytes: std::borrow::Cow::Owned(img.into_raw()) }).map_err(|e| e.to_string())
}

/// Android has no picture clipboard the launcher can reach yet.
#[cfg(mobile)]
pub fn copy_image(_path: &Path) -> Result<(), String> {
    Err("Copying pictures isn't on Android yet.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_addresses() {
        assert_eq!(decode("https%3A%2F%2Frecomplauncher.com%2Fmedia%2Fa%20b.jpg"), "https://recomplauncher.com/media/a b.jpg");
        assert_eq!(decode("100%"), "100%");
    }

    #[test]
    fn store_pictures_have_a_twin_on_the_launchers_site() {
        assert_eq!(twin("https://recompstore.com/media/pc-x-cover.jpg").unwrap(), format!("{}/media/pc-x-cover.jpg", crate::net::base()));
        assert!(twin("https://cdn.example.com/a.jpg").is_none());
    }

    #[test]
    fn kinds() {
        assert_eq!(mime(&[0xFF, 0xD8, 0xFF]), "image/jpeg");
        assert_eq!(mime(b"\x89PNG\r\n"), "image/png");
    }

    /// A server that answers everything with `head` and counts who came. Its port and the count.
    fn server(head: String, body: &'static [u8]) -> (u16, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let asked = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = asked.clone();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let _ = s.read(&mut [0u8; 1024]);
                let _ = s.write_all(format!("HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes());
                let _ = s.write_all(body);
            }
        });
        (port, asked)
    }

    /// A picture that redirects to a second server, asked for with `http`: what came, and how many
    /// times the second server was asked.
    async fn redirected(http: &reqwest::Client, name: &str) -> (Option<Vec<u8>>, usize) {
        let dir = std::env::temp_dir().join(format!("rl-media-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (to, asked) = server("200 OK".into(), b"\x89PNG\r\n");
        let (from, _) = server(format!("302 Found\r\nLocation: http://localhost:{to}/b.png"), b"");
        let got = get(http, &dir, &format!("http://localhost:{from}/a.png")).await;
        let _ = std::fs::remove_dir_all(&dir);
        (got, asked.load(std::sync::atomic::Ordering::SeqCst))
    }

    #[test]
    fn full_size_is_a_photo_straight_in_the_media_folder() {
        assert!(full_size("https://recomplauncher.com/media/pc-x-hero.jpg"));
        assert!(!full_size("https://recompstore.com/api/thumb.php?f=pc-x-cover.jpg&w=400"));
        assert!(!full_size("https://recomplauncher.com/media/pc-x-logo.png"));
        assert!(!full_size("https://recomplauncher.com/media/avatars/7.jpg"));
    }

    /// A site whose full-size pictures never finish; anything else comes at once. Its port.
    fn slow_backgrounds() -> u16 {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let mut unfinished = vec![];
            for mut s in l.incoming().flatten() {
                let mut asked = [0u8; 1024];
                let n = s.read(&mut asked).unwrap_or(0);
                if asked[..n].starts_with(b"GET /media/") {
                    unfinished.push(s);
                    continue;
                }
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\n\x89PNG\r\n");
            }
        });
        port
    }

    #[tokio::test]
    async fn a_cover_doesnt_wait_behind_backgrounds_asked_for_before_it() {
        let dir = std::env::temp_dir().join(format!("rl-media-covers-{}", std::process::id()));
        let http = crate::net::client_builder().build().unwrap();
        let site = format!("http://127.0.0.1:{}", slow_backgrounds());
        let addresses: Vec<String> = (0..12).map(|i| format!("{site}/media/pc-{i}-hero.jpg")).collect();
        let backgrounds = futures_util::future::join_all(addresses.iter().map(|u| get(&http, &dir, u)));
        let cover_address = format!("{site}/api/thumb.php?f=pc-0-cover.jpg&w=400");
        let cover = tokio::time::timeout(std::time::Duration::from_secs(10), get(&http, &dir, &cover_address));
        let came = tokio::select! {
            biased;
            _ = backgrounds => None,
            got = cover => got.ok().flatten(),
        };
        let _ = std::fs::remove_dir_all(&dir);
        assert!(came.is_some());
    }

    #[tokio::test]
    async fn a_mod_stores_picture_is_not_followed_through_a_redirect() {
        let (got, asked) = redirected(crate::net::hop_client(), "stay").await;
        assert!(got.is_none());
        assert_eq!(asked, 0);
    }

    #[tokio::test]
    async fn any_other_picture_is_followed_through_a_redirect() {
        let http = crate::net::client_builder().build().unwrap();
        let (got, asked) = redirected(&http, "follow").await;
        assert_eq!(got.as_deref(), Some(&b"\x89PNG\r\n"[..]));
        assert_eq!(asked, 1);
    }
}

/// Base64, for pictures handed to the window as data addresses.
pub fn base64(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

#[cfg(test)]
mod b64_tests {
    #[test]
    fn base64() {
        assert_eq!(super::base64(b""), "");
        assert_eq!(super::base64(b"f"), "Zg==");
        assert_eq!(super::base64(b"fo"), "Zm8=");
        assert_eq!(super::base64(b"foobar"), "Zm9vYmFy");
    }
}
