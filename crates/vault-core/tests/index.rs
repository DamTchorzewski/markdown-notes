//! The search index on a temporary vault: sync, search with filters, backlinks, tags, graph and link rewrite.

use std::fs;

use vault_core::index::{MATCH_END, MATCH_START};
use vault_core::{Index, SearchQuery, Vault, links};

fn vault() -> (tempfile::TempDir, Vault, Index) {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("Projects")).unwrap();
    fs::create_dir_all(dir.path().join(".trash")).unwrap();
    fs::write(
        dir.path().join("Home.md"),
        "---\ntags: [start]\n---\n# Home\n\nSee [[Plan]] and [[Projects/Plan#Goals|goals]].\nThe Plan is good. #work/urgent\n",
    )
    .unwrap();
    fs::write(
        dir.path().join("Projects/Plan.md"),
        "---\naliases: [Roadmap]\n---\n# Plan\n## Goals\nŻółw jest wolny. #work\n",
    )
    .unwrap();
    fs::write(
        dir.path().join("Ideas.md"),
        "Some ideas for the [[Roadmap]].\nNothing about the plan here.\n",
    )
    .unwrap();
    fs::write(dir.path().join(".trash/Gone.md"), "plan").unwrap();
    let vault = Vault::open(dir.path()).unwrap();
    let mut index = Index::in_memory().unwrap();
    index.sync(&vault).unwrap();
    (dir, vault, index)
}

fn query(text: &str) -> SearchQuery {
    SearchQuery {
        text: text.into(),
        ..SearchQuery::default()
    }
}

#[test]
fn sync_indexes_notes_and_skips_hidden_folders() {
    let (dir, vault, mut index) = vault();
    assert_eq!(index.len().unwrap(), 3);
    assert!(index.sync(&vault).unwrap().is_empty(), "nothing changed");

    fs::remove_file(dir.path().join("Ideas.md")).unwrap();
    fs::write(dir.path().join("New.md"), "fresh text").unwrap();
    let report = index.sync(&vault).unwrap();
    assert_eq!(report.removed, ["Ideas.md"]);
    assert_eq!(report.indexed, ["New.md"]);
}

#[test]
fn search_ranks_titles_highlights_and_ignores_diacritics() {
    let (_dir, _vault, index) = vault();
    let hits = index.search(&query("plan")).unwrap();
    assert_eq!(hits[0].path, "Projects/Plan.md", "{hits:?}");
    assert!(hits.iter().all(|h| h.path != ".trash/Gone.md"));

    let hits = index.search(&query("zolw")).unwrap();
    assert_eq!(hits.len(), 1);
    assert!(
        hits[0].snippet.contains(&format!("{MATCH_START}Żółw{MATCH_END}")),
        "{}",
        hits[0].snippet
    );

    assert!(
        index.search(&query("\"broken ( query* -")).is_ok(),
        "typed syntax never fails"
    );
}

#[test]
fn search_filters_by_tag_folder_and_date() {
    let (_dir, _vault, index) = vault();
    let paths = |q: SearchQuery| {
        index
            .search(&q)
            .unwrap()
            .into_iter()
            .map(|h| h.path)
            .collect::<Vec<_>>()
    };
    let mut tagged = paths(query("tag:work"));
    tagged.sort();
    assert_eq!(
        tagged,
        ["Home.md", "Projects/Plan.md"],
        "a parent tag matches nested tags"
    );
    assert_eq!(paths(query("#work/urgent")), ["Home.md"]);
    assert_eq!(paths(query("plan path:Projects")), ["Projects/Plan.md"]);
    let none: Vec<String> = Vec::new();
    assert_eq!(
        paths(SearchQuery {
            modified_after: Some(i64::MAX),
            ..query("")
        }),
        none
    );
    assert_eq!(
        paths(SearchQuery {
            modified_before: Some(i64::MAX),
            ..query("")
        })
        .len(),
        3
    );
}

#[test]
fn links_resolve_by_path_name_and_alias() {
    let (_dir, _vault, index) = vault();
    assert_eq!(index.resolve("Plan").unwrap().as_deref(), Some("Projects/Plan.md"));
    assert_eq!(
        index.resolve("projects/plan.md").unwrap().as_deref(),
        Some("Projects/Plan.md")
    );
    assert_eq!(index.resolve("Roadmap").unwrap().as_deref(), Some("Projects/Plan.md"));
    assert_eq!(index.resolve("Nowhere").unwrap(), None);
}

