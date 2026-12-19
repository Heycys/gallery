// Tab as spaces, for a language whose indentation is spaces alone (YAML: a tab in its indentation is an error, TAB_AS_INDENT; MF-8's
// review: one Tab on a YAML page wrote broken YAML to the disk at once). A part of ./lang-yaml.mjs and of ./index.mjs languageBase
// (the page has it before the language's chunk comes); a .txt page keeps its tab (./index.mjs: insertTab).
//   - Tab with no selection: spaces up to the next indent stop (two columns), at each caret;
//   - Tab with a selection: its lines indented by a unit (indentMore), as the editor's own;
//   - Shift+Tab: the lines' indentation less a unit (indentLess).
import { indentLess, indentMore } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { EditorSelection, Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";

const UNIT = 2;

function tabAsSpaces(view) {
  const { state } = view;
  if (state.readOnly) return false;
  if (state.selection.ranges.some((range) => !range.empty)) return indentMore(view);
  view.dispatch(state.update(state.changeByRange((range) => {
    const column = range.head - state.doc.lineAt(range.head).from;
    const spaces = " ".repeat(UNIT - (column % UNIT));
    return { changes: { from: range.head, insert: spaces }, range: EditorSelection.cursor(range.head + spaces.length) };
  }), { scrollIntoView: true, userEvent: "input.indent" }));
  return true;
}

/** Tab and Shift+Tab of an indentation of spaces (above), before the editor's own keys; its indent unit two spaces. */
export const spacesForTab = () => [indentUnit.of(" ".repeat(UNIT)), Prec.high(keymap.of([{ key: "Tab", run: tabAsSpaces }, { key: "Shift-Tab", run: indentLess }]))];
