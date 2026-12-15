import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { listNotes, type NoteSummary } from "../lib/ipc";
import { fuzzyScore } from "../lib/fuzzy";

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
  run: () => void;
}

interface Props {
  /** "notes" opens the quick switcher; "commands" starts with the `>` prefix. */
  start: "notes" | "commands";
  commands: PaletteCommand[];
  onOpenNote: (path: string) => void;
  onClose: () => void;
}

type Item = { kind: "note"; note: NoteSummary } | { kind: "command"; command: PaletteCommand };

const MAX_ITEMS = 50;

/** Ctrl+P: find a note by title; type `>` first (or Ctrl+Shift+P) to run a command instead. */
export function CommandPalette({ start, commands, onOpenNote, onClose }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState(start === "commands" ? ">" : "");
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    input.current?.focus();
    listNotes().then(setNotes, () => {
      setNotes([]);
    });
  }, []);

  const items = useMemo<Item[]>(() => {
    if (query.startsWith(">")) {
      const q = query.slice(1).trim();
      return commands
        .map((command) => ({ command, score: fuzzyScore(q, command.label) }))
        .filter((c) => c.score !== null)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
        .slice(0, MAX_ITEMS)
        .map(({ command }) => ({ kind: "command", command }));
    }
    const q = query.trim();
    return notes
      .map((note) => ({
        note,
        score: Math.max(fuzzyScore(q, note.title) ?? -Infinity, (fuzzyScore(q, note.path) ?? -Infinity) - 5),
      }))
      .filter((n) => n.score > -Infinity)
      .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title))
      .slice(0, MAX_ITEMS)
      .map(({ note }) => ({ kind: "note", note }));
  }, [query, notes, commands]);

  const choose = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    if (item.kind === "note") onOpenNote(item.note.path);
    else item.command.run();
  };

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label={t("palette.label")}>
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
          aria-label={t("palette.label")}
          placeholder={t("palette.placeholder")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") onClose();
            else if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((i) => Math.min(i + 1, items.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (event.key === "Enter") {
              event.preventDefault();
              choose(items[active]);
            }
          }}
        />
        <ul id={listId} role="listbox" aria-label={t("palette.results")}>
          {items.map((item, i) => (
            <li
              key={item.kind === "note" ? item.note.path : item.command.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : undefined}
              onMouseEnter={() => {
                setActive(i);
              }}
              onMouseDown={(event) => {
                event.preventDefault();
                choose(item);
              }}
            >
              {item.kind === "note" ? (
                <>
                  <span>{item.note.title}</span>
                  <span className="muted">{item.note.path}</span>
                </>
              ) : (
                <>
                  <span>{item.command.label}</span>
                  {item.command.shortcut && <kbd>{item.command.shortcut}</kbd>}
                </>
              )}
            </li>
          ))}
          {items.length === 0 && <li className="muted">{t("palette.nothing")}</li>}
        </ul>
      </div>
    </div>
  );
}
