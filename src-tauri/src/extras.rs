//! Commands of the features that run long and outside the vault lock: encrypted Git sync and local semantic search.
//! Each runs on a blocking thread with a copy of the vault, so the window stays responsive. Every one has a twin in
//! `src/dev/fake-backend.ts`.

use std::sync::Arc;

use serde::Serialize;
use tauri::{Emitter, Manager, WebviewWindow};
use vault_core::age::secrecy::SecretString;
use vault_core::semantic::{Ollama, OllamaStatus, SemanticHit, SemanticIndex, UpdateReport};
use vault_core::sync::{self, SyncReport, SyncTarget};
use vault_core::{VaultError, crypto};

use crate::state::AppState;

type CommandResult<T> = Result<T, VaultError>;

/// Progress of a semantic update: `{ done, total }`.
pub const SEMANTIC_PROGRESS: &str = "semantic://progress";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    remote: Option<String>,
    branch: String,
    /// The sync key is in memory (the passphrase was given in this session).
    unlocked: bool,
    git_available: bool,
    /// ms since 1970.
    last_sync: Option<i64>,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

fn sync_status_of(state: &AppState, vault_path: &str) -> SyncStatus {
    let prefs = state.load_settings().unwrap_or_default().vault(vault_path);
    SyncStatus {
        remote: prefs.sync_remote,
        branch: prefs.sync_branch,
        unlocked: lock(&state.sync_keys).contains_key(vault_path),
        git_available: sync::git_available(),
        last_sync: lock(&state.last_sync).get(vault_path).copied(),
    }
}

fn lock<T>(mutex: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Runs `f` on a blocking thread and waits for it.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> CommandResult<T> + Send + 'static) -> CommandResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| VaultError::Io(std::io::Error::other(e.to_string())))?
}

#[tauri::command]
pub async fn sync_status(window: WebviewWindow) -> CommandResult<SyncStatus> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    blocking(move || {
        let state = app.state::<AppState>();
        let vault_path = state.vault_path(&label)?;
        Ok(sync_status_of(&state, &vault_path))
    })
    .await
}

/// Sets (or with `None` removes) the remote of the open vault. A different remote forgets the local clone, the state
/// of the last sync and the key in memory.
#[tauri::command]
pub async fn sync_configure(
    window: WebviewWindow,
    remote: Option<String>,
    branch: String,
) -> CommandResult<SyncStatus> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    blocking(move || {
        let state = app.state::<AppState>();
        let vault_path = state.vault_path(&label)?;
        let root = state.vault_of(&label)?.root().to_path_buf();
        let remote = remote.map(|r| r.trim().to_owned()).filter(|r| !r.is_empty());
        if let Some(remote) = &remote {
            sync::check_remote(remote)?;
        }
        let branch = branch.trim().to_owned();
        sync::check_branch(&branch)?;
        let old = state.load_settings().unwrap_or_default().vault(&vault_path);
        if old.sync_remote != remote || old.sync_branch != branch {
            let _busy = state
                .start_busy(vault_path.clone())
                .ok_or_else(|| VaultError::Sync("a sync is running".into()))?;
            sync::forget(&state.sync_dir(&root))?;
            lock(&state.sync_keys).remove(&vault_path);
            lock(&state.last_sync).remove(&vault_path);
        }
        state.update_settings(|s| {
            let prefs = s.vaults.entry(vault_path.clone()).or_default();
            prefs.sync_remote = remote;
            prefs.sync_branch = branch;
        })?;
        Ok(sync_status_of(&state, &vault_path))
    })
    .await
}

/// Opens the sync key of the remote with the passphrase (or makes it for an empty remote) and keeps it in memory.
#[tauri::command]
pub async fn sync_unlock(window: WebviewWindow, passphrase: String) -> CommandResult<SyncStatus> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    blocking(move || {
        let state = app.state::<AppState>();
        let vault_path = state.vault_path(&label)?;
        let root = state.vault_of(&label)?.root().to_path_buf();
        let target = target_of(&state, &vault_path)?;
        let _busy = state
            .start_busy(vault_path.clone())
            .ok_or_else(|| VaultError::Sync("a sync is running".into()))?;
        let key = sync::unlock(&state.sync_dir(&root), &target, &SecretString::from(passphrase))?;
        lock(&state.sync_keys).insert(vault_path.clone(), Arc::new(key));
        Ok(sync_status_of(&state, &vault_path))
    })
    .await
}

