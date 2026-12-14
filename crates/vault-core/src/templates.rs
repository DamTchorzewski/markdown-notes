//! Templates (notes in the vault's `Templates/` folder) and daily notes. The UI passes the local date and time, so
//! the core needs no time-zone database.

use std::fmt::Write as _;

use crate::error::Result;
use crate::names::{is_note_name, note_title};
use crate::vault::{Vault, join};

/// The default folder of templates.
pub const TEMPLATES_FOLDER: &str = "Templates";

/// The local moment a template is applied at: `date` is `YYYY-MM-DD`, `time` is `HH:mm`.
#[derive(Debug, Clone, Copy)]
pub struct Moment<'a> {
    pub date: &'a str,
    pub time: &'a str,
}

/// Formats `date` / `time` with the tokens `YYYY`, `YY`, `MM`, `DD`, `HH`, `mm` (as Obsidian's core templates).
pub fn format_moment(format: &str, moment: Moment<'_>) -> String {
    let part = |s: &str, from: usize, to: usize| s.get(from..to).unwrap_or("").to_owned();
    let (year, month, day) = (
        part(moment.date, 0, 4),
        part(moment.date, 5, 7),
        part(moment.date, 8, 10),
    );
    let (hour, minute) = (part(moment.time, 0, 2), part(moment.time, 3, 5));
    let mut out = String::new();
    let mut rest = format;
    while !rest.is_empty() {
        let token = [
            ("YYYY", &year),
            ("YY", &year.get(2..).unwrap_or("").to_owned()),
            ("MM", &month),
            ("DD", &day),
            ("HH", &hour),
            ("mm", &minute),
        ]
        .into_iter()
        .find(|(t, _)| rest.starts_with(t))
        .map(|(t, v)| (t.len(), v.clone()));
        if let Some((len, value)) = token {
            out.push_str(&value);
            rest = &rest[len..];
        } else {
            let c = rest.chars().next().unwrap_or_default();
            out.push(c);
            rest = &rest[c.len_utf8()..];
        }
    }
    out
}

/// Replaces `{{title}}`, `{{date}}`, `{{time}}`, `{{date:FORMAT}}` and `{{time:FORMAT}}`; other `{{…}}` stay.
pub fn apply(template: &str, title: &str, moment: Moment<'_>) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else {
            out.push_str(&rest[start..]);
            return out;
        };
        let key = after[..end].trim();
        let value = match key.split_once(':') {
            _ if key == "title" => Some(title.to_owned()),
            _ if key == "date" => Some(moment.date.to_owned()),
            _ if key == "time" => Some(moment.time.to_owned()),
            Some(("date" | "time", format)) => Some(format_moment(format.trim(), moment)),
            _ => None,
        };
        match value {
            Some(value) => out.push_str(&value),
            None => out.push_str(&rest[start..start + 4 + end]),
        }
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    out
}

/// The templates of the vault, by title.
pub fn list(vault: &Vault, folder: &str) -> Result<Vec<String>> {
    match vault.notes_under(folder) {
        Ok(notes) => Ok(notes.into_iter().map(|n| n.path).filter(|p| is_note_name(p)).collect()),
        Err(crate::VaultError::NotFound(_) | crate::VaultError::NotAFolder(_)) => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

/// Creates a note in `folder` called `title` from a template (or empty); returns its path.
pub fn create_from(
    vault: &Vault,
    folder: &str,
    title: &str,
    template: Option<&str>,
    moment: Moment<'_>,
) -> Result<String> {
    let text = match template {
        Some(template) => apply(&vault.read_note(template)?, title, moment),
        None => String::new(),
    };
    let path = vault.create_note(folder, Some(title))?;
    if !text.is_empty() {
        vault.write_note(&path, &text)?;
    }
    Ok(path)
}

/// Today's daily note: `folder/<date in format>.md`, created (with folders) from the template when missing.
pub fn daily_note(
    vault: &Vault,
    folder: &str,
    format: &str,
    template: Option<&str>,
    moment: Moment<'_>,
) -> Result<(String, bool)> {
    let name = format_moment(if format.is_empty() { "YYYY-MM-DD" } else { format }, moment);
    let mut parent = String::new();
    for part in folder.split('/').filter(|p| !p.is_empty()) {
        let next = join(&parent, part);
        if vault.resolve(&next)?.is_dir() {
            parent = next;
        } else {
            parent = vault.create_folder(&parent, part)?;
        }
    }
    let path = join(&parent, &format!("{name}.md"));
    if vault.note_file(&path)?.is_some() {
        return Ok((path, false));
    }
    let template = template.filter(|t| vault.note_file(t).ok().flatten().is_some());
    let created = create_from(vault, &parent, note_title(&format!("{name}.md")), template, moment)?;
    Ok((created, true))
}

/// Quick Capture: appends `text` to the inbox note under a `## date time` heading, creating the note (and its
/// folders) when missing. Returns the inbox path.
pub fn append_capture(vault: &Vault, inbox: &str, text: &str, moment: Moment<'_>) -> Result<String> {
    let inbox = if inbox.trim().is_empty() {
        "Inbox.md"
    } else {
        inbox.trim()
    };
    let inbox = crate::names::note_file_name(inbox);
    let mut parent = String::new();
    let parts: Vec<&str> = inbox.split('/').filter(|p| !p.is_empty()).collect();
    for part in &parts[..parts.len().saturating_sub(1)] {
        let next = join(&parent, part);
        parent = if vault.resolve(&next)?.is_dir() {
            next
        } else {
            vault.create_folder(&parent, part)?
        };
    }
    let before = if vault.note_file(&inbox)?.is_some() {
        vault.read_note(&inbox)?
    } else {
        String::new()
    };
    let mut out = before.trim_end().to_owned();
    if !out.is_empty() {
        out.push_str("\n\n");
    }
    let _ = write!(out, "## {} {}\n\n{}\n", moment.date, moment.time, text.trim());
    vault.write_note(&inbox, &out)?;
    Ok(inbox)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AT: Moment<'static> = Moment {
        date: "2026-12-14",
        time: "09:05",
    };

    #[test]
    fn fills_the_variables() {
        assert_eq!(
            apply(
                "# {{title}}\n{{date}} {{time}} {{date:DD.MM.YYYY}} {{unknown}} {{",
                "Plan",
                AT
            ),
            "# Plan\n2026-12-14 09:05 14.12.2026 {{unknown}} {{"
        );
        assert_eq!(format_moment("YY/MM HH:mm", AT), "26/12 09:05");
    }

    #[test]
    fn captures_go_to_the_inbox() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        assert_eq!(
            append_capture(&vault, "Inbox/Quick", " first ", AT).unwrap(),
            "Inbox/Quick.md"
        );
        append_capture(&vault, "Inbox/Quick.md", "second", AT).unwrap();
        assert_eq!(
            vault.read_note("Inbox/Quick.md").unwrap(),
            "## 2026-12-14 09:05\n\nfirst\n\n## 2026-12-14 09:05\n\nsecond\n"
        );
    }
}
