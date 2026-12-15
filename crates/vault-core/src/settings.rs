//! The app's own settings (kept out of the vault): recent vaults, per-vault preferences (favourites, daily notes,
//! templates) and app preferences. Stored as JSON in the OS app-config folder.

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::Result;

/// How many recent vaults the welcome screen lists.
pub const MAX_RECENT: usize = 10;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Absolute paths, the most recent first.
    pub recent_vaults: Vec<String>,
    /// The vault reopened at start, if it still exists.
    pub last_vault: Option<String>,
    /// Preferences of each vault, by its absolute path.
    pub vaults: BTreeMap<String, VaultPrefs>,
    pub app: AppPrefs,
}

/// What belongs to one vault but is not part of its files.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VaultPrefs {
    /// Pinned notes and folders (vault paths), in the order they were added.
    pub favourites: Vec<String>,
    pub daily_folder: String,
    /// `YYYY-MM-DD` tokens (see `templates::format_moment`).
    pub daily_format: String,
    pub daily_template: Option<String>,
    pub templates_folder: String,
    /// Where Quick Capture appends: a note path.
    pub inbox: String,
    /// The Git remote the vault syncs with (docs/adr/0009-encrypted-git-sync.md); none turns sync off.
    pub sync_remote: Option<String>,
    pub sync_branch: String,
}

impl Default for VaultPrefs {
    fn default() -> Self {
        Self {
            favourites: Vec::new(),
            daily_folder: "Daily".into(),
            daily_format: "YYYY-MM-DD".into(),
            daily_template: None,
            templates_folder: "Templates".into(),
            inbox: "Inbox.md".into(),
            sync_remote: None,
            sync_branch: "main".into(),
        }
    }
}

/// Preferences of the app itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppPrefs {
    /// `live`, `split` or `source`.
    pub editor_mode: String,
    /// Minutes without input before an encrypted vault locks again; 0 never.
    pub auto_lock_minutes: u32,
    /// Lock every vault when the computer sleeps or the screen locks.
    pub lock_on_sleep: bool,
    /// The global Quick Capture shortcut, as Tauri writes it.
    pub quick_capture_shortcut: String,
    pub check_updates: bool,
    /// Local semantic search through Ollama (docs/adr/0010-local-semantic-search.md); off by default.
    pub semantic_enabled: bool,
    pub semantic_model: String,
    pub ollama_port: u16,
}

impl Default for AppPrefs {
    fn default() -> Self {
        Self {
            editor_mode: "live".into(),
            auto_lock_minutes: 10,
            lock_on_sleep: true,
            quick_capture_shortcut: "CommandOrControl+Shift+N".into(),
            check_updates: true,
            semantic_enabled: false,
            semantic_model: crate::semantic::DEFAULT_MODEL.into(),
            ollama_port: crate::semantic::DEFAULT_PORT,
        }
    }
}

impl Settings {
    /// Reads the file; a missing file gives the defaults.
    pub fn load(path: &Path) -> Result<Self> {
        match fs::read_to_string(path) {
            Ok(text) => Ok(serde_json::from_str(&text)?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e.into()),
        }
    }

    /// Writes the file atomically, creating its folder.
    pub fn save(&self, path: &Path) -> Result<()> {
        let dir = path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(dir)?;
        let mut temp = tempfile::NamedTempFile::new_in(dir)?;
        temp.write_all(serde_json::to_string_pretty(self)?.as_bytes())?;
        temp.persist(path).map_err(|e| e.error)?;
        Ok(())
    }

    /// Puts `vault` first in the recent list and makes it the one reopened at start.
    pub fn remember_vault(&mut self, vault: &str) {
        self.recent_vaults.retain(|v| v != vault);
        self.recent_vaults.insert(0, vault.to_owned());
        self.recent_vaults.truncate(MAX_RECENT);
        self.last_vault = Some(vault.to_owned());
    }

    /// The preferences of a vault (the defaults until something is changed).
    pub fn vault(&self, vault: &str) -> VaultPrefs {
        self.vaults.get(vault).cloned().unwrap_or_default()
    }

    /// Adds `path` to the favourites of `vault`, or removes it when it is there; true when it is now a favourite.
    pub fn toggle_favourite(&mut self, vault: &str, path: &str) -> bool {
        let prefs = self.vaults.entry(vault.to_owned()).or_default();
        if let Some(i) = prefs.favourites.iter().position(|f| f == path) {
            prefs.favourites.remove(i);
            false
        } else {
            prefs.favourites.push(path.to_owned());
            true
        }
    }

    /// Keeps favourites pointing at a note or folder after it was renamed or moved (or drops them when trashed).
    pub fn favourites_moved(&mut self, vault: &str, from: &str, to: Option<&str>) {
        if let Some(prefs) = self.vaults.get_mut(vault) {
            prefs.favourites = prefs
                .favourites
                .drain(..)
                .filter_map(|f| {
                    let inside = f == from || f.starts_with(&format!("{from}/"));
                    match (inside, to) {
                        (false, _) => Some(f),
                        (true, Some(to)) => Some(format!("{to}{}", &f[from.len()..])),
                        (true, None) => None,
                    }
                })
                .collect();
        }
    }

    /// Drops a vault from the list (the user removed it, or it no longer exists).
    pub fn forget_vault(&mut self, vault: &str) {
        self.recent_vaults.retain(|v| v != vault);
        if self.last_vault.as_deref() == Some(vault) {
            self.last_vault = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_gives_defaults_and_a_save_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config").join("settings.json");
        let mut settings = Settings::load(&path).unwrap();
        assert_eq!(settings, Settings::default());
        settings.remember_vault("/notes");
        settings.save(&path).unwrap();
        assert_eq!(Settings::load(&path).unwrap(), settings);
    }

    #[test]
    fn recent_vaults_are_unique_newest_first_and_capped() {
        let mut settings = Settings::default();
        for i in 0..12 {
            settings.remember_vault(&format!("/v{i}"));
        }
        settings.remember_vault("/v5");
        assert_eq!(settings.recent_vaults.len(), MAX_RECENT);
        assert_eq!(settings.recent_vaults[0], "/v5");
        assert_eq!(settings.recent_vaults.iter().filter(|v| *v == "/v5").count(), 1);
        settings.forget_vault("/v5");
        assert_eq!(settings.last_vault, None);
        assert!(!settings.recent_vaults.contains(&"/v5".to_owned()));
    }

    #[test]
    fn favourites_toggle_and_follow_moves() {
        let mut settings = Settings::default();
        assert!(settings.toggle_favourite("/v", "Projects"));
        assert!(settings.toggle_favourite("/v", "Projects/Plan.md"));
        assert!(settings.toggle_favourite("/v", "Inbox.md"));
        settings.favourites_moved("/v", "Projects", Some("Work/Projects"));
        assert_eq!(
            settings.vault("/v").favourites,
            ["Work/Projects", "Work/Projects/Plan.md", "Inbox.md"]
        );
        settings.favourites_moved("/v", "Inbox.md", None);
        assert!(!settings.toggle_favourite("/v", "Work/Projects"));
        assert_eq!(settings.vault("/v").favourites, ["Work/Projects/Plan.md"]);
        assert_eq!(settings.vault("/other").daily_folder, "Daily");
    }
}
