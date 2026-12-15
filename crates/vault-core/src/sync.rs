//! Sync through a Git repository the user owns, end-to-end encrypted (docs/adr/0009-encrypted-git-sync.md).
//!
//! The vault is mirrored into a local clone kept in the app data folder (never in the vault). What the remote sees:
//!
//! - `markdown-notes-sync.json`: the format version, nothing else;
//! - `key.age`: a random age key (X25519), encrypted with the sync passphrase (scrypt);
//! - `manifest.age`: the list of files (path, content hash, object name), encrypted to that key;
//! - `objects/<id>.age`: each file, encrypted to that key, named by a keyed hash of its path.
//!
//! So the host learns how many files there are and their sizes, never their names or contents. The system `git`
//! moves the data, with the user's own SSH keys or credential helper: the app never stores a token, and a remote
//! address with a password in it is refused.
//!
//! Each run merges per file against the state of the last sync (three-way): a side that did not change takes the
//! other side's version; when both changed, the local file stays and the remote one is saved next to it as
//! `Name (conflict DATE).md`. A file deleted on one side and edited on the other is kept. Local deletions taken
//! from the remote go to the vault's `.trash`, never deleted for good.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::str::FromStr;

use age::secrecy::{ExposeSecret, SecretString};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::crypto::{Key, crypto_error, decrypt, encrypt_key, encrypt_passphrase};
use crate::error::{Result, VaultError};
use crate::vault::Vault;

/// Files larger than this are not synced (Git hosts refuse them, and they rarely belong in notes).
pub const MAX_FILE: u64 = 50 * 1024 * 1024;
/// The one hidden folder that is synced: it holds the key of an encrypted vault.
const APP_FOLDER: &str = ".markdown-notes";
const FORMAT_FILE: &str = "markdown-notes-sync.json";
const KEY_FILE: &str = "key.age";
const MANIFEST_FILE: &str = "manifest.age";
const OBJECTS: &str = "objects";
const BASE_FILE: &str = "base.json";
/// A key made by [`unlock`] for a new remote, kept outside the clone until the first push.
const NEW_KEY_FILE: &str = "new-key.age";
const REPO_DIR: &str = "repo";
/// How often a push rejected because the remote moved meanwhile is tried again.
const ATTEMPTS: usize = 3;

/// Where to sync: a remote Git address and a branch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncTarget {
    pub remote: String,
    pub branch: String,
}

/// What one sync did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    /// Files written or moved to the trash in the vault.
    pub pulled: usize,
    /// Files sent to the remote (new, changed or deleted).
    pub pushed: usize,
    /// Conflict copies made in the vault.
    pub conflicts: Vec<String>,
    /// Files left out because they are larger than [`MAX_FILE`].
    pub skipped: Vec<String>,
}

/// The unlocked sync key: the age identity and the secret the object names are derived from.
pub struct SyncKey {
    identity: age::x25519::Identity,
    salt: [u8; 32],
}

impl SyncKey {
    fn new(identity: age::x25519::Identity) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(b"markdown-notes sync object names\0");
        hasher.update(identity.to_string().expose_secret().as_bytes());
        Self {
            identity,
            salt: hasher.finalize().into(),
        }
    }

    fn object_id(&self, path: &str) -> String {
        let mut hasher = Sha256::new();
        hasher.update(self.salt);
        hasher.update(path.as_bytes());
        hex(&hasher.finalize()[..16])
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    id: String,
    hash: String,
    size: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Manifest {
    v: u32,
    files: BTreeMap<String, Entry>,
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::with_capacity(bytes.len() * 2), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

fn sync_error(message: impl Into<String>) -> VaultError {
    VaultError::Sync(message.into())
}

/// Refuses addresses that would put a secret into the settings file or run a command: a password or token in the
/// address (`https://user:token@host/…`), Git's `ext::` and `fd::` transports, and anything that looks like an option.
pub fn check_remote(remote: &str) -> Result<()> {
    let remote = remote.trim();
    if remote.is_empty() {
        return Err(sync_error("the remote address is empty"));
    }
    if remote.starts_with('-') || remote.chars().any(char::is_control) {
        return Err(sync_error("the remote address is not valid"));
    }
    let lower = remote.to_ascii_lowercase();
    if lower.starts_with("ext::") || lower.starts_with("fd::") {
        return Err(sync_error("this kind of remote address is not allowed"));
    }
    if let Some((scheme, rest)) = remote.split_once("://") {
        if !matches!(
            scheme.to_ascii_lowercase().as_str(),
            "https" | "http" | "ssh" | "git" | "file"
        ) {
            return Err(sync_error("use an https, ssh or file address"));
        }
        let authority = rest.split('/').next().unwrap_or_default();
        if let Some((userinfo, _)) = authority.rsplit_once('@')
            && userinfo.contains(':')
        {
            return Err(sync_error(
                "the address contains a password or token; use SSH keys or Git's credential helper instead",
            ));
        }
    }
    Ok(())
}

/// Branch names Git accepts and that cannot be read as an option.
pub fn check_branch(branch: &str) -> Result<()> {
    let ok = !branch.is_empty()
        && !branch.starts_with(['-', '/', '.'])
        && !branch.ends_with(['/', '.'])
        && !branch.contains("..")
        && !branch.to_ascii_lowercase().ends_with(".lock")
        && branch
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '/' | '.'));
    if ok {
        Ok(())
    } else {
        Err(sync_error("the branch name is not valid"))
    }
}

