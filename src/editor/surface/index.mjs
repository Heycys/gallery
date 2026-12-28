// The text surface (docs/render.md "The text surface"): CodeMirror 6 as
// Gallery's plain text pages use it, built by src/render/surface-build.mjs into kit/surface/ (surface.js, this module and what it
// imports; lang-json.js and lang-yaml.js, a language each, their own chunks, loaded when a page asks for one; chunk-<hash>.js what
// they share). No page imports it but the text page's module (src/editor/page/text-view/), by the stamped address its config
// gives (`await import(config.surface)`): a Markdown, data or Gallery page never loads a byte of it (the zero startup tax).
//
// What a page makes of it: createTextSurface (an editor of a text with no byte-order mark and "\n" line breaks: the page keeps
// the way back to the file's own, src/shared/text-units.mjs textLayout), its look Gallery's (the code block's font and size, its
// line height, the line numbers' grey, the document's selection blue: the page's CSS variables), its words the page's (`phrases`:
// CodeMirror's English phrases in the UI's language), its styles carrying the page's nonce (EditorView.cspNonce). CodeMirror's
// own classes (ChangeSet, Text, Transaction…) are exported too: the page's batches compose its changes (text-view/saving.mjs).

import { Annotation, ChangeSet, Compartment, EditorSelection, EditorState, StateEffect, StateField, Text, Transaction } from "@codemirror/state";
import { EditorView, drawSelection, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentLess, insertTab, redo, undo, undoDepth } from "@codemirror/commands";
import { closeSearchPanel, highlightSelectionMatches, openSearchPanel, search, searchKeymap, searchPanelOpen } from "@codemirror/search";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { forEachDiagnostic, lintGutter, linter, setDiagnostics } from "@codemirror/lint";
import { tags } from "@lezer/highlight";
import { createFindPanel } from "./find.mjs";
import { spacesForTab } from "./indent.mjs";
import { cutMarks, setCuts } from "./cuts.mjs";
import { stripTints } from "./strip.mjs";
// A Markdown file's 批注 on its source view (md-notes-source): appended to an editor with a file's first note (./notes.mjs).
export { noteMarks, setNotes, showNotes } from "./notes.mjs";
// What the text page's preview strip draws of the editor.
export { stripChange, stripMarks } from "./strip.mjs";

export { Annotation, ChangeSet, Compartment, EditorSelection, EditorState, EditorView, Text, Transaction, cutMarks, closeSearchPanel, forEachDiagnostic, lintGutter, linter, openSearchPanel, redo, setCuts, searchPanelOpen, setDiagnostics, undo, undoDepth };

/** A transaction of the page's own (the file read again, a version restored): no edit of the reader's, nothing to save. */
export const fromFile = Annotation.define();

// ---------- the reader's undo across the file's own text (MF-3's review #12) ----------
// The file's text taken into the editor (fromFile) is no step of the reader's undo: CodeMirror maps their steps through it, exact
// where it changed other places than theirs (another program's line appended, the reader's word further up undone as it was).
// Where it changed what their steps changed (a line they deleted written back by another program), an undo would apply their
// step to a text it was not made of (that line twice, and saved): so the steps go, the undo starting again at the file's text;
// and whenever the reader chose the file's text over theirs (载入磁盘上的版本, a version restored), whatever it changed.
// `stepRanges` keeps where the reader's own changes (typed, undone, redone) stand in the text now, mapped through every change,
// in two kinds (the recheck of MF-3, its fourth and ninth):
//   - where they took text away (a deletion, a selection typed over: `cut`, with the text it took away), a place their undo puts
//     text back at: a change of the file's on it or at either end of it touches it (one put right there may be what they took
//     away written back, an undo would put it twice, or one their undo's text would land on the wrong side of); one that slides
//     onto it over text alike from elsewhere (below) touches it only where it puts back there the very text they took away (the
//     recheck's second round, its #1: a line of a log that repeats one line, appended at its end, slid onto a word the reader
//     took out of such a line far up, and their undo was forgotten; the line itself taken out and appended alike is that line
//     written back to the letter: touched, as docs/folders.md says). Two such places one (merged, or past STEP_RANGES_MOST), or
//     what was taken away longer than STEP_TEXT_MOST: not known, touched as before (more steps forgotten, never fewer). Keys
//     taken away one after another at one place (Backspace, Delete) are one place, their text in order;
//   - what they typed and nothing more (`cut` false), which their undo takes out: touched where the file's change, slid, takes some
//     of it away (their line written over by an old copy that kept a line alike next to it), never by text the file's change only
//     puts in, at either end of it or inside it (another program's line appended where the reader's words end, or right before
//     them): CodeMirror maps their undo over it and takes out their characters alone, every other kept, so Ctrl+Z still takes
//     their last word, as docs/folders.md says.
// A change of the file's slides over text alike (the recheck's ninth): "L\n" written back after "a\nL\n" (the least change puts it
// after the line alike) is the same text as "L\n" put where the reader deleted one; its places run from the leftmost to the
// rightmost of such (slidRange). Text only put in is not slid against what the reader typed: wherever among letters alike it is
// taken to be, their undo takes out their characters and keeps it.

