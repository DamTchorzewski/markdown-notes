// An in-memory stand-in for the Rust commands (src-tauri/src/commands.rs), used in a plain browser: `pnpm dev` and
// the Playwright tests. main.tsx loads it only outside Tauri, so the desktop app never runs it. It follows the rules
// of crates/vault-core closely enough for the UI; the real rules are tested in Rust.
import { mockIPC } from "@tauri-apps/api/mocks";

import type { AppInfo, EntryKind, Settings, TreeNode, VaultError, VaultErrorKind, VaultInfo } from "../lib/ipc";
import { isWithin, join, nameOf, parentOf } from "../lib/paths";

export const DEMO_VAULT = "/demo/Notes";

const SEED: Record<string, string | null> = {
  "Welcome.md": "# Welcome\n\nThis is a demo vault that lives in memory.\n",
  Projects: null,
  "Projects/Plan.md": "# Plan\n\n- [ ] Write the first note\n",
  "Projects/Archive": null,
};

/** Rejects the way the Rust commands do: with a plain `{ kind, message }` object. */
const fail = (kind: VaultErrorKind, detail: string): never => {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- the IPC rejects with the serialised VaultError
  throw { kind, message: detail } satisfies VaultError;
};

const INVALID = /[/\\:*?"<>|]/;

function validate(name: string): void {
  if (!name || name !== name.trim() || name.startsWith(".") || name.endsWith(".") || INVALID.test(name)) {
    fail("invalidName", name);
  }
}

const isNote = (name: string) => /\.md$/i.test(name);
const noteFile = (title: string) => (isNote(title) ? title : `${title}.md`);

export function createFakeBackend() {
  /** path → note text, or null for a folder. */
  const entries = new Map<string, string | null>(Object.entries(SEED));
  const settings: Settings = { recentVaults: [], lastVault: null };
  let open = false;

  const requireVault = () => {
    if (!open) fail("notFound", "no vault is open");
  };
  const requireFolder = (path: string) => {
    if (path === "") return;
    if (!entries.has(path)) fail("notFound", path);
    if (entries.get(path) !== null) fail("notAFolder", path);
  };
  const requireExisting = (path: string) => {
    if (!path || !entries.has(path)) fail("notFound", path);
  };
  const freeName = (folder: string, stem: string, ext: string) => {
    let name = `${stem}${ext}`;
    for (let n = 1; entries.has(join(folder, name)); n++) name = `${stem} ${n}${ext}`;
    return name;
  };
  const moveTree = (from: string, to: string) => {
    for (const [path, value] of [...entries]) {
      if (isWithin(path, from)) {
        entries.delete(path);
        entries.set(to + path.slice(from.length), value);
      }
    }
  };
  const tree = (folder: string): TreeNode[] =>
    [...entries]
      .filter(([path]) => parentOf(path) === folder && !nameOf(path).startsWith("."))
      .map(([path, value]): TreeNode => {
        const kind: EntryKind = value === null ? "folder" : isNote(path) ? "note" : "file";
        return kind === "folder"
          ? { name: nameOf(path), path, kind, children: tree(path) }
          : { name: nameOf(path), path, kind };
      })
      .sort(
        (a, b) =>
          Number(a.kind !== "folder") - Number(b.kind !== "folder") ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
      );

  return {
    app_info: (): AppInfo => ({ name: "Markdown Notes", version: "0.1.0", coreVersion: "0.1.0" }),
    get_settings: (): Settings => ({ ...settings }),
    choose_vault_folder: () => DEMO_VAULT,
    open_vault: ({ path }: { path: string }): VaultInfo => {
      if (path !== DEMO_VAULT) {
        settings.recentVaults = settings.recentVaults.filter((v) => v !== path);
        return fail("notFound", path);
      }
      open = true;
      settings.recentVaults = [path, ...settings.recentVaults.filter((v) => v !== path)].slice(0, 10);
      settings.lastVault = path;
      return { name: nameOf(path), path };
    },
    close_vault: () => {
      open = false;
      settings.lastVault = null;
      return null;
    },
    forget_vault: ({ path }: { path: string }): Settings => {
      settings.recentVaults = settings.recentVaults.filter((v) => v !== path);
      if (settings.lastVault === path) settings.lastVault = null;
      return { ...settings };
    },
    vault_tree: (): TreeNode => {
      requireVault();
      return { name: nameOf(DEMO_VAULT), path: "", kind: "folder", children: tree("") };
    },
    read_note: ({ path }: { path: string }): string => {
      requireVault();
      if (!isNote(path)) fail("notANote", path);
      const text = entries.get(path);
      return typeof text === "string" ? text : fail("notFound", path);
    },
    write_note: ({ path, content }: { path: string; content: string }) => {
      requireVault();
      if (!isNote(path)) fail("notANote", path);
      requireFolder(parentOf(path));
      entries.set(path, content);
      return null;
    },
    create_note: ({ folder, title }: { folder: string; title: string | null }): string => {
      requireVault();
      requireFolder(folder);
      if (title !== null) validate(title);
      const name = title === null ? freeName(folder, "Untitled", ".md") : noteFile(title);
      if (entries.has(join(folder, name))) fail("alreadyExists", name);
      entries.set(join(folder, name), "");
      return join(folder, name);
    },
    create_folder: ({ parent, name }: { parent: string; name: string }): string => {
      requireVault();
      validate(name);
      requireFolder(parent);
      if (entries.has(join(parent, name))) fail("alreadyExists", name);
      entries.set(join(parent, name), null);
      return join(parent, name);
    },
    rename_entry: ({ path, newName }: { path: string; newName: string }): string => {
      requireVault();
      validate(newName);
      requireExisting(path);
      const name = entries.get(path) !== null && isNote(path) ? noteFile(newName) : newName;
      const to = join(parentOf(path), name);
      if (entries.has(to) && to.toLowerCase() !== path.toLowerCase()) fail("alreadyExists", name);
      moveTree(path, to);
      return to;
    },
    move_entry: ({ path, folder }: { path: string; folder: string }): string => {
      requireVault();
      requireExisting(path);
      requireFolder(folder);
      if (entries.get(path) === null && isWithin(folder, path)) fail("intoItself", path);
      const to = join(folder, nameOf(path));
      if (entries.has(to)) fail("alreadyExists", nameOf(path));
      moveTree(path, to);
      return to;
    },
    trash_entry: ({ path }: { path: string }): string => {
      requireVault();
      requireExisting(path);
      const name = nameOf(path);
      const dot = name.lastIndexOf(".");
      const isFile = entries.get(path) !== null;
      const [stem, ext] = isFile && dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
      if (!entries.has(".trash")) entries.set(".trash", null);
      const to = join(".trash", freeName(".trash", stem, ext));
      moveTree(path, to);
      return to;
    },
  };
}

export function installFakeBackend(): void {
  (window as unknown as Record<string, unknown>).__MARKDOWN_NOTES_FAKE__ = true;
  const backend = createFakeBackend() as Record<string, (args: never) => unknown>;
  mockIPC((command, args) => {
    const handler = backend[command];
    if (!handler) throw new Error(`fake backend: unknown command ${command}`);
    return handler(args as never);
  });
}
