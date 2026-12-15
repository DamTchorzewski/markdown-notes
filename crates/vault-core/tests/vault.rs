//! Whole operations on a vault in a temporary folder.

use std::fs;

use vault_core::{EntryKind, TreeNode, Vault, VaultError};

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("Projects/Archive")).unwrap();
    fs::create_dir_all(dir.path().join(".obsidian")).unwrap();
    fs::write(dir.path().join("Inbox.md"), "# Inbox\n").unwrap();
    fs::write(dir.path().join("Projects/Plan.md"), "plan").unwrap();
    fs::write(dir.path().join("Projects/diagram.png"), [0u8, 1, 2]).unwrap();
    fs::write(dir.path().join("Projects/Archive/Old.md"), "old").unwrap();
    fs::write(dir.path().join(".obsidian/app.json"), "{}").unwrap();
    let vault = Vault::open(dir.path()).unwrap();
    (dir, vault)
}

fn names(node: &TreeNode) -> Vec<&str> {
    node.children.iter().map(|c| c.name.as_str()).collect()
}

#[test]
fn the_tree_lists_folders_first_and_hides_dot_folders() {
    let (_dir, vault) = vault();
    let tree = vault.tree().unwrap();
    assert_eq!(names(&tree), ["Projects", "Inbox.md"]);
    let projects = &tree.children[0];
    assert_eq!(projects.kind, EntryKind::Folder);
    assert_eq!(names(projects), ["Archive", "diagram.png", "Plan.md"]);
    assert_eq!(projects.children[1].kind, EntryKind::File);
    assert_eq!(projects.children[2].path, "Projects/Plan.md");
    assert_eq!(projects.children[0].children[0].path, "Projects/Archive/Old.md");
}

#[test]
fn paths_cannot_leave_the_vault() {
    let (_dir, vault) = vault();
    for rel in [
        "../x.md",
        "Projects/../../x.md",
        "/etc/passwd",
        "C:/x.md",
        "a\\..\\..\\x.md",
        "./Inbox.md",
    ] {
        let err = vault.read_note(rel).unwrap_err();
        assert!(
            matches!(err, VaultError::OutsideVault(_) | VaultError::NotFound(_)),
            "{rel}: {err:?}"
        );
        assert!(vault.write_note(rel, "x").is_err(), "{rel}");
    }
}

#[cfg(unix)]
#[test]
fn a_symbolic_link_out_of_the_vault_is_refused() {
    let (dir, vault) = vault();
    let outside = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(outside.path(), dir.path().join("escape")).unwrap();
    assert!(matches!(
        vault.write_note("escape/x.md", "x"),
        Err(VaultError::OutsideVault(_))
    ));
}

#[test]
fn notes_are_read_and_written_atomically() {
    let (dir, vault) = vault();
    assert_eq!(vault.read_note("Projects/Plan.md").unwrap(), "plan");
    vault.write_note("Projects/Plan.md", "żółw 🐢\n").unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("Projects/Plan.md")).unwrap(),
        "żółw 🐢\n"
    );
    let leftovers: Vec<_> = fs::read_dir(dir.path().join("Projects"))
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| e.file_name().to_string_lossy().starts_with(".mdn-"))
        .collect();
    assert!(leftovers.is_empty());
    assert!(matches!(
        vault.read_note("Projects/diagram.png"),
        Err(VaultError::NotANote(_))
    ));
    assert!(matches!(vault.read_note("Missing.md"), Err(VaultError::NotFound(_))));
}

#[test]
fn new_notes_get_free_names() {
    let (_dir, vault) = vault();
    assert_eq!(vault.create_note("", None).unwrap(), "Untitled.md");
    assert_eq!(vault.create_note("", None).unwrap(), "Untitled 1.md");
    assert_eq!(
        vault.create_note("Projects", Some("Ideas")).unwrap(),
        "Projects/Ideas.md"
    );
    assert!(matches!(
        vault.create_note("Projects", Some("Ideas")),
        Err(VaultError::AlreadyExists(_))
    ));
    assert!(matches!(
        vault.create_note("", Some("a/b")),
        Err(VaultError::InvalidName(_))
    ));
    assert!(matches!(
        vault.create_note("Inbox.md", None),
        Err(VaultError::NotAFolder(_))
    ));
}

#[test]
fn folders_are_created_renamed_and_moved() {
    let (dir, vault) = vault();
    assert_eq!(vault.create_folder("Projects", "2027").unwrap(), "Projects/2027");
    assert!(matches!(
        vault.create_folder("Projects", "2027"),
        Err(VaultError::AlreadyExists(_))
    ));
    assert_eq!(
        vault.rename("Projects/2027", "Next year").unwrap(),
        "Projects/Next year"
    );
    assert_eq!(vault.move_entry("Projects/Next year", "").unwrap(), "Next year");
    assert!(dir.path().join("Next year").is_dir());
    assert!(matches!(
        vault.move_entry("Projects", "Projects/Archive"),
        Err(VaultError::IntoItself(_))
    ));
}

#[test]
fn a_renamed_note_keeps_its_extension() {
    let (dir, vault) = vault();
    assert_eq!(vault.rename("Inbox.md", "Today").unwrap(), "Today.md");
    assert_eq!(fs::read_to_string(dir.path().join("Today.md")).unwrap(), "# Inbox\n");
    assert!(vault.rename("Today.md", "Projects").is_ok());
    assert!(matches!(
        vault.rename("Projects.md", "Projects/x"),
        Err(VaultError::InvalidName(_))
    ));
    fs::write(dir.path().join("Other.md"), "").unwrap();
    assert!(matches!(
        vault.rename("Other.md", "Projects.md"),
        Err(VaultError::AlreadyExists(_))
    ));
}

#[test]
fn only_the_case_of_a_name_can_change() {
    let (dir, vault) = vault();
    assert_eq!(vault.rename("Inbox.md", "INBOX").unwrap(), "INBOX.md");
    assert!(dir.path().join("INBOX.md").exists());
}

#[test]
fn moving_onto_an_existing_name_is_refused() {
    let (dir, vault) = vault();
    fs::write(dir.path().join("Plan.md"), "root plan").unwrap();
    assert!(matches!(
        vault.move_entry("Plan.md", "Projects"),
        Err(VaultError::AlreadyExists(_))
    ));
    assert_eq!(
        vault.move_entry("Inbox.md", "Projects/Archive").unwrap(),
        "Projects/Archive/Inbox.md"
    );
}

#[test]
fn deleted_entries_go_to_the_trash_with_free_names() {
    let (dir, vault) = vault();
    assert_eq!(vault.trash("Inbox.md").unwrap(), ".trash/Inbox.md");
    fs::write(dir.path().join("Inbox.md"), "again").unwrap();
    assert_eq!(vault.trash("Inbox.md").unwrap(), ".trash/Inbox 1.md");
    assert_eq!(vault.trash("Projects").unwrap(), ".trash/Projects");
    assert_eq!(names(&vault.tree().unwrap()), Vec::<&str>::new());
    assert!(matches!(vault.trash(""), Err(VaultError::NotFound(_))));
}

#[test]
fn errors_reach_the_ui_with_a_kind() {
    let err = VaultError::AlreadyExists("Plan.md".into());
    let json = serde_json::to_value(&err).unwrap();
    assert_eq!(json["kind"], "alreadyExists");
    assert_eq!(json["message"], "already exists: Plan.md");
}
