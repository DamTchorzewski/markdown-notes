//! The search index: a SQLite file with FTS5 that can be deleted and rebuilt at any time
//! (docs/adr/0003-rusqlite-fts5-index.md). The notes on disk stay the only truth.

use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::error::{Result, VaultError};
use crate::markdown::{self, Heading};
use crate::names::note_title;
use crate::vault::{NoteFile, Vault, file_name_of, parent_of};

/// Bump when the tables change: an older index is dropped and rebuilt.
const SCHEMA_VERSION: i64 = 1;

/// Marks around the matched words in a snippet; the UI turns them into `<mark>` without parsing HTML.
pub const MATCH_START: char = '\u{2}';
pub const MATCH_END: char = '\u{3}';

const SCHEMA: &str = "
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    folder TEXT NOT NULL,
    modified_ms INTEGER NOT NULL,
    size INTEGER NOT NULL,
    words INTEGER NOT NULL
);
CREATE VIRTUAL TABLE notes_fts USING fts5(title, body, folded, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE links (note_id INTEGER NOT NULL, target_key TEXT NOT NULL, target TEXT NOT NULL, embed INTEGER NOT NULL, line INTEGER NOT NULL);
CREATE INDEX links_target ON links (target_key);
CREATE INDEX links_note ON links (note_id);
CREATE TABLE tags (note_id INTEGER NOT NULL, tag TEXT NOT NULL);
CREATE INDEX tags_tag ON tags (tag);
CREATE INDEX tags_note ON tags (note_id);
CREATE TABLE aliases (note_id INTEGER NOT NULL, alias_key TEXT NOT NULL);
CREATE INDEX aliases_key ON aliases (alias_key);
CREATE TABLE headings (note_id INTEGER NOT NULL, level INTEGER NOT NULL, text TEXT NOT NULL, line INTEGER NOT NULL);
CREATE INDEX headings_note ON headings (note_id);
";

/// What changed in one sync, for the UI to refresh.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub indexed: Vec<String>,
    pub removed: Vec<String>,
}

impl SyncReport {
    pub fn is_empty(&self) -> bool {
        self.indexed.is_empty() && self.removed.is_empty()
    }
}

/// A search request. `text` may hold `tag:x` and `path:folder` filters too, as typed in the search box.
#[derive(Debug, Default, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchQuery {
    pub text: String,
    pub tags: Vec<String>,
    pub folder: Option<String>,
    /// Inclusive bounds on the modification time, in ms since 1970.
    pub modified_after: Option<i64>,
    pub modified_before: Option<i64>,
    pub limit: Option<u32>,
}

