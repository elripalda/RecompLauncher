//! aws-lc (the crypto under rustls, for ech.rs) reads `OPENSSL_ia32cap` when it starts, and when the
//! value asks for a CPU feature this CPU lacks it stops the whole launcher: no window, no message,
//! nothing in launcher-trail.log, exit code C0000409 on Windows (#1055). People set the variable as a
//! workaround for other games, so aws-lc starts here without it, and the variable goes back right
//! after for the games and tools the launcher starts.
//!
//! This only works because aws-lc starts on first use: the repo's `.cargo/config.toml` builds it
//! with BORINGSSL_NO_STATIC_INITIALIZER. Without that, aws-lc reads the variable before `main()`.

use std::ffi::OsStr;

const VAR: &str = "OPENSSL_ia32cap";

/// Starts aws-lc with `OPENSSL_ia32cap` out of the way. Call it first, before any other thread
/// starts: it changes the process's environment for a moment.
pub fn start_aws_lc() {
    let saved = std::env::var_os(VAR);
    if saved.is_some() {
        set(None);
    }
    // aws_lc_rs::try_fips_mode starts aws-lc (CRYPTO_library_init, once per process): this is when
    // it reads the CPU's features. Done here every time, so they're read before any crypto runs.
    let _ = rustls::crypto::aws_lc_rs::default_provider().fips();
    if let Some(value) = saved {
        set(Some(&value));
    }
}

/// aws-lc reads the variable with the C runtime's getenv, which keeps its own copy of the
/// environment: std::env::remove_var (SetEnvironmentVariableW) doesn't reach it, _wputenv_s
/// changes both. An empty value removes the variable.
#[cfg(windows)]
fn set(value: Option<&OsStr>) {
    use std::os::windows::ffi::OsStrExt;
    extern "C" {
        fn _wputenv_s(name: *const u16, value: *const u16) -> i32;
    }
    let wide = |s: &OsStr| s.encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let name = wide(OsStr::new(VAR));
    let value = wide(value.unwrap_or_default());
    // SAFETY: both strings end with a zero and live until the call returns.
    unsafe { _wputenv_s(name.as_ptr(), value.as_ptr()) };
}

#[cfg(not(windows))]
fn set(value: Option<&OsStr>) {
    match value {
        Some(v) => std::env::set_var(VAR, v),
        None => std::env::remove_var(VAR),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHILD: &str = "RL_TEST_CRYPTO_START";
    /// Bit 10 of CPUID leaf 1 EDX is reserved: no x86 CPU has it, so aws-lc stops on it. Other
    /// CPUs don't read the variable at all.
    const NO_CPU_HAS: &str = "0x400";

    /// Runs the named test again in a fresh copy of this test program that starts with the
    /// variable set, the way the player's launcher does. True in the parent, which checked it.
    fn in_fresh_process(name: &str) -> bool {
        if std::env::var(CHILD).as_deref() == Ok(name) {
            return false;
        }
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", name, "--nocapture"])
            .env(CHILD, name)
            .env(VAR, NO_CPU_HAS)
            .output()
            .unwrap();
        assert!(out.status.success(), "{:?}\n{}\n{}", out.status, String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        true
    }

    #[test]
    fn crypto_works_with_a_cpu_feature_the_cpu_lacks() {
        if in_fresh_process("crypto_start::tests::crypto_works_with_a_cpu_feature_the_cpu_lacks") {
            return;
        }
        start_aws_lc();
        // A TLS key exchange runs aws-lc's own code, past the point where it would have stopped.
        let provider = rustls::crypto::aws_lc_rs::default_provider();
        assert!(provider.kx_groups[0].start().is_ok());
    }

    #[test]
    fn games_still_get_the_variable() {
        if in_fresh_process("crypto_start::tests::games_still_get_the_variable") {
            return;
        }
        start_aws_lc();
        assert_eq!(std::env::var(VAR).as_deref(), Ok(NO_CPU_HAS));
    }
}