#[test]
fn backlinks_and_unlinked_mentions() {
    let (_dir, vault, index) = vault();
    let backlinks = index.backlinks(&vault, "Projects/Plan.md").unwrap();
    let sources: Vec<&str> = backlinks.iter().map(|b| b.path.as_str()).collect();
    assert_eq!(sources, ["Home.md", "Ideas.md"]);
    assert!(backlinks[0].context.contains("[[Plan]]"));

    let mentions = index.unlinked_mentions(&vault, "Home.md").unwrap();
    assert_eq!(mentions.len(), 0);
    fs::write(vault.root().join("Other.md"), "Back to home later.\n").unwrap();
    let mut index = index;
    index.sync(&vault).unwrap();
    let mentions = index.unlinked_mentions(&vault, "Home.md").unwrap();
    assert_eq!(
        mentions.iter().map(|m| m.path.as_str()).collect::<Vec<_>>(),
        ["Other.md"]
    );
}

#[test]
fn tags_count_parents_and_headings_make_the_outline() {
    let (_dir, _vault, index) = vault();
    let tags: Vec<(String, u32)> = index.tags().unwrap().into_iter().map(|t| (t.tag, t.count)).collect();
    assert_eq!(
        tags,
        [("start".into(), 1), ("work".into(), 2), ("work/urgent".into(), 1)]
    );
    let outline: Vec<(u8, String)> = index
        .headings("Projects/Plan.md")
        .unwrap()
        .into_iter()
        .map(|h| (h.level, h.text))
        .collect();
    assert_eq!(outline, [(1, "Plan".into()), (2, "Goals".into())]);
}

#[test]
fn the_graph_has_resolved_edges_only() {
    let (_dir, _vault, index) = vault();
    let graph = index.graph().unwrap();
    assert_eq!(graph.nodes.len(), 3);
    assert_eq!(graph.edges.len(), 2);
    let plan = graph.nodes.iter().find(|n| n.path == "Projects/Plan.md").unwrap();
    assert_eq!(plan.links_in, 2);
}

#[test]
fn renaming_a_note_rewrites_the_links_to_it() {
    let (_dir, vault, mut index) = vault();
    let plan = links::plan_move(&vault, &index, "Projects/Plan.md").unwrap();
    let to = vault.rename("Projects/Plan.md", "Roadmap 2027").unwrap();
    let changed = links::apply_move(&vault, &mut index, &plan, "Projects/Plan.md", &to).unwrap();
    assert_eq!(changed, ["Home.md"]);
    let home = vault.read_note("Home.md").unwrap();
    assert!(
        home.contains("See [[Roadmap 2027]] and [[Projects/Roadmap 2027#Goals|goals]]."),
        "{home}"
    );
    assert_eq!(
        vault.read_note("Ideas.md").unwrap().lines().next(),
        Some("Some ideas for the [[Roadmap]].")
    );
    assert_eq!(index.backlinks(&vault, &to).unwrap().len(), 2);
}

#[test]
fn moving_a_folder_rewrites_path_links() {
    let (_dir, vault, mut index) = vault();
    vault.create_folder("", "Work").unwrap();
    let plan = links::plan_move(&vault, &index, "Projects").unwrap();
    let to = vault.move_entry("Projects", "Work").unwrap();
    links::apply_move(&vault, &mut index, &plan, "Projects", &to).unwrap();
    let home = vault.read_note("Home.md").unwrap();
    assert!(
        home.contains("[[Plan]] and [[Work/Projects/Plan#Goals|goals]]"),
        "{home}"
    );
    assert_eq!(index.resolve("Plan").unwrap().as_deref(), Some("Work/Projects/Plan.md"));
}

#[test]
fn an_index_file_survives_reopening() {
    let (dir, vault, _) = vault();
    let file = dir.path().join(".cache/index.sqlite");
    {
        let mut index = Index::open(&file).unwrap();
        assert_eq!(index.sync(&vault).unwrap().indexed.len(), 3);
    }
    let mut index = Index::open(&file).unwrap();
    assert!(index.sync(&vault).unwrap().is_empty());
}
