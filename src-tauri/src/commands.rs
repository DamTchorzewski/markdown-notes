//! The commands the UI calls through `src/lib/ipc.ts`. Each one only converts types and calls `vault-core`;
//! every one has a twin in `src/dev/fake-backend.ts`. The vault is the one open in the calling window.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::PathBuf;
use std::time::Instant;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use vault_core::age::secrecy::SecretString;
use vault_core::crypto::{self, Key};
use vault_core::index::{Backlink, Graph, NoteSummary, SearchHit, TagCount};
use vault_core::markdown::Heading;
use vault_core::settings::{AppPrefs, VaultPrefs};
use vault_core::snapshots::{Snapshot, Snapshots};
use vault_core::templates::{self, Moment};
use vault_core::trash::{self, TrashEntry};
use vault_core::{
    Index, SearchQuery, Settings, TreeNode, Vault, VaultError, attachments, export, links, pending_links,
};

use crate::state::{AppState, OpenVault};
use crate::watcher;

type CommandResult<T> = Result<T, VaultError>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// The product name (`productName` in tauri.conf.json; the UI's src/lib/product.ts says the same).
    name: String,
    version: String,
    core_version: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    name: String,
    path: String,
    /// The whole vault is encrypted (it has a vault key).
    encrypted: bool,
}

/// The local date (`YYYY-MM-DD`) and time (`HH:mm`) from the UI, which knows the time zone.
#[derive(Debug, Deserialize)]
pub struct Now {
    date: String,
    time: String,
}

impl Now {
    fn moment(&self) -> Moment<'_> {
        Moment {
            date: &self.date,
            time: &self.time,
        }
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

/// Runs a dialog callback API from an async command and waits for its answer off the main thread.
async fn ask<T: Send + 'static>(start: impl FnOnce(std::sync::mpsc::Sender<Option<T>>)) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    start(tx);
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten()
}

#[tauri::command]
pub fn app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        name: app.package_info().name.clone(),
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
    ask(|tx| {
        app.dialog().file().pick_folder(move |folder| {
            let _ = tx.send(folder.and_then(|f| f.into_path().ok()));
        });
    })
    .await
    .map(|p| p.display().to_string())
}

#[tauri::command]
pub fn open_vault(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> CommandResult<VaultInfo> {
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
        encrypted: crypto::has_vault_key(&vault),
    };
    // A broken or locked index file is not fatal: the vault opens with an index in memory.
    let mut index = Index::open(&state.index_path(vault.root())).or_else(|_| Index::in_memory())?;
    index.sync(&vault)?;
    let label = window.label().to_owned();
    state.set_open(&label, None);
    let watcher = watcher::watch(app, label.clone(), vault.root().to_path_buf());
    let snapshots = Snapshots::new(state.snapshots_dir(vault.root()));
    let open = OpenVault {
        vault,
        index,
        snapshots,
        _watcher: watcher,
        unlocked: None,
        vault_key: None,
        note_keys: HashMap::new(),
        last_activity: Instant::now(),
    };
    state.set_open(&label, Some((open, path.clone())));
    if label == "main" {
        state.update_settings(|s| s.remember_vault(&path))?;
    }
    Ok(info)
}

#[tauri::command]
pub fn close_vault(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<()> {
    state.set_open(window.label(), None);
    if window.label() == "main" {
        state.update_settings(|s| s.last_vault = None)?;
    }
    Ok(())
}

#[tauri::command]
pub fn forget_vault(state: State<'_, AppState>, path: String) -> CommandResult<Settings> {
    state.update_settings(|s| s.forget_vault(&path))
}

/// Opens another window for a vault ("Open in new window").
#[tauri::command]
pub fn open_vault_window(app: tauri::AppHandle, path: String) -> CommandResult<()> {
    let label = format!("vault-{:x}", vault_core::snapshots::fnv1a(path.as_bytes()));
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.set_focus();
        return Ok(());
    }
    let encoded = path.bytes().fold(String::new(), |mut out, b| {
        let _ = write!(out, "%{b:02X}");
        out
    });
    tauri::WebviewWindowBuilder::new(
        &app,
        label,
        tauri::WebviewUrl::App(format!("index.html?vault={encoded}").into()),
    )
    .title(app.package_info().name.clone())
    .inner_size(1100.0, 760.0)
    .min_inner_size(720.0, 480.0)
    .build()
    .map_err(|e| VaultError::Io(std::io::Error::other(e.to_string())))?;
    Ok(())
}

