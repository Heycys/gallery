// The lines of a text, and a text cut to so many characters: the one rule every system counts and cuts by (docs/folders.md "Lines
// and quotes"), so that a line's number is the same on the server, in a command, in the embed's page, on the text page and in a
// host's own code. Pure, no import: a page, Node and a host's bundle load it alike.
//
// The bytes and the words: a version is told by the hash of a file's bytes (sha-256, lowercase hex); its places by its words, the
// bytes read as strict UTF-8. Nothing here is of use to tell two versions apart.
//   - The byte order mark at the start is no character: it is taken off first (countedText), line 1 starts after it, and every offset
//     here is of the text without it (the `md` of a Markdown view, src/formats/markdown/parse.mjs parseMarkdown).
//   - A line ends at LF, at CRLF (one ending) or at a CR alone, as CommonMark and CodeMirror read them; U+2028, U+2029 and U+0085
//     end none.
//   - Lines are numbered from 1, a range holding both its ends. An empty text has one line. A final line ending ends its last line
//     and starts none: "a\n" has one line where an editor draws an empty second one; a place on that empty line is the last line's
//     (textDoc), as no command prints such a line.
//   - An offset is of UTF-16 code units (a string's own index), `end` not held.
//   - A text is cut between its characters as a reader sees them (cutText): never between the halves of a surrogate pair, nor
//     inside a grapheme cluster (an emoji of several joined by U+200D, a letter and its combining marks, CRLF), wherever
//     Intl.Segmenter is there to tell (else between code points); what was cut says how long the whole was.

/** The characters (code points) a quote of a document carries at most, unless the one who asks says another number. */
export const EXCERPT_MOST = 20_000;

const BOM = "﻿";
/** The text a file's lines are counted in: its text without its byte order mark: { md, bom }. */
export function countedText(text) {
  const value = String(text ?? "");
  return value.startsWith(BOM) ? { md: value.slice(1), bom: true } : { md: value, bom: false };
}

// ---------- lines ----------

/** Where each line of `md` starts: [0, …], one more after each line ending (CRLF, LF or CR). */
export function lineStarts(md) {
  const starts = [0];
  for (let at = 0; at < md.length; at++) {
    const code = md.charCodeAt(at);
    if (code === 10) starts.push(at + 1);
    else if (code === 13) {
      if (md.charCodeAt(at + 1) === 10) at++;
      starts.push(at + 1);
    }
  }
  return starts;
}

/** How many lines `md` has (a final line ending ends its last line, it starts none; an empty text has one). */
export function lineCount(md, starts = lineStarts(md)) {
  return starts.length > 1 && starts.at(-1) === md.length ? starts.length - 1 : starts.length;
}

/**
 * The line (from 1) offset `at` of `md` is on (`starts`: lineStarts'); a line ending is its line's. Right after a final line ending it
 * is one past the last line (what lineCount does not count): textDoc's lineAt says the last line there.
 */
export function lineOf(starts, at) {
  let [low, high] = [0, starts.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= at) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/** The offsets of lines `from` to `to` (from 1, both held) of `md`: { start, end }, the last line's ending left out. */
export function lineSpan(md, from, to, starts = lineStarts(md)) {
  const count = starts.length;
  const first = Math.min(Math.max(1, from), count);
  const last = Math.min(Math.max(first, to), count);
  const start = starts[first - 1];
  let end = last < count ? starts[last] : md.length;
  if (end > start && md.charCodeAt(end - 1) === 10) end--;
  if (end > start && md.charCodeAt(end - 1) === 13) end--;
  return { start, end };
}

/**
 * The lines (from 1) offsets `start` to `end` of a text span (`starts`: lineStarts'): { line, endLine }, a span ending right
 * after a line's ending ending on that line. What a block's place in the file is said as (gallery status, the source view).
 */
export function lineRange(starts, start, end) {
  return { line: lineOf(starts, start), endLine: lineOf(starts, Math.max(start, end - 1)) };
}

/** Line ranges ({ line, endLine }) merged where they touch or overlap, in order (copies). */
export function mergedLines(ranges) {
  const merged = [];
  for (const range of [...ranges].sort((a, b) => a.line - b.line || a.endLine - b.endLine)) {
    const last = merged.at(-1);
    if (last && range.line <= last.endLine + 1) last.endLine = Math.max(last.endLine, range.endLine);
    else merged.push({ ...range });
  }
  return merged;
}

/** `text` with every line ending (LF, CRLF, a CR alone) as "\n": as an editor or a page gives the words of several lines. */
export const plainEndings = (text) => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);

