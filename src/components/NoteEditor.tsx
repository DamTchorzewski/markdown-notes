import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { readNote, writeNote } from "../lib/ipc";
import { lineOffset } from "../lib/markdown";
import { noteTitle } from "../lib/paths";

/** Milliseconds of quiet typing before the note is saved. */
export const AUTOSAVE_DELAY = 600;

type SaveState = "saved" | "saving" | "dirty" | "error";

interface Props {
  path: string;
  /** Bumped by the parent when the file changed on disk outside the app. */
  outside: number;
  /** A line to show and put the cursor on. */
  jump: { line: number; n: number } | null;
  onSaved: () => void;
  onError: (error: unknown) => void;
}

/** A plain text editor with autosave; CodeMirror with live preview replaces the textarea in M3. The parent gives
 * it a `key` per note, so a new note mounts a fresh editor. */
export function NoteEditor({ path, outside, jump, onSaved, onError }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<SaveState>("saved");
  const pending = useRef<{ path: string; text: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const area = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef<string | null>(null);
  useEffect(() => {
    textRef.current = text;
  }, [text]);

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
      onSaved();
    } catch (error) {
      setState("error");
      onError(error);
    }
  });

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
        if (!cancelled) onError(error);
      },
    );
    const save = flush.current;
    return () => {
      cancelled = true;
      void save();
    };
  }, [path, onError]);

  // A change on disk reloads the note, unless there are unsaved edits (they win and are written next).
  useEffect(() => {
    if (outside === 0) return;
    let cancelled = false;
    readNote(path).then(
      (content) => {
        if (!cancelled && !pending.current && content !== textRef.current) setText(content);
      },
      (error: unknown) => {
        if (!cancelled) onError(error);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [outside, path, onError]);

  const loaded = text !== null;
  useEffect(() => {
    const field = area.current;
    if (!jump || !field) return;
    const offset = lineOffset(field.value, jump.line);
    field.focus();
    field.setSelectionRange(offset, offset);
    const lineHeight = parseFloat(getComputedStyle(field).lineHeight) || 24;
    field.scrollTop = Math.max(0, (jump.line - 3) * lineHeight);
  }, [jump, loaded]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void flush.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const title = noteTitle(path);
  return (
    <section className="editor" aria-label={title}>
      <header>
        <h1>{title}</h1>
        <span className="muted save-state" role="status">
          {t(`editor.${state}`)}
        </span>
      </header>
      {text === null ? (
        <p className="muted">{t("editor.loading")}</p>
      ) : (
        <textarea
          ref={area}
          aria-label={t("editor.label", { title })}
          value={text}
          spellCheck
          onChange={(event) => {
            const value = event.target.value;
            setText(value);
            setState("dirty");
            pending.current = { path, text: value };
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => void flush.current(), AUTOSAVE_DELAY);
          }}
          onBlur={() => void flush.current()}
        />
      )}
    </section>
  );
}
