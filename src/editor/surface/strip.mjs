// What the preview strip (src/editor/page/text-view/strip.mjs; docs/folders.md "Plain text" "The preview strip") draws of an editor:
// the colors of its text as the syntax tree CodeMirror holds already says them (nothing is parsed for it: what the tree does not
// reach yet is in the text's own color until it does), and the places marked in it: what is selected, the find bar's matches, a
// file's 批注, a YAML's syntax problems. Read for the lines the strip shows alone, never of the whole text.

import { getSearchQuery, searchPanelOpen } from "@codemirror/search";
import { syntaxTree } from "@codemirror/language";
import { forEachDiagnostic } from "@codemirror/lint";
import { highlightTree, tagHighlighter } from "@lezer/highlight";
import { notesWithin } from "./notes.mjs";

const MATCHES_MOST = 2000; // the matches marked in the strip, at most
const MATCHES_MS = 6; // and the time they are looked for, at most (a slow regular expression over long lines)

/**
 * The colors of highlight style `specs` (CodeMirror's HighlightStyle.specs): { colours (CSS colors: the text's own first), fill(state,
 * from, to, out) (out[at - from] the place in `colours` of the character at `at`, 0 where no token is) }.
 */
export function stripTints(specs) {
  const colours = ["var(--tv-text)"];
  const highlighter = tagHighlighter(specs.map(({ tag, color }) => {
    if (!colours.includes(color)) colours.push(color);
    return { tag, class: String(colours.indexOf(color)) };
  }));
  return {
    colours,
    fill(state, from, to, out) {
      out.fill(0, 0, to - from);
      // A character of several tags has a class each: the last one's, as the cascade has it.
      highlightTree(syntaxTree(state), highlighter, (start, end, classes) => out.fill(Number(classes.slice(classes.lastIndexOf(" ") + 1)), Math.max(start, from) - from, Math.min(end, to) - from), from, to);
    },
  };
}

/** Whether an update of the editor changes what the strip draws: its text or colors ("text"), its marks ("marks"), or neither (null). */
export function stripChange(update) {
  if (update.docChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) return "text";
  const selected = (state) => state.selection.ranges.some((range) => !range.empty);
  const marked = update.selectionSet && (selected(update.startState) || selected(update.state)); // a caret moved alone marks nothing
  return marked || update.transactions.some((transaction) => transaction.effects.length) ? "marks" : null;
}

/** The places marked between `from` and `to` of `state`, each put(kind, from, to): "select", "note", "find", "problem", in the order they are drawn. */
export function stripMarks(state, from, to, put) {
  const within = (kind, start, end) => start <= to && end >= from && put(kind, Math.max(start, from), Math.min(end, to));
  for (const range of state.selection.ranges) if (!range.empty) within("select", range.from, range.to);
  notesWithin(state, from, to, (start, end) => within("note", start, end));
  if (searchPanelOpen(state)) {
    const query = getSearchQuery(state);
    if (query.search && query.valid) {
      const until = performance.now() + MATCHES_MS;
      const cursor = query.getCursor(state, from, to);
      for (let found = 0, next = cursor.next(); !next.done && found < MATCHES_MOST && performance.now() < until; found++, next = cursor.next()) within("find", next.value.from, next.value.to);
    }
  }
  forEachDiagnostic(state, (_problem, start, end) => within("problem", start, end));
}
