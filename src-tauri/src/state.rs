//! What the app keeps between commands: the vault open in each window (with its index, watcher and unlocked keys)
//! and the settings file.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use vault_core::age::secrecy::SecretString;
use vault_core::age::x25519::Identity;
use vault_core::crypto::{self, Key};
use vault_core::index::Backlink;
use vault_core::pending_links::{self, EncryptedLinks};
use vault_core::snapshots::{Snapshots, fnv1a};
use vault_core::unlocked::UnlockedIndex;
use vault_core::{Index, Settings, Vault, VaultError};

use crate::watcher::VaultWatcher;

/// A vault and what belongs to it while it is open in a window.
pub struct OpenVault {
    pub vault: Vault,
    /// The index file in the cache folder: plain notes only, never the text of an encrypted one.
    pub index: Index,
    /// While a key is unlocked: plain and encrypted notes, in memory only. Queries use it instead of `index`.
    pub unlocked: Option<UnlockedIndex>,
    pub snapshots: Snapshots,
    /// Kept alive while the vault is open; dropping it stops the watcher.
    pub _watcher: Option<VaultWatcher>,
    /// The vault key while an encrypted vault is unlocked.
    pub vault_key: Option<Identity>,
    /// Passphrases of single encrypted notes opened in this session, by path.
    pub note_keys: HashMap<String, SecretString>,
    /// The last command, for the auto-lock.
    pub last_activity: Instant,
}

impl OpenVault {
    /// The key that opens an encrypted note, if it is unlocked.
    pub fn key_for(&self, rel: &str) -> Option<Key> {
        key_for(self.vault_key.as_ref(), &self.note_keys, rel)
    }

    /// Forgets every key and the in-memory index with the decrypted text (auto-lock, "Lock now", closing).
    pub fn lock(&mut self) {
        self.vault_key = None;
        self.note_keys.clear();
        self.unlocked = None;
    }

    /// The index to query: the in-memory one while unlocked, else the file.
    pub fn index(&self) -> &Index {
        self.unlocked.as_ref().map_or(&self.index, UnlockedIndex::index)
    }

    pub fn backlinks(&self, rel: &str) -> Result<Vec<Backlink>, VaultError> {
        match &self.unlocked {
            Some(unlocked) => unlocked.backlinks(&self.vault, rel),
            None => self.index.backlinks(&self.vault, rel),
        }
    }

    pub fn unlinked_mentions(&self, rel: &str) -> Result<Vec<Backlink>, VaultError> {
        match &self.unlocked {
            Some(unlocked) => unlocked.unlinked_mentions(&self.vault, rel),
            None => self.index.unlinked_mentions(&self.vault, rel),
        }
    }

    /// Builds the in-memory index again after a key was unlocked or files moved; drops it when nothing is unlocked.
    pub fn reindex_unlocked(&mut self) -> Result<(), VaultError> {
        let previous = self.unlocked.take();
        if self.is_unlocked() {
            let (vault_key, note_keys) = (self.vault_key.as_ref(), &self.note_keys);
            let keys = |rel: &str| key_for(vault_key, note_keys, rel);
            let mut unlocked = UnlockedIndex::build(&self.vault, &keys, previous)?;
            // Renames made while a note was locked reach its links now.
            pending_links::apply_pending(&self.vault, &mut unlocked, &keys)?;
            self.unlocked = Some(unlocked);
        }
        Ok(())
    }

    /// After a rename or move: links inside encrypted notes follow, now or when they are unlocked.
    pub fn encrypted_links_moved(
        &mut self,
        notes: &[String],
        from: &str,
        to: &str,
    ) -> Result<EncryptedLinks, VaultError> {
        let (vault_key, note_keys) = (self.vault_key.as_ref(), &self.note_keys);
        let keys = |rel: &str| key_for(vault_key, note_keys, rel);
        pending_links::after_move(&self.vault, self.unlocked.as_mut(), &keys, notes, from, to)
    }

    /// One note changed (written by the app or seen by the watcher): both indexes follow.
    pub fn refresh(&mut self, rel: &str) -> Result<(), VaultError> {
        if !crypto::is_encrypted_note(rel) {
            self.index.refresh(&self.vault, rel)?;
        }
        if let Some(unlocked) = self.unlocked.as_mut() {
            let (vault_key, note_keys) = (self.vault_key.as_ref(), &self.note_keys);
            unlocked.refresh(&self.vault, rel, &|r: &str| key_for(vault_key, note_keys, r))?;
        }
        Ok(())
    }