/** Forget the reader's steps (with the history taken away and given anew). */
const forgetSteps = StateEffect.define();
const STEP_RANGES_MOST = 400;
const STEP_TEXT_MOST = 100_000;
// Of each kind, sorted, those that touch or overlap one (what was taken away at two places one, not known); too many: one from the
// first to the last (more steps forgotten, never fewer). What they typed and then took away (nothing of it left) goes: its
// deletion is a range of the other kind.
function mergedRanges(ranges) {
  const out = [];
  for (const cut of [true, false]) {
    const sorted = ranges.filter((range) => range[2] === cut && (cut || range[0] < range[1])).sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [from, to, , taken] of sorted) {
      const last = merged[merged.length - 1];
      if (last && from <= last[1]) {
        last[1] = Math.max(last[1], to);
        if (cut) last[3] = null;
      } else merged.push(cut ? [from, to, true, typeof taken === "string" ? taken : null] : [from, to, false]);
    }
    out.push(...(merged.length > STEP_RANGES_MOST ? [[merged[0][0], merged[merged.length - 1][1], cut, ...(cut ? [null] : [])]] : merged));
  }
  return out;
}
/** Where the reader's own changes since their undo began stand in the text: [[from, to, cut, taken]…] (above; `taken` a cut's). */
export const stepRanges = StateField.define({
  create: () => [],
  update(ranges, transaction) {
    if (transaction.effects.some((effect) => effect.is(forgetSteps))) return [];
    if (!transaction.docChanged) return ranges;
    const { changes } = transaction;
    // A place text was taken away grows over text put at its ends; what was typed keeps to its own characters.
    const mapped = ranges.map(([from, to, cut, taken]) => (cut ? [changes.mapPos(from, -1), changes.mapPos(to, 1), true, taken ?? null] : [changes.mapPos(from, 1), changes.mapPos(to, -1), false]));
    if (!transaction.annotation(fromFile)) {
      changes.iterChanges((fromA, toA, fromB, toB) => {
        if (toA === fromA) return void mapped.push([fromB, toB, false]);
        const text = toA - fromA <= STEP_TEXT_MOST ? transaction.startState.doc.sliceString(fromA, toA) : null;
        if (fromB === toB && text !== null) {
          // Taken away right before or after a place they took text away at (Backspace, Delete again): one place, its text in order.
          const at = ranges.findIndex(([from, to, cut, taken]) => cut && from === to && typeof taken === "string" && (from === toA || from === fromA));
          if (at >= 0 && mapped[at][0] === fromB && mapped[at][1] === fromB) {
            const taken = ranges[at][0] === toA ? text + ranges[at][3] : ranges[at][3] + text;
            mapped[at][3] = taken.length <= STEP_TEXT_MOST ? taken : null;
            return;
          }
        }
        mapped.push([fromB, toB, true, text]);
      });
    }
    return mergedRanges(mapped);
  },
});
const SLID_MOST = 256; // the places a change slid onto one of theirs is looked at, at most (more: touched)

