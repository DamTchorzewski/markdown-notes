// Markdown → safe HTML for the Split view, the live-preview widgets and the HTML / PDF export. GFM through `marked`,
// plus what Obsidian and GitHub notes use: [[wiki links]], ![[embeds]], $math$ (KaTeX), > [!NOTE] callouts and
// ```mermaid diagrams. Everything goes through DOMPurify, so a note can never run a script in the app.
import DOMPurify from "dompurify";
import katex from "katex";
import { Marked, type Tokens } from "marked";

import { splitFrontMatter } from "./markdown";

export const CALLOUT_TYPES = [
  "note",
  "abstract",
  "info",
  "tip",
  "success",
  "question",
  "warning",
  "failure",
  "danger",
  "bug",
  "example",
  "quote",
] as const;

const CALLOUT_ALIASES: Record<string, string> = {
  summary: "abstract",
  tldr: "abstract",
  todo: "info",
  hint: "tip",
  important: "tip",
  check: "success",
  done: "success",
  help: "question",
  faq: "question",
  caution: "warning",
  attention: "warning",
  fail: "failure",
  missing: "failure",
  error: "danger",
  cite: "quote",
};

export const calloutType = (raw: string) => {
  const type = raw.toLowerCase();
  return CALLOUT_ALIASES[type] ?? ((CALLOUT_TYPES as readonly string[]).includes(type) ? type : "note");
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

export function renderMath(source: string, display: boolean): string {
  return katex.renderToString(source, { displayMode: display, throwOnError: false, output: "htmlAndMathml" });
}

function createMarked(): Marked {
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use({
    extensions: [
      {
        name: "mathBlock",
        level: "block",
        start: (src: string) => src.match(/^\$\$/m)?.index,
        tokenizer(src: string) {
          const match = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
          return match ? { type: "mathBlock", raw: match[0], text: (match[1] ?? "").trim() } : undefined;
        },
        renderer: (token) => `<div class="math-block">${renderMath(String(token.text), true)}</div>`,
      },
      {
        name: "mathInline",
        level: "inline",
        start: (src: string) => src.indexOf("$"),
        tokenizer(src: string) {
          const match = /^\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/.exec(src);
          return match ? { type: "mathInline", raw: match[0], text: match[1] ?? "" } : undefined;
        },
        renderer: (token) => renderMath(String(token.text), false),
      },
      {
        name: "wikiLink",
        level: "inline",
        start: (src: string) => src.match(/!?\[\[/)?.index,
        tokenizer(src: string) {
          const match = /^(!?)\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/.exec(src);
          if (!match) return undefined;
          return { type: "wikiLink", raw: match[0], embed: match[1] === "!", target: match[2] ?? "", label: match[3] };
        },
        renderer(token) {
          const target = String(token.target).trim();
          const label = typeof token.label === "string" ? token.label : target.replace(/#/, " › ");
          if (token.embed === true && /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(target)) {
            return `<img class="embed" data-src="${escapeHtml(target)}" alt="${escapeHtml(label)}">`;
          }
          return `<a class="wikilink" href="#" data-target="${escapeHtml(target)}">${escapeHtml(label)}</a>`;
        },
      },
    ],
    renderer: {
      code({ text, lang }: Tokens.Code) {
        const language = (lang ?? "").trim().split(/\s+/)[0] ?? "";
        if (language === "mermaid") {
          return `<div class="mermaid-block" data-source="${escapeHtml(text)}"><pre>${escapeHtml(text)}</pre></div>`;
        }
        if (language === "math" || language === "latex") {
          return `<div class="math-block">${renderMath(text, true)}</div>`;
        }
        return `<div class="code-block"><button type="button" class="copy-code" data-copy>Copy</button><pre><code data-lang="${escapeHtml(language)}">${escapeHtml(text)}</code></pre></div>`;
      },
      blockquote({ tokens, raw }: Tokens.Blockquote) {
        const match = /^>\s*\[!(\w+)\]([+-]?)[ \t]*(.*)/.exec(raw);
        const body = this.parser.parse(tokens);
        if (!match) return `<blockquote>${body}</blockquote>`;
        const type = calloutType(match[1] ?? "note");
        const title = match[3]?.trim() || (match[1] ?? "").replace(/^\w/, (c) => c.toUpperCase());
        const inner = body.replace(/^<p>\[!\w+\][+-]?[^\n<]*(?:\n|<br>)?/, "<p>").replace(/<p>\s*<\/p>/, "");
        return `<div class="callout" data-callout="${type}"><div class="callout-title">${escapeHtml(title)}</div><div class="callout-body">${inner}</div></div>`;
      },
      checkbox({ checked }: Tokens.Checkbox) {
        return `<input type="checkbox" disabled${checked ? " checked" : ""}> `;
      },
    },
  });
  return marked;
}

const marked = createMarked();

/** The note as sanitised HTML (front matter left out). */
export function renderMarkdown(text: string): string {
  const html = marked.parse(splitFrontMatter(text).body, { async: false });
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ["data-target", "data-src", "data-source", "data-callout", "data-lang", "data-copy", "target"],
    ADD_TAGS: ["semantics", "annotation"],
  });
}

let mermaidCount = 0;

/** Renders the ```mermaid blocks of an element (loaded on first use: the library is large). */
export async function renderDiagrams(root: HTMLElement, dark: boolean): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLElement>(".mermaid-block[data-source]")];
  if (blocks.length === 0) return;
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
  for (const block of blocks) {
    const source = block.dataset.source ?? "";
    try {
      const { svg } = await mermaid.render(`mermaid-${++mermaidCount}`, source);
      block.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true } });
      block.removeAttribute("data-source");
    } catch {
      block.classList.add("diagram-error");
    }
  }
}

/** Highlights the code blocks of an element with the CodeMirror language parsers (loaded per language). */
export async function highlightCodeBlocks(root: HTMLElement): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLElement>("code[data-lang]")].filter((c) => c.dataset.lang);
  if (blocks.length === 0) return;
  const [{ languages }, { highlightCode, classHighlighter }, { LanguageDescription }] = await Promise.all([
    import("@codemirror/language-data"),
    import("@lezer/highlight"),
    import("@codemirror/language"),
  ]);
  for (const block of blocks) {
    const description = LanguageDescription.matchLanguageName(languages, block.dataset.lang ?? "", true);
    if (!description) continue;
    const support = await description.load();
    const code = block.textContent;
    const tree = support.language.parser.parse(code);
    const out = document.createDocumentFragment();
    highlightCode(
      code,
      tree,
      classHighlighter,
      (text, classes) => {
        if (!classes) {
          out.append(text);
          return;
        }
        const span = document.createElement("span");
        span.className = classes;
        span.textContent = text;
        out.append(span);
      },
      () => {
        out.append("\n");
      },
    );
    block.replaceChildren(out);
  }
}

/** Copy buttons of the code blocks: one delegated listener for an element. */
export function handleCopyClick(event: MouseEvent, label: { copied: string }): void {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-copy]");
  if (!button) return;
  const code = button.parentElement?.querySelector("code")?.textContent ?? "";
  void navigator.clipboard.writeText(code).then(() => {
    const before = button.textContent;
    button.textContent = label.copied;
    window.setTimeout(() => {
      button.textContent = before;
    }, 1200);
  });
}
