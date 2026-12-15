# Decisions

The index of the architecture decision records in [adr/](adr) and the decisions that are not about the architecture.
A changed decision is a new record; the old one gets the status "superseded".

## Architecture decision records

| #                                                           | Decision                                                   | Status             |
| ----------------------------------------------------------- | ---------------------------------------------------------- | ------------------ |
| [0001](adr/0001-tauri-react-rust-core.md)                   | Tauri 2, React and a Rust core library                     | accepted           |
| [0002](adr/0002-plain-markdown-files-as-source-of-truth.md) | plain Markdown files in an Obsidian-compatible vault       | accepted           |
| [0003](adr/0003-rusqlite-fts5-index.md)                     | rusqlite with SQLite FTS5 as a rebuildable index           | accepted           |
| [0004](adr/0004-notify-watcher-keeps-index-in-sync.md)      | the `notify` watcher keeps the index in sync               | accepted           |
| [0005](adr/0005-codemirror-live-preview.md)                 | CodeMirror 6 with live-preview ViewPlugins                 | accepted           |
| [0006](adr/0006-age-note-encryption.md)                     | per-note encryption with `age`, never our own crypto       | superseded by 0008 |
| [0007](adr/0007-tauri-action-releases-and-updater.md)       | tauri-action releases on tags, signed tauri-plugin-updater | accepted           |
| [0008](adr/0008-vault-key-and-auto-lock.md)                 | `age` per note or with a vault key, auto-lock when idle    | accepted           |

## Other decisions

| Date       | Decision                                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-14 | `Notes-app` renamed to `markdown-notes` and rebuilt from scratch; the Electron history is kept.                                                                                               |
| 2026-12-14 | MIT, holder DamReboot IT Damian Chabracki; private repository until the `v1.0.0` launch checklist is done.                                                                                    |
| 2026-12-14 | UI in Polish and English (i18next + react-i18next), English by default unless the system language is Polish.                                                                                  |
| 2026-12-14 | No telemetry; the only network call is the optional update check.                                                                                                                             |
| 2026-12-14 | Tooling per the standards: ESLint + Prettier + husky + commitlint, Dependabot monthly, git-cliff.                                                                                             |
| 2026-12-14 | `@tauri-apps/api` stays on the minor of the `tauri` crate (`~2.11`); the Tauri CLI refuses to bundle when they differ. Both move together.                                                    |
| 2026-12-14 | v1.0 scope widened to every owner requirement: views, KaTeX, Mermaid, callouts, slash commands, daily notes, templates, graph, snapshots, multi-vault, whole-vault `age` lock, Quick Capture. |
| 2026-12-14 | Ctrl/Cmd+K makes a link when text is selected, otherwise opens the command palette (Ctrl/Cmd+P always does).                                                                                  |
| 2026-12-14 | The FTS5 index adds a `folded` column (`ł` → `l`), because `remove_diacritics` cannot fold `ł`.                                                                                               |
