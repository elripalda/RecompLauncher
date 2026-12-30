//! Encrypted Client Hello (ECH) for the launcher's own sites, as a backup.
//!
//! A TLS connection starts by naming the site it wants (the SNI), in the clear. Some networks read
//! that name and cut the connection, so the launcher can't get its list where a browser on the same
//! PC opens the website fine: browsers use ECH, which encrypts the real name with a key the site
//! publishes in DNS and shows only a shared public name (cloudflare-ech.com for these sites).
//!
//! Settings → Networking, Hide the Site's Name:
//! - Automatic (the default): a request goes out the usual way. Only when that connection is cut
//!   the way a block by name cuts it is the site's key looked up and the request sent again with
//!   ECH. When that works, the site is asked with ECH straight away for the rest of the run on that
//!   network. Nothing waits on the lookup unless the usual connection already failed.
//! - Always: ECH first, the usual way when there's no key or ECH doesn't connect.
//! - Never: the usual way only, and the key is never looked up.
//!
//! Only `SITES` are asked this way: an ECH key belongs to one site, so GitHub, downloads from other
//! servers and everything else stay on the usual client. The key is read from the site's HTTPS DNS
//! record over DNS-over-HTTPS (Cloudflare's resolver, then Google's), since a network that filters
//! by name usually answers plain DNS for it wrongly too.

use crate::clock::Mark;
use base64::Engine;
use serde_json::Value;
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// The sites asked over ECH, each with its subdomains. Both are behind Cloudflare, which publishes
/// a key for each.
const SITES: [&str; 2] = ["recomplauncher.com", "recompstore.com"];

/// Where the key is looked up: public resolvers that answer in JSON, tried in this order.
const RESOLVERS: [&str; 2] = ["https://cloudflare-dns.com/dns-query", "https://dns.google/resolve"];

/// The DNS record type that carries the key (HTTPS, RFC 9460).
const HTTPS_RECORD: u64 = 65;

/// How long one resolver gets to answer.
const LOOKUP: Duration = Duration::from_secs(4);
/// How long a key is used before it's looked up again, when the DNS answer doesn't say. When it
/// does, its TTL decides: the site changes its key now and then, and the record says how long the
/// one in it can be trusted.
const KEEP: Duration = Duration::from_secs(600);
/// The shortest time a key is kept, so a TTL of a few seconds doesn't mean a lookup per request.
const SHORTEST: Duration = Duration::from_secs(60);
/// How long to go without ECH after no key was found, or a connection with one failed.
const RETRY: Duration = Duration::from_secs(300);

/// What Settings → Networking says.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Mode {
    Automatic,
    Always,
    Never,
}

static MODE: AtomicU8 = AtomicU8::new(0);

/// Takes the setting as it's saved: "always", "never", or anything else for Automatic.
pub fn set_mode(saved: &str) {
    let mode = match saved {
        "always" => 1,
        "never" => 2,
        _ => 0,
    };
    MODE.store(mode, Ordering::Relaxed);
}

fn mode() -> Mode {
    match MODE.load(Ordering::Relaxed) {
        1 => Mode::Always,
        2 => Mode::Never,
        _ => Mode::Automatic,
    }
}

/// What the site's HTTPS record says: its ECH keys, the addresses it hints at, and how long the
/// answer can be kept (its TTL).
#[derive(Debug, PartialEq)]
struct Record {
    ech: Vec<u8>,
    addrs: Vec<SocketAddr>,
    ttl: Option<Duration>,
}

/// The client for one site, or None while it's asked without ECH. The record's addresses are kept
/// for a client made from newer keys the server sends back (see `rekey`).
struct Slot {
    client: Option<reqwest::Client>,
    addrs: Vec<SocketAddr>,
    /// On the clock that counts sleep: a key whose time ran out while the PC slept is old when it wakes.
    until: Mark,
}

/// One per site. Held while a key is looked up, so requests that fail together wait for one
/// lookup instead of each making their own.
static SLOTS: tokio::sync::Mutex<Option<HashMap<String, Slot>>> = tokio::sync::Mutex::const_new(None);

/// Sites that needed ECH, each with the network it was needed on (see `network`).
static NEEDED: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// Is this a request to one of `SITES`? Only https: there's no name to hide without TLS.
fn covered(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let ours = SITES.iter().any(|site| host == *site || host.ends_with(&format!(".{site}")));
    ours && url.scheme() == "https"
}

