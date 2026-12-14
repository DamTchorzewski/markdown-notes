//! The app's own settings (not the vault's): the recent vaults. Stored as JSON in the OS app-config folder.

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
}
