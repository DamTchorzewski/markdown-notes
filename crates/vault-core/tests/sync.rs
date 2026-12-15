//! Encrypted Git sync between two vaults through a bare repository on disk (needs the `git` command).

use std::fs;
use std::path::Path;
use std::process::Command;

use vault_core::Vault;
use vault_core::age::secrecy::SecretString;
use vault_core::semantic::{Embedder, SemanticIndex};
use vault_core::sync::{self, SyncTarget};

fn have_git() -> bool {
    Command::new("git")
        .arg("--version")
        .output()
        .is_ok_and(|o| o.status.success())
}

fn bare_repo(dir: &Path) -> SyncTarget {
    let status = Command::new("git")
        .args(["init", "-q", "--bare"])
        .arg(dir)
        .status()
        .expect("git runs");
    assert!(status.success());
    SyncTarget {
        remote: dir.to_string_lossy().replace('\\', "/"),
        branch: "main".into(),
    }
}

fn passphrase() -> SecretString {
    SecretString::from("correct horse battery".to_owned())
}

struct Device {
    _dir: tempfile::TempDir,
    vault: Vault,
    state: std::path::PathBuf,
}

fn device() -> Device {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("vault")).unwrap();
    let vault = Vault::open(dir.path().join("vault")).unwrap();
    let state = dir.path().join("state");
    Device {
        _dir: dir,
        vault,
        state,
    }
}

fn run(device: &Device, target: &SyncTarget) -> sync::SyncReport {
    let key = sync::unlock_with(&device.state, target, &passphrase(), Some(2)).unwrap();
    sync::sync(&device.vault, &device.state, target, &key, "2026-12-15").unwrap()
}

fn read(device: &Device, rel: &str) -> String {
    fs::read_to_string(device.vault.root().join(rel)).unwrap()
}

#[test]
fn two_devices_share_notes_and_the_remote_sees_only_ciphertext() {
    if !have_git() {
        eprintln!("git is missing: skipped");
        return;
    }
    let remote = tempfile::tempdir().unwrap();
    let target = bare_repo(&remote.path().join("notes.git"));
    let a = device();
    let b = device();

    fs::create_dir_all(a.vault.root().join("Diary")).unwrap();
    fs::write(
        a.vault.root().join("Diary/Secret plans.md"),
        "the treasure is under the oak",
    )
    .unwrap();
    fs::write(a.vault.root().join("Ideas.md"), "# Ideas\n").unwrap();
    fs::create_dir_all(a.vault.root().join(".trash")).unwrap();
    fs::write(a.vault.root().join(".trash/Old.md"), "gone").unwrap();
    let first = run(&a, &target);
    assert_eq!(first.pushed, 2);

    // The remote holds no readable name or text.
    let clone = tempfile::tempdir().unwrap();
    let status = Command::new("git")
        .args(["clone", "-q", &target.remote])
        .arg(clone.path().join("c"))
        .status()
        .unwrap();
    assert!(status.success());
    for entry in walk(&clone.path().join("c")) {
        let name = entry.to_string_lossy().into_owned();
        assert!(
            !name.contains("Secret") && !name.contains("Ideas") && !name.contains("Old"),
            "{name}"
        );
        if !name.contains(".git") {
            let bytes = fs::read(&entry).unwrap();
            assert!(!String::from_utf8_lossy(&bytes).contains("treasure"));
        }
    }

    let second = run(&b, &target);
    assert_eq!(second.pulled, 2);
    assert_eq!(read(&b, "Diary/Secret plans.md"), "the treasure is under the oak");
    assert!(!b.vault.root().join(".trash/Old.md").exists());

    // An edit on B and a delete on A both arrive on the other side.
    fs::write(b.vault.root().join("Ideas.md"), "# Ideas\n\n- sync\n").unwrap();
    run(&b, &target);
    fs::remove_file(a.vault.root().join("Diary/Secret plans.md")).unwrap();
    let report = run(&a, &target);
    assert_eq!((report.pulled, report.pushed), (1, 1));
    assert_eq!(read(&a, "Ideas.md"), "# Ideas\n\n- sync\n");
    run(&b, &target);
    assert!(!b.vault.root().join("Diary/Secret plans.md").exists());
    // Deleted files go to the trash, never away for good.
    assert!(b.vault.root().join(".trash/Secret plans.md").exists());

    // Nothing changed: nothing moves.
    let quiet = run(&a, &target);
    assert_eq!((quiet.pulled, quiet.pushed), (0, 0));
}

