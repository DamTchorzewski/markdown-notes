# Keep the index in sync with the notify file watcher

Status: accepted
Date: 2026-12-14

## Context

Files change outside the app (another editor, a sync client, `git pull`). The tree, the open note and the index must
follow within a second, without reacting to the app's own writes as if they were outside changes.

## Decision

- `notify` through `notify-debouncer-full` (about 300 ms), recursive on the vault root, started in `src-tauri` when a
  vault opens and stopped when it closes.
- Events are reduced to `created / modified / removed / renamed` of paths inside the vault, ignoring hidden folders
  (`.git`, `.obsidian`, `.trash`) and non-note files except for the attachment list.
- The core reindexes the affected notes; the app emits one `vault://changed` event with the paths to the UI, which
  refreshes the tree and, if the open note changed on disk and has no unsaved edits, reloads it (with unsaved edits it
  shows a conflict choice).
- The app's own writes record the new content hash; an event whose file still has that hash is ignored.

## Consequences

- Works the same with network drives only as far as the OS reports events; a manual "Rebuild index" command exists
  for the rest.
- The watcher runs in Tauri; the core stays testable by calling the same `apply_changes` function directly.

## Alternatives considered

- **Polling**: simple and portable, but either slow or wasteful on large vaults.
- **Only reindex on focus**: misses changes while the window is open next to another editor.
