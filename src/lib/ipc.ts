// Typed wrappers around the Rust commands (src-tauri/src/commands.rs). The UI calls Rust only through here; every
// command also has a twin in src/dev/fake-backend.ts.
import { invoke } from "@tauri-apps/api/core";

export interface AppInfo {
  name: string;
  version: string;
  coreVersion: string;
}

export interface Settings {
  recentVaults: string[];
  lastVault: string | null;
}

export interface VaultInfo {
  name: string;
  path: string;
}

export type EntryKind = "folder" | "note" | "file";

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
export const forgetVault = (path: string) => invoke<Settings>("forget_vault", { path });
export const vaultTree = () => invoke<TreeNode>("vault_tree");
export const readNote = (path: string) => invoke<string>("read_note", { path });
export const writeNote = (path: string, content: string) => invoke<null>("write_note", { path, content });
export const createNote = (folder: string, title: string | null) => invoke<string>("create_note", { folder, title });
export const createFolder = (parent: string, name: string) => invoke<string>("create_folder", { parent, name });
export const renameEntry = (path: string, newName: string) => invoke<string>("rename_entry", { path, newName });
export const moveEntry = (path: string, folder: string) => invoke<string>("move_entry", { path, folder });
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
