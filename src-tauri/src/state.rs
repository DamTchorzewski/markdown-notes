//! What the app keeps between commands: the open vault and the settings file.

use std::path::PathBuf;
use std::sync::Mutex;

use vault_core::{Settings, Vault, VaultError};

pub struct AppState {
    vault: Mutex<Option<Vault>>,
    settings_path: PathBuf,
}

impl AppState {
    pub fn new(settings_path: PathBuf) -> Self {
        Self {
            vault: Mutex::new(None),
            settings_path,
        }
    }

    /// Runs `f` on the open vault; an error when no vault is open.
    pub fn with_vault<T>(&self, f: impl FnOnce(&Vault) -> Result<T, VaultError>) -> Result<T, VaultError> {
        let guard = self.vault.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let vault = guard
            .as_ref()
            .ok_or_else(|| VaultError::NotFound("no vault is open".into()))?;
        f(vault)
    }

    pub fn set_vault(&self, vault: Option<Vault>) {
        *self.vault.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = vault;
    }

    pub fn load_settings(&self) -> Result<Settings, VaultError> {
        Settings::load(&self.settings_path)
    }

    pub fn update_settings(&self, f: impl FnOnce(&mut Settings)) -> Result<Settings, VaultError> {
        let mut settings = self.load_settings().unwrap_or_default();
        f(&mut settings);
        settings.save(&self.settings_path)?;
        Ok(settings)
    }
}
