import { describe, expect, it } from "vitest";

import { addCard, moveCard, parseBoard, toggleCard } from "./board";

const NOTE = `---
tags: [work]
---
# Sprint

- [ ] loose idea

## To do

- [ ] Write the plan
  - sub-step
- [ ] Ask for review

## Doing

- [x] Set up CI

## Done

\`\`\`md
- [ ] not a task, inside code
\`\`\`
`;

describe("board", () => {
  it("makes a column of each heading that holds tasks, with empty siblings", () => {
    const columns = parseBoard(NOTE);
    expect(columns.map((c) => c.title)).toEqual(["Sprint", "To do", "Doing", "Done"]);
    expect(columns[1]?.cards.map((c) => [c.text, c.done, c.size])).toEqual([
      ["Write the plan", false, 2],
      ["Ask for review", false, 1],
    ]);
    expect(columns[2]?.cards[0]?.done).toBe(true);
    expect(columns[3]?.cards).toEqual([]);
  });

  it("has a column without a heading when there are no headings", () => {
    expect(parseBoard("- [ ] a\n- [x] b\n").map((c) => [c.title, c.cards.length])).toEqual([[null, 2]]);
    expect(parseBoard("# Only text\n\nNo tasks.")).toEqual([]);
  });

  it("ticks a card and leaves the rest of the file alone", () => {
    const line = parseBoard(NOTE)[1]?.cards[1]?.line ?? -1;
    const next = toggleCard(NOTE, line);
    expect(next).toContain("- [x] Ask for review");
    expect(next.replace("- [x] Ask for review", "- [ ] Ask for review")).toBe(NOTE);
  });

  it("moves a card with its indented lines to another column", () => {
    const card = parseBoard(NOTE)[1]?.cards[0];
    const moved = moveCard(NOTE, card?.line ?? -1, 2);
    const columns = parseBoard(moved);
    expect(columns[1]?.cards.map((c) => c.text)).toEqual(["Ask for review"]);
    expect(columns[2]?.cards.map((c) => c.text)).toEqual(["Set up CI", "Write the plan"]);
    expect(moved).toContain("- [ ] Write the plan\n  - sub-step\n");
  });

  it("moves a card into an empty column and back up the file", () => {
    const card = parseBoard(NOTE)[2]?.cards[0];
    const done = moveCard(NOTE, card?.line ?? -1, 3);
    expect(parseBoard(done)[3]?.cards.map((c) => c.text)).toEqual(["Set up CI"]);
    expect(parseBoard(done)[2]?.cards).toEqual([]);
    const back = parseBoard(done)[3]?.cards[0];
    const first = moveCard(done, back?.line ?? -1, 1);
    expect(parseBoard(first)[1]?.cards.map((c) => c.text)).toEqual(["Write the plan", "Ask for review", "Set up CI"]);
  });

  it("adds a card at the end of a column", () => {
    const next = addCard(NOTE, 3, "  Ship it  ");
    expect(parseBoard(next)[3]?.cards.map((c) => c.text)).toEqual(["Ship it"]);
    expect(addCard(NOTE, 3, "   ")).toBe(NOTE);
  });
});
