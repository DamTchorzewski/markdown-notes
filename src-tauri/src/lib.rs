//! The Tauri shell: thin commands over `vault-core`, the app state, the windows, Quick Capture and the auto-lock.

// Tauri commands receive their arguments (AppHandle, State, String) by value.
#![allow(clippy::needless_pass_by_value)]

mod capture;
mod commands;
mod state;
mod watcher;

use std::time::Duration;

use tauri::{Emitter, Manager};

/// How often the auto-lock looks at the idle time of encrypted vaults.
const LOCK_CHECK: Duration = Duration::from_secs(15);

/// Starts the app; called by `main.rs` (and by the mobile entry points Tauri generates, unused here).
///
/// # Panics
///
/// When the Tauri runtime cannot start (no web view on the system) or the OS has no app-config folder.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(capture::plugin())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let cache_dir = app.path().app_cache_dir()?;
            let data_dir = app.path().app_data_dir()?;
            let state = state::AppState::new(config_dir.join("settings.json"), cache_dir, data_dir);
            let shortcut = state.load_settings().unwrap_or_default().app.quick_capture_shortcut;
            app.manage(state);
            capture::register(app.handle(), &shortcut);
            start_auto_lock(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::choose_vault_folder,
            commands::open_vault,
            commands::close_vault,
            commands::forget_vault,
            commands::open_vault_window,
            commands::vault_tree,
            commands::read_note,
            commands::write_note,
            commands::create_note,
            commands::create_folder,
            commands::rename_entry,
            commands::move_entry,
            commands::trash_entry,
            commands::list_trash,
            commands::restore_trash,
            commands::empty_trash,
            commands::search,
            commands::list_notes,
            commands::resolve_link,
            commands::backlinks,
            commands::unlinked_mentions,
            commands::list_tags,
            commands::note_headings,
            commands::link_graph,
            commands::rebuild_index,
            commands::read_attachment,
            commands::save_attachment,
            commands::vault_prefs,
            commands::set_vault_prefs,
            commands::set_app_prefs,
            commands::toggle_favourite,
            commands::list_templates,
            commands::apply_template,
            commands::create_from_template,
            commands::open_daily_note,
            commands::quick_capture,
            commands::list_snapshots,
            commands::read_snapshot,
            commands::export_file,
            commands::export_markdown,
            commands::print_window,
            commands::backup_vault,
            commands::import_zip,
            commands::lock_state,
            commands::unlock_note,
            commands::unlock_vault,
            commands::lock_now,
            commands::encrypt_note,
            commands::decrypt_note,
            commands::encrypt_vault,
            commands::check_update,
            commands::install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Markdown Notes");
}

/// Forgets the keys of a vault that saw no command for the configured minutes and tells its window.
fn start_auto_lock(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(LOCK_CHECK);
            let state = app.state::<state::AppState>();
            let minutes = state.load_settings().unwrap_or_default().app.auto_lock_minutes;
            if minutes == 0 {
                continue;
            }
            let limit = Duration::from_secs(u64::from(minutes) * 60);
            let mut locked = Vec::new();
            state.for_each_open(|label, open| {
                if open.is_unlocked() && open.last_activity.elapsed() >= limit {
                    open.lock();
                    locked.push(label.to_owned());
                }
            });
            for label in locked {
                let _ = app.emit_to(label.as_str(), "vault://locked", ());
            }
        }
    });
}
