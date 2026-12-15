// Autocomplete in the editor: `[[` offers notes, `#` offers tags, `/` offers slash commands.
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

import type { NoteSummary, TagCount } from "../lib/ipc";

export interface CompletionSources {
  notes: () => Promise<NoteSummary[]>;
  tags: () => Promise<TagCount[]>;
  templates: () => Promise<{ name: string; apply: () => Promise<string> }[]>;
  t: (key: string) => string;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoTime = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Inserts `text` in place of the slash command; `|` in it marks where the cursor goes. */
function insert(text: string) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const cursor = text.indexOf("|");
    const clean = text.replace("|", "");
    view.dispatch({
      changes: { from, to, insert: clean },
      selection: { anchor: from + (cursor >= 0 ? cursor : clean.length) },
    });
  };
}

export const SLASH_COMMANDS: { name: string; snippet: () => string }[] = [
  { name: "table", snippet: () => "| Column | Column |\n| ------ | ------ |\n| | |\n" },
  { name: "code", snippet: () => "```|\n\n```\n" },
  { name: "date", snippet: () => isoDate() },
  { name: "time", snippet: () => isoTime() },
  { name: "callout", snippet: () => "> [!NOTE] |\n> \n" },
  { name: "heading", snippet: () => "## |" },
  { name: "task", snippet: () => "- [ ] |" },
  { name: "math", snippet: () => "$$\n|\n$$\n" },
  { name: "mermaid", snippet: () => "```mermaid\ngraph TD\n  A[Start] --> B[End]|\n```\n" },
  { name: "divider", snippet: () => "---\n" },
  { name: "quote", snippet: () => "> |" },
];

export function slashCompletions(sources: CompletionSources) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const word = context.matchBefore(/(?:^|\s)\/[\w-]*$/);
    if (!word) return null;
    const from = word.text.startsWith("/") ? word.from : word.from + 1;
    const options: Completion[] = SLASH_COMMANDS.map((c) => ({
      label: `/${c.name}`,
      detail: sources.t(`slash.${c.name}`),
      type: "keyword",
      apply: (view, completion, f, to) => {
        insert(c.snippet())(view, completion, f, to);
      },
    }));
    const templates = await sources.templates().catch(() => []);
    for (const template of templates) {
      options.push({
        label: `/template ${template.name}`,
        detail: sources.t("slash.template"),
        type: "text",
        apply: (view, _c, f, to) => {
          void template.apply().then((text) => {
            view.dispatch({ changes: { from: f, to, insert: text } });
          });
        },
      });
    }
    return { from, options, validFor: /^\/[\w-]*$/ };
  };
}

export function linkCompletions(sources: CompletionSources) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const before = context.matchBefore(/!?\[\[[^\]\n]*$/);
    if (!before) return null;
    const start = before.from + before.text.indexOf("[[") + 2;
    const notes = await sources.notes();
    const hasClose = context.state.sliceDoc(context.pos, context.pos + 2) === "]]";
    const close = hasClose ? "" : "]]";
    const options: Completion[] = notes.flatMap((note) => [
      {
        label: note.title,
        ...(note.path.includes("/") ? { detail: note.path.slice(0, note.path.lastIndexOf("/")) } : {}),
        type: "text",
        apply: `${note.title}${close}`,
      },
      ...note.aliases.map((alias) => ({
        label: alias,
        detail: `→ ${note.title}`,
        type: "text",
        apply: `${note.title}|${alias}${close}`,
      })),
    ]);
    return { from: start, options, validFor: /^[^\]|#\n]*$/ };
  };
}

export function tagCompletions(sources: CompletionSources) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const before = context.matchBefore(/(?:^|\s)#[\p{L}\p{N}_\-/]*$/u);
    // A lone `#` may start a heading: wait for the first letter of the tag.
    if (!before || before.text.trim() === "#") return null;
    const from = before.from + before.text.indexOf("#") + 1;
    const tags = await sources.tags();
    return {
      from,
      options: tags.map((tag) => ({ label: tag.tag, detail: String(tag.count), type: "variable" })),
      validFor: /^[\p{L}\p{N}_\-/]*$/u,
    };
  };
}
