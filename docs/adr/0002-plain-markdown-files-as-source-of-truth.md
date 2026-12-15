# Keep notes as plain Markdown files in an Obsidian-compatible vault

Status: accepted
Date: 2026-12-14

## Context

Users of notes apps fear lock-in: a proprietary database or format makes leaving (or syncing with a tool of their
choice) hard. The prototype stored notes as rows in SQLite.

## Decision

- A **vault** is any folder. Every note is a UTF-8 `.md` file; folders are real folders; attachments are ordinary
  files. The app never stores note content anywhere else.
- The format follows what Obsidian reads: CommonMark + GFM, `[[wiki links]]` with `|alias` and `#heading`,
  `![[embeds]]`, `#tags` (nested with `/`), YAML front matter (`tags`, `aliases`). A `.obsidian/` folder is left
  untouched and its `attachmentFolderPath` is honoured when present.
- App data that is not a note (window state, recent vaults, the index) lives in the OS app-data and cache folders, not
  in the vault, so a sync client never syncs a database file.
- Every write is atomic (write a temporary file in the same folder, then rename) and paths from the UI are resolved and
  checked to stay inside the vault.

## Consequences

- Notes survive the app: any editor, `git`, Dropbox or Syncthing work on the vault as is.
- Changes can come from outside at any moment, so the app must watch the folder ([ADR 0004](0004-notify-watcher-keeps-index-in-sync.md)).
- Features that need structure (backlinks, search) come from an index rebuilt from the files ([ADR 0003](0003-rusqlite-fts5-index.md)).

## Alternatives considered

- **Database as the truth** (the prototype, Joplin): fast queries, but lock-in and conflicts with file sync.
- **An index folder inside the vault** (`.markdown-notes/`): portable, but a sync client would copy and conflict on
  the SQLite file.
