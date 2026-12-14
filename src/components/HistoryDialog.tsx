import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { diffLines } from "../lib/diff";
import { listSnapshots, readNote, readSnapshot, type Snapshot } from "../lib/ipc";
import { noteTitle } from "../lib/paths";
import { Modal } from "./Modal";

interface Props {
  path: string;
  onRestore: (text: string) => void;
  onClose: () => void;
  onError: (error: unknown) => void;
}

/** Earlier versions of a note (taken at most every 5 minutes while editing): look at one and bring it back. */
export function HistoryDialog({ path, onRestore, onClose, onError }: Props) {
  const { t, i18n } = useTranslation();
  const [list, setList] = useState<Snapshot[] | null>(null);
  const [picked, setPicked] = useState<{ takenMs: number; text: string } | null>(null);
  const [current, setCurrent] = useState("");
  const [showDiff, setShowDiff] = useState(true);

  useEffect(() => {
    listSnapshots(path).then(setList, onError);
    readNote(path).then(setCurrent, onError);
  }, [path, onError]);

  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  return (
    <Modal title={t("history.title", { title: noteTitle(path) })} onClose={onClose} wide>
      {list?.length === 0 && <p className="muted">{t("history.empty")}</p>}
      <div className="history">
        <ul>
          {list?.map((s) => (
            <li key={s.takenMs}>
              <button
                type="button"
                aria-pressed={picked?.takenMs === s.takenMs}
                onClick={() => {
                  readSnapshot(path, s.takenMs).then((text) => {
                    setPicked({ takenMs: s.takenMs, text });
                  }, onError);
                }}
              >
                {date.format(s.takenMs)}
              </button>
            </li>
          ))}
        </ul>
        {picked && !showDiff && <pre className="history-text">{picked.text}</pre>}
        {picked && showDiff && (
          <pre className="history-text" aria-label={t("history.diffLabel")}>
            {diffLines(picked.text, current).map((line, i) => (
              <div key={i} className={`diff-${line.kind}`}>
                <span aria-hidden="true">{line.kind === "added" ? "+ " : line.kind === "removed" ? "− " : "  "}</span>
                {line.kind !== "same" && <span className="visually-hidden">{t(`history.${line.kind}`)} </span>}
                {line.text}
              </div>
            ))}
          </pre>
        )}
      </div>
      {picked && (
        <label className="check">
          <input
            type="checkbox"
            checked={showDiff}
            onChange={(e) => {
              setShowDiff(e.target.checked);
            }}
          />
          {t("history.showDiff")}
        </label>
      )}
      <div className="actions">
        <button type="button" onClick={onClose}>
          {t("common.close")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!picked}
          onClick={() => {
            if (picked) onRestore(picked.text);
          }}
        >
          {t("history.restore")}
        </button>
      </div>
    </Modal>
  );
}
