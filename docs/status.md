# Status

What works, what waits and what is missing, milestone by milestone ([plan.md](plan.md)). As of 2026-12-15.

| #   | Milestone                | State                                               |
| --- | ------------------------ | --------------------------------------------------- |
| M0  | bootstrap                | done                                                |
| M1  | vault and notes          | done                                                |
| M2  | index, search, links     | done                                                |
| M3  | editor and navigation    | done                                                |
| M4  | knowledge base           | done, except the graph filters (see "Left for 1.0") |
| M5  | media, export and vaults | done                                                |
| M6  | encryption               | done, except the in-memory index of a locked vault  |
| M7  | release `v1.0.0`         | workflow ready; waits for the owner's updater key   |

## Works

- Tauri 2 app with a React UI (Polish and English, light and dark) and the Rust core `vault-core`; the web view may
  call only the app's own commands. Checks: Prettier, ESLint, `tsc`, Vitest, rustfmt, clippy (`-D warnings`),
  `cargo test`, Playwright + axe (WCAG 2.2 AA) in CI.
- **Vaults**: any folder; file tree; create, rename (F2), move by drag and drop, delete to `.trash`; names that would
  break on any OS are refused; every path is checked to stay inside the vault. Several vaults, each in its own window
  ("Open another notes folder in a new window", recent vaults in the palette). Obsidian vaults open as they are
  (`.obsidian/` untouched, its attachment folder used).
- **Editor** (CodeMirror 6): Live Preview, Split, Source and Focus (Ctrl+E switches, Ctrl+. or Esc for Focus); GFM
  tables, task lists that toggle, code blocks with highlighting and a Copy button, KaTeX, Mermaid, callouts; slash
  commands (`/table`, `/code`, `/date`, `/callout`, `/heading`, `/task`, `/math`, `/mermaid`, `/template` …); Ctrl+B,
  Ctrl+I, Ctrl+K (link with a selection, else the palette); words, characters and reading time; autosave with
  atomic writes.
- **Navigation**: command palette (Ctrl+Shift+P or Ctrl+K) and quick switcher (Ctrl+P / Ctrl+O); full-text search
  (SQLite FTS5, `zolw` finds `żółw`) with tag, folder and date filters and highlighted snippets; outline; `[[`
  autocomplete, Ctrl+click follows a link and creates a missing note.
- **Knowledge base**: nested tags, favourites, trash with restore and "delete for good" after a confirmation,
  backlinks and unlinked mentions, links rewritten on rename or move, daily notes (Ctrl+Shift+D, folder, name format
  and template in the settings), templates with `{{title}}`, `{{date}}`, `{{time}}`, `{{date:FORMAT}}`, front matter
  properties panel, map of links (the open note and its neighbours highlighted), earlier versions (at most one per 5
  minutes, 50 per note, outside the vault) with a line diff and restore.
- **Media and export**: paste or drop images and files into a note (stored in the attachment folder, relative link);
  save a note as `.md`, as a self-contained `.html` or as PDF (print dialog); `.zip` backup of the vault and import
  of a `.zip` (never overwrites).
- **Encryption** ([ADR 0008](adr/0008-vault-key-and-auto-lock.md)): lock one note with its own password or all notes
  with one vault password (`age`, files readable with `age -d`); keys only in memory; "Lock now" and auto-lock after
  10 minutes without use (settings, 0 = never).
- **Quick Capture**: Ctrl+Shift+N (changeable) opens a small window from anywhere; Ctrl+Enter appends the text with
  the time to `Inbox.md` of the open (or last) vault.
- **Updates**: `release.yml` builds the Windows, macOS and Linux installers with update signatures and checksums on a
  `v*` tag; the app checks `latest.json` at start (can be turned off) and installs on request.
- Changes made outside the app reach the tree and the index within about 300 ms; the open note reloads when it has
  no unsaved edits.

## Left for 1.0

- Map of links: filters by folder or tag and a "local graph" of the open note (today: all notes, the open one and its
  neighbours highlighted).
- Locked vault: full-text search and backlinks while unlocked (an index kept in memory); today encrypted notes are
  left out of the index.
- Auto-lock on sleep or screen lock (today: after the idle time only).
- Split view: scroll kept in step between source and preview.
- `.md` export with its attachments copied next to it (today: the note's text).
- Interoperability test against a file made by the `age` CLI (today: our files are checked with the library's own
  decryptor).
- README hero GIF and screenshots; a manual smoke test of the installers on Windows, macOS and Linux.

## Waits for the owner

- The updater key: generate it, add the two Actions secrets and put the public key into `tauri.conf.json`
  ([deployment.md](deployment.md#the-updater-key-once-by-the-owner)). Without it no release can be built.
- Optional OS code signing (Windows certificate, Apple Developer ID), [repository.md](repository.md).
- GitHub settings and labels from [repository.md](repository.md).
- The go-ahead for the release pull request (`develop` → `main`) and the `v1.0.0` tag; then switching the repository
  to public.
