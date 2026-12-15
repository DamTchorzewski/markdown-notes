// Live Preview (docs/adr/0005-codemirror-live-preview.md): the Markdown stays in the document, but away from the
// cursor its syntax is hidden and some parts are drawn: headings, emphasis, links, task boxes, images, math,
// callouts, tables, diagrams and code blocks with a copy button. The line with the cursor shows the plain Markdown.
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";

import { calloutType, highlightCodeBlocks, renderDiagrams, renderMarkdown, renderMath } from "../lib/render";

export interface PreviewOptions {
  /** Turns a vault-relative image path into something an <img> can show (a data: URL from Rust). */
  loadImage: (target: string) => Promise<string | null>;
  copyLabel: string;
  copiedLabel: string;
  /** The word before the folded front matter's keys. */
  propertiesLabel?: string;
}

/** True when the selection touches the lines from `from` to `to`. */
function selectionTouches(state: EditorState, from: number, to: number): boolean {
  const first = state.doc.lineAt(from).from;
  const last = state.doc.lineAt(to).to;
  return state.selection.ranges.some((r) => r.to >= first && r.from <= last);
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly at: number,
  ) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.at === this.at;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.className = "cm-task";
    box.setAttribute("aria-label", this.checked ? "Done" : "To do");
    box.addEventListener("mousedown", (event) => {
      event.preventDefault();
      view.dispatch({ changes: { from: this.at + 1, to: this.at + 2, insert: this.checked ? " " : "x" } });
    });
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

class MathWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly display: boolean,
  ) {
    super();
  }
  eq(other: MathWidget) {
    return other.source === this.source && other.display === this.display;
  }
  toDOM() {
    const el = document.createElement(this.display ? "div" : "span");
    el.className = this.display ? "cm-math-block" : "cm-math";
    el.innerHTML = renderMath(this.source, this.display);
    return el;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly alt: string,
    readonly options: PreviewOptions,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.target === this.target && other.alt === this.alt;
  }
  toDOM() {
    const img = document.createElement("img");
    img.className = "cm-image";
    img.alt = this.alt;
    if (/^(https?:|data:)/.test(this.target)) img.src = this.target;
    else
      void this.options.loadImage(this.target).then((src) => {
        if (src) img.src = src;
        else img.replaceWith(Object.assign(document.createElement("span"), { textContent: `⚠ ${this.target}` }));
      });
    return img;
  }
}

class CopyWidget extends WidgetType {
  constructor(
    readonly code: string,
    readonly options: PreviewOptions,
  ) {
    super();
  }
  eq(other: CopyWidget) {
    return other.code === this.code;
  }
  toDOM() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-copy";
    button.textContent = this.options.copyLabel;
    button.addEventListener("mousedown", (event) => {
      event.preventDefault();
      void navigator.clipboard.writeText(this.code).then(() => {
        button.textContent = this.options.copiedLabel;
        window.setTimeout(() => {
          button.textContent = this.options.copyLabel;
        }, 1200);
      });
    });
    return button;
  }
}