/// Runs the system `git` in `dir`, never waiting for a password prompt and never opening a console window.
fn git(dir: &Path, args: &[&str]) -> Result<String> {
    let mut command = Command::new("git");
    command
        .args(["-c", "protocol.ext.allow=never", "-c", "protocol.fd.allow=never"])
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            sync_error("Git is not installed (https://git-scm.com)")
        } else {
            VaultError::Io(e)
        }
    })?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let line = stderr.lines().rfind(|l| !l.trim().is_empty()).unwrap_or("git failed");
        Err(sync_error(line.trim().to_owned()))
    }
}

/// True when the system `git` can be run.
pub fn git_available() -> bool {
    git(&std::env::temp_dir(), &["--version"]).is_ok()
}

/// The local clone of the remote in `state_dir`, made or pointed at `target` as needed, with the remote's branch
/// checked out (or an empty branch when the remote has none yet). The clone is a cache: it is reset to the remote.
fn prepare(state_dir: &Path, target: &SyncTarget) -> Result<PathBuf> {
    check_remote(&target.remote)?;
    check_branch(&target.branch)?;
    let repo = state_dir.join(REPO_DIR);
    if repo.join(".git").is_dir() {
        git(&repo, &["remote", "set-url", "origin", "--", target.remote.trim()])?;
    } else {
        fs::create_dir_all(&repo)?;
        git(&repo, &["init", "-q"])?;
        git(&repo, &["remote", "add", "origin", "--", target.remote.trim()])?;
    }
    // Ciphertext is bytes: no line-ending conversion, whatever the user's global Git settings say.
    git(&repo, &["config", "core.autocrlf", "false"])?;
    git(&repo, &["config", "core.safecrlf", "false"])?;
    let head = format!("refs/heads/{}", target.branch);
    git(&repo, &["symbolic-ref", "HEAD", &head])?;
    let heads = git(&repo, &["ls-remote", "--heads", "origin", &head])?;
    if heads.trim().is_empty() {
        // An empty remote: start from nothing (the files of an earlier, different remote are dropped).
        let _ = git(&repo, &["rm", "-rq", "--cached", "--ignore-unmatch", "."]);
        clear_worktree(&repo)?;
    } else {
        git(&repo, &["fetch", "-q", "origin", &head])?;
        git(&repo, &["reset", "-q", "--hard", "FETCH_HEAD"])?;
        git(&repo, &["clean", "-fdq"])?;
    }
    Ok(repo)
}

fn clear_worktree(repo: &Path) -> Result<()> {
    for entry in fs::read_dir(repo)? {
        let entry = entry?;
        if entry.file_name() == ".git" {
            continue;
        }
        if entry.file_type()?.is_dir() {
            fs::remove_dir_all(entry.path())?;
        } else {
            fs::remove_file(entry.path())?;
        }
    }
    Ok(())
}

/// Opens the sync key of the remote with the passphrase, or makes one when the remote is new. A new key waits in
/// `state_dir` until the first [`sync`] pushes it.
pub fn unlock(state_dir: &Path, target: &SyncTarget, passphrase: &SecretString) -> Result<SyncKey> {
    unlock_with(state_dir, target, passphrase, None)
}

