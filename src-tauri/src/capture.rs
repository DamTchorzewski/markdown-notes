//! Quick Capture: a global shortcut (Ctrl/Cmd+Shift+N by default) opens a small window from anywhere; what is
//! typed there is appended to the inbox note (`commands::quick_capture`).

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub const WINDOW: &str = "capture";

/// The plugin, with one handler for every shortcut it registers (there is only the capture one).
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                show(app);
            }
        })
        .build()
}

/// Replaces the registered shortcut; a shortcut the OS refuses (taken by another app) is left out quietly.
pub fn register(app: &AppHandle, shortcut: &str) {
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();
    if !shortcut.trim().is_empty() {
        let _ = shortcuts.register(shortcut);
    }
}

/// Shows the capture window, creating it the first time.
pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html?capture=1".into()))
        .title("Quick Capture")
        .inner_size(520.0, 260.0)
        .resizable(false)
        .always_on_top(true)
        .center()
        .build();
}
