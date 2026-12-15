use serde::Serialize;

/// Everything that can go wrong in a vault operation. The `kind` reaches the UI, which shows a translated message.
#[derive(Debug, thiserror::Error)]
pub enum VaultError {
    #[error("not found: {0}")]
    NotFound(String),
    #[error("the path leaves the vault: {0}")]
    OutsideVault(String),
    #[error("invalid name: {0}")]
    InvalidName(String),
    #[error("already exists: {0}")]
    AlreadyExists(String),
    #[error("not a folder: {0}")]
    NotAFolder(String),
    #[error("not a note: {0}")]
    NotANote(String),
    #[error("a folder cannot be moved into itself: {0}")]
    IntoItself(String),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("invalid settings file: {0}")]
    Settings(#[from] serde_json::Error),
    #[error("search index: {0}")]
    Index(String),
    #[error("encryption: {0}")]
    Crypto(String),
    #[error("wrong passphrase")]
    WrongPassphrase,
    #[error("the vault is locked")]
    Locked,
    #[error("sync: {0}")]
    Sync(String),
    #[error("semantic search: {0}")]
    Semantic(String),
}

impl VaultError {
    /// A stable, machine-readable name for the UI (`src/lib/ipc.ts` → `VaultErrorKind`).
    pub fn kind(&self) -> &'static str {
        match self {
            Self::NotFound(_) => "notFound",
            Self::OutsideVault(_) => "outsideVault",
            Self::InvalidName(_) => "invalidName",
            Self::AlreadyExists(_) => "alreadyExists",
            Self::NotAFolder(_) => "notAFolder",
            Self::NotANote(_) => "notANote",
            Self::IntoItself(_) => "intoItself",
            Self::Io(_) => "io",
            Self::Settings(_) => "settings",
            Self::Index(_) => "index",
            Self::Crypto(_) => "crypto",
            Self::WrongPassphrase => "wrongPassphrase",
            Self::Locked => "locked",
            Self::Sync(_) => "sync",
            Self::Semantic(_) => "semantic",
        }
    }
}

/// The error as the UI receives it: `{ "kind": "alreadyExists", "message": "already exists: Ideas.md" }`.
impl Serialize for VaultError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("VaultError", 2)?;
        state.serialize_field("kind", self.kind())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

pub type Result<T> = std::result::Result<T, VaultError>;