/// [`unlock`] with a chosen scrypt work factor for a new key (tests use a small one).
pub fn unlock_with(
    state_dir: &Path,
    target: &SyncTarget,
    passphrase: &SecretString,
    work_factor: Option<u8>,
) -> Result<SyncKey> {
    let repo = prepare(state_dir, target)?;
    let key_path = repo.join(KEY_FILE);
    if key_path.is_file() {
        let plain = decrypt(&fs::read(&key_path)?, &Key::Passphrase(passphrase.clone()))?;
        let text = String::from_utf8(plain).map_err(crypto_error)?;
        let identity = age::x25519::Identity::from_str(text.trim()).map_err(crypto_error)?;
        return Ok(SyncKey::new(identity));
    }
    if repo.join(MANIFEST_FILE).exists() {
        return Err(sync_error(
            "the remote has files but no key; it was not made by this app",
        ));
    }
    let identity = age::x25519::Identity::generate();
    let cipher = encrypt_passphrase(identity.to_string().expose_secret().as_bytes(), passphrase, work_factor)?;
    fs::write(state_dir.join(NEW_KEY_FILE), cipher)?;
    Ok(SyncKey::new(identity))
}

/// True for the vault paths that are synced: every file outside hidden folders, plus the app's own folder.
fn synced_path(rel: &str) -> bool {
    let mut parts = rel.split('/');
    let first = parts.next().unwrap_or_default();
    if first.is_empty() {
        return false;
    }
    let hidden = |p: &str| p.starts_with('.');
    if first == APP_FOLDER {
        return parts.clone().next().is_some() && !parts.any(hidden);
    }
    !hidden(first) && !parts.any(hidden)
}

/// Every synced file of the vault with the hash of its bytes.
fn scan(vault: &Vault, report: &mut SyncReport) -> Result<BTreeMap<String, (String, u64)>> {
    fn walk(
        vault: &Vault,
        dir: &Path,
        out: &mut BTreeMap<String, (String, u64)>,
        report: &mut SyncReport,
    ) -> Result<()> {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let file_type = entry.file_type()?;
            let Some(rel) = vault.relative(&entry.path()) else {
                continue;
            };
            if file_type.is_dir() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if !name.starts_with('.') || rel == APP_FOLDER {
                    walk(vault, &entry.path(), out, report)?;
                }
            } else if file_type.is_file() && synced_path(&rel) {
                let size = entry.metadata()?.len();
                if size > MAX_FILE {
                    report.skipped.push(rel);
                    continue;
                }
                let bytes = fs::read(entry.path())?;
                out.insert(rel, (sha256_hex(&bytes), size));
            }
        }
        Ok(())
    }
    let mut out = BTreeMap::new();
    walk(vault, vault.root(), &mut out, report)?;
    Ok(out)
}

fn read_manifest(repo: &Path, key: &SyncKey) -> Result<Manifest> {
    let path = repo.join(MANIFEST_FILE);
    if !path.is_file() {
        return Ok(Manifest {
            v: 1,
            ..Manifest::default()
        });
    }
    let plain = decrypt(&fs::read(path)?, &Key::Vault(key.identity.clone()))?;
    Ok(serde_json::from_slice(&plain)?)
}

