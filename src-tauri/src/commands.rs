//! The commands the UI calls through `src/lib/ipc.ts`. Each one only converts types and calls `vault-core`;
//! every one has a twin in `src/dev/fake-backend.ts`.

use serde::Serialize;
use tauri::State;
use tauri_plugin_dialog::DialogExt;
use vault_core::index::{Backlink, Graph, NoteSummary, SearchHit, TagCount};
use vault_core::markdown::Heading;
use vault_core::{Index, SearchQuery, Settings, TreeNode, Vault, VaultError, links};

use crate::state::{AppState, OpenVault};
use crate::watcher;

type CommandResult<T> = Result<T, VaultError>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    name: &'static str,
    version: String,
    core_version: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    name: String,
    path: String,
}

#[tauri::command]
pub fn app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        name: "Markdown Notes",
        version: app.package_info().version.to_string(),
        core_version: vault_core::VERSION,
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> CommandResult<Settings> {
    state.load_settings()
}

/// Shows the system folder picker (from Rust, so the web view needs no dialog permission); `None` when cancelled.
#[tauri::command]
pub async fn choose_vault_folder(app: tauri::AppHandle) -> Option<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder.and_then(|f| f.into_path().ok()));
    });
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten()
        .map(|p| p.display().to_string())
}

#[tauri::command]
pub fn open_vault(app: tauri::AppHandle, state: State<'_, AppState>, path: String) -> CommandResult<VaultInfo> {
    let vault = match Vault::open(&path) {
        Ok(vault) => vault,
        Err(error) => {
            let _ = state.update_settings(|s| s.forget_vault(&path));
            return Err(error);
        }
    };
    let info = VaultInfo {
        name: vault.name(),
        path: path.clone(),
    };
    // A broken or locked index file is not fatal: the vault opens with an index in memory.
    let mut index = Index::open(&state.index_path(vault.root())).or_else(|_| Index::in_memory())?;
    index.sync(&vault)?;
    state.set_open(None);
    let watcher = watcher::watch(app, vault.root().to_path_buf());
    state.set_open(Some(OpenVault {
        vault,
        index,
        _watcher: watcher,
    }));
    state.update_settings(|s| s.remember_vault(&path))?;
    Ok(info)
}

#[tauri::command]
pub fn close_vault(state: State<'_, AppState>) -> CommandResult<()> {
    state.set_open(None);
    state.update_settings(|s| s.last_vault = None)?;
    Ok(())
}

#[tauri::command]
pub fn forget_vault(state: State<'_, AppState>, path: String) -> CommandResult<Settings> {
    state.update_settings(|s| s.forget_vault(&path))
}

#[tauri::command]
pub fn vault_tree(state: State<'_, AppState>) -> CommandResult<TreeNode> {
    state.with_vault(Vault::tree)
}

#[tauri::command]
pub fn read_note(state: State<'_, AppState>, path: String) -> CommandResult<String> {
    state.with_vault(|v| v.read_note(&path))
}

#[tauri::command]
pub fn write_note(state: State<'_, AppState>, path: String, content: String) -> CommandResult<()> {
    state.with_open(|o| {
        o.vault.write_note(&path, &content)?;
        o.index.refresh(&o.vault, &path)
    })
}

#[tauri::command]
pub fn create_note(state: State<'_, AppState>, folder: String, title: Option<String>) -> CommandResult<String> {
    state.with_open(|o| {
        let path = o.vault.create_note(&folder, title.as_deref())?;
        o.index.refresh(&o.vault, &path)?;
        Ok(path)
    })
}

#[tauri::command]
pub fn create_folder(state: State<'_, AppState>, parent: String, name: String) -> CommandResult<String> {
    state.with_vault(|v| v.create_folder(&parent, &name))
}

#[tauri::command]
pub fn rename_entry(state: State<'_, AppState>, path: String, new_name: String) -> CommandResult<String> {
    state.with_open(|o| {
        let plan = links::plan_move(&o.vault, &o.index, &path)?;
        let to = o.vault.rename(&path, &new_name)?;
        links::apply_move(&o.vault, &mut o.index, &plan, &path, &to)?;
        Ok(to)
    })
}

#[tauri::command]
pub fn move_entry(state: State<'_, AppState>, path: String, folder: String) -> CommandResult<String> {
    state.with_open(|o| {
        let plan = links::plan_move(&o.vault, &o.index, &path)?;
        let to = o.vault.move_entry(&path, &folder)?;
        links::apply_move(&o.vault, &mut o.index, &plan, &path, &to)?;
        Ok(to)
    })
}

#[tauri::command]
pub fn trash_entry(state: State<'_, AppState>, path: String) -> CommandResult<String> {
    state.with_open(|o| {
        let to = o.vault.trash(&path)?;
        o.index.forget(&path)?;
        Ok(to)
    })
}

#[tauri::command]
pub fn search(state: State<'_, AppState>, query: SearchQuery) -> CommandResult<Vec<SearchHit>> {
    state.with_open(|o| o.index.search(&query))
}

#[tauri::command]
pub fn list_notes(state: State<'_, AppState>) -> CommandResult<Vec<NoteSummary>> {
    state.with_open(|o| o.index.notes())
}

#[tauri::command]
pub fn resolve_link(state: State<'_, AppState>, target: String) -> CommandResult<Option<String>> {
    state.with_open(|o| o.index.resolve(&target))
}

#[tauri::command]
pub fn backlinks(state: State<'_, AppState>, path: String) -> CommandResult<Vec<Backlink>> {
    state.with_open(|o| o.index.backlinks(&o.vault, &path))
}

#[tauri::command]
pub fn unlinked_mentions(state: State<'_, AppState>, path: String) -> CommandResult<Vec<Backlink>> {
    state.with_open(|o| o.index.unlinked_mentions(&o.vault, &path))
}

#[tauri::command]
pub fn list_tags(state: State<'_, AppState>) -> CommandResult<Vec<TagCount>> {
    state.with_open(|o| o.index.tags())
}

#[tauri::command]
pub fn note_headings(state: State<'_, AppState>, path: String) -> CommandResult<Vec<Heading>> {
    state.with_open(|o| o.index.headings(&path))
}

#[tauri::command]
pub fn link_graph(state: State<'_, AppState>) -> CommandResult<Graph> {
    state.with_open(|o| o.index.graph())
}

/// Throws the index away and builds it again from the notes on disk.
#[tauri::command]
pub fn rebuild_index(state: State<'_, AppState>) -> CommandResult<usize> {
    state.with_open(|o| {
        o.index = Index::in_memory()?;
        let path = state.index_path(o.vault.root());
        let _ = std::fs::remove_file(&path);
        o.index = Index::open(&path).or_else(|_| Index::in_memory())?;
        o.index.sync(&o.vault)?;
        o.index.len()
    })
}
