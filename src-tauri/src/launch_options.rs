//! The player's launch options for a game (its Manage tab), read the way Steam reads them.
//!
//! Text without `%command%` is extra arguments, added after everything else, as it always was:
//! `--res=1080` stays one argument, whatever `=` it has. With `%command%`, the words before it can
//! set variables for the game (`NAME=value`) and/or run it through a wrapper command
//! (`gamemoderun %command%`, `PROTON_LOG=1 gamescope -W 1920 -- %command% --fullscreen`), and the
//! words after it are its arguments.

/// What the launch options give the game: variables to set, an optional wrapper command, and arguments to add.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Options {
    pub env: Vec<(String, String)>,
    pub wrapper: Vec<String>,
    pub args: Vec<String>,
}

/// Where the game's command goes in the launch options.
pub const COMMAND: &str = "%command%";

// Why launch options can't be used. Fixed texts, so the window can translate them as they are.
pub const TWICE: &str = "Put %command% in your launch options only once.";
pub const NOT_VARIABLE: &str = "Before %command%, launch options can set variables (NAME=value) and a program to start the game through, like gamemoderun. The game's own options go after %command%.";
pub const BAD_NAME: &str = "A variable's name can only have letters, digits and _, and can't start with a digit.";
pub const OWN_NAME: &str = "Names starting with RECOMPLAUNCHER are the launcher's own, so launch options can't set them.";
/// Play, when the saved options can't be read (written by hand, or by another version).
pub const UNREADABLE: &str = "This game's launch options can't be read. Change them on its Manage tab.";

/// The player's launch options, or why they can't be used, in words the player can act on.
pub fn parse(text: &str) -> Result<Options, String> {
    let words = crate::split_args(text);
    let at = words.iter().position(|w| w == COMMAND);
    let Some(at) = at else {
        return Ok(Options { env: vec![], wrapper: vec![], args: crate::join_paths(words) });
    };
    if words[at + 1..].iter().any(|w| w == COMMAND) {
        return Err(TWICE.into());
    }
    let mut env = vec![];
    let mut wrapper = vec![];
    for word in &words[..at] {
        if !wrapper.is_empty() {
            wrapper.push(word.clone());
            continue;
        }
        // Paths containing `=` (like `/opt/a=b/wrap` or `C:\a=b\wrap.exe`) are wrapper executables,
        // not variable assignments.
        let is_path = word.split_once('=').is_some_and(|(lhs, _)| lhs.contains('/') || lhs.contains('\\'));
        if word.contains('=') && !is_path {
            env.push(variable(word)?);
            continue;
        }
        // A flag before %command% (like `--fullscreen %command%`) is almost certainly a game option
        // placed on the wrong side, not a wrapper program.
        if word.is_empty() || word.starts_with('-') {
            return Err(NOT_VARIABLE.into());
        }
        wrapper.push(word.clone());
    }
    let args = crate::join_paths(words[at + 1..].to_vec());
    Ok(Options { env, wrapper, args })
}

/// One `NAME=value` before `%command%`.
fn variable(word: &str) -> Result<(String, String), String> {
    let Some((name, value)) = word.split_once('=') else {
        return Err(NOT_VARIABLE.into());
    };
    if !crate::profile::env_name_shape(name) {
        return Err(BAD_NAME.into());
    }
    // The launcher's own variables tell the game how it was started; a game must be able to trust them.
    if name.to_ascii_uppercase().starts_with("RECOMPLAUNCHER") {
        return Err(OWN_NAME.into());
    }
    Ok((name.to_string(), value.to_string()))
}

