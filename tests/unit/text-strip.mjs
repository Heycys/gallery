import assert from "node:assert/strict";
import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { setDiagnostics } from "@codemirror/lint";
import { SearchQuery, openSearchPanel, search, setSearchQuery } from "@codemirror/search";
import { EditorSelection, EditorState } from "@codemirror/state";
import { tags } from "@lezer/highlight";
import { noteMarks, setNotes } from "../../src/editor/surface/notes.mjs";
import { stripChange, stripMarks, stripTints } from "../../src/editor/surface/strip.mjs";

// What a text page's preview strip draws of its editor (src/editor/surface/strip.mjs; docs/folders.md "The preview strip"), read from
// the editor's state, no browser: the colors of the characters of a stretch of the text, the places marked in it, and which updates
// draw it again. The strip itself is a scenario's (tests/browser/scenarios/folder-text-strip.mjs).

const doc = `const one = "words"; // said\n${"let x = 1;\n".repeat(50)}`;
const start = EditorState.create({ doc, extensions: [javascript(), search({ createPanel: () => ({ dom: null }) }), noteMarks, EditorState.allowMultipleSelections.of(true)] });

// ---------- the colors ----------
{
  const tints = stripTints([{ tag: tags.keyword, color: "red" }, { tag: tags.string, color: "green" }, { tag: tags.comment, color: "grey" }, { tag: tags.definition(tags.variableName), color: "red" }]);
  assert.deepEqual(tints.colours, ["var(--tv-text)", "red", "green", "grey"], "the text's own first, a color once");
  ensureSyntaxTree(start, doc.length, 5000);
  const of = (from, to) => {
    const out = new Uint8Array(to - from).fill(9);
    tints.fill(start, from, to, out);
    return [...out].join("");
  };
  const line = `${"1".repeat(5)}0${"1".repeat(3)}000${"2".repeat(7)}00${"3".repeat(7)}`;
  assert.equal(of(0, 28), line, "a keyword, a name defined, a string, a comment; what has no token is 0");
  assert.equal(of(2, 15), line.slice(2, 15), "a stretch that begins and ends within a token");
}

// ---------- the places marked ----------
const marksOf = (state, from = 0, to = state.doc.length) => {
  const out = [];
  stripMarks(state, from, to, (...mark) => out.push(mark));
  return out;
};
{
  assert.deepEqual(marksOf(start), [], "a caret marks nothing");
  const selected = start.update({ selection: EditorSelection.create([EditorSelection.range(2, 40), EditorSelection.cursor(60), EditorSelection.range(90, 80)]) }).state;
  assert.deepEqual(marksOf(selected), [["select", 2, 40], ["select", 80, 90]]);
  assert.deepEqual(marksOf(selected, 30, 85), [["select", 30, 40], ["select", 80, 85]], "cut to the stretch asked for");

  // The find bar's matches, while it is open.
  const view = { state: start, dispatch(...specs) { this.state = this.state.update(...specs).state; }, focus() {}, dom: null };
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "let" })) });
  assert.deepEqual(marksOf(view.state), [], "a query with no find bar");
  try { openSearchPanel(view); } catch {} // the bar's own field is no part of this (no DOM)
  assert.equal(marksOf(view.state).filter(([kind]) => kind === "find").length, 50);
  assert.deepEqual(marksOf(view.state, 0, 32), [["find", 29, 32]]);

  // A file's 批注: its words where they are known, else its lines whole; none of one resolved.
  const noted = start.update({ effects: setNotes.of({ notes: [
    { from: 0, to: 28, words: [[6, 9]], hot: false, done: false },
    { from: 29, to: 50, words: null, hot: true, done: false },
    { from: 62, to: 72, words: [[62, 65]], hot: false, done: true },
  ] }) }).state;
  assert.deepEqual(marksOf(noted), [["note", 6, 9], ["note", 29, 39], ["note", 40, 50]]);

  // A YAML's or a JSON's syntax problems.
  const wrong = start.update(setDiagnostics(start, [{ from: 6, to: 9, severity: "error", message: "x" }])).state;
  assert.deepEqual(marksOf(wrong), [["problem", 6, 9]]);
  assert.deepEqual(marksOf(wrong, 20, 40), []);
}

// ---------- which updates draw it ----------
{
  const change = (spec, state = start) => {
    const transaction = state.update(spec);
    return stripChange({ startState: state, state: transaction.state, docChanged: transaction.docChanged, selectionSet: Boolean(transaction.selection), transactions: [transaction] });
  };
  const selected = start.update({ selection: { anchor: 0, head: 5 } }).state;
  assert.equal(change({ changes: { from: 0, insert: "x" } }), "text");
  assert.equal(change({ selection: { anchor: 4 } }), null, "a caret moved: nothing drawn");
  assert.equal(change({ selection: { anchor: 4, head: 9 } }), "marks");
  assert.equal(change({ selection: { anchor: 4 } }, selected), "marks", "a selection gone");
  assert.equal(change({ effects: setSearchQuery.of(new SearchQuery({ search: "a" })) }), "marks");
}
console.log("The preview strip reads its colors and marks from the editor's state");
