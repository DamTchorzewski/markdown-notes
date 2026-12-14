//! What the app keeps between commands: the vault open in each window (with its index, watcher and unlocked keys)
//! and the settings file.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use vault_core::crypto::Key;
use vault_core::snapshots::{Snapshots, fnv1a};
use vault_core::{Index, Settings, Vault, VaultError};

use crate::watcher::VaultWatcher;

/// A vault and what belongs to it while it is open in a window.
pub struct OpenVault {
    pub vault: Vault,
    pub index: Index,
    pub snapshots: Snapshots,
    /// Kept alive while the vault is open; dropping it stops the watcher.
    pub _watcher: Option<VaultWatcher>,
    /// The vault key while an encrypted vault is unlocked.
    pub vault_key: Option<vault_core::age::x25519::Identity>,
    /// Passphrases of single encrypted notes opened in this session, by path.
    pub note_keys: HashMap<String, vault_core::age::secrecy::SecretString>,
    /// The last command, for the auto-lock.
    pub last_activity: Instant,
}

impl OpenVault {
    /// The key that opens an encrypted note, if it is unlocked.
    pub fn key_for(&self, rel: &str) -> Option<Key> {
        if let Some(passphrase) = self.note_keys.get(rel) {
            return Some(Key::Passphrase(passphrase.clone()));
        }
        self.vault_key.clone().map(Key::Vault)
    }

    /// Forgets every key (auto-lock, "Lock now", closing the vault).
    pub fn lock(&mut self) {
        self.vault_key = None;
        self.note_keys.clear();
    }

    pub fn is_unlocked(&self) -> bool {
        self.vault_key.is_some() || !self.note_keys.is_empty()
    }
}

pub struct AppState {
    /// By window label.
    open: Mutex<BTreeMap<String, OpenVault>>,
    /// The path each window opened its vault with (the key of its preferences in the settings).
    paths: Mutex<BTreeMap<String, String>>,
    settings_path: PathBuf,
    cache_dir: PathBuf,
    data_dir: PathBuf,
    settings_lock: Mutex<()>,
}

impl AppState {
    pub fn new(settings_path: PathBuf, cache_dir: PathBuf, data_dir: PathBuf) -> Self {
        Self {
            open: Mutex::new(BTreeMap::new()),
            paths: Mutex::new(BTreeMap::new()),
            settings_path,
            cache_dir,
            data_dir,
            settings_lock: Mutex::new(()),
        }
    }

    /// Runs `f` on the vault open in `window`; an error when none is open. Counts as activity for the auto-lock.
    pub fn with_open<T>(
        &self,
        window: &str,
        f: impl FnOnce(&mut OpenVault) -> Result<T, VaultError>,
    ) -> Result<T, VaultError> {
        let mut guard = self.open.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let open = guard
            .get_mut(window)
            .ok_or_else(|| VaultError::NotFound("no vault is open".into()))?;
        open.last_activity = Instant::now();
        f(open)
    }

    /// Runs `f` on every open vault (the auto-lock timer, the watcher), without counting as activity.
    pub fn for_each_open(&self, mut f: impl FnMut(&str, &mut OpenVault)) {
        let mut guard = self.open.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        for (label, open) in guard.iter_mut() {
            f(label, open);
        }
    }

    pub fn set_open(&self, window: &str, open: Option<(OpenVault, String)>) {
        let mut guard = self.open.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut paths = self.paths.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        match open {
            Some((vault, path)) => {
                guard.insert(window.to_owned(), vault);
                paths.insert(window.to_owned(), path);
            }
            None => {
                guard.remove(window);
                paths.remove(window);
            }
        }
    }

    /// The path the vault of `window` was opened with.
    pub fn vault_path(&self, window: &str) -> Result<String, VaultError> {
        self.paths
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(window)
            .cloned()
            .ok_or_else(|| VaultError::NotFound("no vault is open".into()))
    }

    /// The index file of a vault: one per vault in the OS cache folder, named by a hash of its path.
    pub fn index_path(&self, vault_root: &Path) -> PathBuf {
        self.cache_dir.join("index").join(format!(
            "{:016x}.sqlite",
            fnv1a(vault_root.to_string_lossy().as_bytes())
        ))
    }

    /// The snapshot folder of a vault, in the app data folder (never in the vault).
    pub fn snapshots_dir(&self, vault_root: &Path) -> PathBuf {
        self.data_dir
            .join("snapshots")
            .join(format!("{:016x}", fnv1a(vault_root.to_string_lossy().as_bytes())))
    }

    pub fn load_settings(&self) -> Result<Settings, VaultError> {
        Settings::load(&self.settings_path)
    }

    pub fn update_settings(&self, f: impl FnOnce(&mut Settings)) -> Result<Settings, VaultError> {
        let _guard = self
            .settings_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut settings = self.load_settings().unwrap_or_default();
        f(&mut settings);
        settings.save(&self.settings_path)?;
        Ok(settings)
    }
}
