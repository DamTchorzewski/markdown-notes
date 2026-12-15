# Notewright plan

Roadmap from the old Electron prototype (`Notes-app`, four commits from 2025-02) to the public `v1.0.0`, written on
2026-12-14 before the rebuild. Each architecture choice is an ADR in [adr/](adr) ([decisions.md](decisions.md) is the
index); what is done is in [status.md](status.md). Standards: `reops/standards/` (above all `open-source.md`, `git.md`,
`workflows.md`, `testing.md`).

## Product

**Notewright** is a local-first desktop notes app: notes are plain `.md` files in a folder you own, so they open
in any editor and in Obsidian; the app adds a fast editor with live preview, `[[wiki links]]` with backlinks, full-text
search, tags, attachments, export and optional per-note encryption. No account, no cloud of ours, no telemetry.

- Name: **Notewright** (owner, 2026-12-15), inside the app only: `src/lib/product.ts` for the UI and
  `productName` in `src-tauri/tauri.conf.json` for the installers and window titles. The repository, the crates, the
  package and the bundle identifier keep `markdown-notes`.
- Repository: `markdown-notes` (renamed from `Notes-app` on 2026-12-14), MIT, holder DamReboot IT Damian Chabracki,
  private until `v1.0.0`.
- About: `Local-first Markdown notes for your own folder: live preview, wiki links and backlinks, full-text search, encryption. Tauri + Rust.`
- Topics: `markdown`, `notes`, `note-taking`, `tauri`, `rust`, `react`, `typescript`, `codemirror`, `sqlite`,
  `local-first`, `obsidian`, `knowledge-base`, `desktop-app`, `encryption`.
- Competes with: Obsidian (closed source, the reference for the vault format), Joplin (Electron, its own database as
  the source of truth), Logseq (outliner, its own format). The edge: open source, small (Tauri, no bundled Chromium),
  plain files as the only truth, a Rust core with tests, `age` encryption that other tools can open.

## Scope of v1.0

Everything below is in `v1.0.0`; the milestone that delivers it is in brackets.

**Writing** [M3]

- Four views of a note: **Live Preview** (Markdown rendered in place, the syntax shown on the cursor's line),
  **Split** (source and rendered side by side, scroll kept in step), **Source** (plain Markdown with highlighting) and
  **Focus / Zen** (no panels, centred text, the current paragraph stands out; Esc leaves it).
- GitHub Flavored Markdown: tables, task lists (checkboxes toggle with a click), strikethrough, autolinks; fenced code
  blocks with syntax highlighting and a **Copy** button; **KaTeX** math (`$…$`, `$$…$$`); **Mermaid** diagrams
  (` ```mermaid `); **callouts** `> [!NOTE]`, `[!TIP]`, `[!WARNING]` … as in Obsidian and GitHub.
- **Slash commands** at the start of a line or after a space: `/table`, `/code`, `/date`, `/callout`, `/heading`,
  `/task`, `/math`, `/mermaid`, `/template`.
- Shortcuts: Ctrl/Cmd+B bold, Ctrl/Cmd+I italic, Ctrl/Cmd+K **with a selection** makes it a link (without a selection
  Ctrl/Cmd+K opens the command palette, as in many editors), Ctrl/Cmd+S saves at once.
- Status bar: words, characters and reading time (200 words a minute) of the note or the selection.
- Autosave (600 ms after typing stops), atomic writes, undo across saves.

**Knowledge base (PKM)** [M2, M4]

- Folder tree mirroring the disk: create, rename, move (drag and drop), delete to the vault's `.trash`; **trash view
  with restore** and "empty trash" [M1, M4].
- **Tags** `#tag`, nested `#a/b`, front matter `tags:`; tag pane with counts (a parent counts its children) [M2].
- **Favourites** (pinned notes and folders, stored per vault in the app settings) [M4].
- `[[Wiki links]]`, `[[Note|alias]]`, `[[Note#Heading]]`, `![[image.png]]`: **autocomplete** after `[[`;
  Ctrl/Cmd+click follows a link (creates the note when missing); a **rename or move rewrites the links** [M2, M3].
- **Backlinks** and **unlinked mentions** of the open note [M2].
- **Daily notes**: one click or Ctrl/Cmd+Shift+D opens today's note (`Daily/2026-12-14.md`, folder and date format
  configurable), created from the daily template when missing [M4].
- **Templates**: notes in the vault's `Templates/` folder; variables `{{date}}`, `{{time}}`, `{{title}}`,
  `{{date:YYYY-MM-DD}}`; "New note from template" and `/template` [M4].
- **YAML front matter**: shown as a properties panel (tags, aliases, any key), kept byte-exact on save [M4].
- **Graph view**: notes as dots, resolved links as lines, sized by incoming links; filter by folder or tag, click opens
  the note; local graph of the open note [M4].
- **Snapshots (version history)**: a copy of a note is kept before each save that follows a pause (at most one every
  5 minutes, last 50 per note, in the app data folder, never in the vault); a history panel shows them with a diff
  and restores one [M4].

**Navigation** [M2, M3]

- **Command palette** Ctrl/Cmd+P (and Ctrl/Cmd+K without a selection): every action by name, with its shortcut.
- **Quick switcher** Ctrl/Cmd+O: notes by title, alias and path, fuzzy, recent first.
- **Full-text search** (SQLite FTS5, BM25, `żółw` found by `zolw`) with filters for **tags**, **folders** and the
  **modified date**, **highlighted snippets**; Ctrl/Cmd+Shift+F [M2].
- **Outline** H1–H6 of the open note; a click jumps to the heading [M2].

**Media, export and vaults** [M5]

- **Paste or drag and drop** images and files: stored in the vault's `assets/` folder (configurable; Obsidian's
  attachment setting is read when present) with a free name, inserted as a **relative** Markdown link
  (`![](assets/image.png)`); embeds rendered in the preview.
