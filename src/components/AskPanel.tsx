import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../lib/errors";
import {
  SEMANTIC_PROGRESS,
  semanticSearch,
  semanticStatus,
  semanticUpdate,
  type SemanticHit,
  type SemanticStatus,
} from "../lib/ipc";
import { noteTitle } from "../lib/paths";

interface Props {
  revision: number;
  onOpen: (path: string) => void;
  onSettings: () => void;
}

/** Local semantic search (docs/adr/0010-local-semantic-search.md): off by default, Ollama on this computer only. */
export function AskPanel({ revision, onOpen, onSettings }: Props) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<SemanticStatus | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SemanticHit[] | null>(null);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(() => {
    semanticStatus().then(setStatus, (e: unknown) => {
      setError(describeError(t, e));
    });
  }, [t]);

  useEffect(check, [check, revision]);

  useEffect(() => {
    const stop = listen<[number, number]>(SEMANTIC_PROGRESS, (event) => {
      setProgress(event.payload);
    });
    return () => {
      void stop.then((unlisten) => {
        unlisten();
      });
    };
  }, []);

  const update = () => {
    setError(null);
    setProgress([0, 0]);
    semanticUpdate().then(
      () => {
        setProgress(null);
        check();
      },
      (e: unknown) => {
        setProgress(null);
        setError(describeError(t, e));
      },
    );
  };

  if (!status) return null;

  const empty = (title: string, body: React.ReactNode) => (
    <div className="empty-state">
      <h3>{title}</h3>
      {body}
    </div>
  );

  if (status.encryptedVault) {
    return empty(t("ask.encryptedTitle"), <p className="muted">{t("ask.encryptedHint")}</p>);
  }
  if (!status.enabled) {
    return empty(
      t("ask.offTitle"),
      <>
        <p className="muted">{t("ask.offHint")}</p>
        <button type="button" onClick={onSettings}>
          {t("ask.openSettings")}
        </button>
      </>,
    );
  }
  if (!status.ollama.running) {
    return empty(
      t("ask.noOllamaTitle"),
      <>
        <p className="muted">{t("ask.noOllamaHint")}</p>
        <ol className="muted small steps">
          <li>{t("ask.stepInstall")}</li>
          <li>
            <code>ollama pull {status.model}</code>
          </li>
        </ol>
        <button type="button" onClick={check}>
          {t("ask.checkAgain")}
        </button>
      </>,
    );
  }
  if (!status.ollama.hasModel) {
    return empty(
      t("ask.noModelTitle", { model: status.model }),
      <>
        <p className="muted">
          <code>ollama pull {status.model}</code>
        </p>
        <button type="button" onClick={check}>
          {t("ask.checkAgain")}
        </button>
      </>,
    );
  }

  return (
    <div className="ask">
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          semanticSearch(query).then(setHits, (e: unknown) => {
            setError(describeError(t, e));
          });
        }}
      >
        <input
          id="ask-input"
          type="search"
          aria-label={t("ask.label")}
          placeholder={t("ask.placeholder")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
          }}
        />
      </form>
      <p className="muted small">
        {progress
          ? t("ask.updating", { done: progress[0], total: progress[1] })
          : t("ask.indexed", { notes: status.notes, total: status.total })}{" "}
        <button type="button" className="link" disabled={progress !== null} onClick={update}>
          {t("ask.update")}
        </button>
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {hits && hits.length === 0 && <p className="muted">{t("ask.none")}</p>}
      {hits && hits.length > 0 && (
        <ul className="links">
          {hits.map((hit) => (
            <li key={hit.path}>
              <button
                type="button"
                className="result"
                onClick={() => {
                  onOpen(hit.path);
                }}
              >
                <strong>{noteTitle(hit.path)}</strong>
                <span className="snippet">{hit.passage}</span>
                <span className="path muted">{Math.round(hit.score * 100)}%</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
