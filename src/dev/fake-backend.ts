// An in-memory stand-in for the Rust commands (src-tauri/src/commands.rs), used in a plain browser: `pnpm dev` and
// the Playwright tests. main.tsx loads it only outside Tauri, so the desktop app never runs it. It follows the rules
// of crates/vault-core closely enough for the UI; the real rules are tested in Rust.
import { mockIPC } from "@tauri-apps/api/mocks";

import {
  MATCH_END,
  MATCH_START,
  type AppInfo,
  type Backlink,
  type EntryKind,
  type Graph,
  type MovedEntry,
  type NoteSummary,
  type SearchHit,
  type SearchQuery,
  type AppPrefs,
  type Settings,
  type Snapshot,
  type TagCount,
  type TrashEntry,
  type VaultPrefs,
  type TreeNode,
  type VaultError,
  type VaultErrorKind,
  type VaultInfo,
} from "../lib/ipc";
import { linkKey, parseAliases, parseHeadings, parseLinks, parseTags, splitFrontMatter } from "../lib/markdown";
import { isWithin, join, nameOf, noteTitle, parentOf } from "../lib/paths";

export const DEMO_VAULT = "/demo/Notes";

const SEED: Record<string, string | null> = {
  "Welcome.md": "# Welcome\n\nThis is a demo vault that lives in memory. Start with the [[Plan]].\n\n#demo\n",
  Projects: null,
  "Projects/Plan.md":
    "---\ntags: [work]\n---\n# Plan\n\n## Goals\n\n- [ ] Write the first note\n- [ ] Say welcome back\n\n## Doing\n\n## Done\n\n- [x] Open the demo vault\n",
  "Projects/Archive": null,
};

