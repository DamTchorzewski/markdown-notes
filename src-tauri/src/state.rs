//! What the app keeps between commands: the open vault with its index and watcher, and the settings file.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use vault_core::{Index, Settings, Vault, VaultError};

use crate::watcher::VaultWatcher;

/// A vault and what belongs to it while it is open.
pub struct OpenVault {
    pub vault: Vault,
    pub index: Index,
    /// Kept alive while the vault is open; dropping it stops the watcher.
    pub _watcher: Option<VaultWatcher>,
}

pub struct AppState {
    open: Mutex<Option<OpenVault>>,
    settings_path: PathBuf,
    cache_dir: PathBuf,
}

impl AppState {
    pub fn new(settings_path: PathBuf, cache_dir: PathBuf) -> Self {
        Self {
            open: Mutex::new(None),
            settings_path,
            cache_dir,
        }
    }

    /// Runs `f` on the open vault; an error when no vault is open.
    pub fn with_vault<T>(&self, f: impl FnOnce(&Vault) -> Result<T, VaultError>) -> Result<T, VaultError> {
        self.with_open(|open| f(&open.vault))
    }

    /// Runs `f` on the open vault and its index.
    pub fn with_open<T>(&self, f: impl FnOnce(&mut OpenVault) -> Result<T, VaultError>) -> Result<T, VaultError> {
        let mut guard = self.open.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let open = guard
            .as_mut()
            .ok_or_else(|| VaultError::NotFound("no vault is open".into()))?;
        f(open)
    }

    pub fn set_open(&self, open: Option<OpenVault>) {
        *self.open.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = open;
    }

    /// The index file of a vault: one per vault in the OS cache folder, named by a hash of its path.
    pub fn index_path(&self, vault_root: &Path) -> PathBuf {
        self.cache_dir.join("index").join(format!(
            "{:016x}.sqlite",
            fnv1a(vault_root.to_string_lossy().as_bytes())
        ))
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

/// A stable hash (unlike `DefaultHasher`), so the same vault finds its index after an update.
fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |hash, &b| {
        (hash ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}
