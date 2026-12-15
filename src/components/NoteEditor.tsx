import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { HighlightStyle, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, keymap, placeholder } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { linkSelection, toggleWrap } from "../editor/commands";
import { linkCompletions, slashCompletions, tagCompletions, type CompletionSources } from "../editor/completions";
import { livePreview } from "../editor/livePreview";
import { describeError } from "../lib/errors";
import {
  isVaultError,
  listNotes,
  listTags,
  readAttachment,
  readNote,
  saveAttachment,
  unlockNote,
  writeNote,
} from "../lib/ipc";
import { lineOffset, parseTags, textStats, type TextStats } from "../lib/markdown";
import { noteTitle } from "../lib/paths";
import { editorBridge } from "../editor/bridge";
import { Preview } from "./Preview";

/** Files larger than this are not pasted or dropped into a note (the same limit as reading them back). */
const MAX_ATTACHMENT = 25 * 1024 * 1024;

async function toBase64(file: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("read failed"));
    };
    reader.readAsDataURL(file);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** A name for a pasted screenshot, which has none: `Pasted image 2026-12-15 10-30-00.png`. */
function pastedName(file: File): string {
  if (file.name && file.name !== "image.png") return file.name;
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
  return `Pasted image ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.${ext}`;
}

/** Milliseconds of quiet typing before the note is saved. */
export const AUTOSAVE_DELAY = 600;

export type EditorMode = "live" | "split" | "source";

type SaveState = "saved" | "saving" | "dirty" | "error";

interface Props {
  path: string;
  mode: EditorMode;
  /** Bumped by the parent when the file changed on disk outside the app. */
  outside: number;
  /** A line to show and put the cursor on. */
  jump: { line: number; n: number } | null;
  templates: CompletionSources["templates"];
  onFollow: (target: string, newPane: boolean) => void;
  onSaved: () => void;
  onError: (error: unknown) => void;
}

const markdownHighlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: "1.6em", fontWeight: "700" },
  { tag: t.heading2, fontSize: "1.35em", fontWeight: "700" },
  { tag: t.heading3, fontSize: "1.18em", fontWeight: "650" },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: "650" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, color: "var(--accent)" },
  { tag: t.url, color: "var(--muted)" },
  { tag: [t.processingInstruction, t.meta], color: "var(--muted)" },
  { tag: t.quote, color: "var(--muted)" },
  { tag: t.monospace, fontFamily: "var(--mono)" },
]);