#[tauri::command]
pub fn vault_tree(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<TreeNode> {
    state.with_open(window.label(), |o| o.vault.tree())
}

#[tauri::command]
pub fn read_note(window: WebviewWindow, state: State<'_, AppState>, path: String) -> CommandResult<String> {
    state.with_open(window.label(), |o| {
        if crypto::is_encrypted_note(&path) {
            let key = o.key_for(&path).ok_or(VaultError::Locked)?;
            return crypto::read_note(&o.vault, &path, &key);
        }
        o.vault.read_note(&path)
    })
}

#[tauri::command]
pub fn write_note(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> CommandResult<()> {
    state.with_open(window.label(), |o| {
        if crypto::is_encrypted_note(&path) {
            // Encrypted notes are never copied to the history: no plain text outside the vault.
            let key = o.key_for(&path).ok_or(VaultError::Locked)?;
            crypto::write_note(&o.vault, &path, &key, &content, None)?;
            return o.written_encrypted(&path, &content);
        }
        if let Ok(old) = o.vault.read_note(&path)
            && old != content
        {
            let _ = o.snapshots.take(&path, &old, now_ms());
        }
        o.vault.write_note(&path, &content)?;
        o.refresh(&path)
    })
}

#[tauri::command]
pub fn create_note(
    window: WebviewWindow,
    state: State<'_, AppState>,
    folder: String,
    title: Option<String>,
) -> CommandResult<String> {
    state.with_open(window.label(), |o| {
        let path = o.vault.create_note(&folder, title.as_deref())?;
        o.refresh(&path)?;
        Ok(path)
    })
}

#[tauri::command]
pub fn create_folder(
    window: WebviewWindow,
    state: State<'_, AppState>,
    parent: String,
    name: String,
) -> CommandResult<String> {
    state.with_open(window.label(), |o| o.vault.create_folder(&parent, &name))
}

/// After a rename or move: links, favourites and the history follow the note.
fn moved(state: &AppState, window: &str, o: &mut OpenVault, from: &str, to: &str) -> CommandResult<()> {
    let vault_path = state.vault_path(window)?;
    state.update_settings(|s| s.favourites_moved(&vault_path, from, Some(to)))?;
    let _ = o.snapshots.moved(from, to);
    o.moved(from, to)
}

/// Where a renamed or moved entry is now, and how many locked notes will get their links updated when unlocked.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedEntry {
    path: String,
    waiting: usize,
}

#[tauri::command]
pub fn rename_entry(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    new_name: String,
) -> CommandResult<MovedEntry> {
    let label = window.label().to_owned();
    state.with_open(&label, |o| {
        let plan = links::plan_move(&o.vault, &o.index, &path)?;
        let notes = pending_links::notes_at(&o.vault, &path)?;
        let to = o.vault.rename(&path, &new_name)?;
        links::apply_move(&o.vault, &mut o.index, &plan, &path, &to)?;
        moved(&state, &label, o, &path, &to)?;
        let encrypted = o.encrypted_links_moved(&notes, &path, &to)?;
        Ok(MovedEntry {
            path: to,
            waiting: encrypted.waiting,
        })
    })
}

#[tauri::command]
pub fn move_entry(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    folder: String,
) -> CommandResult<MovedEntry> {
    let label = window.label().to_owned();
    state.with_open(&label, |o| {
        let plan = links::plan_move(&o.vault, &o.index, &path)?;
        let notes = pending_links::notes_at(&o.vault, &path)?;
        let to = o.vault.move_entry(&path, &folder)?;
        links::apply_move(&o.vault, &mut o.index, &plan, &path, &to)?;
        moved(&state, &label, o, &path, &to)?;
        let encrypted = o.encrypted_links_moved(&notes, &path, &to)?;
        Ok(MovedEntry {
            path: to,
            waiting: encrypted.waiting,
        })
    })
}

#[tauri::command]
pub fn trash_entry(window: WebviewWindow, state: State<'_, AppState>, path: String) -> CommandResult<String> {
    let label = window.label().to_owned();
    let vault_path = state.vault_path(&label)?;
    let to = state.with_open(&label, |o| {
        let to = o.vault.trash(&path)?;
        o.forget(&path)?;
        Ok(to)
    })?;
    state.update_settings(|s| s.favourites_moved(&vault_path, &path, None))?;
    Ok(to)
}

#[tauri::command]
pub fn list_trash(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<Vec<TrashEntry>> {
    state.with_open(window.label(), |o| trash::list(&o.vault))
}

#[tauri::command]
pub fn restore_trash(window: WebviewWindow, state: State<'_, AppState>, name: String) -> CommandResult<String> {
    state.with_open(window.label(), |o| {
        let to = trash::restore(&o.vault, &name)?;
        o.sync()?;
        Ok(to)
    })
}

/// Deletes for good: one entry, or the whole trash when `name` is missing. The UI asks first.
#[tauri::command]
pub fn empty_trash(window: WebviewWindow, state: State<'_, AppState>, name: Option<String>) -> CommandResult<usize> {
    state.with_open(window.label(), |o| trash::empty(&o.vault, name.as_deref()))
}

#[tauri::command]
pub fn search(window: WebviewWindow, state: State<'_, AppState>, query: SearchQuery) -> CommandResult<Vec<SearchHit>> {
    state.with_open(window.label(), |o| o.index().search(&query))
}

#[tauri::command]
pub fn list_notes(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<Vec<NoteSummary>> {
    state.with_open(window.label(), |o| o.index().notes())
}

#[tauri::command]
pub fn resolve_link(
    window: WebviewWindow,
    state: State<'_, AppState>,
    target: String,
) -> CommandResult<Option<String>> {
    state.with_open(window.label(), |o| o.index().resolve(&target))
}

#[tauri::command]
pub fn backlinks(window: WebviewWindow, state: State<'_, AppState>, path: String) -> CommandResult<Vec<Backlink>> {
    state.with_open(window.label(), |o| o.backlinks(&path))
}

#[tauri::command]
pub fn unlinked_mentions(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> CommandResult<Vec<Backlink>> {
    state.with_open(window.label(), |o| o.unlinked_mentions(&path))
}

#[tauri::command]
pub fn list_tags(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<Vec<TagCount>> {
    state.with_open(window.label(), |o| o.index().tags())
}

#[tauri::command]
pub fn note_headings(window: WebviewWindow, state: State<'_, AppState>, path: String) -> CommandResult<Vec<Heading>> {
    state.with_open(window.label(), |o| o.index().headings(&path))
}

#[tauri::command]
pub fn link_graph(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<Graph> {
    state.with_open(window.label(), |o| o.index().graph())
}

/// Throws the index away and builds it again from the notes on disk.
#[tauri::command]
pub fn rebuild_index(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<usize> {
    state.with_open(window.label(), |o| {
        o.index = Index::in_memory()?;
        let path = state.index_path(o.vault.root());
        let _ = std::fs::remove_file(&path);
        o.index = Index::open(&path).or_else(|_| Index::in_memory())?;
        o.sync()?;
        o.index().len()
    })
}

// Attachments.

#[tauri::command]
pub fn read_attachment(
    window: WebviewWindow,
    state: State<'_, AppState>,
    note: String,
    target: String,
) -> CommandResult<Option<String>> {
    state.with_open(window.label(), |o| attachments::data_url(&o.vault, &note, &target))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAttachment {
    path: String,
    markdown: String,
}

/// Stores a pasted or dropped file (sent as base64) and returns the Markdown that embeds it.
#[tauri::command]
pub fn save_attachment(
    window: WebviewWindow,
    state: State<'_, AppState>,
    note: String,
    name: String,
    data_base64: String,
) -> CommandResult<SavedAttachment> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| VaultError::InvalidName(e.to_string()))?;
    state.with_open(window.label(), |o| {
        let (path, markdown) = attachments::save(&o.vault, &note, &name, &bytes)?;
        Ok(SavedAttachment { path, markdown })
    })
}

// Preferences, favourites, templates, daily notes, Quick Capture.

#[tauri::command]
pub fn vault_prefs(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<VaultPrefs> {
    let path = state.vault_path(window.label())?;
    Ok(state.load_settings().unwrap_or_default().vault(&path))
}

#[tauri::command]
pub fn set_vault_prefs(window: WebviewWindow, state: State<'_, AppState>, prefs: VaultPrefs) -> CommandResult<()> {
    let path = state.vault_path(window.label())?;
    state.update_settings(|s| {
        s.vaults.insert(path, prefs);
    })?;
    Ok(())
}

#[tauri::command]
pub fn set_app_prefs(app: tauri::AppHandle, state: State<'_, AppState>, prefs: AppPrefs) -> CommandResult<Settings> {
    let old = state.load_settings().unwrap_or_default().app.quick_capture_shortcut;
    let shortcut = prefs.quick_capture_shortcut.clone();
    let settings = state.update_settings(|s| s.app = prefs)?;
    if old != shortcut {
        crate::capture::register(&app, &shortcut);
    }
    Ok(settings)
}

#[tauri::command]
pub fn toggle_favourite(window: WebviewWindow, state: State<'_, AppState>, path: String) -> CommandResult<VaultPrefs> {
    let vault_path = state.vault_path(window.label())?;
    let settings = state.update_settings(|s| {
        s.toggle_favourite(&vault_path, &path);
    })?;
    Ok(settings.vault(&vault_path))
}

#[tauri::command]
pub fn list_templates(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<Vec<String>> {
    let prefs = state
        .load_settings()
        .unwrap_or_default()
        .vault(&state.vault_path(window.label())?);
    state.with_open(window.label(), |o| templates::list(&o.vault, &prefs.templates_folder))
}

/// The text of a template with its variables filled, to insert into the open note.
#[tauri::command]
pub fn apply_template(
    window: WebviewWindow,
    state: State<'_, AppState>,
    template: String,
    title: String,
    now: Now,
) -> CommandResult<String> {
    state.with_open(window.label(), |o| {
        Ok(templates::apply(&o.vault.read_note(&template)?, &title, now.moment()))
    })
}

#[tauri::command]
pub fn create_from_template(
    window: WebviewWindow,
    state: State<'_, AppState>,
    folder: String,
    title: String,
    template: Option<String>,
    now: Now,
) -> CommandResult<String> {
    state.with_open(window.label(), |o| {
        let path = templates::create_from(&o.vault, &folder, &title, template.as_deref(), now.moment())?;
        o.refresh(&path)?;
        Ok(path)
    })
}

/// Opens today's daily note, creating it from the daily template when missing.
#[tauri::command]
pub fn open_daily_note(window: WebviewWindow, state: State<'_, AppState>, now: Now) -> CommandResult<String> {
    let prefs = state
        .load_settings()
        .unwrap_or_default()
        .vault(&state.vault_path(window.label())?);
    state.with_open(window.label(), |o| {
        let (path, created) = templates::daily_note(
            &o.vault,
            &prefs.daily_folder,
            &prefs.daily_format,
            prefs.daily_template.as_deref(),
            now.moment(),
        )?;
        if created {
            o.refresh(&path)?;
        }
        Ok(path)
    })
}

/// Quick Capture: appends to the inbox of the vault open in the main window (or the last vault).
#[tauri::command]
pub fn quick_capture(state: State<'_, AppState>, text: String, now: Now) -> CommandResult<String> {
    let settings = state.load_settings().unwrap_or_default();
    let path = state
        .vault_path("main")
        .ok()
        .or(settings.last_vault.clone())
        .ok_or_else(|| VaultError::NotFound("no vault".into()))?;
    let inbox = settings.vault(&path).inbox;
    let appended = state.with_open("main", |o| {
        let inbox = templates::append_capture(&o.vault, &inbox, &text, now.moment())?;
        o.refresh(&inbox)?;
        Ok(inbox)
    });
    match appended {
        Ok(inbox) => Ok(inbox),
        Err(VaultError::NotFound(_)) => templates::append_capture(&Vault::open(&path)?, &inbox, &text, now.moment()),
        Err(e) => Err(e),
    }
}

// Version history.

#[tauri::command]
pub fn list_snapshots(window: WebviewWindow, state: State<'_, AppState>, path: String) -> CommandResult<Vec<Snapshot>> {
    state.with_open(window.label(), |o| o.snapshots.list(&path))
}

#[tauri::command]
pub fn read_snapshot(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    taken_ms: i64,
) -> CommandResult<String> {
    state.with_open(window.label(), |o| o.snapshots.read(&path, taken_ms))
}

// Export and backup.

/// Saves an exported note (`.md` or `.html`, built by the UI) where the user chooses; `None` when cancelled.
#[tauri::command]
pub async fn export_file(
    app: tauri::AppHandle,
    name: String,
    extension: String,
    content: String,
) -> CommandResult<Option<String>> {
    let ext = extension.clone();
    let chosen = ask(|tx| {
        app.dialog()
            .file()
            .set_file_name(name)
            .add_filter(ext.to_uppercase(), &[ext.as_str()])
            .save_file(move |p| {
                let _ = tx.send(p.and_then(|p| p.into_path().ok()));
            });
    })
    .await;
    let Some(path) = chosen else { return Ok(None) };
    std::fs::write(&path, content)?;
    Ok(Some(path.display().to_string()))
}

/// Saves a note as `.md` where the user chooses, with the files it embeds copied into `<name> files/` next to it;
/// (path, files copied) or `None` when cancelled.
#[tauri::command]
pub async fn export_markdown(
    app: tauri::AppHandle,
    window: WebviewWindow,
    note: String,
    name: String,
    content: String,
) -> CommandResult<Option<(String, usize)>> {
    let chosen: Option<PathBuf> = ask(|tx| {
        app.dialog()
            .file()
            .set_file_name(name)
            .add_filter("MD", &["md"])
            .save_file(move |p| {
                let _ = tx.send(p.and_then(|p| p.into_path().ok()));
            });
    })
    .await;
    let Some(dest) = chosen else { return Ok(None) };
    let state = app.state::<AppState>();
    let count = state.with_open(window.label(), |o| {
        export::note_with_attachments(&o.vault, &note, &content, &dest)
    })?;
    Ok(Some((dest.display().to_string(), count)))
}

/// Prints the window (the UI shows the note alone first); "Save as PDF" in the system dialog makes the PDF.
#[tauri::command]
pub fn print_window(window: WebviewWindow) -> CommandResult<()> {
    window
        .print()
        .map_err(|e| VaultError::Io(std::io::Error::other(e.to_string())))
}

#[tauri::command]
pub async fn backup_vault(
    app: tauri::AppHandle,
    window: WebviewWindow,
    include_hidden: bool,
) -> CommandResult<Option<(String, usize)>> {
    let state = app.state::<AppState>();
    let root = state.with_open(window.label(), |o| Ok(o.vault.root().to_path_buf()))?;
    let name = format!(
        "{}-backup.zip",
        root.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    );
    let chosen: Option<PathBuf> = ask(|tx| {
        app.dialog()
            .file()
            .set_file_name(name)
            .add_filter("ZIP", &["zip"])
            .save_file(move |p| {
                let _ = tx.send(p.and_then(|p| p.into_path().ok()));
            });
    })
    .await;
    let Some(dest) = chosen else { return Ok(None) };
    let count = state.with_open(window.label(), |o| export::backup(&o.vault, &dest, include_hidden))?;
    Ok(Some((dest.display().to_string(), count)))
}

#[tauri::command]
pub async fn import_zip(app: tauri::AppHandle, window: WebviewWindow, folder: String) -> CommandResult<Option<usize>> {
    let chosen: Option<PathBuf> = ask(|tx| {
        app.dialog().file().add_filter("ZIP", &["zip"]).pick_file(move |p| {
            let _ = tx.send(p.and_then(|p| p.into_path().ok()));
        });
    })
    .await;
    let Some(source) = chosen else { return Ok(None) };
    let state = app.state::<AppState>();
    state.with_open(window.label(), |o| {
        let count = export::import_zip(&o.vault, &source, &folder)?;
        o.sync()?;
        Ok(Some(count))
    })
}

// Encryption.

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockState {
    has_vault_key: bool,
    unlocked: bool,
}

fn secret(passphrase: String) -> SecretString {
    SecretString::from(passphrase)
}

#[tauri::command]
pub fn lock_state(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<LockState> {
    state.with_open(window.label(), |o| {
        Ok(LockState {
            has_vault_key: crypto::has_vault_key(&o.vault),
            unlocked: o.is_unlocked(),
        })
    })
}

/// Opens one encrypted note with its passphrase (kept in memory until the vault locks) and returns its text.
#[tauri::command]
pub fn unlock_note(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    passphrase: String,
) -> CommandResult<String> {
    state.with_open(window.label(), |o| {
        let passphrase = secret(passphrase);
        let text = crypto::read_note(&o.vault, &path, &Key::Passphrase(passphrase.clone()))?;
        o.note_keys.insert(path, passphrase);
        o.reindex_unlocked()?;
        Ok(text)
    })
}

#[tauri::command]
pub fn unlock_vault(window: WebviewWindow, state: State<'_, AppState>, passphrase: String) -> CommandResult<()> {
    state.with_open(window.label(), |o| {
        o.vault_key = Some(crypto::unlock_vault_key(&o.vault, &secret(passphrase))?);
        o.reindex_unlocked()
    })
}

#[tauri::command]
pub fn lock_now(window: WebviewWindow, state: State<'_, AppState>) -> CommandResult<()> {
    state.with_open(window.label(), |o| {
        o.lock();
        Ok(())
    })
}

/// Encrypts one note: with its own passphrase, or with the vault key when the vault is encrypted and unlocked.
#[tauri::command]
pub fn encrypt_note(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    passphrase: Option<String>,
) -> CommandResult<String> {
    state.with_open(window.label(), |o| {
        let key = match passphrase {
            Some(passphrase) => Key::Passphrase(secret(passphrase)),
            None => o.vault_key.clone().map(Key::Vault).ok_or(VaultError::Locked)?,
        };
        let to = crypto::encrypt_note(&o.vault, &path, &key, None)?;
        if let Key::Passphrase(passphrase) = key {
            o.note_keys.insert(to.clone(), passphrase);
        }
        o.forget(&path)?;
        o.reindex_unlocked()?;
        Ok(to)
    })
}

#[tauri::command]
pub fn decrypt_note(window: WebviewWindow, state: State<'_, AppState>, path: String) -> CommandResult<String> {
    state.with_open(window.label(), |o| {
        let key = o.key_for(&path).ok_or(VaultError::Locked)?;
        let to = crypto::decrypt_note(&o.vault, &path, &key)?;
        o.note_keys.remove(&path);
        o.forget(&path)?;
        o.refresh(&to)?;
        Ok(to)
    })
}

/// Encrypts the whole vault with a new vault key protected by `passphrase`. Returns how many notes.
#[tauri::command]
pub fn encrypt_vault(window: WebviewWindow, state: State<'_, AppState>, passphrase: String) -> CommandResult<usize> {
    state.with_open(window.label(), |o| {
        let identity = crypto::create_vault_key(&o.vault, &secret(passphrase), None)?;
        let count = crypto::encrypt_all(&o.vault, &identity)?;
        o.vault_key = Some(identity);
        o.sync()?;
        Ok(count)
    })
}

// Updates.

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

/// Asks the release feed for a newer version; `None` when there is none or updates are not set up.
#[tauri::command]
pub async fn check_update(app: tauri::AppHandle) -> Option<UpdateInfo> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app.updater().ok()?.check().await.ok()??;
    Some(UpdateInfo {
        version: update.version.clone(),
        notes: update.body.clone(),
    })
}

/// Downloads and installs the update (its signature is checked by the plugin), then restarts the app.
#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> CommandResult<()> {
    use tauri_plugin_updater::UpdaterExt;
    let fail = |e: tauri_plugin_updater::Error| VaultError::Io(std::io::Error::other(e.to_string()));
    let Some(update) = app.updater().map_err(fail)?.check().await.map_err(fail)? else {
        return Ok(());
    };
    update.download_and_install(|_, _| {}, || {}).await.map_err(fail)?;
    app.restart();
}
