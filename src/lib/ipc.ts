// Typed wrappers around the Rust commands (src-tauri/src/commands.rs). The UI calls Rust only through here; every
// command also has a twin in src/dev/fake-backend.ts.
import { invoke } from "@tauri-apps/api/core";

export interface AppInfo {
  name: string;
  version: string;
  coreVersion: string;
}

export interface VaultPrefs {
  favourites: string[];
  dailyFolder: string;
  /** Tokens: YYYY, YY, MM, DD, HH, mm. */
  dailyFormat: string;
  dailyTemplate: string | null;
  templatesFolder: string;
  inbox: string;
  /** The Git remote the vault syncs with; null turns sync off. */
  syncRemote: string | null;
  syncBranch: string;
}

export interface AppPrefs {
  editorMode: string;
  /** 0 turns auto-lock off. */
  autoLockMinutes: number;
  /** Lock when the computer sleeps or the screen locks. */
  lockOnSleep: boolean;
  quickCaptureShortcut: string;
  checkUpdates: boolean;
  /** Local semantic search through Ollama; off by default. */
  semanticEnabled: boolean;
  semanticModel: string;
  ollamaPort: number;
}

export interface Settings {
  recentVaults: string[];
  lastVault: string | null;
  vaults?: Record<string, VaultPrefs>;
  app: AppPrefs;
}

export interface VaultInfo {
  name: string;
  path: string;
  /** The whole vault is encrypted (it has a vault key). */
  encrypted: boolean;
}

export type EntryKind = "folder" | "note" | "encrypted" | "file";

export interface TreeNode {
  name: string;
  /** Relative to the vault root, `/`-separated; empty for the root. */
  path: string;
  kind: EntryKind;
  children?: TreeNode[];
}

export const ERROR_KINDS = [
  "notFound",
  "outsideVault",
  "invalidName",
  "alreadyExists",
  "notAFolder",
  "notANote",
  "intoItself",
  "io",
  "settings",
  "index",
  "crypto",
  "wrongPassphrase",
  "locked",
  "sync",
  "semantic",
] as const;
export type VaultErrorKind = (typeof ERROR_KINDS)[number];

export interface VaultError {
  kind: VaultErrorKind;
  message: string;
}

export function isVaultError(value: unknown): value is VaultError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "message" in value &&
    ERROR_KINDS.includes((value as { kind: VaultErrorKind }).kind)
  );
}

export const appInfo = () => invoke<AppInfo>("app_info");
export const getSettings = () => invoke<Settings>("get_settings");
export const chooseVaultFolder = () => invoke<string | null>("choose_vault_folder");
export const openVault = (path: string) => invoke<VaultInfo>("open_vault", { path });
export const closeVault = () => invoke<null>("close_vault");
/** Opens the vault in a window of its own (or brings that window to the front). */
export const openVaultWindow = (path: string) => invoke<null>("open_vault_window", { path });
export const forgetVault = (path: string) => invoke<Settings>("forget_vault", { path });
export const vaultTree = () => invoke<TreeNode>("vault_tree");
export const readNote = (path: string) => invoke<string>("read_note", { path });
export const writeNote = (path: string, content: string) => invoke<null>("write_note", { path, content });
export const createNote = (folder: string, title: string | null) => invoke<string>("create_note", { folder, title });
export const createFolder = (parent: string, name: string) => invoke<string>("create_folder", { parent, name });
/** Where an entry is after a rename or move; `waiting` locked notes get their links updated when unlocked. */
export interface MovedEntry {
  path: string;
  waiting: number;
}
export const renameEntry = (path: string, newName: string) => invoke<MovedEntry>("rename_entry", { path, newName });
export const moveEntry = (path: string, folder: string) => invoke<MovedEntry>("move_entry", { path, folder });
export const trashEntry = (path: string) => invoke<string>("trash_entry", { path });

// Index, search and links (M2).

