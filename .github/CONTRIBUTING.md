# Contributing to Markdown Notes

Thank you for helping. This page is the short version; the details live in [docs/](../docs).

## Set up

Requirements: Node 22 and pnpm 11 (`.nvmrc`, `packageManager`), Rust 1.100 (`rust-toolchain.toml`, installed by
rustup on the first `cargo` call) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) of your OS
(WebView2 on Windows, Xcode tools on macOS, WebKitGTK on Linux).

```bash
pnpm install          # installs the git hooks (husky, commitlint, lint-staged)
pnpm app              # the desktop app with hot reload (tauri dev)
pnpm dev              # the UI alone in a browser, with an in-memory fake vault
```

## Checks

Run before you open a pull request; CI runs the same scripts:

| Command          | Does                                                                 |
| ---------------- | -------------------------------------------------------------------- |
| `pnpm format`    | Prettier + `cargo fmt`                                               |
| `pnpm lint`      | ESLint (strict, type-checked) + `cargo clippy -D warnings`           |
| `pnpm typecheck` | `tsc -b`                                                             |
| `pnpm test`      | Vitest + `cargo test` (the core is tested on temporary vaults)       |
| `pnpm test:e2e`  | Playwright against the UI with the fake backend, axe for WCAG 2.2 AA |
| `pnpm check`     | format, lint, types and tests, as CI does                            |

A change to `crates/vault-core` needs a test that would fail without it. A change that writes to the vault keeps the
promise of [ADR 0002](../docs/adr/0002-plain-markdown-files-as-source-of-truth.md): plain files, atomic writes, nothing
outside the vault.

## Branches and commits

- Branch from `develop`: `<type>/<topic>`, for example `feat/tag-pane` or `fix/rename-links`.
- [Conventional Commits](https://www.conventionalcommits.org) in English, checked by commitlint:
  `feat(search): filter results by tag`.
- One pull request per piece of work, into `develop`. Fill in the template (What / Why / Checked / Heads-up).
- Architecture decisions are recorded in [docs/adr/](../docs/adr); a change of one is a new record.
- UI texts go to both `src/locales/en.json` and `src/locales/pl.json` (a test checks the keys match).

Good first issues are labelled
[`good first issue`](https://github.com/DamTchorzewski/markdown-notes/labels/good%20first%20issue). By contributing you
agree that your contribution is licensed under the [MIT License](../LICENSE).
