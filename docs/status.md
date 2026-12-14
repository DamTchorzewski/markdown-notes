# Status

What works, what waits and what is missing, milestone by milestone ([plan.md](plan.md)). As of 2026-12-14.

| #   | Milestone            | State       |
| --- | -------------------- | ----------- |
| M0  | bootstrap            | done        |
| M1  | vault and notes      | not started |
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

## Waits for the owner

- GitHub settings, labels and the release secrets from [repository.md](repository.md).
- Switching the repository to public at the launch.