export interface SearchQuery {
  text: string;
  tags?: string[];
  folder?: string | null;
  modifiedAfter?: number | null;
  modifiedBefore?: number | null;
  limit?: number;
}

/** Marks around the matched words of a snippet (crates/vault-core/src/index.rs `MATCH_START` / `MATCH_END`). */
export const MATCH_START = "\u0002";
export const MATCH_END = "\u0003";

export interface SearchHit {
  path: string;
  title: string;
  snippet: string;
  modifiedMs: number;
  score: number;
}

export interface NoteSummary {
  path: string;
  title: string;
  aliases: string[];
  modifiedMs: number;
  words: number;
}

export interface Backlink {
  path: string;
  title: string;
  line: number;
  context: string;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface Heading {
  level: number;
  text: string;
  line: number;
}

export interface Graph {
  nodes: { path: string; title: string; linksIn: number }[];
  edges: { source: string; target: string }[];
}

export const search = (query: SearchQuery) => invoke<SearchHit[]>("search", { query });
export const listNotes = () => invoke<NoteSummary[]>("list_notes");
export const resolveLink = (target: string) => invoke<string | null>("resolve_link", { target });
export const backlinks = (path: string) => invoke<Backlink[]>("backlinks", { path });
export const unlinkedMentions = (path: string) => invoke<Backlink[]>("unlinked_mentions", { path });
export const listTags = () => invoke<TagCount[]>("list_tags");
export const noteHeadings = (path: string) => invoke<Heading[]>("note_headings", { path });
export const linkGraph = () => invoke<Graph>("link_graph");
export const rebuildIndex = () => invoke<number>("rebuild_index");

/** The event the file watcher sends with the vault paths that changed outside the app. */
export const VAULT_CHANGED = "vault://changed";

// Attachments (M3 preview, M5 paste and drop).

/** A file the note embeds, as a `data:` URL, or null when it is not in the vault. */
export const readAttachment = (note: string, target: string) =>
  invoke<string | null>("read_attachment", { note, target });

// Templates (M3 slash commands, M4 daily notes).

/** The local date and time the Rust side puts into `{{date}}` and `{{time}}`. */
export interface Now {
  date: string;
  time: string;
}

export function now(at: Date = new Date()): Now {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
  };
}

export const listTemplates = () => invoke<string[]>("list_templates");
export const applyTemplate = (template: string, title: string) =>
  invoke<string>("apply_template", { template, title, now: now() });
export const createFromTemplate = (folder: string, title: string, template: string | null) =>
  invoke<string>("create_from_template", { folder, title, template, now: now() });
export const openDailyNote = () => invoke<string>("open_daily_note", { now: now() });
/** Appends the text to the inbox note of the last vault and returns the inbox path. */
export const quickCapture = (text: string) => invoke<string>("quick_capture", { text, now: now() });

// Trash (M4).

export interface TrashEntry {
  /** The name inside `.trash/`. */
  name: string;
  /** Where it was before, when known. */
  from: string | null;
  deletedMs: number;
  isFolder: boolean;
}

export const listTrash = () => invoke<TrashEntry[]>("list_trash");
export const restoreTrash = (name: string) => invoke<string>("restore_trash", { name });
/** Deletes one entry for good, or the whole trash when `name` is null; returns how many went. */
export const emptyTrash = (name: string | null) => invoke<number>("empty_trash", { name });

// Preferences and favourites (M4).

export const vaultPrefs = () => invoke<VaultPrefs>("vault_prefs");
export const setVaultPrefs = (prefs: VaultPrefs) => invoke<null>("set_vault_prefs", { prefs });
export const setAppPrefs = (prefs: AppPrefs) => invoke<Settings>("set_app_prefs", { prefs });
export const toggleFavourite = (path: string) => invoke<VaultPrefs>("toggle_favourite", { path });

// Version history (M4).

export interface Snapshot {
  takenMs: number;
  size: number;
}

export const listSnapshots = (path: string) => invoke<Snapshot[]>("list_snapshots", { path });
export const readSnapshot = (path: string, takenMs: number) => invoke<string>("read_snapshot", { path, takenMs });

