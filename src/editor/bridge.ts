// The editor of the open note, for actions that start outside it (templates, the command palette, pasted files).
import type { EditorView } from "@codemirror/view";

export const editorBridge: { current: EditorView | null } = { current: null };

/** Replaces the selection of the open editor with `text`; false when no note is open. */
export function insertText(text: string): boolean {
  const view = editorBridge.current;
  if (!view) return false;
  view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true });
  view.focus();
  return true;
}