/** Folds case and accents the way the FTS5 `unicode61 remove_diacritics 2` tokenizer does (plus `ł`). */
const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l").replace(/Ł/g, "L").toLowerCase();

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Rewrites `[[old]]` links (keeping `#heading` and `|alias`) the way crates/vault-core/src/links.rs does. */
function rewriteLinks(text: string, oldKey: string, newPath: string): string {
  const newStem = newPath.replace(/\.md$/i, "");
  return text.replace(/\[\[([^\]|#]+)([^\]]*)\]\]/g, (all, target: string, tail: string) =>
    linkKey(target) === oldKey ? `[[${target.includes("/") ? newStem : noteTitle(newPath)}${tail}]]` : all,
  );
}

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
const isEncrypted = (name: string) => /\.md\.age$/i.test(name);

type Now = { date: string; time: string };
const fillTemplate = (text: string, title: string, now: Now) =>
  text.replaceAll("{{title}}", title).replaceAll("{{date}}", now.date).replaceAll("{{time}}", now.time);

const DEFAULT_PREFS: VaultPrefs = {
  favourites: [],
  dailyFolder: "Daily",
  dailyFormat: "YYYY-MM-DD",
  dailyTemplate: null,
  templatesFolder: "Templates",
  inbox: "Inbox.md",
  syncRemote: null,
  syncBranch: "main",
};

const formatMoment = (format: string, now: Now) => {
  const [year = "", month = "", day = ""] = now.date.split("-");
  const [hour = "", minute = ""] = now.time.split(":");
  return format
    .replace("YYYY", year)
    .replace("YY", year.slice(2))
    .replace("MM", month)
    .replace("DD", day)
    .replace("HH", hour)
    .replace("mm", minute);
};
const noteFile = (title: string) => (isNote(title) ? title : `${title}.md`);

export function createFakeBackend() {
  /** path → note text, or null for a folder. */
  const entries = new Map<string, string | null>(Object.entries(SEED));
  const settings: Settings = {
    recentVaults: [],
    lastVault: null,
    app: {
      editorMode: "live",
      autoLockMinutes: 10,
      lockOnSleep: true,
      quickCaptureShortcut: "CommandOrControl+Shift+N",
      checkUpdates: false,
      semanticEnabled: false,
      semanticModel: "nomic-embed-text",
      ollamaPort: 11434,
    },
  };
  /** The fake sync: whether the passphrase was given, and the last sync time. */
  const syncState = { unlocked: false, lastSync: null as number | null, pushed: false };
  let prefs: VaultPrefs = { ...DEFAULT_PREFS };
  /** Where trashed entries came from (`.trash/<name>` → path). */
  const trashFrom = new Map<string, { from: string; deletedMs: number }>();
  /** Earlier versions per note, newest first. */
  const snapshots = new Map<string, { takenMs: number; text: string }[]>();
  /** Encrypted notes: the passphrase (or null for the vault key) and the text. */
  const sealed = new Map<string, { passphrase: string | null; text: string }>();
  const unlocked = new Set<string>();
  let vaultPassphrase: string | null = null;
  let vaultUnlocked = false;
  const modified = new Map<string, number>();
  let clock = Date.UTC(2026, 11, 14);
  const touch = (path: string) => modified.set(path, (clock += 60_000));
  for (const path of entries.keys()) touch(path);
  let open = false;

  const syncStatusOf = () => ({
    remote: prefs.syncRemote,
    branch: prefs.syncBranch,
    unlocked: syncState.unlocked,
    gitAvailable: true,
    lastSync: syncState.lastSync,
  });

  const notes = () =>
    [...entries]
      .filter((e): e is [string, string] => typeof e[1] === "string" && isNote(e[0]) && !e[0].startsWith("."))
      .sort(([a], [b]) => a.localeCompare(b));
  const resolve = (target: string): string | null => {
    const key = linkKey(target);
    const all = notes();
    const byPath = all.find(([path]) => linkKey(path) === key);
    if (byPath) return byPath[0];
    const name = key.slice(key.lastIndexOf("/") + 1);
    const byName = all
      .filter(([path]) => noteTitle(path).toLowerCase() === name)
      .sort(([a], [b]) => a.length - b.length)[0];
    if (byName) return byName[0];
    return all.find(([, text]) => parseAliases(text).some((a) => linkKey(a) === key))?.[0] ?? null;
  };
  const backlinksOf = (target: string): Backlink[] =>
    notes().flatMap(([path, text]) =>
      path === target
        ? []
        : parseLinks(text)
            .filter((link) => resolve(link.target) === target)
            .map((link) => ({
              path,
              title: noteTitle(path),
              line: link.line,
              context: (text.split("\n")[link.line - 1] ?? "").trim(),
            })),
    );
  const relinkAfterMove = (from: string, to: string) => {
    const moved = notes()
      .map(([path]) => path)
      .filter((path) => isWithin(path, from));
    const plan = moved.map((path) => ({ path, sources: backlinksOf(path).map((b) => b.path) }));
    return () => {
      for (const { path, sources } of plan) {
        const target = to + path.slice(from.length);
        for (const source of new Set(sources)) {
          const at = isWithin(source, from) ? to + source.slice(from.length) : source;
          const text = entries.get(at);
          if (typeof text !== "string") continue;
          let next = rewriteLinks(text, linkKey(path), target);
          next = rewriteLinks(next, noteTitle(path).toLowerCase(), target);
          if (next !== text) {
            entries.set(at, next);
            touch(at);
          }
        }
      }
    };
  };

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
        const kind: EntryKind =
          value === null ? "folder" : isNote(path) ? "note" : isEncrypted(path) ? "encrypted" : "file";
        return kind === "folder"
          ? { name: nameOf(path), path, kind, children: tree(path) }
          : { name: nameOf(path), path, kind };
      })
      .sort(
        (a, b) =>
          Number(a.kind !== "folder") - Number(b.kind !== "folder") ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
      );

  const readSealed = (path: string): string => {
    const note = sealed.get(path) ?? fail("notFound", path);
    const open = note.passphrase === null ? vaultUnlocked : unlocked.has(path);
    return open ? note.text : fail("locked", path);
  };
  const checkPassphrase = (passphrase: string) => {
    if (passphrase.length < 8) fail("crypto", "the passphrase needs at least 8 characters");
  };
  const seal = (path: string, passphrase: string | null): string => {
    const text = entries.get(path);
    if (typeof text !== "string" || !isNote(path)) return fail("notANote", path);
    const to = `${path}.age`;
    entries.delete(path);
    entries.set(to, "age-encryption.org/v1");
    sealed.set(to, { passphrase, text });
    if (passphrase !== null) unlocked.add(to);
    touch(to);
    return to;
  };
  const vaultPrefsOf = () => ({ ...prefs, favourites: [...prefs.favourites] });

  return {
    app_info: (): AppInfo => ({ name: "Notewright", version: "0.1.0", coreVersion: "0.1.0" }),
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
      return { name: nameOf(path), path, encrypted: vaultPassphrase !== null };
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
      if (isEncrypted(path)) return readSealed(path);
      if (!isNote(path)) fail("notANote", path);
      const text = entries.get(path);
      return typeof text === "string" ? text : fail("notFound", path);
    },
    write_note: ({ path, content }: { path: string; content: string }) => {
      requireVault();
      if (isEncrypted(path)) {
        readSealed(path);
        const note = sealed.get(path);
        if (note) note.text = content;
        touch(path);
        return null;
      }
      if (!isNote(path)) fail("notANote", path);
      requireFolder(parentOf(path));
      const before = entries.get(path);
      if (typeof before === "string" && before !== content) {
        const list = snapshots.get(path) ?? [];
        const last = list[0];
        if (!last || clock - last.takenMs >= 300_000) snapshots.set(path, [{ takenMs: clock, text: before }, ...list]);
      }
      entries.set(path, content);
      touch(path);
      return null;
    },
    create_note: ({ folder, title }: { folder: string; title: string | null }): string => {
      requireVault();
      requireFolder(folder);
      if (title !== null) validate(title);
      const name = title === null ? freeName(folder, "Untitled", ".md") : noteFile(title);
      if (entries.has(join(folder, name))) fail("alreadyExists", name);
      entries.set(join(folder, name), "");
      touch(join(folder, name));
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
    rename_entry: ({ path, newName }: { path: string; newName: string }): MovedEntry => {
      requireVault();
      validate(newName);
      requireExisting(path);
      const name = entries.get(path) !== null && isNote(path) ? noteFile(newName) : newName;
      const to = join(parentOf(path), name);
      if (entries.has(to) && to.toLowerCase() !== path.toLowerCase()) fail("alreadyExists", name);
      const relink = relinkAfterMove(path, to);
      moveTree(path, to);
      relink();
      return { path: to, waiting: 0 };
    },
    move_entry: ({ path, folder }: { path: string; folder: string }): MovedEntry => {
      requireVault();
      requireExisting(path);
      requireFolder(folder);
      if (entries.get(path) === null && isWithin(folder, path)) fail("intoItself", path);
      const to = join(folder, nameOf(path));
      if (entries.has(to)) fail("alreadyExists", nameOf(path));
      const relink = relinkAfterMove(path, to);
      moveTree(path, to);
      relink();
      return { path: to, waiting: 0 };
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
      trashFrom.set(to, { from: path, deletedMs: (clock += 60_000) });
      return to;
    },
    search: ({ query }: { query: SearchQuery }): SearchHit[] => {
      requireVault();
      const words: string[] = [];
      const tags = [...(query.tags ?? [])].map((t) => t.replace(/^#/, "").toLowerCase());
      let folder = query.folder ?? null;
      for (const word of query.text.split(/\s+/).filter(Boolean)) {
        if (word.startsWith("tag:")) tags.push(word.slice(4).replace(/^#/, "").toLowerCase());
        else if (word.startsWith("#") && word.length > 1) tags.push(word.slice(1).toLowerCase());
        else if (word.startsWith("path:")) folder = word.slice(5).replace(/^\/+|\/+$/g, "");
        else words.push(fold(word.replace(/[^\p{L}\p{N}]/gu, "")));
      }
      const terms = words.filter(Boolean);
      const hits: SearchHit[] = [];
      for (const [path, text] of notes()) {
        const modifiedMs = modified.get(path) ?? 0;
        if (query.modifiedAfter != null && modifiedMs < query.modifiedAfter) continue;
        if (query.modifiedBefore != null && modifiedMs > query.modifiedBefore) continue;
        if (folder && !isWithin(parentOf(path), folder)) continue;
        const noteTags = parseTags(text);
        if (!tags.every((t) => noteTags.some((n) => n === t || n.startsWith(`${t}/`)))) continue;
        const body = splitFrontMatter(text).body.replace(/\s+/g, " ");
        const title = noteTitle(path);
        const haystack = fold(`${title} ${body}`);
        if (!terms.every((t) => haystack.includes(t))) continue;
        const score = terms.reduce((n, t) => n + (fold(title).includes(t) ? 5 : 1), 0);
        const first = terms.length ? Math.max(0, fold(body).indexOf(terms[0] ?? "")) : 0;
        const start = Math.max(0, first - 40);
        const snippet = body
          .slice(start, start + 160)
          .replace(/[\p{L}\p{N}]+/gu, (w) =>
            terms.some((t) => fold(w).startsWith(t)) ? `${MATCH_START}${w}${MATCH_END}` : w,
          );
        hits.push({ path, title, snippet: (start > 0 ? "…" : "") + snippet, modifiedMs, score });
      }
      return hits.sort((a, b) => (terms.length ? b.score - a.score : b.modifiedMs - a.modifiedMs));
    },
    list_notes: (): NoteSummary[] => {
      requireVault();
      return notes()
        .map(([path, text]) => ({
          path,
          title: noteTitle(path),
          aliases: parseAliases(text),
          modifiedMs: modified.get(path) ?? 0,
          words: splitFrontMatter(text).body.split(/\s+/).filter(Boolean).length,
        }))
        .sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()));
    },
    resolve_link: ({ target }: { target: string }) => {
      requireVault();
      return resolve(target);
    },
    backlinks: ({ path }: { path: string }): Backlink[] => {
      requireVault();
      return backlinksOf(path);
    },
    unlinked_mentions: ({ path }: { path: string }): Backlink[] => {
      requireVault();
      const title = noteTitle(path);
      const linking = new Set(backlinksOf(path).map((b) => b.path));
      const needle = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(title)}($|[^\\p{L}\\p{N}])`, "iu");
      return notes().flatMap(([source, text]) =>
        source === path || linking.has(source)
          ? []
          : text
              .split("\n")
              .map((line, i) => ({ path: source, title: noteTitle(source), line: i + 1, context: line.trim() }))
              .filter((m) => needle.test(m.context) && !m.context.includes("[[")),
      );
    },
    list_tags: (): TagCount[] => {
      requireVault();
      const counts = new Map<string, Set<string>>();
      for (const [path, text] of notes()) {
        for (const tag of parseTags(text)) {
          const parts = tag.split("/");
          parts.forEach((_, i) => {
            const prefix = parts.slice(0, i + 1).join("/");
            counts.set(prefix, (counts.get(prefix) ?? new Set()).add(path));
          });
        }
      }
      return [...counts].map(([tag, paths]) => ({ tag, count: paths.size })).sort((a, b) => a.tag.localeCompare(b.tag));
    },
    note_headings: ({ path }: { path: string }) => {
      requireVault();
      const text = entries.get(path);
      return typeof text === "string" ? parseHeadings(text) : [];
    },
    link_graph: (): Graph => {
      requireVault();
      const all = notes();
      const edges = new Map<string, { source: string; target: string }>();
      for (const [source, text] of all) {
        for (const link of parseLinks(text)) {
          const target = resolve(link.target);
          if (target && target !== source) edges.set(`${source}\n${target}`, { source, target });
        }
      }
      const linksIn = (path: string) => [...edges.values()].filter((e) => e.target === path).length;
      return {
        nodes: all.map(([path]) => ({ path, title: noteTitle(path), linksIn: linksIn(path) })),
        edges: [...edges.values()],
      };
    },
    rebuild_index: () => {
      requireVault();
      return notes().length;
    },
    read_attachment: () => null,
    list_templates: (): string[] => {
      requireVault();
      return notes()
        .map(([path]) => path)
        .filter((path) => path.startsWith("Templates/"));
    },
    apply_template: ({
      template,
      title,
      now,
    }: {
      template: string;
      title: string;
      now: { date: string; time: string };
    }) => {
      requireVault();
      const text = entries.get(template);
      if (typeof text !== "string") return fail("notFound", template);
      return fillTemplate(text, title, now);
    },
    create_from_template: ({
      folder,
      title,
      template,
      now,
    }: {
      folder: string;
      title: string;
      template: string | null;
      now: Now;
    }): string => {
      requireVault();
      requireFolder(folder);
      validate(title);
      const path = join(folder, noteFile(title));
      if (entries.has(path)) fail("alreadyExists", nameOf(path));
      const source = template ? entries.get(template) : "";
      if (typeof source !== "string") return fail("notFound", template ?? "");
      entries.set(path, fillTemplate(source, noteTitle(path), now));
      touch(path);
      return path;
    },
    open_daily_note: ({ now }: { now: Now }): string => {
      requireVault();
      const path = join(prefs.dailyFolder, `${formatMoment(prefs.dailyFormat, now)}.md`);
      if (!entries.has(path)) {
        let folder = "";
        for (const part of prefs.dailyFolder.split("/").filter(Boolean)) {
          folder = join(folder, part);
          if (!entries.has(folder)) entries.set(folder, null);
        }
        const template = prefs.dailyTemplate ? entries.get(prefs.dailyTemplate) : null;
        const title = noteTitle(path);
        entries.set(path, typeof template === "string" ? fillTemplate(template, title, now) : `# ${title}\n\n`);
        touch(path);
      }
      return path;
    },
    quick_capture: ({ text, now }: { text: string; now: Now }): string => {
      const path = prefs.inbox;
      const before = entries.get(path);
      const head = typeof before === "string" && before.length ? `${before.replace(/\n*$/, "")}\n\n` : "";
      entries.set(path, `${head}## ${now.date} ${now.time}\n\n${text.trim()}\n`);
      touch(path);
      return path;
    },
    list_trash: (): TrashEntry[] => {
      requireVault();
      return [...entries]
        .filter(([path]) => parentOf(path) === ".trash")
        .map(([path, value]) => ({
          name: nameOf(path),
          from: trashFrom.get(path)?.from ?? null,
          deletedMs: trashFrom.get(path)?.deletedMs ?? 0,
          isFolder: value === null,
        }))
        .sort((a, b) => b.deletedMs - a.deletedMs);
    },
    restore_trash: ({ name }: { name: string }): string => {
      requireVault();
      const at = join(".trash", name);
      requireExisting(at);
      const from = trashFrom.get(at)?.from ?? name;
      let folder = parentOf(from);
      if (folder && entries.get(folder) !== null) folder = "";
      const original = nameOf(from);
      const dot = original.lastIndexOf(".");
      const [stem, ext] =
        entries.get(at) !== null && dot > 0 ? [original.slice(0, dot), original.slice(dot)] : [original, ""];
      const to = join(folder, freeName(folder, stem, ext));
      moveTree(at, to);
      trashFrom.delete(at);
      return to;
    },
    empty_trash: ({ name }: { name: string | null }): number => {
      requireVault();
      const targets = [...entries.keys()].filter((path) =>
        name === null ? parentOf(path) === ".trash" : path === join(".trash", name),
      );
      for (const target of targets) {
        for (const path of [...entries.keys()]) if (isWithin(path, target)) entries.delete(path);
        trashFrom.delete(target);
      }
      return targets.length;
    },
    save_attachment: ({ note, name }: { note: string; name: string; dataBase64: string }) => {
      requireVault();
      if (!entries.has("assets")) entries.set("assets", null);
      const dot = name.lastIndexOf(".");
      const file = freeName("assets", dot > 0 ? name.slice(0, dot) : name, dot > 0 ? name.slice(dot) : "");
      const path = join("assets", file);
      entries.set(path, "");
      const depth = parentOf(note) ? parentOf(note).split("/").length : 0;
      const link = `${"../".repeat(depth)}${path}`.replaceAll(" ", "%20");
      return { path, markdown: `![${file}](${link})` };
    },
    vault_prefs: (): VaultPrefs => {
      requireVault();
      return vaultPrefsOf();
    },
    set_vault_prefs: ({ prefs: next }: { prefs: VaultPrefs }) => {
      prefs = { ...next };
      return null;
    },
    set_app_prefs: ({ prefs: next }: { prefs: AppPrefs }): Settings => {
      settings.app = { ...next };
      return { ...settings };
    },
    toggle_favourite: ({ path }: { path: string }): VaultPrefs => {
      requireVault();
      prefs.favourites = prefs.favourites.includes(path)
        ? prefs.favourites.filter((f) => f !== path)
        : [...prefs.favourites, path];
      return vaultPrefsOf();
    },
    list_snapshots: ({ path }: { path: string }): Snapshot[] =>
      (snapshots.get(path) ?? []).map((s) => ({ takenMs: s.takenMs, size: s.text.length })),
    read_snapshot: ({ path, takenMs }: { path: string; takenMs: number }): string =>
      snapshots.get(path)?.find((s) => s.takenMs === takenMs)?.text ?? fail("notFound", path),
    export_file: ({ name, extension }: { name: string; extension: string; content: string }) =>
      `/demo/Exports/${name}.${extension}`,
    export_markdown: ({ name }: { note: string; name: string; content: string }): [string, number] => [
      `/demo/Exports/${name}.md`,
      0,
    ],
    print_window: () => null,
    backup_vault: (): [string, number] => ["/demo/Notes-backup.zip", notes().length],
    import_zip: () => 0,
    open_vault_window: () => null,
    lock_state: () => ({ hasVaultKey: vaultPassphrase !== null, unlocked: vaultUnlocked }),
    unlock_note: ({ path, passphrase }: { path: string; passphrase: string }): string => {
      const note = sealed.get(path) ?? fail("notFound", path);
      if (note.passphrase !== passphrase) fail("wrongPassphrase", path);
      unlocked.add(path);
      return note.text;
    },
    unlock_vault: ({ passphrase }: { passphrase: string }) => {
      if (passphrase !== vaultPassphrase) fail("wrongPassphrase", "vault");
      vaultUnlocked = true;
      return null;
    },
    lock_now: () => {
      unlocked.clear();
      vaultUnlocked = false;
      return null;
    },
    encrypt_note: ({ path, passphrase }: { path: string; passphrase: string | null }): string => {
      requireVault();
      if (passphrase === null) {
        if (!vaultUnlocked) fail("locked", path);
      } else checkPassphrase(passphrase);
      return seal(path, passphrase);
    },
    decrypt_note: ({ path }: { path: string }): string => {
      const text = readSealed(path);
      const to = path.replace(/\.age$/i, "");
      if (entries.has(to)) fail("alreadyExists", nameOf(to));
      entries.delete(path);
      sealed.delete(path);
      unlocked.delete(path);
      entries.set(to, text);
      touch(to);
      return to;
    },
    encrypt_vault: ({ passphrase }: { passphrase: string }): number => {
      requireVault();
      checkPassphrase(passphrase);
      if (vaultPassphrase !== null) fail("alreadyExists", "vault key");
      vaultPassphrase = passphrase;
      vaultUnlocked = true;
      const all = notes().map(([path]) => path);
      for (const path of all) seal(path, null);
      return all.length;
    },
    check_update: () => null,
    install_update: () => null,
    sync_status: () => syncStatusOf(),
    sync_configure: ({ remote, branch }: { remote: string | null; branch: string }) => {
      const next = remote?.trim() || null;
      if (next && /^[a-z]+:\/\/[^/@]*:[^/@]*@/i.test(next)) fail("sync", "the address contains a password or token");
      if (next !== prefs.syncRemote) Object.assign(syncState, { unlocked: false, lastSync: null, pushed: false });
      prefs = { ...prefs, syncRemote: next, syncBranch: branch.trim() || "main" };
      return syncStatusOf();
    },
    sync_unlock: ({ passphrase }: { passphrase: string }) => {
      if (!prefs.syncRemote) fail("sync", "no remote is set");
      checkPassphrase(passphrase);
      syncState.unlocked = true;
      return syncStatusOf();
    },
    sync_now: () => {
      if (!syncState.unlocked) fail("locked", "sync");
      const pushed = syncState.pushed ? 0 : entries.size;
      Object.assign(syncState, { pushed: true, lastSync: (clock += 60_000) });
      return { pulled: 0, pushed, conflicts: [], skipped: [] };
    },
    semantic_status: () => ({
      enabled: settings.app.semanticEnabled,
      model: settings.app.semanticModel,
      // The demo has no Ollama: the panel shows how to install it.
      ollama: { running: false, models: [], hasModel: false },
      notes: 0,
      total: notes().length,
      encryptedVault: vaultPassphrase !== null,
    }),
    semantic_update: () => fail("semantic", "Ollama is not running"),
    semantic_search: () => [],
    semantic_clear: () => null,
  };
}

export function installFakeBackend(): void {
  (window as unknown as Record<string, unknown>).__MARKDOWN_NOTES_FAKE__ = true;
  const backend = createFakeBackend() as Record<string, (args: never) => unknown>;
  mockIPC((command, args) => {
    // `listen` / `unlisten` from @tauri-apps/api/event: the fake vault never changes outside the app.
    if (command.startsWith("plugin:event|")) return 1;
    const handler = backend[command];
    if (!handler) throw new Error(`fake backend: unknown command ${command}`);
    return handler(args as never);
  });
}
