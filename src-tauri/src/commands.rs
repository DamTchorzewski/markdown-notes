//! The commands the UI calls through `src/lib/ipc.ts`. Each one only converts types and calls `vault-core`;
//! every one has a twin in `src/dev/fake-backend.ts`.

use serde::Serialize;
use tauri::State;
use tauri_plugin_dialog::DialogExt;
use vault_core::{Settings, TreeNode, Vault, VaultError};

use crate::state::AppState;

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
pub fn open_vault(state: State<'_, AppState>, path: String) -> CommandResult<VaultInfo> {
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
    state.set_vault(Some(vault));
    state.update_settings(|s| s.remember_vault(&path))?;
    Ok(info)
}

#[tauri::command]
pub fn close_vault(state: State<'_, AppState>) -> CommandResult<()> {
    state.set_vault(None);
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
    state.with_vault(|v| v.write_note(&path, &content))
}

#[tauri::command]
pub fn create_note(state: State<'_, AppState>, folder: String, title: Option<String>) -> CommandResult<String> {
    state.with_vault(|v| v.create_note(&folder, title.as_deref()))
}

#[tauri::command]
pub fn create_folder(state: State<'_, AppState>, parent: String, name: String) -> CommandResult<String> {
    state.with_vault(|v| v.create_folder(&parent, &name))
}

#[tauri::command]
pub fn rename_entry(state: State<'_, AppState>, path: String, new_name: String) -> CommandResult<String> {
    state.with_vault(|v| v.rename(&path, &new_name))
}

#[tauri::command]
pub fn move_entry(state: State<'_, AppState>, path: String, folder: String) -> CommandResult<String> {
    state.with_vault(|v| v.move_entry(&path, &folder))
}

#[tauri::command]
pub fn trash_entry(state: State<'_, AppState>, path: String) -> CommandResult<String> {
    state.with_vault(|v| v.trash(&path))
}