    /// The app saved an encrypted note: the in-memory index takes the new text as it is.
    pub fn written_encrypted(&mut self, rel: &str, text: &str) -> Result<(), VaultError> {
        match self.unlocked.as_mut() {
            Some(unlocked) => unlocked.written(&self.vault, rel, text),
            None => Ok(()),
        }
    }

    /// Notes under `prefix` left the vault (trash, encryption of a plain note).
    pub fn forget(&mut self, prefix: &str) -> Result<(), VaultError> {
        self.index.forget(prefix)?;
        match self.unlocked.as_mut() {
            Some(unlocked) => unlocked.forget(prefix),
            None => Ok(()),
        }
    }

    /// Many files changed (restore, import, the watcher): both indexes catch up with the disk.
    pub fn sync(&mut self) -> Result<(), VaultError> {
        self.index.sync(&self.vault)?;
        self.reindex_unlocked()
    }

    /// A note or folder moved: the passphrases of notes under it follow, then the in-memory index.
    pub fn moved(&mut self, from: &str, to: &str) -> Result<(), VaultError> {
        let folder = format!("{from}/");
        let moved: Vec<String> = self
            .note_keys
            .keys()
            .filter(|k| *k == from || k.starts_with(&folder))
            .cloned()
            .collect();
        for old in moved {
            if let Some(passphrase) = self.note_keys.remove(&old) {
                self.note_keys.insert(format!("{to}{}", &old[from.len()..]), passphrase);
            }
        }
        if self.unlocked.is_some() {
            self.reindex_unlocked()?;
        }
        Ok(())
    }

    pub fn is_unlocked(&self) -> bool {
        self.vault_key.is_some() || !self.note_keys.is_empty()
    }
}

fn key_for(vault_key: Option<&Identity>, note_keys: &HashMap<String, SecretString>, rel: &str) -> Option<Key> {
    if let Some(passphrase) = note_keys.get(rel) {
        return Some(Key::Passphrase(passphrase.clone()));
    }
    vault_key.cloned().map(Key::Vault)
}

pub struct AppState {
    /// Unlocked sync keys, by vault path (in memory only, like the vault key).
    pub sync_keys: Mutex<HashMap<String, std::sync::Arc<vault_core::sync::SyncKey>>>,
    /// The time of the last successful sync, by vault path (ms since 1970).
    pub last_sync: Mutex<HashMap<String, i64>>,
    /// Vaults with a sync or a semantic update running, so a second one waits for the first.
    pub busy: Mutex<std::collections::HashSet<String>>,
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
            sync_keys: Mutex::new(HashMap::new()),
            last_sync: Mutex::new(HashMap::new()),
            busy: Mutex::new(std::collections::HashSet::new()),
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
        if let Some((vault, path)) = open {
            guard.insert(window.to_owned(), vault);
            paths.insert(window.to_owned(), path);
        } else {
            guard.remove(window);
            paths.remove(window);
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

    /// The local Git clone and sync state of a vault, in the app data folder.
    pub fn sync_dir(&self, vault_root: &Path) -> PathBuf {
        self.data_dir
            .join("sync")
            .join(format!("{:016x}", fnv1a(vault_root.to_string_lossy().as_bytes())))
    }

    /// The semantic index of a vault, in the cache folder (it can be rebuilt at any time).
    pub fn semantic_path(&self, vault_root: &Path) -> PathBuf {
        self.cache_dir.join("semantic").join(format!(
            "{:016x}.sqlite",
            fnv1a(vault_root.to_string_lossy().as_bytes())
        ))
    }

    /// The vault of `window`, as a copy that can be used without holding the lock (long sync or embedding runs).
    pub fn vault_of(&self, window: &str) -> Result<Vault, VaultError> {
        self.with_open(window, |o| Ok(o.vault.clone()))
    }

    /// Marks `key` busy until the guard is dropped; `None` when it already is.
    pub fn start_busy(&self, key: String) -> Option<BusyGuard<'_>> {
        let mut busy = self.busy.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        busy.insert(key.clone()).then_some(BusyGuard { state: self, key })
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

/// Clears a busy mark when dropped.
pub struct BusyGuard<'a> {
    state: &'a AppState,
    key: String,
}

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.state
            .busy
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&self.key);
    }
}
