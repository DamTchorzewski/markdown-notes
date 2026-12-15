import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { listTags, type TagCount } from "../lib/ipc";

interface Props {
  revision: number;
  onPick: (tag: string) => void;
  onError: (error: unknown) => void;
}

/** Tags as a tree: `#work/urgent` sits under `#work`, whose count includes it. */
export function TagPane({ revision, onPick, onError }: Props) {
  const { t } = useTranslation();
  const [tags, setTags] = useState<TagCount[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listTags().then((found) => {
      if (!cancelled) setTags(found);
    }, onError);
    return () => {
      cancelled = true;
    };
  }, [revision, onError]);

  if (tags === null) return null;
  if (tags.length === 0) return <p className="muted empty">{t("tags.empty")}</p>;
  return (
    <nav className="panel tags" aria-label={t("tags.label")}>
      <ul>
        {tags.map(({ tag, count }) => {
          const depth = tag.split("/").length - 1;
          return (
            <li key={tag} style={{ paddingInlineStart: `${depth}rem` }}>
              <button
                type="button"
                className="tag"
                onClick={() => {
                  onPick(tag);
                }}
              >
                <span>#{depth ? tag.slice(tag.lastIndexOf("/") + 1) : tag}</span>
                <span className="muted count">{count}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
