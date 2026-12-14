//! The core of Markdown Notes, with no Tauri dependency (docs/adr/0001-tauri-react-rust-core.md).
//!
//! Everything that touches the vault lives here so it can be tested on any OS without a window.

mod error;
pub mod index;
pub mod links;
pub mod markdown;
pub mod names;
pub mod settings;
mod vault;

pub use error::{Result, VaultError};
pub use index::{Index, SearchQuery};
pub use settings::Settings;
pub use vault::{EntryKind, NoteFile, TRASH_FOLDER, TreeNode, UNTITLED, Vault};

/// The version of this crate, shown in the app's About box next to the app version.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_semver() {
        let parts: Vec<&str> = VERSION.split('.').collect();
        assert_eq!(parts.len(), 3);
        assert!(parts.iter().all(|p| p.parse::<u32>().is_ok()));
    }
}
