//! Optional local semantic search (docs/adr/0010-local-semantic-search.md).
//!
//! Off by default. When turned on, the plain notes of a vault are cut into passages, each passage is turned into a
//! vector by a local Ollama (`/api/embed` on `127.0.0.1` only: the address is fixed, so nothing can leave the
//! machine), and the vectors are kept in a SQLite file in the app cache, never in the vault. A query is embedded the
//! same way and compared with every passage (cosine similarity); the best passage of each note ranks the note.
//!
//! Encrypted notes are never embedded (a vector says a lot about its text), and an encrypted vault is refused.
//! sqlite-vec is not used yet: registering it needs unsafe FFI, which this workspace forbids; an exact scan is fast
//! enough for tens of thousands of passages.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::error::{Result, VaultError};
use crate::vault::Vault;

/// The model used unless the settings name another; small, multilingual enough, 768 dimensions.
pub const DEFAULT_MODEL: &str = "nomic-embed-text";
/// Ollama's own port.
pub const DEFAULT_PORT: u16 = 11434;
/// About how long one passage may be, in characters.
const PASSAGE: usize = 1200;
/// Passages sent to Ollama in one request.
const BATCH: usize = 16;

fn semantic_error(message: impl Into<String>) -> VaultError {
    VaultError::Semantic(message.into())
}

/// Turns texts into vectors.
pub trait Embedder {
    /// The model name, stored with the vectors so a change of model rebuilds them.
    fn model(&self) -> &str;
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>>;
}

/// A local Ollama on `127.0.0.1:<port>`.
pub struct Ollama {
    pub port: u16,
    pub model: String,
}

/// What the settings screen shows about Ollama.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    /// Ollama answered on the port.
    pub running: bool,
    /// The models it has, e.g. `nomic-embed-text:latest`.
    pub models: Vec<String>,
    /// The configured model is among them.
    pub has_model: bool,
}

impl Ollama {
    fn request(&self, method: &str, path: &str, body: &str, timeout: Duration) -> Result<String> {
        let address = SocketAddr::from(([127, 0, 0, 1], self.port));
        let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(800))
            .map_err(|_| semantic_error("Ollama is not running"))?;
        stream.set_read_timeout(Some(timeout))?;
        stream.set_write_timeout(Some(timeout))?;
        // HTTP/1.0: the answer ends when the connection closes, with no chunked encoding to undo.
        let head = format!(
            "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            self.port,
            body.len()
        );
        stream.write_all(head.as_bytes())?;
        stream.write_all(body.as_bytes())?;
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw)?;
        let text = String::from_utf8_lossy(&raw);
        let (head, body) = text
            .split_once("\r\n\r\n")
            .ok_or_else(|| semantic_error("Ollama gave an answer that is not HTTP"))?;
        let status = head.split_whitespace().nth(1).unwrap_or_default();
        if status != "200" {
            let message = serde_json::from_str::<serde_json::Value>(body)
                .ok()
                .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_owned))
                .unwrap_or_else(|| format!("Ollama answered {status}"));
            return Err(semantic_error(message));
        }
        Ok(body.to_owned())
    }

    /// Whether Ollama runs and has the model; never an error.
    pub fn status(&self) -> OllamaStatus {
        let Ok(body) = self.request("GET", "/api/tags", "", Duration::from_secs(3)) else {
            return OllamaStatus {
                running: false,
                models: Vec::new(),
                has_model: false,
            };
        };
        let models: Vec<String> = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| {
                v.get("models").and_then(|m| m.as_array()).map(|list| {
                    list.iter()
                        .filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(str::to_owned))
                        .collect()
                })
            })
            .unwrap_or_default();
        let has_model = models
            .iter()
            .any(|m| m == &self.model || m.split(':').next() == Some(self.model.as_str()));
        OllamaStatus {
            running: true,
            models,
            has_model,
        }
    }
}

impl Embedder for Ollama {
    fn model(&self) -> &str {
        &self.model
    }

    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>> {
        let body = serde_json::json!({ "model": self.model, "input": texts }).to_string();
        // The first call loads the model, which can take a while on a slow disk.
        let answer = self.request("POST", "/api/embed", &body, Duration::from_secs(180))?;
        let value: serde_json::Value = serde_json::from_str(&answer)?;
        let vectors: Vec<Vec<f32>> = value
            .get("embeddings")
            .and_then(|e| e.as_array())
            .ok_or_else(|| semantic_error("Ollama gave no embeddings"))?
            .iter()
            .map(|v| {
                v.as_array()
                    .map(|xs| {
                        #[allow(clippy::cast_possible_truncation)]
                        xs.iter()
                            .filter_map(serde_json::Value::as_f64)
                            .map(|x| x as f32)
                            .collect()
                    })
                    .unwrap_or_default()
            })
            .collect();
        if vectors.len() != texts.len() {
            return Err(semantic_error("Ollama gave a wrong number of embeddings"));
        }
        Ok(vectors)
    }
}