/**
 * Where a change of `text` (a string) from `from` to `to` putting `insert` may stand among letters alike: [leftmost from, rightmost
 * to] of the changes that make the same text. It moves a letter left while the last letter it takes away (none: the letter before
 * it) is the last of the text made there, a letter right while the first it takes away (none: the letter after it) is the first
 * of the text made there: a text put slides over letters alike its own (rotated), a range taken away over letters alike it; a change
 * that takes text away and puts other text in only where it is no least change (its first or last letters alike). Pure.
 */
export function slidRange(text, from, to, insert) {
  const cut = to - from;
  const put = insert.length;
  if (!cut && !put) return [from, to];
  // The text made, a letter at a time: what comes before the change, what it puts, what comes after it. The change slid stands at
  // [at, at + cut) of `text` and [at, at + put) of the text made.
  const made = (at) => (at < from ? text.charCodeAt(at) : at < from + put ? insert.charCodeAt(at - from) : text.charCodeAt(at - put + cut));
  let left = from;
  while (left > 0 && text.charCodeAt(left - 1 + cut) === made(left - 1 + put)) left--;
  let right = from;
  while (right + cut < text.length && text.charCodeAt(right) === made(right)) right++;
  return [left, right + cut];
}

/**
 * Whether a change of the file's (`from`–`to` of `state`'s text, putting `insert`) touches a place the reader's steps changed
 * (above): a place they took text away at, where the change is on it or at its ends, or where, slid, it puts back there what they
 * took away; what they typed, where the change slid takes some of it away.
 */
export function touchesSteps(state, from, to, insert = "") {
  const ranges = state.field(stepRanges, false);
  if (!ranges?.length || (from === to && !ranges.some((range) => range[2]))) return false; // text only put in, nothing taken away
  const text = state.doc.toString();
  const [left, right] = slidRange(text, from, to, insert);
  const cut = to - from;
  let made = null;
  // What the change puts in when it stands at `at` (slid there): what the text it makes holds there.
  const putAt = (at) => (made ??= text.slice(0, from) + insert + text.slice(to)).slice(at, at + insert.length);
  return ranges.some(([start, end, isCut, taken]) => {
    if (!isCut) return from < to && left < end && right > start;
    if (from <= end && to >= start) return true;
    if (left > end || right < start) return false;
    if (typeof taken !== "string") return true;
    const low = Math.max(left, start - cut);
    const high = Math.min(right - cut, end);
    if (high - low > SLID_MOST) return true;
    for (let at = low; at <= high; at++) if (putAt(at) === taken) return true;
    return false;
  });
}
/** The reader's undo (CodeMirror's history, in `steps`) and where its steps stand: an editor's extensions. */
export const undoSteps = (steps) => [steps.of(history()), stepRanges];
/** The two transactions that forget the reader's steps (`steps`: their compartment): the history taken away, then given anew. */
export const forgetting = (steps) => [{ effects: steps.reconfigure([]) }, { effects: [steps.reconfigure(history()), forgetSteps.of(null)] }];

// The code block's colors for what a language marks (the kit's --doc-code-token-*: tokens.css), the text's own color for the rest.
const HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "var(--tv-token-comment)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--tv-token-string)" },
  { tag: [tags.keyword, tags.bool, tags.null, tags.atom], color: "var(--tv-token-keyword)" },
  { tag: [tags.number, tags.integer, tags.float], color: "var(--tv-token-constant)" },
  { tag: [tags.propertyName, tags.definition(tags.propertyName), tags.labelName], color: "var(--tv-token-function)" },
  { tag: [tags.punctuation, tags.separator, tags.bracket, tags.squareBracket, tags.brace], color: "var(--tv-token-punctuation)" },
  { tag: [tags.meta, tags.processingInstruction, tags.annotation], color: "var(--tv-token-link)" },
  // What the languages of code files mark (a function and a type's name, an operator, an XML tag and its attributes), in the colors
  // of the same tokens the block of code uses (the function's for a name defined or called, the link's for an operator).
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.typeName, tags.className, tags.namespace], color: "var(--tv-token-function)" },
  { tag: tags.operator, color: "var(--tv-token-link)" },
  { tag: tags.tagName, color: "var(--tv-token-constant)" },
  { tag: tags.attributeName, color: "var(--tv-token-string)" },
  { tag: tags.invalid, color: "var(--ge-red)" },
]);
/** The same colors for the preview strip (./strip.mjs). */
export const tints = stripTints(HIGHLIGHT.specs);

