import { describe, expect, it } from "vitest";

import { fuzzyScore } from "./fuzzy";

describe("fuzzyScore", () => {
  it("needs every character in order", () => {
    expect(fuzzyScore("pln", "Plan")).not.toBeNull();
    expect(fuzzyScore("npl", "Plan")).toBeNull();
    expect(fuzzyScore("", "anything")).toBe(0);
  });

  it("prefers prefixes, word starts and runs", () => {
    const prefix = fuzzyScore("pla", "Plan") ?? 0;
    const inside = fuzzyScore("pla", "Explain") ?? 0;
    expect(prefix).toBeGreaterThan(inside);
    expect(fuzzyScore("dn", "Daily note") ?? 0).toBeGreaterThan(fuzzyScore("dn", "Dinner") ?? 0);
  });
});