/**
 * `md` as a document to ask for its lines, the shape CodeMirror's Text has (./line-reference.mjs selectionRanges reads either):
 * { length, lines, lineAt(position), line(number), sliceString(from, to?) }, a line { number, from, to, text } (its ending left out).
 * Offsets are `md`'s own (a CRLF two of them, where CodeMirror counts each ending one), the words sliceString gives end their lines
 * in "\n" as CodeMirror's do. A position past the text is its end; one on the empty line after a final line ending is the last
 * line's. `starts`: lineStarts', kept by a caller that asks often.
 */
export function textDoc(md, starts = lineStarts(md)) {
  const count = lineCount(md, starts);
  const line = (number) => {
    const at = Math.min(Math.max(1, number), count);
    const { start, end } = lineSpan(md, at, at, starts);
    return { number: at, from: start, to: end, text: md.slice(start, end) };
  };
  return {
    length: md.length,
    lines: count,
    line,
    lineAt: (position) => line(lineOf(starts, position)),
    sliceString: (from, to = md.length) => plainEndings(md.slice(from, to)),
  };
}

const LONE_CR = /\r(?!\n)/;
const endingsBefore = (md, at) => {
  let count = 0;
  for (let found = md.indexOf("\n"); found >= 0 && found < at; found = md.indexOf("\n", found + 1)) count++;
  return count;
};

/**
 * Lines `lines` ({ start, end }, from 1) of `md` as a program that ends a line at LF alone numbers them (a text with a CR alone in
 * it: elsewhere the two agree): { start, end }.
 */
export function lfLines(md, { start, end }, starts = null) {
  if (!LONE_CR.test(md)) return { start, end };
  const span = lineSpan(md, start, end, starts ?? lineStarts(md));
  return { start: endingsBefore(md, span.start) + 1, end: endingsBefore(md, span.end) + 1 };
}

/** The other way: lines { start, end } as a program that ends a line at LF alone numbers them, as the lines of `md` that hold them. */
export function fromLfLines(md, { start, end }, starts = lineStarts(md)) {
  const count = lineCount(md, starts);
  if (!LONE_CR.test(md)) return { start: Math.min(start, count), end: Math.min(end, count) };
  const from = [0];
  for (let found = md.indexOf("\n"); found >= 0; found = md.indexOf("\n", found + 1)) from.push(found + 1);
  const span = lineSpan(md, start, end, from);
  const { line, endLine } = lineRange(starts, span.start, span.end);
  return { start: Math.min(line, count), end: Math.min(endLine, count) };
}

// ---------- a text cut ----------

const pairAt = (text, at) => (text.charCodeAt(at) & 0xfc00) === 0xd800 && (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00;

/** How many characters (code points) `text` has. */
export function codePoints(text) {
  let count = 0;
  for (let at = 0; at < text.length; at++) {
    if (pairAt(text, at)) at++;
    count++;
  }
  return count;
}

let segmenter; // made once asked for; null: this browser has none (a cut is between code points then)
const clusters = () => {
  if (segmenter === undefined) segmenter = typeof Intl === "object" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter("en", { granularity: "grapheme" }) : null;
  return segmenter;
};

/**
 * `text` cut to `most` at most: { text } whole, or { text, cut: { total } }, its start and how many characters (code points) the whole
 * has, whichever the unit. `unit`: what `most` counts, "cp" (code points: Gallery's own bounds) or "utf16" (code units: a host that
 * counts a string's length). Cut between two characters as a reader sees them (above), so it may be shorter than `most`; where not
 * even the first fits, it is "".
 */
export function cutText(text, { most = EXCERPT_MOST, unit = "cp" } = {}) {
  const value = String(text ?? "");
  if (value.length <= most) return { text: value };
  let at = 0;
  if (unit === "utf16") at = most > 0 && pairAt(value, most - 1) ? most - 1 : Math.max(0, most);
  else for (let points = 0; points < most && at < value.length; points++) at += pairAt(value, at) ? 2 : 1;
  if (at >= value.length) return { text: value };
  if (at > 0) {
    // Whether a character ends at `at` is told by what stands before it and the one code point after it: no more is read.
    const held = clusters()?.segment(value.slice(0, at + (pairAt(value, at) ? 2 : 1))).containing(at);
    if (held) at = held.index;
  }
  return { text: value.slice(0, at), cut: { total: codePoints(value) } };
}
