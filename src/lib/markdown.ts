// A small Markdown reader for the UI side: the fake backend's index and the editor's counters. The real index is
// crates/vault-core/src/markdown.rs; this follows the same rules for the common cases.

export interface ParsedLink {
  target: string;
  heading: string | null;
  line: number;
}

export interface ParsedHeading {
  level: number;
  text: string;
  line: number;
}

const FENCE = /^\s*(```|~~~)/;

/** The lines outside fenced code blocks, with inline code blanked out, numbered from 1. */
function proseLines(text: string): [number, string][] {
  const out: [number, string][] = [];
  let fenced = false;
  text.split("\n").forEach((line, i) => {
    if (FENCE.test(line)) {
      fenced = !fenced;
      return;
    }
    if (!fenced) out.push([i + 1, line.replace(/`[^`]*`/g, (m) => " ".repeat(m.length))]);
  });
  return out;
}

/** The YAML front matter (between `---` lines at the very top) and the text after it. */
export function splitFrontMatter(text: string): { yaml: string | null; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  return match ? { yaml: match[1] ?? "", body: text.slice(match[0].length) } : { yaml: null, body: text };
}

function frontMatterList(yaml: string, key: string): string[] {
  const out: string[] = [];
  let collecting = false;
  for (const raw of yaml.split(/\r?\n/)) {
    const line = raw.trim();
    if (collecting && line.startsWith("- ")) {
      out.push(unquote(line.slice(2)));
      continue;
    }
    collecting = false;
    const colon = line.indexOf(":");
    if (colon < 0 || line.slice(0, colon).trim() !== key) continue;
    const value = line.slice(colon + 1).trim();
    if (!value) {
      collecting = true;
      continue;
    }
    const inner = value.replace(/^\[/, "").replace(/\]$/, "");
    out.push(
      ...inner
        .split(inner.includes(",") ? "," : " ")
        .map(unquote)
        .filter(Boolean),
    );
  }
  return out;
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, "");

/** The top-level keys of the front matter with their values as text (lists joined with ", "), for display only. */
export function frontMatterProperties(text: string): { key: string; value: string }[] {
  const { yaml } = splitFrontMatter(text);
  if (yaml === null) return [];
  const out: { key: string; value: string }[] = [];
  for (const raw of yaml.split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(raw);
    const last = out[out.length - 1];
    if (item && last) {
      last.value = last.value ? `${last.value}, ${unquote(item[1] ?? "")}` : unquote(item[1] ?? "");
      continue;
    }
    const pair = /^([^\s#][^:]*):\s*(.*)$/.exec(raw);
    if (!pair) continue;
    const value = (pair[2] ?? "").replace(/^\[(.*)\]$/, "$1");
    out.push({
      key: (pair[1] ?? "").trim(),
      value: value.split(",").map(unquote).filter(Boolean).join(", "),
    });
  }
  return out;
}

export function parseLinks(text: string): ParsedLink[] {
  const links: ParsedLink[] = [];
  for (const [line, content] of proseLines(text)) {
    for (const match of content.matchAll(/!?\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|[^\]]*)?\]\]/g)) {
      links.push({ target: (match[1] ?? "").trim(), heading: match[2]?.trim() ?? null, line });
    }
  }
  return links;
}

export function parseTags(text: string): string[] {
  const { yaml, body } = splitFrontMatter(text);
  const tags: string[] = [];
  const add = (tag: string) => {
    const t = tag.replace(/^#/, "").replace(/\/+$/, "").toLowerCase();
    if (t && !/^\d+$/.test(t) && !tags.includes(t)) tags.push(t);
  };
  for (const [, content] of proseLines(body)) {
    for (const match of content.matchAll(/(?:^|\s)#([\p{L}\p{N}_\-/]+)/gu)) add(match[1] ?? "");
  }
  if (yaml !== null) {
    frontMatterList(yaml, "tags").forEach(add);
    frontMatterList(yaml, "tag").forEach(add);
  }
  return tags;
}

export function parseAliases(text: string): string[] {
  const { yaml } = splitFrontMatter(text);
  return yaml === null ? [] : [...frontMatterList(yaml, "aliases"), ...frontMatterList(yaml, "alias")];
}

export function parseHeadings(text: string): ParsedHeading[] {
  const headings: ParsedHeading[] = [];
  for (const [line, content] of proseLines(text)) {
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(content);
    if (match) headings.push({ level: match[1]?.length ?? 1, text: match[2] ?? "", line });
  }
  return headings;
}

export interface TextStats {
  words: number;
  characters: number;
  /** Whole minutes at 200 words a minute, at least 1 for a non-empty note. */
  readingMinutes: number;
}

export function textStats(text: string): TextStats {
  const { body } = splitFrontMatter(text);
  const words = body.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0;
  const characters = Array.from(new Intl.Segmenter().segment(body.replace(/\s/g, ""))).length;
  return { words, characters, readingMinutes: words === 0 ? 0 : Math.max(1, Math.round(words / 200)) };
}

/** The lookup key of a link target: lower case, no `.md` (crates/vault-core/src/index.rs `link_key`). */
export const linkKey = (target: string) => target.trim().replace(/^\.\//, "").replace(/\.md$/i, "").toLowerCase();

/** The offset of the start of a 1-based line. */
export function lineOffset(text: string, line: number): number {
  let offset = 0;
  for (let i = 1; i < line; i++) {
    const next = text.indexOf("\n", offset);
    if (next < 0) return text.length;
    offset = next + 1;
  }
  return offset;
}