/// Launch options after the game's folder moves from `from` to `to`: a place inside the old folder
/// (a disc the player keeps there, written by the move to one road) becomes the same place in the
/// new one. Only the whole folder name counts, at the start of a word or of its value after the first
/// `=`, so `/Games/Foo` never touches `/Games/FooBar` or `/backup/Games/Foo`.
/// Text that names no place inside the old folder stays exactly as the player wrote it.
pub fn rebase(text: &str, from: &std::path::Path, to: &std::path::Path) -> String {
    let (f, t) = (from.to_string_lossy().into_owned(), to.to_string_lossy().into_owned());
    let Ok(o) = parse(text) else { return text.to_string() };
    if f.is_empty() || f == t {
        return text.to_string();
    }
    // A word that is the old folder, or starts with it and a separator, possibly after NAME= or --flag=.
    let fix = |w: &str| -> Option<String> {
        let at = |i: usize| -> Option<String> {
            let after = w[i..].strip_prefix(f.as_str())?;
            (after.is_empty() || after.starts_with(['/', '\\'])).then(|| format!("{}{t}{after}", &w[..i]))
        };
        at(0).or_else(|| w.find('=').and_then(|e| at(e + 1)))
    };
    let env: Vec<(String, String)> = o.env.iter().map(|(k, v)| (k.clone(), fix(v).unwrap_or_else(|| v.clone()))).collect();
    let wrapper: Vec<String> = o.wrapper.iter().map(|w| fix(w).unwrap_or_else(|| w.clone())).collect();
    let args: Vec<String> = o.args.iter().map(|a| fix(a).unwrap_or_else(|| a.clone())).collect();
    if env == o.env && wrapper == o.wrapper && args == o.args {
        return text.to_string();
    }
    let q = |s: &str| if s.is_empty() || s.chars().any(char::is_whitespace) { format!("\"{s}\"") } else { s.to_string() };
    let args = args.iter().map(|a| q(a)).collect::<Vec<_>>().join(" ");
    if crate::split_args(text).iter().any(|w| w == COMMAND) {
        let mut before: Vec<String> = env.iter().map(|(k, v)| format!("{k}={}", q(v))).collect();
        before.extend(wrapper.iter().map(|w| q(w)));
        let before = before.join(" ");
        format!("{before} {COMMAND} {args}").trim().to_string()
    } else {
        args
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_in_the_games_folder_follows_it_when_it_moves() {
        use std::path::Path;
        let (from, to) = (Path::new("/old/Games/Foo"), Path::new("/new drive/Games/Foo"));
        assert_eq!(rebase("--iso \"/old/Games/Foo/My Disc.iso\" -v", from, to), "--iso \"/new drive/Games/Foo/My Disc.iso\" -v");
        // A new folder with a space is quoted, so it stays one argument.
        let moved = rebase("DISC=/old/Games/Foo/d.iso %command% --root=/old/Games/Foo", from, to);
        assert_eq!(moved, "DISC=\"/new drive/Games/Foo/d.iso\" %command% \"--root=/new drive/Games/Foo\"");
        assert_eq!(parse(&moved).unwrap(), Options { env: vec![("DISC".into(), "/new drive/Games/Foo/d.iso".into())], wrapper: vec![], args: vec!["--root=/new drive/Games/Foo".into()] });
        // Another folder that starts the same, and text with nothing of the old folder, stay as written.
        assert_eq!(rebase("--iso /old/Games/FooBar/d.iso", from, to), "--iso /old/Games/FooBar/d.iso");
        // A different place whose path only ends with the old folder's stays as written too.
        assert_eq!(
            rebase("--iso /backup/old/Games/Foo/d.iso --root=/mnt/old/Games/Foo", from, to),
            "--iso /backup/old/Games/Foo/d.iso --root=/mnt/old/Games/Foo"
        );
        assert_eq!(rebase("DISC=/backup/old/Games/Foo %command%", from, to), "DISC=/backup/old/Games/Foo %command%");
        assert_eq!(rebase("  --fullscreen   -v", from, to), "  --fullscreen   -v");
    }

    fn ok(text: &str) -> Options {
        parse(text).unwrap()
    }

    #[test]
    fn text_without_command_is_arguments_as_before() {
        assert_eq!(ok("--fullscreen -v"), Options { env: vec![], wrapper: vec![], args: vec!["--fullscreen".into(), "-v".into()] });
    }

    #[test]
    fn an_equals_sign_without_command_stays_an_argument() {
        assert_eq!(ok("--res=1080 NAME=value"), Options { env: vec![], wrapper: vec![], args: vec!["--res=1080".into(), "NAME=value".into()] });
    }

    #[test]
    fn empty_options_give_nothing() {
        assert_eq!(ok("   "), Options::default());
    }

    #[test]
    fn variables_before_command_and_arguments_after() {
        let o = ok(r#"ICO_ISO="D:\My Games\ico.iso" PROTON_LOG=1 %command% --fullscreen"#);
        assert_eq!(o.env, vec![("ICO_ISO".to_string(), r"D:\My Games\ico.iso".to_string()), ("PROTON_LOG".to_string(), "1".to_string())]);
        assert_eq!(o.args, vec!["--fullscreen".to_string()]);
    }

    #[test]
    fn command_alone_gives_nothing() {
        assert_eq!(ok("%command%"), Options::default());
    }

    #[test]
    fn a_variable_can_be_empty() {
        assert_eq!(ok("LD_PRELOAD= %command%").env, vec![("LD_PRELOAD".to_string(), String::new())]);
    }

    #[test]
    fn a_value_keeps_its_own_equals_signs() {
        assert_eq!(ok("DXVK_CONFIG=dxgi.syncInterval=1 %command%").env, vec![("DXVK_CONFIG".to_string(), "dxgi.syncInterval=1".to_string())]);
    }

    #[test]
    fn a_flag_before_command_is_refused() {
        assert_eq!(parse("--fullscreen %command%").unwrap_err(), NOT_VARIABLE);
    }

    #[test]
    fn a_name_has_to_look_like_a_name() {
        assert_eq!(parse("1ICO=x %command%").unwrap_err(), BAD_NAME);
        assert_eq!(parse("=x %command%").unwrap_err(), BAD_NAME);
    }

    #[test]
    fn the_launchers_own_names_are_refused() {
        assert_eq!(parse("RECOMPLAUNCHER_MODE=desktop %command%").unwrap_err(), OWN_NAME);
        assert_eq!(parse("recomplauncher=1 %command%").unwrap_err(), OWN_NAME);
    }

    #[test]
    fn command_only_once() {
        assert_eq!(parse("A=1 %command% %command%").unwrap_err(), TWICE);
    }

    #[test]
    fn wrapper_command_before_command() {
        let o = ok("gamemoderun %command%");
        assert_eq!(o, Options { env: vec![], wrapper: vec!["gamemoderun".into()], args: vec![] });
    }

    #[test]
    fn variables_and_wrapper_with_flags_before_command() {
        let o = ok("PROTON_LOG=1 gamescope -W 1920 -H 1080 -- %command% --fullscreen");
        assert_eq!(o.env, vec![("PROTON_LOG".to_string(), "1".to_string())]);
        assert_eq!(o.wrapper, vec!["gamescope", "-W", "1920", "-H", "1080", "--"]);
        assert_eq!(o.args, vec!["--fullscreen"]);
    }

    #[test]
    fn chained_wrappers_before_command() {
        let o = ok("mangohud --dlsym gamemoderun %command%");
        assert_eq!(o.env, vec![]);
        assert_eq!(o.wrapper, vec!["mangohud", "--dlsym", "gamemoderun"]);
        assert_eq!(o.args, Vec::<String>::new());
    }

    #[test]
    fn wrapper_command_is_preserved_when_rebasing() {
        use std::path::Path;
        let (from, to) = (Path::new("/old/Games/Foo"), Path::new("/new drive/Games/Foo"));
        let moved = rebase("DISC=/old/Games/Foo/d.iso gamemoderun %command% --root=/old/Games/Foo", from, to);
        assert_eq!(moved, "DISC=\"/new drive/Games/Foo/d.iso\" gamemoderun %command% \"--root=/new drive/Games/Foo\"");
        let parsed = ok(&moved);
        assert_eq!(parsed.wrapper, vec!["gamemoderun"]);
    }

    #[test]
    fn wrapper_executable_path_containing_equals_is_not_treated_as_variable() {
        let o = ok("/opt/a=b/wrap %command% --fullscreen");
        assert_eq!(o.env, vec![]);
        assert_eq!(o.wrapper, vec!["/opt/a=b/wrap"]);
        assert_eq!(o.args, vec!["--fullscreen"]);

        let win = ok(r#"C:\a=b\wrap.exe %command%"#);
        assert_eq!(win.env, vec![]);
        assert_eq!(win.wrapper, vec![r"C:\a=b\wrap.exe"]);
    }
}
