// A cheap outline of a Markdown file's headings, read by its lines alone (A6 of the workbench plan; docs/folders.md "A file shown as
// its text"): what the raw view of a file Gallery does not read as a document (past 2 MB, too costly, not UTF-8) lists at its side,
// where no parse of the file is made or wanted. A line scanner: a heading is an ATX line (`# Title`, up to three spaces in) or a
// setext one (a paragraph's lines, then `===` or `---`), never one inside a fenced code block (``` or ~~~, closed by a fence of the
// same kind at least as long), an HTML comment, or the file's front matter (---, +++). In a fold (`<details>`) written as HTML is, its
// `<summary>` in by four columns or more, the lines are read from that indentation, as the page reads its blocks
// (src/shared/markdown-folds.mjs); none in a formula block between `$$` or `\[` `\]` alone on their lines (`a` over `=` over `b`), as far as its first
// blank line, up to which it must close; a line of a container of colons the page reads (`::: tip` … `:::`: src/shared/markdown-forms.mjs) is no words
// of the paragraph under or over it, and the lines four columns in under `!!! note` are read from there. It is not CommonMark's parse (a heading in
// a list item or a quote is not listed, an indented fence counts as a fence); it is right for the files people write and costs a
// line each. Every entry is { line (from 1: the editor's, a CR, LF or CRLF each ending one), level (1 to 6), text (the words, their
// markup taken off, at most TITLE_MOST characters) }; at most `most` of them (OUTLINE_MOST), `truncated` when more were left out.
// Pure: no I/O, no clock.

import { colonLine, markLine } from "../../shared/markdown-forms.mjs";

/** Entries an outline holds at most. */
export const OUTLINE_MOST = 2000;
/** Characters of an entry's words kept. */
export const TITLE_MOST = 200;

