# Build Markdown Notes with Tauri 2, React and a Rust core library

Status: accepted
Date: 2026-12-14

## Context

The prototype (`Notes-app`, 2025-02) was an Electron app keeping notes in a committed `database.sqlite` through
`sqlite3` and an embedded Express server. A notes app is opened all day: it should start fast, use little memory, ship
as a small installer for Windows, macOS and Linux, and keep its data logic testable without a window.

## Decision

- **Tauri 2** for the shell: the system web view (WebView2, WKWebView, WebKitGTK) instead of a bundled Chromium.
- **React 19 + TypeScript (strict) + Vite** for the UI.
- **Rust** for everything that touches data, split in two crates of one Cargo workspace:
  - `crates/vault-core`: a plain library with no Tauri dependency (paths, Markdown parsing, the index, export,
    encryption), tested with `cargo test` on any OS without a display;
  - `src-tauri`: thin `#[tauri::command]` wrappers, app state, the file watcher, menus and the updater.
- The UI reaches Rust only through typed wrappers in `src/lib/ipc.ts`; the Tauri **capabilities** grant the web view
  no file-system or shell plugin, so a script injected into a note preview cannot read the disk.

## Consequences

- Installers of a few MB instead of 100+ MB; memory close to the web view's own.
- Two languages and two sets of checks (ESLint, Prettier, Vitest; clippy, rustfmt, cargo test), both in CI.
- Rendering differs slightly between the three web views: the UI sticks to widely supported CSS and is checked in
  Chromium (Playwright) and by hand in WebKitGTK before a release.

## Alternatives considered

- **Keep Electron**: 100+ MB per installer, a Node back end in the same process as the UI, and the prototype's design
  (a database as the truth) would be rebuilt anyway.
- **Svelte or Vue instead of React**: equally viable; React has the widest pool of contributors and the most mature
  CodeMirror integrations.
- **All logic in TypeScript with the Tauri fs plugin**: easier at first, but it opens the file system to the web view
  and leaves the index, parser and crypto without the Rust test suite.
