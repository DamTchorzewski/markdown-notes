# Markdown Notes plan

Roadmap from the old Electron prototype (`Notes-app`, four commits from 2025-02) to the public `v1.0.0`, written on
2026-12-14 before the rebuild. Each architecture choice is an ADR in [adr/](adr) ([decisions.md](decisions.md) is the
index); what is done is in [status.md](status.md). Standards: `reops/standards/` (above all `open-source.md`, `git.md`,
`workflows.md`, `testing.md`).

## Product

**Markdown Notes** is a local-first desktop notes app: notes are plain `.md` files in a folder you own, so they open
in any editor and in Obsidian; the app adds a fast editor with live preview, `[[wiki links]]` with backlinks, full-text
search, tags, attachments, export and optional per-note encryption. No account, no cloud of ours, no telemetry.

- Repository: `markdown-notes` (renamed from `Notes-app` on 2026-12-14), MIT, holder DamReboot IT Damian Chabracki,
  private until `v1.0.0`.
- About: `Local-first Markdown notes for your own folder: live preview, wiki links and backlinks, full-text search, encryption. Tauri + Rust.`
- Topics: `markdown`, `notes`, `note-taking`, `tauri`, `rust`, `react`, `typescript`, `codemirror`, `sqlite`,
  `local-first`, `obsidian`, `knowledge-base`, `desktop-app`, `encryption`.
- Competes with: Obsidian (closed source, the reference for the vault format), Joplin (Electron, its own database as
  the source of truth), Logseq (outliner, its own format). The edge: open source, small (Tauri, no bundled Chromium),
  plain files as the only truth, a Rust core with tests, `age` encryption that other tools can open.

## Scope of v1.0

**Must-have**

1. Open any folder as a **vault**; the file tree (folders, notes, attachments) mirrors the disk; create, rename, move
   and delete notes and folders; changes made outside the app (another editor, a sync client) appear within a second.
2. **Editor**: CodeMirror 6 with Markdown highlighting and **live preview** (headings, emphasis, links, images, task
   lists, code blocks rendered in place, the syntax shown on the cursor's line), autosave, undo across saves.
3. **Wiki links**: `[[Note]]`, `[[Note|alias]]`, `[[Note#Heading]]`, `![[image.png]]`; autocomplete while typing
   `[[`; Ctrl/Cmd+click follows a link (creates the note if missing); a rename updates the links that point to it.
4. **Backlinks** and **unlinked mentions** panel; **full-text search** with ranking and highlighted snippets
   (`tag:`, `path:` filters); **tags** (`#tag`, nested `#a/b`, front matter `tags:`) with a tag pane.
5. **Attachments**: paste or drop an image or file, stored in the vault's attachment folder, embedded with `![[...]]`.
6. **Export / import**: a note or folder to Markdown or HTML; the whole vault to ZIP; import a ZIP or an Obsidian vault
   (`.obsidian/` left untouched, its attachment folder setting read).
7. **Encryption** (optional, per note): `age` with a passphrase; an encrypted note is `Note.md.age` on disk and opens
   with the `age` CLI too.
8. Polish and English UI (i18next), light and dark theme following the system, keyboard first (command palette,
   quick switcher), accessible (WCAG 2.2 AA in the web UI).
9. Installers for Windows (.msi, .exe), macOS (.dmg) and Linux (.AppImage, .deb), built by CI on a tag; signed
   auto-update.

**Not in v1.0**: sync of our own, mobile, plugins, graph view (a `1.x` idea), real-time collaboration.

## Architecture

```
markdown-notes/
  src/                 React + TypeScript UI (Vite); calls Rust through typed wrappers in src/lib/ipc.ts
  src-tauri/           the Tauri 2 app: commands, state, the file watcher, menus, updater
  crates/vault-core/   the core library, no Tauri: vault paths, Markdown parsing (links, tags, headings),
                       the SQLite index (rusqlite + FTS5), export/import, encryption
```

- The **files are the truth** ([ADR 0002](adr/0002-plain-markdown-files-as-source-of-truth.md)); SQLite is an index
  that can be deleted and rebuilt at any time ([ADR 0003](adr/0003-rusqlite-fts5-index.md)), kept in sync by the
  `notify` watcher ([ADR 0004](adr/0004-notify-watcher-keeps-index-in-sync.md)).
- All file and data logic is Rust behind `#[tauri::command]`; the UI never touches the file system directly and the
  Tauri capabilities grant it nothing else ([ADR 0001](adr/0001-tauri-react-rust-core.md)).
- Editor: [ADR 0005](adr/0005-codemirror-live-preview.md); encryption: [ADR 0006](adr/0006-age-note-encryption.md);
  releases and updates: [ADR 0007](adr/0007-tauri-action-releases-and-updater.md).

## Milestones

Each milestone is one working branch and one pull request into `develop`; a `v0.y.0` tag may follow any of them.

| #   | Milestone            | Done when                                                                                                                                                                                                                          |
| --- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0  | bootstrap            | the Electron prototype is gone; Tauri 2 + React + TS app starts; Rust workspace with `vault-core`; ESLint, Prettier, husky, commitlint, Vitest, clippy, rustfmt, cargo test; CI and Build workflows; community files; README; docs |
| M1  | vault and notes      | open a folder, file tree, create / rename / move / delete notes and folders, plain editor with autosave, path safety tests, PL/EN, settings remembered                                                                             |
| M2  | index, search, links | SQLite FTS5 index, link / tag / heading parser, backlinks, search panel with snippets, watcher keeps the index in sync with outside changes, rename rewrites links                                                                 |
| M3  | editor               | CodeMirror 6 live preview, `[[` and `#` autocomplete, follow links, quick switcher, command palette, themes                                                                                                                        |
| M4  | attachments and tags | paste / drop images and files, `![[...]]` embeds rendered, tag pane with nested tags, front matter                                                                                                                                 |
| M5  | export and import    | Markdown / HTML export, vault ZIP (the `zip` crate), import ZIP and Obsidian vault                                                                                                                                                 |
| M6  | encryption           | encrypt / decrypt a note with `age` (passphrase), locked notes left out of the index, interop test with the `age` CLI                                                                                                              |
| M7  | release `v1.0.0`     | `release.yml` with `tauri-action` builds all installers on a `v*` tag, updater signed, README hero GIF and screenshots, e2e of the main flows, the launch checklist                                                                |

## Tests

- Rust: unit tests next to the code and integration tests in `crates/vault-core/tests/` on temporary vaults
  (`tempfile`); `cargo clippy -D warnings`, `cargo fmt --check`.
- TypeScript: Vitest for the UI logic (stores, parsers, the IPC wrappers with `@tauri-apps/api/mocks`).
- End to end: Playwright against the Vite build with the IPC mocked (the commands answered by a fake vault in
  memory), axe for WCAG 2.2 AA in light and dark; the real binary is smoke-tested by hand before a release.

## Owner steps

Listed with the exact clicks in [repository.md](repository.md): GitHub settings and rulesets, the updater signing key
(`TAURI_SIGNING_PRIVATE_KEY` and its password as Actions secrets), the Windows code-signing certificate and the Apple
Developer ID (both paid, optional for `0.x`), switching the repository to public at the launch.
