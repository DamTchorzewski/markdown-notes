import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { readAttachment } from "../lib/ipc";
import { handleCopyClick, highlightCodeBlocks, renderDiagrams, renderMarkdown } from "../lib/render";

interface Props {
  path: string;
  text: string;
  onFollow: (target: string, newPane: boolean) => void;
}

/** The rendered note of the Split view: sanitised HTML, then images, diagrams and code highlighting. */
export function Preview({ path, text, onFollow }: Props) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const html = useMemo(() => renderMarkdown(text), [text]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.innerHTML = html;
    for (const img of el.querySelectorAll<HTMLImageElement>("img[data-src], img[src]")) {
      const target = img.dataset.src ?? img.getAttribute("src") ?? "";
      if (/^(https?:|data:)/.test(target)) continue;
      img.removeAttribute("src");
      void readAttachment(path, decodeURI(target)).then((src) => {
        if (src) img.src = src;
      });
    }
    void renderDiagrams(el, matchMedia("(prefers-color-scheme: dark)").matches);
    void highlightCodeBlocks(el);
    for (const button of el.querySelectorAll("button[data-copy]")) button.textContent = t("editor.copy");
  }, [html, path, t]);

  return (
    <div
      ref={root}
      className="preview markdown-body"
      role="document"
      aria-label={t("editor.preview")}
      onClick={(event) => {
        handleCopyClick(event.nativeEvent, { copied: t("editor.copied") });
        const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a");
        if (!link) return;
        event.preventDefault();
        const target = link.dataset.target;
        if (target) onFollow(target.split("#")[0] ?? target, event.ctrlKey || event.metaKey);
        else if (/^https?:/.test(link.href)) window.open(link.href, "_blank", "noopener");
      }}
    />
  );
}
