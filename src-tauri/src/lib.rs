//! The Tauri shell: thin commands over `vault-core`, the app state and the window.

// Tauri commands receive their arguments (AppHandle, State, String) by value.
#![allow(clippy::needless_pass_by_value)]

mod commands;

/// Starts the app; called by `main.rs` (and by the mobile entry points Tauri generates, unused here).
///
/// # Panics
///
/// When the Tauri runtime cannot start (no web view on the system).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![commands::app_info])
        .run(tauri::generate_context!())
        .expect("error while running Markdown Notes");
}
