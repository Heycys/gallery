import { StreamLanguage } from "@codemirror/language";
import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";

// A BibTeX bibliography's colors on the text surface (a .bib: the latex row of src/shared/format-rows.mjs; docs/render.md "The text
// surface"), Gallery's own small mode (CodeMirror has none), read as BibTeX reads it (bibtex 0.99, the stricter of the two that
// read a .bib: biber reads every one of these as BibTeX does, and a % line as a comment besides). An entry, `@article{knuth84,
// title = {The {\TeX}book}, year = 1984}`: its type the keyword's color, its key the link's (what \cite names; the property's color
// is a field's, close to the label's), a field's name the property's, `=` the punctuation's and `#` the operator's, a value in braces
// or quotes the string's (its braces nested, across lines), a number the number's, a macro's name (jan, a @string's) plain, the
// braces and commas the punctuation's. @string and @preamble are entries of their own (a @string's name a field's). What is outside
// every entry BibTeX reads as nothing: the comment's color, a % line among it too; but an @ anywhere there begins an entry (a line
// `% @article{k1,` is an entry to BibTeX, so it is one here: the LaTeX acceptance's second finding, 2026-12-15), and a % inside an
// entry is no comment (BibTeX takes it for a field's name and skips the rest of the entry): plain, never the comment's color.
// @comment is the word alone, as BibTeX reads it: what follows it is outside every entry again (the comment's color, an @ in it an
// entry). A field whose name begins with OPT (Emacs's bibtex-mode's way to turn one off, and what Ctrl+/ does: neither BibTeX nor a
// style reads a field it does not know) is the comment's color, its value too. An entry's start at the start of a line (`@book{`)
// begins a new entry whatever came before it, so that a brace left open while the reader types colors the rest of that entry alone.
// Ctrl+/ (bibComment below) turns off and on what a .bib can turn off so that BibTeX and biber both read it so. Held by
// tests/unit/latex-files.mjs.

const KINDS = { comment: "comment", string: "string", preamble: "preamble" };
// A field's name that turns it off (Emacs's bibtex-mode: OPTdoi): OPT and a letter, as written.
const OFF = /^OPT[A-Za-z]/;

// A value's text in braces (state.depth) or quotes (state.quoted), to its end or the line's: style `style`.
function inValue(stream, state, style) {
  while (!stream.eol()) {
    const ch = stream.next();
    if (ch === "\\") {
      stream.next(); // \{ \} \" of the value's own
      continue;
    }
    if (ch === "{") state.depth++;
    else if (ch === "}") {
      if (state.depth > 0) state.depth--;
      if (state.depth === 0 && !state.quoted) {
        state.at = "after";
        break;
      }
    } else if (ch === '"' && state.quoted && state.depth === 0) {
      state.quoted = false;
      state.at = "after";
      break;
    }
  }
  return style;
}

