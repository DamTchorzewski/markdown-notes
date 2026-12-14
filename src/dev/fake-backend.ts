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
  type NoteSummary,
  type SearchHit,
  type SearchQuery,
  type Settings,
  type TagCount,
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
    "---\ntags: [work]\n---\n# Plan\n\n## Goals\n\n- [ ] Write the first note\n- [ ] Say welcome back\n",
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
const noteFile = (title: string) => (isNote(title) ? title : `${title}.md`);

export function createFakeBackend() {
  /** path → note text, or null for a folder. */
  const entries = new Map<string, string | null>(Object.entries(SEED));
  const settings: Settings = { recentVaults: [], lastVault: null };
  const modified = new Map<string, number>();
  let clock = Date.UTC(2026, 11, 14);
  const touch = (path: string) => modified.set(path, (clock += 60_000));
  for (const path of entries.keys()) touch(path);
  let open = false;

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
    rename_entry: ({ path, newName }: { path: string; newName: string }): string => {
      requireVault();
      validate(newName);
      requireExisting(path);
      const name = entries.get(path) !== null && isNote(path) ? noteFile(newName) : newName;
      const to = join(parentOf(path), name);
      if (entries.has(to) && to.toLowerCase() !== path.toLowerCase()) fail("alreadyExists", name);
      const relink = relinkAfterMove(path, to);
      moveTree(path, to);
      relink();
      return to;
    },
    move_entry: ({ path, folder }: { path: string; folder: string }): string => {
      requireVault();
      requireExisting(path);
      requireFolder(folder);
      if (entries.get(path) === null && isWithin(folder, path)) fail("intoItself", path);
      const to = join(folder, nameOf(path));
      if (entries.has(to)) fail("alreadyExists", nameOf(path));
      const relink = relinkAfterMove(path, to);
      moveTree(path, to);
      relink();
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
      return text.replaceAll("{{title}}", title).replaceAll("{{date}}", now.date).replaceAll("{{time}}", now.time);
    },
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
