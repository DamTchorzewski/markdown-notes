//! A vault is a folder of Markdown notes (docs/adr/0002-plain-markdown-files-as-source-of-truth.md).
//!
//! Every path that crosses the IPC boundary is relative to the vault root and uses `/`, whatever the OS. Each one is
//! checked here before the disk is touched: no absolute paths, no `..`, nothing that resolves outside the root.

use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::error::{Result, VaultError};
use crate::names::{is_note_name, note_file_name, validate_name};

/// The folder where deleted notes go, like Obsidian's "Move to .trash" option; hidden from the tree.
pub const TRASH_FOLDER: &str = ".trash";

/// The title of a new note when the user has not typed one yet.
pub const UNTITLED: &str = "Untitled";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    Folder,
    Note,
    /// `Note.md.age`: a note encrypted with `age`.
    Encrypted,
    File,
}

/// One entry of the file tree, as the sidebar shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    /// Relative to the vault root, `/`-separated; empty for the root itself.
    pub path: String,
    pub kind: EntryKind,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<TreeNode>,
}

/// A note on disk as the index sees it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteFile {
    pub path: String,
    pub modified_ms: i64,
    pub size: u64,
}

fn modified_ms(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

#[derive(Debug, Clone)]
pub struct Vault {
    root: PathBuf,
}

impl Vault {
    /// Opens an existing folder as a vault.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        let root = fs::canonicalize(path).map_err(|_| VaultError::NotFound(path.display().to_string()))?;
        if !root.is_dir() {
            return Err(VaultError::NotAFolder(path.display().to_string()));
        }
        Ok(Self { root })
    }

    /// The canonical root folder.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The folder's own name, shown as the vault name.
    pub fn name(&self) -> String {
        self.root
            .file_name()
            .map_or_else(|| self.root.display().to_string(), |n| n.to_string_lossy().into_owned())
    }

    /// Turns a relative `/` path from the UI into an absolute path inside the vault, or refuses it.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf> {
        let outside = || VaultError::OutsideVault(rel.to_owned());
        if rel.starts_with('/') {
            return Err(outside());
        }
        let mut path = self.root.clone();
        for part in rel.split('/').filter(|p| !p.is_empty()) {
            if part == "." || part == ".." || part.contains('\\') || part.contains(':') {
                return Err(outside());
            }
            let mut components = Path::new(part).components();
            match (components.next(), components.next()) {
                (Some(Component::Normal(_)), None) => path.push(part),
                _ => return Err(outside()),
            }
        }
        // A symbolic link inside the vault must not lead out of it: check the deepest existing ancestor.
        let mut existing = path.as_path();
        while !existing.exists() {
            existing = existing.parent().ok_or_else(outside)?;
        }
        let canonical = fs::canonicalize(existing)?;
        if !canonical.starts_with(&self.root) {
            return Err(outside());
        }
        Ok(path)
    }

    /// The relative `/` path of an absolute path inside the vault.
    pub fn relative(&self, path: &Path) -> Option<String> {
        let rel = path.strip_prefix(&self.root).ok()?;
        let parts: Vec<String> = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect();
        Some(parts.join("/"))
    }

    /// The whole tree under the root: folders first, then by name (case-insensitive); hidden entries
    /// (`.obsidian`, `.trash`, `.git`, temporary files) and symbolic links are left out.
    pub fn tree(&self) -> Result<TreeNode> {
        Ok(TreeNode {
            name: self.name(),
            path: String::new(),
            kind: EntryKind::Folder,
            children: self.children(&self.root)?,
        })
    }

    fn children(&self, dir: &Path) -> Result<Vec<TreeNode>> {
        let mut nodes = Vec::new();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let file_type = entry.file_type()?;
            let Some(path) = self.relative(&entry.path()) else {
                continue;
            };
            if file_type.is_dir() {
                let children = self.children(&entry.path())?;
                nodes.push(TreeNode {
                    name,
                    path,
                    kind: EntryKind::Folder,
                    children,
                });
            } else if file_type.is_file() {
                let kind = if is_note_name(&name) {
                    EntryKind::Note
                } else if crate::crypto::is_encrypted_note(&name) {
                    EntryKind::Encrypted
                } else {
                    EntryKind::File
                };
                nodes.push(TreeNode {
                    name,
                    path,
                    kind,
                    children: Vec::new(),
                });
            }
        }
        nodes.sort_by(|a, b| {
            (a.kind != EntryKind::Folder)
                .cmp(&(b.kind != EntryKind::Folder))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
                .then_with(|| a.name.cmp(&b.name))
        });
        Ok(nodes)
    }

    /// Every note (`*.md`) under `folder` (the root when empty), with its modification time (ms) and size; hidden
    /// folders and symbolic links are skipped, as in the tree.
    pub fn notes_under(&self, folder: &str) -> Result<Vec<NoteFile>> {
        let mut notes = Vec::new();
        let dir = self.folder_path(folder)?;
        self.collect_notes(&dir, is_note_name, &mut notes)?;
        notes.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(notes)
    }

    /// Every encrypted note (`*.md.age`) under `folder`, like [`Vault::notes_under`].
    pub fn encrypted_notes_under(&self, folder: &str) -> Result<Vec<NoteFile>> {
        let mut notes = Vec::new();
        let dir = self.folder_path(folder)?;
        self.collect_notes(&dir, crate::crypto::is_encrypted_note, &mut notes)?;
        notes.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(notes)
    }

    /// The modification time and size of an encrypted note, or `None` when it is gone.
    pub fn encrypted_file(&self, rel: &str) -> Result<Option<NoteFile>> {
        if !crate::crypto::is_encrypted_note(rel) {
            return Err(VaultError::NotANote(rel.to_owned()));
        }
        match fs::metadata(self.resolve(rel)?) {
            Ok(meta) if meta.is_file() => Ok(Some(NoteFile {
                path: rel.to_owned(),
                modified_ms: modified_ms(&meta),
                size: meta.len(),
            })),
            Ok(_) => Ok(None),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    fn collect_notes(&self, dir: &Path, wanted: fn(&str) -> bool, notes: &mut Vec<NoteFile>) -> Result<()> {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let file_type = entry.file_type()?;
            if file_type.is_dir() {
                self.collect_notes(&entry.path(), wanted, notes)?;
            } else if file_type.is_file()
                && wanted(&name)
                && let Some(path) = self.relative(&entry.path())
            {
                let meta = entry.metadata()?;
                notes.push(NoteFile {
                    path,
                    modified_ms: modified_ms(&meta),
                    size: meta.len(),
                });
            }
        }
        Ok(())
    }

    /// The modification time and size of one note, or `None` when it is gone.
    pub fn note_file(&self, rel: &str) -> Result<Option<NoteFile>> {
        let path = self.note_path(rel)?;
        match fs::metadata(&path) {
            Ok(meta) if meta.is_file() => Ok(Some(NoteFile {
                path: rel.to_owned(),
                modified_ms: modified_ms(&meta),
                size: meta.len(),
            })),
            Ok(_) => Ok(None),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// The text of a note.
    pub fn read_note(&self, rel: &str) -> Result<String> {
        let path = self.note_path(rel)?;
        if !path.is_file() {
            return Err(VaultError::NotFound(rel.to_owned()));
        }
        Ok(fs::read_to_string(path)?)
    }

    /// Saves a note atomically: a hidden temporary file in the same folder is written, flushed and renamed over the
    /// note, so a crash leaves either the old or the new text, never half of it.
    pub fn write_note(&self, rel: &str, content: &str) -> Result<()> {
        self.note_path(rel)?;
        self.write_bytes(rel, content.as_bytes())
    }

    /// Writes any file of the vault atomically (see [`Vault::write_note`]); its folder must exist.
    pub fn write_bytes(&self, rel: &str, content: &[u8]) -> Result<()> {
        let path = self.resolve(rel)?;
        if rel.is_empty() {
            return Err(VaultError::OutsideVault(rel.to_owned()));
        }
        let dir = path.parent().ok_or_else(|| VaultError::OutsideVault(rel.to_owned()))?;
        if !dir.is_dir() {
            return Err(VaultError::NotFound(rel.to_owned()));
        }
        let mut temp = tempfile::Builder::new()
            .prefix(".mdn-")
            .suffix(".tmp")
            .tempfile_in(dir)?;
        temp.write_all(content)?;
        temp.as_file().sync_all()?;
        temp.persist(&path).map_err(|e| VaultError::Io(e.error))?;
        Ok(())
    }

    /// Creates an empty note in `folder`; with no title it is `Untitled`, `Untitled 1`, … whichever is free.
    pub fn create_note(&self, folder: &str, title: Option<&str>) -> Result<String> {
        let dir = self.folder_path(folder)?;
        let file_name = match title {
            Some(title) => {
                validate_name(title)?;
                note_file_name(title)
            }
            None => free_name(&dir, UNTITLED, ".md"),
        };
        let path = dir.join(&file_name);
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                return Err(VaultError::AlreadyExists(file_name));
            }
            Err(e) => return Err(e.into()),
        }
        Ok(join(folder, &file_name))
    }

    /// Creates a folder inside `parent`.
    pub fn create_folder(&self, parent: &str, name: &str) -> Result<String> {
        validate_name(name)?;
        let path = self.folder_path(parent)?.join(name);
        if path.exists() {
            return Err(VaultError::AlreadyExists(name.to_owned()));
        }
        fs::create_dir(&path)?;
        Ok(join(parent, name))
    }

    /// Renames a note or folder in place. A note keeps its `.md` when the new name is typed without it.
    pub fn rename(&self, rel: &str, new_name: &str) -> Result<String> {
        validate_name(new_name)?;
        let from = self.existing(rel)?;
        let new_name = if from.is_file() && is_note_name(rel) {
            note_file_name(new_name)
        } else {
            new_name.to_owned()
        };
        let parent = parent_of(rel);
        let to = self.resolve(&join(parent, &new_name))?;
        let only_case_changes = from
            .file_name()
            .is_some_and(|n| n.to_string_lossy().to_lowercase() == new_name.to_lowercase());
        if to.exists() && !only_case_changes {
            return Err(VaultError::AlreadyExists(new_name));
        }
        fs::rename(&from, &to)?;
        Ok(join(parent, &new_name))
    }

    /// Moves a note or folder into another folder, keeping its name.
    pub fn move_entry(&self, rel: &str, folder: &str) -> Result<String> {
        let from = self.existing(rel)?;
        let target_dir = self.folder_path(folder)?;
        if from.is_dir() && (folder == rel || folder.starts_with(&format!("{rel}/"))) {
            return Err(VaultError::IntoItself(rel.to_owned()));
        }
        let name = file_name_of(rel);
        let to = target_dir.join(name);
        if to.exists() {
            return Err(VaultError::AlreadyExists(name.to_owned()));
        }
        fs::rename(&from, &to)?;
        Ok(join(folder, name))
    }

    /// Moves a note or folder to the vault's `.trash` folder (never a permanent delete); returns where it went.
    pub fn trash(&self, rel: &str) -> Result<String> {
        let from = self.existing(rel)?;
        if rel.is_empty() {
            return Err(VaultError::OutsideVault(rel.to_owned()));
        }
        let trash = self.root.join(TRASH_FOLDER);
        fs::create_dir_all(&trash)?;
        let name = file_name_of(rel);
        let (stem, ext) = split_extension(name, from.is_file());
        let target = free_name(&trash, stem, ext);
        fs::rename(&from, trash.join(&target))?;
        // Where it came from, so it can be restored; a lost record only costs the original place.
        let _ = crate::trash::record(self, &target, rel);
        Ok(join(TRASH_FOLDER, &target))
    }

    pub(crate) fn existing(&self, rel: &str) -> Result<PathBuf> {
        let path = self.resolve(rel)?;
        if rel.is_empty() || !path.exists() {
            return Err(VaultError::NotFound(rel.to_owned()));
        }
        Ok(path)
    }

    fn note_path(&self, rel: &str) -> Result<PathBuf> {
        let path = self.resolve(rel)?;
        if !is_note_name(rel) {
            return Err(VaultError::NotANote(rel.to_owned()));
        }
        Ok(path)
    }

    pub(crate) fn folder_path(&self, rel: &str) -> Result<PathBuf> {
        let path = self.resolve(rel)?;
        if !path.exists() {
            return Err(VaultError::NotFound(rel.to_owned()));
        }
        if !path.is_dir() {
            return Err(VaultError::NotAFolder(rel.to_owned()));
        }
        Ok(path)
    }
}

/// `stem + ext`, or `stem 1 + ext`, `stem 2 + ext`, … whichever does not exist in `dir`.
pub(crate) fn free_name(dir: &Path, stem: &str, ext: &str) -> String {
    let first = format!("{stem}{ext}");
    if !dir.join(&first).exists() {
        return first;
    }
    let mut n = 1u32;
    loop {
        let name = format!("{stem} {n}{ext}");
        if !dir.join(&name).exists() {
            return name;
        }
        n += 1;
    }
}

pub(crate) fn split_extension(name: &str, is_file: bool) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if is_file && i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    }
}

pub(crate) fn join(parent: &str, name: &str) -> String {
    if parent.is_empty() {
        name.to_owned()
    } else {
        format!("{parent}/{name}")
    }
}

pub(crate) fn parent_of(rel: &str) -> &str {
    rel.rfind('/').map_or("", |i| &rel[..i])
}

pub(crate) fn file_name_of(rel: &str) -> &str {
    rel.rfind('/').map_or(rel, |i| &rel[i + 1..])
}
