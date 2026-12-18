//! Mac application bundles and native executable identification. No application is executed to
//! inspect it; a bundle's declared entry point wins over its helpers and framework libraries.

use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};

pub fn is_bundle(path: &Path) -> bool {
    path.extension().map(|s| s.eq_ignore_ascii_case("app")).unwrap_or(false) && path.is_dir()
}

fn bundle_info(app: &Path) -> Option<(PathBuf, plist::Dictionary)> {
    if !is_bundle(app) {
        return None;
    }
    let root = fs::canonicalize(app).ok()?;
    let info = fs::canonicalize(root.join("Contents/Info.plist")).ok()?;
    if !info.starts_with(&root) {
        return None;
    }
    // Metadata should be small, including when supplied by an untrusted release.
    let metadata = fs::metadata(&info).ok()?;
    if !metadata.is_file() || metadata.len() > 1024 * 1024 {
        return None;
    }
    Some((root, plist::Value::from_file(info).ok()?.into_dictionary()?))
}

pub fn bundle_identifier(app: &Path) -> Option<String> {
    let (_, info) = bundle_info(app)?;
    let id = info.get("CFBundleIdentifier")?.as_string()?;
    (!id.is_empty()).then(|| id.to_owned())
}

pub fn bundle_executable(app: &Path, arch: &str) -> Option<PathBuf> {
    let (root, info) = bundle_info(app)?;
    let name = info.get("CFBundleExecutable")?.as_string()?;
    let mut components = Path::new(name).components();
    if !matches!(components.next(), Some(Component::Normal(_))) || components.next().is_some() || name.contains('\\') {
        return None;
    }
    let exe = app.join("Contents/MacOS").join(name);
    if !fs::canonicalize(&exe).ok()?.starts_with(root) || !is_executable(&exe, arch) {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::metadata(&exe).ok()?.permissions().mode() & 0o111 == 0 {
            return None;
        }
    }
    Some(exe)
}

/// How a Mac program starts (Mach-O, for one processor or several, in either byte order), and what
/// the launcher starts some other way: a Windows program, and a script that names what runs it.
const STARTS_WITH: [&[u8]; 10] = [
    &[0xcf, 0xfa, 0xed, 0xfe],
    &[0xce, 0xfa, 0xed, 0xfe],
    &[0xfe, 0xed, 0xfa, 0xcf],
    &[0xfe, 0xed, 0xfa, 0xce],
    &[0xca, 0xfe, 0xba, 0xbe],
    &[0xca, 0xfe, 0xba, 0xbf],
    &[0xbe, 0xba, 0xfe, 0xca],
    &[0xbf, 0xba, 0xfe, 0xca],
    b"MZ",
    b"#!",
];

/// Whether a file is plain data to a Mac: not a program it knows, and not text (a script without a
/// "#!" line). A Mac doesn't refuse to start one: it hands it to the shell, which reads the data as
/// commands and closes with code 126, as if the game had crashed.
pub fn is_data(path: &Path) -> bool {
    let mut head = [0u8; 512];
    let n = fs::File::open(path).and_then(|mut f| f.read(&mut head)).unwrap_or(0);
    let head = &head[..n];
    head.contains(&0) && !STARTS_WITH.iter().any(|s| head.starts_with(s))
}

fn word(bytes: &[u8], little: bool) -> u32 {
    let bytes: [u8; 4] = bytes.try_into().unwrap();
    if little { u32::from_le_bytes(bytes) } else { u32::from_be_bytes(bytes) }
}

fn thin_header(bytes: &[u8; 32], cpu: u32) -> bool {
    let little = match &bytes[..4] {
        [0xcf, 0xfa, 0xed, 0xfe] => true,
        [0xfe, 0xed, 0xfa, 0xcf] => false,
        _ => return false,
    };
    word(&bytes[4..8], little) == cpu && word(&bytes[12..16], little) == 2 // MH_EXECUTE, not a dylib
}