/// One note found by meaning.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticHit {
    pub path: String,
    /// The passage that matched best.
    pub passage: String,
    /// Cosine similarity, -1 … 1.
    pub score: f32,
}

/// What an update did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReport {
    pub embedded: usize,
    pub removed: usize,
    /// Notes in the index after the update.
    pub notes: usize,
}

/// The vectors of one vault.
pub struct SemanticIndex {
    conn: Connection,
}

fn index_error(error: impl std::fmt::Display) -> VaultError {
    VaultError::Index(error.to_string())
}

/// Cuts a note into passages of about [`PASSAGE`] characters at blank lines, each starting with the title.
pub fn passages(title: &str, text: &str) -> Vec<String> {
    let body = strip_front_matter(text);
    let mut out = Vec::new();
    let mut current = String::new();
    for paragraph in body.split("\n\n").map(str::trim).filter(|p| !p.is_empty()) {
        if !current.is_empty() && current.len() + paragraph.len() > PASSAGE {
            out.push(format!("{title}\n\n{current}"));
            current.clear();
        }
        let mut rest = paragraph;
        while rest.len() > PASSAGE {
            let mut cut = PASSAGE;
            while !rest.is_char_boundary(cut) {
                cut -= 1;
            }
            out.push(format!("{title}\n\n{}", &rest[..cut]));
            rest = &rest[cut..];
        }
        if !current.is_empty() {
            current.push_str("\n\n");
        }
        current.push_str(rest);
    }
    if !current.is_empty() || out.is_empty() {
        out.push(format!("{title}\n\n{current}"));
    }
    out
}

/// The text after a leading `---` … `---` block.
fn strip_front_matter(text: &str) -> &str {
    let Some(rest) = text.strip_prefix("---\n").or_else(|| text.strip_prefix("---\r\n")) else {
        return text;
    };
    rest.find("\n---")
        .map_or(text, |end| rest[end + 4..].trim_start_matches(['\r', '\n']))
}

fn normalise(mut v: Vec<f32>) -> Vec<f32> {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 0.0 {
        for x in &mut v {
            *x /= norm;
        }
    }
    v
}

fn to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

fn from_blob(bytes: &[u8]) -> Vec<f32> {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| f32::from_le_bytes(*c))
        .collect()
}

fn title_of(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.strip_suffix(".md")
        .or_else(|| name.strip_suffix(".markdown"))
        .unwrap_or(name)
}