/** A block drawn from Markdown: a table or a diagram, rendered like the Split view. */
class BlockWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly options: PreviewOptions,
  ) {
    super();
  }
  eq(other: BlockWidget) {
    return other.source === this.source;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-rendered-block markdown-body";
    el.innerHTML = renderMarkdown(this.source);
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    void renderDiagrams(el, dark);
    void highlightCodeBlocks(el);
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

/** The YAML front matter, folded to one quiet line (its keys); the values are in the properties panel. */
class FrontMatterWidget extends WidgetType {
  constructor(
    readonly keys: string,
    readonly label: string,
  ) {
    super();
  }
  override eq(other: FrontMatterWidget) {
    return other.keys === this.keys && other.label === this.label;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-front-matter";
    el.textContent = this.keys ? `${this.label}: ${this.keys}` : this.label;
    return el;
  }
}

const hide = Decoration.replace({});
const line = (cls: string) => Decoration.line({ class: cls });

const WIKI = /(!?)\[\[([^\]\n]+?)\]\]/g;
const INLINE_MATH = /(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g;

function inlineDecorations(view: EditorView, options: PreviewOptions): DecorationSet {
  const { state } = view;
  const decorations: Range<Decoration>[] = [];
  const tree = syntaxTree(state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        const active = selectionTouches(state, node.from, node.to);
        switch (node.name) {
          case "ATXHeading1":
          case "ATXHeading2":
          case "ATXHeading3":
          case "ATXHeading4":
          case "ATXHeading5":
          case "ATXHeading6":
            decorations.push(line(`cm-h cm-h${node.name.slice(-1)}`).range(state.doc.lineAt(node.from).from));
            break;
          case "HeaderMark":
            if (!active) {
              const after = state.doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
              decorations.push(hide.range(node.from, after));
            }
            break;
          case "EmphasisMark":
          case "StrikethroughMark":
            if (!active) decorations.push(hide.range(node.from, node.to));
            break;
          case "InlineCode":
            decorations.push(Decoration.mark({ class: "cm-inline-code" }).range(node.from, node.to));
            break;
          case "CodeMark":
            if (!active && node.node.parent?.name === "InlineCode") decorations.push(hide.range(node.from, node.to));
            break;
          case "Link": {
            const marks = node.node.getChildren("LinkMark");
            const open = marks[0];
            const close = marks[1];
            if (!open || !close) break;
            decorations.push(Decoration.mark({ class: "cm-link-text" }).range(open.to, close.from));
            if (!active) {
              decorations.push(hide.range(open.from, open.to));
              decorations.push(hide.range(close.from, node.to));
            }
            return false;
          }
          case "Image": {
            if (active) break;
            const text = state.doc.sliceString(node.from, node.to);
            const match = /^!\[([^\]]*)\]\(<?([^)>\s]+)>?(?:\s+"[^"]*")?\)$/.exec(text);
            if (match) {
              const target = decodeURI(match[2] ?? "");
              decorations.push(
                Decoration.replace({ widget: new ImageWidget(target, match[1] ?? "", options) }).range(
                  node.from,
                  node.to,
                ),
              );
            }
            return false;
          }
          case "TaskMarker": {
            const checked = /x/i.test(state.doc.sliceString(node.from, node.to));
            if (!active || !state.selection.ranges.some((r) => r.from >= node.from && r.to <= node.to)) {
              decorations.push(
                Decoration.replace({ widget: new CheckboxWidget(checked, node.from) }).range(node.from, node.to),
              );
            }
            if (checked) decorations.push(line("cm-task-done").range(state.doc.lineAt(node.from).from));
            break;
          }
          case "HorizontalRule":
            if (!active) decorations.push(line("cm-hr").range(state.doc.lineAt(node.from).from));
            break;
          case "Blockquote": {
            const first = state.doc.lineAt(node.from);
            const callout = /^>\s*\[!(\w+)\]/.exec(first.text);
            const lastLine = state.doc.lineAt(node.to).number;
            for (let n = first.number; n <= lastLine; n++) {
              const l = state.doc.line(n);
              const cls = callout
                ? `cm-callout cm-callout-${calloutType(callout[1] ?? "")}${n === first.number ? " cm-callout-title" : ""}`
                : "cm-quote";
              decorations.push(line(cls).range(l.from));
            }
            break;
          }
          case "QuoteMark":
            if (!active) {
              const after = state.doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
              decorations.push(hide.range(node.from, after));
            }
            break;
          case "FencedCode": {
            const first = state.doc.lineAt(node.from);
            const last = state.doc.lineAt(node.to);
            for (let n = first.number; n <= last.number; n++) {
              const cls = `cm-codeblock${n === first.number ? " cm-codeblock-first" : ""}${n === last.number ? " cm-codeblock-last" : ""}`;
              decorations.push(line(cls).range(state.doc.line(n).from));
            }
            const code = node.node.getChild("CodeText");
            decorations.push(
              Decoration.widget({
                widget: new CopyWidget(code ? state.doc.sliceString(code.from, code.to) : "", options),
                side: 1,
              }).range(first.to),
            );
            return false;
          }
        }
        return undefined;
      },
    });

    // Wiki links and inline math are not in the Markdown grammar: found per visible line, outside code.
    for (let pos = from; pos <= to;) {
      const l = state.doc.lineAt(pos);
      const inCode = (at: number) => {
        for (let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(at, 1); n; n = n.parent) {
          if (n.name === "FencedCode" || n.name === "InlineCode" || n.name === "CodeBlock") return true;
        }
        return false;
      };
      const active = selectionTouches(state, l.from, l.to);
      for (const m of l.text.matchAll(WIKI)) {
        const start = l.from + m.index;
        const end = start + m[0].length;
        if (inCode(start)) continue;
        const inner = m[2] ?? "";
        const isImage = m[1] === "!" && /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(inner);
        if (isImage && !active) {
          decorations.push(Decoration.replace({ widget: new ImageWidget(inner, inner, options) }).range(start, end));
          continue;
        }
        const pipe = inner.indexOf("|");
        const bang = m[1] ?? "";
        const textFrom = start + bang.length + 2 + (pipe >= 0 ? pipe + 1 : 0);
        decorations.push(
          Decoration.mark({ class: "cm-wikilink", attributes: { "data-target": inner.split("|")[0] ?? "" } }).range(
            start + bang.length + 2,
            end - 2,
          ),
        );
        if (!active) {
          decorations.push(hide.range(start, textFrom));
          decorations.push(hide.range(end - 2, end));
        }
      }
      if (!active) {
        for (const m of l.text.matchAll(INLINE_MATH)) {
          const start = l.from + m.index;
          if (inCode(start)) continue;
          decorations.push(
            Decoration.replace({ widget: new MathWidget(m[1] ?? "", false) }).range(start, start + m[0].length),
          );
        }
      }
      pos = l.to + 1;
    }
  }
  return Decoration.set(decorations, true);
}