/// A 64-bit Mach-O executable for this processor, either thin or a slice of a universal file.
/// Check the slice's header too: a fat container can also hold libraries or malformed offsets.
pub fn is_executable(path: &Path, arch: &str) -> bool {
    let cpu = match arch {
        "arm64" => 0x0100000c,
        "x64" => 0x01000007,
        _ => return false,
    };
    let check = || -> Option<bool> {
        let mut file = fs::File::open(path).ok()?;
        let size = file.metadata().ok()?.len();
        let mut head = [0u8; 32];
        file.read_exact(&mut head).ok()?;
        if thin_header(&head, cpu) {
            return Some(true);
        }
        let (little, wide) = match &head[..4] {
            [0xca, 0xfe, 0xba, 0xbe] => (false, false),
            [0xbe, 0xba, 0xfe, 0xca] => (true, false),
            [0xca, 0xfe, 0xba, 0xbf] => (false, true),
            [0xbf, 0xba, 0xfe, 0xca] => (true, true),
            _ => return Some(false),
        };
        let count = word(&head[4..8], little) as u64;
        if count == 0 || count > 64 {
            return Some(false);
        }
        let entry_size = if wide { 32 } else { 20 };
        let table_end = 8 + count * entry_size;
        if table_end > size {
            return Some(false);
        }
        for i in 0..count {
            file.seek(SeekFrom::Start(8 + i * entry_size)).ok()?;
            let mut entry = [0u8; 32];
            file.read_exact(&mut entry[..entry_size as usize]).ok()?;
            if word(&entry[..4], little) != cpu {
                continue;
            }
            let long = |bytes: &[u8]| {
                let bytes: [u8; 8] = bytes.try_into().unwrap();
                if little { u64::from_le_bytes(bytes) } else { u64::from_be_bytes(bytes) }
            };
            let (offset, length) = if wide {
                (long(&entry[8..16]), long(&entry[16..24]))
            } else {
                (word(&entry[8..12], little) as u64, word(&entry[12..16], little) as u64)
            };
            if offset < table_end || length < 32 || offset.checked_add(length)? > size {
                return Some(false);
            }
            file.seek(SeekFrom::Start(offset)).ok()?;
            file.read_exact(&mut head).ok()?;
            if thin_header(&head, cpu) {
                return Some(true);
            }
        }
        Some(false)
    };
    check().unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data_to_a_mac(tag: &str, bytes: &[u8]) -> bool {
        let p = std::env::temp_dir().join(format!("rl-mac-data-{tag}-{}", std::process::id()));
        fs::write(&p, bytes).unwrap();
        let said = is_data(&p);
        let _ = fs::remove_file(&p);
        said
    }

    #[test]
    fn a_consoles_program_is_data() {
        assert!(data_to_a_mac("console", b"\x4f\x15\x3d\x1d\x00\x01\x01\x12"));
    }

    #[test]
    fn a_linux_program_is_data() {
        assert!(data_to_a_mac("linux", b"\x7fELF\x02\x01\x01\x00\x00"));
    }

    #[test]
    fn a_mac_program_isnt_data() {
        assert!(!data_to_a_mac("thin", b"\xcf\xfa\xed\xfe\x0c\x00\x00\x01"));
        assert!(!data_to_a_mac("universal", b"\xca\xfe\xba\xbe\x00\x00\x00\x02"));
    }

    #[test]
    fn a_windows_program_isnt_data() {
        assert!(!data_to_a_mac("windows", b"MZ\x90\x00\x03\x00"));
    }

    #[test]
    fn a_script_isnt_data() {
        assert!(!data_to_a_mac("script", b"./game --start\n"));
        // One with its files packed behind the script, as some installers are.
        assert!(!data_to_a_mac("packed", b"#!/bin/sh\nexit\n\x00\x01"));
    }

    #[test]
    fn an_empty_or_missing_file_isnt_called_data() {
        assert!(!data_to_a_mac("empty", b""));
        assert!(!is_data(Path::new("/nowhere/at/all")));
    }

    fn bundle_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-mac-bundle-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("Game.app/Contents")).unwrap();
        d
    }

    fn info_plist(id: &str, padding: usize) -> plist::Value {
        let mut info = plist::Dictionary::new();
        info.insert("CFBundleIdentifier".into(), plist::Value::String(id.into()));
        info.insert("Padding".into(), plist::Value::String("x".repeat(padding)));
        plist::Value::Dictionary(info)
    }

    #[test]
    fn a_bundles_own_info_plist_is_read() {
        let d = bundle_dir("own");
        let app = d.join("Game.app");
        info_plist("com.example.game", 0).to_file_xml(app.join("Contents/Info.plist")).unwrap();
        assert_eq!(bundle_identifier(&app).as_deref(), Some("com.example.game"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn an_info_plist_over_one_mib_is_refused() {
        let d = bundle_dir("big");
        let app = d.join("Game.app");
        // A plist that would read fine apart from its size, so the size is what turns it away.
        info_plist("com.example.game", 1024 * 1024).to_file_xml(app.join("Contents/Info.plist")).unwrap();
        assert!(bundle_info(&app).is_none());
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn an_info_plist_linked_from_outside_the_app_is_refused() {
        let d = bundle_dir("link");
        let app = d.join("Game.app");
        let outside = d.join("Info.plist");
        info_plist("com.example.game", 0).to_file_xml(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, app.join("Contents/Info.plist")).unwrap();
        assert!(bundle_info(&app).is_none());
        let _ = fs::remove_dir_all(&d);
    }
}
