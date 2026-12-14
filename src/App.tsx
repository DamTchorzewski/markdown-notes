import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { LANGUAGES, saveLanguage, type Language } from "./i18n";
import { appInfo, type AppInfo } from "./lib/ipc";

export function App() {
  const { t, i18n } = useTranslation();
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    void appInfo().then(setInfo);
  }, []);

  return (
    <main className="welcome">
      <img src="/favicon.svg" alt="" width={72} height={72} />
      <h1>{t("app.name")}</h1>
      <p className="tagline">{t("app.tagline")}</p>
      <button type="button" disabled aria-describedby="coming-soon">
        {t("welcome.openVault")}
      </button>
      <p id="coming-soon" className="muted">
        {t("welcome.comingSoon")}
      </p>
      <label className="language">
        {t("settings.language")}
        <select
          value={i18n.language}
          onChange={(event) => {
            saveLanguage(event.target.value as Language);
          }}
        >
          {LANGUAGES.map((language) => (
            <option key={language} value={language}>
              {language === "pl" ? "Polski" : "English"}
            </option>
          ))}
        </select>
      </label>
      {info && <p className="muted">{t("welcome.version", { version: info.version })}</p>}
    </main>
  );
}
