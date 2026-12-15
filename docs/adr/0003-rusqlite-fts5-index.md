# Index the vault with rusqlite and SQLite FTS5

Status: accepted
Date: 2026-12-14

## Context

Search, backlinks, tags and link autocomplete need queries across all notes in milliseconds. The index is a cache of
the files ([ADR 0002](0002-plain-markdown-files-as-source-of-truth.md)): it may be deleted and rebuilt at any time.

## Decision

- **rusqlite** with the `bundled` feature (SQLite compiled in, FTS5 enabled), one connection owned by the core behind
  a mutex; WAL mode.
- Tables: `notes` (path, title, mtime, size, hash), `notes_fts` (FTS5 over `title` and `body`, tokenizer
  `unicode61 remove_diacritics 2` so `zolw` finds `żółw`), `links` (source, target, kind, line), `tags` (note, tag),
  `headings`; a `meta` row with the schema version. A schema change bumps the version and rebuilds the index.
- The index file lives in the OS cache folder, one per vault (named by a hash of the canonical vault path).
- On open: compare `mtime` and `size` (then the hash) of every file with the index and reindex only what changed.

## Consequences

- One synchronous API, easy to test with a temporary file; no async runtime in the core.
- The `bundled` build adds a C compile (a few seconds in CI, cached) and makes the SQLite version the same on every OS.

## Alternatives considered

- **sqlx**: async and compile-time checked queries, but it needs a runtime in the core and a database at build time
  (or offline metadata) for a local cache with a handful of queries.
- **tantivy**: a better search engine, but a second store next to SQLite for links and tags; FTS5 covers the need.
- **In-memory only**: no cold-start cost to store, but every start rescans and reparses the whole vault.
