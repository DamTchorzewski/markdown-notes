import { useTranslation } from "react-i18next";

import type { AppInfo } from "../lib/ipc";
import { PRODUCT_NAME } from "../lib/product";
import { LanguageSelect } from "./LanguageSelect";

interface Props {
  info: AppInfo | null;
  recent: string[];
  error: string | null;
  onChoose: () => void;
  onOpen: (path: string) => void;
  onForget: (path: string) => void;
}

export function Welcome({ info, recent, error, onChoose, onOpen, onForget }: Props) {
  const { t } = useTranslation();
  return (
    <main className="welcome">
      <img src="/favicon.svg" alt="" width={72} height={72} />
      <h1>{PRODUCT_NAME}</h1>
      <p className="tagline">{t("app.tagline")}</p>
      <button type="button" className="primary" onClick={onChoose}>
        {t("welcome.openVault")}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-heading">
          <h2 id="recent-heading">{t("welcome.recent")}</h2>
          <ul>
            {recent.map((path) => (
              <li key={path}>
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    onOpen(path);
                  }}
                >
                  {path}
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={t("welcome.forget", { path })}
                  title={t("welcome.forget", { path })}
                  onClick={() => {
                    onForget(path);
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <LanguageSelect />
      {info && <p className="muted">{t("welcome.version", { version: info.version })}</p>}
    </main>
  );
}
