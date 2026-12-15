import { describe, expect, it } from "vitest";

import {
  frontMatterProperties,
  linkKey,
  parseAliases,
  parseHeadings,
  parseLinks,
  parseTags,
  splitFrontMatter,
  textStats,
} from "./markdown";

describe("markdown", () => {
  it("finds wiki links outside code", () => {
    const links = parseLinks("See [[Plan]] and ![[a.png]]\n`[[no]]`\n```\n[[no]]\n```\n[[Projects/Plan#Goals|g]]");
    expect(links.map((l) => [l.target, l.heading, l.line])).toEqual([
      ["Plan", null, 1],
      ["a.png", null, 1],
      ["Projects/Plan", "Goals", 6],
    ]);
  });

  it("collects tags from text and front matter", () => {
    const text = "---\ntags: [Work, ideas]\naliases:\n  - Alpha\n---\n#Project/Sub text #123 a#b #ok\n";
    expect(parseTags(text)).toEqual(["project/sub", "ok", "work", "ideas"]);
    expect(parseAliases(text)).toEqual(["Alpha"]);
    expect(splitFrontMatter(text).body.startsWith("#Project")).toBe(true);
  });

  it("reads headings and counts words", () => {
    expect(parseHeadings("# One\ntext\n## Two ##\n```\n# not\n```")).toEqual([
      { level: 1, text: "One", line: 1 },
      { level: 2, text: "Two", line: 3 },
    ]);
    expect(textStats("---\ntags: x\n---\nZażółć gęślą jaźń")).toEqual({ words: 3, characters: 15, readingMinutes: 1 });
    expect(textStats("").readingMinutes).toBe(0);
    expect(linkKey("./Notes/Plan.MD")).toBe("notes/plan");
  });
});

describe("frontMatterProperties", () => {
  it("reads scalars, inline lists and block lists", () => {
    const text = "---\ntitle: Plan\ntags: [work, 'urgent']\naliases:\n  - Roadmap\n  - Goals\n---\n# Plan\n";
    expect(frontMatterProperties(text)).toEqual([
      { key: "title", value: "Plan" },
      { key: "tags", value: "work, urgent" },
      { key: "aliases", value: "Roadmap, Goals" },
    ]);
  });

  it("is empty without front matter", () => {
    expect(frontMatterProperties("# Just text")).toEqual([]);
  });
});