impl SearchQuery {
    /// Moves `tag:x`, `#x` and `path:x` out of `text` into the filters.
    fn normalised(&self) -> Self {
        let mut query = self.clone();
        let mut words = Vec::new();
        for word in self.text.split_whitespace() {
            if let Some(tag) = word
                .strip_prefix("tag:")
                .or_else(|| word.strip_prefix('#').filter(|t| !t.is_empty()))
            {
                query.tags.push(tag.trim_start_matches('#').to_lowercase());
            } else if let Some(folder) = word.strip_prefix("path:") {
                query.folder = Some(folder.trim_matches('/').to_owned());
            } else {
                words.push(word);
            }
        }
        query.text = words.join(" ");
        query
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub title: String,
    /// A piece of the body around the match, the matched words between [`MATCH_START`] and [`MATCH_END`].
    pub snippet: String,
    pub modified_ms: i64,
    pub score: f64,
}

/// A note that links to another one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backlink {
    pub path: String,
    pub title: String,
    pub line: u32,
    /// The text of that line.
    pub context: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCount {
    pub tag: String,
    pub count: u32,
}

/// A note for the quick switcher and `[[` autocomplete.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    pub path: String,
    pub title: String,
    pub aliases: Vec<String>,
    pub modified_ms: i64,
    pub words: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    pub path: String,
    pub title: String,
    /// Links pointing to the note: the UI sizes the dot by it.
    pub links_in: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Graph {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
}

/// The lookup key of a link target or a note: lower case, `/` paths, no `.md`.
pub fn link_key(target: &str) -> String {
    let target = target.trim().trim_start_matches("./").replace('\\', "/");
    let target = target.strip_suffix(crate::crypto::AGE_EXTENSION).unwrap_or(&target);
    let stem = target
        .strip_suffix(".md")
        .or_else(|| target.strip_suffix(".MD"))
        .unwrap_or(target);
    stem.to_lowercase()
}

pub struct Index {
    conn: Connection,
}

impl Index {
    /// Opens (or creates) the index file; an index of another schema version is rebuilt empty.
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path).map_err(db)?;
        conn.pragma_update(None, "journal_mode", "WAL").map_err(db)?;
        Self::init(conn)
    }

    /// An index that lives in memory only (tests, and a fallback when the cache folder cannot be written).
    pub fn in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory().map_err(db)?)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.pragma_update(None, "synchronous", "NORMAL").map_err(db)?;
        let version: Option<i64> = conn
            .query_row("SELECT value FROM meta WHERE key = 'schema'", [], |r| {
                r.get::<_, String>(0)
            })
            .optional()
            .ok()
            .flatten()
            .and_then(|v| v.parse().ok());
        if version != Some(SCHEMA_VERSION) {
            let tables: Vec<String> = {
                let mut stmt = conn
                    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'notes_fts_%'")
                    .map_err(db)?;
                stmt.query_map([], |r| r.get(0))
                    .map_err(db)?
                    .filter_map(std::result::Result::ok)
                    .collect()
            };
            for table in tables {
                conn.execute_batch(&format!("DROP TABLE IF EXISTS \"{table}\";"))
                    .map_err(db)?;
            }
            conn.execute_batch(SCHEMA).map_err(db)?;
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('schema', ?1)",
                [SCHEMA_VERSION.to_string()],
            )
            .map_err(db)?;
        }
        Ok(Self { conn })
    }

    /// Brings the index in line with the disk: notes whose time or size changed are parsed again, missing ones
    /// are removed.
    pub fn sync(&mut self, vault: &Vault) -> Result<SyncReport> {
        let files = vault.notes_under("")?;
        let known: BTreeMap<String, (i64, i64)> = {
            let mut stmt = self
                .conn
                .prepare("SELECT path, modified_ms, size FROM notes")
                .map_err(db)?;
            stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?))))
                .map_err(db)?
                .filter_map(std::result::Result::ok)
                .collect()
        };
        let mut report = SyncReport::default();
        let on_disk: HashSet<&str> = files.iter().map(|f| f.path.as_str()).collect();
        let tx = self.conn.transaction().map_err(db)?;
        for path in known.keys().filter(|p| !on_disk.contains(p.as_str())) {
            remove(&tx, path)?;
            report.removed.push(path.clone());
        }
        for file in &files {
            let size = i64::try_from(file.size).unwrap_or(i64::MAX);
            if known.get(&file.path) == Some(&(file.modified_ms, size)) {
                continue;
            }
            let Ok(text) = vault.read_note(&file.path) else {
                continue;
            };
            put(&tx, file, &text)?;
            report.indexed.push(file.path.clone());
        }
        tx.commit().map_err(db)?;
        Ok(report)
    }

    /// Indexes one note again after the app wrote it or the watcher saw it change; removes it when it is gone.
    pub fn refresh(&mut self, vault: &Vault, rel: &str) -> Result<()> {
        let tx = self.conn.transaction().map_err(db)?;
        match vault.note_file(rel)? {
            Some(file) => {
                let text = vault.read_note(rel)?;
                put(&tx, &file, &text)?;
            }
            None => remove(&tx, rel)?,
        }
        tx.commit().map_err(db)
    }

    /// Indexes a note from text the caller has (an encrypted note, decrypted in memory). Meant for an index that
    /// lives in memory only ([`Index::in_memory`]): the text must never reach a file.
    pub fn put_note(&mut self, file: &NoteFile, text: &str) -> Result<()> {
        let tx = self.conn.transaction().map_err(db)?;
        put(&tx, file, text)?;
        tx.commit().map_err(db)
    }

    /// Drops every note under `prefix` (a note or a folder) from the index.
    pub fn forget(&mut self, prefix: &str) -> Result<()> {
        let tx = self.conn.transaction().map_err(db)?;
        let paths: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT path FROM notes WHERE path = ?1 OR path LIKE ?2 ESCAPE '\\'")
                .map_err(db)?;
            stmt.query_map(params![prefix, format!("{}/%", escape_like(prefix))], |r| r.get(0))
                .map_err(db)?
                .filter_map(std::result::Result::ok)
                .collect()
        };
        for path in paths {
            remove(&tx, &path)?;
        }
        tx.commit().map_err(db)
    }

    /// Full-text search ranked by BM25 (the title weighs more than the body), with filters.
    pub fn search(&self, query: &SearchQuery) -> Result<Vec<SearchHit>> {
        let query = query.normalised();
        let limit = i64::from(query.limit.unwrap_or(50).min(500));
        let fts = fts_query(&query.text);
        let mut sql = String::new();
        let mut args: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
        if let Some(fts) = &fts {
            let _ = write!(
                sql,
                "SELECT n.path, n.title, snippet(notes_fts, -1, '{MATCH_START}', '{MATCH_END}', '…', 16), n.modified_ms, bm25(notes_fts, 5.0, 1.0, 1.0), notes_fts.body \
                 FROM notes_fts JOIN notes n ON n.id = notes_fts.rowid WHERE notes_fts MATCH ?"
            );
            args.push(Box::new(fts.clone()));
        } else {
            sql.push_str(
                "SELECT n.path, n.title, substr(f.body, 1, 160), n.modified_ms, 0.0, '' \
                 FROM notes n JOIN notes_fts f ON f.rowid = n.id WHERE 1",
            );
        }
        for tag in &query.tags {
            sql.push_str(" AND n.id IN (SELECT note_id FROM tags WHERE tag = ? OR tag LIKE ? ESCAPE '\\')");
            let tag = tag.trim_start_matches('#').to_lowercase();
            args.push(Box::new(tag.clone()));
            args.push(Box::new(format!("{}/%", escape_like(&tag))));
        }
        if let Some(folder) = query
            .folder
            .as_deref()
            .map(|f| f.trim_matches('/'))
            .filter(|f| !f.is_empty())
        {
            sql.push_str(" AND (n.folder = ? OR n.folder LIKE ? ESCAPE '\\')");
            args.push(Box::new(folder.to_owned()));
            args.push(Box::new(format!("{}/%", escape_like(folder))));
        }
        if let Some(after) = query.modified_after {
            sql.push_str(" AND n.modified_ms >= ?");
            args.push(Box::new(after));
        }
        if let Some(before) = query.modified_before {
            sql.push_str(" AND n.modified_ms <= ?");
            args.push(Box::new(before));
        }
        sql.push_str(if fts.is_some() {
            " ORDER BY 5 LIMIT ?"
        } else {
            " ORDER BY n.modified_ms DESC LIMIT ?"
        });
        args.push(Box::new(limit));
        let mut stmt = self.conn.prepare(&sql).map_err(db)?;
        let params: Vec<&dyn rusqlite::ToSql> = args.iter().map(AsRef::as_ref).collect();
        let hits = stmt
            .query_map(params.as_slice(), |r| {
                Ok(SearchHit {
                    path: r.get(0)?,
                    title: r.get(1)?,
                    snippet: unfold(&r.get::<_, String>(2)?, &r.get::<_, String>(5)?).replace(['\r', '\n'], " "),
                    modified_ms: r.get(3)?,
                    score: -r.get::<_, f64>(4)?,
                })
            })
            .map_err(db)?
            .filter_map(std::result::Result::ok)
            .collect();
        Ok(hits)
    }

    /// Every note in the index, by title, for the quick switcher and link autocomplete.
    pub fn notes(&self) -> Result<Vec<NoteSummary>> {
        let mut aliases: BTreeMap<i64, Vec<String>> = BTreeMap::new();
        {
            let mut stmt = self
                .conn
                .prepare("SELECT note_id, alias_key FROM aliases")
                .map_err(db)?;
            for row in stmt
                .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
                .map_err(db)?
            {
                let (id, alias) = row.map_err(db)?;
                aliases.entry(id).or_default().push(alias);
            }
        }
        let mut stmt = self
            .conn
            .prepare("SELECT id, path, title, modified_ms, words FROM notes ORDER BY title COLLATE NOCASE, path")
            .map_err(db)?;
        let notes = stmt
            .query_map([], |r| {
                let id: i64 = r.get(0)?;
                Ok(NoteSummary {
                    path: r.get(1)?,
                    title: r.get(2)?,
                    aliases: aliases.get(&id).cloned().unwrap_or_default(),
                    modified_ms: r.get(3)?,
                    words: r.get(4)?,
                })
            })
            .map_err(db)?
            .filter_map(std::result::Result::ok)
            .collect();
        Ok(notes)
    }

    /// Finds the note a link points to the way Obsidian does: a path (`Projects/Plan`), else a file name
    /// (`Plan`, the shortest path wins when several notes share it), else an alias.
    pub fn resolve(&self, target: &str) -> Result<Option<String>> {
        let key = link_key(target);
        if key.is_empty() {
            return Ok(None);
        }
        let by_path: Option<String> = self
            .conn
            .query_row(
                "SELECT path FROM notes WHERE lower(substr(path, 1, length(path) - CASE WHEN path LIKE '%.age' THEN 7 ELSE 3 END)) = ?1",
                [&key],
                |r| r.get(0),
            )
            .optional()
            .map_err(db)?;
        if by_path.is_some() {
            return Ok(by_path);
        }
        let name = file_name_of(&key).to_owned();
        let by_name: Option<String> = self
            .conn
            .query_row(
                "SELECT path FROM notes WHERE lower(title) = ?1 ORDER BY length(path), path LIMIT 1",
                [&name],
                |r| r.get(0),
            )
            .optional()
            .map_err(db)?;
        if by_name.is_some() {
            return Ok(by_name);
        }
        self.conn
            .query_row(
                "SELECT n.path FROM aliases a JOIN notes n ON n.id = a.note_id WHERE a.alias_key = ?1 ORDER BY length(n.path) LIMIT 1",
                [&key],
                |r| r.get(0),
            )
            .optional()
            .map_err(db)
    }

    /// The keys under which links can reach `rel`: its path, its title (when it wins that title) and its aliases.
    fn keys_of(&self, rel: &str) -> Result<Vec<String>> {
        let mut keys = vec![link_key(rel)];
        let title = note_title(file_name_of(rel)).to_lowercase();
        if self.resolve(&title)?.as_deref() == Some(rel) {
            keys.push(title);
        }
        let mut stmt = self
            .conn
            .prepare("SELECT a.alias_key FROM aliases a JOIN notes n ON n.id = a.note_id WHERE n.path = ?1")
            .map_err(db)?;
        for alias in stmt.query_map([rel], |r| r.get::<_, String>(0)).map_err(db)? {
            let alias = alias.map_err(db)?;
            if !keys.contains(&alias) {
                keys.push(alias);
            }
        }
        Ok(keys)
    }

    /// Notes that link to `rel`, with the line of each link (read from the disk, so it is current).
    pub fn backlinks(&self, vault: &Vault, rel: &str) -> Result<Vec<Backlink>> {
        self.backlinks_with(&|path| vault.read_note(path).ok(), rel)
    }

    /// [`Index::backlinks`], reading the text of each note with `read` (which can decrypt).
    pub fn backlinks_with(&self, read: &dyn Fn(&str) -> Option<String>, rel: &str) -> Result<Vec<Backlink>> {
        let keys = self.keys_of(rel)?;
        let placeholders = vec!["?"; keys.len()].join(", ");
        let sql = format!(
            "SELECT DISTINCT n.path, n.title, l.line FROM links l JOIN notes n ON n.id = l.note_id \
             WHERE l.target_key IN ({placeholders}) AND n.path <> ? ORDER BY n.title COLLATE NOCASE, l.line"
        );
        let mut args: Vec<&dyn rusqlite::ToSql> = keys.iter().map(|k| k as &dyn rusqlite::ToSql).collect();
        args.push(&rel);
        let mut stmt = self.conn.prepare(&sql).map_err(db)?;
        let rows: Vec<(String, String, u32)> = stmt
            .query_map(args.as_slice(), |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(db)?
            .filter_map(std::result::Result::ok)
            .collect();
        Ok(with_context(read, rows))
    }

    /// Notes that mention the title of `rel` as plain text, without linking to it.
    pub fn unlinked_mentions(&self, vault: &Vault, rel: &str) -> Result<Vec<Backlink>> {
        self.unlinked_mentions_with(&|path| vault.read_note(path).ok(), rel)
    }

    /// [`Index::unlinked_mentions`], reading the text of each note with `read` (which can decrypt).
    pub fn unlinked_mentions_with(&self, read: &dyn Fn(&str) -> Option<String>, rel: &str) -> Result<Vec<Backlink>> {
        let title = note_title(file_name_of(rel)).to_owned();
        let Some(phrase) = phrase_query(&title) else {
            return Ok(Vec::new());
        };
        let linking: HashSet<String> = self.backlinks_with(read, rel)?.into_iter().map(|b| b.path).collect();
        let mut stmt = self
            .conn
            .prepare("SELECT n.path, n.title FROM notes_fts JOIN notes n ON n.id = notes_fts.rowid WHERE notes_fts MATCH ?1 ORDER BY n.title COLLATE NOCASE LIMIT 200")
            .map_err(db)?;
        let candidates: Vec<(String, String)> = stmt
            .query_map([format!("{{body folded}} : {phrase}")], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(db)?
            .filter_map(std::result::Result::ok)
            .filter(|(path, _)| path != rel && !linking.contains(path))
            .collect();
        let needle = title.to_lowercase();
        let mut rows = Vec::new();
        for (path, note_title) in candidates {
            let Some(text) = read(&path) else { continue };
            for (i, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&needle) && !line.contains("[[") {
                    rows.push((
                        path.clone(),
                        note_title.clone(),
                        u32::try_from(i + 1).unwrap_or(u32::MAX),
                    ));
                }
            }
        }
        Ok(with_context(read, rows))
    }

    /// Every tag with the number of notes that carry it; a nested tag also counts for its parents (`a/b` → `a`).
    pub fn tags(&self) -> Result<Vec<TagCount>> {
        let mut counts: BTreeMap<String, HashSet<i64>> = BTreeMap::new();
        let mut stmt = self.conn.prepare("SELECT note_id, tag FROM tags").map_err(db)?;
        for row in stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(db)?
        {
            let (id, tag) = row.map_err(db)?;
            let mut prefix = String::new();
            for part in tag.split('/') {
                if !prefix.is_empty() {
                    prefix.push('/');
                }
                prefix.push_str(part);
                counts.entry(prefix.clone()).or_default().insert(id);
            }
        }
        Ok(counts
            .into_iter()
            .map(|(tag, ids)| TagCount {
                tag,
                count: u32::try_from(ids.len()).unwrap_or(u32::MAX),
            })
            .collect())
    }

    /// The headings of a note, for the outline.
    pub fn headings(&self, rel: &str) -> Result<Vec<Heading>> {
        let mut stmt = self
            .conn
            .prepare("SELECT h.level, h.text, h.line FROM headings h JOIN notes n ON n.id = h.note_id WHERE n.path = ?1 ORDER BY h.line")
            .map_err(db)?;
        let headings = stmt
            .query_map([rel], |r| {
                Ok(Heading {
                    level: r.get(0)?,
                    text: r.get(1)?,
                    line: r.get(2)?,
                })
            })
            .map_err(db)?
            .filter_map(std::result::Result::ok)
            .collect();
        Ok(headings)
    }

    /// Notes as nodes and resolved links between them as edges (embeds of files left out).
    pub fn graph(&self) -> Result<Graph> {
        let notes = self.notes()?;
        let mut edges = Vec::new();
        let mut seen = HashSet::new();
        let mut stmt = self
            .conn
            .prepare("SELECT n.path, l.target FROM links l JOIN notes n ON n.id = l.note_id")
            .map_err(db)?;
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(db)?
            .filter_map(std::result::Result::ok)
            .collect();
        let mut links_in: BTreeMap<String, u32> = BTreeMap::new();
        for (source, target) in rows {
            if let Some(target) = self.resolve(&target)?
                && target != source
                && seen.insert((source.clone(), target.clone()))
            {
                *links_in.entry(target.clone()).or_default() += 1;
                edges.push(GraphEdge { source, target });
            }
        }
        let graph_nodes = notes
            .into_iter()
            .map(|n| GraphNode {
                links_in: links_in.get(&n.path).copied().unwrap_or(0),
                path: n.path,
                title: n.title,
            })
            .collect();
        Ok(Graph {
            nodes: graph_nodes,
            edges,
        })
    }

    /// The number of notes in the index.
    pub fn len(&self) -> Result<usize> {
        let count: i64 = self
            .conn
            .query_row("SELECT count(*) FROM notes", [], |r| r.get(0))
            .map_err(db)?;
        Ok(usize::try_from(count).unwrap_or(0))
    }

    pub fn is_empty(&self) -> Result<bool> {
        Ok(self.len()? == 0)
    }
}