/// Which network this PC is on, as far as it's cheap to tell: the address it would send from.
/// Connecting a UDP socket sends nothing; it only picks the route. Empty when there's none.
fn network() -> String {
    let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0") else { return String::new() };
    if socket.connect("1.1.1.1:443").is_err() {
        return String::new();
    }
    socket.local_addr().map(|a| a.ip().to_string()).unwrap_or_default()
}

/// Did `host` need ECH earlier in this run, on the network the PC is on now?
fn needed(host: &str) -> bool {
    let sites = NEEDED.lock().unwrap();
    let Some(on) = sites.as_ref().and_then(|s| s.get(host)) else { return false };
    *on == network()
}

fn mark_needed(host: &str, yes: bool) {
    let mut sites = NEEDED.lock().unwrap();
    let sites = sites.get_or_insert_with(HashMap::new);
    if yes {
        sites.insert(host.to_string(), network());
    } else {
        sites.remove(host);
    }
}

/// The connection was cut the way a block by the site's name cuts it: while the secure handshake
/// was under way, with something that isn't TLS (net::tls_failed) or by closing it.
fn name_blocked(e: &reqwest::Error) -> bool {
    e.is_connect() && (crate::net::tls_failed(e) || crate::net::handshake_cut(e))
}

/// The keys as DNS shows them: base64, with or without its padding.
fn decode(text: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::STANDARD_NO_PAD.decode(text.trim_end_matches('=')).ok()
}

/// Reads a resolver's JSON answer. The record's data looks like
/// `1 . alpn=h3,h2 ipv4hint=1.2.3.4 ech=AEX+... ipv6hint=2606::1`.
fn record(answer: &Value) -> Option<Record> {
    let rows = answer.get("Answer")?.as_array()?;
    let mut ours = rows.iter().filter(|row| row["type"] == HTTPS_RECORD);
    let row = ours.find(|row| row["data"].as_str().is_some_and(|data| data.contains("ech=")))?;
    let data = row["data"].as_str()?;
    let ttl = row["TTL"].as_u64().map(Duration::from_secs);
    let mut ech = None;
    let mut addrs = Vec::new();
    for part in data.split_whitespace() {
        let Some((name, value)) = part.split_once('=') else { continue };
        let value = value.trim_matches('"');
        if name == "ech" {
            ech = decode(value);
        }
        if name == "ipv4hint" || name == "ipv6hint" {
            // Port 0: reqwest then uses the port the address being asked has.
            let hinted = value.split(',').filter_map(|ip| ip.parse::<IpAddr>().ok());
            addrs.extend(hinted.map(|ip| SocketAddr::new(ip, 0)));
        }
    }
    Some(Record { ech: ech?, addrs, ttl })
}

/// How long a key from `found` is used before it's looked up again.
fn keep_for(found: &Record) -> Duration {
    found.ttl.map_or(KEEP, |ttl| ttl.max(SHORTEST))
}

/// Asks the resolvers for the site's record. The first one that answers decides: a site without
/// a key isn't asked about twice.
async fn lookup(http: &reqwest::Client, host: &str, resolvers: &[&str]) -> Option<Record> {
    for resolver in resolvers {
        let question = http.get(*resolver).query(&[("name", host), ("type", "HTTPS")]);
        let sent = question.header(reqwest::header::ACCEPT, "application/dns-json").timeout(LOOKUP).send().await;
        let Ok(answer) = sent else { continue };
        let Ok(answer) = answer.json::<Value>().await else { continue };
        return record(&answer);
    }
    None
}

/// TLS settings that encrypt the real server name with the site's key.
fn tls_config(ech: Vec<u8>) -> Result<rustls::ClientConfig, rustls::Error> {
    // aws-lc-rs rather than ring (which the other clients use): rustls has the HPKE encryption
    // ECH needs only with it.
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let suites = rustls::crypto::aws_lc_rs::hpke::ALL_SUPPORTED_SUITES;
    let key = rustls::client::EchConfig::new(rustls::pki_types::EchConfigListBytes::from(ech), suites)?;
    // The same trusted roots as reqwest's own rustls clients.
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let builder = rustls::ClientConfig::builder_with_provider(provider).with_ech(rustls::client::EchMode::Enable(key))?;
    let mut config = builder.with_root_certificates(roots).with_no_client_auth();
    // reqwest doesn't set this on a config it's handed. HTTP/1.1 only, like the other clients
    // (reqwest is built without HTTP/2).
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(config)
}