// Gallery's look (above): the variables are the page's (text-view/style.mjs), so a theme the workbench sets follows.
const LOOK = EditorView.theme({
  "&": { color: "var(--tv-text)", backgroundColor: "transparent", fontSize: "var(--tv-size)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--tv-font)", lineHeight: "var(--tv-line)" },
  ".cm-content": { padding: "var(--tv-pad-top) 0 var(--tv-pad-bottom)", caretColor: "var(--tv-caret)" },
  ".cm-line": { padding: "0 var(--tv-pad-side) 0 4px" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--tv-number)", fontSize: "var(--tv-number-size)", paddingLeft: "var(--tv-gutter-left)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 12px 0 0", minWidth: "24px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--tv-caret)", borderLeftWidth: "1.5px" },
  ".cm-selectionBackground": { backgroundColor: "var(--tv-select-blur)" },
  "&.cm-focused .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: "var(--tv-select)" },
  ".cm-content ::selection": { backgroundColor: "transparent" },
  ".cm-selectionMatch": { backgroundColor: "var(--tv-match)" },
  // Every match of the search marked as strongly as the stock panel's 全部 marked them (the stream tier's hit the same), the current one
  // with a ring round it; the words the selection holds, where they stand again, the softer yellow.
  ".cm-searchMatch": { backgroundColor: "var(--tv-match-now)", borderRadius: "2px" },
  ".cm-searchMatch.cm-searchMatch-selected": { outline: "1.5px solid var(--tv-find-ring)", outlineOffset: "0" },
  ".cm-specialChar": { color: "var(--ge-red)" },
  // The find bar (./find.mjs; Mod+F): flat, as the editor's controls are (no line round a field or a button, none when a field is
  // focused, a grey under the pointer). Two rows: what to find and its switches, what to put in its place.
  ".cm-panels": { backgroundColor: "var(--tv-bg)", color: "var(--tv-text)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--ge-line)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--ge-line)" },
  ".cm-panel.cm-search": { padding: "8px 40px 8px 12px", fontFamily: "var(--tv-ui-font)", fontSize: "13px" },
  // One row (find.mjs): the find group and the replace group 16 apart, the second under the first only when the pane is narrow.
  ".cm-search-row": { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: "16px", rowGap: "6px" },
  ".cm-search-group": { display: "flex", alignItems: "center", gap: "4px" },
  ".cm-search-arrows": { display: "flex", alignItems: "center", gap: "0" },
  // CodeMirror's own theme puts a margin round every input, button and label of the panel (.2em .6em .2em 0): none here.
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": { margin: 0 },
  // The find field with its switches inside it: the field's fill on the box, the input itself bare.
  ".cm-search-box": { display: "flex", alignItems: "center", gap: "1px", width: "260px", height: "28px", boxSizing: "border-box", paddingRight: "3px", borderRadius: "var(--ge-r-ctl)", backgroundColor: "var(--ge-field)" },
  ".cm-search-box .cm-textfield": { flex: "1 1 auto", minWidth: 0, width: "auto", backgroundColor: "transparent" },
  ".cm-search-toggle": { flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", width: "22px", height: "22px", padding: 0, border: "none", borderRadius: "var(--ge-r-small)", backgroundColor: "transparent", color: "var(--ge-ico2)", fontFamily: "var(--tv-ui-font)", fontSize: "12px", lineHeight: 1, cursor: "pointer" },
  ".cm-search-toggle:hover": { backgroundColor: "var(--ge-hover)" },
  ".cm-search-toggle[aria-pressed=true]": { backgroundColor: "var(--ge-btn-primary)", color: "var(--ge-btn-primary-text)" },
  ".cm-search-mark-word": { textDecoration: "underline", textUnderlineOffset: "2px" },
  ".cm-search-mark-re": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontWeight: 600 },
  ".cm-textfield": { margin: 0, width: "220px", height: "28px", boxSizing: "border-box", padding: "0 8px", border: "none", borderRadius: "var(--ge-r-ctl)", backgroundColor: "var(--ge-field)", color: "var(--tv-text)", font: "inherit", fontSize: "13px", outline: "none", boxShadow: "none" },
  ".cm-textfield:focus": { outline: "none", boxShadow: "none" },
  ".cm-button": { margin: 0, height: "28px", padding: "0 8px", border: "none", borderRadius: "var(--ge-r-ctl)", backgroundImage: "none", backgroundColor: "transparent", color: "var(--tv-text)", font: "inherit", fontSize: "13px", cursor: "pointer" },
  ".cm-button:hover, .cm-button:focus-visible": { backgroundColor: "var(--ge-hover)", outline: "none" },
  ".cm-button:active": { backgroundColor: "var(--ge-press)", backgroundImage: "none" },
  ".cm-search [name=prev], .cm-search [name=next]": { display: "inline-flex", alignItems: "center", justifyContent: "center", width: "28px", padding: 0, color: "var(--ge-ico2)" },
  ".cm-search-arrow": { width: "18px", height: "18px" },
  ".cm-panel.cm-search [name=close]": { position: "absolute", top: "8px", right: "10px", width: "28px", height: "28px", padding: 0, border: "none", borderRadius: "var(--ge-r-ctl)", backgroundColor: "transparent", color: "var(--ge-ico2)", fontSize: "18px", lineHeight: "28px", cursor: "pointer" },
  ".cm-panel.cm-search [name=close]:hover": { backgroundColor: "var(--ge-hover)" },
});

