import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { backlinks, noteHeadings, readNote, unlinkedMentions, type Backlink, type Heading } from "../lib/ipc";
import { frontMatterProperties } from "../lib/markdown";

interface Props {
  path: string;
  revision: number;
  onOpen: (path: string, line?: number) => void;
  onJump: (line: number) => void;
  onError: (error: unknown) => void;
}

interface Data {
  path: string;
  links: Backlink[];
  mentions: Backlink[];
  outline: Heading[];
  properties: { key: string; value: string }[];
}

function LinkList({ items, onOpen }: { items: Backlink[]; onOpen: Props["onOpen"] }) {
  return (
    <ul className="links">
      {items.map((item) => (
        <li key={`${item.path}:${item.line}`}>
          <button
            type="button"
            className="result"
            onClick={() => {
              onOpen(item.path, item.line);
            }}
          >
            <strong>{item.title}</strong>
            <span className="snippet">{item.context}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The right-hand panel of a note: its outline, the notes that link to it and those that mention it. */
export function NotePanel({ path, revision, onOpen, onJump, onError }: Props) {
  const { t } = useTranslation();
  const [data, setData] = useState<Data | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([backlinks(path), unlinkedMentions(path), noteHeadings(path), readNote(path)]).then(
      ([links, mentions, outline, text]) => {
        if (!cancelled) setData({ path, links, mentions, outline, properties: frontMatterProperties(text) });
      },
      onError,
    );
    return () => {
      cancelled = true;
    };
  }, [path, revision, onError]);

  if (data?.path !== path) return <section className="note-panel" aria-label={t("panel.label")} />;
  const top = Math.min(...data.outline.map((h) => h.level));
  return (
    <section className="note-panel" aria-label={t("panel.label")}>
      {data.properties.length > 0 && (
        <section aria-labelledby="properties-title">
          <h2 id="properties-title">{t("panel.properties")}</h2>
          <dl className="properties">
            {data.properties.map((p) => (
              <div key={p.key}>
                <dt>{p.key}</dt>
                <dd>{p.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section aria-labelledby="outline-title">
        <h2 id="outline-title">{t("panel.outline")}</h2>
        {data.outline.length === 0 ? (
          <p className="muted">{t("panel.noHeadings")}</p>
        ) : (
          <ul className="outline">
            {data.outline.map((h) => (
              <li key={h.line} style={{ paddingInlineStart: `${(h.level - top) * 0.75}rem` }}>
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    onJump(h.line);
                  }}
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="backlinks-title">
        <h2 id="backlinks-title">{t("panel.backlinks", { count: data.links.length })}</h2>
        {data.links.length === 0 ? (
          <p className="muted">{t("panel.noBacklinks")}</p>
        ) : (
          <LinkList items={data.links} onOpen={onOpen} />
        )}
      </section>
      <section aria-labelledby="mentions-title">
        <h2 id="mentions-title">{t("panel.mentions", { count: data.mentions.length })}</h2>
        {data.mentions.length === 0 ? (
          <p className="muted">{t("panel.noMentions")}</p>
        ) : (
          <LinkList items={data.mentions} onOpen={onOpen} />
        )}
      </section>
    </section>
  );
}
