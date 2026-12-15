//! File and folder names that are valid on Windows, macOS and Linux alike, so a vault can move between them.

use crate::error::{Result, VaultError};

/// The extension of a note.
pub const NOTE_EXTENSION: &str = "md";

const FORBIDDEN: &[char] = &['/', '\\', ':', '*', '?', '"', '<', '>', '|'];
const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2",
    "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Checks one path component typed by the user (a note or folder name, with or without its extension).
pub fn validate_name(name: &str) -> Result<()> {
    let invalid = || VaultError::InvalidName(name.to_owned());
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed != name || name == "." || name == ".." {
        return Err(invalid());
    }
    if name.starts_with('.') || name.ends_with('.') {
        return Err(invalid());
    }
    if name.chars().any(|c| FORBIDDEN.contains(&c) || c.is_control()) {
        return Err(invalid());
    }
    let stem = name.split('.').next().unwrap_or(name);
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(stem)) {
        return Err(invalid());
    }
    if name.len() > 200 {
        return Err(invalid());
    }
    Ok(())
}

/// The file name of a note called `title`: `Ideas` → `Ideas.md`; `Ideas.md` stays.
pub fn note_file_name(title: &str) -> String {
    if is_note_name(title) {
        title.to_owned()
    } else {
        format!("{title}.{NOTE_EXTENSION}")
    }
}

/// True for `*.md` (any case).
pub fn is_note_name(name: &str) -> bool {
    std::path::Path::new(name)
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case(NOTE_EXTENSION))
}

/// The title of a note: its file name without `.md` (or `.md.age` for an encrypted note).
pub fn note_title(file_name: &str) -> &str {
    let file_name = match file_name.strip_suffix(crate::crypto::AGE_EXTENSION) {
        Some(plain) if is_note_name(plain) => plain,
        _ => file_name,
    };
    if is_note_name(file_name) {
        &file_name[..file_name.len() - NOTE_EXTENSION.len() - 1]
    } else {
        file_name
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_ordinary_names() {
        for name in ["Ideas", "Plan 2027.md", "żółw", "a-b_c (1)", "notes.v2"] {
            assert!(validate_name(name).is_ok(), "{name}");
        }
    }

    #[test]
    fn rejects_names_that_break_a_platform_or_leave_the_folder() {
        for name in [
            "",
            " ",
            " lead",
            "trail ",
            ".",
            "..",
            ".hidden",
            "dot.",
            "a/b",
            "a\\b",
            "c:d",
            "what?",
            "x|y",
            "CON",
            "nul.md",
            "tab\tname",
        ] {
            assert!(validate_name(name).is_err(), "{name:?}");
        }
    }

    #[test]
    fn adds_and_strips_the_extension() {
        assert_eq!(note_file_name("Ideas"), "Ideas.md");
        assert_eq!(note_file_name("Ideas.MD"), "Ideas.MD");
        assert_eq!(note_title("Ideas.md"), "Ideas");
        assert_eq!(note_title("photo.png"), "photo.png");
        assert_eq!(note_title("Secret.md.age"), "Secret");
        assert_eq!(note_title("archive.age"), "archive.age");
    }
}
