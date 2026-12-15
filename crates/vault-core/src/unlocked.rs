//! The index of a vault while it is unlocked (ADR 0008): plain notes and the encrypted notes a key opens, in memory
//! only. Search, backlinks, tags and the map of links then cover encrypted notes too; locking drops it all, and the
//! index file on disk never sees their text.

use std::collections::HashMap;

use crate::crypto::{self, Key};
use crate::error::Result;
use crate::index::{Backlink, Index};
use crate::vault::{NoteFile, Vault};

/// What opens an encrypted note, if anything does (the vault key or the note's own passphrase).
pub type KeyFor<'a> = &'a dyn Fn(&str) -> Option<Key>;

pub struct UnlockedIndex {
    index: Index,
    /// The decrypted text of each encrypted note, with the size and time of the file it came from.
    texts: HashMap<String, (NoteFile, String)>,
}

impl UnlockedIndex {
    /// Indexes every plain note, and every encrypted note `key_for` opens. Texts of `previous` whose file did not
    /// change are reused, so a note locked with its own passphrase is not decrypted (a second of scrypt) again.
    pub fn build(vault: &Vault, key_for: KeyFor<'_>, previous: Option<Self>) -> Result<Self> {
        let mut index = Index::in_memory()?;
        index.sync(vault)?;
        let mut old = previous.map(|p| p.texts).unwrap_or_default();
        let mut texts = HashMap::new();
        for file in vault.encrypted_notes_under("")? {
            let text = match old.remove(&file.path) {
                Some((was, text)) if was == file => Some(text),
                _ => decrypt(vault, &file.path, key_for),
            };
            if let Some(text) = text {
                index.put_note(&file, &text)?;
                texts.insert(file.path.clone(), (file, text));
            }
        }
        Ok(Self { index, texts })
    }

    pub fn index(&self) -> &Index {
        &self.index
    }

    /// The text of a note: the decrypted one for an encrypted note, else the file's.
    pub fn read(&self, vault: &Vault, rel: &str) -> Option<String> {
        if crypto::is_encrypted_note(rel) {
            self.texts.get(rel).map(|(_, text)| text.clone())
        } else {
            vault.read_note(rel).ok()
        }
    }

    pub fn backlinks(&self, vault: &Vault, rel: &str) -> Result<Vec<Backlink>> {
        self.index.backlinks_with(&|path| self.read(vault, path), rel)
    }

    pub fn unlinked_mentions(&self, vault: &Vault, rel: &str) -> Result<Vec<Backlink>> {
        self.index.unlinked_mentions_with(&|path| self.read(vault, path), rel)
    }

    /// Indexes one note again (plain or encrypted) after it changed on disk; drops it when it is gone or no key
    /// opens it.
    pub fn refresh(&mut self, vault: &Vault, rel: &str, key_for: KeyFor<'_>) -> Result<()> {
        if !crypto::is_encrypted_note(rel) {
            return self.index.refresh(vault, rel);
        }
        let Some(file) = vault.encrypted_file(rel)? else {
            return self.forget(rel);
        };
        if self.texts.get(rel).is_some_and(|(was, _)| *was == file) {
            return Ok(());
        }
        match decrypt(vault, rel, key_for) {
            Some(text) => self.put(file, text),
            None => self.forget(rel),
        }
    }

    /// After the app itself wrote an encrypted note: its new text, without decrypting the file again.
    pub fn written(&mut self, vault: &Vault, rel: &str, text: &str) -> Result<()> {
        match vault.encrypted_file(rel)? {
            Some(file) => self.put(file, text.to_owned()),
            None => self.forget(rel),
        }
    }

    /// Drops every note under `prefix` (a note or a folder).
    pub fn forget(&mut self, prefix: &str) -> Result<()> {
        let folder = format!("{prefix}/");
        self.texts
            .retain(|path, _| path != prefix && !path.starts_with(&folder));
        self.index.forget(prefix)
    }

    fn put(&mut self, file: NoteFile, text: String) -> Result<()> {
        self.index.put_note(&file, &text)?;
        self.texts.insert(file.path.clone(), (file, text));
        Ok(())
    }
}

fn decrypt(vault: &Vault, rel: &str, key_for: KeyFor<'_>) -> Option<String> {
    crypto::read_note(vault, rel, &key_for(rel)?).ok()
}
