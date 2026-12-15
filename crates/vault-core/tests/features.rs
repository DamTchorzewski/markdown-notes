//! Trash restore, attachments, templates and daily notes, backups and imports on a temporary vault.

use std::fs;

use vault_core::templates::{self, Moment};
use vault_core::{Vault, VaultError, attachments, export, trash};

const AT: Moment<'static> = Moment {
    date: "2026-12-14",
    time: "08:30",
};

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("Projects/Deep")).unwrap();
    fs::write(dir.path().join("Projects/Deep/Plan.md"), "plan").unwrap();
    fs::write(dir.path().join("Projects/pic.png"), [137u8, 80, 78, 71]).unwrap();
    let vault = Vault::open(dir.path()).unwrap();
    (dir, vault)
}

#[test]
fn trashed_entries_restore_to_where_they_were() {
    let (_dir, vault) = vault();
    vault.trash("Projects/Deep/Plan.md").unwrap();
    vault.trash("Projects/Deep").unwrap();
    let entries = trash::list(&vault).unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(
        entries.iter().find(|e| e.name == "Plan.md").unwrap().from.as_deref(),
        Some("Projects/Deep/Plan.md")
    );
    // Restoring the note recreates its folder; the folder itself then comes back with a free name.
    assert_eq!(trash::restore(&vault, "Plan.md").unwrap(), "Projects/Deep/Plan.md");
    assert_eq!(vault.read_note("Projects/Deep/Plan.md").unwrap(), "plan");
    assert_eq!(trash::restore(&vault, "Deep").unwrap(), "Projects/Deep 1");
    assert!(matches!(
        trash::restore(&vault, "../x"),
        Err(VaultError::OutsideVault(_))
    ));
    vault.trash("Projects/Deep 1").unwrap();
    assert_eq!(trash::empty(&vault, None).unwrap(), 1);
    assert_eq!(trash::list(&vault).unwrap(), []);
}

#[test]
fn attachments_are_saved_found_and_linked_relatively() {
    let (_dir, vault) = vault();
    let (rel, markdown) = attachments::save(&vault, "Projects/Deep/Plan.md", "my shot.png", &[1, 2, 3]).unwrap();
    assert_eq!(rel, "assets/my shot.png");
    assert_eq!(markdown, "![](../../assets/my%20shot.png)");
    let (rel, _) = attachments::save(&vault, "Plan.md", "my shot.png", &[4]).unwrap();
    assert_eq!(rel, "assets/my shot 1.png");
    let (_, link) = attachments::save(&vault, "Plan.md", "report.pdf", &[4]).unwrap();
    assert_eq!(link, "[report.pdf](assets/report.pdf)");

    assert_eq!(
        attachments::find(&vault, "Projects/Note.md", "pic.png")
            .unwrap()
            .as_deref(),
        Some("Projects/pic.png")
    );
    assert_eq!(
        attachments::find(&vault, "Other.md", "pic.png").unwrap().as_deref(),
        Some("Projects/pic.png")
    );
    assert!(
        attachments::find(&vault, "Other.md", "../../etc/passwd")
            .unwrap()
            .is_none()
    );
    let url = attachments::data_url(&vault, "Other.md", "pic.png").unwrap().unwrap();
    assert!(url.starts_with("data:image/png;base64,iVBORw"), "{url}");
}

#[test]
fn the_obsidian_attachment_folder_is_used() {
    let (dir, vault) = vault();
    fs::create_dir_all(dir.path().join(".obsidian")).unwrap();
    fs::write(
        dir.path().join(".obsidian/app.json"),
        r#"{"attachmentFolderPath":"Files/"}"#,
    )
    .unwrap();
    assert_eq!(attachments::attachment_folder(&vault), "Files");
}

#[test]
fn daily_notes_and_templates() {
    let (_dir, vault) = vault();
    vault.create_folder("", "Templates").unwrap();
    vault
        .write_note(
            "Templates/Daily.md",
            "# {{title}}\nCreated {{date:DD.MM.YYYY}} at {{time}}\n",
        )
        .unwrap();
    let (path, created) =
        templates::daily_note(&vault, "Journal/Daily", "YYYY-MM-DD", Some("Templates/Daily.md"), AT).unwrap();
    assert_eq!(path, "Journal/Daily/2026-12-14.md");
    assert!(created);
    assert_eq!(
        vault.read_note(&path).unwrap(),
        "# 2026-12-14\nCreated 14.12.2026 at 08:30\n"
    );
    assert!(
        !templates::daily_note(&vault, "Journal/Daily", "", None, AT).unwrap().1,
        "opened, not created"
    );
    assert_eq!(templates::list(&vault, "Templates").unwrap(), ["Templates/Daily.md"]);
    assert_eq!(templates::list(&vault, "Nope").unwrap(), Vec::<String>::new());
}

