# Changelog

All notable changes to Notewright. The format follows [Keep a Changelog](https://keepachangelog.com) and the project
uses [Semantic Versioning](https://semver.org).

## [1.0.1] - 2026-12-15

### Fixes

- **deps:** Zip 9.9.0 for the vault export and import

## [1.0.0] - 2026-12-15

### Features

- Start the Tauri 2 app with a React UI and the vault-core crate
- **core:** Open a folder as a vault and manage its notes safely
- **app:** Expose the vault commands and pick the folder from Rust
- **ui:** Browse the vault tree and edit notes with autosave
- **core:** Index the notes in SQLite FTS5 and rewrite links on rename
- **app:** Keep the index in sync with a file watcher and expose search
- **ui:** Search, tags, outline, backlinks and unlinked mentions
- **core:** Add attachments, trash restore, templates, snapshots, backup and age encryption
- **app:** Open a vault per window with Quick Capture, auto-lock and the updater
- **editor:** Switch to CodeMirror with live preview, split view and a command palette
- **ui:** Add trash, daily notes, templates, map of links, history, export and password locks
- **ui:** Show front matter properties, diff earlier versions and open the palette with Ctrl+K
- **ui:** Filter the map of links by folder or tag and show the local graph of the open note
- Export a note as .md with its attachments and keep the split preview in step with the source
- Search an unlocked vault in memory, lock on sleep or screen lock and test against the age CLI
- **core:** Encrypted sync through the user's own Git repository and a local semantic index
- **app:** Commands for encrypted sync and local semantic search, off the vault lock
- **ui:** Map of links in WebGL, board view, sync and semantic IPC with fake twins
- **ui:** App bar with sync and lock, right panel tabs, sync dialog, ask panel and board mode
- **ui:** Warm dark theme, mode and slash hints in the status bar, a board column seed
- Name the app Notewright in the UI, the installers and the docs
- **ui:** New layout with a vault card, folders and tags, breadcrumbs and a stacked right panel
- Links inside encrypted notes follow a rename or move

### Fixes

- **app:** Keep the watcher alive without a read of its field
- **build:** Keep @tauri-apps/api on the minor of the tauri crate and format the commands
- **app:** Build the window URL without format! in a map and set the vault with if let

### Documentation

- Add the plan to v1.0 and ADRs 0001-0007
- **status:** Track the milestones of the rebuild
- **adr:** Keep the FTS5 tokenizer on one line
- Relicense under MIT for DamReboot IT and add the community files
- Add the readme, architecture, testing, privacy and repository pages
- Describe the vault commands and mark M1 done
- Cover every v1.0 requirement in the plan and mark M2 done
- Mark the map of links filters as done
- Screenshots, design notes and the plan and status for M8 to M11
- Hero GIF, the gitleaks scan and the encrypted link rewrite in the status
- Update the repository About description and topics set on 2026-12-15
- **readme:** Use the shared header with the icon, name, badges and hero GIF
- **readme:** Put the icon next to the name
- **repository:** The short description and the website link
- **images:** A new social preview in the shared layout