export function NoteEditor({ path, mode, outside, jump, templates, onFollow, onSaved, onError }: Props) {
  const { t: tr } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const preview = useRef(new Compartment());
  const [text, setText] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [state, setState] = useState<SaveState>("saved");
  const [stats, setStats] = useState<TextStats & { selected: boolean }>({
    words: 0,
    characters: 0,
    readingMinutes: 0,
    selected: false,
  });
  const pending = useRef<{ path: string; text: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const callbacks = useRef({ onFollow, onSaved, onError, templates, tr });
  useEffect(() => {
    callbacks.current = { onFollow, onSaved, onError, templates, tr };
  });

  const flush = useRef(async () => {
    window.clearTimeout(timer.current);
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    setState("saving");
    try {
      await writeNote(job.path, job.text);
      const next = pending.current as typeof job | null;
      setState(next ? "dirty" : "saved");
      callbacks.current.onSaved();
    } catch (error) {
      setState("error");
      callbacks.current.onError(error);
    }
  });

  // Load the note once per path (the parent gives the editor a `key` per note).
  useEffect(() => {
    let cancelled = false;
    readNote(path).then(
      (content) => {
        if (!cancelled) {
          setText(content);
          setState("saved");
        }
      },
      (error: unknown) => {
        if (cancelled) return;
        if (isVaultError(error) && error.kind === "locked") setLocked(true);
        else callbacks.current.onError(error);
      },
    );
    const save = flush.current;
    return () => {
      cancelled = true;
      void save();
    };
  }, [path]);

  const loaded = text !== null;
  const textRef = useRef(text);
  useEffect(() => {
    textRef.current = text;
  });

  // Create the CodeMirror view when the text has arrived.
  useEffect(() => {
    if (!loaded || !host.current || view.current) return;
    const sources: CompletionSources = {
      notes: listNotes,
      tags: listTags,
      templates: () => callbacks.current.templates(),
      t: (key) => callbacks.current.tr(key),
    };
    const loadImage = (target: string) => readAttachment(path, target).catch(() => null);
    /** Pasted or dropped files go to the attachment folder; the note gets a relative link to each. */
    const attach = async (v: EditorView, files: File[], pos: number) => {
      const links: string[] = [];
      for (const file of files) {
        if (file.size > MAX_ATTACHMENT) {
          callbacks.current.onError(new Error(callbacks.current.tr("editor.tooLarge", { name: file.name })));
          continue;
        }
        try {
          const saved = await saveAttachment(path, pastedName(file), await toBase64(file));
          links.push(saved.markdown);
        } catch (error) {
          callbacks.current.onError(error);
        }
      }
      if (links.length === 0) return;
      const insert = links.join("\n");
      v.dispatch({ changes: { from: pos, insert }, selection: EditorSelection.cursor(pos + insert.length) });
      v.focus();
    };
    const updateStats = (s: EditorState) => {
      const selection = s.selection.ranges.filter((r) => !r.empty);
      const selected = selection.length > 0;
      const source = selected ? selection.map((r) => s.sliceDoc(r.from, r.to)).join("\n") : s.doc.toString();
      setStats({ ...textStats(source), selected });
    };
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: textRef.current ?? "",
        extensions: [
          history(),
          drawSelection(),
          highlightActiveLine(),
          EditorView.lineWrapping,
          search({ top: true }),
          highlightSelectionMatches(),
          closeBrackets(),
          markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: true }),
          syntaxHighlighting(markdownHighlight),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          autocompletion({
            override: [linkCompletions(sources), tagCompletions(sources), slashCompletions(sources)],
            icons: false,
          }),
          placeholder(tr("editor.placeholder")),
          keymap.of([
            { key: "Mod-b", run: (v) => toggleWrap(v, "**") },
            { key: "Mod-i", run: (v) => toggleWrap(v, "*") },
            { key: "Mod-k", run: linkSelection },
            {
              key: "Mod-s",
              run: () => {
                void flush.current();
                return true;
              },
            },
            ...closeBracketsKeymap,
            ...completionKeymap,
            ...searchKeymap,
            ...historyKeymap,
            indentWithTab,
            ...defaultKeymap,
          ]),
          preview.current.of(
            mode === "live"
              ? livePreview({
                  loadImage,
                  copyLabel: tr("editor.copy"),
                  copiedLabel: tr("editor.copied"),
                  propertiesLabel: tr("panel.properties"),
                })
              : [],
          ),
          EditorView.contentAttributes.of({
            "aria-label": tr("editor.label", { title: noteTitle(path) }),
            spellcheck: "true",
          }),
          EditorView.domEventHandlers({
            paste: (event, v) => {
              const files = [...(event.clipboardData?.files ?? [])];
              if (files.length === 0) return false;
              event.preventDefault();
              void attach(v, files, v.state.selection.main.head);
              return true;
            },
            drop: (event, v) => {
              const files = [...(event.dataTransfer?.files ?? [])];
              if (files.length === 0) return false;
              event.preventDefault();
              const pos = v.posAtCoords({ x: event.clientX, y: event.clientY }) ?? v.state.selection.main.head;
              void attach(v, files, pos);
              return true;
            },
            mousedown: (event, v) => {
              if (!(event.ctrlKey || event.metaKey)) return false;
              const link = (event.target as HTMLElement).closest<HTMLElement>(".cm-wikilink");
              const pos = v.posAtCoords({ x: event.clientX, y: event.clientY });
              let target = link?.dataset.target ?? null;
              if (!target && pos !== null) {
                const line = v.state.doc.lineAt(pos);
                for (const m of line.text.matchAll(/\[\[([^\]\n]+?)\]\]/g)) {
                  const start = line.from + m.index;
                  if (pos >= start && pos <= start + m[0].length) target = (m[1] ?? "").split("|")[0] ?? null;
                }
              }
              if (!target) return false;
              event.preventDefault();
              callbacks.current.onFollow(target.split("#")[0] ?? target, event.shiftKey);
              return true;
            },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const value = update.state.doc.toString();
              setState("dirty");
              pending.current = { path, text: value };
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(() => void flush.current(), AUTOSAVE_DELAY);
              setText(value);
            }
            if (update.docChanged || update.selectionSet) updateStats(update.state);
          }),
          EditorView.focusChangeEffect.of((_state, focusing) => {
            if (!focusing) void flush.current();
            return null;
          }),
        ],
      }),
    });
    view.current = editor;
    editorBridge.current = editor;
    updateStats(editor.state);
    return () => {
      if (editorBridge.current === editor) editorBridge.current = null;
      editor.destroy();
      view.current = null;
    };
    // The editor is created once per note; mode switches go through the compartment below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, path]);

  // Switching between Live Preview and Source keeps the same editor and its undo history.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const loadImage = (target: string) => readAttachment(path, target).catch(() => null);
    editor.dispatch({
      effects: preview.current.reconfigure(
        mode === "live"
          ? livePreview({
              loadImage,
              copyLabel: tr("editor.copy"),
              copiedLabel: tr("editor.copied"),
              propertiesLabel: tr("panel.properties"),
            })
          : [],
      ),
    });
  }, [mode, path, tr, loaded]);

  // A change on disk reloads the note, unless there are unsaved edits (they win and are written next).
  useEffect(() => {
    if (outside === 0) return;
    let cancelled = false;
    readNote(path).then(
      (content) => {
        const editor = view.current;
        if (cancelled || pending.current || !editor || content === editor.state.doc.toString()) return;
        editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: content } });
        pending.current = null;
        window.clearTimeout(timer.current);
        setState("saved");
      },
      (error: unknown) => {
        if (!cancelled) callbacks.current.onError(error);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [outside, path]);

  // Split view: the preview follows the editor's scroll position (by proportion; the two heights differ).
  useEffect(() => {
    const editor = view.current;
    if (mode !== "split" || !editor) return;
    const source = editor.scrollDOM;
    const onScroll = () => {
      const target = source.closest(".editor-body")?.querySelector<HTMLElement>(".preview");
      if (!target) return;
      const range = source.scrollHeight - source.clientHeight;
      const ratio = range > 0 ? source.scrollTop / range : 0;
      target.scrollTop = ratio * (target.scrollHeight - target.clientHeight);
    };
    source.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      source.removeEventListener("scroll", onScroll);
    };
  }, [mode, loaded]);

  useEffect(() => {
    const editor = view.current;
    if (!jump || !editor) return;
    const offset = Math.min(lineOffset(editor.state.doc.toString(), jump.line), editor.state.doc.length);
    editor.dispatch({
      selection: EditorSelection.cursor(offset),
      effects: EditorView.scrollIntoView(offset, { y: "start", yMargin: 48 }),
    });
    editor.focus();
  }, [jump, loaded]);

  const title = noteTitle(path);
  const tags = text === null ? [] : parseTags(text);
  return (
    <section className={`editor mode-${mode}`} aria-label={title}>
      <nav className="breadcrumbs" aria-label={tr("editor.breadcrumbs")}>
        <ol>
          {path.split("/").map((part, i, all) => (
            <li key={`${i}-${part}`} aria-current={i === all.length - 1 ? "page" : undefined}>
              {part}
            </li>
          ))}
        </ol>
      </nav>
      <header>
        <h1>{title}</h1>
        <span className="muted save-state" role="status">
          {tr(`editor.${state}`)}
        </span>
      </header>
      {tags.length > 0 && (
        <ul className="tag-chips" aria-label={tr("editor.tags")}>
          {tags.map((tag) => (
            <li key={tag}>#{tag}</li>
          ))}
        </ul>
      )}
      {locked && text === null && (
        <form
          className="unlock stack"
          onSubmit={(event) => {
            event.preventDefault();
            unlockNote(path, passphrase).then(
              (content) => {
                setPassphrase("");
                setLocked(false);
                setText(content);
              },
              (error: unknown) => {
                setUnlockError(describeError(tr, error));
              },
            );
          }}
        >
          <p>{tr("crypto.noteLocked")}</p>
          <label>
            {tr("crypto.passphrase")}
            <input
              type="password"
              autoFocus
              autoComplete="current-password"
              value={passphrase}
              onChange={(e) => {
                setPassphrase(e.target.value);
              }}
            />
          </label>
          {unlockError && (
            <p role="alert" className="error">
              {unlockError}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="primary">
              {tr("crypto.unlock")}
            </button>
          </div>
        </form>
      )}
      {text === null && !locked && <p className="muted">{tr("editor.loading")}</p>}
      <div className="editor-body">
        <div className="cm-host" ref={host} />
        {mode === "split" && text !== null && <Preview path={path} text={text} onFollow={onFollow} />}
      </div>
      <footer className="status-bar muted" aria-label={tr("editor.stats")}>
        <span>{tr(stats.selected ? "editor.selectedWords" : "editor.words", { count: stats.words })}</span>
        <span>{tr("editor.characters", { count: stats.characters })}</span>
        <span>{tr("editor.reading", { count: stats.readingMinutes })}</span>
        <span>{tr(`editor.mode.${mode}`)}</span>
        {mode !== "source" && <span>{tr("editor.slashHint")}</span>}
      </footer>
    </section>
  );
}