#[test]
fn a_backup_zip_imports_back() {
    let (dir, vault) = vault();
    fs::create_dir_all(dir.path().join(".trash")).unwrap();
    fs::write(dir.path().join(".trash/old.md"), "x").unwrap();
    let out = tempfile::tempdir().unwrap();
    let zip = out.path().join("backup.zip");
    assert_eq!(export::backup(&vault, &zip, false).unwrap(), 2);
    assert!(
        export::backup(&vault, &dir.path().join("inside.zip"), false).is_err(),
        "never into the vault"
    );
    assert_eq!(export::import_zip(&vault, &zip, "Restored").unwrap(), 2);
    assert_eq!(vault.read_note("Restored/Projects/Deep/Plan.md").unwrap(), "plan");
    assert_eq!(export::import_zip(&vault, &zip, "Restored").unwrap(), 2);
    assert!(
        vault.note_file("Restored/Projects/Deep/Plan 1.md").unwrap().is_some(),
        "nothing overwritten"
    );
}

#[test]
fn a_note_exports_with_its_images_next_to_it() {
    let (dir, vault) = vault();
    fs::create_dir_all(dir.path().join("assets")).unwrap();
    fs::write(dir.path().join("assets/a b.png"), b"png").unwrap();
    fs::write(dir.path().join("assets/c.png"), b"png2").unwrap();
    let text = "![](../assets/a%20b.png) ![[c.png|100]] ![](https://example.com/x.png) ![](missing.png)";
    fs::create_dir_all(dir.path().join("Notes")).unwrap();
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("Report.md");
    let copied = export::note_with_attachments(&vault, "Notes/Report.md", text, &dest).unwrap();
    assert_eq!(copied, 2);
    assert_eq!(
        fs::read_to_string(&dest).unwrap(),
        "![](Report%20files/a%20b.png) ![](Report%20files/c.png) ![](https://example.com/x.png) ![](missing.png)"
    );
    assert_eq!(fs::read(out.path().join("Report files/c.png")).unwrap(), b"png2");
}

mod encryption {
    use std::fs;
    use std::io::Write;
    use std::process::{Command, Stdio};

    use vault_core::age::secrecy::ExposeSecret;
    use vault_core::crypto::{self, Key};
    use vault_core::unlocked::UnlockedIndex;
    use vault_core::{EntryKind, Index, SearchQuery, VaultError};

    use super::vault;

    /// A small scrypt work factor keeps the tests fast; the app uses age's default (about a second).
    const FAST: Option<u8> = Some(10);

    fn pass(s: &str) -> Key {
        Key::Passphrase(s.to_owned().into())
    }

    #[test]
    fn a_note_round_trips_and_a_wrong_passphrase_fails() {
        let (_dir, vault) = vault();
        let rel = crypto::encrypt_note(&vault, "Projects/Deep/Plan.md", &pass("correct horse"), FAST).unwrap();
        assert_eq!(rel, "Projects/Deep/Plan.md.age");
        assert!(
            vault.note_file("Projects/Deep/Plan.md").unwrap().is_none(),
            "the plain file is gone"
        );
        let tree = vault.tree().unwrap();
        let deep = &tree.children[0].children[0];
        assert_eq!(deep.children[0].kind, EntryKind::Encrypted);
        assert!(matches!(
            crypto::read_note(&vault, &rel, &pass("wrong one!")),
            Err(VaultError::WrongPassphrase)
        ));
        assert_eq!(crypto::read_note(&vault, &rel, &pass("correct horse")).unwrap(), "plan");
        crypto::write_note(&vault, &rel, &pass("correct horse"), "new text", FAST).unwrap();
        assert_eq!(
            crypto::decrypt_note(&vault, &rel, &pass("correct horse")).unwrap(),
            "Projects/Deep/Plan.md"
        );
        assert_eq!(vault.read_note("Projects/Deep/Plan.md").unwrap(), "new text");
        assert!(crypto::encrypt_note(&vault, "Projects/Deep/Plan.md", &pass("short"), FAST).is_err());
    }