fn with_context(read: &dyn Fn(&str) -> Option<String>, rows: Vec<(String, String, u32)>) -> Vec<Backlink> {
    let mut texts: BTreeMap<String, Option<String>> = BTreeMap::new();
    rows.into_iter()
        .map(|(path, title, line)| {
            let text = texts.entry(path.clone()).or_insert_with(|| read(&path));
            let context = text
                .as_deref()
                .and_then(|t| t.lines().nth(line.saturating_sub(1) as usize))
                .unwrap_or_default()
                .trim()
                .to_owned();
            Backlink {
                path,
                title,
                line,
                context,
            }
        })
        .collect()
}

fn put(conn: &Connection, file: &NoteFile, text: &str) -> Result<()> {
    remove(conn, &file.path)?;
    let parsed = markdown::parse(file_name_of(&file.path), text);
    let words = u32::try_from(parsed.body.split_whitespace().count()).unwrap_or(u32::MAX);
    conn.execute(
        "INSERT INTO notes (path, title, folder, modified_ms, size, words) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            file.path,
            parsed.title,
            parent_of(&file.path),
            file.modified_ms,
            i64::try_from(file.size).unwrap_or(i64::MAX),
            words
        ],
    )
    .map_err(db)?;
    let id = conn.last_insert_rowid();
    conn.execute(
        "INSERT INTO notes_fts (rowid, title, body, folded) VALUES (?1, ?2, ?3, ?4)",
        params![id, parsed.title, parsed.body, fold(&parsed.body)],
    )
    .map_err(db)?;
    for link in &parsed.links {
        conn.execute(
            "INSERT INTO links (note_id, target_key, target, embed, line) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, link_key(&link.target), link.target, link.embed, link.line],
        )
        .map_err(db)?;
    }
    for tag in &parsed.tags {
        conn.execute("INSERT INTO tags (note_id, tag) VALUES (?1, ?2)", params![id, tag])
            .map_err(db)?;
    }
    for alias in &parsed.aliases {
        conn.execute(
            "INSERT INTO aliases (note_id, alias_key) VALUES (?1, ?2)",
            params![id, link_key(alias)],
        )
        .map_err(db)?;
    }
    for heading in &parsed.headings {
        conn.execute(
            "INSERT INTO headings (note_id, level, text, line) VALUES (?1, ?2, ?3, ?4)",
            params![id, heading.level, heading.text, heading.line],
        )
        .map_err(db)?;
    }
    Ok(())
}

