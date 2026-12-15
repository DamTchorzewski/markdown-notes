# Encrypt notes with the age format, never with our own crypto

Status: superseded by [0008](0008-vault-key-and-auto-lock.md)
Date: 2026-12-14

## Context

Some notes (password hints, health, finances) should be unreadable on disk and in a sync client, while the rest of the
vault stays plain. Home-made cryptography is the classic mistake of notes apps.

## Decision

- The **`age`** crate (the reference Rust implementation of the age format) with a **passphrase** (scrypt recipient).
- An encrypted note is a separate file, `Note.md.age`, ASCII-armoured, which the `age` CLI decrypts too
  (`age -d Note.md.age`). Encrypting replaces `Note.md` with it; decrypting does the reverse.
- The decrypted text exists only in memory while the note is open; it is never indexed, cached or written elsewhere.
  The passphrase is kept in memory for the session only if the user ticks "remember until I quit".
- Interoperability is tested: a file made by the `age` CLI fixture opens, and a file we write decrypts with the
  library's own decryptor.

## Consequences

- Encrypted notes are not searchable and their links are not in the backlinks (said in the UI).
- Losing the passphrase loses the note: the UI says so before the first encryption.

## Alternatives considered

- **AES-GCM with our own key derivation and file format**: possible, but our format, our bugs, and no outside tool can
  open the files.
- **Whole-vault encryption** (an encrypted container): protects names too, but breaks "plain files in your folder".
