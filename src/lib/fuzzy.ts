/**
 * A small fuzzy match for the command palette: every character of `query` must appear in `text` in order.
 * Higher is better; consecutive characters, word starts and an early first match score more. `null` = no match.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase();
  const s = text.toLowerCase();
  if (!q) return 0;
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const ch of q) {
    const at = s.indexOf(ch, from);
    if (at < 0) return null;
    if (at === previous + 1) score += 5;
    if (at === 0 || /[\s/_\-.]/.test(s[at - 1] ?? "")) score += 3;
    score -= Math.min(at - from, 10) * 0.1;
    previous = at;
    from = at + 1;
  }
  if (s.startsWith(q)) score += 10;
  return score - s.length * 0.01;
}
