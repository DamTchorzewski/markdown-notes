# Design

How Notewright looks and why. The tokens live in [src/styles.css](../src/styles.css); this page explains them.

![Notewright in the dark theme](images/screenshot-dark.png)

## Product name

The app is called **Notewright** inside the app only: the window title, the app bar, the installers (`productName` in
`src-tauri/tauri.conf.json`), the README and the docs. The UI reads it from one constant,
`PRODUCT_NAME` in [src/lib/product.ts](../src/lib/product.ts); Rust reads `productName` from the Tauri config. The
repository, the crates, the npm package and the bundle identifier keep `markdown-notes`, so settings, vault caches and
update channels of existing installs stay where they are.

## Palette

| Token      | Dark      | Light     | Used for                                        |
| ---------- | --------- | --------- | ----------------------------------------------- |
| `--bg`     | `#1b1917` | `#f8f4ee` | warm charcoal / paper behind everything         |
| `--accent` | `#f08a70` | `#a13a22` | coral: links, the primary action, the open note |
| `--sage`   | `#a6cdb0` | `#3d6b4a` | sage: success, sync, math blocks                |
| `--serif`  | Charter … | Charter … | reading text in Live Preview and the preview    |
| `--mono`   | system    | system    | Source view, code, the omnibox shortcut         |

Both themes meet WCAG 2.2 AA contrast; axe checks them in CI (`tests/e2e/a11y.spec.ts`).

## Layout

- **App bar**: the name, the vault (labelled "Vault:"), a search-or-command box (Ctrl+K), the sync and lock pills.
- **Left**: a vault card (name, number of notes, settings, close), "New note" and "Daily note", the folder tree, the
  tags with counts, and a card that says in plain words how the folder is protected (encrypted with a lock button, or
  plain files with an offer to add a password).
- **Middle**: the view switch (Live preview, Split, Source, Board) with small icon buttons for Focus, Go to, favourite,
  earlier versions, export and lock; breadcrumbs of the note's path, a large title, its tags as chips, the front
  matter folded to one line, serif text (a little larger than body text) with coral links; a status bar with words, characters, reading time and mode.
- **Right**, stacked: ask your notes (local semantic search, off by default), the local map of the open note (a tall box, at least 22rem), then
  its properties, outline, backlinks and mentions.

Every icon button has a text name for screen readers and a tooltip; user-facing text avoids technical words.
