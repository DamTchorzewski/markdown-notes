//! The Tauri shell: thin commands over `vault-core`, the app state and the window.

// Tauri commands receive their arguments (AppHandle, State, String) by value.
#![allow(clippy::needless_pass_by_value)]

mod commands;
mod state;
mod watcher;

use tauri::Manager;

/// Starts the app; called by `main.rs` (and by the mobile entry points Tauri generates, unused here).
///
/// # Panics
///
/// When the Tauri runtime cannot start (no web view on the system) or the OS has no app-config folder.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let cache_dir = app.path().app_cache_dir()?;
            app.manage(state::AppState::new(config_dir.join("settings.json"), cache_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::choose_vault_folder,
            commands::open_vault,
            commands::close_vault,
            commands::forget_vault,
            commands::vault_tree,
            commands::read_note,
            commands::write_note,
            commands::create_note,
            commands::create_folder,
            commands::rename_entry,
            commands::move_entry,
            commands::trash_entry,
            commands::search,
            commands::list_notes,
            commands::resolve_link,
            commands::backlinks,
            commands::unlinked_mentions,
            commands::list_tags,
            commands::note_headings,
            commands::link_graph,
            commands::rebuild_index,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Markdown Notes");
}