fn remove(conn: &Connection, rel: &str) -> Result<()> {
    let id: Option<i64> = conn
        .query_row("SELECT id FROM notes WHERE path = ?1", [rel], |r| r.get(0))
        .optional()
        .map_err(db)?;
    if let Some(id) = id {
        for table in ["links", "tags", "aliases", "headings"] {
            conn.execute(&format!("DELETE FROM {table} WHERE note_id = ?1"), [id])
                .map_err(db)?;
        }
        conn.execute("DELETE FROM notes_fts WHERE rowid = ?1", [id])
            .map_err(db)?;
        conn.execute("DELETE FROM notes WHERE id = ?1", [id]).map_err(db)?;
    }
    Ok(())
}

/// `unicode61 remove_diacritics` folds `ż` to `z` but not `ł`, which has no decomposition: a third column with
/// `ł` → `l` lets `zolw` find `żółw` too. Empty when the body has no `ł`.
fn fold(body: &str) -> String {
    if body.contains(['ł', 'Ł']) {
        body.replace('ł', "l").replace('Ł', "L")
    } else {
        String::new()
    }
}

/// A snippet taken from the `folded` column shows `l` where the note has `ł`: put the note's own letters back.
fn unfold(snippet: &str, body: &str) -> String {
    let plain: String = snippet
        .chars()
        .filter(|&c| c != MATCH_START && c != MATCH_END)
        .collect();
    let plain = plain.trim_matches('…');
    if plain.is_empty() || body.contains(plain) {
        return snippet.to_owned();
    }
    let folded = fold(body);
    let Some(at) = folded.find(plain) else {
        return snippet.to_owned();
    };
    let mut original = body.chars().skip(folded[..at].chars().count());
    let mut left = plain.chars().count();
    let mut out = String::with_capacity(snippet.len());
    let mut started = false;
    for c in snippet.chars() {
        if c == MATCH_START || c == MATCH_END || left == 0 || (!started && c == '…') {
            out.push(c);
            continue;
        }
        started = true;
        left -= 1;
        out.push(original.next().unwrap_or(c));
    }
    out
}

/// Each word of the user's text becomes a quoted prefix term, so FTS syntax typed by accident (`-`, `:`, `"`, `*`)
/// never breaks the query. `None` when nothing is left to match.
fn fts_query(text: &str) -> Option<String> {
    let terms: Vec<String> = text
        .split(|c: char| c.is_whitespace() || c == '"')
        .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()))
        .filter(|w| !w.is_empty())
        .map(|w| format!("\"{w}\"*"))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" "))
}

fn phrase_query(text: &str) -> Option<String> {
    let words: Vec<&str> = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    (!words.is_empty()).then(|| format!("\"{}\"", words.join(" ")))
}

fn escape_like(s: &str) -> String {
    s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

#[allow(clippy::needless_pass_by_value)] // used as `map_err(db)`
fn db(error: rusqlite::Error) -> VaultError {
    VaultError::Index(error.to_string())
}