- **Export** a note to **.md** (with its attachments), **.html** (self-contained, styles inlined, math and diagrams
  pre-rendered) and **.pdf** (the rendered note through the system print dialog's "Save as PDF"); a **full .zip
  backup** of the vault (hidden folders `.obsidian`, `.trash` optional); import a .zip.
- **Open an Obsidian vault** as it is: `.obsidian/` left untouched, wiki links, callouts, front matter and the
  attachment folder understood.
- **Multiple vaults**: a vault switcher with the recent vaults, each with its own index, settings and favourites;
  "Open in new window" for a second vault.

**Security** [M6]

- **Encrypt a note** with a passphrase using **`age`** (the `age` crate, scrypt recipient): `Note.md.age` on disk,
  readable with the `age` CLI; never our own crypto.
- **Encrypt the whole vault**: every note becomes `.md.age` under one vault passphrase; while unlocked the plaintext
  lives only in memory (the index of such a vault is kept in memory, never on disk).
- **Auto-lock on idle** (default 10 minutes, configurable, also on sleep / screen lock): keys and plaintext are dropped
  and the lock screen returns. No passphrase recovery: the plan and the UI say so plainly.

**App** [M7]

- **Quick Capture**: a global hotkey (Ctrl/Cmd+Shift+N, configurable) opens a small window from anywhere; the text
  is appended to `Inbox.md` (or a new note in `Inbox/`) of the current vault, with the time.
- Polish and English UI (i18next), light and dark theme following the system, keyboard first, accessible (WCAG 2.2 AA
  in the web UI).
- Installers for Windows (.msi, .exe), macOS (.dmg) and Linux (.AppImage, .deb), built by CI on a tag; **Tauri updater**
  with signed updates.

**Not in v1.0**: a sync service of our own, mobile, plugins, real-time collaboration, a WYSIWYG editor without
Markdown.

## After v1.0 (2026 suggestions)

Added on 2026-12-15 from the owner's list of 2026 feature suggestions and the visual concept (warm charcoal, coral and
sage, serif reading text, a right panel with graph, semantic search and backlinks, a status bar). The suggested brand
name is not adopted (already in use); the product name lives in one place ([design.md](design.md#product-name)).

- **Graph 2.0** [M8]: the map of links drawn with WebGL (sigma.js + graphology, ForceAtlas2 layout), so thousands of
  notes stay smooth; filters by folder and tag, the hovered or open note and its neighbours highlighted, a click opens
  the note; an accessible list of the same notes next to the canvas; a small local graph in the right panel. Falls back
  to the SVG map when WebGL is missing.
- **Board view** [M8]: a note's task lists as a Kanban board. Each heading with tasks is a column, each `- [ ]` /
  `- [x]` item a card; moving a card (drag, or the move buttons for keyboard and touch) and ticking it write back to
  the Markdown, so the file stays the truth.
- **Sync through your own Git repository** [M9] ([ADR 0009](adr/0009-encrypted-git-sync.md)): the vault is mirrored
  into a Git repository the user owns (GitHub, GitLab, Gitea, a bare repo on a NAS); every file and the list of paths
  are encrypted with `age` before they leave the machine, so the host sees only random names and ciphertext. The
  system `git` does the transport, with the user's own SSH keys or credential helper; no token is stored by the app.
  Three-way merge per file against the last synced state; when both sides changed a file, both versions are kept.
  Later: S3 and WebDAV targets with the same encrypted format.
- **Local semantic search** [M10] ([ADR 0010](adr/0010-local-semantic-search.md)): off by default; when turned on,
  notes are embedded by a local Ollama (`nomic-embed-text` by default) on `127.0.0.1` only and the vectors kept in a
  SQLite file in the app cache, never in the vault; nothing leaves the machine. Encrypted notes are never embedded. A
  clear empty state explains how to install Ollama when it is not running.
- **New look** [M11] ([design.md](design.md)): warm charcoal and paper themes, coral for links and the primary action,
  sage for success and sync, serif reading text, a vault card with folders, tags and a protection card on the left,
  breadcrumbs and tag chips above the note, a stacked right panel (semantic search, local graph, backlinks), a status
  bar (words, reading time, mode); WCAG 2.2 AA contrast in both themes, checked by axe in CI.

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

Each milestone is one working branch; several may share one pull request into `develop` (few PRs, standards
`git.md`). A `v0.y.0` tag may follow any of them.

| #   | Milestone                | Done when                                                                                                                                                                                                                          |
| --- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0  | bootstrap                | the Electron prototype is gone; Tauri 2 + React + TS app starts; Rust workspace with `vault-core`; ESLint, Prettier, husky, commitlint, Vitest, clippy, rustfmt, cargo test; CI and Build workflows; community files; README; docs |
| M1  | vault and notes          | open a folder, file tree, create / rename / move / delete notes and folders, plain editor with autosave, path safety tests, PL/EN, settings remembered                                                                             |
| M2  | index, search, links     | SQLite FTS5 index, link / tag / heading parser, backlinks and unlinked mentions, search with tag / folder / date filters and snippets, tag pane, outline, watcher keeps the index in sync, rename rewrites links                   |
| M3  | editor and navigation    | CodeMirror 6 with Live Preview / Split / Source / Focus, GFM, code highlighting + copy, KaTeX, Mermaid, callouts, slash commands, shortcuts, counters, `[[` autocomplete, follow links, command palette, quick switcher            |
| M4  | knowledge base           | favourites, trash view with restore, daily notes, templates, front matter panel, graph view, snapshots with restore                                                                                                                |
| M5  | media, export and vaults | paste / drop to `assets/` with relative links, export .md / .html / .pdf, .zip backup and import, Obsidian vaults, vault switcher and a second window                                                                              |
| M6  | encryption               | `age` per note and for the whole vault, in-memory index of an encrypted vault, auto-lock on idle, interop test with the `age` CLI                                                                                                  |
| M7  | release `v1.0.0`         | Quick Capture hotkey and window, `release.yml` with `tauri-action` for all installers on a `v*` tag, signed updater, README hero GIF and screenshots, e2e of the main flows, the launch checklist                                  |
| M8  | graph 2.0 and board      | WebGL graph with folder and tag filters, neighbour highlight, accessible list and SVG fallback; local graph in the right panel; Board view of a note's tasks that writes back to the Markdown, with keyboard moves                 |
| M9  | encrypted Git sync       | sync to the user's own Git remote through the system `git`; `age`-encrypted files and manifest; three-way merge with conflict copies; tests against a local bare repository; S3 / WebDAV listed for later                          |
| M10 | local semantic search    | off by default; Ollama embeddings on 127.0.0.1 only; vectors in the app cache; no encrypted note embedded; empty state when Ollama is absent; incremental re-index                                                                 |
| M11 | new look                 | warm charcoal / paper themes, coral and sage, serif reading text, stacked right panel, status bar, design doc, WCAG 2.2 AA in both themes                                                                                          |

## Standards gaps

Checked against `reops/standards` on 2026-12-15; closed in the M3–M7 pull request unless marked otherwise.

| Standard                     | Gap                                                               | State                      |
| ---------------------------- | ----------------------------------------------------------------- | -------------------------- |
| `open-source.md` release.yml | no release workflow                                               | added                      |
| `env.md`                     | no `.env.example` with the release names                          | added (names only)         |
| `docs.md`                    | no `deployment.md` with the variables                             | added                      |
| `open-source.md` ADRs        | whole-vault encryption had no record                              | ADR 0008 supersedes 0006   |
| `docs.md` / `privacy.md`     | the update check was not listed                                   | listed                     |
| `open-source.md` changelog   | no `CHANGELOG.md`                                                 | made by the release commit |
| `open-source.md` launch      | social preview, public visibility (hero GIF and screenshots done) | open (owner, at 1.0)       |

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
