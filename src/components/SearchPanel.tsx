import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { MATCH_END, MATCH_START, search, type SearchHit } from "../lib/ipc";
import { parentOf } from "../lib/paths";

const DAY = 24 * 60 * 60 * 1000;
const PERIODS = { any: null, day: DAY, week: 7 * DAY, month: 31 * DAY, year: 366 * DAY } as const;
type Period = keyof typeof PERIODS;

interface Props {
  /** Text put into the box from outside (a click on a tag); the parent remounts the panel with a new `key`. */
  initial: string;
  folders: string[];
  revision: number;
  onOpen: (path: string) => void;
  onError: (error: unknown) => void;
}

/** A snippet with its matched words in `<mark>`, built from the markers, never from HTML. */
export function Snippet({ text }: { text: string }) {
  const parts = text.split(MATCH_START);
  return (
    <>
      {parts.map((part, i) => {
        if (i === 0) return part;
        const [matched = "", rest = ""] = part.split(MATCH_END);
        return (
          <span key={i}>
            <mark>{matched}</mark>
            {rest}
          </span>
        );
      })}
    </>
  );
}

export function SearchPanel({ initial, folders, revision, onOpen, onError }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  const [folder, setFolder] = useState("");
  const [period, setPeriod] = useState<Period>("any");
  const [hits, setHits] = useState<SearchHit[] | null>(null);

  const active = Boolean(text.trim() || folder || period !== "any");

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const span = PERIODS[period];
    const timer = window.setTimeout(() => {
      search({ text, folder: folder || null, modifiedAfter: span === null ? null : Date.now() - span }).then(
        (found) => {
          if (!cancelled) setHits(found);
        },
        onError,
      );
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, text, folder, period, revision, onError]);

  return (
    <section className="panel search" aria-label={t("search.label")}>
      <input
        type="search"
        autoFocus
        aria-label={t("search.label")}
        placeholder={t("search.placeholder")}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      <div className="filters">
        <label>
          <span>{t("search.folder")}</span>
          <select
            value={folder}
            onChange={(event) => {
              setFolder(event.target.value);
            }}
          >
            <option value="">{t("search.everywhere")}</option>
            {folders.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t("search.modified")}</span>
          <select
            value={period}
            onChange={(event) => {
              setPeriod(event.target.value as Period);
            }}
          >
            {Object.keys(PERIODS).map((p) => (
              <option key={p} value={p}>
                {t(`search.period.${p}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted hint">{t("search.hint")}</p>
      {active && hits !== null && (
        <>
          <p className="muted" role="status">
            {t("search.count", { count: hits.length })}
          </p>
          <ul className="results">
            {hits.map((hit) => (
              <li key={hit.path}>
                <button
                  type="button"
                  className="result"
                  onClick={() => {
                    onOpen(hit.path);
                  }}
                >
                  <strong>{hit.title}</strong>
                  {parentOf(hit.path) && <span className="muted path">{parentOf(hit.path)}</span>}
                  <span className="snippet">
                    <Snippet text={hit.snippet} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
