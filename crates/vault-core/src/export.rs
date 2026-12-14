//! Backups and imports: the whole vault to a `.zip`, and a `.zip` into a folder of the vault.

use std::fs;
use std::io::{Read, Write};
use std::path::Path;

use zip::write::SimpleFileOptions;

use crate::error::{Result, VaultError};
use crate::vault::{Vault, join};

fn zip_error(error: zip::result::ZipError) -> VaultError {
    match error {
        zip::result::ZipError::Io(e) => VaultError::Io(e),
        other => VaultError::Io(std::io::Error::other(other.to_string())),
    }
}

/// Writes every file of the vault into `dest` (a `.zip` outside the vault). Hidden folders (`.obsidian`, `.trash`,
/// `.git`) are left out unless `include_hidden`. Returns the number of files.
pub fn backup(vault: &Vault, dest: &Path, include_hidden: bool) -> Result<usize> {
    let parent = dest.parent().map(fs::canonicalize).transpose()?.unwrap_or_default();
    if parent.starts_with(vault.root()) {
        return Err(VaultError::OutsideVault(dest.display().to_string()));
    }
    let file = fs::File::create(dest)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut count = 0;
    add_folder(vault, &mut zip, options, "", include_hidden, &mut count)?;
    zip.finish().map_err(zip_error)?;
    Ok(count)
}

fn add_folder(
    vault: &Vault,
    zip: &mut zip::ZipWriter<fs::File>,
    options: SimpleFileOptions,
    folder: &str,
    include_hidden: bool,
    count: &mut usize,
) -> Result<()> {
    let dir = vault.resolve(folder)?;
    let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<std::io::Result<_>>()?;
    entries.sort_by_key(fs::DirEntry::file_name);
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if (name.starts_with('.') && !include_hidden) || name.starts_with(".mdn-") {
            continue;
        }
        let rel = join(folder, &name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            zip.add_directory(format!("{rel}/"), options).map_err(zip_error)?;
            add_folder(vault, zip, options, &rel, include_hidden, count)?;
        } else if kind.is_file() {
            zip.start_file(rel.as_str(), options).map_err(zip_error)?;
            let mut source = fs::File::open(entry.path())?;
            let mut buffer = Vec::new();
            source.read_to_end(&mut buffer)?;
            zip.write_all(&buffer)?;
            *count += 1;
        }
    }
    Ok(())
}

/// Unpacks a `.zip` into `folder` of the vault (created when missing). Entries that would leave the folder are
/// refused (zip slip); existing files are never overwritten (they get a number). Returns the number of files.
pub fn import_zip(vault: &Vault, source: &Path, folder: &str) -> Result<usize> {
    let file = fs::File::open(source)?;
    let mut archive = zip::ZipArchive::new(file).map_err(zip_error)?;
    let base = vault.resolve(folder)?;
    fs::create_dir_all(&base)?;
    let mut count = 0;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(zip_error)?;
        let Some(inner) = entry.enclosed_name() else {
            return Err(VaultError::OutsideVault(entry.name().to_owned()));
        };
        let parts: Vec<String> = inner
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect();
        let rel = join(folder, &parts.join("/"));
        let target = vault.resolve(&rel)?;
        if entry.is_dir() {
            fs::create_dir_all(&target)?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let target = if target.exists() {
            let dir = target.parent().unwrap_or(&base).to_path_buf();
            let name = target
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let (stem, ext) = crate::vault::split_extension(&name, true);
            dir.join(crate::vault::free_name(&dir, stem, ext))
        } else {
            target
        };
        let mut out = fs::File::create(target)?;
        std::io::copy(&mut entry, &mut out)?;
        count += 1;
    }
    Ok(count)
}
