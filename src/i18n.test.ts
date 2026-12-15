import { describe, expect, it } from "vitest";

import { detectLanguage } from "./i18n";
import en from "./locales/en.json";
import pl from "./locales/pl.json";

describe("detectLanguage", () => {
  it("keeps the saved choice", () => {
    expect(detectLanguage("pl", ["en-US"])).toBe("pl");
    expect(detectLanguage("en", ["pl-PL"])).toBe("en");
  });

  it("follows a Polish system when nothing is saved", () => {
    expect(detectLanguage(null, ["pl-PL", "en"])).toBe("pl");
  });

  it("falls back to English", () => {
    expect(detectLanguage(null, ["de-DE"])).toBe("en");
    expect(detectLanguage("fr", [])).toBe("en");
  });
});

function keys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

describe("locales", () => {
  it("have the same keys in Polish and English", () => {
    // Plural forms differ by language (Polish has `_few` and `_many`): compare the base keys.
    const base = (all: string[]) =>
      [...new Set(all.map((k) => k.replace(/_(zero|one|two|few|many|other)$/, "")))].sort();
    expect(base(keys(pl))).toEqual(base(keys(en)));
  });
});