/**
 * What language `name` gives the editor before its chunk comes (MF-8's review): a YAML's gutter of syntax problems (its first
 * diagnostics may come before the chunk, and a gutter added after them shows no dot till the next) and its Tab as spaces; the
 * chunk's extension (loadLanguage) holds them too, so they stay when it replaces this. Nothing for another.
 */
export const languageBase = (name) => (name === "lang-yaml" ? [lintGutter(), spacesForTab()] : []);

/**
 * A U+FEFF the reader's edit puts first in the text of a file with no mark (`bomless()`: pasted from a source that kept one, the
 * character before it deleted): taken away in the same step (one step of undo with the edit). Written, it would read back as a
 * byte-order mark: the map refuses it (src/shared/text-units.mjs unitsOfChanges, UNFIT) and every edit after it waited behind it
 * (the review of MF-3, its ninth). The file's own text (`fromFile`) as it is.
 */
export function unmarkedText(bomless) {
  return EditorState.transactionFilter.of((transaction) => {
    if (!transaction.docChanged || transaction.annotation(fromFile) || !bomless?.()) return transaction;
    const text = transaction.newDoc;
    let marks = 0;
    while (marks < text.length && text.sliceString(marks, marks + 1) === "﻿") marks++;
    return marks ? [transaction, { changes: { from: 0, to: marks }, sequential: true }] : transaction;
  });
}

