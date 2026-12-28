// The 批注 of a Markdown file on its source view (md-notes-source; docs/folders.md "Notes on a Markdown file"): a small dot in the
// line numbers' gutter at each note's first line (the warm ink of a note's underline on the document's page, no line round it; a
// note shown, the stronger one; one resolved, faint), its words marked as a note's words are on the page (a faint warm fill under a
// 2px underline: a note on words whose characters the page found in its lines), else the background of its lines (a note on a
// block, or one whose words the page could not tell apart there). The page says which (`setNotes`), in places of the text the
// editor holds now; the marks follow the reader's typing as any text does (mapped through each change) until it says again.
// No extension of this module is in an editor until a file has a note (D14: the page appends it with its first, appendNotes).

import { RangeSet, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutterLineClass } from "@codemirror/view";

/**
 * The effect that sets the marks: { notes: [{ from, to, words: [[from, to]] | null, hot, done }], hot }: each note's lines (`from`
 * the start of its first line, `to` the end of its last, places of the editor's text now), the ranges of its words where the page
 * found them (none: its lines' background), whether it is the one shown (`hot`) and whether it is resolved (`done`).
 */
export const setNotes = StateEffect.define();

class Dot extends GutterMarker {
  constructor(kind) {
    super();
    this.elementClass = kind;
  }

  eq(other) {
    return other.elementClass === this.elementClass;
  }
}
const DOTS = { rest: new Dot("cm-note-at"), hot: new Dot("cm-note-at cm-note-at-hot"), done: new Dot("cm-note-at cm-note-at-done") };
const LINE = { rest: Decoration.line({ class: "cm-note-line" }), hot: Decoration.line({ class: "cm-note-line cm-note-line-hot" }), done: Decoration.line({ class: "cm-note-line cm-note-line-done" }) };
const WORDS = { rest: Decoration.mark({ class: "cm-note-words" }), hot: Decoration.mark({ class: "cm-note-words cm-note-words-hot" }), done: Decoration.mark({ class: "cm-note-words cm-note-words-done" }) };

const lookOf = (note) => (note.hot ? "hot" : note.done ? "done" : "rest");
const within = (doc, at) => Math.max(0, Math.min(doc.length, at));

function build(doc, { notes = [] } = {}) {
  const lines = new Map(); // line start -> the strongest look of a background there
  const dots = new Map(); // first line's start -> the strongest look there
  const words = [];
  const rank = { done: 0, rest: 1, hot: 2 };
  const stronger = (map, at, look) => {
    if (!map.has(at) || rank[look] > rank[map.get(at)]) map.set(at, look);
  };
  for (const note of notes) {
    if (!Number.isInteger(note?.from) || !Number.isInteger(note?.to)) continue;
    const look = lookOf(note);
    const first = doc.lineAt(within(doc, note.from));
    const last = doc.lineAt(within(doc, Math.max(note.from, note.to)));
    stronger(dots, first.from, look);
    const ranges = Array.isArray(note.words) ? note.words.filter((range) => Array.isArray(range) && range[1] > range[0]) : [];
    if (ranges.length) {
      for (const [from, to] of ranges) words.push([within(doc, from), within(doc, to), look]);
    } else {
      for (let number = first.number; number <= last.number; number++) stronger(lines, doc.line(number).from, look);
    }
  }
  const marks = new RangeSetBuilder();
  const decorations = [...[...lines].map(([at, look]) => [at, at, LINE[look], 0]), ...words.filter(([from, to]) => to > from).map(([from, to, look]) => [from, to, WORDS[look], 1])];
  // In the order a RangeSetBuilder takes them: by where they start, a line's decoration before a mark there.
  decorations.sort((a, b) => a[0] - b[0] || a[3] - b[3] || a[1] - b[1]);
  for (const [from, to, decoration] of decorations) marks.add(from, to, decoration);
  const gutter = new RangeSetBuilder();
  for (const [at, look] of [...dots].sort((a, b) => a[0] - b[0])) gutter.add(at, at, DOTS[look]);
  return { marks: marks.finish(), dots: gutter.finish() };
}

const field = StateField.define({
  create: () => ({ marks: Decoration.none, dots: RangeSet.empty }),
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setNotes)) return build(transaction.state.doc, effect.value);
    return transaction.docChanged ? { marks: value.marks.map(transaction.changes), dots: value.dots.map(transaction.changes) } : value;
  },
  provide: (self) => [EditorView.decorations.from(self, (value) => value.marks), gutterLineClass.from(self, (value) => value.dots)],
});

// Their look: the page's variables (src/editor/page/look.mjs TOKENS: --ge-note…), so the workbench's theme follows. The dot stands in
// the room right of the line's number (its gutter element's 12px padding: a gutter clips what goes outside it), as an editor's
// change marks do.
const LOOK = EditorView.theme({
  ".cm-lineNumbers .cm-gutterElement.cm-note-at": { position: "relative", cursor: "pointer" },
  ".cm-lineNumbers .cm-gutterElement.cm-note-at::after": {
    content: '""', position: "absolute", right: "3px", top: "50%", width: "6px", height: "6px", marginTop: "-3px", borderRadius: "50%", backgroundColor: "var(--ge-note-line)",
  },
  ".cm-lineNumbers .cm-gutterElement.cm-note-at-hot::after": { backgroundColor: "var(--ge-note-hot-line)" },
  ".cm-lineNumbers .cm-gutterElement.cm-note-at-done::after": { opacity: "0.45" },
  ".cm-note-line": { backgroundColor: "var(--ge-note)" },
  ".cm-note-line-hot": { backgroundColor: "var(--ge-note-hot)" },
  ".cm-note-line-done": { backgroundColor: "transparent" },
  ".cm-note-words": { backgroundColor: "var(--ge-note)", textDecoration: "underline 2px var(--ge-note-line)", textUnderlineOffset: "3px" },
  ".cm-note-words-hot": { backgroundColor: "var(--ge-note-hot)", textDecorationColor: "var(--ge-note-hot-line)" },
  ".cm-note-words-done": { backgroundColor: "transparent", textDecorationColor: "var(--ge-line)" },
  "@media print": { ".cm-note-words, .cm-note-line": { backgroundColor: "transparent", textDecoration: "none" } },
});

/** The extension that draws the marks (none until `setNotes` says which). */
export const noteMarks = [field, LOOK];

/**
 * The marks of editor `view` set (`value`: setNotes'), the extension appended first where it is not in it yet (the first note a
 * file has: D14).
 */
export function showNotes(view, value) {
  if (view.state.field(field, false) === undefined) view.dispatch({ effects: StateEffect.appendConfig.of(noteMarks) });
  view.dispatch({ effects: setNotes.of(value) });
}

/** The words and lines of `state` between `from` and `to` that hold a note not resolved, each put(from, to) (the preview strip's: ./strip.mjs). */
export function notesWithin(state, from, to, put) {
  state.field(field, false)?.marks.between(from, to, (start, end, { spec }) => {
    if (!spec.class.endsWith("-done")) put(start, end > start ? end : state.doc.lineAt(start).to);
  });
}
