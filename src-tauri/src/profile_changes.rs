//! Changing a game's settings files, several settings at once. A change goes into the file in memory
//! first (`Config::unsaved`), where everything that reads the settings sees it. So a row can show
//! what a change does before it's saved, a change the game can't take stops before anything is
//! written, and `write_changes` writes all of them together.

use super::{Bindings, File, Profile, Setting, WineFill};
use crate::library::same_path;
use serde_json::Value;
use std::path::{Path, PathBuf};

impl Profile {
    pub fn setting(&self, id: &str) -> Result<&Setting, String> {
        self.settings.iter().find(|s| s.id == id).ok_or_else(|| "That isn't one of its settings.".into())
    }

    fn file_to_change(&self, st: &Setting, install: &Path) -> Result<File, String> {
        self.config_file(&st.target, install).ok_or_else(|| "Its settings file couldn't be found.".into())
    }

    /// Two of a game's `config` entries can be the same file: both see the change.
    fn keep_unsaved(&mut self, install: &Path, f: File) {
        let same: Vec<bool> = self.config.iter().map(|c| self.open_config(c, install).is_some_and(|o| same_path(&o.path, &f.path))).collect();
        for (c, _) in self.config.iter_mut().zip(same).filter(|(_, same)| *same) {
            c.unsaved = Some(f.clone());
        }
    }

    /// What `prepare` writes before a start, as changes: the settings file may not exist before the
    /// first one, and a save that fails leaves this out too.
    pub fn change_to_prepared(&mut self, install: &Path, game: Option<&Path>) {
        let handed = self.handed(game);
        let through_proton = self.through_proton(install);
        let _w = WineFill::new(through_proton);
        for i in 0..self.config.len() {
            if let Some(mut f) = self.prepared(&self.config[i], install, handed.as_deref(), through_proton) {
                // For another entry with the same file, it's no longer a new one.
                f.existed = true;
                self.keep_unsaved(install, f);
            }
        }
    }

    /// One of a setting's choices. The caller keeps the pick of one on the command line.
    pub fn change_choice(&mut self, install: &Path, id: &str, choice: usize) -> Result<(), String> {
        let st = self.setting(id)?;
        let c = st.choices.get(choice).ok_or("That isn't one of its choices.")?;
        if st.target == "args" {
            return Ok(());
        }
        let mut f = self.file_to_change(st, install)?;
        for (k, v) in &c.set {
            f.set(k, v);
        }
        self.keep_unsaved(install, f);
        Ok(())
    }

    /// A slider's number, on a step and written its way, in the file's own style (quoted when the
    /// value there is).
    pub fn change_slider(&mut self, install: &Path, id: &str, value: f64) -> Result<(), String> {
        let st = self.setting(id)?;
        let sl = st.slider.as_ref().ok_or("That setting isn't a slider.")?;
        if !value.is_finite() {
            return Err("That isn't a number.".into());
        }
        let text = sl.text(sl.snap(value));
        if st.target == "args" {
            self.slider_vals.insert(id.into(), text);
            return Ok(());
        }
        let key = if sl.key.is_empty() { st.id.as_str() } else { sl.key.as_str() };
        let mut f = self.file_to_change(st, install)?;
        let quote = quote_of(&f, key).map(String::from).unwrap_or_default();
        f.set(key, &format!("{quote}{text}{quote}"));
        self.keep_unsaved(install, f);
        Ok(())
    }

    /// An action's keys, as its file names them. The one the player just `pressed` (its place in
    /// `keys`) has the launcher's name, and gets the one the file uses for that key.
    pub fn change_keys(&mut self, install: &Path, id: &str, action: &str, keys: &[String], pressed: Option<usize>) -> Result<(), String> {
        let st = self.setting(id)?;
        let b = st.bindings.as_ref().ok_or(NOT_KEYS)?;
        let at = b.actions.iter().position(|a| a.key == action).ok_or("That isn't one of its actions.")?;
        let mut f = self.file_to_change(st, install)?;
        let default = st.defaults.get(action).map(|d| b.split(d)).unwrap_or_default();
        // Every name this setting uses already, in the file and in the game's defaults.
        let present: Vec<String> = b.actions.iter().flat_map(|a| f.get(&a.key).into_iter().chain(st.defaults.get(&a.key).cloned())).flat_map(|v| b.split(&v)).collect();
        let named = keys.iter().enumerate().map(|(i, k)| if pressed == Some(i) { b.file_name(k.trim(), &present) } else { k.trim().to_string() });
        // The game's own keys can be more than an action may have otherwise.
        let out = keys_that_fit(b, named, b.max().max(default.len()));
        if out == self.bindings_now(st, install)[at] {
            return Ok(());
        }
        let text = Self::bind_text(&f, action, &out.join(b.sep()));
        f.set(action, &text);
        self.keep_unsaved(install, f);
        Ok(())
    }

