# Lock one note or all notes with age, unlock once per session, lock again when idle

Status: accepted (supersedes [0006](0006-age-note-encryption.md))
Date: 2026-12-15

## Context

ADR 0006 chose `age` with a passphrase per note and left whole-vault encryption out. The v1.0 scope asks for both:
a single sensitive note, and a vault where every note is unreadable on disk, with an automatic lock after a while
without use. Typing a passphrase for every note of a locked vault, and paying a scrypt run (about a second) for each,
would make that mode unusable.

## Decision

- Still **`age`** only, never our own cryptography. Encrypted notes are binary `age` files named `Note.md.age`, which
  `age -d` decrypts too; the vault stays a folder of ordinary files.
- **One note**: `age`'s scrypt recipient with the note's own passphrase (at least 8 characters).
- **Whole vault**: a random X25519 identity, the _vault key_, stored in `.markdown-notes/vault-key.age`, itself
  encrypted with the vault passphrase (scrypt). Every note is encrypted to that key. Unlocking costs one scrypt run;
  each note then opens at once. File and folder names stay visible.
- Keys live **only in memory** of the window that opened the vault, as `secrecy` values. "Lock now" and the
  **auto-lock** (default 10 minutes without a command from that window, 0 turns it off) drop them; the UI then shows
  the unlock screen.
- Encrypted notes are left out of the search index, the backlinks and the version history: their text never reaches a
  file other than the note itself.

## Consequences

- An encrypted vault has no full-text search or backlinks in v1.0 (an in-memory index while unlocked is a follow-up).
- Losing the passphrase loses the notes; the UI says so before encrypting.
- Saving a note locked with its own passphrase runs scrypt again (about a second of CPU per save).

## Alternatives considered

- **Passphrase per note in a locked vault**: one scrypt run per note opened, and a prompt for each.
- **An encrypted container** (a single file for the whole vault): hides names too, but breaks "plain files in your
  folder" and every other tool that reads the vault.
