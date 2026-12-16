<h1 align="center"><img src="docs/images/logo.svg" alt="" width="40" height="40" align="absmiddle"> Notewright</h1>

<p align="center"><b>Local-first notes as plain Markdown files in a folder you own.</b><br>
Live preview, wiki links and backlinks, full-text search, a map of links, a Kanban board and optional encryption, in a small desktop app for Windows, macOS and Linux.</p>

<p align="center">
  <a href="https://github.com/DamTchorzewski/markdown-notes/actions/workflows/build.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/DamTchorzewski/markdown-notes/build.yml?branch=main&style=flat&label=CI"></a>
  <a href="https://github.com/DamTchorzewski/markdown-notes/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/DamTchorzewski/markdown-notes?style=flat&color=c2553f&include_prereleases"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-c2553f?style=flat"></a>
  <a href="https://tauri.app"><img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-c2553f?style=flat"></a>
  <a href="https://www.rust-lang.org"><img alt="Rust 1.100" src="https://img.shields.io/badge/Rust-1.100-c2553f?style=flat"></a>
  <a href="https://react.dev"><img alt="React 19" src="https://img.shields.io/badge/React-19-c2553f?style=flat"></a>
</p>

<p align="center"><img src="docs/images/boards/hero.png" alt="Notewright: folders and tags on the left, a travel note in the live preview in the middle, the graph, backlinks and outline on the right" width="100%"></p>

> **Status:** `v1.0.1` is released. What works and what is left is in [docs/status.md](docs/status.md); the scope is
> in [docs/plan.md](docs/plan.md).

## Features

- **Your folder is the vault**: plain `.md` files you can open anywhere, Obsidian vaults included; deleted notes go
  to the vault's `.trash` and can be restored.
- **Four views**: Live Preview, Split, Source and Focus, with GFM tables and task lists, highlighted code with a Copy
  button, KaTeX math, Mermaid diagrams and callouts; slash commands, word count and reading time.
- **Linked thinking**: `[[wiki links]]` with autocomplete, backlinks, unlinked mentions, links rewritten on rename,
  nested tags, favourites, daily notes, templates, front matter properties and a map of links.
- **Find anything**: full-text search with tag, folder and date filters, a command palette and a quick switcher.
- **Nothing lost**: autosave with atomic writes, earlier versions with a diff, `.zip` backup and import.
- **Media and export**: paste or drop images (stored next to your notes), save as `.md`, `.html` or PDF.
- **Private by design**: lock a note or the whole vault with a password (`age`), auto-lock when idle, no account, no
  telemetry; the only network call is the optional update check ([docs/privacy.md](docs/privacy.md)).
- **Map and board**: a fast map of links with folder and tag filters and neighbour highlight; a note's task lists
  as a Kanban board that writes back to the Markdown.
- **Sync through your own Git repository**, end-to-end encrypted with `age` ([ADR 0009](docs/adr/0009-encrypted-git-sync.md)).
- **Ask your notes**: optional search by meaning with a local Ollama, off by default, nothing leaves the computer
  ([ADR 0010](docs/adr/0010-local-semantic-search.md)).
- **Quick Capture**: Ctrl+Shift+N from anywhere appends a thought to your inbox note.
- **Polish and English**, light and dark, keyboard first, tested for WCAG 2.2 AA.

## Screenshots

<p align="center"><img src="docs/images/hero.gif" alt="Notewright: writing a wiki link, moving a task on the board, the map of links and the command palette" width="100%"></p>

<p align="center"><img src="docs/images/boards/board.png" alt="The Plan note as a board: Goals, Doing and Done columns built from its task lists" width="100%"></p>

<p align="center"><img src="docs/images/boards/map.png" alt="The map of links: six notes and their wiki links, with folder and tag filters" width="100%"></p>

<p align="center"><img src="docs/images/boards/split.png" alt="A note in the split view: Markdown source on the left, the preview on the right" width="100%"></p>

<p align="center"><img src="docs/images/boards/palette.png" alt="The command palette finding notes by part of their name" width="100%"></p>

<p align="center"><img src="docs/images/boards/sync.png" alt="Setting up encrypted sync through your own Git repository" width="100%"></p>

The notes in the images are made up. `pnpm readme:shots` fills the browser build's demo vault and takes the
screenshots (run `pnpm build && pnpm preview` first); `pnpm readme:boards` frames them.

## About

Notewright keeps every note as a `.md` file in an ordinary folder (a _vault_), readable by any editor and by
Obsidian. The app adds what plain files lack, from an index it can always rebuild from those files: search, backlinks,
tags and link autocomplete ([ADR 0002](docs/adr/0002-plain-markdown-files-as-source-of-truth.md)).

- **Local-first**: no account, no cloud of ours, no telemetry ([docs/privacy.md](docs/privacy.md)).
- **No lock-in**: delete the app and your notes are exactly where and what they were.
- This repository was the Electron prototype `Notes-app` (2025); it was renamed and rebuilt on 2026-12-14.

## Tech stack