    /// Reset to Default: the actions that aren't on the game's own keys, and those keys.
    pub fn keys_to_reset(&self, install: &Path, id: &str) -> Result<Vec<(String, Vec<String>)>, String> {
        let st = self.setting(id)?;
        let b = st.bindings.as_ref().ok_or(NOT_KEYS)?;
        let actions = b.actions.iter().zip(self.bindings_now(st, install));
        let own = |key: &str| st.defaults.get(key).map(|d| b.split(d));
        Ok(actions.filter_map(|(a, now)| own(&a.key).filter(|d| *d != now).map(|d| (a.key.clone(), d))).collect())
    }

    /// A value written the way its file writes them: quoted in JSON and TOML, and in an INI file
    /// when the value there was.
    fn bind_text(f: &File, key: &str, text: &str) -> String {
        if f.format == "json" {
            return Value::String(text.into()).to_string();
        }
        let always = (f.format == "toml").then_some('"');
        match quote_of(f, key).or(always) {
            Some(q) => format!("{q}{}{q}", text.replace(q, "")),
            None => text.into(),
        }
    }

    /// Every changed settings file, or none of them when one can't be written.
    pub fn write_changes(&self) -> Result<(), String> {
        let mut files: Vec<&File> = vec![];
        for f in self.config.iter().filter_map(|c| c.unsaved.as_ref()) {
            if !files.iter().any(|o| same_path(&o.path, &f.path)) {
                files.push(f);
            }
        }
        File::save_all(&files).map_err(|e| format!("Couldn't save its settings: {e}"))
    }
}

const NOT_KEYS: &str = "That setting isn't a list of keys.";

/// The quotes a value has in its file.
fn quote_of(f: &File, key: &str) -> Option<char> {
    let now = f.get(key)?;
    let now = now.trim();
    now.chars().next().filter(|c| matches!(c, '"' | '\'') && now.len() >= 2 && now.ends_with(*c))
}

/// Each key once, and no more than `max`.
fn keys_that_fit(b: &Bindings, named: impl Iterator<Item = String>, max: usize) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for k in named.filter(|k| !k.is_empty() && !k.contains(b.sep())) {
        if !out.iter().any(|o| o.eq_ignore_ascii_case(&k)) {
            out.push(k);
        }
    }
    out.truncate(max);
    out
}

impl File {
    /// Written here first, so the game never reads half a file.
    fn beside(&self) -> PathBuf {
        let mut name = self.path.as_os_str().to_os_string();
        name.push(".rltmp");
        name.into()
    }

    pub(super) fn write_beside(&self) -> std::io::Result<()> {
        if let Some(d) = self.path.parent() {
            std::fs::create_dir_all(d)?;
        }
        std::fs::write(self.beside(), self.text())
    }

    pub(super) fn put_in_place(&self) -> std::io::Result<()> {
        std::fs::rename(self.beside(), &self.path)
    }

    fn save_all(files: &[&File]) -> std::io::Result<()> {
        let before = files.iter().map(|f| f.bytes_now()).collect::<std::io::Result<Vec<_>>>()?;
        let written = files.iter().try_for_each(|f| f.write_beside());
        let saved = written.and_then(|()| files.iter().try_for_each(|f| f.put_in_place()));
        if saved.is_err() {
            files.iter().zip(before).for_each(|(f, was)| f.put_back(was));
        }
        saved
    }

    /// None when there's no file yet. One that can't be read couldn't be put back, so that's an error.
    fn bytes_now(&self) -> std::io::Result<Option<Vec<u8>>> {
        match std::fs::read(&self.path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            read => read.map(Some),
        }
    }

