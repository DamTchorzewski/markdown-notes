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
