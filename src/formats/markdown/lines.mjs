import { EXCERPT_MOST, codePoints, cutText, lineCount, lineOf, lineRange, lineSpan, lineStarts } from "../../shared/text-lines.mjs";
import { webExcerpt } from "../../shared/web-notes.mjs";

// The block a line lands on and the line a block starts on (pure, the page's too: src/shared/block-lines.mjs).
export { lineOfBlock, unitAtLine } from "../../shared/block-lines.mjs";
// The lines of a text and how one is cut: the one rule of every system's (src/shared/text-lines.mjs), under the names asked here.
export { EXCERPT_MOST, countedText, lineCount, lineOf, lineRange, lineSpan, lineStarts, mergedLines } from "../../shared/text-lines.mjs";

// The lines of a Markdown file and a quote of them (docs/embed.md): what a reader selects, in the
// rendered page or in the source, said as a host reads a quote of a document's version: which lines it spans, an excerpt,
// and Gallery's own exact place beside them. Pure and self-contained enough for a page to load (no Node, no DOM).
//
// The lines are src/shared/text-lines.mjs's, CommonMark's: a line ends at LF, CR or CRLF (each one ending), the byte order mark is
// no character of the first line (it is taken off first: countedText), and lines are numbered from 1, a range holding both its
// ends. Every offset here is of the text without its byte order mark (the `md` of a view: src/formats/markdown/parse.mjs
// parseMarkdown), as the view's units' are (render.mjs: units[].start, end). The quote of the embed's second protocol, the words
// selected alone, is src/shared/host-quote.mjs's.
//
// A quote: { artifact, anchor, excerpt?, locate }:
//   artifact  the host's reference of the version, handed back as it was given (a copy of its fields), or null
//   anchor    exactly the host's shape: { kind: "text_range", startLine, endLine } or { kind: "whole" }, no other key
//   excerpt   the source's text the anchor spans (sourceQuote: what was selected; lineQuote, blockQuote: the whole lines), at
//             most EXCERPT_MOST characters (code points, as the host counts them; never half of a pair, nor part of a
//             character of several: cutText); absent when empty
//   locate    Gallery's own: { start, end } (offsets of the source), { quote, prefix, suffix } of the words selected (the page's
//             words for a selection of the rendered page, the source's for one of the source), as a note's anchor keeps them
//             (src/shared/web-notes.mjs webExcerpt), so that src/shared/web-locate.mjs locateText finds them again. A host may
//             ignore it.
// A selection of the rendered page is aligned to whole lines by its blocks (blockQuote: from the first selected unit's first
// line to the last one's last); a selection of the source by the lines it touches (sourceQuote). A selection holding nothing
// is no quote (null).

/** `text` cut to `most` code points at most (cutText: never between the two halves of a pair, nor inside a character of several). */
export const cutExcerpt = (text, most = EXCERPT_MOST) => cutText(text, { most }).text;

const isEnding = (md, at) => md.charCodeAt(at) === 10 || md.charCodeAt(at) === 13;
// The host's reference, its fields copied (strings and numbers alone), or null.
const artifactOf = (artifact) => (artifact && typeof artifact === "object" ? Object.fromEntries(Object.entries(artifact).filter(([, value]) => typeof value === "string" || typeof value === "number")) : null);
const made = (artifact, anchor, text, locate) => {
  const excerpt = cutExcerpt(text);
  return { artifact: artifactOf(artifact), anchor, ...(excerpt ? { excerpt } : {}), locate };
};
// The words of a selection as a note's anchor keeps them: of `words` ({ text, start, end }: the page's text and the selection
// in it) when given, else of the source.
const wordsOf = (words, md, start, end) => {
  const given = words && typeof words.text === "string" && Number.isInteger(words.start) && Number.isInteger(words.end);
  const from = given ? words : { text: md, start, end };
  const [a, b] = [Math.max(0, Math.min(from.start, from.text.length)), Math.max(0, Math.min(from.end, from.text.length))];
  return webExcerpt(from.text, Math.min(a, b), Math.max(a, b));
};

/**
 * A selection of the source (offsets `start` to `end` of `md`) as a quote (above): the lines it touches (one that starts
 * past a line's ending starts on the next line; one that ends right after a line's ending ends on that line), its excerpt
 * what was selected. null for a selection of nothing. Options: `artifact`, `starts` (lineStarts', kept by a caller that
 * quotes often).
 */
export function sourceQuote(md, start, end, { artifact = null, starts = null } = {}) {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  let [from, to] = [Math.max(0, Math.min(start, end, md.length)), Math.min(md.length, Math.max(start, end, 0))];
  while (from < to && isEnding(md, from)) from++;
  if (from >= to) return null;
  const lines = starts ?? lineStarts(md);
  const anchor = { kind: "text_range", startLine: lineOf(lines, from), endLine: lineOf(lines, to - 1) };
  return made(artifact, anchor, md.slice(from, to), { start: from, end: to, ...wordsOf(null, md, from, to) });
}