    fn put_back(&self, was: Option<Vec<u8>>) {
        let _ = std::fs::remove_file(self.beside());
        if self.bytes_now().is_ok_and(|now| now == was) {
            return;
        }
        let _ = match was {
            Some(bytes) => std::fs::write(&self.path, bytes),
            None => std::fs::remove_file(&self.path),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO_FILES: &str = r#"{"format":1,
        "config":[{"id":"main","format":"ini","file":[{"path":"{install}/a.ini"}]},{"id":"video","format":"ini","file":[{"path":"{install}/b.ini"}]}],
        "settings":[
            {"id":"lang","label":"Language","choices":[{"label":"English","set":{"lang":"en"}},{"label":"French","set":{"lang":"fr"}}]},
            {"id":"vol","label":"Volume","slider":{"min":0,"max":10,"step":1,"format":"%d"}},
            {"id":"fps","label":"Frame Rate","in":"video","choices":[{"label":"30","set":{"fps":"30"}},{"label":"60","set":{"fps":"60"}}]}]}"#;

    // A game's folder with the first of its two settings files in it.
    fn game(name: &str) -> (PathBuf, Profile) {
        let d = std::env::temp_dir().join(format!("rl-changes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.ini"), "lang=en\nvol=3\n").unwrap();
        (d, serde_json::from_str(TWO_FILES).unwrap())
    }

    fn text(d: &Path, file: &str) -> String {
        std::fs::read_to_string(d.join(file)).unwrap_or_default()
    }

    #[test]
    fn a_change_is_read_back_before_it_is_written() {
        let (d, mut p) = game("read-back");
        p.change_choice(&d, "lang", 1).unwrap();
        assert_eq!(p.current(&d, &Default::default())[0].0, 1);
        assert_eq!(text(&d, "a.ini"), "lang=en\nvol=3\n");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn changes_to_one_file_and_to_another_are_written_together() {
        let (d, mut p) = game("together");
        p.change_choice(&d, "lang", 1).unwrap();
        p.change_slider(&d, "vol", 7.0).unwrap();
        p.change_choice(&d, "fps", 1).unwrap();
        p.write_changes().unwrap();
        assert_eq!(text(&d, "a.ini"), "lang=fr\nvol=7\n");
        assert_eq!(text(&d, "b.ini"), "fps=60\n");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_that_cant_be_written_leaves_the_others_as_they_were() {
        let (d, mut p) = game("one-fails");
        // A folder has the second file's name.
        std::fs::create_dir_all(d.join("b.ini")).unwrap();
        p.change_choice(&d, "lang", 1).unwrap();
        p.change_choice(&d, "fps", 1).unwrap();
        assert!(p.write_changes().unwrap_err().starts_with("Couldn't save its settings: "));
        assert_eq!(text(&d, "a.ini"), "lang=en\nvol=3\n");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 2, "nothing half written stays behind");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_already_in_place_goes_back_when_a_later_one_fails() {
        let (d, p) = game("put-back");
        let mut f = p.config_file("main", &d).unwrap();
        f.set("lang", "fr");
        // The second time there's nothing beside it to put in place.
        File::save_all(&[&f, &f]).unwrap_err();
        assert_eq!(text(&d, "a.ini"), "lang=en\nvol=3\n");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn one_file_in_two_letter_cases_is_written_once() {
        let (d, _) = game("letter-case");
        let mut p: Profile = serde_json::from_str(&TWO_FILES.replace("b.ini", "A.INI")).unwrap();
        p.change_choice(&d, "lang", 1).unwrap();
        p.change_choice(&d, "fps", 1).unwrap();
        p.write_changes().unwrap();
        assert_eq!(text(&d, "a.ini"), "lang=fr\nvol=3\nfps=60\n");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn two_names_for_one_file_see_each_others_changes() {
        let (d, _) = game("one-file");
        let mut p: Profile = serde_json::from_str(&TWO_FILES.replace("b.ini", "a.ini")).unwrap();
        p.change_choice(&d, "lang", 1).unwrap();
        p.change_choice(&d, "fps", 1).unwrap();
        p.write_changes().unwrap();
        assert_eq!(text(&d, "a.ini"), "lang=fr\nvol=3\nfps=60\n");
        let _ = std::fs::remove_dir_all(&d);
    }
}