    #[test]
    fn the_whole_vault_uses_one_key() {
        let (_dir, vault) = vault();
        vault.write_note("Inbox.md", "inbox").unwrap();
        let passphrase = "vault passphrase".to_owned().into();
        let identity = crypto::create_vault_key(&vault, &passphrase, FAST).unwrap();
        assert!(crypto::has_vault_key(&vault));
        assert!(
            crypto::create_vault_key(&vault, &passphrase, FAST).is_err(),
            "only one key"
        );
        assert_eq!(crypto::encrypt_all(&vault, &identity).unwrap(), 2);
        assert_eq!(vault.notes_under("").unwrap(), []);
        let unlocked = crypto::unlock_vault_key(&vault, &passphrase).unwrap();
        assert_eq!(
            crypto::read_note(&vault, "Inbox.md.age", &Key::Vault(unlocked)).unwrap(),
            "inbox"
        );
        assert!(matches!(
            crypto::unlock_vault_key(&vault, &"not the one".to_owned().into()),
            Err(VaultError::WrongPassphrase)
        ));
    }

    #[test]
    fn an_unlocked_vault_is_searched_in_memory_only() {
        let (dir, vault) = vault();
        vault.write_note("Plain.md", "links to [[Secret]]").unwrap();
        vault
            .write_note("Secret.md", "the zebra code\nsee [[Plain]] #private")
            .unwrap();
        vault.write_note("Own.md", "mentions Plain without a link").unwrap();
        let identity = crypto::create_vault_key(&vault, &"vault passphrase".to_owned().into(), FAST).unwrap();
        crypto::encrypt_note(&vault, "Secret.md", &Key::Vault(identity.clone()), None).unwrap();
        crypto::encrypt_note(&vault, "Own.md", &pass("own passphrase"), FAST).unwrap();

        // The index file on disk: plain notes only, locked or not.
        let disk_path = dir.path().join("cache/index.sqlite");
        let mut disk = Index::open(&disk_path).unwrap();
        disk.sync(&vault).unwrap();
        assert_eq!(disk.search(&query("zebra")).unwrap().len(), 0);

        let vault_key = |rel: &str| (rel != "Own.md.age").then(|| Key::Vault(identity.clone()));
        let mut unlocked = UnlockedIndex::build(&vault, &vault_key, None).unwrap();
        let hits = unlocked.index().search(&query("zebra")).unwrap();
        assert_eq!(
            hits.iter().map(|h| h.path.as_str()).collect::<Vec<_>>(),
            ["Secret.md.age"]
        );
        assert_eq!(hits[0].title, "Secret");
        assert_eq!(
            unlocked.index().resolve("Secret").unwrap().as_deref(),
            Some("Secret.md.age")
        );
        let back = unlocked.backlinks(&vault, "Plain.md").unwrap();
        assert_eq!(back.len(), 1);
        assert_eq!(
            (back[0].path.as_str(), back[0].context.as_str()),
            ("Secret.md.age", "see [[Plain]] #private")
        );
        assert_eq!(unlocked.backlinks(&vault, "Secret.md.age").unwrap()[0].path, "Plain.md");
        assert!(unlocked.index().tags().unwrap().iter().any(|t| t.tag == "private"));
        assert!(
            unlocked.index().search(&query("mentions")).unwrap().is_empty(),
            "a note with its own passphrase stays out until it is unlocked"
        );

        // Our own save, then the note with its own passphrase unlocked.
        crypto::write_note(
            &vault,
            "Secret.md.age",
            &Key::Vault(identity.clone()),
            "now a yak",
            None,
        )
        .unwrap();
        unlocked.written(&vault, "Secret.md.age", "now a yak").unwrap();
        assert_eq!(unlocked.index().search(&query("zebra")).unwrap().len(), 0);
        assert_eq!(unlocked.index().search(&query("yak")).unwrap().len(), 1);
        let both = |rel: &str| {
            Some(if rel == "Own.md.age" {
                pass("own passphrase")
            } else {
                Key::Vault(identity.clone())
            })
        };
        let mut unlocked = UnlockedIndex::build(&vault, &both, Some(unlocked)).unwrap();
        assert_eq!(
            unlocked.unlinked_mentions(&vault, "Plain.md").unwrap()[0].path,
            "Own.md.age"
        );

        unlocked.forget("Secret.md.age").unwrap();
        assert_eq!(unlocked.index().search(&query("yak")).unwrap().len(), 0);
        assert!(!fs::read(&disk_path).unwrap().windows(3).any(|w| w == b"yak"));
    }

    fn query(text: &str) -> SearchQuery {
        SearchQuery {
            text: text.to_owned(),
            ..SearchQuery::default()
        }
    }

