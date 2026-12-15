// The Board view of a note (M8): its task lists as a Kanban board, read from and written back to the Markdown.
//
// - Columns are the headings of one level: the highest level whose sections hold tasks. Headings of that level with
//   no tasks are empty columns (a card can be moved into them). Tasks before the first such heading form a first
//   column without a heading.
// - A card is a `- [ ]` / `- [x]` item at the left margin of its list, with the lines indented under it (sub-tasks,
//   notes), which move with it.
// - Every change returns the new text; the rest of the file stays byte for byte.

export interface Card {
  /** The line of the item, 0-based. */
  line: number;
  /** Lines of the card (the item and what is indented under it). */
  size: number;
  text: string;
  done: boolean;
}

export interface Column {
  title: string | null;
  /** The heading line, or null for the tasks before the first heading. */
  heading: number | null;
  cards: Card[];
}

const TASK = /^([-*+]) \[([ xX])\] (.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

interface Scan {
  lines: string[];
  headings: { line: number; level: number; title: string }[];
  tasks: Card[];
}

function scan(text: string): Scan {
  const lines = text.split("\n");
  const headings: Scan["headings"] = [];
  const tasks: Card[] = [];
  let fence: string | null = null;
  // A front matter block is not part of the note's body.
  let start = 0;
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === "---");
    if (end > 0) start = end + 1;
  }
  for (let i = start; i < lines.length; i++) {
    const line = (lines[i] ?? "").replace(/\r$/, "");
    const open = FENCE.exec(line);
    if (fence) {
      if (open?.[1] === fence) fence = null;
      continue;
    }
    if (open) {
      fence = open[1] ?? null;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      headings.push({ line: i, level: heading[1]?.length ?? 1, title: heading[2] ?? "" });
      continue;
    }
    const task = TASK.exec(line);
    if (task) {
      let size = 1;
      while (i + size < lines.length) {
        const next = (lines[i + size] ?? "").replace(/\r$/, "");
        if (next.trim() === "" || !/^\s/.test(next)) break;
        size++;
      }
      tasks.push({ line: i, size, text: task[3] ?? "", done: task[2] !== " " });
      i += size - 1;
    }
  }
  return { lines, headings, tasks };
}

/** The columns of the board; empty when the note has no tasks. */
export function parseBoard(text: string): Column[] {
  const { headings, tasks } = scan(text);
  if (tasks.length === 0) return [];
  const before = (line: number, level: number) => {
    let found: Scan["headings"][number] | null = null;
    for (const h of headings) {
      if (h.line > line) break;
      if (h.level <= level) found = h;
    }
    return found;
  };
  // The level of the headings that hold most tasks directly (the higher level on a tie).
  const counts = new Map<number, number>();
  for (const task of tasks) {
    const owner = before(task.line, 6);
    if (owner) counts.set(owner.level, (counts.get(owner.level) ?? 0) + 1);
  }
  let level = 0;
  for (const [l, n] of counts) if (n > (counts.get(level) ?? 0) || (n === counts.get(level) && l < level)) level = l;
  if (level === 0) return [{ title: null, heading: null, cards: tasks }];
  // Tasks outside every section of that level: a first column, named after the heading above them, if any.
  const loose = tasks.filter((t) => before(t.line, level)?.level !== level);
  const columns: Column[] = [];
  if (loose.length > 0) {
    const above = before(loose[0]?.line ?? 0, level);
    columns.push({ title: above?.title ?? null, heading: above?.line ?? null, cards: loose });
  }
  for (const h of headings.filter((x) => x.level === level)) {
    columns.push({ title: h.title, heading: h.line, cards: tasks.filter((t) => before(t.line, level) === h) });
  }
  return columns;
}

/** Ticks or unticks the card on `line`. */
export function toggleCard(text: string, line: number): string {
  const lines = text.split("\n");
  const current = lines[line];
  if (current === undefined) return text;
  const match = TASK.exec(current.replace(/\r$/, ""));
  if (!match) return text;
  lines[line] = current.replace(/^([-*+]) \[([ xX])\]/, (_, bullet: string, mark: string) =>
    mark === " " ? `${bullet} [x]` : `${bullet} [ ]`,
  );
  return lines.join("\n");
}

/** Where a card dropped into `column` goes: after its last card, else after the heading (and one blank line). */
function insertionLine(lines: string[], column: Column): number {
  const last = column.cards.at(-1);
  if (last) return last.line + last.size;
  if (column.heading === null) return 0;
  let at = column.heading + 1;
  if ((lines[at] ?? "").trim() === "") at++;
  return at;
}

/** Moves the card on `line` to the end of the column at `to` (an index into `parseBoard(text)`). */
export function moveCard(text: string, line: number, to: number): string {
  const columns = parseBoard(text);
  const target = columns[to];
  const card = columns.flatMap((c) => c.cards).find((c) => c.line === line);
  if (!target || !card || target.cards.some((c) => c.line === line)) return text;
  const lines = text.split("\n");
  let at = insertionLine(lines, target);
  const block = lines.slice(card.line, card.line + card.size);
  if (at > card.line) at -= card.size;
  lines.splice(card.line, card.size);
  lines.splice(at, 0, ...block);
  return lines.join("\n");
}

/** Adds an unticked card with `label` at the end of the column at `to`. */
export function addCard(text: string, to: number, label: string): string {
  const columns = parseBoard(text);
  const target = columns[to];
  const clean = label.replace(/\s+/g, " ").trim();
  if (!target || !clean) return text;
  const lines = text.split("\n");
  lines.splice(insertionLine(lines, target), 0, `- [ ] ${clean}`);
  return lines.join("\n");
}
