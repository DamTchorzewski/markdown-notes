//! Links inside encrypted notes follow a rename or move too. A note a key opens right now is rewritten at once; a
//! locked one gets the move queued in `.markdown-notes/pending-links.json` (vault paths only, never note text) and is
//! rewritten the next time a key opens it.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::crypto::{self, is_encrypted_note};
use crate::error::Result;
use crate::links::rewrite_moves;
use crate::names::is_note_name;
use crate::unlocked::{KeyFor, UnlockedIndex};
use crate::vault::Vault;

pub const PENDING_FILE: &str = ".markdown-notes/pending-links.json";

/// The moves each locked encrypted note still has to apply to its links: `(old note path, new note path)`.
#[derive(Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingLinks {
    notes: BTreeMap<String, Vec<(String, String)>>,
}

/// What a move did to the links inside encrypted notes.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedLinks {
    /// Unlocked notes whose links were rewritten now.
    pub rewritten: usize,
    /// Locked notes that will be checked when they are unlocked.
    pub waiting: usize,
}

impl PendingLinks {
    pub fn load(vault: &Vault) -> Result<Self> {
        match std::fs::read(vault.root().join(PENDING_FILE)) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e.into()),
        }
    }

    /// Writes the queue, or removes the file when nothing waits.
    pub fn save(&self, vault: &Vault) -> Result<()> {
        let path = vault.root().join(PENDING_FILE);
        if self.notes.is_empty() {
            match std::fs::remove_file(&path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                _ => return Ok(()),
            }
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let json = serde_json::to_vec_pretty(self).map_err(std::io::Error::other)?;
        std::fs::write(path, json)?;
        Ok(())
    }

    /// How many locked notes wait.
    pub fn len(&self) -> usize {
        self.notes.len()
    }

    pub fn is_empty(&self) -> bool {
        self.notes.is_empty()
    }

    /// A folder or note moved from `from` to `to`: waiting notes under it and queued targets under it follow.
    fn rebase(&mut self, from: &str, to: &str) {
        let notes = std::mem::take(&mut self.notes);
        for (note, mut moves) in notes {
            for (_, new) in &mut moves {
                *new = rebase(new, from, to);
            }
            self.notes.insert(rebase(&note, from, to), moves);
        }
    }

    /// Queues `moves` for `note`, folding a chain (a → b, then b → c) into one step (a → c).
    fn add(&mut self, note: &str, moves: &[(String, String)]) {
        let queued = self.notes.entry(note.to_owned()).or_default();
        for (old, new) in moves {
            for entry in queued.iter_mut() {
                if entry.1 == *old {
                    entry.1.clone_from(new);
                }
            }
            if !queued.iter().any(|(o, n)| o == old && n == new) {
                queued.push((old.clone(), new.clone()));
            }
        }
    }
}

/// Every note (plain or encrypted) at or under `from`. Call before moving it.
pub fn notes_at(vault: &Vault, from: &str) -> Result<Vec<String>> {
    if is_note_name(from) || is_encrypted_note(from) {
        return Ok(vec![from.to_owned()]);
    }
    let mut notes: Vec<String> = Vec::new();
    for list in [vault.notes_under(from), vault.encrypted_notes_under(from)] {
        match list {
            Ok(found) => notes.extend(found.into_iter().map(|n| n.path)),
            Err(crate::VaultError::NotFound(_) | crate::VaultError::NotAFolder(_)) => {}
            Err(e) => return Err(e),
        }
    }
    Ok(notes)
}

/// After `from` became `to`: rewrites the links to the moved `notes` inside every encrypted note a key opens, and
/// queues the rest. An encrypted note is read as `Note.md`, so its own `.age` suffix is dropped from the link target.
pub fn after_move(
    vault: &Vault,
    mut unlocked: Option<&mut UnlockedIndex>,
    key_for: KeyFor<'_>,
    notes: &[String],
    from: &str,
    to: &str,
) -> Result<EncryptedLinks> {
    let moves: Vec<(String, String)> = notes
        .iter()
        .map(|n| (strip_age(n), strip_age(&rebase(n, from, to))))
        .filter(|(old, new)| old != new)
        .collect();
    let mut pending = PendingLinks::load(vault)?;
    pending.rebase(from, to);
    let mut report = EncryptedLinks::default();
    if !moves.is_empty() {
        for file in vault.encrypted_notes_under("")? {
            let key = key_for(&file.path);
            let text = unlocked.as_deref().and_then(|u| u.read(vault, &file.path));
            if let (Some(key), Some(text)) = (key, text) {
                let (next, _) = rewrite_moves(&text, &moves);
                if next != text {
                    crypto::write_note(vault, &file.path, &key, &next, None)?;
                    if let Some(u) = unlocked.as_deref_mut() {
                        u.written(vault, &file.path, &next)?;
                    }
                    report.rewritten += 1;
                }
            } else {
                pending.add(&file.path, &moves);
                report.waiting += 1;
            }
        }
    }
    pending.save(vault)?;
    Ok(report)
}

/// Applies the queued moves to every waiting note a key now opens. Returns how many notes changed.
pub fn apply_pending(vault: &Vault, unlocked: &mut UnlockedIndex, key_for: KeyFor<'_>) -> Result<usize> {
    let mut pending = PendingLinks::load(vault)?;
    if pending.is_empty() {
        return Ok(0);
    }
    let mut changed = 0;
    let waiting: Vec<String> = pending.notes.keys().cloned().collect();
    for note in waiting {
        if vault.encrypted_file(&note)?.is_none() {
            pending.notes.remove(&note);
            continue;
        }
        let (Some(key), Some(text)) = (key_for(&note), unlocked.read(vault, &note)) else {
            continue;
        };
        let moves = pending.notes.remove(&note).unwrap_or_default();
        let (next, _) = rewrite_moves(&text, &moves);
        if next != text {
            crypto::write_note(vault, &note, &key, &next, None)?;
            unlocked.written(vault, &note, &next)?;
            changed += 1;
        }
    }
    pending.save(vault)?;
    Ok(changed)
}

fn rebase(path: &str, from: &str, to: &str) -> String {
    if path == from {
        to.to_owned()
    } else if let Some(rest) = path.strip_prefix(from).filter(|r| r.starts_with('/')) {
        format!("{to}{rest}")
    } else {
        path.to_owned()
    }
}

fn strip_age(path: &str) -> String {
    path.strip_suffix(crypto::AGE_EXTENSION).unwrap_or(path).to_owned()
}