// Media, export and backup (M5).

export interface SavedAttachment {
  path: string;
  markdown: string;
}

export const saveAttachment = (note: string, name: string, dataBase64: string) =>
  invoke<SavedAttachment>("save_attachment", { note, name, dataBase64 });
/** Asks where to save and writes the text there; null when the user cancels. */
export const exportFile = (name: string, extension: string, content: string) =>
  invoke<string | null>("export_file", { name, extension, content });
/** Asks where to save a note as `.md` and copies its embedded files next to it; [path, files] or null. */
export const exportMarkdown = (note: string, name: string, content: string) =>
  invoke<[string, number] | null>("export_markdown", { note, name, content });
export const printWindow = () => invoke<null>("print_window");
/** Asks for a .zip path and backs the vault up; [path, files] or null when cancelled. */
export const backupVault = (includeHidden: boolean) =>
  invoke<[string, number] | null>("backup_vault", { includeHidden });
export const importZip = (folder: string) => invoke<number | null>("import_zip", { folder });

// Encryption (M6).

export interface LockState {
  hasVaultKey: boolean;
  unlocked: boolean;
}

export const lockState = () => invoke<LockState>("lock_state");
export const unlockNote = (path: string, passphrase: string) => invoke<string>("unlock_note", { path, passphrase });
export const unlockVault = (passphrase: string) => invoke<null>("unlock_vault", { passphrase });
export const lockNow = () => invoke<null>("lock_now");
/** Encrypts a note with its own passphrase, or with the vault key when `passphrase` is null; returns the new path. */
export const encryptNote = (path: string, passphrase: string | null) =>
  invoke<string>("encrypt_note", { path, passphrase });
export const decryptNote = (path: string) => invoke<string>("decrypt_note", { path });
export const encryptVault = (passphrase: string) => invoke<number>("encrypt_vault", { passphrase });

/** The event the auto-lock sends when it locked the vault of this window. */
export const VAULT_LOCKED = "vault://locked";

// Updates (M7).

export interface UpdateInfo {
  version: string;
  notes: string | null;
}

export const checkUpdate = () => invoke<UpdateInfo | null>("check_update");
export const installUpdate = () => invoke<null>("install_update");

// Encrypted Git sync (M9).

export interface SyncStatus {
  remote: string | null;
  branch: string;
  /** The sync passphrase was given in this session. */
  unlocked: boolean;
  gitAvailable: boolean;
  lastSync: number | null;
}

export interface SyncReport {
  pulled: number;
  pushed: number;
  conflicts: string[];
  skipped: string[];
}

export const syncStatus = () => invoke<SyncStatus>("sync_status");
export const syncConfigure = (remote: string | null, branch: string) =>
  invoke<SyncStatus>("sync_configure", { remote, branch });
export const syncUnlock = (passphrase: string) => invoke<SyncStatus>("sync_unlock", { passphrase });
export const syncNow = () => invoke<SyncReport>("sync_now", { date: now().date });

// Local semantic search (M10).

export interface OllamaStatus {
  running: boolean;
  models: string[];
  hasModel: boolean;
}

export interface SemanticStatus {
  enabled: boolean;
  model: string;
  ollama: OllamaStatus;
  notes: number;
  total: number;
  encryptedVault: boolean;
}

export interface SemanticHit {
  path: string;
  passage: string;
  score: number;
}

export interface SemanticUpdate {
  embedded: number;
  removed: number;
  notes: number;
}

/** Progress of a semantic update: `[done, total]`. */
export const SEMANTIC_PROGRESS = "semantic://progress";

export const semanticStatus = () => invoke<SemanticStatus>("semantic_status");
export const semanticUpdate = () => invoke<SemanticUpdate>("semantic_update");
export const semanticSearch = (query: string, limit = 10) => invoke<SemanticHit[]>("semantic_search", { query, limit });
export const semanticClear = () => invoke<null>("semantic_clear");
