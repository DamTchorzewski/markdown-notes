//! The vault's `.trash` folder: what is in it, where each entry came from, restore and empty. The origins are kept
//! in `.trash/.markdown-notes.json`; entries put there by other apps (Obsidian) restore to the vault root.

use std::collections::BTreeMap;
use std::fs;

use serde::{Deserialize, Serialize};

use crate::error::{Result, VaultError};
use crate::vault::{TRASH_FOLDER, Vault, file_name_of, free_name, join, parent_of, split_extension};

const RECORD: &str = ".markdown-notes.json";

#[derive(Debug, Default, Serialize, Deserialize)]
struct Record {
    entries: BTreeMap<String, Origin>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Origin {
    from: String,
    deleted_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    /// The name inside `.trash`.
    pub name: String,
    /// Where it was before; `None` when unknown.
    pub from: Option<String>,
    pub deleted_ms: i64,
    pub is_folder: bool,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

fn load(vault: &Vault) -> Record {
    fs::read_to_string(vault.root().join(TRASH_FOLDER).join(RECORD))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn store(vault: &Vault, record: &Record) -> Result<()> {
    let path = vault.root().join(TRASH_FOLDER).join(RECORD);
    fs::write(path, serde_json::to_string_pretty(record)?)?;
    Ok(())
}

pub(crate) fn record(vault: &Vault, name: &str, from: &str) -> Result<()> {
    let mut record = load(vault);
    record.entries.insert(
        name.to_owned(),
        Origin {
            from: from.to_owned(),
            deleted_ms: now_ms(),
        },
    );
    store(vault, &record)
}

/// What is in the trash, newest first.
pub fn list(vault: &Vault) -> Result<Vec<TrashEntry>> {
    let dir = vault.root().join(TRASH_FOLDER);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let record = load(vault);
    let mut entries = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == RECORD || name.starts_with(".mdn-") {
            continue;
        }
        let origin = record.entries.get(&name);
        let modified = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .and_then(|d| i64::try_from(d.as_millis()).ok())
            .unwrap_or(0);
        entries.push(TrashEntry {
            from: origin.map(|o| o.from.clone()),
            deleted_ms: origin.map_or(modified, |o| o.deleted_ms),
            is_folder: entry.file_type()?.is_dir(),
            name,
        });
    }
    entries.sort_by(|a, b| b.deleted_ms.cmp(&a.deleted_ms).then_with(|| a.name.cmp(&b.name)));
    Ok(entries)
}

/// Puts an entry back where it was (its folder is created again if needed; a taken name gets a number).
pub fn restore(vault: &Vault, name: &str) -> Result<String> {
    if name.contains('/') || name.contains('\\') || name == RECORD {
        return Err(VaultError::OutsideVault(name.to_owned()));
    }
    let source = vault.resolve(&join(TRASH_FOLDER, name))?;
    if !source.exists() {
        return Err(VaultError::NotFound(name.to_owned()));
    }
    let mut record = load(vault);
    let wanted = record
        .entries
        .get(name)
        .map_or_else(|| name.to_owned(), |o| o.from.clone());
    let folder = parent_of(&wanted).to_owned();
    let dir = vault.resolve(&folder)?;
    fs::create_dir_all(&dir)?;
    let (stem, ext) = split_extension(file_of(&wanted), source.is_file());
    let target = free_name(&dir, stem, ext);
    fs::rename(&source, dir.join(&target))?;
    record.entries.remove(name);
    store(vault, &record)?;
    Ok(join(&folder, &target))
}

fn file_of(rel: &str) -> &str {
    file_name_of(rel)
}

/// Deletes one entry of the trash for good, or everything when `name` is `None`.
pub fn empty(vault: &Vault, name: Option<&str>) -> Result<usize> {
    let mut record = load(vault);
    let names: Vec<String> = match name {
        Some(name) => vec![name.to_owned()],
        None => list(vault)?.into_iter().map(|e| e.name).collect(),
    };
    let mut removed = 0;
    for name in names {
        if name.contains('/') || name.contains('\\') || name == RECORD {
            return Err(VaultError::OutsideVault(name));
        }
        let path = vault.resolve(&join(TRASH_FOLDER, &name))?;
        if path.is_dir() {
            fs::remove_dir_all(&path)?;
        } else if path.exists() {
            fs::remove_file(&path)?;
        } else {
            continue;
        }
        record.entries.remove(&name);
        removed += 1;
    }
    if vault.root().join(TRASH_FOLDER).is_dir() {
        store(vault, &record)?;
    }
    Ok(removed)
}