#[test]
fn edits_on_both_sides_keep_both_versions() {
    if !have_git() {
        return;
    }
    let remote = tempfile::tempdir().unwrap();
    let target = bare_repo(&remote.path().join("notes.git"));
    let a = device();
    let b = device();
    fs::write(a.vault.root().join("Plan.md"), "v1").unwrap();
    run(&a, &target);
    run(&b, &target);
    fs::write(a.vault.root().join("Plan.md"), "from A").unwrap();
    fs::write(b.vault.root().join("Plan.md"), "from B").unwrap();
    run(&a, &target);
    let report = run(&b, &target);
    assert_eq!(report.conflicts, vec!["Plan (conflict 2026-12-15).md".to_owned()]);
    assert_eq!(read(&b, "Plan.md"), "from B");
    assert_eq!(read(&b, "Plan (conflict 2026-12-15).md"), "from A");
    run(&a, &target);
    assert_eq!(read(&a, "Plan.md"), "from B");
    assert_eq!(read(&a, "Plan (conflict 2026-12-15).md"), "from A");
}

#[test]
fn a_wrong_passphrase_is_refused() {
    if !have_git() {
        return;
    }
    let remote = tempfile::tempdir().unwrap();
    let target = bare_repo(&remote.path().join("notes.git"));
    let a = device();
    fs::write(a.vault.root().join("A.md"), "a").unwrap();
    run(&a, &target);
    let b = device();
    let wrong = SecretString::from("not the passphrase".to_owned());
    assert!(matches!(
        sync::unlock_with(&b.state, &target, &wrong, Some(2)),
        Err(vault_core::VaultError::WrongPassphrase)
    ));
}

fn walk(dir: &Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            out.extend(walk(&path));
        }
        out.push(path);
    }
    out
}

/// Vectors from letter counts: texts that share words come out close.
struct Letters;

impl Embedder for Letters {
    fn model(&self) -> &'static str {
        "letters"
    }

    fn embed(&self, texts: &[String]) -> vault_core::Result<Vec<Vec<f32>>> {
        Ok(texts
            .iter()
            .map(|t| {
                let mut v = vec![0.0_f32; 26];
                for c in t.to_lowercase().chars().filter(char::is_ascii_lowercase) {
                    v[(c as u8 - b'a') as usize] += 1.0;
                }
                v
            })
            .collect())
    }
}

#[test]
fn semantic_index_updates_incrementally_and_ranks_by_meaning() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open(dir.path()).unwrap();
    fs::write(dir.path().join("Zebra.md"), "zzzz zebra zoo").unwrap();
    fs::write(dir.path().join("Apple.md"), "apple pie and apples").unwrap();
    fs::write(dir.path().join("Locked.md.age"), "not embedded").unwrap();
    let mut index = SemanticIndex::in_memory().unwrap();
    let mut calls = 0;
    let report = index.update(&vault, &Letters, &mut |_, _| calls += 1).unwrap();
    assert_eq!((report.embedded, report.notes), (2, 2));
    assert_eq!(calls, 2);
    let hits = index.search(&Letters, "zebras at the zoo", 5).unwrap();
    assert_eq!(hits[0].path, "Zebra.md");

    // Unchanged notes are not embedded again; a deleted one leaves.
    fs::remove_file(dir.path().join("Apple.md")).unwrap();
    let report = index.update(&vault, &Letters, &mut |_, _| {}).unwrap();
    assert_eq!((report.embedded, report.removed, report.notes), (0, 1, 1));
}
