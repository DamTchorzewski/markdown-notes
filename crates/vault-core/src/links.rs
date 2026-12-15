//! Keeps links working when a note is renamed or moved: every `[[link]]` and `[text](link.md)` that pointed to the
//! old place is rewritten to the new one, with its `#heading` and `|alias` kept.

use std::collections::BTreeMap;

use crate::error::Result;
use crate::index::{Index, link_key};
use crate::names::note_title;
use crate::vault::{Vault, file_name_of};

/// Rewrites the links of `text` whose target key is `old_key`; `new_path` is the new vault path of the note
/// (`Projects/Plan.md`). Returns the new text and the number of links changed. Code blocks and inline code are
/// left alone.
pub fn rewrite(text: &str, old_key: &str, new_path: &str) -> (String, usize) {
    let new_stem = new_path.strip_suffix(".md").unwrap_or(new_path);
    let new_title = note_title(file_name_of(new_path));
    let mut out = String::with_capacity(text.len());
    let mut changed = 0;
    let mut in_fence = false;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            out.push_str(line);
            continue;
        }
        if in_fence {
            out.push_str(line);
            continue;
        }
        out.push_str(&rewrite_line(line, old_key, new_stem, new_title, &mut changed));
    }
    (out, changed)
}

fn rewrite_line(line: &str, old_key: &str, new_stem: &str, new_title: &str, changed: &mut usize) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while !rest.is_empty() {
        // Inline code is copied as it is.
        if let Some(after) = rest.strip_prefix('`') {
            let end = after.find('`').map_or(rest.len(), |i| i + 2);
            out.push_str(&rest[..end]);
            rest = &rest[end..];
            continue;
        }
        if let Some(after) = rest.strip_prefix("[[")
            && let Some(end) = after.find("]]")
        {
            let inner = &after[..end];
            let split = inner.find(['#', '|']).unwrap_or(inner.len());
            let (target, tail) = inner.split_at(split);
            if link_key(target) == old_key {
                let replacement = if target.contains('/') { new_stem } else { new_title };
                out.push_str("[[");
                out.push_str(replacement);
                out.push_str(tail);
                out.push_str("]]");
                *changed += 1;
            } else {
                out.push_str(&rest[..end + 4]);
            }
            rest = &after[end + 2..];
            continue;
        }
        if let Some(after) = rest.strip_prefix("](")
            && let Some(end) = after.find(')')
        {
            let dest = &after[..end];
            let (target, anchor) = dest.split_once('#').map_or((dest, None), |(t, a)| (t, Some(a)));
            let decoded = target.replace("%20", " ");
            if !decoded.contains("://") && link_key(&decoded) == old_key {
                out.push_str("](");
                out.push_str(&format!("{new_stem}.md").replace(' ', "%20"));
                if let Some(anchor) = anchor {
                    out.push('#');
                    out.push_str(anchor);
                }
                out.push(')');
                *changed += 1;
            } else {
                out.push_str(&rest[..end + 3]);
            }
            rest = &after[end + 1..];
            continue;
        }
        let ch = rest.chars().next().unwrap_or_default();
        out.push(ch);
        rest = &rest[ch.len_utf8()..];
    }
    out
}

/// Rewrites the links to every `(old note path, new note path)` of `moves`, by path and by title.
pub fn rewrite_moves(text: &str, moves: &[(String, String)]) -> (String, usize) {
    let mut text = text.to_owned();
    let mut count = 0;
    for (old_note, new_note) in moves {
        for key in [link_key(old_note), link_key(note_title(file_name_of(old_note)))] {
            let (next, n) = rewrite(&text, &key, new_note);
            text = next;
            count += n;
        }
    }
    (text, count)
}

/// What a move will touch: for every note at or under `from`, the link keys that reach it now and the notes that
/// link to it. Call before moving, while the index still knows the old places.
pub fn plan_move(vault: &Vault, index: &Index, from: &str) -> Result<BTreeMap<String, Vec<String>>> {
    let mut plan = BTreeMap::new();
    let notes = if crate::names::is_note_name(from) {
        vec![from.to_owned()]
    } else {
        notes_in(vault, from)?
    };
    for note in notes {
        let sources: Vec<String> = index.backlinks(vault, &note)?.into_iter().map(|b| b.path).collect();
        if !sources.is_empty() {
            plan.insert(note, sources);
        }
    }
    Ok(plan)
}

fn notes_in(vault: &Vault, folder: &str) -> Result<Vec<String>> {
    match vault.notes_under(folder) {
        Ok(notes) => Ok(notes.into_iter().map(|n| n.path).collect()),
        Err(crate::VaultError::NotFound(_) | crate::VaultError::NotAFolder(_)) => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

/// Rewrites the links found by [`plan_move`] after `from` became `to`, and reindexes what changed. Returns the
/// notes whose text changed.
pub fn apply_move(
    vault: &Vault,
    index: &mut Index,
    plan: &BTreeMap<String, Vec<String>>,
    from: &str,
    to: &str,
) -> Result<Vec<String>> {
    let rebase = |path: &str| -> String {
        if path == from {
            to.to_owned()
        } else if let Some(rest) = path.strip_prefix(from).filter(|r| r.starts_with('/')) {
            format!("{to}{rest}")
        } else {
            path.to_owned()
        }
    };
    let mut changed = Vec::new();
    // Group by the linking note, so each file is read and written once.
    let mut by_source: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    for (old_note, sources) in plan {
        for source in sources {
            by_source
                .entry(rebase(source))
                .or_default()
                .push((old_note.clone(), rebase(old_note)));
        }
    }
    for (source, moves) in by_source {
        let Ok(text) = vault.read_note(&source) else {
            continue;
        };
        let (text, count) = rewrite_moves(&text, &moves);
        if count > 0 {
            vault.write_note(&source, &text)?;
            changed.push(source);
        }
    }
    index.forget(from)?;
    index.sync(vault)?;
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_wiki_links_with_heading_and_alias() {
        let text = "See [[Plan]], [[plan#Goals|goals]] and [[Projects/Plan]] but not [[Planet]].\n";
        let (out, n) = rewrite(text, "plan", "Work/Roadmap.md");
        assert_eq!(
            out,
            "See [[Roadmap]], [[Roadmap#Goals|goals]] and [[Projects/Plan]] but not [[Planet]].\n"
        );
        assert_eq!(n, 2);
        let (out, n) = rewrite(text, "projects/plan", "Work/Roadmap.md");
        assert!(out.contains("[[Work/Roadmap]]"));
        assert_eq!(n, 1);
    }

    #[test]
    fn rewrites_markdown_links_and_skips_code() {
        let text = "[a](My%20Plan.md#x) `[[My Plan]]`\n```\n[[My Plan]]\n```\n[[My Plan]]\n";
        let (out, n) = rewrite(text, "my plan", "New Name.md");
        assert_eq!(
            out,
            "[a](New%20Name.md#x) `[[My Plan]]`\n```\n[[My Plan]]\n```\n[[New Name]]\n"
        );
        assert_eq!(n, 2);
    }
}
