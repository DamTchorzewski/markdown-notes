// Turns a note into one self-contained .html file: rendered Markdown, highlighted code, diagrams as SVG, images
// inlined as data: URLs and the styles inside the file, so it opens anywhere without the app or the network.
import { readAttachment } from "./ipc";
import { highlightCodeBlocks, renderDiagrams, renderMarkdown } from "./render";

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

const STYLE = `
body { max-width: 46rem; margin: 2rem auto; padding: 0 1rem; font: 16px/1.6 system-ui, sans-serif; color: #1d1d1f; }
pre { background: #f5f5f7; padding: .8rem 1rem; border-radius: 6px; overflow-x: auto; }
code { font-family: ui-monospace, Consolas, monospace; font-size: .92em; }
table { border-collapse: collapse; } th, td { border: 1px solid #d2d2d7; padding: .3rem .6rem; }
blockquote { margin: 0; padding-left: 1rem; border-left: 3px solid #d2d2d7; color: #555; }
.callout { border-left: 4px solid #0a84ff; background: #f0f6ff; padding: .5rem 1rem; border-radius: 4px; }
.callout-title { font-weight: 600; } img { max-width: 100%; } button[data-copy] { display: none; }
.tok-keyword { color: #a626a4; } .tok-string, .tok-string2 { color: #50a14f; } .tok-comment { color: #a0a1a7; }
.tok-number { color: #986801; } .tok-typeName, .tok-className { color: #c18401; } .tok-variableName2 { color: #e45649; }
`;

/** Renders the note into a new element in the page (hidden, so diagrams can measure themselves). */
async function renderNote(path: string, text: string): Promise<HTMLElement> {
  const root = document.createElement("div");
  root.hidden = true;
  root.className = "markdown-body";
  root.innerHTML = renderMarkdown(text);
  document.body.append(root);
  await Promise.all([renderDiagrams(root, false), highlightCodeBlocks(root)]);
  for (const img of root.querySelectorAll<HTMLImageElement>("img")) {
    const target = img.dataset.src ?? img.getAttribute("src") ?? "";
    img.removeAttribute("data-src");
    if (/^(https?:|data:)/.test(target)) continue;
    const src = await readAttachment(path, decodeURI(target)).catch(() => null);
    if (src) img.src = src;
  }
  for (const button of root.querySelectorAll("button[data-copy]")) button.remove();
  return root;
}

/**
 * Puts the whole rendered note in the page for printing (the editor only draws the lines on screen) and takes it
 * away after the print dialog closes. The print styles show only this element.
 */
export async function preparePrint(path: string, title: string, text: string): Promise<void> {
  const root = await renderNote(path, text);
  root.id = "print-root";
  root.insertAdjacentHTML("afterbegin", `<h1>${escapeHtml(title)}</h1>`);
  root.hidden = false;
  window.addEventListener(
    "afterprint",
    () => {
      root.remove();
    },
    { once: true },
  );
}

/** The note as a complete HTML document. */
export async function noteToHtml(path: string, title: string, text: string): Promise<string> {
  const root = await renderNote(path, text);
  try {
    const { default: katexCss } = await import("katex/dist/katex.min.css?raw");
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
<style>${katexCss}</style>
</head>
<body>
${root.innerHTML}
</body>
</html>
`;
  } finally {
    root.remove();
  }
}