fn target_of(state: &AppState, vault_path: &str) -> CommandResult<SyncTarget> {
    let prefs = state.load_settings().unwrap_or_default().vault(vault_path);
    let remote = prefs
        .sync_remote
        .ok_or_else(|| VaultError::Sync("no remote is set".into()))?;
    Ok(SyncTarget {
        remote,
        branch: prefs.sync_branch,
    })
}

/// Syncs the open vault; `date` (`YYYY-MM-DD`, local) names conflict copies.
#[tauri::command]
pub async fn sync_now(window: WebviewWindow, date: String) -> CommandResult<SyncReport> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    blocking(move || {
        let state = app.state::<AppState>();
        let vault_path = state.vault_path(&label)?;
        let vault = state.vault_of(&label)?;
        let target = target_of(&state, &vault_path)?;
        let key = lock(&state.sync_keys)
            .get(&vault_path)
            .cloned()
            .ok_or(VaultError::Locked)?;
        let _busy = state
            .start_busy(vault_path.clone())
            .ok_or_else(|| VaultError::Sync("a sync is running".into()))?;
        let report = sync::sync(&vault, &state.sync_dir(vault.root()), &target, &key, &date)?;
        lock(&state.last_sync).insert(vault_path, now_ms());
        if report.pulled > 0 || !report.conflicts.is_empty() {
            state.with_open(&label, crate::state::OpenVault::sync)?;
        }
        Ok(report)
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticStatus {
    enabled: bool,
    model: String,
    ollama: OllamaStatus,
    /// Notes with vectors.
    notes: usize,
    /// Notes in the vault that could be embedded (plain notes).
    total: usize,
    /// The whole vault is encrypted: semantic search is not offered.
    encrypted_vault: bool,
}

fn ollama(state: &AppState) -> (bool, Ollama) {
    let prefs = state.load_settings().unwrap_or_default().app;
    (
        prefs.semantic_enabled,
        Ollama {
            port: prefs.ollama_port,
            model: prefs.semantic_model,
        },
    )
}

#[tauri::command]
pub async fn semantic_status(window: WebviewWindow) -> CommandResult<SemanticStatus> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    blocking(move || {
        let state = app.state::<AppState>();
        let vault = state.vault_of(&label)?;
        let (enabled, ollama) = ollama(&state);
        let encrypted_vault = crypto::has_vault_key(&vault);
        let path = state.semantic_path(vault.root());
        let notes = if path.is_file() {
            SemanticIndex::open(&path)?.len()?
        } else {
            0
        };
        Ok(SemanticStatus {
            enabled,
            ollama: if enabled {
                ollama.status()
            } else {
                OllamaStatus {
                    running: false,
                    models: Vec::new(),
                    has_model: false,
                }
            },
            model: ollama.model,
            notes,
            total: vault.notes_under("")?.len(),
            encrypted_vault,
        })
    })
    .await
}

/// Embeds the new and changed notes of the open vault; reports progress with [`SEMANTIC_PROGRESS`].
#[tauri::command]
pub async fn semantic_update(window: WebviewWindow) -> CommandResult<UpdateReport> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    blocking(move || {
        let state = app.state::<AppState>();
        let (enabled, ollama) = ollama(&state);
        if !enabled {
            return Err(VaultError::Semantic("semantic search is turned off".into()));
        }
        let vault = state.vault_of(&label)?;
        let _busy = state
            .start_busy(format!("semantic:{}", vault.root().display()))
            .ok_or_else(|| VaultError::Semantic("an update is running".into()))?;
        let mut index = SemanticIndex::open(&state.semantic_path(vault.root()))?;
        index.update(&vault, &ollama, &mut |done, total| {
            let _ = window.emit_to(label.as_str(), SEMANTIC_PROGRESS, (done, total));
        })
    })
    .await
}

#[tauri::command]
pub async fn semantic_search(window: WebviewWindow, query: String, limit: usize) -> CommandResult<Vec<SemanticHit>> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    blocking(move || {
        let state = app.state::<AppState>();
        let (enabled, ollama) = ollama(&state);
        if !enabled {
            return Ok(Vec::new());
        }
        let vault = state.vault_of(&label)?;
        SemanticIndex::open(&state.semantic_path(vault.root()))?.search(&ollama, &query, limit.min(50))
    })
    .await
}

/// Drops the vectors of the open vault (turning the feature off, or a fresh start).
#[tauri::command]
pub async fn semantic_clear(window: WebviewWindow) -> CommandResult<()> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    blocking(move || {
        let state = app.state::<AppState>();
        let vault = state.vault_of(&label)?;
        let path = state.semantic_path(vault.root());
        match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    })
    .await
}
