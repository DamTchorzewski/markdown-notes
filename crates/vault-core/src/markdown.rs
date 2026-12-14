//! What the index needs from a note: its title, links, tags and headings (docs/adr/0003-rusqlite-fts5-index.md).
//!
//! Parsed with pulldown-cmark (GFM + wiki links + YAML front matter), so `[[links]]` and `#tags` inside code are
//! ignored, as in Obsidian.

use pulldown_cmark::{Event, HeadingLevel, LinkType, MetadataBlockKind, Options, Parser, Tag, TagEnd};
use serde::Serialize;

use crate::names::note_title;

/// A link from a note to another note or file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    /// The target as written, without `#heading` and `|alias`: `Projects/Plan`, `Plan.md`, `image.png`.
    pub target: String,
    /// The `#heading` part, if any.
    pub heading: Option<String>,
    /// `![[...]]` or `![](...)`.
    pub embed: bool,
    /// 1-based line of the link in the note.
    pub line: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Heading {
    pub level: u8,
    pub text: String,
    pub line: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ParsedNote {
    /// The file name without `.md` (as Obsidian shows it).
    pub title: String,
    /// The note's text without the front matter, for full-text search.
    pub body: String,
    pub links: Vec<Link>,
    /// Without `#`, lower-case, unique, in order of appearance; nested tags keep their `/`.
    pub tags: Vec<String>,
    pub headings: Vec<Heading>,
    /// Other names of the note from the front matter (`aliases:`), used to resolve links.
    pub aliases: Vec<String>,
}

fn options() -> Options {
    Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS
        | Options::ENABLE_WIKILINKS
}

/// Parses a note whose file name is `file_name` (with or without `.md`).
pub fn parse(file_name: &str, text: &str) -> ParsedNote {
    let line_starts: Vec<usize> = std::iter::once(0)
        .chain(text.match_indices('\n').map(|(i, _)| i + 1))
        .collect();
    let line_of = |offset: usize| u32::try_from(line_starts.partition_point(|&s| s <= offset)).unwrap_or(u32::MAX);

    let mut note = ParsedNote {
        title: note_title(file_name).to_owned(),
        ..ParsedNote::default()
    };
    let mut front_matter: Option<String> = None;
    let mut in_front_matter = false;
    let mut in_code = false;
    let mut heading: Option<(u8, String, u32)> = None;
    let mut body_start = 0;

    for (event, range) in Parser::new_ext(text, options()).into_offset_iter() {
        match event {
            Event::Start(Tag::MetadataBlock(MetadataBlockKind::YamlStyle)) => in_front_matter = true,
            Event::End(TagEnd::MetadataBlock(_)) => {
                in_front_matter = false;
                body_start = range.end;
            }
            Event::Start(Tag::CodeBlock(_)) => in_code = true,
            Event::End(TagEnd::CodeBlock) => in_code = false,
            Event::Start(Tag::Heading { level, .. }) => {
                heading = Some((level_number(level), String::new(), line_of(range.start)));
            }
            Event::End(TagEnd::Heading(_)) => {
                if let Some((level, text, line)) = heading.take() {
                    note.headings.push(Heading {
                        level,
                        text: text.trim().to_owned(),
                        line,
                    });
                }
            }
            Event::Start(Tag::Link {
                link_type, dest_url, ..
            }) => {
                push_link(&mut note.links, link_type, &dest_url, false, line_of(range.start));
            }
            Event::Start(Tag::Image {
                link_type, dest_url, ..
            }) => {
                push_link(&mut note.links, link_type, &dest_url, true, line_of(range.start));
            }
            Event::Text(text) if in_front_matter => front_matter.get_or_insert_with(String::new).push_str(&text),
            Event::Text(text) => {
                if let Some((_, heading_text, _)) = heading.as_mut() {
                    heading_text.push_str(&text);
                }
                if !in_code {
                    collect_tags(&text, &mut note.tags);
                }
            }
            Event::Code(text) => {
                if let Some((_, heading_text, _)) = heading.as_mut() {
                    heading_text.push_str(&text);
                }
            }
            _ => {}
        }
    }
    if let Some(yaml) = front_matter {
        let (tags, aliases) = front_matter_lists(&yaml);
        for tag in tags {
            push_unique(&mut note.tags, normalise_tag(&tag));
        }
        note.aliases = aliases;
    }
    note.tags.retain(|t| !t.is_empty());
    text.get(body_start..)
        .unwrap_or(text)
        .trim_start_matches(['\r', '\n'])
        .clone_into(&mut note.body);
    note
}

fn level_number(level: HeadingLevel) -> u8 {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

fn push_link(links: &mut Vec<Link>, link_type: LinkType, dest: &str, embed: bool, line: u32) {
    let is_wiki = matches!(link_type, LinkType::WikiLink { .. });
    if !is_wiki && (dest.contains("://") || dest.starts_with("mailto:") || dest.starts_with('#') || dest.is_empty()) {
        return;
    }
    let dest = if is_wiki { dest.to_owned() } else { percent_decode(dest) };
    let (target, heading) = match dest.split_once('#') {
        Some((target, heading)) => (target.trim(), Some(heading.trim().to_owned())),
        None => (dest.trim(), None),
    };
    if target.is_empty() {
        return;
    }
    links.push(Link {
        target: target.to_owned(),
        heading,
        embed,
        line,
    });
}

/// `%20` and the like in ordinary Markdown links (`[x](My%20Note.md)`).
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && let Some(hex) = s.get(i + 1..i + 3)
            && let Ok(b) = u8::from_str_radix(hex, 16)
        {
            out.push(b);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_owned())
}

/// `#tag`, `#nested/tag`, `#tag-with_dashes`; not `#123`, not `a#b`, not a URL fragment.
fn collect_tags(text: &str, tags: &mut Vec<String>) {
    let mut prev: Option<char> = None;
    for (i, c) in text.char_indices() {
        if c == '#' && prev.is_none_or(char::is_whitespace) {
            let rest = &text[i + 1..];
            let end = rest
                .find(|ch: char| !(ch.is_alphanumeric() || matches!(ch, '_' | '-' | '/')))
                .unwrap_or(rest.len());
            let tag = rest[..end].trim_end_matches('/');
            if !tag.is_empty() && !tag.chars().all(|ch| ch.is_ascii_digit()) {
                push_unique(tags, normalise_tag(tag));
            }
        }
        prev = Some(c);
    }
}

fn normalise_tag(tag: &str) -> String {
    tag.trim().trim_start_matches('#').to_lowercase()
}

fn push_unique(list: &mut Vec<String>, value: String) {
    if !list.contains(&value) {
        list.push(value);
    }
}

/// `tags:` and `aliases:` of the YAML front matter, in the three forms Obsidian writes:
/// `tags: [a, b]`, `tags: a, b` / `tags: a b`, and a `- a` list on the following lines.
fn front_matter_lists(yaml: &str) -> (Vec<String>, Vec<String>) {
    let mut tags = Vec::new();
    let mut aliases = Vec::new();
    let mut current: Option<&mut Vec<String>> = None;
    for line in yaml.lines() {
        let trimmed = line.trim();
        if let Some(item) = trimmed.strip_prefix("- ") {
            if let Some(list) = current.as_deref_mut() {
                list.push(unquote(item));
            }
            continue;
        }
        current = None;
        let Some((key, value)) = trimmed.split_once(':') else {
            continue;
        };
        let list = match key.trim() {
            "tags" | "tag" => &mut tags,
            "aliases" | "alias" => &mut aliases,
            _ => continue,
        };
        let value = value.trim();
        if value.is_empty() {
            current = Some(list);
        } else {
            let inner = value.trim_start_matches('[').trim_end_matches(']');
            let separator = if inner.contains(',') { ',' } else { ' ' };
            for part in inner.split(separator).map(str::trim).filter(|p| !p.is_empty()) {
                list.push(unquote(part));
            }
        }
    }
    (tags, aliases)
}

fn unquote(s: &str) -> String {
    s.trim().trim_matches(|c| c == '"' || c == '\'').to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn targets(note: &ParsedNote) -> Vec<&str> {
        note.links.iter().map(|l| l.target.as_str()).collect()
    }

    #[test]
    fn finds_wiki_and_markdown_links_with_lines() {
        let note = parse(
            "Home.md",
            "# Home\n\nSee [[Plan]] and [[Projects/Archive/Old|the old one]].\n[x](My%20Note.md) [web](https://x.y)\n![[diagram.png]]\n[[Plan#Goals]]\n",
        );
        assert_eq!(
            targets(&note),
            ["Plan", "Projects/Archive/Old", "My Note.md", "diagram.png", "Plan"]
        );
        assert_eq!(note.links[0].line, 3);
        assert!(note.links[3].embed);
        assert_eq!(note.links[4].heading.as_deref(), Some("Goals"));
    }

    #[test]
    fn ignores_links_and_tags_in_code() {
        let note = parse(
            "a.md",
            "```\n[[NotALink]] #nottag\n```\n`[[Inline]] #inline` real #tag\n",
        );
        assert!(note.links.is_empty(), "{:?}", note.links);
        assert_eq!(note.tags, ["tag"]);
    }

    #[test]
    fn collects_tags_from_text_and_front_matter() {
        let note = parse(
            "a.md",
            "---\ntags: [Work, \"ideas\"]\naliases:\n  - Alpha\n  - \"Al\"\n---\n# Title #heading-tag\nText #Project/Sub, #123 a#b #ok_1 #ok-2\n",
        );
        assert_eq!(
            note.tags,
            ["heading-tag", "project/sub", "ok_1", "ok-2", "work", "ideas"]
        );
        assert_eq!(note.aliases, ["Alpha", "Al"]);
        assert!(note.body.starts_with("# Title"));
        assert_eq!(
            note.headings,
            [Heading {
                level: 1,
                text: "Title #heading-tag".into(),
                line: 7
            }]
        );
    }

    #[test]
    fn front_matter_lists_in_every_form() {
        assert_eq!(front_matter_lists("tags: a, b").0, ["a", "b"]);
        assert_eq!(front_matter_lists("tags: a b").0, ["a", "b"]);
        assert_eq!(front_matter_lists("tags:\n- a\n- b\ntitle: x").0, ["a", "b"]);
    }

    #[test]
    fn the_title_is_the_file_name() {
        assert_eq!(parse("Plan.md", "# Something else").title, "Plan");
    }
}
