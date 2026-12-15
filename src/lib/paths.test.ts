import { describe, expect, it } from "vitest";

import { isWithin, join, nameOf, noteTitle, parentOf, rebase } from "./paths";

describe("paths", () => {
  it("splits and joins", () => {
    expect(parentOf("a/b/c.md")).toBe("a/b");
    expect(parentOf("c.md")).toBe("");
    expect(nameOf("a/b/c.md")).toBe("c.md");
    expect(join("", "x.md")).toBe("x.md");
    expect(join("a", "x.md")).toBe("a/x.md");
    expect(noteTitle("a/Plan.MD")).toBe("Plan");
  });

  it("knows what is inside a folder", () => {
    expect(isWithin("a/b.md", "a")).toBe(true);
    expect(isWithin("ab/c.md", "a")).toBe(false);
    expect(isWithin("x.md", "")).toBe(true);
  });

  it("follows a rename or move", () => {
    expect(rebase("a/b.md", "a", "z")).toBe("z/b.md");
    expect(rebase("a.md", "a.md", "b.md")).toBe("b.md");
    expect(rebase("ab/c.md", "a", "z")).toBe("ab/c.md");
  });
});