function blockDecorations(state: EditorState, options: PreviewOptions): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const blocks: { from: number; to: number; deco: Decoration }[] = [];
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === "Table" || node.name === "FencedCode") {
        const text = state.doc.sliceString(node.from, node.to);
        const isDiagram = node.name === "FencedCode" && /^(```|~~~)\s*mermaid\b/.test(text);
        if ((node.name === "Table" || isDiagram) && !selectionTouches(state, node.from, node.to)) {
          blocks.push({
            from: state.doc.lineAt(node.from).from,
            to: state.doc.lineAt(node.to).to,
            deco: Decoration.replace({ widget: new BlockWidget(text, options), block: true }),
          });
        }
        return false;
      }
      return undefined;
    },
  });
  // Front matter: `---` on the first line up to the next `---` line.
  if (state.doc.lines > 1 && state.doc.line(1).text.trim() === "---") {
    for (let n = 2; n <= state.doc.lines; n++) {
      const l = state.doc.line(n);
      if (l.text.trim() !== "---") continue;
      // The cursor a note opens with (position 0) does not unfold it; moving into it does.
      const main = state.selection.main;
      const fresh = state.selection.ranges.length === 1 && main.empty && main.head === 0;
      if (fresh || !selectionTouches(state, 0, l.to)) {
        const keys = state.doc
          .sliceString(state.doc.line(2).from, l.from)
          .split("\n")
          .map((line) => /^([^\s#][^:]*):/.exec(line)?.[1]?.trim())
          .filter(Boolean)
          .join(", ");
        blocks.push({
          from: 0,
          to: l.to,
          deco: Decoration.replace({
            widget: new FrontMatterWidget(keys, options.propertiesLabel ?? "Properties"),
            block: true,
          }),
        });
      }
      break;
    }
  }
  // $$ … $$ blocks: not in the grammar either.
  for (let n = 1; n <= state.doc.lines; n++) {
    const l = state.doc.line(n);
    if (!/^\s*\$\$/.test(l.text)) continue;
    let end = n;
    const single = /^\s*\$\$.+\$\$\s*$/.test(l.text);
    if (!single) {
      end = n + 1;
      while (end <= state.doc.lines && !/\$\$\s*$/.test(state.doc.line(end).text)) end++;
      if (end > state.doc.lines) break;
    }
    const last = state.doc.line(end);
    if (!selectionTouches(state, l.from, last.to)) {
      const source = state.doc
        .sliceString(l.from, last.to)
        .trim()
        .replace(/^\$\$|\$\$$/g, "");
      blocks.push({
        from: l.from,
        to: last.to,
        deco: Decoration.replace({ widget: new MathWidget(source.trim(), true), block: true }),
      });
    }
    n = end;
  }
  blocks.sort((a, b) => a.from - b.from);
  let lastTo = -1;
  for (const b of blocks) {
    if (b.from <= lastTo) continue;
    builder.add(b.from, b.to, b.deco);
    lastTo = b.to;
  }
  return builder.finish();
}

export function livePreview(options: PreviewOptions): Extension {
  const inline = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = inlineDecorations(view, options);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged) {
          this.decorations = inlineDecorations(update.view, options);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
  const blocks = StateField.define<DecorationSet>({
    create: (state) => blockDecorations(state, options),
    update: (value, tr) =>
      tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState)
        ? blockDecorations(tr.state, options)
        : value,
    provide: (field) => EditorView.decorations.from(field),
  });
  return [inline, blocks, EditorView.theme({}), EditorView.editorAttributes.of({ class: "cm-live" })];
}
