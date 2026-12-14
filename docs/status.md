# Status

What works, what waits and what is missing, milestone by milestone ([plan.md](plan.md)). As of 2026-12-14.

| #   | Milestone            | State       |
| --- | -------------------- | ----------- |
| M0  | bootstrap            | done        |
| M1  | vault and notes      | done        |
| M2  | index, search, links | not started |
| M3  | editor               | not started |
| M4  | attachments and tags | not started |
| M5  | export and import    | not started |
| M6  | encryption           | not started |
| M7  | release `v1.0.0`     | not started |

## Works

- The Tauri 2 app starts with the React UI (welcome screen, Polish and English, light and dark).
- `vault-core` and `src-tauri` form one Cargo workspace; `app_info` is the first command.
- Checks: Prettier, ESLint (strict, type-checked), `tsc`, Vitest, rustfmt, clippy (`-D warnings`, pedantic),
  `cargo test`, Playwright + axe; CI and the Linux build on GitHub Actions.
- The Electron prototype of `Notes-app` is removed; its history stays in git.
- Vaults: pick a folder (system dialog), reopen the last one at start, a list of recent vaults.
- File tree of the vault (folders first, hidden folders such as `.obsidian` and `.trash` left out); new note
  (`Untitled`, `Untitled 1`, …), new folder, rename (F2 or ✎), move by drag and drop, delete to the vault's `.trash`
  folder (Delete or 🗑); names that would break on Windows, macOS or Linux are refused with an explanation.
- A plain-text editor with autosave (600 ms after typing stops, on leaving the field, Ctrl+S) and atomic writes.
- Every path from the UI is checked to stay inside the vault, symbolic links included (`crates/vault-core/tests`).

## Waits for the owner

- GitHub settings, labels and the release secrets from [repository.md](repository.md).
- Switching the repository to public at the launch.