// The languages' chunks, by their names (src/shared/surface-languages.mjs, the one table of them: tests/unit/format-describe.mjs
// holds this to it), each a static import of its own module (a bundle takes in what a static import names: its own chunk).
const LANGUAGES = Object.freeze({
  "lang-json": () => import("./lang-json.mjs"),
  "lang-yaml": () => import("./lang-yaml.mjs"),
  "lang-markdown": () => import("./lang-markdown.mjs"),
  "lang-html": () => import("./lang-html.mjs"),
  "lang-css": () => import("./lang-css.mjs"),
  "lang-javascript": () => import("./lang-javascript.mjs"),
  "lang-jsx": () => import("./lang-jsx.mjs"),
  "lang-typescript": () => import("./lang-typescript.mjs"),
  "lang-tsx": () => import("./lang-tsx.mjs"),
  "lang-python": () => import("./lang-python.mjs"),
  "lang-sql": () => import("./lang-sql.mjs"),
  "lang-xml": () => import("./lang-xml.mjs"),
  "lang-shell": () => import("./lang-shell.mjs"),
  "lang-dockerfile": () => import("./lang-dockerfile.mjs"),
  "lang-latex": () => import("./lang-latex.mjs"),
  "lang-bibtex": () => import("./lang-bibtex.mjs"),
  "lang-bst": () => import("./lang-bst.mjs"),
  "lang-go": () => import("./lang-go.mjs"),
  "lang-rust": () => import("./lang-rust.mjs"),
  "lang-java": () => import("./lang-java.mjs"),
  "lang-c": () => import("./lang-c.mjs"),
  "lang-cpp": () => import("./lang-cpp.mjs"),
  "lang-csharp": () => import("./lang-csharp.mjs"),
  "lang-kotlin": () => import("./lang-kotlin.mjs"),
  "lang-swift": () => import("./lang-swift.mjs"),
  "lang-ruby": () => import("./lang-ruby.mjs"),
  "lang-toml": () => import("./lang-toml.mjs"),
  "lang-powershell": () => import("./lang-powershell.mjs"),
  "lang-lua": () => import("./lang-lua.mjs"),
  "lang-r": () => import("./lang-r.mjs"),
  "lang-perl": () => import("./lang-perl.mjs"),
  "lang-groovy": () => import("./lang-groovy.mjs"),
  "lang-ini": () => import("./lang-ini.mjs"),
});
/** The names of the languages loadLanguage loads. */
export const LANGUAGE_NAMES = Object.freeze(Object.keys(LANGUAGES));

/** The language extension of `name` (a language of the format registry's rows: "lang-json", "lang-yaml"…), from its own chunk; null for none (a plain text). */
export async function loadLanguage(name) {
  const load = typeof name === "string" && Object.hasOwn(LANGUAGES, name) ? LANGUAGES[name] : null;
  return load ? (await load()).language() : null;
}

/**
 * The selection of state `state` over ChangeSet `changes` (of its text: the file's taken in, another program's lines put under the
 * reader's): CodeMirror's own mapping (a caret stays before what is put in right where it is), but for a caret at the start of a
 * line where whole lines are put in (an insertion there that ends with a line break): it goes after them, on its own line still
 * (the review of the merge, 2026-12-15: a caret at a line's start, or on the empty last line of a log appended to, stood at the
 * start of the other program's line after, and the next key went into it). A selection's ends are mapped as ever (its start after
 * what is put in at it, its end before). Null when no caret is so (the mapping CodeMirror makes then).
 */
export function followSelection(state, changes) {
  const starts = new Set();
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (fromA === toA && inserted.length && inserted.sliceString(inserted.length - 1) === "\n") starts.add(fromA);
  });
  const moved = (range) => range.empty && starts.has(range.head) && state.doc.lineAt(range.head).from === range.head;
  if (!starts.size || !state.selection.ranges.some(moved)) return null;
  return EditorSelection.create(state.selection.ranges.map((range) => (moved(range) ? EditorSelection.cursor(changes.mapPos(range.head, 1)) : range.map(changes))), state.selection.mainIndex);
}