/// A client like `base`, but with ECH for `host` using the keys `ech`.
fn hidden_client(base: reqwest::ClientBuilder, host: &str, ech: Vec<u8>, addrs: &[SocketAddr]) -> Option<reqwest::Client> {
    let tls = tls_config(ech).ok()?;
    let mut builder = base.use_preconfigured_tls(tls);
    if !addrs.is_empty() {
        // The record's own addresses, so a wrong answer from the network's DNS doesn't matter.
        builder = builder.resolve_to_addrs(host, addrs);
    }
    builder.build().ok()
}

/// What `send` needs besides the request: in the launcher, the setting, the public resolvers and
/// the launcher's client settings; in tests, local stand-ins.
struct Route<'a> {
    mode: Mode,
    resolvers: &'a [&'a str],
    base: fn() -> reqwest::ClientBuilder,
}

/// The ECH client for `host`, looking its key up when there's none yet or it's old. `plain` asks
/// the resolvers (through the player's proxy, like everything else).
async fn client(plain: &reqwest::Client, host: &str, route: &Route<'_>) -> Option<reqwest::Client> {
    let mut slots = SLOTS.lock().await;
    let slots = slots.get_or_insert_with(HashMap::new);
    if let Some(slot) = slots.get(host).filter(|slot| Mark::now() < slot.until) {
        return slot.client.clone();
    }
    let found = lookup(plain, host, route.resolvers).await;
    let keep = found.as_ref().map_or(RETRY, keep_for);
    let addrs = found.as_ref().map(|found| found.addrs.clone()).unwrap_or_default();
    let client = found.and_then(|found| hidden_client((route.base)(), host, found.ech, &found.addrs));
    if client.is_none() {
        crate::trail::note(format!("note: no ECH key found for {host}"));
    }
    let keep = if client.is_some() { keep } else { RETRY };
    slots.insert(host.to_string(), Slot { client: client.clone(), addrs, until: Mark::now() + keep });
    client
}

/// What a failed connection with the key means for the next try.
#[derive(Debug, PartialEq)]
enum Next {
    /// The server turned the key down and sent the keys it has now: use those.
    Renew(Vec<u8>),
    /// The server turned the key down without sending newer ones: look the key up again.
    LookUpAgain,
    /// Anything else (a network that breaks ECH, a site that's down): go without for `RETRY`.
    Wait,
}

