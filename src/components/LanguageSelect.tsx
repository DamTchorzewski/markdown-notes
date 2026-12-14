import { useId } from "react";
import { useTranslation } from "react-i18next";

import { LANGUAGES, saveLanguage, type Language } from "../i18n";

export function LanguageSelect() {
  const { t, i18n } = useTranslation();
  const id = useId();
  return (
    <div className="language">
      <label htmlFor={id}>{t("settings.language")}</label>
      <select
        id={id}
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
    </div>
  );
}
