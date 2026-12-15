// The tabs of the right-hand panel (M11) and the one remembered between sessions.

export type RightTab = "note" | "graph" | "ask";
export const RIGHT_TABS: RightTab[] = ["note", "graph", "ask"];
export const TAB_KEY = "markdown-notes.right-tab";

export function savedTab(): RightTab {
  const value = localStorage.getItem(TAB_KEY);
  return RIGHT_TABS.includes(value as RightTab) ? (value as RightTab) : "note";
}
