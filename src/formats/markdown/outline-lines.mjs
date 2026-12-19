// A cheap outline of a Markdown file's headings, read by its lines alone (A6 of the workbench plan; docs/folders.md "A file shown as
// its text"): what the raw view of a file Gallery does not read as a document (past 2 MB, too costly, not UTF-8) lists at its side,
// where no parse of the file is made or wanted. A line scanner: a heading is an ATX line (`# Title`, up to three spaces in) or a
// setext one (a paragraph's lines, then `===` or `---`), never one inside a fenced code block (``` or ~~~, closed by a fence of the
// same kind at least as long), an HTML comment, or the file's front matter (---, +++). It is not CommonMark's parse (a heading in
// a list item or a quote is not listed, an indented fence counts as a fence); it is right for the files people write and costs a
// line each. Every entry is { line (from 1: the editor's, a CR, LF or CRLF each ending one), level (1 to 6), text (the words, their
// markup taken off, at most TITLE_MOST characters) }; at most `most` of them (OUTLINE_MOST), `truncated` when more were left out.
// Pure: no I/O, no clock.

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
  const found = [];
  const pending = []; // headings of a front matter not closed yet: its lines, until its end says whether they are the file's
  let truncated = false;
  let number = 0;
  let fence = null; // { mark, length } while inside a fenced code block
  let comment = false; // inside an HTML comment
  let front = null; // the closing line of the front matter we are in ("---", "..." or "+++"), null outside
  let paragraph = null; // { line, words } of the paragraph going on: what a `===` or `---` line makes a heading of

  // An entry to the outline (at `most` of them it says more were left out), or to the front matter's pending ones.
  const add = (to, entry) => {
    if (to.length < most) to.push(entry);
    else if (to === found) truncated = true;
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
      return;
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
      if (front) for (const heading of pending) add(found, heading);
      return { headings: found.slice(0, most), truncated };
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