    /// The files are plain `age`: the reference CLI opens ours and we open its. CI installs `age` and sets
    /// `AGE_CLI_REQUIRED`; elsewhere the test is skipped when the CLI is missing. (A passphrase file needs a terminal
    /// for the CLI, so the CLI side covers the vault key, X25519.)
    #[test]
    fn the_age_cli_reads_our_notes_and_we_read_its() {
        if Command::new("age").arg("--version").output().is_err() {
            assert!(
                std::env::var_os("AGE_CLI_REQUIRED").is_none(),
                "the age CLI is required here"
            );
            eprintln!("skipped: the age CLI is not installed");
            return;
        }
        let (dir, vault) = vault();
        let identity = crypto::create_vault_key(&vault, &"vault passphrase".to_owned().into(), FAST).unwrap();
        let key_file = dir.path().join("key.txt");
        fs::write(&key_file, identity.to_string().expose_secret()).unwrap();
        let ours = crypto::encrypt_note(&vault, "Projects/Deep/Plan.md", &Key::Vault(identity.clone()), None).unwrap();
        let out = Command::new("age")
            .arg("-d")
            .arg("-i")
            .arg(&key_file)
            .arg(dir.path().join(&ours))
            .output()
            .unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert_eq!(out.stdout, b"plan");

        let theirs = dir.path().join("From CLI.md.age");
        let mut child = Command::new("age")
            .arg("-r")
            .arg(identity.to_public().to_string())
            .arg("-o")
            .arg(&theirs)
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all("żółw z CLI".as_bytes()).unwrap();
        assert!(child.wait().unwrap().success());
        assert_eq!(
            crypto::read_note(&vault, "From CLI.md.age", &Key::Vault(identity)).unwrap(),
            "żółw z CLI"
        );
    }

    #[test]
    fn links_inside_encrypted_notes_follow_a_rename() {
        use vault_core::pending_links::{self, PENDING_FILE, after_move, apply_pending, notes_at};

        let (dir, vault) = vault();
        vault.write_note("Target.md", "the note that moves").unwrap();
        vault
            .write_note("Open.md", "see [[Target]] and [[Target#Goals|goals]]")
            .unwrap();
        vault
            .write_note("Closed.md", "also [[Target]], `[[Target]]` in code")
            .unwrap();
        let identity = crypto::create_vault_key(&vault, &"vault passphrase".to_owned().into(), FAST).unwrap();
        crypto::encrypt_note(&vault, "Open.md", &Key::Vault(identity.clone()), None).unwrap();
        crypto::encrypt_note(&vault, "Closed.md", &pass("own passphrase"), FAST).unwrap();

        // Only the vault key is unlocked: Open.md.age is rewritten now, Closed.md.age waits.
        let vault_only = |rel: &str| (rel != "Closed.md.age").then(|| Key::Vault(identity.clone()));
        let mut unlocked = UnlockedIndex::build(&vault, &vault_only, None).unwrap();
        let notes = notes_at(&vault, "Target.md").unwrap();
        let to = vault.rename("Target.md", "Renamed").unwrap();
        let report = after_move(&vault, Some(&mut unlocked), &vault_only, &notes, "Target.md", &to).unwrap();
        assert_eq!((report.rewritten, report.waiting), (1, 1));
        assert_eq!(
            crypto::read_note(&vault, "Open.md.age", &Key::Vault(identity.clone())).unwrap(),
            "see [[Renamed]] and [[Renamed#Goals|goals]]"
        );
        assert!(dir.path().join(PENDING_FILE).exists());

        // Locked everywhere now: a second rename is queued on top of the first.
        let notes = notes_at(&vault, &to).unwrap();
        let last = vault.rename(&to, "Final").unwrap();
        let nothing = |_: &str| None;
        let report = after_move(&vault, None, &nothing, &notes, &to, &last).unwrap();
        assert_eq!((report.rewritten, report.waiting), (0, 2));

        // Unlocking applies the queue once and empties it.
        let all = |rel: &str| {
            Some(if rel == "Closed.md.age" {
                pass("own passphrase")
            } else {
                Key::Vault(identity.clone())
            })
        };
        let mut unlocked = UnlockedIndex::build(&vault, &all, None).unwrap();
        assert_eq!(apply_pending(&vault, &mut unlocked, &all).unwrap(), 2);
        assert_eq!(
            crypto::read_note(&vault, "Closed.md.age", &pass("own passphrase")).unwrap(),
            "also [[Final]], `[[Target]]` in code"
        );
        assert_eq!(
            crypto::read_note(&vault, "Open.md.age", &Key::Vault(identity)).unwrap(),
            "see [[Final]] and [[Final#Goals|goals]]"
        );
        assert!(unlocked.index().search(&query("Final")).unwrap().len() >= 2);
        assert!(!dir.path().join(PENDING_FILE).exists());
        assert!(pending_links::PendingLinks::load(&vault).unwrap().is_empty());
    }
}
