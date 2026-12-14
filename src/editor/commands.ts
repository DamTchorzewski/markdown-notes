// Formatting commands of the editor: Ctrl/Cmd+B, Ctrl/Cmd+I and Ctrl/Cmd+K (a link around the selection).
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

/** Wraps every selection in `mark` (or removes it when already wrapped); an empty selection gets `mark|mark`. */
export function toggleWrap(view: EditorView, mark: string): boolean {
  const { state } = view;
  const n = mark.length;
  view.dispatch(
    state.changeByRange((range) => {
      const before = state.sliceDoc(range.from - n, range.from);
      const after = state.sliceDoc(range.to, range.to + n);
      if (before === mark && after === mark) {
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ],
          range: EditorSelection.range(range.from - n, range.to - n),
        };
      }
      return {
        changes: [
          { from: range.from, insert: mark },
          { from: range.to, insert: mark },
        ],
        range: EditorSelection.range(range.from + n, range.to + n),
      };
    }),
  );
  return true;
}

/** Ctrl/Cmd+K with a selection: `[text](|)`; without one the key is left to the command palette. */
export function linkSelection(view: EditorView): boolean {
  const { state } = view;
  if (state.selection.ranges.every((r) => r.empty)) return false;
  view.dispatch(
    state.changeByRange((range) => {
      if (range.empty) return { range };
      const text = state.sliceDoc(range.from, range.to);
      const isUrl = /^(https?:\/\/|mailto:)\S+$/.test(text);
      const insert = isUrl ? `[](${text})` : `[${text}]()`;
      const cursor = isUrl ? range.from + 1 : range.from + text.length + 3;
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(cursor) };
    }),
  );
  return true;
}
