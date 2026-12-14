# Architecture

How Markdown Notes is built and why. The decisions behind it are the ADRs in [adr/](adr) (index:
[decisions.md](decisions.md)); the order in which it is built is [plan.md](plan.md).

## Parts

```
┌──────────────────────────── Tauri window (system web view) ────────────────────────────┐
│ React UI (src/)  ──invoke──▶  src/lib/ipc.ts  ──IPC──▶  src-tauri commands  ──▶  vault-core │
│        ▲                                                     │                         │
│        └──────── events (vault://changed, vault://locked) ◀── watcher, auto-lock        │
└────────────────────────────────────────────────────────────────────────────────────────┘
                                   vault folder (*.md, attachments)    index (OS cache, SQLite)
```

| Part                | Language   | Holds                                                                                  |
| ------------------- | ---------- | -------------------------------------------------------------------------------------- |
| `src/`              | TypeScript | the UI: components, i18n, the typed IPC wrappers; never touches the disk               |
| `src-tauri/`        | Rust       | `#[tauri::command]` functions (type conversion only), app state, watcher, menus        |
| `crates/vault-core` | Rust       | all data logic: paths, Markdown parsing, the index, export, encryption; no Tauri types |

The split keeps `vault-core` testable with `cargo test` on any OS, without a display or a web view.

## Commands

Every command acts on the vault of the window that calls it (one vault per window, `src-tauri/src/state.rs`). The
typed wrappers are in `src/lib/ipc.ts`; each has a twin in `src/dev/fake-backend.ts`.

| Group           | Commands                                                                                                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App             | `app_info`, `get_settings`, `set_app_prefs` (auto-lock, Quick Capture shortcut, update check)                                                                                           |
| Vaults          | `choose_vault_folder`, `open_vault`, `close_vault`, `forget_vault`, `open_vault_window`, `vault_tree`                                                                                   |
| Notes           | `read_note`, `write_note` (atomic, takes a snapshot first), `create_note`, `create_folder`, `rename_entry`, `move_entry` (links follow)                                                 |
| Trash           | `trash_entry`, `list_trash`, `restore_trash`, `empty_trash` (the UI asks first)                                                                                                         |
| Index and links | `search`, `list_notes`, `resolve_link`, `backlinks`, `unlinked_mentions`, `list_tags`, `note_headings`, `link_graph`, `rebuild_index`                                                   |
| Knowledge base  | `vault_prefs`, `set_vault_prefs`, `toggle_favourite`, `list_templates`, `apply_template`, `create_from_template`, `open_daily_note`, `quick_capture`, `list_snapshots`, `read_snapshot` |
| Media, export   | `read_attachment`, `save_attachment`, `export_file`, `print_window`, `backup_vault`, `import_zip`                                                                                       |
| Encryption      | `lock_state`, `unlock_note`, `unlock_vault`, `lock_now`, `encrypt_note`, `decrypt_note`, `encrypt_vault`                                                                                |
| Updates         | `check_update`, `install_update`                                                                                                                                                        |

Events from Rust: `vault://changed` (paths changed outside the app, from the `notify` watcher, 300 ms batches) and
`vault://locked` (the auto-lock dropped the keys of that window). The global shortcut opens the `capture` window.

Errors reach the UI as `{ kind, message }` (`VaultError` in `crates/vault-core/src/error.rs`); the UI shows a
translated sentence for each `kind` (`errors.*` in `src/locales`).

## Principles

- **Files are the truth** ([ADR 0002](adr/0002-plain-markdown-files-as-source-of-truth.md)). Every write is atomic
  (temporary file + rename) and every path from the UI is resolved and checked to stay inside the vault.
- **The index is a cache** ([ADR 0003](adr/0003-rusqlite-fts5-index.md)): it can be deleted at any time and is rebuilt
  from the files.
- **Least privilege for the web view**: the only capabilities are `core:default` and closing its own window (Quick
  Capture), plus the app's own commands
  (`src-tauri/capabilities/default.json`); the CSP allows no remote origin (`src-tauri/tauri.conf.json`).
- **No network** except the optional update check ([privacy.md](privacy.md)).

## Data locations

| What                    | Where                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| Notes and attachments   | the vault folder the user picks; deleted entries go to its `.trash` folder                     |
| Settings, recent vaults | `settings.json` in the OS app-config folder of `pl.damreboot.markdown-notes`                   |
| Search index            | the OS cache folder, one SQLite file per vault, named by a hash of its path                    |
| Version history         | the OS data folder, per vault and note, at most 50 versions, 5 minutes apart                   |
| Trash origins           | `.trash/.markdown-notes.json` in the vault (where each entry came from)                        |
| Vault key (encrypted)   | `.markdown-notes/vault-key.age` in the vault ([ADR 0008](adr/0008-vault-key-and-auto-lock.md)) |
| Attachments             | the Obsidian `attachmentFolderPath` when set, else `assets/`, linked relatively                |
| UI language             | the web view's local storage (`markdown-notes.language`)                                       |

## Development without the desktop shell

`pnpm dev` and the Playwright tests run the UI in a plain browser. `src/main.tsx` then loads
`src/dev/fake-backend.ts`, which answers the same commands from memory through `@tauri-apps/api/mocks`, so the UI is
developed and tested without Rust or a window. Every command added to `src-tauri` gets its fake in the same pull
request.
