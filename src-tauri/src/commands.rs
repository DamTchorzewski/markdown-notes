//! The commands the UI calls through `src/lib/ipc.ts`. Each one only converts types and calls `vault-core`.

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    name: &'static str,
    version: String,
    core_version: &'static str,
}

#[tauri::command]
pub fn app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        name: "Markdown Notes",
        version: app.package_info().version.to_string(),
        core_version: vault_core::VERSION,
    }
}
