# Use CodeMirror 6 with live-preview ViewPlugins as the editor

Status: accepted
Date: 2026-12-14

## Context

The editor is the product. It must edit the Markdown source (so the file stays exactly what the user typed) while
showing it rendered, handle large notes, and support `[[` link autocomplete.

## Decision

- **CodeMirror 6** with `@codemirror/lang-markdown` (GFM), mounted by a small React wrapper of our own (no
  third-party React binding).
- **Live preview** as `ViewPlugin`s that build `Decoration`s from the syntax tree for the visible ranges only: hide
  markup (`**`, `#`, link targets) except on the lines with a selection, replace images, check boxes and horizontal
  rules with widgets, style headings and code.
- **Wiki links** as a ViewPlugin (mark and click handler) plus an `@codemirror/autocomplete` source fed by the index
  (titles, aliases, headings after `#`).
- Rendering for export and the reading view uses the same parser family (`markdown-it` is not added): HTML is produced
  in Rust with `pulldown-cmark` for export and sanitised with `ammonia`.

## Consequences

- The file on disk is never rewritten by a renderer; what you see is decorations over the source.
- Decorations are recomputed for the viewport only, so a 10 000-line note stays responsive.

## Alternatives considered

- **ProseMirror / TipTap / Milkdown** (rich text): Markdown becomes a serialisation of a document model, which
  reformats the user's files on save.
- **A textarea with a side-by-side preview**: simple, but not the expected experience in 2026.