/// Reads why a connection with the key failed. Cloudflare changes a site's key now and then, and a
/// key kept from before the change is turned down. rustls doesn't try again by itself: it fails,
/// with the server's current keys in the error, ready to use.
fn next(e: &(dyn std::error::Error + 'static)) -> Next {
    use rustls::internal::msgs::codec::Codec;
    let mut at = Some(e);
    while let Some(err) = at {
        if let Some(rustls::Error::PeerIncompatible(rustls::PeerIncompatible::ServerRejectedEncryptedClientHello(keys))) = tls_error(err) {
            return match keys {
                // Encoded the way DNS carries them, which is what `tls_config` reads.
                Some(keys) => Next::Renew(keys.get_encoding()),
                None => Next::LookUpAgain,
            };
        }
        at = err.source();
    }
    Next::Wait
}

/// The rustls error in `e`, if there's one. reqwest hands it over inside io errors, and an io
/// error's `source()` skips the error it wraps, so `get_ref` it is (like net::io_kinds).
fn tls_error<'a>(e: &'a (dyn std::error::Error + 'static)) -> Option<&'a rustls::Error> {
    if let Some(found) = e.downcast_ref::<rustls::Error>() {
        return Some(found);
    }
    let mut io = e.downcast_ref::<std::io::Error>();
    while let Some(outer) = io {
        let inner = outer.get_ref()?;
        if let Some(found) = inner.downcast_ref::<rustls::Error>() {
            return Some(found);
        }
        io = inner.downcast_ref::<std::io::Error>();
    }
    None
}

/// After a connection with the key failed: a client with the site's current keys when the server
/// turned the old key down, or None when ECH should go without for a while (`forget`). The new
/// client goes in the slot, so the next request uses it too.
async fn rekey(plain: &reqwest::Client, host: &str, after: Next, route: &Route<'_>) -> Option<reqwest::Client> {
    match after {
        Next::Renew(keys) => {
            let mut slots = SLOTS.lock().await;
            let slots = slots.get_or_insert_with(HashMap::new);
            let old = slots.remove(host);
            let addrs = old.as_ref().map(|slot| slot.addrs.clone()).unwrap_or_default();
            // The server doesn't say how long its keys last: as long as the record's would have.
            let until = old.map_or(Mark::now() + KEEP, |slot| slot.until);
            let client = hidden_client((route.base)(), host, keys, &addrs)?;
            crate::trail::note(format!("note: {host} turned down its old ECH key; using the new one it sent"));
            slots.insert(host.to_string(), Slot { client: Some(client.clone()), addrs, until });
            Some(client)
        }
        Next::LookUpAgain => {
            SLOTS.lock().await.get_or_insert_with(HashMap::new).remove(host);
            client(plain, host, route).await
        }
        Next::Wait => None,
    }
}

/// How a try with the key failed: the error, and whether ECH should now go without for `RETRY`.
/// It shouldn't when the slot holds newer keys the server sent that weren't tried yet.
struct Failed {
    error: reqwest::Error,
    wait: bool,
}

/// Sends `request` with the key, and once more straight away when the server turned the key down
/// because it has a newer one (it hasn't seen the request: that happens before it's sent).
async fn send_hidden(plain: &reqwest::Client, hidden: reqwest::Client, request: reqwest::Request, host: &str, route: &Route<'_>) -> Result<reqwest::Response, Failed> {
    let again = request.try_clone();
    let error = match hidden.execute(request).await {
        Ok(answer) => return Ok(answer),
        Err(error) => error,
    };
    let after = next(&error);
    let Some(newer) = rekey(plain, host, after, route).await else {
        return Err(Failed { error, wait: true });
    };
    // A body that's a stream can't be sent twice; the next request uses the new key.
    let Some(again) = again else {
        return Err(Failed { error, wait: false });
    };
    let error = match newer.execute(again).await {
        Ok(answer) => return Ok(answer),
        Err(error) => error,
    };
    // Turned down again with yet newer keys: keep those for the next request, but don't try a
    // third time. Anything else goes without for a while.
    let after = next(&error);
    if !matches!(after, Next::Renew(_)) {
        return Err(Failed { error, wait: true });
    }
    rekey(plain, host, after, route).await;
    Err(Failed { error, wait: false })
}

/// A connection with the key failed for a reason newer keys don't fix (a network that breaks ECH,
/// a site that's down): go without for a while, then look the key up again.
async fn forget(host: &str) {
    mark_needed(host, false);
    let mut slots = SLOTS.lock().await;
    let slot = Slot { client: None, addrs: Vec::new(), until: Mark::now() + RETRY };
    slots.get_or_insert_with(HashMap::new).insert(host.to_string(), slot);
}

/// Sends `rb` for one of `SITES`, the way Settings → Networking says (see the top of this file),
/// and any other request the way it was built. What was set on the request itself (headers, body,
/// timeout) is kept; the ECH client has the same settings as the launcher's usual one.
pub async fn send(rb: reqwest::RequestBuilder) -> reqwest::Result<reqwest::Response> {
    send_with_spare(rb, None).await
}

/// `send`, with a second copy of the request for sending again. A body that's a stream (a save
/// going up with its progress) can be read only once, so the caller builds the spare itself;
/// without one, the try with ECH after a block by name would never happen.
pub async fn send_with_spare(rb: reqwest::RequestBuilder, spare: Option<reqwest::RequestBuilder>) -> reqwest::Result<reqwest::Response> {
    let route = Route { mode: mode(), resolvers: &RESOLVERS, base: crate::net::client_builder };
    send_by(rb, spare, &route).await
}

/// A copy of `request` to send again: its own when it can be copied, else the one the caller built.
fn spare_of(request: &reqwest::Request, spare: Option<reqwest::RequestBuilder>) -> Option<reqwest::Request> {
    request.try_clone().or_else(|| spare.and_then(|s| s.build().ok()))
}

async fn send_by(rb: reqwest::RequestBuilder, spare: Option<reqwest::RequestBuilder>, route: &Route<'_>) -> reqwest::Result<reqwest::Response> {
    let (plain, request) = rb.build_split();
    let request = request?;
    if route.mode == Mode::Never || !covered(request.url()) {
        return plain.execute(request).await;
    }
    let host = request.url().host_str().unwrap_or_default().to_ascii_lowercase();
    if route.mode == Mode::Always || needed(&host) {
        let spare = spare_of(&request, spare);
        return hidden_first(&plain, request, spare, &host, route).await;
    }
    // Automatic: the usual way first. A copy to send again with ECH (None for a body that's a
    // stream, which can only be sent once, unless the caller built its own).
    let spare = spare_of(&request, spare);
    let error = match plain.execute(request).await {
        Ok(answer) => return Ok(answer),
        Err(error) => error,
    };
    if !name_blocked(&error) {
        return Err(error);
    }
    let Some(spare) = spare else { return Err(error) };
    let Some(hidden) = client(&plain, &host, route).await else { return Err(error) };
    match send_hidden(&plain, hidden, spare, &host, route).await {
        Ok(answer) => {
            if !needed(&host) {
                crate::trail::note(format!("note: {host} was blocked by its name; it's asked with the name hidden (ECH) from now on"));
            }
            mark_needed(&host, true);
            Ok(answer)
        }
        Err(failed) => {
            crate::trail::note(format!("note: {host} didn't connect with ECH either ({})", crate::net::cause(&failed.error)));
            if failed.wait {
                forget(&host).await;
            }
            // The first error: what the window says about it stays the same as without ECH.
            Err(error)
        }
    }
}

/// ECH first (Always, or a site that needed it on this network), then the usual way when there's
/// no key or ECH doesn't connect.
async fn hidden_first(plain: &reqwest::Client, request: reqwest::Request, spare: Option<reqwest::Request>, host: &str, route: &Route<'_>) -> reqwest::Result<reqwest::Response> {
    let Some(hidden) = client(plain, host, route).await else {
        return plain.execute(request).await;
    };
    let failed = match send_hidden(plain, hidden, request, host, route).await {
        Ok(answer) => return Ok(answer),
        Err(failed) => failed,
    };
    let error = failed.error;
    // Only a connection that was never made is tried again: the server hasn't seen the request.
    // That includes a redirect to another site, which this client's key isn't for.
    if !error.is_connect() {
        return Err(error);
    }
    if failed.wait {
        crate::trail::note(format!("note: {host} didn't connect with ECH; asking without it for a while"));
        forget(host).await;
    }
    match spare {
        Some(request) => plain.execute(request).await,
        None => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;

    /// A key list as recomplauncher.com published it (public name cloudflare-ech.com).
    const KEYS: &str = "AEX+DQBBkQAgACBoT5VhYTiaWYcaj5Fl2xh9sYET7gH350Ca603RZNj1cgAEAAEAAQASY2xvdWRmbGFyZS1lY2guY29tAAA=";

    fn answer(data: &str) -> Value {
        answer_kept(data, 300)
    }

    fn answer_kept(data: &str, ttl: u64) -> Value {
        serde_json::json!({ "Status": 0, "Answer": [{ "name": "recomplauncher.com", "type": 65, "TTL": ttl, "data": data }] })
    }

    #[test]
    fn only_the_launchers_own_sites_are_covered() {
        let covers = |url: &str| covered(&reqwest::Url::parse(url).unwrap());
        assert!(covers("https://recomplauncher.com/pc-catalog.json"));
        assert!(covers("https://api.recomplauncher.com/api/launcher.php?a=me"));
        assert!(covers("https://RecompLauncher.com/"));
        assert!(covers("https://recompstore.com/api/thumb.php"));
        assert!(covers("https://www.recompstore.com/media/x.jpg"));
        for other in ["https://github.com/a/b", "https://notrecomplauncher.com/", "https://recomplauncher.com.evil.example/", "https://dns.google/resolve"] {
            assert!(!covers(other), "{other}");
        }
    }

    #[test]
    fn plain_http_and_a_local_test_server_are_left_alone() {
        let covers = |url: &str| covered(&reqwest::Url::parse(url).unwrap());
        assert!(!covers("http://recomplauncher.com/x"));
        assert!(!covers("http://127.0.0.1:8080/pc-catalog.json"));
    }

    #[test]
    fn the_setting_reads_as_saved() {
        let _turn = crate::net::proxy_tests::SETTING.lock().unwrap_or_else(|p| p.into_inner());
        let read = |saved: &str| {
            set_mode(saved);
            mode()
        };
        assert_eq!(read("always"), Mode::Always);
        assert_eq!(read("never"), Mode::Never);
        assert_eq!(read(""), Mode::Automatic);
        assert_eq!(read("something else"), Mode::Automatic);
    }

    #[test]
    fn the_key_and_addresses_are_read_from_the_record() {
        let data = format!("1 . alpn=h3,h2 ipv4hint=104.21.50.219,172.67.211.10 ech={KEYS} ipv6hint=2606:4700:3036::6815:32db");
        let found = record(&answer(&data)).unwrap();
        assert_eq!(found.ech, decode(KEYS).unwrap());
        let addrs: Vec<String> = found.addrs.iter().map(|a| a.ip().to_string()).collect();
        assert_eq!(addrs, ["104.21.50.219", "172.67.211.10", "2606:4700:3036::6815:32db"]);
    }

    #[test]
    fn quoted_values_are_read_too() {
        let data = format!("1 . alpn=\"h3,h2\" ech=\"{KEYS}\"");
        let found = record(&answer(&data)).unwrap();
        assert_eq!(found.ech, decode(KEYS).unwrap());
        assert!(found.addrs.is_empty());
    }

    #[test]
    fn a_record_without_a_key_is_no_record() {
        assert_eq!(record(&answer("1 . alpn=h3,h2 ipv4hint=104.21.50.219")), None);
    }

    #[test]
    fn an_answer_with_no_records_is_no_record() {
        assert_eq!(record(&serde_json::json!({ "Status": 3 })), None);
    }

    #[test]
    fn another_record_type_is_skipped() {
        let cname = serde_json::json!({ "Answer": [{ "name": "recomplauncher.com", "type": 5, "data": format!("ech={KEYS}") }] });
        assert_eq!(record(&cname), None);
    }

    #[test]
    fn a_published_key_makes_tls_settings() {
        let config = tls_config(decode(KEYS).unwrap()).unwrap();
        assert_eq!(config.alpn_protocols, [b"http/1.1".to_vec()]);
    }

    #[test]
    fn a_broken_key_is_refused() {
        assert!(tls_config(b"not a key list".to_vec()).is_err());
    }

    #[test]
    fn a_site_that_needed_ech_is_remembered_until_it_fails() {
        let host = "remember.recomplauncher.com";
        assert!(!needed(host));
        mark_needed(host, true);
        assert!(needed(host));
        mark_needed(host, false);
        assert!(!needed(host));
    }

    // ---------- the order things are tried in, against local stand-ins ----------

    /// A server that answers anything with a plain-text page, the way a filter that blocks a site
    /// by name answers its secure connection. Its port, and how many connections it has had.
    fn blocking_server() -> (u16, Arc<AtomicUsize>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let seen = Arc::new(AtomicUsize::new(0));
        let count = seen.clone();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                count.fetch_add(1, Ordering::SeqCst);
                let _ = s.read(&mut [0u8; 2048]);
                let _ = s.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
            }
        });
        (port, seen)
    }

    /// A DNS-over-HTTPS stand-in whose answer has a key and points the site at 127.0.0.1. Its
    /// address, and how many questions it has had.
    fn resolver() -> (String, Arc<AtomicUsize>) {
        resolver_kept(300)
    }

    /// `resolver`, with an answer whose TTL is `ttl` seconds.
    fn resolver_kept(ttl: u64) -> (String, Arc<AtomicUsize>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let asked = Arc::new(AtomicUsize::new(0));
        let count = asked.clone();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                count.fetch_add(1, Ordering::SeqCst);
                let _ = s.read(&mut [0u8; 2048]);
                let body = answer_kept(&format!("1 . ech={KEYS} ipv4hint=127.0.0.1"), ttl).to_string();
                let head = format!("HTTP/1.1 200 OK\r\nContent-Type: application/dns-json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = s.write_all(format!("{head}{body}").as_bytes());
            }
        });
        (format!("http://127.0.0.1:{port}/dns-query"), asked)
    }

    fn no_proxy() -> reqwest::ClientBuilder {
        reqwest::Client::builder().no_proxy()
    }

    /// Sends a request for `host` (a covered name) to the server on `port`, with `mode`.
    fn try_send(host: &str, port: u16, mode: Mode, resolver: &str) -> reqwest::Result<reqwest::Response> {
        let to = SocketAddr::from(([127, 0, 0, 1], port));
        let plain = no_proxy().resolve(host, to).build().unwrap();
        let rb = plain.get(format!("https://{host}:{port}/pc-catalog.json"));
        let resolvers = [resolver];
        let route = Route { mode, resolvers: &resolvers, base: no_proxy };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(send_by(rb, None, &route))
    }

    /// A PUT whose body is a stream (read only once), with or without a spare built by the caller.
    fn try_stream(host: &str, port: u16, resolver: &str, with_spare: bool) -> reqwest::Result<reqwest::Response> {
        let to = SocketAddr::from(([127, 0, 0, 1], port));
        let plain = no_proxy().resolve(host, to).build().unwrap();
        let put = || {
            let chunks = futures_util::stream::iter([Ok::<_, std::io::Error>(b"save".to_vec())]);
            plain.put(format!("https://{host}:{port}/api/launcher.php")).body(reqwest::Body::wrap_stream(chunks))
        };
        let resolvers = [resolver];
        let route = Route { mode: Mode::Automatic, resolvers: &resolvers, base: no_proxy };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(send_by(put(), with_spare.then(put), &route))
    }

    #[test]
    fn a_streamed_body_is_sent_again_with_ech_from_the_callers_spare() {
        let (port, connections) = blocking_server();
        let (doh, _) = resolver();
        try_stream("spare.recomplauncher.com", port, &doh, true).unwrap_err();
        assert_eq!(connections.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_streamed_body_without_a_spare_is_sent_once() {
        let (port, connections) = blocking_server();
        let (doh, _) = resolver();
        try_stream("nospare.recomplauncher.com", port, &doh, false).unwrap_err();
        assert_eq!(connections.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn automatic_connects_the_usual_way_first_then_with_ech_after_a_block_by_name() {
        let (port, connections) = blocking_server();
        let (doh, questions) = resolver();
        let e = try_send("automatic.recomplauncher.com", port, Mode::Automatic, &doh).unwrap_err();
        // The usual connection, then one with ECH after the key was looked up once.
        assert_eq!(connections.load(Ordering::SeqCst), 2);
        assert_eq!(questions.load(Ordering::SeqCst), 1);
        // ECH failing too gives back the first error, as before.
        assert!(crate::net::tls_failed(&e), "{}", crate::net::cause(&e));
        assert!(!needed("automatic.recomplauncher.com"));
    }

    #[test]
    fn automatic_doesnt_look_the_key_up_when_the_site_just_doesnt_answer() {
        // Taken but not listening. A port given back could go to the resolver, which then is the site.
        let closed = tokio::net::TcpSocket::new_v4().unwrap();
        closed.bind(SocketAddr::from(([127, 0, 0, 1], 0))).unwrap();
        let port = closed.local_addr().unwrap().port();
        let (doh, questions) = resolver();
        let e = try_send("refused.recomplauncher.com", port, Mode::Automatic, &doh).unwrap_err();
        assert!(e.is_connect());
        assert_eq!(questions.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn never_makes_no_dns_over_https_request() {
        let (port, connections) = blocking_server();
        let (doh, questions) = resolver();
        try_send("never.recomplauncher.com", port, Mode::Never, &doh).unwrap_err();
        assert_eq!(connections.load(Ordering::SeqCst), 1);
        assert_eq!(questions.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn always_tries_ech_first_then_the_usual_way() {
        let (port, connections) = blocking_server();
        let (doh, questions) = resolver();
        try_send("always.recomplauncher.com", port, Mode::Always, &doh).unwrap_err();
        assert_eq!(questions.load(Ordering::SeqCst), 1);
        assert_eq!(connections.load(Ordering::SeqCst), 2);
    }

    // ---------- how long a key is kept, and a key the server turns down ----------

    fn block_on<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(f)
    }

    /// How long the slot for `host` lasts from now, and whether it holds an ECH client.
    fn slot_of(host: &str) -> (Duration, bool) {
        let slots = SLOTS.blocking_lock();
        let slot = slots.as_ref().and_then(|s| s.get(host)).expect("a slot");
        (slot.until.saturating_duration_since(Mark::now()), slot.client.is_some())
    }

    /// The error rustls fails with when the server turns the key down, with the keys it sent back,
    /// wrapped in io errors the way reqwest hands it over.
    fn turned_down(keys: Option<&str>) -> std::io::Error {
        use rustls::internal::msgs::codec::{Codec, Reader};
        use rustls::internal::msgs::handshake::EchConfigPayload;
        let keys = keys.map(|k| Vec::<EchConfigPayload>::read(&mut Reader::init(&decode(k).unwrap())).unwrap());
        let tls = rustls::Error::PeerIncompatible(rustls::PeerIncompatible::ServerRejectedEncryptedClientHello(keys));
        std::io::Error::other(std::io::Error::new(std::io::ErrorKind::InvalidData, tls))
    }

    #[test]
    fn the_ttl_is_read_from_the_record() {
        let found = record(&answer_kept(&format!("1 . ech={KEYS}"), 120)).unwrap();
        assert_eq!(found.ttl, Some(Duration::from_secs(120)));
    }

    #[test]
    fn a_key_is_kept_for_the_records_ttl() {
        let found = Record { ech: vec![], addrs: vec![], ttl: Some(Duration::from_secs(120)) };
        assert_eq!(keep_for(&found), Duration::from_secs(120));
    }

    #[test]
    fn a_ttl_of_a_few_seconds_keeps_the_key_a_minute() {
        let found = Record { ech: vec![], addrs: vec![], ttl: Some(Duration::from_secs(3)) };
        assert_eq!(keep_for(&found), SHORTEST);
    }

    #[test]
    fn an_answer_without_a_ttl_keeps_the_key_the_usual_time() {
        let found = Record { ech: vec![], addrs: vec![], ttl: None };
        assert_eq!(keep_for(&found), KEEP);
    }

    #[test]
    fn a_looked_up_key_is_used_until_its_ttl_runs_out() {
        let host = "ttl.recomplauncher.com";
        let (doh, _) = resolver_kept(120);
        let resolvers = [doh.as_str()];
        let route = Route { mode: Mode::Always, resolvers: &resolvers, base: no_proxy };
        assert!(block_on(client(&no_proxy().build().unwrap(), host, &route)).is_some());
        let (left, has_client) = slot_of(host);
        assert!(has_client);
        assert!(left > Duration::from_secs(110) && left <= Duration::from_secs(120), "{left:?}");
    }

    #[test]
    fn the_newer_keys_are_read_from_the_servers_refusal() {
        assert_eq!(next(&turned_down(Some(KEYS))), Next::Renew(decode(KEYS).unwrap()));
    }

    #[test]
    fn a_refusal_without_newer_keys_means_looking_the_key_up_again() {
        assert_eq!(next(&turned_down(None)), Next::LookUpAgain);
    }

    #[test]
    fn another_connect_error_means_going_without_for_a_while() {
        assert_eq!(next(&std::io::Error::from(std::io::ErrorKind::ConnectionRefused)), Next::Wait);
    }

    #[test]
    fn a_refusal_with_newer_keys_gives_a_client_made_from_them() {
        let host = "renew.recomplauncher.com";
        let addrs = vec![SocketAddr::from(([127, 0, 0, 1], 0))];
        let old = hidden_client(no_proxy(), host, decode(KEYS).unwrap(), &addrs);
        let until = Mark::now() + Duration::from_secs(200);
        block_on(async { SLOTS.lock().await.get_or_insert_with(HashMap::new).insert(host.into(), Slot { client: old, addrs, until }) });
        // No resolvers: the keys come from the refusal, not a lookup.
        let route = Route { mode: Mode::Always, resolvers: &[], base: no_proxy };
        let newer = block_on(rekey(&no_proxy().build().unwrap(), host, next(&turned_down(Some(KEYS))), &route));
        assert!(newer.is_some());
        let (left, has_client) = slot_of(host);
        assert!(has_client);
        // Kept as long as the old key would have been, not dropped for `RETRY`.
        assert!(left > Duration::from_secs(190), "{left:?}");
    }

    #[test]
    fn a_refusal_without_newer_keys_looks_the_key_up_at_once() {
        let host = "lookup.recomplauncher.com";
        let (doh, questions) = resolver();
        let resolvers = [doh.as_str()];
        let route = Route { mode: Mode::Always, resolvers: &resolvers, base: no_proxy };
        let newer = block_on(rekey(&no_proxy().build().unwrap(), host, next(&turned_down(None)), &route));
        assert!(newer.is_some());
        assert_eq!(questions.load(Ordering::SeqCst), 1);
        assert!(slot_of(host).1);
    }

    #[test]
    fn another_connect_error_goes_without_ech_for_the_retry_time() {
        let host = "wait.recomplauncher.com";
        let (port, _) = blocking_server();
        let (doh, _) = resolver();
        try_send(host, port, Mode::Always, &doh).unwrap_err();
        let (left, has_client) = slot_of(host);
        assert!(!has_client);
        assert!(left > RETRY - Duration::from_secs(30) && left <= RETRY, "{left:?}");
    }
}