|         |                                                                       |
| ------- | --------------------------------------------------------------------- |
| Shell   | Tauri 2 ([ADR 0001](docs/adr/0001-tauri-react-rust-core.md))          |
| UI      | React 19, TypeScript (strict), Vite, i18next + react-i18next          |
| Core    | Rust 1.100: `crates/vault-core`, `src-tauri` commands                 |
| Editor  | CodeMirror 6, marked + DOMPurify, KaTeX, Mermaid                      |
| Data    | rusqlite + FTS5, pulldown-cmark, notify, `age`, `zip`                 |
| Tests   | Vitest, Playwright + axe-core, `cargo test`                           |
| Tooling | pnpm, ESLint, Prettier, rustfmt, clippy, husky, commitlint, git-cliff |

Code, comments, documentation and commits are in English; the UI is in English and Polish.

## Quick start

```bash
git clone https://github.com/DamTchorzewski/markdown-notes && cd markdown-notes
pnpm install
pnpm app        # the desktop app (tauri dev); `pnpm dev` runs the UI alone in a browser with a fake vault
```

Requirements: Node 22 (`.nvmrc`), pnpm 11 (`packageManager`), Rust via rustup (`rust-toolchain.toml`) and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) of your system.

## Scripts

| Script              | Does                                                        |
| ------------------- | ----------------------------------------------------------- |
| `pnpm app`          | the desktop app with hot reload (`tauri dev`)               |
| `pnpm dev`          | the UI alone in a browser, with the in-memory fake backend  |
| `pnpm format`       | Prettier and `cargo fmt`                                    |
| `pnpm format:check` | the same, verify only                                       |
| `pnpm lint`         | ESLint (type-checked) and `cargo clippy -D warnings`        |
| `pnpm typecheck`    | `tsc -b`                                                    |
| `pnpm test`         | Vitest and `cargo test`                                     |
| `pnpm test:e2e`     | Playwright and axe against the built UI                     |
| `pnpm check`        | `format:check`, `lint`, `typecheck`, `test`                 |
| `pnpm build`        | the UI into `dist/`                                         |
| `pnpm build:app`    | installers for the current OS into `target/release/bundle/` |
| `pnpm changelog`    | `CHANGELOG.md` from the commits (git-cliff)                 |

## Configuration

Notewright reads no environment variables; everything is in the app's settings
([docs/architecture.md](docs/architecture.md#data-locations)).

## Structure

```
src/                    React UI
  App.tsx               ★ the window's content
  lib/ipc.ts            ★ typed wrappers of the Rust commands
  locales/              ★ en.json, pl.json
  dev/fake-backend.ts   in-memory commands for the browser and the e2e tests
src-tauri/              the Tauri app: commands, config, capabilities, icons
crates/vault-core/      ★ the core library (no Tauri)
tests/e2e/              Playwright specs
docs/                   documentation, ADRs in docs/adr/
```

## Branches and workflows

Work happens on `<type>/<topic>` branches merged into `develop` and released into `main`, with Conventional Commits,
as in the shared `reops/standards` (`git.md`, `workflows.md`, `open-source.md`). CI is
[ci.yml](.github/workflows/ci.yml), builds are [build.yml](.github/workflows/build.yml).

**Departures from the standards (and why)**

- No `deploy.yml` and no `weekly.yml`: nothing is hosted; installers are built from tags.
- No phone project in the e2e tests: the desktop window has a minimum size of 720 × 480.

## Documentation

| Document                                     | Covers                                      |
| -------------------------------------------- | ------------------------------------------- |
| [docs/plan.md](docs/plan.md)                 | scope of 1.0, milestones                    |
| [docs/status.md](docs/status.md)             | what works now                              |
| [docs/architecture.md](docs/architecture.md) | crates, commands, data locations, security  |
| [docs/decisions.md](docs/decisions.md)       | index of the ADRs and other decisions       |
| [docs/testing.md](docs/testing.md)           | the test suites and how to run them         |
| [docs/privacy.md](docs/privacy.md)           | every network call and what it sends        |
| [docs/deployment.md](docs/deployment.md)     | releases, installers and the updater key    |
| [docs/repository.md](docs/repository.md)     | GitHub settings and release secrets (owner) |

## Contributing

See [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md). Issues labelled `good first issue` are a good start.

## License

[MIT](LICENSE) © 2025 DamReboot IT Damian Chabracki.

---

<p align="center"><a href="https://damreboot.pl"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/damreboot/company-dark.svg"><img src="docs/images/damreboot/company-light.svg" alt="damreboot.pl: company website" height="36"></picture></a><a href="https://www.linkedin.com/in/damian-tchorzewski-3b2388275/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/damreboot/linkedin-dark.svg"><img src="docs/images/damreboot/linkedin-light.svg" alt="LinkedIn: let's connect" height="36"></picture></a><a href="mailto:damianchabracki@gmail.com"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/damreboot/email-dark.svg"><img src="docs/images/damreboot/email-light.svg" alt="E-mail: write to me" height="36"></picture></a><a href="https://github.com/DamTchorzewski/markdown-notes/releases"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/damreboot/release-dark.svg"><img src="docs/images/damreboot/release-light.svg" alt="MIT licence and the latest release" height="36"></picture></a></p>

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/damreboot/engineered-dark.svg"><img src="docs/images/damreboot/engineered-light.svg" alt="" height="33" align="middle"></picture> Engineered by <b>Damian Chabracki</b> (DamReboot IT)
</p>