/**
 * Lines `from` to `to` of `md` (from 1, both held) quoted whole: the excerpt their text (the last one's ending left out).
 * `words`: { text, start, end }, the page's words selected, which `locate` keeps (none: the lines' own). null for a range of
 * no line.
 */
export function lineQuote(md, from, to, { artifact = null, words = null, starts = null } = {}) {
  const lines = starts ?? lineStarts(md);
  const count = lineCount(md, lines);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || from > count) return null;
  const last = Math.min(to, count);
  const span = lineSpan(md, from, last, lines);
  return made(artifact, { kind: "text_range", startLine: from, endLine: last }, md.slice(span.start, span.end), { start: span.start, end: span.end, ...wordsOf(words, md, span.start, span.end) });
}

/**
 * A selection of the rendered page as a quote: `units`, the units it spans ({ start, end }: the view's, offsets of `md`; in any
 * order), aligned to whole lines (the first's first line to the last's last); `words` the page's words selected ({ text, start,
 * end }) for `locate`. null for no unit.
 */
export function blockQuote(md, units, { artifact = null, words = null, starts = null } = {}) {
  const spans = (Array.isArray(units) ? units : []).filter((unit) => unit && Number.isInteger(unit.start) && Number.isInteger(unit.end) && unit.end >= unit.start);
  if (!spans.length) return null;
  const lines = starts ?? lineStarts(md);
  const start = Math.min(...spans.map((unit) => unit.start));
  const end = Math.max(...spans.map((unit) => unit.end));
  return lineQuote(md, lineOf(lines, start), lineOf(lines, Math.max(start, end - 1)), { artifact, words, starts: lines });
}

/** The whole document quoted: { artifact, anchor: { kind: "whole" }, excerpt (its text, cut), locate }. */
export function wholeQuote(md, { artifact = null } = {}) {
  return made(artifact, { kind: "whole" }, md, { start: 0, end: md.length, ...webExcerpt(md, 0, Math.min(md.length, 4000)) });
}

/**
 * The lines of each unit of a view (render.mjs renderView's, or a light one's: `units` with their offsets of `view.md`, `ids`):
 * [{ id, start, end, startLine, endLine }], in the view's order. What a page that quotes or reveals by lines carries.
 */
export function unitLines(view) {
  const md = String(view?.md ?? "");
  const lines = lineStarts(md);
  return (view?.units ?? []).map((unit, ordinal) => {
    const { line, endLine } = lineRange(lines, unit.start, unit.end);
    return { id: unit.id ?? view.ids?.[ordinal] ?? null, start: unit.start, end: unit.end, startLine: line, endLine };
  });
}

/**
 * The blocks of a text by their lines, for the source view's place kept as it changes view (docs/workbench.md "Source view"):
 * `units` ({ id, start, end }, offsets of `md`: a view's, or a Gallery document's elements by their data-block-id) as
 * [{ id, startLine, endLine }], in their order, those of no id left out.
 */
export function blockLines(md, units) {
  const starts = lineStarts(String(md ?? ""));
  const lines = [];
  for (const unit of units ?? []) {
    if (typeof unit?.id !== "string" || !unit.id || !Number.isInteger(unit.start) || !Number.isInteger(unit.end)) continue;
    const { line, endLine } = lineRange(starts, unit.start, unit.end);
    lines.push({ id: unit.id, startLine: line, endLine });
  }
  return lines;
}

const same = (keys, wanted) => keys.length === wanted.length && wanted.every((key) => keys.includes(key));

/** What is wrong with `quote` (above) by the host's shape: [] for none, else a line for each. */
export function quoteProblems(quote) {
  const problems = [];
  if (!quote || typeof quote !== "object") return ["no quote"];
  const keys = Object.keys(quote);
  for (const key of keys) if (!["artifact", "anchor", "excerpt", "locate"].includes(key)) problems.push(`a key of no quote: ${key}`);
  const { anchor, excerpt, locate } = quote;
  if (!anchor || typeof anchor !== "object") problems.push("no anchor");
  else if (anchor.kind === "whole") {
    if (!same(Object.keys(anchor), ["kind"])) problems.push("a whole anchor holds its kind alone");
  } else if (anchor.kind === "text_range") {
    if (!same(Object.keys(anchor), ["kind", "startLine", "endLine"])) problems.push("a text range holds its kind, startLine and endLine alone");
    if (!Number.isInteger(anchor.startLine) || anchor.startLine < 1 || !Number.isInteger(anchor.endLine) || anchor.endLine < anchor.startLine) problems.push("lines from 1, the end not before the start");
  } else problems.push(`an anchor of no kind the host reads: ${String(anchor.kind)}`);
  if (excerpt !== undefined && (typeof excerpt !== "string" || !excerpt || codePoints(excerpt) > EXCERPT_MOST)) problems.push(`an excerpt is 1 to ${EXCERPT_MOST} characters`);
  if (!locate || typeof locate !== "object" || !Number.isInteger(locate.start) || !Number.isInteger(locate.end) || ["quote", "prefix", "suffix"].some((key) => typeof locate[key] !== "string")) problems.push("locate: { start, end, quote, prefix, suffix }");
  return problems;
}
