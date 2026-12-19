import { selectionEnd } from "../../../shared/line-reference.mjs";
import { cutWords } from "../../../shared/presence.mjs";

// Where the reader is in a text page, for gallery status (A9 of the workbench plan; shared/presence.mjs, docs/workbench.md "Status"):
// the line and column of the caret, or the words selected and the lines they span, told to the workbench (session.mjs `focus`), which
// reports them to the server with its tab's other facts, and `gallery status` says them as a file's lines (`src/a.ts:40:7`,
// `src/a.ts:40-45`). Any text page's: code, a .txt, a JSON, a YAML, a CSV's or JSONL's raw lines, a Markdown's or a plain page's
// source, a large Markdown shown as its text; one past 20 MB (the streamed window) has no editor to ask and says nothing.
//
// Given: `view` (CodeMirror's EditorView), `tell({ caret, selection })` (the workbench's `focus`), `version()` (the hash of the bytes
// the page's text is of: what `gallery status` compares with the file now, to say that the lines may have moved). Nothing is told
// before the reader did something in the page (a caret at the first line that nobody put there is no answer to "where am I"), and
// nothing while nothing changed: the selection is read 250 ms after the last event that may have moved it, as the document page's
// is (../focus.mjs). A line is as the editor numbers it (a CRLF, LF or CR each ending one), a column counts characters from 1.

const AFTER = 250;
/** The words of the selection asked of the editor, at most (the report cuts them to 200 characters). */
const WORDS_FROM = 4000;

/** The caret's report and the selection's of `view` now: { caret, selection }, one of them null. */
export function placeOf(view, version = () => null) {
  const { doc, selection } = view.state;
  const main = selection.main;
  const base = version();
  const at = (position) => {
    const line = doc.lineAt(position);
    return { line: line.number, column: position - line.from + 1, row: line };
  };
  if (main.empty) {
    const here = at(main.head);
    const words = cutWords(here.row.text);
    return { caret: { block: null, text: words.text, line: here.line, column: here.column, ...(base ? { version: base } : {}) }, selection: null };
  }
  const [from, to] = [main.from, main.to];
  const start = at(from);
  // A selection that ends right after a line's ending (a triple click, shift+down) ends on that line, at the end of its words (the
  // rule a copied reference's lines follow too: src/shared/line-reference.mjs).
  const last = at(selectionEnd(doc, from, to));
  const words = cutWords(doc.sliceString(from, Math.min(to, from + WORDS_FROM)));
  return {
    caret: null,
    selection: { kind: "text", blocks: [], text: words.text, length: to - from, lines: { line: start.line, column: start.column, endLine: last.line, endColumn: last.column }, ...(base ? { version: base } : {}) },
  };
}

/** Watch the reader's place in `view`: { now() (tell it now), touch() (the reader did something: tell from now on), stop() }. */
export function watchPlace({ view, tell, version }) {
  let last = null;
  let timer = 0;
  let touched = false;
  const shown = () => view.dom.isConnected && view.dom.getClientRects().length > 0;
  const read = () => {
    timer = 0;
    if (!touched || !shown()) return;
    const where = placeOf(view, version);
    const key = JSON.stringify(where);
    if (key === last) return;
    last = key;
    tell(where);
  };
  const soon = () => {
    if (!timer) timer = setTimeout(read, AFTER);
  };
  const press = () => {
    touched = true;
    soon();
  };
  for (const type of ["pointerdown", "keydown", "focusin"]) view.dom.addEventListener(type, press, { capture: true, passive: true });
  for (const type of ["selectionchange", "pointerup", "keyup", "focusout"]) document.addEventListener(type, soon, { capture: true, passive: true });
  return {
    /** Tell now (the page is ready, or the workbench asks again). */
    now() {
      last = null;
      clearTimeout(timer);
      read();
    },
    /** The reader (or a command of theirs: reveal-line) put the selection somewhere: told from now on. */
    touch: press,
    stop() {
      clearTimeout(timer);
      for (const type of ["pointerdown", "keydown", "focusin"]) view.dom.removeEventListener(type, press, { capture: true });
      for (const type of ["selectionchange", "pointerup", "keyup", "focusout"]) document.removeEventListener(type, soon, { capture: true });
    },
  };
}