/**
 * An editor of text `doc` in `parent`: { view, setEditable(on), setLanguage(extension), setWrap(on), replace(text, change, { chosen }) (the
 * whole text the file's, or `change` of it, one { from, to, insert } or a list of them in order: no step of the reader's undo, `fromFile`; the caret
 * mapped by followSelection; their steps forgotten when it touches what
 * they changed, or `chosen`: the reader chose the file's text over theirs; true when they were), composing() (an input method is
 * composing), destroy() }. `editable` (false: read only, the caret and the search still), `wrap` (its long lines wrapped), `nonce`
 * (the page's: its styles carry it), `phrases` (CodeMirror's phrases in the UI's language), `onUpdate(update)` (every
 * ViewUpdate), `onComposed()` (a composition ended), `keys` (more of the page's own key bindings, CodeMirror's KeyBinding objects,
 * before the editor's), `bomless()` (whether the file has no byte-order mark now: the text then never begins with U+FEFF,
 * unmarked), `extensions` (more of CodeMirror's, after the rest: MF-9's cut line marks). Ctrl+Shift+Z redoes as Ctrl+Y (CodeMirror's
 * keys give it to Linux and macOS alone).
 */
export function createTextSurface({ parent, doc, editable = true, wrap = true, nonce = "", phrases = {}, onUpdate = () => {}, onComposed = () => {}, keys = [], bomless = null, extensions = [] }) {
  const editing = new Compartment();
  const language = new Compartment();
  const steps = new Compartment();
  const wrapping = new Compartment(); // its long lines wrapped or not (a JSON's or YAML's line past 100 KB: not, the size tiers of 2026-12-12)
  const readOnly = (on) => [EditorState.readOnly.of(!on), EditorView.contentAttributes.of({ "aria-readonly": on ? "false" : "true" })];
  const unmarked = unmarkedText(bomless);
  const state = EditorState.create({
    doc,
    extensions: [
      ...(nonce ? [EditorView.cspNonce.of(nonce)] : []),
      EditorState.phrases.of(phrases),
      lineNumbers(),
      highlightSpecialChars(),
      undoSteps(steps),
      drawSelection(),
      EditorState.allowMultipleSelections.of(true),
      highlightSelectionMatches(),
      search({ top: true, createPanel: createFindPanel }),
      syntaxHighlighting(HIGHLIGHT),
      wrapping.of(wrap ? EditorView.lineWrapping : []),
      EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off", translate: "no" }),
      editing.of(readOnly(editable)),
      unmarked,
      language.of([]),
      keymap.of([...keys, { key: "Tab", run: insertTab }, { key: "Shift-Tab", run: indentLess }, { key: "Mod-Shift-z", run: redo, preventDefault: true }, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
      EditorView.updateListener.of(onUpdate),
      EditorView.domEventHandlers({ compositionend: () => void setTimeout(onComposed, 0) }),
      LOOK,
      ...extensions,
    ],
  });
  const view = new EditorView({ state, parent });
  return {
    view,
    setEditable: (on) => view.dispatch({ effects: editing.reconfigure(readOnly(on)) }),
    setLanguage: (extension) => view.dispatch({ effects: language.reconfigure(extension ?? []) }),
    setWrap: (on) => view.dispatch({ effects: wrapping.reconfigure(on ? EditorView.lineWrapping : []) }),
    replace(text, change = null, { chosen = false } = {}) {
      const changes = change ?? { from: 0, to: view.state.doc.length, insert: text };
      const list = Array.isArray(changes) ? changes : [changes];
      const forget = chosen || list.some((each) => touchesSteps(view.state, each.from, each.to ?? each.from, each.insert ?? ""));
      const set = view.state.changes(changes);
      const selection = change ? followSelection(view.state, set) : null;
      view.dispatch({ changes: set, ...(selection ? { selection } : {}), annotations: [fromFile.of(true), Transaction.addToHistory.of(false)] });
      if (forget) for (const transaction of forgetting(steps)) view.dispatch(transaction);
      return forget;
    },
    /** The reader's undo started again (the file's text chosen over theirs, the same as the editor's already). */
    forget() {
      for (const transaction of forgetting(steps)) view.dispatch(transaction);
    },
    composing: () => view.composing || view.compositionStarted,
    destroy: () => view.destroy(),
  };
}
