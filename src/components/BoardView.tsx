import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { addCard, moveCard, parseBoard, toggleCard } from "../lib/board";
import { readNote, writeNote } from "../lib/ipc";
import { noteTitle } from "../lib/paths";

interface Props {
  path: string;
  /** Bumped when the note changed on disk outside the app. */
  outside: number;
  onSaved: () => void;
  onError: (error: unknown) => void;
}

const DRAG_TYPE = "application/x-markdown-notes-card";

/** A note's task lists as a Kanban board; every change is written back to the Markdown file at once. */
export function BoardView({ path, outside, onSaved, onError }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const [adding, setAdding] = useState<{ column: number; label: string } | null>(null);
  const [said, setSaid] = useState("");

  useEffect(() => {
    let cancelled = false;
    readNote(path).then((loaded) => {
      if (!cancelled) setText(loaded);
    }, onError);
    return () => {
      cancelled = true;
    };
  }, [path, outside, onError]);

  const save = useCallback(
    (next: string, message: string) => {
      setText((before) => {
        if (before === next) return before;
        writeNote(path, next).then(() => {
          setSaid(message);
          onSaved();
        }, onError);
        return next;
      });
    },
    [path, onSaved, onError],
  );

  if (text === null) return <p className="muted">{t("editor.loading")}</p>;
  const columns = parseBoard(text);
  const title = noteTitle(path);
  const columnName = (i: number) => columns[i]?.title ?? t("board.noHeading");

  if (columns.length === 0) {
    return (
      <section className="board empty-state" aria-label={t("board.label", { title })}>
        <h2>{t("board.emptyTitle")}</h2>
        <p className="muted">{t("board.emptyHint")}</p>
        <pre className="board-example">{"## To do\n\n- [ ] First task\n\n## Done\n\n- [x] Set up the board"}</pre>
      </section>
    );
  }

  return (
    <section className="board" aria-label={t("board.label", { title })}>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      <div className="board-columns">
        {columns.map((column, index) => (
          <section
            key={column.heading ?? "loose"}
            className={`board-column${drop === index ? " drop" : ""}`}
            aria-labelledby={`board-col-${index}`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
              event.preventDefault();
              setDrop(index);
            }}
            onDragLeave={() => {
              setDrop((d) => (d === index ? null : d));
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDrop(null);
              const line = Number(event.dataTransfer.getData(DRAG_TYPE));
              const card = columns.flatMap((c) => c.cards).find((c) => c.line === line);
              if (card)
                save(moveCard(text, line, index), t("board.moved", { card: card.text, column: columnName(index) }));
            }}
          >
            <header>
              <h2 id={`board-col-${index}`}>{columnName(index)}</h2>
              <span className="count">{column.cards.length}</span>
            </header>
            <ul>
              {column.cards.map((card) => (
                <li
                  key={card.line}
                  className={`card${card.done ? " done" : ""}`}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG_TYPE, String(card.line));
                    event.dataTransfer.effectAllowed = "move";
                  }}
                >
                  <label>
                    <input
                      type="checkbox"
                      checked={card.done}
                      onChange={() => {
                        save(
                          toggleCard(text, card.line),
                          t(card.done ? "board.reopened" : "board.done", { card: card.text }),
                        );
                      }}
                    />
                    <span>{card.text}</span>
                  </label>
                  {card.size > 1 && (
                    <span className="muted small">{t("board.subLines", { count: card.size - 1 })}</span>
                  )}
                  <div className="card-moves">
                    <button
                      type="button"
                      className="icon"
                      disabled={index === 0}
                      aria-label={t("board.moveTo", { card: card.text, column: columnName(index - 1) })}
                      title={index > 0 ? columnName(index - 1) : undefined}
                      onClick={() => {
                        save(
                          moveCard(text, card.line, index - 1),
                          t("board.moved", { card: card.text, column: columnName(index - 1) }),
                        );
                      }}
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      className="icon"
                      disabled={index === columns.length - 1}
                      aria-label={t("board.moveTo", { card: card.text, column: columnName(index + 1) })}
                      title={index < columns.length - 1 ? columnName(index + 1) : undefined}
                      onClick={() => {
                        save(
                          moveCard(text, card.line, index + 1),
                          t("board.moved", { card: card.text, column: columnName(index + 1) }),
                        );
                      }}
                    >
                      →
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {adding?.column === index ? (
              <form
                className="card-add"
                onSubmit={(event) => {
                  event.preventDefault();
                  save(addCard(text, index, adding.label), t("board.added", { column: columnName(index) }));
                  setAdding(null);
                }}
              >
                <input
                  autoFocus
                  aria-label={t("board.newCard", { column: columnName(index) })}
                  value={adding.label}
                  onChange={(e) => {
                    setAdding({ column: index, label: e.target.value });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setAdding(null);
                    }
                  }}
                />
                <button type="submit" className="primary">
                  {t("board.add")}
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="link card-add-open"
                onClick={() => {
                  setAdding({ column: index, label: "" });
                }}
              >
                + {t("board.addCard")}
              </button>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}
