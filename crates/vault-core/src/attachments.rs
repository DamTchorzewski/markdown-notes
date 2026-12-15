//! Files a note embeds: images and other attachments, stored in the vault (by default in `assets/`) and linked with
//! a relative path, so the note shows them in any Markdown editor.

use std::fs;

use base64::Engine as _;

use crate::error::{Result, VaultError};
use crate::names::validate_name;
use crate::vault::{Vault, free_name, join, parent_of, split_extension};

/// The default attachment folder at the vault root.
pub const ASSETS_FOLDER: &str = "assets";

/// Embeds larger than this are not sent to the preview.
pub const MAX_PREVIEW_BYTES: u64 = 25 * 1024 * 1024;

/// The MIME type of a file, by its extension.
pub fn mime_type(name: &str) -> &'static str {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        "txt" | "md" => "text/plain",
        _ => "application/octet-stream",
    }
}

/// The folder where new attachments go: Obsidian's `attachmentFolderPath` when the vault has one (a fixed folder,
/// not "next to the note"), else `assets`.
pub fn attachment_folder(vault: &Vault) -> String {
    let config = vault.root().join(".obsidian/app.json");
    let from_obsidian = fs::read_to_string(config)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|json| json.get("attachmentFolderPath")?.as_str().map(str::to_owned))
        .map(|p| p.trim_matches('/').to_owned())
        .filter(|p| !p.is_empty() && !p.starts_with('.'));
    from_obsidian.unwrap_or_else(|| ASSETS_FOLDER.to_owned())
}

/// Finds a file a note embeds: relative to the note's folder, then to the vault root, then by file name anywhere
/// (Obsidian's `![[image.png]]` uses the bare name).
pub fn find(vault: &Vault, note: &str, target: &str) -> Result<Option<String>> {
    let target = target.trim().trim_start_matches("./");
    if target.is_empty() || target.contains("://") {
        return Ok(None);
    }
    for candidate in [join(parent_of(note), target), target.to_owned()] {
        if let Ok(path) = vault.resolve(&candidate)
            && path.is_file()
        {
            return Ok(Some(candidate));
        }
    }
    let name = target.rsplit('/').next().unwrap_or(target).to_lowercase();
    find_by_name(vault, "", &name)
}

fn find_by_name(vault: &Vault, folder: &str, name: &str) -> Result<Option<String>> {
    let dir = vault.folder_path(folder)?;
    let mut folders = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if file_name.starts_with('.') {
            continue;
        }
        let kind = entry.file_type()?;
        if kind.is_file() && file_name.to_lowercase() == name {
            return Ok(Some(join(folder, &file_name)));
        }
        if kind.is_dir() {
            folders.push(join(folder, &file_name));
        }
    }
    for sub in folders {
        if let Some(found) = find_by_name(vault, &sub, name)? {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

/// A file of the vault as a `data:` URL for the preview, or `None` when missing or too large.
pub fn data_url(vault: &Vault, note: &str, target: &str) -> Result<Option<String>> {
    let Some(rel) = find(vault, note, target)? else {
        return Ok(None);
    };
    let path = vault.resolve(&rel)?;
    if fs::metadata(&path)?.len() > MAX_PREVIEW_BYTES {
        return Ok(None);
    }
    let bytes = fs::read(path)?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(Some(format!("data:{};base64,{encoded}", mime_type(&rel))))
}

/// Stores a pasted or dropped file in the attachment folder under a free name and returns the Markdown that embeds
/// it from `note`: `![](../assets/image.png)` for an image, `[report.pdf](assets/report.pdf)` otherwise.
pub fn save(vault: &Vault, note: &str, file_name: &str, bytes: &[u8]) -> Result<(String, String)> {
    let file_name = file_name.trim();
    let file_name = if file_name.is_empty() { "pasted.png" } else { file_name };
    let clean: String = file_name
        .chars()
        .map(|c| {
            if "/\\:*?\"<>|".contains(c) || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let clean = clean.trim_start_matches('.').to_owned();
    validate_name(&clean).map_err(|_| VaultError::InvalidName(file_name.to_owned()))?;
    let folder = attachment_folder(vault);
    let dir = vault.resolve(&folder)?;
    fs::create_dir_all(&dir)?;
    let (stem, ext) = split_extension(&clean, true);
    let name = free_name(&dir, stem, ext);
    fs::write(dir.join(&name), bytes)?;
    let rel = join(&folder, &name);
    let link = relative_link(note, &rel);
    let encoded = link.replace(' ', "%20");
    let markdown = if mime_type(&name).starts_with("image/") {
        format!("![]({encoded})")
    } else {
        format!("[{name}]({encoded})")
    };
    Ok((rel, markdown))
}

/// The path from the folder of `from` (a note) to `to`, both vault paths: `Daily/a.md` + `assets/x.png` →
/// `../assets/x.png`.
pub fn relative_link(from: &str, to: &str) -> String {
    let from_dir: Vec<&str> = parent_of(from).split('/').filter(|p| !p.is_empty()).collect();
    let to_parts: Vec<&str> = to.split('/').collect();
    let common = from_dir.iter().zip(&to_parts).take_while(|(a, b)| a == b).count();
    let mut parts: Vec<&str> = vec![".."; from_dir.len() - common];
    parts.extend(&to_parts[common..]);
    parts.join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relative_links_climb_out_of_folders() {
        assert_eq!(relative_link("Note.md", "assets/a.png"), "assets/a.png");
        assert_eq!(
            relative_link("Daily/2026/Note.md", "assets/a.png"),
            "../../assets/a.png"
        );
        assert_eq!(relative_link("assets/Note.md", "assets/a.png"), "a.png");
    }

    #[test]
    fn mime_types_by_extension() {
        assert_eq!(mime_type("A.PNG"), "image/png");
        assert_eq!(mime_type("x"), "application/octet-stream");
    }
}
