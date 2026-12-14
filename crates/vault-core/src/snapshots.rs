//! Local version history: before a save, the text on disk is copied to the app's data folder (never into the vault),
//! at most once every [`MIN_GAP_MS`] per note, keeping the last [`KEEP`] copies.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::Result;

pub const MIN_GAP_MS: i64 = 5 * 60 * 1000;
pub const KEEP: usize = 50;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// The time it was taken, ms since 1970; also its id.
    pub taken_ms: i64,
    pub size: u64,
}

/// A stable 64-bit hash (FNV-1a) for folder names.
pub fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |hash, &b| {
        (hash ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}

pub struct Snapshots {
    dir: PathBuf,
}

impl Snapshots {
    /// `dir` is the snapshot folder of one vault (the app passes `<data>/snapshots/<hash of the vault path>`).
    pub fn new(dir: impl AsRef<Path>) -> Self {
        Self {
            dir: dir.as_ref().to_path_buf(),
        }
    }

    fn note_dir(&self, rel: &str) -> PathBuf {
        self.dir.join(format!("{:016x}", fnv1a(rel.to_lowercase().as_bytes())))
    }

    /// Keeps a copy of `old_text` (the note before a save) unless a copy was taken in the last few minutes or the
    /// latest copy has the same text. Returns true when a copy was written.
    pub fn take(&self, rel: &str, old_text: &str, now_ms: i64) -> Result<bool> {
        if old_text.trim().is_empty() {
            return Ok(false);
        }
        let dir = self.note_dir(rel);
        let existing = self.list(rel)?;
        if let Some(last) = existing.first() {
            if now_ms - last.taken_ms < MIN_GAP_MS {
                return Ok(false);
            }
            if fs::read_to_string(dir.join(format!("{}.md", last.taken_ms)))
                .ok()
                .as_deref()
                == Some(old_text)
            {
                return Ok(false);
            }
        }
        fs::create_dir_all(&dir)?;
        fs::write(dir.join("path.txt"), rel)?;
        fs::write(dir.join(format!("{now_ms}.md")), old_text)?;
        for old in existing.iter().skip(KEEP - 1) {
            let _ = fs::remove_file(dir.join(format!("{}.md", old.taken_ms)));
        }
        Ok(true)
    }

    /// The copies of a note, newest first.
    pub fn list(&self, rel: &str) -> Result<Vec<Snapshot>> {
        let dir = self.note_dir(rel);
        if !dir.is_dir() {
            return Ok(Vec::new());
        }
        let mut snapshots = Vec::new();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if let Some(taken_ms) = name.strip_suffix(".md").and_then(|s| s.parse().ok()) {
                snapshots.push(Snapshot {
                    taken_ms,
                    size: entry.metadata()?.len(),
                });
            }
        }
        snapshots.sort_by_key(|s| std::cmp::Reverse(s.taken_ms));
        Ok(snapshots)
    }

    pub fn read(&self, rel: &str, taken_ms: i64) -> Result<String> {
        Ok(fs::read_to_string(self.note_dir(rel).join(format!("{taken_ms}.md")))?)
    }

    /// After a rename or move the history follows the note.
    pub fn moved(&self, from: &str, to: &str) -> Result<()> {
        let old = self.note_dir(from);
        if old.is_dir() {
            let new = self.note_dir(to);
            if new.exists() {
                fs::remove_dir_all(&new)?;
            }
            fs::rename(&old, &new)?;
            fs::write(new.join("path.txt"), to)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_copies_with_a_gap_and_follows_moves() {
        let dir = tempfile::tempdir().unwrap();
        let snaps = Snapshots::new(dir.path());
        assert!(snaps.take("a.md", "one", 1_000_000).unwrap());
        assert!(!snaps.take("a.md", "two", 1_000_000 + 1000).unwrap(), "too soon");
        assert!(!snaps.take("a.md", "one", 1_000_000 + MIN_GAP_MS).unwrap(), "same text");
        assert!(snaps.take("a.md", "two", 1_000_000 + MIN_GAP_MS).unwrap());
        assert_eq!(snaps.list("a.md").unwrap().len(), 2);
        snaps.moved("a.md", "b/c.md").unwrap();
        assert_eq!(snaps.read("b/c.md", 1_000_000).unwrap(), "one");
        for i in 0..60 {
            snaps
                .take("b/c.md", &format!("v{i}"), 10_000_000 + i * MIN_GAP_MS)
                .unwrap();
        }
        assert_eq!(snaps.list("b/c.md").unwrap().len(), KEEP);
    }
}