fn read_base(state_dir: &Path) -> BTreeMap<String, String> {
    fs::read(state_dir.join(BASE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// `Name (conflict 2026-12-15).md`, or with ` 2`, ` 3` … when that is taken too.
fn conflict_name(vault: &Vault, rel: &str, date: &str) -> Result<String> {
    let (folder, name) = rel.rsplit_once('/').map_or(("", rel), |(f, n)| (f, n));
    let (stem, ext) = match name.find(".md") {
        Some(i) if i > 0 => name.split_at(i),
        _ => name.rsplit_once('.').map_or((name, ""), |(s, _)| (s, &name[s.len()..])),
    };
    for n in 1.. {
        let suffix = if n == 1 { String::new() } else { format!(" {n}") };
        let candidate = format!("{stem} (conflict {date}{suffix}){ext}");
        let candidate = if folder.is_empty() {
            candidate
        } else {
            format!("{folder}/{candidate}")
        };
        if !vault.resolve(&candidate)?.exists() {
            return Ok(candidate);
        }
    }
    unreachable!("an endless range always finds a free name")
}

fn write_local(vault: &Vault, rel: &str, bytes: &[u8]) -> Result<()> {
    let path = vault.resolve(rel)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    vault.write_bytes(rel, bytes)
}

/// Syncs the vault with the remote: pulls what changed there, pushes what changed here, keeps both versions of a
/// file changed on both sides. `date` (`YYYY-MM-DD`) names conflict copies. Run [`unlock`] first.
pub fn sync(vault: &Vault, state_dir: &Path, target: &SyncTarget, key: &SyncKey, date: &str) -> Result<SyncReport> {
    let mut report = SyncReport::default();
    for attempt in 1..=ATTEMPTS {
        report = SyncReport::default();
        let repo = prepare(state_dir, target)?;
        place_new_key(state_dir, &repo)?;
        let remote = read_manifest(&repo, key)?;
        let base = read_base(state_dir);
        let local = scan(vault, &mut report)?;
        let skipped: BTreeSet<&String> = report.skipped.iter().collect();
        let mut next = Manifest {
            v: 1,
            files: BTreeMap::new(),
        };
        let paths: BTreeSet<String> = base
            .keys()
            .chain(local.keys())
            .chain(remote.files.keys())
            .filter(|p| !skipped.contains(p))
            .cloned()
            .collect();
        for path in paths {
            if !synced_path(&path) {
                continue;
            }
            let b = base.get(&path).map(String::as_str);
            let l = local.get(&path);
            let r = remote.files.get(&path);
            let lh = l.map(|(h, _)| h.as_str());
            let rh = r.map(|e| e.hash.as_str());
            let take_remote = |report: &mut SyncReport, next: &mut Manifest| -> Result<()> {
                match r {
                    Some(entry) => {
                        let bytes = read_object(&repo, key, entry)?;
                        vault.resolve(&path)?;
                        write_local(vault, &path, &bytes)?;
                        next.files.insert(path.clone(), entry.clone());
                    }
                    None => {
                        vault.trash(&path)?;
                    }
                }
                report.pulled += 1;
                Ok(())
            };
            if lh == rh {
                if let Some(entry) = r {
                    next.files.insert(path.clone(), entry.clone());
                }
            } else if lh == b {
                take_remote(&mut report, &mut next)?;
            } else if rh == b || r.is_none() {
                // Changed here only, or deleted there and edited here (edits win over deletions).
                if let Some((hash, size)) = l {
                    let entry = write_object(vault, &repo, key, &path, hash, *size)?;
                    next.files.insert(path.clone(), entry);
                } else if let Some(entry) = r {
                    let _ = fs::remove_file(repo.join(OBJECTS).join(format!("{}.age", entry.id)));
                }
                report.pushed += 1;
            } else if l.is_none() {
                // Deleted here, edited there: the edit comes back.
                take_remote(&mut report, &mut next)?;
            } else if let (Some((hash, size)), Some(entry)) = (l, r) {
                // Both changed: the local file stays, the remote version is saved next to it.
                let copy = conflict_name(vault, &path, date)?;
                let bytes = read_object(&repo, key, entry)?;
                write_local(vault, &copy, &bytes)?;
                let copy_entry = write_object(vault, &repo, key, &copy, &entry.hash, entry.size)?;
                next.files.insert(copy.clone(), copy_entry);
                let mine = write_object(vault, &repo, key, &path, hash, *size)?;
                next.files.insert(path.clone(), mine);
                report.conflicts.push(copy);
                report.pushed += 1;
            }
        }
        remove_stale_objects(&repo, &next)?;
        let cipher = encrypt_key(&serde_json::to_vec(&next)?, &key.identity)?;
        let unchanged = remote.files == next.files && repo.join(MANIFEST_FILE).is_file();
        if !unchanged {
            fs::write(repo.join(MANIFEST_FILE), cipher)?;
        }
        let pushed = commit_and_push(&repo, &target.branch);
        match pushed {
            Ok(()) => {
                let base: BTreeMap<&String, &String> = next.files.iter().map(|(p, e)| (p, &e.hash)).collect();
                fs::write(state_dir.join(BASE_FILE), serde_json::to_vec(&base)?)?;
                let _ = fs::remove_file(state_dir.join(NEW_KEY_FILE));
                return Ok(report);
            }
            // Someone pushed meanwhile: start again from their state (what was pulled is already in the vault).
            Err(_) if attempt < ATTEMPTS => {}
            Err(error) => return Err(error),
        }
    }
    Ok(report)
}

/// A remote without a key gets the one [`unlock`] made (with the format file); none waiting is an error.
fn place_new_key(state_dir: &Path, repo: &Path) -> Result<()> {
    if repo.join(KEY_FILE).is_file() {
        return Ok(());
    }
    let pending = state_dir.join(NEW_KEY_FILE);
    if !pending.is_file() {
        return Err(sync_error(
            "the remote has no sync key; enter the sync passphrase again",
        ));
    }
    fs::copy(&pending, repo.join(KEY_FILE))?;
    fs::write(repo.join(FORMAT_FILE), "{\n  \"format\": 1\n}\n")?;
    fs::write(repo.join(".gitattributes"), "* -text\n")?;
    Ok(())
}

/// Commits whatever changed in the clone and pushes it; nothing to commit is a success.
fn commit_and_push(repo: &Path, branch: &str) -> Result<()> {
    git(repo, &["add", "-A"])?;
    if git(repo, &["status", "--porcelain"])?.trim().is_empty() {
        return Ok(());
    }
    git(
        repo,
        &[
            "-c",
            "user.name=Markdown Notes",
            "-c",
            "user.email=sync@markdown-notes.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-q",
            "-m",
            "sync",
        ],
    )?;
    let head = format!("HEAD:refs/heads/{branch}");
    git(repo, &["push", "-q", "origin", &head]).map(drop)
}

fn read_object(repo: &Path, key: &SyncKey, entry: &Entry) -> Result<Vec<u8>> {
    if !entry.id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(sync_error("the remote manifest is damaged"));
    }
    let cipher = fs::read(repo.join(OBJECTS).join(format!("{}.age", entry.id)))?;
    let plain = decrypt(&cipher, &Key::Vault(key.identity.clone()))?;
    if sha256_hex(&plain) != entry.hash {
        return Err(sync_error("a file on the remote does not match its hash"));
    }
    Ok(plain)
}

fn write_object(vault: &Vault, repo: &Path, key: &SyncKey, rel: &str, hash: &str, size: u64) -> Result<Entry> {
    let bytes = fs::read(vault.resolve(rel)?)?;
    let id = key.object_id(rel);
    let dir = repo.join(OBJECTS);
    fs::create_dir_all(&dir)?;
    fs::write(dir.join(format!("{id}.age")), encrypt_key(&bytes, &key.identity)?)?;
    Ok(Entry {
        id,
        hash: hash.to_owned(),
        size,
    })
}

fn remove_stale_objects(repo: &Path, manifest: &Manifest) -> Result<()> {
    let dir = repo.join(OBJECTS);
    if !dir.is_dir() {
        return Ok(());
    }
    let keep: BTreeSet<String> = manifest.files.values().map(|e| format!("{}.age", e.id)).collect();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if !keep.contains(&entry.file_name().to_string_lossy().into_owned()) {
            fs::remove_file(entry.path())?;
        }
    }
    Ok(())
}

/// Forgets the local clone and the state of the last sync (turning sync off, or a new remote).
pub fn forget(state_dir: &Path) -> Result<()> {
    match fs::remove_dir_all(state_dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remotes_with_secrets_or_commands_are_refused() {
        assert!(check_remote("git@github.com:me/notes.git").is_ok());
        assert!(check_remote("https://github.com/me/notes.git").is_ok());
        assert!(check_remote("https://me@github.com/me/notes.git").is_ok());
        assert!(check_remote("ssh://git@host:22/notes").is_ok());
        assert!(check_remote("file:///srv/notes.git").is_ok());
        assert!(check_remote("/srv/notes.git").is_ok());
        assert!(check_remote("https://me:ghp_secret@github.com/me/notes.git").is_err());
        assert!(check_remote("ext::sh -c touch% /tmp/x").is_err());
        assert!(check_remote("--upload-pack=touch").is_err());
        assert!(check_remote("ftp://host/x").is_err());
        assert!(check_remote("").is_err());
    }

    #[test]
    fn branch_names_are_checked() {
        assert!(check_branch("main").is_ok());
        assert!(check_branch("notes/sync").is_ok());
        assert!(check_branch("-x").is_err());
        assert!(check_branch("a..b").is_err());
        assert!(check_branch("a b").is_err());
        assert!(check_branch("").is_err());
    }

    #[test]
    fn hidden_folders_are_not_synced_except_the_app_folder() {
        assert!(synced_path("Note.md"));
        assert!(synced_path("assets/a.png"));
        assert!(synced_path(".markdown-notes/vault-key.age"));
        assert!(!synced_path(".markdown-notes"));
        assert!(!synced_path(".trash/Old.md"));
        assert!(!synced_path(".obsidian/app.json"));
        assert!(!synced_path("a/.git/config"));
        assert!(!synced_path(""));
    }

    #[test]
    fn object_names_hide_the_path() {
        let key = SyncKey::new(age::x25519::Identity::generate());
        let id = key.object_id("Diary/Secret.md");
        assert_eq!(id.len(), 32);
        assert!(!id.contains("Secret"));
        assert_eq!(id, key.object_id("Diary/Secret.md"));
        assert_ne!(
            id,
            SyncKey::new(age::x25519::Identity::generate()).object_id("Diary/Secret.md")
        );
    }
}