/** BibTeX's stream mode (above). Exported for its tests. */
export const bibtexMode = {
  name: "bibtex",
  startState: () => ({ at: "top", kind: null, close: null, depth: 0, quoted: false, off: false }),
  copyState: (state) => ({ ...state }),
  token(stream, state) {
    // A new entry at a line's start: whatever was left open before it is closed.
    if (stream.sol() && state.at !== "top" && stream.match(/^@[ \t]*[A-Za-z]+[ \t]*[{(]/, false)) Object.assign(state, { at: "top", kind: null, close: null, depth: 0, quoted: false, off: false });
    if (state.depth > 0 || state.quoted) return inValue(stream, state, state.off ? "comment" : "string");
    if (stream.eatSpace()) return null;
    if (state.at === "top") {
      if (stream.match(/^@[ \t]*[A-Za-z]+/)) {
        const kind = KINDS[stream.current().slice(1).trim().toLowerCase()] ?? "entry";
        // @comment: the word alone (BibTeX goes on reading outside every entry after it).
        if (kind !== "comment") Object.assign(state, { kind, at: "open" });
        return "keyword";
      }
      stream.next();
      stream.eatWhile(/[^@]/);
      return "comment";
    }
    if (state.at === "open") {
      const ch = stream.peek();
      if (ch !== "{" && ch !== "(") {
        state.at = "top";
        return null;
      }
      stream.next();
      state.close = ch === "{" ? "}" : ")";
      state.at = state.kind === "entry" ? "key" : state.kind === "string" ? "field" : "value";
      return "brace";
    }
    const ch = stream.peek();
    if (ch === state.close) {
      stream.next();
      Object.assign(state, { at: "top", kind: null, close: null, off: false });
      return "brace";
    }
    if (ch === ",") {
      stream.next();
      state.at = "field";
      state.off = false;
      return "punctuation";
    }
    if (state.at === "key") {
      stream.match(/^[^,\s{}()"#%=]+/) || stream.next();
      state.at = "after";
      return "meta";
    }
    if (state.at === "field") {
      if (stream.match(/^[^\s,={}()"#%]+/)) {
        state.at = "equals";
        state.off = state.kind === "entry" && OFF.test(stream.current());
        return state.off ? "comment" : "propertyName";
      }
      stream.next();
      return null; // a % where a field's name would be: no comment to BibTeX (plain, above)
    }
    const off = state.off ? "comment" : null;
    if (ch === "=" && state.at === "equals") {
      stream.next();
      state.at = "value";
      return off ?? "punctuation";
    }
    if (ch === "#" && (state.at === "after" || state.at === "value")) {
      stream.next();
      state.at = "value";
      return off ?? "operator";
    }
    if (state.at === "value") {
      if (ch === "{") {
        stream.next();
        state.depth = 1;
        return inValue(stream, state, off ?? "string");
      }
      if (ch === '"') {
        stream.next();
        state.quoted = true;
        return inValue(stream, state, off ?? "string");
      }
      if (stream.match(/^\d+/)) {
        state.at = "after";
        return off ?? "number";
      }
      if (stream.match(/^[^\s,={}()"#%]+/)) {
        state.at = "after";
        return off; // a macro's name: @string's, or a month's (jan)
      }
    }
    stream.next();
    return off;
  },
  // No line comment of CodeMirror's: its Ctrl+/ would put a % in an entry, which BibTeX does not read as one (bibComment below).
  languageData: {},
};

// ---------- Ctrl+/ ----------

// An entry's head as BibTeX reads it: @, its type, ( or {.
const HEAD = /@[ \t]*([A-Za-z][\w:.+-]*)\s*([{(])/y;
const NEW_ENTRY = /@[ \t]*[A-Za-z]+[ \t]*[{(]/y; // at a line's start, as the colors take it

/**
 * The entries of a .bib's text `text`: [{ from, end, closed, type, open, body, fields, wraps }]: `from` its @, `end` after its close
 * (or where the next line that begins an entry begins, `closed` false: one left open while the reader types, as the colors take it),
 * `type` lower case, `body` where its text begins (after its ( or {), `fields` [{ from, to }] of each field's name (a @string's too),
 * `wraps` for a @comment whose text is an entry (Ctrl+/'s: @comment{article{k1, …}}). A @comment is read to its close here, braces
 * nested (biber's reading of it), so that Ctrl+/ finds the entry it turned off. Pure.
 */
export function bibEntries(text) {
  const entries = [];
  const length = text.length;
  let at = 0;
  while (at < length) {
    const sign = text.indexOf("@", at);
    if (sign < 0) break;
    HEAD.lastIndex = sign;
    const head = HEAD.exec(text);
    if (!head) {
      at = sign + 1;
      continue;
    }
    const type = head[1].toLowerCase();
    const close = head[2] === "{" ? "}" : ")";
    const body = HEAD.lastIndex;
    const entry = { from: sign, end: length, closed: false, type, open: head[2], body, fields: [], wraps: false };
    let depth = 0;
    let quoted = false;
    let field = type === "string"; // where a field's name may begin (an entry's after its key and a comma)
    const fieldAt = (place) => {
      const name = /\s*([^\s,={}()"#%]+)\s*=/y;
      name.lastIndex = place;
      const found = name.exec(text);
      if (found) {
        const from = found.index + found[0].indexOf(found[1]);
        entry.fields.push({ from, to: from + found[1].length });
      }
    };
    if (field) fieldAt(body);
    let index = body;
    for (; index < length; index++) {
      const ch = text[index];
      if (ch === "\n" && index + 1 < length) {
        NEW_ENTRY.lastIndex = index + 1;
        if (NEW_ENTRY.test(text)) {
          entry.end = index + 1; // a new entry at a line's start: this one left open
          break;
        }
      }
      if (ch === "{") depth++;
      else if (ch === "}") {
        if (depth > 0) depth--;
        else if (close === "}") {
          entry.end = index + 1;
          entry.closed = true;
          break;
        }
      } else if (ch === ")" && close === ")" && depth === 0 && !quoted) {
        entry.end = index + 1;
        entry.closed = true;
        break;
      } else if (ch === '"' && depth === 0 && type !== "comment") quoted = !quoted;
      else if (ch === "," && depth === 0 && !quoted && type !== "comment" && type !== "preamble") fieldAt(index + 1);
    }
    if (type === "comment") entry.wraps = /^\s*[A-Za-z][\w:.+-]*\s*[{(]/.test(text.slice(body, Math.min(entry.end, body + 200)));
    entries.push(entry);
    at = Math.max(entry.end, sign + 1);
  }
  return entries;
}

/**
 * What Ctrl+/ does to a .bib's text `text` with selection ranges `ranges` ([{ from, to }]): the changes [{ from, to, insert }] (of
 * `text`, in order), [] for none. Each line selected is of one thing (a selection that ends at a line's start leaves that line out):
 *   - an entry's first line (its @): the entry, turned off as @comment{article{k1, …}} (BibTeX reads @comment as the word alone and
 *     what follows as outside every entry, biber the whole as a comment: neither reads the entry; an @ in one of its values, a mail
 *     address, BibTeX still takes for an entry's start and complains of, skipping it), and on again; one left open is left as it is;
 *   - a line of an entry with a field's name on it: that field, turned off by OPT before its name (OPTdoi: Emacs's bibtex-mode's way;
 *     BibTeX and the styles read no field they do not know, biber says it ignores it), and on again; the entry's other lines, none;
 *   - a line outside every entry: % at its start, taken off again (BibTeX reads nothing there, biber a % line as a comment).
 * What the LaTeX acceptance of 2026-12-15 found (its second finding): a % before a field (CodeMirror's line comment) made BibTeX skip
 * the rest of the entry, a % before every line of one left it read whole, its fields gone. When any of them is on, those on are
 * turned off; when all are off, all are turned on (as a line comment is). Pure.
 */
export function bibComment(text, ranges) {
  const starts = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  const lineOf = (at) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const lineEnd = (line) => (line + 1 < starts.length ? starts[line + 1] - 1 : text.length);
  const lines = new Set();
  for (const { from, to } of ranges) {
    const first = lineOf(Math.min(from, to));
    let last = lineOf(Math.max(from, to));
    if (Math.max(from, to) > Math.min(from, to) && last > first && starts[last] === Math.max(from, to)) last--;
    for (let line = first; line <= last; line++) lines.add(line);
  }
  const entries = bibEntries(text);
  const units = new Map();
  for (const line of [...lines].sort((a, b) => a - b)) {
    const [from, to] = [starts[line], lineEnd(line)];
    const entry = entries.find((each) => each.from <= to && each.end > from && lineOf(each.from) <= line);
    if (!entry || lineOf(entry.from) > line) {
      if (text.slice(from, to).trim()) units.set(`line:${line}`, { kind: "line", from, to, on: !/^\s*%/.test(text.slice(from, to)) });
      continue;
    }
    if (entry.type === "comment") {
      if (entry.wraps) units.set(`entry:${entry.from}`, { kind: "entry", entry, on: false });
      continue;
    }
    if (lineOf(entry.from) === line) {
      units.set(`entry:${entry.from}`, { kind: "entry", entry, on: true });
      continue;
    }
    for (const name of entry.fields) if (lineOf(name.from) === line) units.set(`field:${name.from}`, { kind: "field", entry, name, on: !OFF.test(text.slice(name.from, name.to)) });
  }
  // An entry taken whole: its fields go with it.
  const all = [...units.values()].filter((unit) => unit.kind !== "field" || !units.has(`entry:${unit.entry.from}`));
  // Turning off: every line outside an entry gets a % (one already a comment a second, as CodeMirror's line comment does, so that
  // Ctrl+/ twice gives the text back), the entries and fields that are on turned off; turning on: all of them.
  const off = all.some((unit) => unit.on);
  const turning = off ? all.filter((unit) => unit.on || unit.kind === "line") : all;
  const changes = [];
  // A % at the least indentation of the lines turned off (as CodeMirror's line comment), taken off with the space after it.
  const lineUnits = turning.filter((unit) => unit.kind === "line");
  const indent = Math.min(...lineUnits.map(({ from, to }) => /^[ \t]*/.exec(text.slice(from, to))[0].length));
  for (const unit of turning) {
    if (unit.kind === "line") {
      if (off) changes.push({ from: unit.from + indent, to: unit.from + indent, insert: "% " });
      else {
        const mark = /^([ \t]*)% ?/.exec(text.slice(unit.from, unit.to));
        if (mark) changes.push({ from: unit.from + mark[1].length, to: unit.from + mark[0].length, insert: "" });
      }
    } else if (unit.kind === "field") {
      if (off) changes.push({ from: unit.name.from, to: unit.name.from, insert: "OPT" });
      else changes.push({ from: unit.name.from, to: unit.name.from + 3, insert: "" });
    } else if (off) {
      if (!unit.entry.closed) continue; // left open: nothing to wrap it in
      changes.push({ from: unit.entry.from, to: unit.entry.from + 1, insert: "@comment{" }, { from: unit.entry.end, to: unit.entry.end, insert: "}" });
    } else {
      // @comment{article{…}} back to @article{…}: the word and its brace, and its close.
      changes.push({ from: unit.entry.from + 1, to: unit.entry.body, insert: "" });
      if (unit.entry.closed) changes.push({ from: unit.entry.end - 1, to: unit.entry.end, insert: "" });
    }
  }
  return changes.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** Ctrl+/ of a .bib (bibComment): one step of the reader's undo; handled whatever it finds (never CodeMirror's % in an entry). */
export function toggleBibComment(view) {
  if (view.state.readOnly) return false;
  const changes = bibComment(view.state.doc.toString(), view.state.selection.ranges);
  if (changes.length) view.dispatch(view.state.update({ changes, userEvent: "comment", scrollIntoView: true }));
  return true;
}

export const language = () => [StreamLanguage.define(bibtexMode), Prec.high(keymap.of([{ key: "Mod-/", run: toggleBibComment }]))];
