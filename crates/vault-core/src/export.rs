//! Backups and imports: the whole vault to a `.zip`, and a `.zip` into a folder of the vault.

use std::fmt::Write as _;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;

use zip::write::SimpleFileOptions;

use crate::attachments;
use crate::error::{Result, VaultError};
use crate::vault::{Vault, file_name_of, free_name, join, split_extension};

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
            let name = entry
                .name()
                .map_or_else(|_| format!("entry {i}"), std::borrow::Cow::into_owned);
            return Err(VaultError::OutsideVault(name));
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

/// The embeds of a note: `![alt](target)` and `![[target]]` / `![[target|size]]`, as (byte range, target).
fn embeds(text: &str) -> Vec<(std::ops::Range<usize>, String)> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(start) = text[at..].find("![").map(|i| i + at) {
        let rest = &text[start + 2..];
        if let Some(inner) = rest.strip_prefix('[') {
            if let Some(end) = inner.find("]]").filter(|&e| !inner[..e].contains('\n')) {
                let target = inner[..end].split('|').next().unwrap_or("").trim().to_owned();
                out.push((start..start + 2 + 1 + end + 2, target));
                at = start + 5 + end;
                continue;
            }
        } else if let Some(close) = rest.find("](").filter(|&c| !rest[..c].contains('\n')) {
            let after = &rest[close + 2..];
            if let Some(end) = after.find(')').filter(|&e| !after[..e].contains('\n')) {
                let raw = after[..end].split_whitespace().next().unwrap_or("");
                let target = raw.trim_matches(['<', '>']).replace("%20", " ");
                let range_start = start + 2 + close + 2;
                out.push((range_start..range_start + end, target));
                at = range_start + end;
                continue;
            }
        }
        at = start + 2;
    }
    out
}

/// Saves a note's text to `dest` (a `.md` outside the vault) with the files it embeds copied into a folder next to
/// it (`<name> files/`), and the links pointing there. Links to the web or to missing files stay as they are.
/// Returns the number of files copied.
pub fn note_with_attachments(vault: &Vault, note: &str, text: &str, dest: &Path) -> Result<usize> {
    let stem = dest
        .file_stem()
        .map_or_else(|| "note".into(), |s| s.to_string_lossy().into_owned());
    let folder_name = format!("{stem} files");
    let folder = dest.parent().unwrap_or(Path::new(".")).join(&folder_name);
    let mut copied: Vec<(String, String)> = Vec::new();
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for (range, target) in embeds(text) {
        let Some(rel) = attachments::find(vault, note, &target)? else {
            continue;
        };
        let name = if let Some((_, name)) = copied.iter().find(|(r, _)| *r == rel) {
            name.clone()
        } else {
            fs::create_dir_all(&folder)?;
            let original = file_name_of(&rel);
            let (stem, ext) = split_extension(original, true);
            let name = free_name(&folder, stem, ext);
            fs::copy(vault.resolve(&rel)?, folder.join(&name))?;
            copied.push((rel.clone(), name.clone()));
            name
        };
        let link = format!("{folder_name}/{name}").replace(' ', "%20");
        out.push_str(&text[last..range.start]);
        if text[range.clone()].starts_with("![[") {
            let _ = write!(out, "![]({link})");
        } else {
            out.push_str(&link);
        }
        last = range.end;
    }
    out.push_str(&text[last..]);
    fs::write(dest, out)?;
    Ok(copied.len())
}

#[cfg(test)]
mod tests {
    use super::embeds;

    #[test]
    fn finds_markdown_and_wiki_embeds() {
        let text = "a ![x](assets/a%20b.png \"t\") b ![[c.png|200]] ![[d.png]] [not](e.png)";
        let found: Vec<String> = embeds(text).into_iter().map(|(_, t)| t).collect();
        assert_eq!(found, ["assets/a b.png", "c.png", "d.png"]);
    }
}
