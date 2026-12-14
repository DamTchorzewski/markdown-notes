import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { emptyTrash, listTrash, restoreTrash, type TrashEntry } from "../lib/ipc";

interface Props {
  revision: number;
  onRestored: (path: string) => void;
  onChanged: () => void;
  onError: (error: unknown) => void;
}

/** The vault's `.trash/` folder: restore to where it was, or delete for good after a confirmation. */
export function TrashPane({ revision, onRestored, onChanged, onError }: Props) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<TrashEntry[] | null>(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listTrash().then((found) => {
      if (!cancelled) setItems(found);
    }, onError);
    return () => {
      cancelled = true;
    };
  }, [revision, n, onError]);

  const act = (action: () => Promise<unknown>) => {
    action().then(() => {
      setN((x) => x + 1);
      onChanged();
    }, onError);
  };

  if (items === null) return null;
  if (items.length === 0) return <p className="muted empty">{t("trash.empty")}</p>;
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  return (
    <section className="panel trash" aria-label={t("side.trash")}>
      <ul>
        {items.map((item) => (
          <li key={item.name}>
            <div>
              <strong>{item.name}</strong>
              <span className="muted small">
                {item.from ? t("trash.from", { path: item.from }) : ""}
                {item.deletedMs ? ` · ${date.format(item.deletedMs)}` : ""}
              </span>
            </div>
            <div className="row-actions">
              <button
                type="button"
                onClick={() => {
                  act(async () => {
                    onRestored(await restoreTrash(item.name));
                  });
                }}
              >
                {t("trash.restore")}
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  if (window.confirm(t("trash.confirmOne", { name: item.name }))) act(() => emptyTrash(item.name));
                }}
              >
                {t("trash.delete")}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="danger"
        onClick={() => {
          if (window.confirm(t("trash.confirmAll", { count: items.length }))) act(() => emptyTrash(null));
        }}
      >
        {t("trash.emptyAll")}
      </button>
    </section>
  );
}
