import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import en from "./locales/en.json";
import pl from "./locales/pl.json";

export const LANGUAGES = ["en", "pl"] as const;
export type Language = (typeof LANGUAGES)[number];

const STORAGE_KEY = "markdown-notes.language";

/** The saved choice wins; otherwise Polish for a Polish system, English for everything else. */
export function detectLanguage(saved: string | null, systemLanguages: readonly string[]): Language {
  if (saved === "en" || saved === "pl") return saved;
  const first = systemLanguages[0]?.toLowerCase() ?? "en";
  return first.startsWith("pl") ? "pl" : "en";
}

export function saveLanguage(language: Language): void {
  localStorage.setItem(STORAGE_KEY, language);
  void i18n.changeLanguage(language);
  document.documentElement.lang = language;
}

const initial = detectLanguage(localStorage.getItem(STORAGE_KEY), navigator.languages);
document.documentElement.lang = initial;

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, pl: { translation: pl } },
  lng: initial,
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

export default i18n;