const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const LIST = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;
const QUOTE = /^ {0,3}>/;
const HTML = /^ {0,3}<[A-Za-z/!?]/;
const FORMULA = /^ {0,3}(?:\$\$|\\\[)[ \t]*$/;
const FOLD = /^[ \t]*<(\/?)details(?=[\s>/]|$)/i;
// `line` without its first `columns` columns of indentation, as many as it has; a tab as four.
function outdented(line, columns) {
  let at = 0;
  for (let column = 0; column < columns && (line[at] === " " || line[at] === "\t"); at++) column += line[at] === "\t" ? 4 - (column % 4) : 1;
  return line.slice(at);
}
const indentOf = (line) => {
  let column = 0;
  for (const ch of line) {
    if (ch !== " " && ch !== "\t") break;
    column += ch === "\t" ? 4 - (column % 4) : 1;
  }
  return column;
};

// The words of a heading as the outline shows them: links and pictures by their text, code, emphasis and tags without their marks,
// a backslash escape its character.
function plain(words) {
  const text = words
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/(`+|\*\*|__|~~)/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > TITLE_MOST ? `${text.slice(0, TITLE_MOST - 1)}…` : text;
}

// The words of ATX line `line` (null: it is none).
function atxOf(line) {
  const found = ATX.exec(line);
  if (!found) return null;
  let words = (found[2] ?? "").replace(/[ \t]+$/, "");
  words = words.replace(/(?:^|[ \t]+)#+$/, ""); // the closing sequence: `## Title ##`
  return { level: found[1].length, words };
}

/**
 * A scanner of lines: `push(text)` each line in order (its ending left off; the first may carry a byte-order mark), `finish()` the
 * outline, { headings, truncated }. `done` says when it has all it will hold (`most` entries: the rest of the file need not be read).
 */
export function createOutlineScanner({ most = OUTLINE_MOST } = {}) {
  const headings = [];
  const pending = []; // headings of a front matter not closed yet: its lines, until its end says whether they are the file's
  let truncated = false;
  let number = 0;
  let fence = null; // { mark, length } while inside a fenced code block
  let comment = false; // inside an HTML comment
  let front = null; // the closing line of the front matter we are in ("---", "..." or "+++"), null outside
  const folds = []; // of each fold open here, how far in its lines are (null until its summary's line says)
  const boxes = []; // of each container of colons open here, whether the page reads it
  const bodies = []; // the column the lines of each container written by its indentation start at, of those open here
  let marked = null; // that column, of the opening the last line was: whether it is one the next says
  let formula = null; // { close (its closing mark), held (what would be headings in it, the file's if it does not close) } in a formula block
  let paragraph = null; // { line, words } of the paragraph going on: what a `===` or `---` line makes a heading of

  // An entry to the outline (at `most` of them it says more were left out), or to the front matter's pending ones.
  const add = (to, entry) => {
    if (to.length < most) to.push(entry);
    else if (to === headings) truncated = true;
  };
  // A formula block that did not close: words, what it held the file's headings.
  const unformula = () => {
    const held = formula?.held ?? [];
    formula = null;
    for (const heading of held) add(headings, heading);
  };

  function push(raw) {
    number++;
    let line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (number === 1 && line.charCodeAt(0) === 0xfeff) line = line.slice(1);
    // The front matter: the file's first line `---` (or `+++`) to the line closing it.
    if (number === 1 && /^(?:---|\+\+\+)[ \t]*$/.test(line)) {
      front = line.startsWith("+") ? "+++" : "---";
      return;
    }
    if (front) {
      const trimmed = line.replace(/[ \t]+$/, "");
      if (trimmed === front || (front === "---" && trimmed === "...")) {
        front = null;
        pending.length = 0;
        paragraph = null;
        return;
      }
      const heading = atxOf(line);
      if (heading?.words) add(pending, { line: number, level: heading.level, text: plain(heading.words) });
      return;
    }
    const column = line.trim() === "" ? null : indentOf(line);
    if (column !== null && marked !== null) {
      if (column >= marked) {
        bodies.push(marked);
        paragraph = null;
      }
      marked = null;
    }
    if (column !== null && column < bodies.at(-1)) {
      while (column < bodies.at(-1)) bodies.pop();
      [fence, comment, paragraph] = [null, false, null];
      unformula();
    }
    if (folds.length && !fence && !comment) {
      const at = folds.length - 1;
      if (folds[at] === null && line.trim() !== "") folds[at] = /^[ \t]*<summary/i.test(line) && indentOf(line) >= 4 ? indentOf(line) : folds[at - 1] ?? 0;
    }
    if (folds.at(-1) || bodies.length) line = outdented(line, Math.max(folds.at(-1) ?? 0, bodies.at(-1) ?? 0));
    if (!fence && !comment) {
      const fold = FOLD.exec(line);
      if (fold && !fold[1]) {
        if (!/<\/details/i.test(line)) folds.push(/<summary/i.test(line) ? folds.at(-1) ?? 0 : null);
      } else if (fold || /<\/details\s*>[ \t]*$/i.test(line)) folds.pop();
    }
    if (fence) {
      const close = FENCE.exec(line);
      if (close && close[1][0] === fence.mark && close[1].length >= fence.length && close[2].trim() === "") fence = null;
      return;
    }
    if (comment) {
      if (line.includes("-->")) comment = false;
      return;
    }
    if (line.trim() === "") {
      paragraph = null;
      unformula();
      return;
    }
    if (formula ? line.trimEnd().endsWith(formula.close) : FORMULA.test(line)) {
      formula = formula ? null : { close: line.trim() === "\\[" ? "\\]" : "$$", held: [] };
      paragraph = null;
      return;
    }
    if (!formula && /^ {0,3}[!?]/.test(line) && markLine(line.trimStart())) marked = column + 4;
    const found = formula ? formula.held : headings;
    if (line.includes(":::")) {
      const says = colonLine(line.trimStart());
      if (says?.kind === "open") boxes.push(says.name !== null);
      if (says?.kind === "open" ? says.name !== null : says?.kind === "close" && boxes.pop()) {
        paragraph = null;
        return;
      }
    }
    const open = FENCE.exec(line);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fence = { mark: open[1][0], length: open[1].length };
      paragraph = null;
      return;
    }
    // A paragraph's `===` or `---` underline makes a heading of the paragraph (its first line's number: where the reader goes).
    if (paragraph) {
      const underline = SETEXT.exec(line);
      if (underline) {
        add(found, { line: paragraph.line, level: underline[1][0] === "=" ? 1 : 2, text: plain(paragraph.words) });
        paragraph = null;
        return;
      }
    }
    const heading = atxOf(line);
    if (heading) {
      if (heading.words) add(found, { line: number, level: heading.level, text: plain(heading.words) });
      paragraph = null;
      return;
    }
    if (RULE.test(line) || LIST.test(line) || QUOTE.test(line)) {
      paragraph = null;
      return;
    }
    if (HTML.test(line)) {
      if (/^ {0,3}<!--/.test(line) && !line.includes("-->", line.indexOf("<!--") + 4)) comment = true;
      paragraph = null;
      return;
    }
    // An indented line with no paragraph going on is code; with one, a line of it.
    if (!paragraph && /^(?: {4}|\t)/.test(line)) return;
    if (!paragraph) paragraph = { line: number, words: line.trim() };
    else if (paragraph.words.length < TITLE_MOST * 2) paragraph.words += ` ${line.trim()}`;
  }

  return {
    push,
    /** Whether the outline is full: more lines would add nothing. */
    get done() {
      return truncated;
    },
    /** The lines taken so far. */
    get lines() {
      return number;
    },
    /** { headings, truncated }: a front matter that never closed was no front matter, its headings the file's. */
    finish() {
      if (front) for (const heading of pending) add(headings, heading);
      unformula();
      return { headings: headings.slice(0, most), truncated };
    },
  };
}

/** The outline of `text` (a whole file's text, its lines of any ending), { headings, truncated }. */
export function outlineOf(text, { most = OUTLINE_MOST } = {}) {
  const scanner = createOutlineScanner({ most });
  const body = String(text ?? "");
  let at = 0;
  while (at <= body.length && !scanner.done) {
    let end = at;
    while (end < body.length && body.charCodeAt(end) !== 10 && body.charCodeAt(end) !== 13) end++;
    scanner.push(body.slice(at, end));
    if (end >= body.length) break;
    at = end + (body.charCodeAt(end) === 13 && body.charCodeAt(end + 1) === 10 ? 2 : 1);
  }
  return scanner.finish();
}

/**
 * The same as outlineOf, a slice of lines at a time with `yielding()` awaited between (the server's thread is not held for a file
 * of 20 MB): `yielding` defaults to the next turn of the event loop.
 */
export async function outlineOfAsync(text, { most = OUTLINE_MOST, slice = 20_000, yielding = () => new Promise((resolve) => (globalThis.setImmediate ?? setTimeout)(resolve)) } = {}) {
  const scanner = createOutlineScanner({ most });
  const body = String(text ?? "");
  let at = 0;
  let taken = 0;
  while (at <= body.length && !scanner.done) {
    let end = at;
    while (end < body.length && body.charCodeAt(end) !== 10 && body.charCodeAt(end) !== 13) end++;
    scanner.push(body.slice(at, end));
    if (end >= body.length) break;
    at = end + (body.charCodeAt(end) === 13 && body.charCodeAt(end + 1) === 10 ? 2 : 1);
    if (++taken % slice === 0) await yielding();
  }
  return scanner.finish();
}