impl SemanticIndex {
    /// Opens (or makes) the index file.
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        Self::with(Connection::open(path).map_err(index_error)?)
    }

    pub fn in_memory() -> Result<Self> {
        Self::with(Connection::open_in_memory().map_err(index_error)?)
    }

    fn with(conn: Connection) -> Result<Self> {
        conn.busy_timeout(Duration::from_secs(5)).map_err(index_error)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS notes (path TEXT PRIMARY KEY, hash TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS passages (
               path TEXT NOT NULL REFERENCES notes(path) ON DELETE CASCADE,
               ord INTEGER NOT NULL,
               text TEXT NOT NULL,
               vector BLOB NOT NULL,
               PRIMARY KEY (path, ord)
             );
             PRAGMA foreign_keys = ON;",
        )
        .map_err(index_error)?;
        Ok(Self { conn })
    }

    /// How many notes have vectors.
    pub fn len(&self) -> Result<usize> {
        let n: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM notes", [], |r| r.get(0))
            .map_err(index_error)?;
        Ok(usize::try_from(n).unwrap_or(0))
    }

    pub fn is_empty(&self) -> Result<bool> {
        Ok(self.len()? == 0)
    }

    /// The model the vectors were made with.
    pub fn model(&self) -> Result<Option<String>> {
        self.conn
            .query_row("SELECT value FROM meta WHERE key = 'model'", [], |r| r.get(0))
            .optional()
            .map_err(index_error)
    }

    /// Drops every vector.
    pub fn clear(&mut self) -> Result<()> {
        self.conn
            .execute_batch("DELETE FROM passages; DELETE FROM notes; DELETE FROM meta;")
            .map_err(index_error)
    }

    /// Embeds the notes that are new or changed since the last update and drops the ones that are gone. A change of
    /// model starts over. `progress(done, total)` is called after each note.
    pub fn update(
        &mut self,
        vault: &Vault,
        embedder: &dyn Embedder,
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<UpdateReport> {
        if crate::crypto::has_vault_key(vault) {
            return Err(semantic_error("an encrypted vault is never embedded"));
        }
        if self.model()?.as_deref() != Some(embedder.model()) {
            self.clear()?;
            self.conn
                .execute(
                    "INSERT OR REPLACE INTO meta (key, value) VALUES ('model', ?1)",
                    params![embedder.model()],
                )
                .map_err(index_error)?;
        }
        let known: HashMap<String, String> = {
            let mut stmt = self.conn.prepare("SELECT path, hash FROM notes").map_err(index_error)?;
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(index_error)?
                .collect::<std::result::Result<_, _>>()
                .map_err(index_error)?
        };
        let notes = vault.notes_under("")?;
        let mut report = UpdateReport::default();
        let mut present = BTreeMap::new();
        let mut todo = Vec::new();
        for note in &notes {
            let Ok(text) = vault.read_note(&note.path) else {
                continue;
            };
            let hash = hash_hex(text.as_bytes());
            if known.get(&note.path) != Some(&hash) {
                todo.push((note.path.clone(), text, hash.clone()));
            }
            present.insert(note.path.clone(), hash);
        }
        for path in known.keys().filter(|p| !present.contains_key(*p)) {
            self.conn
                .execute("DELETE FROM notes WHERE path = ?1", params![path])
                .map_err(index_error)?;
            report.removed += 1;
        }
        let total = todo.len();
        for (done, (path, text, hash)) in todo.into_iter().enumerate() {
            let parts = passages(title_of(&path), &text);
            let mut vectors = Vec::with_capacity(parts.len());
            for batch in parts.chunks(BATCH) {
                vectors.extend(embedder.embed(batch)?);
            }
            let tx = self.conn.transaction().map_err(index_error)?;
            tx.execute("DELETE FROM notes WHERE path = ?1", params![path])
                .map_err(index_error)?;
            tx.execute("INSERT INTO notes (path, hash) VALUES (?1, ?2)", params![path, hash])
                .map_err(index_error)?;
            for (ord, (passage, vector)) in parts.iter().zip(vectors).enumerate() {
                tx.execute(
                    "INSERT INTO passages (path, ord, text, vector) VALUES (?1, ?2, ?3, ?4)",
                    params![
                        path,
                        i64::try_from(ord).unwrap_or(0),
                        passage,
                        to_blob(&normalise(vector))
                    ],
                )
                .map_err(index_error)?;
            }
            tx.commit().map_err(index_error)?;
            report.embedded += 1;
            progress(done + 1, total);
        }
        report.notes = self.len()?;
        Ok(report)
    }

    /// The notes closest in meaning to `query`, best first.
    pub fn search(&self, embedder: &dyn Embedder, query: &str, limit: usize) -> Result<Vec<SemanticHit>> {
        let query = query.trim();
        if query.is_empty() || self.is_empty()? {
            return Ok(Vec::new());
        }
        let q = normalise(
            embedder
                .embed(&[query.to_owned()])?
                .into_iter()
                .next()
                .unwrap_or_default(),
        );
        let mut best: HashMap<String, SemanticHit> = HashMap::new();
        let mut stmt = self
            .conn
            .prepare("SELECT path, text, vector FROM passages")
            .map_err(index_error)?;
        let rows = stmt
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Vec<u8>>(2)?))
            })
            .map_err(index_error)?;
        for row in rows {
            let (path, text, blob) = row.map_err(index_error)?;
            let v = from_blob(&blob);
            if v.len() != q.len() {
                continue;
            }
            let score: f32 = v.iter().zip(&q).map(|(a, b)| a * b).sum();
            if best.get(&path).is_none_or(|hit| score > hit.score) {
                let passage = text.split_once("\n\n").map_or(text.as_str(), |(_, rest)| rest);
                let passage: String = passage.chars().take(240).collect();
                best.insert(path.clone(), SemanticHit { path, passage, score });
            }
        }
        let mut hits: Vec<SemanticHit> = best.into_values().collect();
        hits.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.path.cmp(&b.path)));
        hits.truncate(limit);
        Ok(hits)
    }
}

/// The SHA-256 of some bytes, as hex (shared by sync and the semantic index).
pub(crate) fn hash_hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    Sha256::digest(bytes).iter().fold(String::new(), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passages_start_with_the_title_and_stay_short() {
        let text = format!("---\ntags: [a]\n---\nFirst.\n\n{}\n\nLast.", "word ".repeat(400));
        let parts = passages("Note", &text);
        assert!(parts.len() >= 2);
        assert!(parts.iter().all(|p| p.starts_with("Note\n\n")));
        assert!(parts.iter().all(|p| p.len() <= PASSAGE + 40));
        assert!(!parts[0].contains("tags:"));
        assert_eq!(passages("Empty", ""), vec!["Empty\n\n".to_owned()]);
    }

    #[test]
    fn blobs_round_trip() {
        let v = vec![0.5_f32, -1.25, 3.0];
        assert_eq!(from_blob(&to_blob(&v)), v);
    }
}
