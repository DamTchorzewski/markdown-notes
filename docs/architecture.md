# Architecture

How Markdown Notes is built and why. The decisions behind it are the ADRs in [adr/](adr) (index:
[decisions.md](decisions.md)); the order in which it is built is [plan.md](plan.md).

## Parts

```
┌──────────────────────────── Tauri window (system web view) ────────────────────────────┐
│ React UI (src/)  ──invoke──▶  src/lib/ipc.ts  ──IPC──▶  src-tauri commands  ──▶  vault-core │
│        ▲                                                     │                         │
│        └──────────── events (vault://changed) ◀── notify watcher (M2)                  │
└────────────────────────────────────────────────────────────────────────────────────────┘
                                   vault folder (*.md, attachments)    index (OS cache, SQLite)
```

| Part                | Language   | Holds                                                                                  |
| ------------------- | ---------- | -------------------------------------------------------------------------------------- |
| `src/`              | TypeScript | the UI: components, i18n, the typed IPC wrappers; never touches the disk               |
| `src-tauri/`        | Rust       | `#[tauri::command]` functions (type conversion only), app state, watcher, menus        |
| `crates/vault-core` | Rust       | all data logic: paths, Markdown parsing, the index, export, encryption; no Tauri types |

The split keeps `vault-core` testable with `cargo test` on any OS, without a display or a web view.

## Principles

- **Files are the truth** ([ADR 0002](adr/0002-plain-markdown-files-as-source-of-truth.md)). Every write is atomic
  (temporary file + rename) and every path from the UI is resolved and checked to stay inside the vault.
- **The index is a cache** ([ADR 0003](adr/0003-rusqlite-fts5-index.md)): it can be deleted at any time and is rebuilt
  from the files.
- **Least privilege for the web view**: the only capability is `core:default` plus the app's own commands
  (`src-tauri/capabilities/default.json`); the CSP allows no remote origin (`src-tauri/tauri.conf.json`).
- **No network** except the optional update check ([privacy.md](privacy.md)).

## Data locations

| What                    | Where                                                                            |
| ----------------------- | -------------------------------------------------------------------------------- |
| Notes and attachments   | the vault folder the user picks                                                  |
| Settings, recent vaults | the OS app-config folder of `pl.damreboot.markdown-notes` (M1)                   |
| Search index            | the OS cache folder, one SQLite file per vault, named by a hash of its path (M2) |
| UI language             | the web view's local storage (`markdown-notes.language`)                         |

## Development without the desktop shell

`pnpm dev` and the Playwright tests run the UI in a plain browser. `src/main.tsx` then loads
`src/dev/fake-backend.ts`, which answers the same commands from memory through `@tauri-apps/api/mocks`, so the UI is
developed and tested without Rust or a window. Every command added to `src-tauri` gets its fake in the same pull
request.
