//! Follows changes made outside the app (another editor, a sync client, `git pull`) and keeps the index in step
//! (docs/adr/0004-notify-watcher-keeps-index-in-sync.md). Events are gathered for 300 ms, then the index is
//! updated once and the UI gets one `vault://changed` event with the paths.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;

const QUIET: Duration = Duration::from_millis(300);

/// Stops watching when dropped (the thread ends when the watcher's channel closes).
pub struct VaultWatcher {
    _watcher: RecommendedWatcher,
}

/// Starts watching `root`; `None` when the OS refuses (the app then works without outside updates).
pub fn watch(app: AppHandle, label: String, root: PathBuf) -> Option<VaultWatcher> {
    let (tx, rx) = mpsc::channel::<PathBuf>();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if let Ok(event) = result
            && !matches!(event.kind, notify::EventKind::Access(_))
        {
            for path in event.paths {
                let _ = tx.send(path);
            }
        }
    })
    .ok()?;
    watcher.watch(&root, RecursiveMode::Recursive).ok()?;
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let mut batch = BTreeSet::from([first]);
            while let Ok(next) = rx.recv_timeout(QUIET) {
                batch.insert(next);
            }
            apply(&app, &label, &root, &batch);
        }
    });
    Some(VaultWatcher { _watcher: watcher })
}

fn apply(app: &AppHandle, label: &str, root: &Path, batch: &BTreeSet<PathBuf>) {
    let state = app.state::<AppState>();
    let mut changed = Vec::new();
    // Not `with_open`: an outside change is not the user's activity and must not delay the auto-lock.
    state.for_each_open(|window, open| {
        if window != label || open.vault.root() != root {
            return;
        }
        let mut full_sync = false;
        for path in batch {
            let Some(rel) = open.vault.relative(path) else { continue };
            if rel.is_empty() || rel.split('/').any(|part| part.starts_with('.')) {
                continue;
            }
            if vault_core::names::is_note_name(&rel) || vault_core::crypto::is_encrypted_note(&rel) {
                let _ = open.refresh(&rel);
            } else {
                full_sync = true;
            }
            changed.push(rel);
        }
        if full_sync {
            let _ = open.sync();
        }
    });
    if !changed.is_empty() {
        let _ = app.emit_to(label, "vault://changed", changed);
    }
}
